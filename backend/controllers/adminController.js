const Cafe = require('../models/Cafe');
const Category = require('../models/Category');
const MenuItem = require('../models/MenuItem');
const Order = require('../models/Order');
const Subscription = require('../models/Subscription');
const SubscriptionHistory = require('../models/SubscriptionHistory');
const Feedback = require('../models/Feedback');
const QRCode = require('../models/QRCode');
const SubscriptionRequest = require('../models/SubscriptionRequest');
const Settings = require('../models/Settings');
const GlobalMedia = require('../models/GlobalMedia');
const SupportTicket = require('../models/SupportTicket');
const SystemLog = require('../models/SystemLog');
const DailyTokenCounter = require('../models/DailyTokenCounter');
const crypto = require('crypto');
const { withTransaction } = require('../utils/transaction');
const sendEmail = require('../utils/sendEmail');
const { welcomeTemplate, emailChangeOldTemplate, emailChangeNewTemplate } = require('../utils/emailTemplates');
const logger = require('../utils/logger');
const { DEFAULT_TIMEZONE, getStartOfBusinessDay, getEndOfBusinessDay } = require('../utils/dateTime');

const getCleanFrontendUrl = (req) => {
  const configured = process.env.FRONTEND_URL || process.env.ALLOWED_ORIGINS || '';
  const firstValid = configured
    .split(',')
    .map(s => s.trim().replace(/\/$/, ''))
    .find(s => s && !s.includes('*') && /^https?:\/\//i.test(s));
  if (firstValid) return firstValid;

  if (process.env.NODE_ENV !== 'production') {
    const host = req.get('host') || 'localhost:5000';
    const protocol = req.protocol || 'http';
    const feHost = host.includes('5000') ? host.replace('5000', '5173') : host;
    return `${protocol}://${feHost}`;
  }
  return 'https://whatthemenu.com';
};

const escapeRegex = (str) => String(str ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// @desc    Get admin dashboard stats
// @route   GET /api/admin/dashboard
const getDashboard = async (req, res, next) => {
  try {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
    sixMonthsAgo.setDate(1);
    sixMonthsAgo.setHours(0, 0, 0, 0);

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    thirtyDaysAgo.setHours(0, 0, 0, 0);

    // Parallel fetch all admin metrics in 1 shot
    const [
      totalCafes,
      activePlans,
      expiredPlans,
      suspendedCafes,
      monthlyRevenue,
      monthlyCashCollected,
      revenueHistory,
      dailyRevenueHistory,
      recentCafes,
      pendingRequests,
      openTickets,
      urgentTickets,
      recentTickets
    ] = await Promise.all([
      Cafe.countDocuments(),
      Subscription.countDocuments({ status: 'active' }),
      Subscription.countDocuments({ status: 'expired' }),
      Cafe.countDocuments({ subscription_status: 'suspended' }),
      Subscription.aggregate([
        { $match: { status: 'active' } },
        { $group: { _id: null, total: { $sum: '$price' } } }
      ]),
      SubscriptionHistory.aggregate([
        { $match: { created_at: { $gte: startOfMonth } } },
        { $group: { _id: null, total: { $sum: '$price' } } }
      ]),
      SubscriptionHistory.aggregate([
        { $match: { created_at: { $gte: sixMonthsAgo } } },
        { $group: { _id: { year: { $year: "$created_at" }, month: { $month: "$created_at" } }, total: { $sum: "$price" } } },
        { $sort: { "_id.year": -1, "_id.month": -1 } }
      ]),
      SubscriptionHistory.aggregate([
        { $match: { created_at: { $gte: thirtyDaysAgo } } },
        { $group: { _id: { year: { $year: "$created_at" }, month: { $month: "$created_at" }, day: { $dayOfMonth: "$created_at" } }, total: { $sum: "$price" } } },
        { $sort: { "_id.year": -1, "_id.month": -1, "_id.day": -1 } }
      ]),
      Cafe.find().sort({ created_at: -1 }).limit(5).select('name email subscription_status created_at').lean(),
      SubscriptionRequest.countDocuments({ status: 'pending' }),
      SupportTicket.countDocuments({ status: 'open' }),
      SupportTicket.countDocuments({ priority: 'urgent', status: { $in: ['open', 'in_progress'] } }),
      SupportTicket.find().populate('cafe_id', 'name email').sort({ created_at: -1 }).limit(5).lean()
    ]);

    res.json({
      success: true,
      data: {
        totalCafes,
        activePlans,
        expiredPlans,
        suspendedCafes,
        monthlyRevenue: monthlyRevenue[0]?.total || 0,
        monthlyCashCollected: monthlyCashCollected[0]?.total || 0,
        revenueHistory,
        dailyRevenueHistory,
        recentCafes,
        pendingRequests,
        openTickets,
        urgentTickets,
        recentTickets
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create a new cafe
// @route   POST /api/admin/cafes
const createCafe = async (req, res, next) => {
  try {
    const { name, email, phone, address, plan_name } = req.body;

    // Check if cafe exists
    const cafeExists = await Cafe.findOne({ email });
    if (cafeExists) {
      return res.status(400).json({
        success: false,
        message: 'Café with this email already exists'
      });
    }

    // Generate a secure temporary password (owner will never know this)
    const tempPassword = crypto.randomBytes(20).toString('hex');

    // Create cafe
    const cafe = await Cafe.create({
      name,
      email,
      password: tempPassword,
      phone,
      address,
      logo: req.file ? req.file.path : ''
    });

    // Determine subscription details based on plan
    let subscriptionData;

    if (plan_name === 'starter' || !plan_name) {
      const settings = await Settings.getSettings();
      const trialDays = settings.trial_days || 14;
      const trialEnd = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000);

      subscriptionData = {
        cafe_id: cafe._id,
        plan_name: 'starter',
        price: 0,
        status: 'active',
        start_date: Date.now(),
        end_date: trialEnd,
        trial_end_date: trialEnd
      };
    } else {
      const selectedPlan = plan_name === 'pro_plus' ? 'pro_plus' : 'pro';
      const settings = await Settings.getSettings();
      const planPrice = selectedPlan === 'pro_plus' ? (settings.pro_plus_price || 499) : (settings.pro_price || 299);
      subscriptionData = {
        cafe_id: cafe._id,
        plan_name: selectedPlan,
        price: planPrice,
        status: 'active',
        start_date: Date.now(),
        end_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) // 30 days
      };
    }

    await Subscription.create(subscriptionData);

    // Generate Set Password Token
    const resetToken = crypto.randomBytes(32).toString('hex');
    cafe.resetPasswordToken = crypto.createHash('sha256').update(resetToken).digest('hex');
    cafe.resetPasswordExpire = Date.now() + 24 * 60 * 60 * 1000; // 24 hours
    cafe.subscription_status = 'active';
    cafe.subscription = {
      plan_name: subscriptionData.plan_name,
      start_date: subscriptionData.start_date,
      end_date: subscriptionData.end_date,
      status: 'active'
    };
    await cafe.save();

    // Create reset url
    const resetUrl = `${getCleanFrontendUrl(req)}/set-password/${resetToken}`;

    const message = `Welcome to QR Menu SaaS!\n\nYour café account has been officially created.\nYour temporary password is: ${tempPassword}\n\nPlease set your new password using this link: ${resetUrl}`;

    const html = welcomeTemplate(resetUrl, cafe.name, tempPassword);

    const safeCafeData = cafe.toJSON();

    try {
      await sendEmail({
        email: cafe.email,
        subject: 'Welcome to QR Menu SaaS - Set Your Password',
        message,
        html
      });
    } catch (err) {
      console.error(err);
      cafe.resetPasswordToken = undefined;
      cafe.resetPasswordExpire = undefined;
      await cafe.save();
      return res.status(201).json({
        success: true,
        message: 'Café created successfully, but email could not be sent.',
        data: safeCafeData,
        ...(process.env.NODE_ENV !== 'production' && { resetToken })
      });
    }

    res.status(201).json({
      success: true,
      data: safeCafeData,
      message: 'Café created and welcome email sent!'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all cafes (paginated)
// @route   GET /api/admin/cafes
const getCafes = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 10), 100);
    const search = (req.query.search || '').trim();

    const query = search
      ? {
        $or: [
          { name: { $regex: escapeRegex(search), $options: 'i' } },
          { email: { $regex: escapeRegex(search), $options: 'i' } },
          { slug: { $regex: escapeRegex(search), $options: 'i' } }
        ]
      }
      : {};

    const total = await Cafe.countDocuments(query);
    const cafes = await Cafe.find(query)
      .sort({ created_at: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select('-password -razorpay_key_secret -razorpay_webhook_secret -active_sessions');

    // Get subscription info for each cafe
    const cafesWithSubs = await Promise.all(
      cafes.map(async (cafe) => {
        const subscription = await Subscription.findOne({ cafe_id: cafe._id })
          .sort({ created_at: -1 });
        return {
          ...cafe.toObject(),
          subscription
        };
      })
    );

    res.json({
      success: true,
      data: cafesWithSubs,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single café
// @route   GET /api/admin/cafes/:id
const getCafe = async (req, res, next) => {
  try {
    const cafe = await Cafe.findById(req.params.id).select('-password -razorpay_key_secret -razorpay_webhook_secret -active_sessions');
    if (!cafe) {
      return res.status(404).json({ success: false, message: 'Café not found' });
    }

    const subscription = await Subscription.findOne({ cafe_id: cafe._id })
      .sort({ created_at: -1 });

    const orderCount = await Order.countDocuments({ cafe_id: cafe._id });
    const menuItemCount = await MenuItem.countDocuments({ cafe_id: cafe._id });

    res.json({
      success: true,
      data: {
        ...cafe.toObject(),
        subscription,
        orderCount,
        menuItemCount
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update café
// @route   PUT /api/admin/cafes/:id
const updateCafe = async (req, res, next) => {
  try {
    const { name, phone, address, email, plan_name, is_active, subscription_status } = req.body;
    const updateData = {};
    let oldEmail = null;
    let newEmail = null;

    // Fetch the existing cafe to check for email changes
    const existingCafe = await Cafe.findById(req.params.id);
    if (!existingCafe) {
      return res.status(404).json({ success: false, message: 'Café not found' });
    }

    if (name) updateData.name = name;
    if (phone) updateData.phone = phone;
    if (address) updateData.address = address;
    if (typeof is_active === 'boolean') {
      updateData.is_active = is_active;
      if (!is_active) updateData.active_sessions = [];
    }
    if (subscription_status) {
      updateData.subscription_status = subscription_status;
      updateData['subscription.status'] = subscription_status;
      if (subscription_status !== 'active') updateData.active_sessions = [];
    }

    if (plan_name) {
      updateData['subscription.plan_name'] = plan_name;

      const latestSub = await Subscription.findOne({ cafe_id: req.params.id }).sort({ created_at: -1 });
      if (latestSub) {
        latestSub.plan_name = plan_name;
        await latestSub.save();
      }
    }

    // Check if email is changing
    if (email && email !== existingCafe.email) {
      updateData.email = email;
      oldEmail = existingCafe.email;
      newEmail = email;
    }

    if (req.file) updateData.logo = req.file.path;

    const cafe = await Cafe.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    ).select('-password -razorpay_key_secret -razorpay_webhook_secret -active_sessions');

    // Send email change notifications if the email was changed
    if (oldEmail && newEmail) {
      // Send to OLD email
      try {
        await sendEmail({
          email: oldEmail,
          subject: 'Security Alert: Your Email Address was Changed',
          message: `Your email address for ${cafe.name} has been changed to ${newEmail}. If you did not authorize this, contact support.`,
          html: emailChangeOldTemplate(cafe.name, newEmail)
        });
      } catch (err) {
        console.error('Failed to send email change alert to old email:', err);
      }

      // Send to NEW email
      try {
        await sendEmail({
          email: newEmail,
          subject: 'Welcome! Your Email Address was Updated',
          message: `Your email address has been updated. This is now the official contact for ${cafe.name}.`,
          html: emailChangeNewTemplate(cafe.name)
        });
      } catch (err) {
        console.error('Failed to send email change alert to new email:', err);
      }
    }

    res.json({ success: true, data: cafe });
  } catch (error) {
    next(error);
  }
};

// @desc    Suspend café
// @route   PUT /api/admin/cafes/:id/suspend
const suspendCafe = async (req, res, next) => {
  try {
    const cafe = await Cafe.findByIdAndUpdate(
      req.params.id,
      {
        subscription_status: 'suspended',
        is_active: false,
        active_sessions: []
      },
      { new: true }
    ).select('-password');

    if (!cafe) {
      return res.status(404).json({ success: false, message: 'Café not found' });
    }

    // Also suspend subscription
    await Subscription.updateMany(
      { cafe_id: cafe._id, status: 'active' },
      { status: 'suspended' }
    );

    // Emit socket event to log out owner and disconnect sockets
    const io = req.app.get('io');
    if (io) {
      io.to(`cafe-${cafe._id}`).emit('account-suspended', {
        message: 'Your account was suspended by the admin. Please contact support at support@qrmenu.com or 1-800-QR-MENU.'
      });
      if (typeof io.in === 'function') {
        io.in(`cafe-${cafe._id}`).disconnectSockets(true);
      }
    }

    logger.security('SECURITY_PRIVILEGED_ACTION', {
      action: 'SUSPEND_CAFE',
      target_cafe_id: cafe._id,
      admin_id: req.user?._id,
      ip: req.ip,
      request_id: req.id
    });

    res.json({ success: true, data: cafe, message: 'Café suspended successfully' });
  } catch (error) {
    next(error);
  }
};

// @desc    Activate café (un-suspend mid-cycle, or admin-authorize extension for expired café)
// @route   PUT /api/admin/cafes/:id/activate
const activateCafe = async (req, res, next) => {
  try {
    const existingCafe = await Cafe.findById(req.params.id);
    if (!existingCafe) {
      return res.status(404).json({ success: false, message: 'Café not found' });
    }

    const { plan_name, duration_days, end_date, amount, note } = req.body || {};
    const now = new Date();
    const existingEnd = existingCafe.subscription?.end_date ? new Date(existingCafe.subscription.end_date) : null;
    const isExpiredOrMissing = !existingEnd || existingEnd <= now;
    const hasExplicitExtension = Boolean(duration_days || end_date);

    if (isExpiredOrMissing && !hasExplicitExtension) {
      return res.status(400).json({
        success: false,
        message: 'This café subscription has expired. To activate without online payment, authorize a duration (e.g. 30 days) or future expiry date.'
      });
    }

    let cafe;
    if (hasExplicitExtension) {
      let newEndDate;
      if (end_date) {
        newEndDate = new Date(end_date);
      } else {
        const days = Math.min(Math.max(1, parseInt(duration_days, 10) || 30), 3650);
        const base = existingEnd && existingEnd > now ? new Date(existingEnd) : new Date(now);
        base.setDate(base.getDate() + days);
        newEndDate = base;
      }

      if (Number.isNaN(newEndDate.getTime()) || newEndDate <= now) {
        return res.status(400).json({
          success: false,
          message: 'Authorized expiry date must be in the future'
        });
      }

      const targetPlan = ['starter', 'pro', 'pro_plus'].includes(plan_name)
        ? plan_name
        : (existingCafe.subscription?.plan_name || 'starter');
      const totalDays = Math.ceil((newEndDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      const billingCycle = totalDays >= 300 ? 'yearly' : 'monthly';
      const authorizedPrice = Math.max(0, Number(amount) || 0);

      existingCafe.subscription_status = 'active';
      existingCafe.is_active = true;
      existingCafe.subscription = {
        plan_name: targetPlan,
        billing_cycle: billingCycle,
        start_date: now,
        end_date: newEndDate,
        status: 'active'
      };
      existingCafe.upcoming_subscription = undefined;
      await existingCafe.save({ validateBeforeSave: false });
      cafe = await Cafe.findById(existingCafe._id)
        .select('-password -razorpay_key_secret -razorpay_webhook_secret -active_sessions');

      await Subscription.findOneAndUpdate(
        { cafe_id: cafe._id },
        {
          plan_name: targetPlan,
          price: authorizedPrice,
          start_date: now,
          end_date: newEndDate,
          status: 'active',
          billing_cycle: billingCycle,
          next_billing_date: newEndDate
        },
        { upsert: true, new: true }
      );

      await SubscriptionHistory.create({
        cafe_id: cafe._id,
        plan_name: targetPlan,
        price: authorizedPrice,
        start_date: now,
        end_date: newEndDate,
        status: 'active',
        payment_provider: 'admin_authorized',
        payment_method: 'admin_override'
      });

      const io = req.app.get('io');
      if (io) {
        io.to(`cafe-${cafe._id}`).emit('subscription-activated', {
          plan_name: targetPlan,
          billing_cycle: billingCycle,
          amount: authorizedPrice,
          payment_method: 'admin_authorized'
        });
      }

      logger.security('SECURITY_PRIVILEGED_ACTION', {
        action: 'ADMIN_AUTHORIZED_SUBSCRIPTION',
        target_cafe_id: cafe._id,
        plan_name: targetPlan,
        end_date: newEndDate,
        amount: authorizedPrice,
        note: typeof note === 'string' ? note.slice(0, 200) : '',
        admin_id: req.user?._id,
        ip: req.ip,
        request_id: req.id
      });

      return res.json({
        success: true,
        data: cafe,
        message: `Café activated under ${targetPlan.toUpperCase()} until ${newEndDate.toLocaleDateString()} (Admin Authorized)`
      });
    }

    // Standard un-suspend when existing end_date is still in the future
    cafe = await Cafe.findByIdAndUpdate(
      req.params.id,
      {
        subscription_status: 'active',
        'subscription.status': 'active',
        is_active: true
      },
      { new: true }
    ).select('-password -razorpay_key_secret -razorpay_webhook_secret -active_sessions');

    await Subscription.updateMany(
      { cafe_id: cafe._id, status: { $in: ['suspended', 'expired'] } },
      { status: 'active' }
    );

    logger.security('SECURITY_PRIVILEGED_ACTION', {
      action: 'ACTIVATE_CAFE',
      target_cafe_id: cafe._id,
      admin_id: req.user?._id,
      ip: req.ip,
      request_id: req.id
    });

    res.json({ success: true, data: cafe, message: 'Café activated successfully' });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete café and all related data
// @route   DELETE /api/admin/cafes/:id
const deleteCafe = async (req, res, next) => {
  try {
    const cafe = await Cafe.findById(req.params.id);
    if (!cafe) {
      return res.status(404).json({ success: false, message: 'Café not found' });
    }

    // Atomic multi-document deletion of tenant operational records
    // NOTE: OrderRevenue and SubscriptionHistory are permanently preserved for legal, tax, and audit compliance.
    await withTransaction(async (session) => {
      const opts = session ? { session } : {};
      await Category.deleteMany({ cafe_id: cafe._id }, opts);
      await MenuItem.deleteMany({ cafe_id: cafe._id }, opts);
      await Order.deleteMany({ cafe_id: cafe._id }, opts);
      await Feedback.deleteMany({ cafe_id: cafe._id }, opts);
      await Subscription.deleteMany({ cafe_id: cafe._id }, opts);
      await QRCode.deleteMany({ cafe_id: cafe._id }, opts);
      await DailyTokenCounter.deleteMany({ cafe_id: cafe._id }, opts);
      await Cafe.findByIdAndDelete(cafe._id, opts);
    });

    logger.security('SECURITY_PRIVILEGED_ACTION', {
      action: 'DELETE_CAFE',
      target_cafe_id: cafe._id,
      target_cafe_name: cafe.name,
      admin_id: req.user?._id,
      ip: req.ip,
      request_id: req.id
    });

    res.json({ success: true, message: 'Café and all related operational data deleted successfully' });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all subscriptions
// @route   GET /api/admin/subscriptions
const getSubscriptions = async (req, res, next) => {
  try {
    const rawSubs = await Subscription.find()
      .sort({ created_at: -1 })
      .lean();

    const cafeIds = [...new Set(rawSubs.map(s => s.cafe_id).filter(Boolean).map(String))];
    const cafes = cafeIds.length > 0
      ? await Cafe.find({ _id: { $in: cafeIds } }).select('name email').lean()
      : [];
    const cafeMap = new Map(cafes.map(c => [String(c._id), c]));

    const subscriptions = rawSubs.map(sub => {
      const cafeDoc = sub.cafe_id ? (cafeMap.get(String(sub.cafe_id)) || null) : null;
      return {
        ...sub,
        raw_cafe_id: sub.cafe_id ? String(sub.cafe_id) : null,
        cafe_deleted: Boolean(sub.cafe_id && !cafeDoc),
        cafe_id: cafeDoc
      };
    });

    res.json({ success: true, data: subscriptions });
  } catch (error) {
    next(error);
  }
};

// @desc    Update subscription
// @route   PUT /api/admin/subscriptions/:id
const updateSubscription = async (req, res, next) => {
  try {
    const { plan_name, status, end_date } = req.body;
    const updateData = {};

    if (plan_name) {
      const settings = await Settings.getSettings();
      updateData.plan_name = plan_name;
      updateData.price = plan_name === 'pro_plus'
        ? (settings.pro_plus_price || 499)
        : plan_name === 'pro'
          ? (settings.pro_price || 299)
          : (settings.starter_price || 199);
    }
    if (status) updateData.status = status;
    if (end_date) updateData.end_date = end_date;

    const subscription = await Subscription.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true }
    ).populate('cafe_id', 'name email');

    if (!subscription) {
      return res.status(404).json({ success: false, message: 'Subscription not found' });
    }

    const cafeUpdate = {};
    if (plan_name) cafeUpdate['subscription.plan_name'] = plan_name;
    if (end_date) cafeUpdate['subscription.end_date'] = end_date;
    if (status) {
      cafeUpdate.subscription_status = status;
      cafeUpdate['subscription.status'] = status;
      cafeUpdate.is_active = status === 'active';
      if (status !== 'active') {
        cafeUpdate.active_sessions = [];
      }
    }

    if (subscription.cafe_id?._id && Object.keys(cafeUpdate).length > 0) {
      await Cafe.findByIdAndUpdate(subscription.cafe_id._id, cafeUpdate);

      if (status === 'suspended' || status === 'expired') {
        const io = req.app.get('io');
        if (io) {
          if (status === 'suspended') {
            io.to(`cafe-${subscription.cafe_id._id}`).emit('account-suspended', {
              message: 'Your account was suspended by the admin. Please contact support at support@qrmenu.com or 1-800-QR-MENU.'
            });
          }
          if (typeof io.in === 'function') {
            io.in(`cafe-${subscription.cafe_id._id}`).disconnectSockets(true);
          }
        }
      }
    }

    res.json({ success: true, data: subscription });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all subscription requests
// @route   GET /api/admin/subscription-requests
const getSubscriptionRequests = async (req, res, next) => {
  try {
    const requests = await SubscriptionRequest.find()
      .populate('cafe_id', 'name email')
      .sort({ created_at: -1 });

    res.json({ success: true, data: requests });
  } catch (error) {
    next(error);
  }
};

// @desc    Approve subscription request
// @route   PUT /api/admin/subscription-requests/:id/approve
const approveSubscriptionRequest = async (req, res, next) => {
  try {
    const request = await SubscriptionRequest.findById(req.params.id);
    if (!request) {
      return res.status(404).json({ success: false, message: 'Request not found' });
    }

    if (request.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Request is not pending' });
    }

    const cafe = await Cafe.findById(request.cafe_id);
    if (!cafe) {
      return res.status(404).json({ success: false, message: 'Associated café no longer exists' });
    }

    request.status = 'approved';
    await request.save();

    const now = new Date();

    if (cafe.subscription?.end_date && new Date(cafe.subscription.end_date) > now && cafe.subscription.status === 'active') {
      cafe.upcoming_subscription = {
        plan_name: request.plan_name,
        duration_days: 30
      };
      await cafe.save({ validateBeforeSave: false });
    } else {
      const endDate = new Date();
      endDate.setDate(endDate.getDate() + 30); // 30 day subscription

      cafe.subscription_status = 'active';
      cafe.is_active = true;
      cafe.subscription = {
        plan_name: request.plan_name,
        start_date: new Date(),
        end_date: endDate,
        status: 'active'
      };
      cafe.upcoming_subscription = undefined;
      await cafe.save({ validateBeforeSave: false });

      // Update or create active subscription
      await Subscription.findOneAndUpdate(
        { cafe_id: request.cafe_id },
        {
          plan_name: request.plan_name,
          price: request.amount,
          start_date: new Date(),
          end_date: endDate,
          status: 'active'
        },
        { upsert: true, new: true }
      );

      // Create permanent history record
      await SubscriptionHistory.create({
        cafe_id: request.cafe_id,
        plan_name: request.plan_name,
        price: request.amount,
        start_date: new Date(),
        end_date: endDate,
        status: 'active'
      });
    }

    res.json({ success: true, data: request, message: 'Subscription approved' });
  } catch (error) {
    next(error);
  }
};

// @desc    Reject subscription request
// @route   PUT /api/admin/subscription-requests/:id/reject
const rejectSubscriptionRequest = async (req, res, next) => {
  try {
    const request = await SubscriptionRequest.findById(req.params.id);
    if (!request) {
      return res.status(404).json({ success: false, message: 'Request not found' });
    }

    request.status = 'rejected';
    await request.save();

    res.json({ success: true, data: request, message: 'Subscription rejected' });
  } catch (error) {
    next(error);
  }
};

// @desc    Get platform settings
// @route   GET /api/admin/settings
const getSettings = async (req, res, next) => {
  try {
    const settings = await Settings.getSettings();
    res.json({ success: true, data: settings });
  } catch (error) {
    next(error);
  }
};

// @desc    Update platform settings
// @route   PUT /api/admin/settings
const updateSettings = async (req, res, next) => {
  try {
    const { trial_days, currency, tax_rate, payment_live_mode, platform_name, contact_email, support_phone, support_whatsapp, support_hours, starter_price, pro_price, pro_plus_price, yearly_discount_percentage, maintenance_mode, starter_features, pro_features, pro_plus_features } = req.body;
    const settings = await Settings.getSettings();

    if (trial_days !== undefined) settings.trial_days = Number(trial_days);
    if (currency) settings.currency = currency;
    if (tax_rate !== undefined) settings.tax_rate = Number(tax_rate);
    if (payment_live_mode !== undefined) settings.payment_live_mode = payment_live_mode;
    if (platform_name) settings.platform_name = platform_name;
    if (contact_email) settings.contact_email = contact_email;
    if (support_phone) settings.support_phone = support_phone;
    if (support_whatsapp) settings.support_whatsapp = support_whatsapp;
    if (support_hours) settings.support_hours = support_hours;
    if (starter_price !== undefined) settings.starter_price = Number(starter_price);
    if (pro_price !== undefined) settings.pro_price = Number(pro_price);
    if (pro_plus_price !== undefined) settings.pro_plus_price = Number(pro_plus_price);
    if (yearly_discount_percentage !== undefined) settings.yearly_discount_percentage = Number(yearly_discount_percentage);
    if (maintenance_mode !== undefined) settings.maintenance_mode = maintenance_mode;
    if (starter_features !== undefined) settings.starter_features = starter_features;
    if (pro_features !== undefined) settings.pro_features = pro_features;
    if (pro_plus_features !== undefined) settings.pro_plus_features = pro_plus_features;

    await settings.save();

    // Broadcast setting changes to all connected clients
    const io = req.app.get('io');
    if (io) {
      io.emit('settings-updated');
    }

    logger.security('SECURITY_PRIVILEGED_ACTION', {
      action: 'UPDATE_GLOBAL_SETTINGS',
      admin_id: req.user?._id,
      ip: req.ip,
      request_id: req.id
    });

    res.json({ success: true, data: settings, message: 'Settings saved successfully' });
  } catch (error) {
    next(error);
  }
};

// ============ GLOBAL MEDIA ============

// @desc    Upload global media image
// @route   POST /api/admin/media
const uploadGlobalMedia = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please upload an image file' });
    }

    const media = await GlobalMedia.create({
      image_url: req.file.path,
      file_name: req.body.file_name || req.file.originalname,
      category: req.body.category || 'General'
    });

    res.status(201).json({ success: true, data: media });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all global media
// @route   GET /api/admin/media
const getGlobalMedia = async (req, res, next) => {
  try {
    const media = await GlobalMedia.find().sort({ created_at: -1 });
    res.json({ success: true, data: media });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete global media
// @route   DELETE /api/admin/media/:id
const deleteGlobalMedia = async (req, res, next) => {
  try {
    const media = await GlobalMedia.findById(req.params.id);
    if (!media) {
      return res.status(404).json({ success: false, message: 'Media not found' });
    }

    // Safely remove asset from Cloudinary storage if hosted on Cloudinary
    if (media.image_url && media.image_url.includes('cloudinary.com')) {
      try {
        const upload = require('../middleware/upload');
        const matches = media.image_url.match(/\/upload\/(?:v\d+\/)?(.+?)\.[a-zA-Z0-9]+$/);
        if (matches && matches[1]) {
          await upload.cloudinary.uploader.destroy(matches[1]);
        }
      } catch (cErr) {
        console.warn('Cloudinary destroy warning:', cErr.message);
      }
    }

    await GlobalMedia.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Media deleted successfully' });
  } catch (error) {
    next(error);
  }
};

// @desc    Get subscription history for a cafe
// @route   GET /api/admin/subscriptions/:cafeId/history
const getSubscriptionHistory = async (req, res, next) => {
  try {
    const history = await SubscriptionHistory.find({ cafe_id: req.params.cafeId })
      .sort({ created_at: -1 });
    res.json({ success: true, data: history });
  } catch (error) {
    next(error);
  }
};

// @desc    Get platform revenue history with year/month/day drill-down
// @route   GET /api/admin/revenue?view=yearly|monthly|daily&year=2026&month=7
const getRevenueHistory = async (req, res, next) => {
  try {
    const { view = 'monthly', year, month } = req.query;
    const targetYear = Number(year) || new Date().getFullYear();

    let matchStage = {};

    if (view === 'monthly' && year) {
      const startOfYear = getStartOfBusinessDay(new Date(Date.UTC(targetYear, 0, 1)));
      const endOfYear   = getEndOfBusinessDay(new Date(Date.UTC(targetYear, 11, 31)));
      matchStage.created_at = { $gte: startOfYear, $lte: endOfYear };
    } else if (view === 'daily' && year && month) {
      const targetMonth = Number(month);
      const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
      const startOfMonth = getStartOfBusinessDay(new Date(Date.UTC(targetYear, targetMonth - 1, 1)));
      const endOfMonth   = getEndOfBusinessDay(new Date(Date.UTC(targetYear, targetMonth - 1, lastDay)));
      matchStage.created_at = { $gte: startOfMonth, $lte: endOfMonth };
    } else if (view === 'yearly') {
      const startFiveYears = getStartOfBusinessDay(new Date(Date.UTC(new Date().getFullYear() - 4, 0, 1)));
      matchStage.created_at = { $gte: startFiveYears };
    }

    let groupId;
    let sortStage;
    if (view === 'yearly') {
      groupId = { year: { $year: { date: '$created_at', timezone: DEFAULT_TIMEZONE } } };
      sortStage = { '_id.year': -1 };
    } else if (view === 'daily') {
      groupId = {
        year:  { $year:  { date: '$created_at', timezone: DEFAULT_TIMEZONE } },
        month: { $month: { date: '$created_at', timezone: DEFAULT_TIMEZONE } },
        day:   { $dayOfMonth: { date: '$created_at', timezone: DEFAULT_TIMEZONE } }
      };
      sortStage = { '_id.year': -1, '_id.month': -1, '_id.day': -1 };
    } else {
      groupId = {
        year:  { $year:  { date: '$created_at', timezone: DEFAULT_TIMEZONE } },
        month: { $month: { date: '$created_at', timezone: DEFAULT_TIMEZONE } }
      };
      sortStage = { '_id.year': -1, '_id.month': -1 };
    }

    const startOfTargetYear = getStartOfBusinessDay(new Date(Date.UTC(targetYear, 0, 1)));
    const endOfTargetYear   = getEndOfBusinessDay(new Date(Date.UTC(targetYear, 11, 31)));

    const [history, availableYearsAgg, monthsWithDataAgg, latestDoc] = await Promise.all([
      SubscriptionHistory.aggregate([
        { $match: matchStage },
        { $group: { _id: groupId, total: { $sum: '$price' }, count: { $sum: 1 } } },
        { $sort: sortStage }
      ]),
      SubscriptionHistory.aggregate([
        { $group: { _id: { year: { $year: { date: '$created_at', timezone: DEFAULT_TIMEZONE } } } } },
        { $sort: { '_id.year': -1 } }
      ]),
      SubscriptionHistory.aggregate([
        { $match: { created_at: { $gte: startOfTargetYear, $lte: endOfTargetYear } } },
        {
          $group: {
            _id: { month: { $month: { date: '$created_at', timezone: DEFAULT_TIMEZONE } } },
            total: { $sum: '$price' },
            count: { $sum: 1 }
          }
        },
        { $sort: { '_id.month': 1 } }
      ]),
      SubscriptionHistory.findOne().sort({ created_at: -1 }).select('created_at').lean()
    ]);

    const availableYearsList = availableYearsAgg.map(y => y._id.year).filter(Boolean);
    const currentYear = new Date().getFullYear();
    if (!availableYearsList.includes(currentYear)) {
      availableYearsList.unshift(currentYear);
    }

    const monthsWithData = monthsWithDataAgg
      .filter(m => m._id?.month)
      .map(m => ({ month: m._id.month, total: m.total, count: m.count }));

    let latestPeriod = null;
    if (latestDoc?.created_at) {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: DEFAULT_TIMEZONE,
        year: 'numeric',
        month: 'numeric'
      }).formatToParts(new Date(latestDoc.created_at));
      const lYear = Number(parts.find(p => p.type === 'year')?.value);
      const lMonth = Number(parts.find(p => p.type === 'month')?.value);
      if (lYear && lMonth) latestPeriod = { year: lYear, month: lMonth };
    }

    res.json({
      success: true,
      data: {
        view,
        year: year ? Number(year) : null,
        month: month ? Number(month) : null,
        history,
        availableYears: availableYearsList,
        monthsWithData,
        latestPeriod
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all subscription payments across all cafes
// @route   GET /api/admin/payments
const getAllPayments = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 20), 100);

    const total = await SubscriptionHistory.countDocuments();
    const payments = await SubscriptionHistory.find()
      .populate('cafe_id', 'name email phone')
      .sort({ created_at: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    res.json({
      success: true,
      data: payments,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get system error logs
// @route   GET /api/admin/logs
const getSystemLogs = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 20), 100);

    const total = await SystemLog.countDocuments();
    const logs = await SystemLog.find()
      .populate('user_id', 'name email')
      .sort({ created_at: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    res.json({
      success: true,
      data: logs,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Clear system error logs
// @route   DELETE /api/admin/logs/clear
const clearSystemLogs = async (req, res, next) => {
  try {
    await SystemLog.deleteMany({});
    logger.security('SECURITY_PRIVILEGED_ACTION', {
      action: 'CLEAR_SYSTEM_LOGS',
      admin_id: req.user?._id,
      ip: req.ip,
      request_id: req.id
    });
    res.json({ success: true, message: 'All system logs cleared' });
  } catch (error) {
    next(error);
  }
};

// @desc    Get payment health and reconciliation backlog metrics
// @route   GET /api/admin/monitoring/payment-health
const getPaymentMonitoring = async (req, res, next) => {
  try {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const fiveMinsAgo = new Date(Date.now() - 5 * 60 * 1000);
    const thirtyMinsAgo = new Date(Date.now() - 30 * 60 * 1000);

    const [
      failedPayments24h,
      successfulPayments24h,
      pendingReconciliationBacklog,
      webhookFailures24h
    ] = await Promise.all([
      Order.countDocuments({
        payment_status: 'failed',
        created_at: { $gte: twentyFourHoursAgo }
      }),
      Order.countDocuments({
        payment_status: { $in: ['received', 'completed'] },
        created_at: { $gte: twentyFourHoursAgo }
      }),
      Order.countDocuments({
        payment_status: 'pending',
        order_status: { $ne: 'cancelled' },
        payment_provider: 'razorpay',
        created_at: { $gte: thirtyMinsAgo, $lte: fiveMinsAgo }
      }),
      require('../models/WebhookLog').countDocuments({
        status: 'failed',
        created_at: { $gte: twentyFourHoursAgo }
      })
    ]);

    const isAttentionRequired = pendingReconciliationBacklog > 10 || webhookFailures24h > 10;

    res.json({
      success: true,
      data: {
        status: isAttentionRequired ? 'ATTENTION_REQUIRED' : 'HEALTHY',
        pending_reconciliation_backlog: pendingReconciliationBacklog,
        failed_payments_24h: failedPayments24h,
        successful_payments_24h: successfulPayments24h,
        webhook_failures_24h: webhookFailures24h,
        timestamp: new Date().toISOString()
      }
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getDashboard,
  createCafe,
  getCafes,
  getCafe,
  updateCafe,
  suspendCafe,
  activateCafe,
  deleteCafe,
  getSubscriptions,
  updateSubscription,
  getSubscriptionRequests,
  approveSubscriptionRequest,
  rejectSubscriptionRequest,
  getSettings,
  updateSettings,
  getGlobalMedia,
  uploadGlobalMedia,
  deleteGlobalMedia,
  getSubscriptionHistory,
  getRevenueHistory,
  getAllPayments,
  getSystemLogs,
  clearSystemLogs,
  getPaymentMonitoring
};
