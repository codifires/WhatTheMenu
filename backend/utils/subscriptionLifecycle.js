const Cafe = require('../models/Cafe');
const Subscription = require('../models/Subscription');
const SubscriptionHistory = require('../models/SubscriptionHistory');
const Settings = require('../models/Settings');

/**
 * Checks whether a cafe has an active, unexpired subscription.
 */
const isCafeSubscriptionActive = (cafe) => {
  if (!cafe || cafe.is_active === false || cafe.subscription_status !== 'active') {
    return false;
  }
  if (cafe.subscription?.end_date && new Date(cafe.subscription.end_date) <= new Date()) {
    return false;
  }
  return true;
};

/**
 * Resolves a cafe's subscription lifecycle synchronously when its current end_date has passed:
 * - If a paid/approved upcoming_subscription is queued, promotes it immediately with zero downtime.
 * - Otherwise, transitions both Cafe and active Subscription records to 'expired' immediately.
 * Returns the updated cafe object (or original if no change needed).
 */
const resolveCafeSubscriptionLifecycle = async (cafeInput, io = null) => {
  if (!cafeInput || !cafeInput._id) return cafeInput;
  if (cafeInput.is_active === false || cafeInput.subscription_status === 'suspended') {
    return cafeInput;
  }

  const endDate = cafeInput.subscription?.end_date ? new Date(cafeInput.subscription.end_date) : null;
  const now = new Date();
  const isPastEnd = Boolean(endDate && endDate <= now);

  if (!isPastEnd) {
    return cafeInput;
  }

  const hasQueued = Boolean(cafeInput.upcoming_subscription && cafeInput.upcoming_subscription.plan_name);
  const needsExpirySync = cafeInput.subscription_status === 'active' || cafeInput.subscription?.status === 'active';

  if (!hasQueued && !needsExpirySync) {
    return cafeInput;
  }

  // Reload mutable document if a lean object was passed
  const cafe = typeof cafeInput.save === 'function'
    ? cafeInput
    : await Cafe.findById(cafeInput._id);

  if (!cafe || cafe.is_active === false || cafe.subscription_status === 'suspended') {
    return cafeInput;
  }

  if (cafe.upcoming_subscription && cafe.upcoming_subscription.plan_name) {
    const queued = cafe.upcoming_subscription;
    const planName = queued.plan_name;
    const billingCycle = queued.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
    const durationDays = queued.duration_days || (billingCycle === 'yearly' ? 365 : 30);

    let price = Number(queued.price);
    if (!Number.isFinite(price) || price <= 0) {
      const settings = await Settings.getSettings();
      const baseMonthly = planName === 'pro_plus'
        ? (settings?.pro_plus_price || 499)
        : (settings?.pro_price || 299);
      price = billingCycle === 'yearly'
        ? Math.round(baseMonthly * 12 * (1 - (settings?.yearly_discount_percentage || 20) / 100))
        : baseMonthly;
    }

    const startDate = new Date();
    const newEndDate = new Date(startDate);
    newEndDate.setDate(newEndDate.getDate() + durationDays);

    cafe.subscription_status = 'active';
    cafe.is_active = true;
    cafe.subscription = {
      plan_name: planName,
      billing_cycle: billingCycle,
      start_date: startDate,
      end_date: newEndDate,
      status: 'active'
    };
    if (queued.razorpay_subscription_id) {
      cafe.razorpay_subscription_id = queued.razorpay_subscription_id;
    }
    cafe.upcoming_subscription = undefined;
    await cafe.save({ validateBeforeSave: false });

    await Subscription.findOneAndUpdate(
      { cafe_id: cafe._id },
      {
        plan_name: planName,
        price,
        start_date: startDate,
        end_date: newEndDate,
        status: 'active',
        billing_cycle: billingCycle,
        next_billing_date: newEndDate,
        ...(queued.razorpay_subscription_id && { razorpay_subscription_id: queued.razorpay_subscription_id }),
        ...(queued.razorpay_payment_id && { razorpay_payment_id: queued.razorpay_payment_id }),
        ...(queued.razorpay_plan_id && { razorpay_plan_id: queued.razorpay_plan_id })
      },
      { upsert: true, new: true }
    );

    // Avoid duplicating SubscriptionHistory if payment was already recorded on checkout
    let alreadyLogged = false;
    if (queued.razorpay_payment_id) {
      alreadyLogged = Boolean(await SubscriptionHistory.exists({ razorpay_payment_id: queued.razorpay_payment_id }));
    }
    if (!alreadyLogged) {
      await SubscriptionHistory.create({
        cafe_id: cafe._id,
        plan_name: planName,
        price,
        start_date: startDate,
        end_date: newEndDate,
        status: 'active',
        payment_provider: queued.razorpay_payment_id ? 'razorpay' : 'offline',
        payment_method: queued.razorpay_payment_id ? 'razorpay' : 'offline'
      });
    }

    if (io) {
      io.to(`cafe-${cafe._id}`).emit('subscription-activated', {
        plan_name: planName,
        billing_cycle: billingCycle,
        amount: price
      });
    }

    return cafe;
  }

  // No queued upcoming subscription -> immediately mark expired
  cafe.subscription_status = 'expired';
  if (cafe.subscription) {
    cafe.subscription.status = 'expired';
  }
  await cafe.save({ validateBeforeSave: false });

  await Subscription.updateMany(
    { cafe_id: cafe._id, status: 'active' },
    { status: 'expired' }
  );

  return cafe;
};

module.exports = {
  isCafeSubscriptionActive,
  resolveCafeSubscriptionLifecycle
};
