const mongoose = require('mongoose');
const Cafe = require('../models/Cafe');
const Order = require('../models/Order');
const OrderRevenue = require('../models/OrderRevenue');
const Subscription = require('../models/Subscription');
const SubscriptionHistory = require('../models/SubscriptionHistory');
const WebhookLog = require('../models/WebhookLog');
const Settings = require('../models/Settings');
const MenuItem = require('../models/MenuItem');
const DailyTokenCounter = require('../models/DailyTokenCounter');
const razorpayUtils = require('../utils/razorpay');
const {
  getPlatformRazorpay,
  getCafeRazorpay,
  verifyWebhookSignature,
  verifyPaymentSignature,
  verifySubscriptionSignature,
} = razorpayUtils;
const { resolveCafeSubscriptionLifecycle } = require('../utils/subscriptionLifecycle');
const logger = require('../utils/logger');

// Helper to resolve the appropriate Razorpay instance and secret for an order
const resolveOrderRazorpay = (cafe) => {
  if (cafe.razorpay_key_id && cafe.razorpay_key_secret) {
    return {
      instance: razorpayUtils.getCafeRazorpay(cafe.razorpay_key_id, cafe.razorpay_key_secret),
      keyId: cafe.razorpay_key_id,
      keySecret: cafe.razorpay_key_secret,
      isPlatform: false
    };
  }
  if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
    return {
      instance: razorpayUtils.getPlatformRazorpay(),
      keyId: process.env.RAZORPAY_KEY_ID,
      keySecret: process.env.RAZORPAY_KEY_SECRET,
      isPlatform: true
    };
  }
  return null;
};

// Helper to resolve subscription price consistently from Settings
const resolveSubscriptionPrice = (settings, planName, billingCycle = 'monthly') => {
  const monthlyPrice = planName === 'pro_plus'
    ? (settings.pro_plus_price || 499)
    : planName === 'pro'
      ? (settings.pro_price || 299)
      : (settings.starter_price || 199);

  if (billingCycle === 'yearly') {
    const discount = settings.yearly_discount_percentage || 20;
    return Math.round(monthlyPrice * 12 * (1 - discount / 100));
  }
  return monthlyPrice;
};

// Helper to detect unset or placeholder Razorpay config values (e.g. rzp_test_xxx, plan_xxx)
const isPlaceholderConfig = (val) => {
  if (!val || typeof val !== 'string') return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  return /(?:x{4,}|your_|placeholder|_monthly_id|_yearly_id)/i.test(trimmed);
};

// Helper to extract human-readable message from Razorpay SDK error objects
const extractRazorpayError = (err) => {
  return err?.error?.description || err?.message || 'Razorpay gateway request failed';
};

// Helper to resolve Razorpay plan ID from env cleanly
const resolveRazorpayPlanId = (planName, billingCycle = 'monthly') => {
  const hasProPlusEnv =
    !isPlaceholderConfig(process.env.RAZORPAY_PLAN_ID_PRO_PLUS_MONTHLY) ||
    !isPlaceholderConfig(process.env.RAZORPAY_PLAN_ID_PRO_PLUS_YEARLY);
  if (hasProPlusEnv) {
    if (billingCycle === 'yearly') {
      return planName === 'pro_plus'
        ? process.env.RAZORPAY_PLAN_ID_PRO_PLUS_YEARLY
        : process.env.RAZORPAY_PLAN_ID_PRO_YEARLY;
    }
    return planName === 'pro_plus'
      ? process.env.RAZORPAY_PLAN_ID_PRO_PLUS_MONTHLY
      : process.env.RAZORPAY_PLAN_ID_PRO_MONTHLY;
  }
  // Legacy fallback env naming
  if (billingCycle === 'yearly') {
    return planName === 'pro_plus'
      ? process.env.RAZORPAY_PLAN_ID_PRO_YEARLY
      : process.env.RAZORPAY_PLAN_ID_STARTER_YEARLY;
  }
  return planName === 'pro_plus'
    ? process.env.RAZORPAY_PLAN_ID_PRO_MONTHLY
    : process.env.RAZORPAY_PLAN_ID_STARTER_MONTHLY;
};

// ============================================================
//  FLOW 1: SaaS SUBSCRIPTION BILLING (Café Owner → Platform)
// ============================================================

/**
 * @desc    Create a Razorpay subscription for a café owner
 * @route   POST /api/owner/razorpay/create-subscription
 * @access  Private (Owner)
 */
const createSubscription = async (req, res, next) => {
  try {
    const { plan_name, billing_cycle = 'monthly' } = req.body;
    const cafeId = req.user._id;

    if (!['pro', 'pro_plus'].includes(plan_name)) {
      return res.status(400).json({ success: false, message: 'Invalid plan name. Choose pro or pro_plus.' });
    }
    
    if (!['monthly', 'yearly'].includes(billing_cycle)) {
      return res.status(400).json({ success: false, message: 'Invalid billing cycle. Choose monthly or yearly.' });
    }

    const cafe = await Cafe.findById(cafeId);
    if (!cafe) {
      return res.status(404).json({ success: false, message: 'Café account not found' });
    }

    if (isPlaceholderConfig(process.env.RAZORPAY_KEY_ID) || isPlaceholderConfig(process.env.RAZORPAY_KEY_SECRET)) {
      return res.status(503).json({
        success: false,
        message: 'Platform Razorpay API credentials are not configured on the server. Set valid RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.'
      });
    }

    const razorpay = getPlatformRazorpay();

    // Determine plan ID from env
    const planId = resolveRazorpayPlanId(plan_name, billing_cycle);

    if (isPlaceholderConfig(planId)) {
      return res.status(503).json({
        success: false,
        message: `Razorpay Plan ID for ${plan_name} (${billing_cycle}) is not configured with a valid plan_... ID on the server.`
      });
    }

    const createFreshCustomer = async () => {
      const customer = await razorpay.customers.create({
        name: cafe.name,
        email: cafe.email,
        contact: cafe.phone || '',
        notes: { cafe_id: cafeId.toString() }
      });
      cafe.razorpay_customer_id = customer.id;
      await cafe.save({ validateBeforeSave: false });
      return customer.id;
    };

    // Create or fetch Razorpay customer
    let customerId = cafe.razorpay_customer_id;
    if (!customerId) {
      try {
        customerId = await createFreshCustomer();
      } catch (custErr) {
        const desc = extractRazorpayError(custErr);
        console.error('Razorpay customer creation failed:', desc);
        if (custErr?.statusCode === 401) {
          return res.status(502).json({
            success: false,
            message: 'Razorpay authentication failed. Verify platform RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.'
          });
        }
        return res.status(502).json({
          success: false,
          message: `Failed to create Razorpay customer record: ${desc}`
        });
      }
    }

    // Create Razorpay subscription (do NOT set cafe.razorpay_subscription_id until payment is verified)
    const buildSubPayload = (custId) => ({
      plan_id: planId,
      customer_id: custId,
      total_count: billing_cycle === 'yearly' ? 10 : 120, // Max cycles (10 years)
      customer_notify: 1,
      notes: {
        cafe_id: cafeId.toString(),
        plan_name,
        billing_cycle,
        cafe_name: cafe.name
      }
    });

    let subscription;
    try {
      subscription = await razorpay.subscriptions.create(buildSubPayload(customerId));
    } catch (subErr) {
      const desc = extractRazorpayError(subErr);
      // If cached customer_id belongs to a different Razorpay mode/account, re-create customer once and retry
      if (subErr?.statusCode === 400 && /customer/i.test(desc)) {
        try {
          customerId = await createFreshCustomer();
          subscription = await razorpay.subscriptions.create(buildSubPayload(customerId));
        } catch (retryErr) {
          const retryDesc = extractRazorpayError(retryErr);
          console.error('Create subscription retry failed:', retryDesc);
          return res.status(retryErr?.statusCode === 400 ? 400 : 502).json({
            success: false,
            message: `Could not create Razorpay subscription: ${retryDesc}`
          });
        }
      } else {
        console.error('Razorpay subscription creation failed:', desc);
        if (subErr?.statusCode === 401) {
          return res.status(502).json({
            success: false,
            message: 'Razorpay authentication failed. Verify platform RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.'
          });
        }
        return res.status(subErr?.statusCode === 400 ? 400 : 502).json({
          success: false,
          message: `Could not start ${plan_name} (${billing_cycle}) subscription: ${desc}`
        });
      }
    }

    res.status(201).json({
      success: true,
      data: {
        subscription_id: subscription.id,
        razorpay_key_id: process.env.RAZORPAY_KEY_ID,
        plan_name,
        status: subscription.status
      }
    });
  } catch (error) {
    console.error('Create subscription error:', error);
    next(error);
  }
};

/**
 * @desc    Verify subscription payment after Razorpay Checkout success callback
 * @route   POST /api/owner/razorpay/verify-subscription
 * @access  Private (Owner)
 */
const verifySubscriptionPayment = async (req, res, next) => {
  try {
    const { razorpay_subscription_id, razorpay_payment_id, razorpay_signature } = req.body;
    const cafeId = req.user._id;

    if (!razorpay_subscription_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ success: false, message: 'Missing payment verification parameters' });
    }

    // 1. Verify signature using Razorpay official procedure
    const isValid = verifySubscriptionSignature(
      razorpay_subscription_id,
      razorpay_payment_id,
      razorpay_signature,
      process.env.RAZORPAY_KEY_SECRET
    );

    if (!isValid) {
      return res.status(400).json({ success: false, message: 'Payment signature verification failed' });
    }

    // 2. Fetch subscription and payment details from Razorpay to verify state
    const razorpay = getPlatformRazorpay();
    let rzpSub;
    try {
      rzpSub = await razorpay.subscriptions.fetch(razorpay_subscription_id);
    } catch (subErr) {
      return res.status(400).json({ success: false, message: 'Could not fetch subscription details from Razorpay' });
    }

    // Validate that subscription belongs to the authenticated café (require notes.cafe_id match)
    if (!rzpSub.notes?.cafe_id || String(rzpSub.notes.cafe_id) !== cafeId.toString()) {
      return res.status(403).json({ success: false, message: 'Subscription does not belong to this café' });
    }

    if (!['active', 'authenticated'].includes(rzpSub.status)) {
      return res.status(400).json({
        success: false,
        message: `Subscription is not active (status: ${rzpSub.status})`
      });
    }

    // Fail-closed payment verification from Razorpay API
    let verifiedPaymentMethod = 'razorpay';
    try {
      const rzpPayment = await razorpay.payments.fetch(razorpay_payment_id);
      if (!rzpPayment) {
        return res.status(400).json({ success: false, message: 'Payment record not found on Razorpay' });
      }
      if (rzpPayment.status !== 'captured') {
        return res.status(400).json({
          success: false,
          message: `Payment is not captured (status: ${rzpPayment.status})`
        });
      }
      if (rzpPayment.currency !== 'INR') {
        return res.status(400).json({ success: false, message: 'Invalid payment currency' });
      }
      verifiedPaymentMethod = rzpPayment.method || 'razorpay';
    } catch (pmtErr) {
      logger.warn('Razorpay subscription payment fetch failed', { payment_id: razorpay_payment_id, error: pmtErr.message });
      return res.status(502).json({
        success: false,
        message: 'Could not verify payment status with Razorpay. Please retry or contact support.'
      });
    }

    const cafe = await Cafe.findById(cafeId);
    if (!cafe) {
      return res.status(404).json({ success: false, message: 'Café not found' });
    }

    // Idempotency / Replay protection: check if this payment was already redeemed
    const existingPayment = await SubscriptionHistory.findOne({ razorpay_payment_id }).lean();
    if (existingPayment) {
      return res.json({
        success: true,
        message: 'Subscription payment already verified',
        data: {
          plan_name: cafe.subscription?.plan_name || existingPayment.plan_name,
          end_date: cafe.subscription?.end_date || existingPayment.end_date
        }
      });
    }

    const planName = ['pro', 'pro_plus'].includes(rzpSub.notes?.plan_name) ? rzpSub.notes.plan_name : 'pro_plus';
    const billingCycle = rzpSub.notes?.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
    const result = await settleSubscriptionPayment({
      cafe,
      planName,
      billingCycle,
      razorpaySubscriptionId: razorpay_subscription_id,
      razorpayPaymentId: razorpay_payment_id,
      razorpayPlanId: rzpSub.plan_id || '',
      paymentMethod: verifiedPaymentMethod,
      io: req.app.get('io')
    });

    if (result.duplicate) {
      return res.json({
        success: true,
        message: 'Subscription payment already verified',
        data: {
          plan_name: cafe.subscription?.plan_name || planName,
          end_date: cafe.subscription?.end_date || result.endDate,
          queued: Boolean(cafe.upcoming_subscription?.plan_name)
        }
      });
    }

    res.json({
      success: true,
      message: result.queued
        ? `Payment verified! Your ${planName === 'pro_plus' ? 'Pro Plus' : 'Pro'} plan is queued and will activate automatically when your current cycle ends.`
        : 'Subscription activated successfully via Razorpay',
      data: {
        plan_name: planName,
        billing_cycle: billingCycle,
        end_date: result.endDate,
        queued: result.queued
      }
    });
  } catch (error) {
    console.error('Verify subscription error:', error);
    next(error);
  }
};

// Shared settlement helper used by both verifySubscriptionPayment and handleSubscriptionWebhook
const settleSubscriptionPayment = async ({
  cafe,
  planName,
  billingCycle,
  razorpaySubscriptionId,
  razorpayPaymentId,
  razorpayPlanId,
  paymentMethod,
  io
}) => {
  await resolveCafeSubscriptionLifecycle(cafe, io);

  const settings = await Settings.getSettings();
  const price = resolveSubscriptionPrice(settings, planName, billingCycle);
  const now = new Date();
  const daysToAdd = billingCycle === 'yearly' ? 365 : 30;
  const currentEnd = cafe.subscription?.end_date ? new Date(cafe.subscription.end_date) : null;
  const currentPlan = cafe.subscription?.plan_name || 'starter';
  const currentCycle = cafe.subscription?.billing_cycle || 'monthly';
  const hasRemainingPaidPlan = Boolean(
    currentEnd && currentEnd > now && cafe.subscription_status === 'active' && ['pro', 'pro_plus'].includes(currentPlan)
  );
  const shouldQueueNext = hasRemainingPaidPlan && (currentPlan !== planName || currentCycle !== billingCycle);

  const startDate = shouldQueueNext ? new Date(currentEnd) : new Date(now);
  const baseForEnd = (hasRemainingPaidPlan && currentPlan === planName && currentCycle === billingCycle)
    ? new Date(currentEnd)
    : new Date(startDate);
  baseForEnd.setDate(baseForEnd.getDate() + daysToAdd);
  const endDate = baseForEnd;

  // Claim payment ID atomically in SubscriptionHistory BEFORE mutating café state
  try {
    await SubscriptionHistory.create({
      cafe_id: cafe._id,
      plan_name: planName,
      price,
      start_date: startDate,
      end_date: endDate,
      status: 'active',
      razorpay_payment_id: razorpayPaymentId,
      payment_provider: 'razorpay',
      payment_method: paymentMethod
    });
  } catch (histErr) {
    if (histErr.code === 11000) {
      if (!cafe.razorpay_subscription_id && razorpaySubscriptionId && !cafe.upcoming_subscription?.plan_name) {
        cafe.razorpay_subscription_id = razorpaySubscriptionId;
        await cafe.save({ validateBeforeSave: false });
      }
      return { duplicate: true, queued: false, endDate };
    }
    throw histErr;
  }

  // Cancel any superseded Razorpay subscription to prevent double auto-billing
  const subIdsToCancel = [
    cafe.razorpay_subscription_id,
    cafe.upcoming_subscription?.razorpay_subscription_id
  ].filter(id => id && id !== razorpaySubscriptionId);

  if (subIdsToCancel.length > 0 && !isPlaceholderConfig(process.env.RAZORPAY_KEY_ID) && !isPlaceholderConfig(process.env.RAZORPAY_KEY_SECRET)) {
    const razorpay = getPlatformRazorpay();
    for (const oldSubId of [...new Set(subIdsToCancel)]) {
      try {
        await razorpay.subscriptions.cancel(oldSubId, { cancel_at_cycle_end: shouldQueueNext ? 1 : 0 });
      } catch (cancelErr) {
        console.warn(`Could not cancel superseded Razorpay subscription ${oldSubId}:`, extractRazorpayError(cancelErr));
      }
    }
  }

  if (shouldQueueNext) {
    // Keep current paid plan running until currentEnd; activate queued plan immediately upon expiry
    cafe.upcoming_subscription = {
      plan_name: planName,
      billing_cycle: billingCycle,
      duration_days: daysToAdd,
      price,
      razorpay_subscription_id: razorpaySubscriptionId,
      razorpay_payment_id: razorpayPaymentId,
      razorpay_plan_id: razorpayPlanId,
      queued_at: now
    };
    await cafe.save({ validateBeforeSave: false });
  } else {
    cafe.subscription_status = 'active';
    cafe.is_active = true;
    cafe.subscription = {
      plan_name: planName,
      billing_cycle: billingCycle,
      start_date: now,
      end_date: endDate,
      status: 'active'
    };
    cafe.razorpay_subscription_id = razorpaySubscriptionId || cafe.razorpay_subscription_id;
    cafe.upcoming_subscription = undefined;
    await cafe.save({ validateBeforeSave: false });

    await Subscription.findOneAndUpdate(
      { cafe_id: cafe._id },
      {
        plan_name: planName,
        price,
        start_date: now,
        end_date: endDate,
        status: 'active',
        razorpay_subscription_id: razorpaySubscriptionId,
        razorpay_payment_id: razorpayPaymentId,
        razorpay_plan_id: razorpayPlanId,
        billing_cycle: billingCycle,
        next_billing_date: endDate
      },
      { upsert: true, new: true }
    );
  }

  if (io) {
    io.to(`cafe-${cafe._id}`).emit('subscription-activated', {
      plan_name: planName,
      billing_cycle: billingCycle,
      amount: price,
      payment_method: paymentMethod,
      queued: shouldQueueNext,
      starts_at: startDate
    });
    io.to('admin-room').emit('new-subscription-revenue', {
      cafe_name: cafe.name,
      plan_name: planName,
      amount: price,
      date: now,
      payment_method: paymentMethod
    });
  }

  return { duplicate: false, queued: shouldQueueNext, endDate, price };
};

/**
 * @desc    Cancel a Razorpay subscription (at end of current billing cycle)
 * @route   POST /api/owner/razorpay/cancel-subscription
 * @access  Private (Owner)
 */
const cancelSubscription = async (req, res, next) => {
  try {
    const cafe = await Cafe.findById(req.user._id);
    if (!cafe || !cafe.razorpay_subscription_id) {
      return res.status(400).json({ success: false, message: 'No active Razorpay subscription found' });
    }

    if (!isPlaceholderConfig(process.env.RAZORPAY_KEY_ID) && !isPlaceholderConfig(process.env.RAZORPAY_KEY_SECRET)) {
      const razorpay = getPlatformRazorpay();
      try {
        await razorpay.subscriptions.cancel(cafe.razorpay_subscription_id, { cancel_at_cycle_end: 1 });
      } catch (rzpErr) {
        const desc = extractRazorpayError(rzpErr);
        // If already cancelled or completed on Razorpay, still clear local autopay flag cleanly
        if (!/cancel|completed|expired/i.test(desc)) {
          return res.status(rzpErr?.statusCode === 400 ? 400 : 502).json({
            success: false,
            message: `Could not cancel Razorpay auto-renewal: ${desc}`
          });
        }
      }
    }

    // Clear razorpay_subscription_id so lifecycle expires the café cleanly at end_date
    cafe.razorpay_subscription_id = '';
    await cafe.save({ validateBeforeSave: false });

    await Subscription.findOneAndUpdate(
      { cafe_id: cafe._id },
      { status: 'cancelled', razorpay_subscription_id: '' }
    );

    res.json({
      success: true,
      message: 'Auto-renewal cancelled. Your current plan stays active until the end of the billing cycle.'
    });
  } catch (error) {
    console.error('Cancel subscription error:', error);
    next(error);
  }
};

/**
 * @desc    Get durable subscription invoices (SubscriptionHistory merged with live Razorpay receipts)
 * @route   GET /api/owner/razorpay/invoices
 * @access  Private (Owner)
 */
const getSubscriptionInvoices = async (req, res, next) => {
  try {
    const cafe = await Cafe.findById(req.user._id).lean();
    if (!cafe) {
      return res.status(404).json({ success: false, message: 'Café not found' });
    }

    const [historyRows, settings] = await Promise.all([
      SubscriptionHistory.find({ cafe_id: cafe._id }).sort({ created_at: -1 }).lean(),
      Settings.getSettings()
    ]);

    // Optionally enrich with live Razorpay invoice URLs if configured
    const rzpInvoicesByPayment = new Map();
    const rzpExtraInvoices = [];
    if (cafe.razorpay_subscription_id && !isPlaceholderConfig(process.env.RAZORPAY_KEY_ID) && !isPlaceholderConfig(process.env.RAZORPAY_KEY_SECRET)) {
      try {
        const razorpay = getPlatformRazorpay();
        const invoicesRes = await razorpay.invoices.all({
          subscription_id: cafe.razorpay_subscription_id,
          count: 25
        });
        for (const inv of (invoicesRes?.items || [])) {
          if (inv.payment_id) {
            rzpInvoicesByPayment.set(inv.payment_id, inv);
          } else {
            rzpExtraInvoices.push(inv);
          }
        }
      } catch (rzpErr) {
        console.warn('Razorpay live invoice fetch skipped:', extractRazorpayError(rzpErr));
      }
    }

    const platformInfo = {
      platform_name: settings?.platform_name || 'WhatTheMenu SaaS',
      contact_email: settings?.contact_email || 'support@whatthemenu.com',
      support_phone: settings?.support_phone || '',
      tax_rate: Number(settings?.tax_rate ?? 18),
      currency: settings?.currency || 'INR'
    };

    const merged = historyRows.map((row) => {
      const rzpInv = row.razorpay_payment_id ? rzpInvoicesByPayment.get(row.razorpay_payment_id) : null;
      const startMs = row.start_date ? new Date(row.start_date).getTime() : 0;
      const endMs = row.end_date ? new Date(row.end_date).getTime() : 0;
      const durationDays = startMs && endMs ? Math.round((endMs - startMs) / (1000 * 60 * 60 * 24)) : 30;
      const billingCycle = durationDays >= 300 ? 'yearly' : 'monthly';
      const invId = rzpInv?.id || row.razorpay_invoice_id || '';

      return {
        id: String(row._id),
        invoice_number: invId || `WTM-INV-${String(row._id).slice(-8).toUpperCase()}`,
        plan_name: row.plan_name,
        billing_cycle: billingCycle,
        amount: Number(row.price ?? 0),
        tax_rate: platformInfo.tax_rate,
        currency: platformInfo.currency,
        status: row.status === 'cancelled' ? 'cancelled' : 'paid',
        issued_at: row.created_at || row.start_date,
        start_date: row.start_date,
        end_date: row.end_date,
        razorpay_payment_id: row.razorpay_payment_id || rzpInv?.payment_id || '',
        razorpay_invoice_id: invId,
        short_url: rzpInv?.short_url || '',
        payment_provider: row.payment_provider || 'razorpay',
        payment_method: row.payment_method || 'razorpay',
        platform: platformInfo
      };
    });

    for (const inv of rzpExtraInvoices) {
      merged.push({
        id: inv.id,
        invoice_number: inv.id,
        plan_name: cafe.subscription?.plan_name || 'pro_plus',
        billing_cycle: cafe.subscription?.billing_cycle || 'monthly',
        amount: (inv.amount || 0) / 100,
        tax_rate: platformInfo.tax_rate,
        currency: platformInfo.currency,
        status: inv.status || 'paid',
        issued_at: inv.paid_at ? new Date(inv.paid_at * 1000) : (inv.date ? new Date(inv.date * 1000) : new Date()),
        start_date: inv.billing_start ? new Date(inv.billing_start * 1000) : null,
        end_date: inv.billing_end ? new Date(inv.billing_end * 1000) : null,
        razorpay_payment_id: inv.payment_id || '',
        razorpay_invoice_id: inv.id,
        short_url: inv.short_url || '',
        payment_provider: 'razorpay',
        payment_method: 'razorpay',
        platform: platformInfo
      });
    }

    res.json({
      success: true,
      data: merged
    });
  } catch (error) {
    console.error('Get invoices error:', error);
    next(error);
  }
};

/**
 * @desc    Handle Razorpay subscription webhooks
 * @route   POST /api/webhooks/razorpay/subscription
 * @access  Public (Razorpay calls this)
 */
const handleSubscriptionWebhook = async (req, res) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const rawBody = req.rawBody || JSON.stringify(req.body);

    if (!signature) {
      return res.status(400).json({ success: false, message: 'Missing webhook signature' });
    }

    // Verify webhook signature against platform secret
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('RAZORPAY_WEBHOOK_SECRET is not configured on server');
      return res.status(500).json({ success: false, message: 'Webhook secret is not configured' });
    }

    const isValid = verifyWebhookSignature(rawBody, signature, webhookSecret);
    if (!isValid) {
      logger.security('SECURITY_WEBHOOK_VERIFICATION_FAILED', { source: 'subscription', ip: req.ip, request_id: req.id });
      await WebhookLog.create({
        event_type: 'signature_failed',
        payload: { error: 'Invalid signature' },
        status: 'failed',
        error_message: 'Invalid webhook signature',
        source: 'subscription'
      });
      return res.status(400).json({ success: false, message: 'Invalid webhook signature' });
    }

    const event = req.body;
    const eventType = event.event;
    const subscriptionEntity = event.payload?.subscription?.entity;
    const paymentEntity = event.payload?.payment?.entity;

    // Derive deduplication ID strictly from HMAC-signed body fields (never unsigned headers)
    const eventId = event.id || (
      (event.account_id || '') + '_' + (subscriptionEntity?.id || '') + '_' + (paymentEntity?.id || '') + '_' + eventType + '_' + (event.created_at || '')
    );

    // Idempotency: check for duplicate event
    const existingLog = await WebhookLog.findOne({ razorpay_event_id: eventId, status: 'processed' });
    if (existingLog) {
      return res.status(200).json({ success: true, message: 'Duplicate event, already processed' });
    }

    if (!subscriptionEntity) {
      await WebhookLog.create({
        event_type: eventType || 'unknown',
        razorpay_event_id: eventId,
        payload: { eventType },
        status: 'skipped',
        error_message: 'No subscription entity in payload',
        source: 'subscription'
      });
      return res.status(200).json({ success: true, message: 'No subscription entity' });
    }

    const cafeId = subscriptionEntity.notes?.cafe_id;
    const planName = ['pro', 'pro_plus'].includes(subscriptionEntity.notes?.plan_name)
      ? subscriptionEntity.notes.plan_name
      : 'pro_plus';
    const io = req.app?.get?.('io');

    switch (eventType) {
      case 'subscription.activated':
      case 'subscription.charged': {
        if (!cafeId || !paymentEntity?.id) break;
        if (paymentEntity.status && paymentEntity.status !== 'captured') break;

        const cafe = await Cafe.findById(cafeId);
        if (!cafe) break;

        const billingCycle = subscriptionEntity.notes?.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
        const verifiedMethod = paymentEntity.method || 'razorpay';

        await settleSubscriptionPayment({
          cafe,
          planName,
          billingCycle,
          razorpaySubscriptionId: subscriptionEntity.id,
          razorpayPaymentId: paymentEntity.id,
          razorpayPlanId: subscriptionEntity.plan_id || '',
          paymentMethod: verifiedMethod,
          io
        });
        break;
      }

      case 'subscription.halted':
      case 'subscription.cancelled': {
        if (!cafeId) break;
        const cafe = await Cafe.findById(cafeId);
        if (!cafe) break;

        // Ignore halted/cancelled webhook from a superseded subscription when a newer one is active or queued
        if (
          cafe.razorpay_subscription_id &&
          subscriptionEntity.id &&
          cafe.razorpay_subscription_id !== subscriptionEntity.id
        ) {
          if (cafe.upcoming_subscription?.razorpay_subscription_id === subscriptionEntity.id) {
            cafe.upcoming_subscription.razorpay_subscription_id = '';
            await cafe.save({ validateBeforeSave: false });
          }
          break;
        }

        if (eventType === 'subscription.halted') {
          cafe.subscription_status = 'suspended';
          if (cafe.subscription) cafe.subscription.status = 'suspended';
          cafe.razorpay_subscription_id = '';
          await cafe.save({ validateBeforeSave: false });

          await Subscription.findOneAndUpdate(
            { cafe_id: cafe._id },
            { status: 'suspended', razorpay_subscription_id: '' }
          );
        } else {
          // subscription.cancelled: clear recurring ID; expire immediately if period already ended
          const hasEnded = !cafe.subscription?.end_date || new Date(cafe.subscription.end_date) <= new Date();
          cafe.razorpay_subscription_id = '';
          if (hasEnded) {
            cafe.subscription_status = 'expired';
            if (cafe.subscription) cafe.subscription.status = 'expired';
          }
          await cafe.save({ validateBeforeSave: false });

          await Subscription.findOneAndUpdate(
            { cafe_id: cafe._id },
            { status: hasEnded ? 'expired' : 'cancelled', razorpay_subscription_id: '' }
          );
        }

        if (io) {
          io.to(`cafe-${cafe._id}`).emit('subscription-status-changed', {
            status: eventType === 'subscription.halted' ? 'suspended' : 'cancelled'
          });
        }
        break;
      }

      default:
        break;
    }

    // Persist verified webhook event log
    await WebhookLog.findOneAndUpdate(
      { razorpay_event_id: eventId },
      {
        $setOnInsert: {
          event_type: eventType,
          razorpay_event_id: eventId,
          entity_id: subscriptionEntity.id,
          status: 'processed',
          source: 'subscription'
        }
      },
      { upsert: true }
    );

    res.status(200).json({ success: true, message: 'Webhook processed' });
  } catch (error) {
    console.error('Subscription webhook error:', error.message);
    res.status(200).json({ success: true, message: 'Webhook received' });
  }
};


// ============================================================
//  FLOW 2: CUSTOMER ORDER PAYMENT (Customer → Café Owner)
// ============================================================

/**
 * @desc    Create a Razorpay order for customer checkout
 * @route   POST /api/orders/create-razorpay-order
 * @access  Public
 */
const createOrderPayment = async (req, res, next) => {
  try {
    const {
      cafe_id,
      customer_name,
      customer_phone,
      table_number,
      items,
      notes
    } = req.body;

    // Validate café existence, active status, and active subscription
    const query = mongoose.Types.ObjectId.isValid(cafe_id) ? { _id: cafe_id } : { slug: cafe_id };
    const cafe = await Cafe.findOne(query)
      .select('+razorpay_key_secret subscription_status is_active is_open subscription razorpay_key_id name tax_percentage email')
      .lean();

    if (!cafe) {
      return res.status(404).json({ success: false, message: 'Café not found' });
    }

    if (cafe.email === 'cafe@demo.com') {
      return res.status(403).json({
        success: false,
        message: 'Demo Café does not accept real payments or orders.'
      });
    }

    const isSubExpired = cafe.subscription?.end_date && new Date(cafe.subscription.end_date) <= new Date();
    if (cafe.subscription_status !== 'active' || cafe.is_active === false || isSubExpired) {
      return res.status(403).json({
        success: false,
        message: 'Café subscription has expired or account is deactivated. Online ordering is unavailable.'
      });
    }

    if (cafe.is_open === false) {
      return res.status(403).json({
        success: false,
        message: 'This restaurant is currently closed and not accepting orders.'
      });
    }

    // Resolve Razorpay gateway (café custom credentials or platform default)
    const gateway = resolveOrderRazorpay(cafe);
    if (!gateway) {
      return res.status(400).json({
        success: false,
        message: 'Café has not configured Razorpay payment gateway. Please choose Pay at Counter.'
      });
    }

    // Batch fetch and strictly validate menu items against target café
    const itemIds = items.map(i => i.menu_item_id);
    const dbMenuItems = await MenuItem.find({ _id: { $in: itemIds } }).lean();
    const itemMap = new Map(dbMenuItems.map(m => [m._id.toString(), m]));

    let subtotal = 0;
    const orderItems = [];

    for (const item of items) {
      const menuItem = itemMap.get(item.menu_item_id.toString());
      if (!menuItem || !menuItem.availability) {
        return res.status(400).json({
          success: false,
          message: `Item "${item.name || 'Selected item'}" is currently unavailable`
        });
      }
      if (menuItem.cafe_id.toString() !== cafe._id.toString()) {
        logger.security('SECURITY_TENANT_ACCESS_DENIED', {
          reason: 'Cross-tenant item checkout violation',
          target_cafe_id: cafe._id,
          item_cafe_id: menuItem.cafe_id,
          item_id: menuItem._id,
          ip: req.ip,
          request_id: req.id
        });
        return res.status(400).json({
          success: false,
          message: 'Cross-tenant violation: item does not belong to this café'
        });
      }
      const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
      subtotal += menuItem.price * qty;
      orderItems.push({
        menu_item_id: menuItem._id,
        name: menuItem.name,
        quantity: qty,
        price: menuItem.price
      });
    }

    // Calculate taxes and totals strictly on backend (ignore any client prices)
    const taxAmount = subtotal * ((cafe.tax_percentage || 0) / 100);
    const finalTotal = Math.round((subtotal + taxAmount) * 100) / 100;
    const amountInPaise = Math.round(finalTotal * 100);

    if (amountInPaise <= 0) {
      return res.status(400).json({ success: false, message: 'Order total must be greater than zero' });
    }

    // Create Razorpay order
    const rzpOrder = await gateway.instance.orders.create({
      amount: amountInPaise,
      currency: 'INR',
      receipt: `ORD_${Date.now()}`,
      notes: {
        cafe_id: cafe._id.toString(),
        customer_name: customer_name || 'Guest',
        table_number: table_number || ''
      }
    });

    // Create pending internal order
    const order = await Order.create({
      cafe_id: cafe._id,
      customer_name: (customer_name || 'Guest').trim().substring(0, 50),
      customer_phone: (customer_phone || '').trim().substring(0, 15),
      table_number: (table_number || '').trim().substring(0, 20),
      items: orderItems,
      total_amount: finalTotal,
      token_number: '', // Assigned upon payment verification
      payment_provider: 'razorpay',
      payment_method: 'razorpay',
      payment_status: 'pending',
      order_status: 'new',
      razorpay_order_id: rzpOrder.id,
      notes: (notes || '').trim().substring(0, 500)
    });

    res.status(201).json({
      success: true,
      data: {
        order_id: rzpOrder.id,
        order_number: order.order_number,
        razorpay_key_id: gateway.keyId,
        amount: amountInPaise,
        currency: 'INR',
        cafe_name: cafe.name,
        total_amount: finalTotal
      }
    });
  } catch (error) {
    console.error('Create Razorpay order error:', error);
    if (error.statusCode === 401 || error.error?.code === 'BAD_REQUEST_ERROR') {
      return res.status(400).json({
        success: false,
        message: 'Payment gateway configuration error. Please contact restaurant staff.'
      });
    }
    next(error);
  }
};

/**
 * @desc    Verify Razorpay payment after checkout success callback
 * @route   POST /api/orders/verify-razorpay-payment
 * @access  Public
 */
const verifyOrderPayment = async (req, res, next) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ success: false, message: 'Missing payment verification parameters' });
    }

    // 1. Find internal order
    const order = await Order.findOne({ razorpay_order_id });
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    // 2. Idempotency: If already verified, return confirmed order immediately
    if (order.payment_status === 'received' || order.payment_status === 'completed') {
      return res.json({
        success: true,
        message: 'Payment already verified',
        data: {
          order_number: order.order_number,
          token_number: order.token_number,
          payment_status: order.payment_status,
          total_amount: order.total_amount
        }
      });
    }

    // 2.1 State Machine Check: Cannot verify payment for a cancelled order
    if (order.order_status === 'cancelled') {
      return res.status(400).json({
        success: false,
        message: 'Cannot verify payment for a cancelled order'
      });
    }

    // 3. Resolve gateway credentials
    const cafe = await Cafe.findById(order.cafe_id).select('+razorpay_key_secret razorpay_key_id').lean();
    if (!cafe) {
      return res.status(404).json({ success: false, message: 'Café account not found' });
    }

    const gateway = resolveOrderRazorpay(cafe);
    if (!gateway) {
      return res.status(500).json({ success: false, message: 'Café payment credentials are not configured' });
    }

    // 4. Verify HMAC SHA-256 signature
    const isValid = verifyPaymentSignature(
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      gateway.keySecret
    );

    if (!isValid) {
      logger.security('SECURITY_SIGNATURE_FORGERY_DETECTED', {
        order_id: order._id,
        razorpay_order_id,
        razorpay_payment_id,
        ip: req.ip,
        request_id: req.id
      });
      order.payment_status = 'failed';
      await order.save();
      return res.status(400).json({ success: false, message: 'Payment signature verification failed' });
    }

    // 5. Fail-closed verification from trusted Razorpay data
    let verifiedPaymentMethod = 'online';
    try {
      const payment = await gateway.instance.payments.fetch(razorpay_payment_id);
      if (!payment) {
        return res.status(400).json({ success: false, message: 'Payment record not found on Razorpay' });
      }
      const expectedPaise = Math.round(order.total_amount * 100);
      if (payment.amount !== expectedPaise) {
        order.payment_status = 'failed';
        await order.save();
        return res.status(400).json({ success: false, message: 'Payment amount mismatch' });
      }
      if (payment.currency !== 'INR') {
        order.payment_status = 'failed';
        await order.save();
        return res.status(400).json({ success: false, message: 'Invalid payment currency' });
      }
      if (payment.order_id !== razorpay_order_id) {
        order.payment_status = 'failed';
        await order.save();
        return res.status(400).json({ success: false, message: 'Payment is not associated with this order' });
      }
      if (payment.status !== 'captured') {
        order.payment_status = 'failed';
        await order.save();
        return res.status(400).json({
          success: false,
          message: `Payment was not captured (status: ${payment.status})`
        });
      }
      verifiedPaymentMethod = payment.method || 'online';
    } catch (fetchErr) {
      logger.warn('Razorpay payment fetch failed during order verification', { order_id: order._id, error: fetchErr.message });
      return res.status(502).json({
        success: false,
        message: 'Unable to confirm payment status with Razorpay right now. If charged, your order will auto-confirm shortly.'
      });
    }

    // 6. Generate atomic, concurrency-safe token number
    let tokenNumber = order.token_number;
    if (!tokenNumber) {
      tokenNumber = await DailyTokenCounter.getNextToken(order.cafe_id);
    }

    // 7. Atomically transition order only if not already paid or cancelled
    const updatedOrder = await Order.findOneAndUpdate(
      {
        _id: order._id,
        payment_status: { $ne: 'received' },
        order_status: { $ne: 'cancelled' }
      },
      {
        $set: {
          payment_status: 'received',
          order_status: 'new',
          payment_provider: 'razorpay',
          payment_method: verifiedPaymentMethod,
          razorpay_payment_id,
          razorpay_signature,
          token_number: tokenNumber,
          payment_transaction_id: razorpay_payment_id
        }
      },
      { new: true }
    );

    if (!updatedOrder) {
      const latestOrder = await Order.findById(order._id);
      if (latestOrder?.order_status === 'cancelled') {
        return res.status(400).json({ success: false, message: 'Cannot verify payment for a cancelled order' });
      }
      return res.json({
        success: true,
        message: 'Payment already verified',
        data: {
          order_number: latestOrder?.order_number || order.order_number,
          token_number: latestOrder?.token_number || order.token_number,
          payment_status: latestOrder?.payment_status || 'received',
          total_amount: latestOrder?.total_amount || order.total_amount
        }
      });
    }

    // 8. Save to permanent revenue ledger idempotently
    try {
      await OrderRevenue.findOneAndUpdate(
        { order_number: updatedOrder.order_number },
        {
          $setOnInsert: {
            cafe_id: updatedOrder.cafe_id,
            order_number: updatedOrder.order_number,
            token_number: updatedOrder.token_number,
            customer_name: updatedOrder.customer_name,
            table_number: updatedOrder.table_number,
            items: updatedOrder.items.map(i => ({ name: i.name, quantity: i.quantity, price: i.price })),
            items_count: updatedOrder.items.length,
            total_amount: updatedOrder.total_amount,
            payment_provider: 'razorpay',
            payment_method: verifiedPaymentMethod,
            payment_method_details: razorpay_payment_id,
            payment_status: 'received',
            order_created_at: updatedOrder.created_at,
            payment_date: new Date()
          }
        },
        { upsert: true, new: true }
      );
    } catch (revErr) {
      console.warn('Revenue audit note:', revErr.message);
    }

    // 9. Real-time notifications
    const io = req.app.get('io');
    if (io) {
      io.to(`cafe-${updatedOrder.cafe_id}`).emit('new-order', {
        order: {
          _id: updatedOrder._id,
          order_number: updatedOrder.order_number,
          customer_name: updatedOrder.customer_name,
          table_number: updatedOrder.table_number,
          total_amount: updatedOrder.total_amount,
          items: updatedOrder.items,
          order_status: updatedOrder.order_status,
          payment_status: updatedOrder.payment_status,
          token_number: updatedOrder.token_number,
          created_at: updatedOrder.created_at
        },
        message: `⚡ Razorpay Paid: Token ${updatedOrder.token_number} Received!`
      });

      io.to(`order-${updatedOrder.order_number}`).emit('order-updated', {
        order_number: updatedOrder.order_number,
        order_status: updatedOrder.order_status,
        payment_status: updatedOrder.payment_status,
        token_number: updatedOrder.token_number
      });
    }

    res.json({
      success: true,
      message: 'Payment verified and order confirmed',
      data: {
        order_number: updatedOrder.order_number,
        token_number: updatedOrder.token_number,
        payment_status: updatedOrder.payment_status,
        total_amount: updatedOrder.total_amount
      }
    });
  } catch (error) {
    console.error('Verify order payment error:', error);
    next(error);
  }
};

/**
 * @desc    Handle Razorpay order payment webhooks
 * @route   POST /api/webhooks/razorpay/order
 * @access  Public (Razorpay calls this)
 */
const handleOrderWebhook = async (req, res) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const rawBody = req.rawBody || JSON.stringify(req.body);

    if (!signature) {
      return res.status(400).json({ success: false, message: 'Missing webhook signature' });
    }

    const event = req.body;
    const eventType = event.event;
    const paymentEntity = event.payload?.payment?.entity;
    const refundEntity = event.payload?.refund?.entity;
    const rzpOrderId = paymentEntity?.order_id || refundEntity?.order_id;
    const rzpPaymentId = paymentEntity?.id || refundEntity?.payment_id;

    // Resolve café order & webhook secret ONLY if café uses its own Razorpay credentials
    let targetOrder = null;
    if (rzpOrderId) {
      targetOrder = await Order.findOne({ razorpay_order_id: rzpOrderId });
    } else if (rzpPaymentId) {
      targetOrder = await Order.findOne({ razorpay_payment_id: rzpPaymentId });
    }

    let cafeWebhookSecret = null;
    let cafeUsesOwnKeys = false;
    if (targetOrder?.cafe_id) {
      const cafe = await Cafe.findById(targetOrder.cafe_id).select('+razorpay_key_secret +razorpay_webhook_secret razorpay_key_id');
      cafeUsesOwnKeys = Boolean(cafe?.razorpay_key_id && cafe?.razorpay_key_secret);
      if (cafeUsesOwnKeys && cafe?.razorpay_webhook_secret) {
        cafeWebhookSecret = cafe.razorpay_webhook_secret;
      }
    }

    // Verify webhook signature (café secret ONLY for café-key orders, otherwise platform secret)
    let isSignatureValid = false;
    if (cafeUsesOwnKeys && cafeWebhookSecret) {
      isSignatureValid = verifyWebhookSignature(rawBody, signature, cafeWebhookSecret);
    }
    if (!isSignatureValid && !cafeUsesOwnKeys && process.env.RAZORPAY_WEBHOOK_SECRET) {
      isSignatureValid = verifyWebhookSignature(rawBody, signature, process.env.RAZORPAY_WEBHOOK_SECRET);
    }
    if (!isSignatureValid && cafeUsesOwnKeys && !cafeWebhookSecret && process.env.RAZORPAY_WEBHOOK_SECRET) {
      isSignatureValid = verifyWebhookSignature(rawBody, signature, process.env.RAZORPAY_WEBHOOK_SECRET);
    }

    if (!isSignatureValid) {
      logger.security('SECURITY_WEBHOOK_VERIFICATION_FAILED', { source: 'order', ip: req.ip, request_id: req.id });
      await WebhookLog.create({
        event_type: 'signature_failed',
        payload: { error: 'Invalid webhook signature' },
        status: 'failed',
        error_message: 'Invalid webhook signature',
        source: 'order'
      });
      return res.status(400).json({ success: false, message: 'Invalid webhook signature' });
    }

    if (!paymentEntity && !refundEntity) {
      return res.status(200).json({ success: true, message: 'No payment or refund entity in payload' });
    }

    // Derive deduplication ID strictly from signed body fields (never unsigned headers)
    const eventId = event.id || (
      (paymentEntity?.id || refundEntity?.id || '') + '_' + eventType + '_' + (event.created_at || '')
    );

    // Idempotency check
    const existingLog = await WebhookLog.findOne({ razorpay_event_id: eventId, status: 'processed' });
    if (existingLog) {
      return res.status(200).json({ success: true, message: 'Duplicate event' });
    }

    const order = targetOrder;

    // Supported event types: payment.captured, order.paid, payment.failed, refund.processed
    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      if (order && order.payment_status !== 'received' && order.payment_status !== 'completed') {
        // Verify amount & currency match server order total
        const expectedPaise = Math.round(order.total_amount * 100);
        if (paymentEntity && (paymentEntity.amount !== expectedPaise || (paymentEntity.currency && paymentEntity.currency !== 'INR'))) {
          logger.security('SECURITY_WEBHOOK_AMOUNT_MISMATCH', {
            order_number: order.order_number,
            expectedPaise,
            receivedAmount: paymentEntity.amount,
            currency: paymentEntity.currency
          });
          return res.status(400).json({ success: false, message: 'Webhook payment amount/currency mismatch' });
        }

        // State Machine Check: Cancelled orders cannot be revived or marked as paid
        if (order.order_status === 'cancelled') {
          console.warn(`[WEBHOOK] Ignored payment event for cancelled order ${order.order_number}`);
          await WebhookLog.findOneAndUpdate(
            { razorpay_event_id: eventId },
            {
              $setOnInsert: {
                razorpay_event_id: eventId,
                event_type: eventType,
                status: 'processed',
                source: 'order',
                payload: { order_number: order.order_number, cancelled: true }
              }
            },
            { upsert: true }
          );
          return res.status(200).json({ success: true, message: 'Order is cancelled; acknowledged without state transition' });
        }

        // Concurrency-safe atomic token assignment & transition
        let tokenNumber = order.token_number;
        if (!tokenNumber) {
          tokenNumber = await DailyTokenCounter.getNextToken(order.cafe_id);
        }

        const verifiedMethod = paymentEntity?.method || 'online';
        const updatedOrder = await Order.findOneAndUpdate(
          {
            _id: order._id,
            payment_status: { $ne: 'received' },
            order_status: { $ne: 'cancelled' }
          },
          {
            $set: {
              payment_status: 'received',
              order_status: 'new',
              payment_provider: 'razorpay',
              payment_method: verifiedMethod,
              token_number: tokenNumber,
              razorpay_payment_id: paymentEntity?.id || order.razorpay_payment_id,
              payment_transaction_id: paymentEntity?.id || order.razorpay_payment_id
            }
          },
          { new: true }
        );

        if (updatedOrder) {
          // Revenue ledger idempotency
          try {
            await OrderRevenue.findOneAndUpdate(
              { order_number: updatedOrder.order_number },
              {
                $setOnInsert: {
                  cafe_id: updatedOrder.cafe_id,
                  order_number: updatedOrder.order_number,
                  token_number: updatedOrder.token_number,
                  customer_name: updatedOrder.customer_name,
                  table_number: updatedOrder.table_number,
                  items: updatedOrder.items.map(i => ({ name: i.name, quantity: i.quantity, price: i.price })),
                  items_count: updatedOrder.items.length,
                  total_amount: updatedOrder.total_amount,
                  payment_provider: 'razorpay',
                  payment_method: verifiedMethod,
                  payment_method_details: paymentEntity?.id || updatedOrder.razorpay_payment_id,
                  payment_status: 'received',
                  order_created_at: updatedOrder.created_at,
                  payment_date: new Date()
                }
              },
              { upsert: true, new: true }
            );
          } catch (revErr) {
            console.warn('Revenue audit (webhook):', revErr.message);
          }

          const io = req.app?.get?.('io');
          if (io) {
            io.to(`cafe-${updatedOrder.cafe_id}`).emit('new-order', {
              order: {
                _id: updatedOrder._id,
                order_number: updatedOrder.order_number,
                customer_name: updatedOrder.customer_name,
                table_number: updatedOrder.table_number,
                total_amount: updatedOrder.total_amount,
                items: updatedOrder.items,
                order_status: updatedOrder.order_status,
                payment_status: updatedOrder.payment_status,
                token_number: updatedOrder.token_number,
                created_at: updatedOrder.created_at
              },
              message: `⚡ Razorpay Paid (Webhook): Token ${updatedOrder.token_number}`
            });

            io.to(`order-${updatedOrder.order_number}`).emit('order-updated', {
              order_number: updatedOrder.order_number,
              order_status: updatedOrder.order_status,
              payment_status: updatedOrder.payment_status,
              token_number: updatedOrder.token_number
            });
          }
        }
      }
    } else if (eventType === 'payment.failed') {
      if (order && order.payment_status === 'pending') {
        order.payment_status = 'failed';
        await order.save();
      }
    } else if (eventType === 'refund.processed') {
      if (order) {
        order.payment_status = 'failed';
        order.order_status = 'cancelled';
        order.payment_method_details = `Refunded: ${refundEntity?.id || 'Razorpay'}`;
        await order.save();

        try {
          await OrderRevenue.deleteOne({ order_number: order.order_number });
        } catch (_) {}
      }
    }

    // Persist verified event log
    await WebhookLog.findOneAndUpdate(
      { razorpay_event_id: eventId },
      {
        $setOnInsert: {
          event_type: eventType,
          razorpay_event_id: eventId,
          entity_id: paymentEntity?.id || refundEntity?.id || '',
          status: 'processed',
          source: 'order'
        }
      },
      { upsert: true }
    );

    res.status(200).json({ success: true, message: 'Webhook processed' });
  } catch (error) {
    console.error('Order webhook error:', error.message);
    res.status(200).json({ success: true, message: 'Webhook received' });
  }
};

/**
 * @desc    Initiate refund for a customer order via Razorpay
 * @route   POST /api/owner/razorpay/refund/:orderId
 * @access  Private (Owner)
 */
const initiateRefund = async (req, res, next) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findOne({ _id: orderId, cafe_id: req.user._id });

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    if (!order.razorpay_payment_id) {
      return res.status(400).json({ success: false, message: 'This order was not paid via Razorpay' });
    }

    if (order.order_status === 'cancelled') {
      return res.status(400).json({ success: false, message: 'This order has already been cancelled / refunded' });
    }

    if (!['received', 'completed'].includes(order.payment_status)) {
      return res.status(400).json({ success: false, message: 'Only paid orders can be refunded' });
    }

    const cafe = await Cafe.findById(req.user._id).select('+razorpay_key_secret razorpay_key_id');
    const gateway = resolveOrderRazorpay(cafe);

    if (!gateway) {
      return res.status(400).json({ success: false, message: 'Razorpay payment gateway keys are not configured' });
    }

    const prevStatus = order.order_status;
    const prevPayStatus = order.payment_status;

    // Atomically lock order before issuing external refund to prevent concurrent double-refunds
    const lockedOrder = await Order.findOneAndUpdate(
      {
        _id: order._id,
        cafe_id: req.user._id,
        order_status: { $ne: 'cancelled' },
        payment_status: { $in: ['received', 'completed'] }
      },
      {
        $set: {
          payment_status: 'failed',
          order_status: 'cancelled',
          payment_method_details: 'Refunding via Razorpay...'
        }
      },
      { new: true }
    );

    if (!lockedOrder) {
      return res.status(400).json({ success: false, message: 'This order is already cancelled or being refunded' });
    }

    let refund;
    try {
      refund = await gateway.instance.payments.refund(lockedOrder.razorpay_payment_id, {
        amount: Math.round(lockedOrder.total_amount * 100), // Full refund in paise
        notes: {
          order_number: lockedOrder.order_number,
          reason: req.body.reason || 'Refund initiated by café owner'
        }
      });
    } catch (gwErr) {
      // Restore order state if Razorpay refund gateway call fails
      await Order.updateOne(
        { _id: lockedOrder._id },
        {
          $set: {
            order_status: prevStatus,
            payment_status: prevPayStatus,
            payment_method_details: order.payment_method_details || ''
          }
        }
      );
      throw gwErr;
    }

    lockedOrder.payment_method_details = `Refunded: ${refund.id || 'Processed'}`;
    await lockedOrder.save();

    // Remove from permanent revenue ledger
    try {
      await OrderRevenue.deleteOne({ order_number: order.order_number });
    } catch (_) {}

    const io = req.app.get('io');
    if (io) {
      io.to(`cafe-${req.user._id}`).emit('order-updated', {
        order_number: order.order_number,
        order_status: 'cancelled',
        payment_status: 'failed'
      });
      io.to(`order-${order.order_number}`).emit('order-updated', {
        order_number: order.order_number,
        order_status: 'cancelled',
        payment_status: 'failed'
      });
    }

    res.json({
      success: true,
      message: 'Refund initiated successfully via Razorpay',
      data: { refund_id: refund.id, status: refund.status }
    });
  } catch (error) {
    console.error('Refund error:', error);
    next(error);
  }
};

module.exports = {
  createSubscription,
  verifySubscriptionPayment,
  cancelSubscription,
  getSubscriptionInvoices,
  handleSubscriptionWebhook,
  createOrderPayment,
  verifyOrderPayment,
  handleOrderWebhook,
  initiateRefund,
};
