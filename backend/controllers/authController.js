const Admin = require('../models/Admin');
const Cafe = require('../models/Cafe');
const Subscription = require('../models/Subscription');
const Settings = require('../models/Settings');
const SubscriptionRequest = require('../models/SubscriptionRequest');
const { generateToken } = require('../utils/jwt');
const crypto = require('crypto');
const sendEmail = require('../utils/sendEmail');
const { resetPasswordTemplate } = require('../utils/emailTemplates');
const logger = require('../utils/logger');
const { resolveCafeSubscriptionLifecycle, isCafeSubscriptionActive } = require('../utils/subscriptionLifecycle');

// Helper to determine clean Frontend URL for emails (never trust arbitrary unvalidated Host headers)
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

// @desc    Forgot password
// @route   POST /api/auth/forgotpassword
const forgotPassword = async (req, res, next) => {
  try {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!rawEmail) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
    }

    const cafe = await Cafe.findOne({ email: rawEmail });

    // Prevent account enumeration and skip deactivated/demo accounts
    if (!cafe || cafe.is_active === false || cafe.email === 'cafe@demo.com') {
      return res.status(200).json({
        success: true,
        message: 'If an account with that email exists, password reset instructions have been sent.'
      });
    }

    // Get reset token
    const resetToken = cafe.getResetPasswordToken();
    await cafe.save({ validateBeforeSave: false });

    // Create reset url
    const baseUrl = getCleanFrontendUrl(req);
    const resetUrl = `${baseUrl}/set-password/${resetToken}`;

    const message = `You are receiving this email because you (or someone else) requested a password reset. Please reset your password here: \n\n ${resetUrl}`;
    const html = resetPasswordTemplate(resetUrl);

    try {
      await sendEmail({
        email: cafe.email,
        subject: 'Password reset instructions',
        message,
        html
      });

      return res.status(200).json({
        success: true,
        message: 'If an account with that email exists, password reset instructions have been sent.'
      });
    } catch (error) {
      console.error('Password reset email failed:', error.message);
      cafe.resetPasswordToken = undefined;
      cafe.resetPasswordExpire = undefined;
      await cafe.save({ validateBeforeSave: false });

      return res.status(500).json({ success: false, message: 'Email could not be sent. Please try again later.' });
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Set password via email token
// @route   POST /api/auth/set-password/:token
const setPassword = async (req, res, next) => {
  try {
    const rawToken = typeof req.params?.token === 'string' ? req.params.token.trim() : '';
    const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawToken || !newPassword || newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Valid token and password of at least 6 characters are required'
      });
    }

    // Get hashed token
    const resetPasswordToken = crypto
      .createHash('sha256')
      .update(rawToken)
      .digest('hex');

    const cafe = await Cafe.findOne({
      resetPasswordToken,
      resetPasswordExpire: { $gt: Date.now() }
    }).select('+password +resetPasswordToken +resetPasswordExpire +active_sessions');

    if (!cafe) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired password reset token'
      });
    }

    if (cafe.is_active === false) {
      return res.status(403).json({
        success: false,
        message: 'Account has been deactivated. Please contact platform administration.'
      });
    }

    const token = generateToken(cafe._id, 'owner');

    // Set new password and revoke all existing sessions to block compromised devices
    cafe.password = newPassword;
    cafe.resetPasswordToken = undefined;
    cafe.resetPasswordExpire = undefined;
    cafe.active_sessions = [{
      token,
      device_info: 'Password Reset',
      last_active: Date.now()
    }];
    await cafe.save();

    const io = req.app?.get?.('io');
    if (io && typeof io.in === 'function') {
      io.in(`cafe-${cafe._id}`).disconnectSockets(true);
    }

    res.json({
      success: true,
      message: 'Password reset successfully',
      data: {
        token,
        user: {
          id: cafe._id,
          name: cafe.name,
          email: cafe.email,
          role: 'owner'
        }
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Login (Admin or Cafe Owner)
// @route   POST /api/auth/login
const login = async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email and password'
      });
    }

    // Check admin first
    let user = await Admin.findOne({ email }).select('+password');
    let role = 'superadmin';

    // If not admin, check cafe owner
    if (!user) {
      user = await Cafe.findOne({ email }).select('+password +active_sessions');
      role = 'owner';
    }

    if (!user) {
      logger.security('SECURITY_FAILED_LOGIN', { ip: req.ip, email, reason: 'Account not found', request_id: req.id });
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    // Check account status and maintenance mode for owners
    if (role === 'owner') {
      if (user.is_active === false) {
        logger.security('SECURITY_SUSPENDED_LOGIN_ATTEMPT', { ip: req.ip, email, user_id: user._id, reason: 'Account deactivated', request_id: req.id });
        return res.status(403).json({
          success: false,
          message: 'Account has been deactivated. Please contact platform administration.'
        });
      }

      const settings = await Settings.getSettings();
      if (settings.maintenance_mode) {
        return res.status(503).json({
          success: false,
          message: 'The platform is currently under maintenance. Please try again later.'
        });
      }
    }

    const isMatch = await user.matchPassword(password);
    if (!isMatch) {
      logger.security('SECURITY_FAILED_LOGIN', { ip: req.ip, email, user_id: user._id, reason: 'Invalid password', request_id: req.id });
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    if (role === 'owner') {
      await resolveCafeSubscriptionLifecycle(user, req.app?.get?.('io'));
      if (!user.active_sessions) user.active_sessions = [];
      
      // Clean up expired sessions (older than 7 days)
      const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
      user.active_sessions = user.active_sessions.filter(s => (Date.now() - new Date(s.last_active || Date.now()).getTime()) < SEVEN_DAYS);

      const token = generateToken(user._id, role);
      
      const ua = req.headers['user-agent'] || 'Unknown Device';
      let device_info = 'Unknown Device';
      if (ua !== 'Unknown Device') {
        const browserMatch = /(chrome|safari|firefox|edge|opera)/i.exec(ua);
        const browser = browserMatch ? browserMatch[0] : 'Browser';
        const osMatch = /(windows|macintosh|android|iphone|ipad|linux)/i.exec(ua);
        const os = osMatch ? osMatch[0] : 'OS';
        device_info = `${browser.charAt(0).toUpperCase() + browser.slice(1)} on ${os === 'macintosh' ? 'Mac' : os.charAt(0).toUpperCase() + os.slice(1)}`;
      }

      user.active_sessions.push({ token, device_info, last_active: Date.now() });
      user.markModified('active_sessions');
      try {
        await user.save({ validateBeforeSave: false });
      } catch (saveErr) {
        logger.warn('Failed to persist active session on login, updating via updateOne: ' + saveErr.message);
        await Cafe.updateOne(
          { _id: user._id },
          { $push: { active_sessions: { token, device_info, last_active: new Date() } } }
        ).catch(() => {});
      }

      return res.json({
        success: true,
        data: {
          token,
          user: {
            id: user._id,
            name: user.name,
            email: user.email,
            role
          }
        }
      });
    }

    // For admin, include token_version so logout invalidates existing admin JWTs
    const token = generateToken(user._id, role, user.token_version || 0);
    return res.json({
      success: true,
      data: {
        token,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role
        }
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get current logged in user
// @route   GET /api/auth/me
const getMe = async (req, res, next) => {
  try {
    let user = req.user;
    let pendingRequest = null;
    let subscription = user.subscription;
    
    if (user.role === 'owner') {
      user = await resolveCafeSubscriptionLifecycle(user, req.app?.get?.('io')) || user;
      subscription = user.subscription;
      pendingRequest = await SubscriptionRequest.findOne({ cafe_id: user._id, status: 'pending' }).sort({ created_at: -1 });
      
      // Patch for existing users missing embedded subscription, end_date, or billing_cycle
      if (!subscription || !subscription.end_date || !subscription.billing_cycle) {
        const latestSub = await Subscription.findOne({
          cafe_id: user._id,
          status: { $in: ['active', 'cancelled', 'expired'] }
        }).sort({ created_at: -1 }).lean();
        if (latestSub) {
          subscription = {
            plan_name: subscription?.plan_name || latestSub.plan_name,
            billing_cycle: subscription?.billing_cycle || latestSub.billing_cycle || 'monthly',
            start_date: subscription?.start_date || latestSub.start_date,
            end_date: subscription?.end_date || latestSub.end_date,
            status: subscription?.status || (latestSub.status === 'cancelled' ? 'active' : latestSub.status)
          };
          try {
            await Cafe.findByIdAndUpdate(user._id, { subscription });
          } catch(e) {}
        }
      }
    }

    res.json({
      success: true,
      data: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        ...(user.role === 'owner' && {
          logo: user.logo,
          phone: user.phone,
          address: user.address,
          upi_id: user.upi_id,
          tax_percentage: user.tax_percentage,
          razorpay_key_id: user.razorpay_key_id,
          billing_settings: user.billing_settings,
          theme_settings: user.theme_settings,
          subscription_status: user.subscription_status,
          subscription: subscription,
          upcoming_subscription: user.upcoming_subscription,
          has_autopay: Boolean(user.razorpay_subscription_id),
          is_subscription_expired: !isCafeSubscriptionActive(user),
          pending_request: pendingRequest
        })
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Logout
// @route   POST /api/auth/logout
const logout = async (req, res, next) => {
  try {
    if (req.user && req.user.role === 'owner') {
      let token;
      if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
        token = req.headers.authorization.split(' ')[1];
      }
      if (token && req.user.active_sessions) {
        req.user.active_sessions = req.user.active_sessions.filter(s => s.token !== token);
        await req.user.save({ validateBeforeSave: false });
      }
    } else if (req.user && req.user.role === 'superadmin') {
      await Admin.updateOne({ _id: req.user._id }, { $inc: { token_version: 1 } });
    }
    res.json({
      success: true,
      message: 'Logged out successfully'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Check email/phone availability
// @route   POST /api/auth/check-availability
const checkAvailability = async (req, res, next) => {
  try {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';

    let emailExists = false;
    let phoneExists = false;

    if (rawEmail) {
      emailExists = !!(await Cafe.findOne({ email: rawEmail }) || await Admin.findOne({ email: rawEmail }));
    }
    if (rawPhone) {
      phoneExists = !!(await Cafe.findOne({ phone: rawPhone }));
    }

    res.json({
      success: true,
      data: { emailExists, phoneExists }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Register a new Cafe Owner
// @route   POST /api/auth/register
const register = async (req, res, next) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
    const plan_name = typeof req.body?.plan_name === 'string' ? req.body.plan_name : 'starter';

    if (!name || !email || !password || !phone || !address) {
      return res.status(400).json({
        success: false,
        message: 'Please provide all required fields'
      });
    }

    const cafeExists = await Cafe.findOne({ email });
    const adminExists = await Admin.findOne({ email });
    if (cafeExists || adminExists) {
      return res.status(400).json({
        success: false,
        message: 'A café with this email already exists'
      });
    }

    const cafe = await Cafe.create({
      name,
      email,
      password,
      phone,
      address
    });

    // All new registrations start with the platform Free Trial
    // Paid plans (pro, pro_plus) require explicit checkout via Razorpay or UPI
    const settings = await Settings.getSettings();
    const trialDays = settings.trial_days || 14;
    const trialEnd = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000);

    const subscriptionData = {
      cafe_id: cafe._id,
      plan_name: 'starter',
      price: 0,
      status: 'active',
      start_date: Date.now(),
      end_date: trialEnd,
      trial_end_date: trialEnd
    };

    await Subscription.create(subscriptionData);
    
    // Set embedded subscription in Cafe
    cafe.subscription_status = 'active';
    cafe.subscription = {
      plan_name: 'starter',
      start_date: subscriptionData.start_date,
      end_date: subscriptionData.end_date,
      status: 'active'
    };
    await cafe.save({ validateBeforeSave: false });

    try {
      const io = req.app.get('io');
      if (io) {
        io.to('admin-room').emit('new-cafe-registered', {
          id: cafe._id,
          name: cafe.name,
          email: cafe.email,
          plan: 'starter',
          created_at: cafe.created_at
        });
      }
    } catch (sockErr) {
      console.warn('Socket notification error on register:', sockErr.message);
    }

    const token = generateToken(cafe._id, 'owner');
  
    if (!cafe.active_sessions) cafe.active_sessions = [];
    cafe.active_sessions.push({ token, last_active: Date.now() });
    await cafe.save({ validateBeforeSave: false });

    res.status(201).json({
      success: true,
      data: {
        token,
        user: {
          id: cafe._id,
          name: cafe.name,
          email: cafe.email,
          role: 'owner'
        }
      }
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  register,
  login,
  getMe,
  logout,
  setPassword,
  forgotPassword,
  checkAvailability
};
