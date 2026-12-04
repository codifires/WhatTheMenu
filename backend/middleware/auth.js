const jwt = require('jsonwebtoken');
const Admin = require('../models/Admin');
const Cafe = require('../models/Cafe');

// Protect routes - verify JWT token
const protect = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized - no token provided',
      code: 'AUTHENTICATION_ERROR',
      request_id: req.id
    });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.role === 'superadmin') {
      req.user = await Admin.findById(decoded.id);
      if (req.user) {
        req.user.role = 'superadmin';
        if (decoded.tv !== undefined && decoded.tv !== (req.user.token_version || 0)) {
          return res.status(401).json({
            success: false,
            message: 'Admin session has been logged out. Please sign in again.',
            code: 'AUTHENTICATION_ERROR',
            request_id: req.id
          });
        }
      }
    } else if (decoded.role === 'owner') {
      req.user = await Cafe.findById(decoded.id).select('+active_sessions');
      if (req.user) req.user.role = 'owner';
    }

    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'User not found or account removed',
        code: 'AUTHENTICATION_ERROR',
        request_id: req.id
      });
    }

    // Enforce Account Status & Active Session Validity for Café Owners
    if (decoded.role === 'owner') {
      // 1. Check account active status
      if (req.user.is_active === false) {
        return res.status(403).json({
          success: false,
          message: 'Account has been deactivated. Please contact platform administration.',
          code: 'FORBIDDEN_ERROR',
          request_id: req.id
        });
      }

      // 2. Enforce Session Validity (Revocation on Logout / Password Reset / Admin Suspension)
      const isValid = req.user.active_sessions && req.user.active_sessions.some(s => s.token === token);
      if (!isValid) {
        return res.status(401).json({
          success: false,
          message: 'Session has expired or has been logged out. Please sign in again.',
          code: 'AUTHENTICATION_ERROR',
          request_id: req.id
        });
      }

      // Throttled refresh of last_active timestamp (at most once every 10 minutes)
      const currentSession = req.user.active_sessions.find(s => s.token === token);
      if (currentSession && (Date.now() - new Date(currentSession.last_active || 0).getTime() > 10 * 60 * 1000)) {
        currentSession.last_active = Date.now();
        req.user.markModified('active_sessions');
        req.user.save({ validateBeforeSave: false }).catch(() => {});
      }
    }

    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized - invalid or expired token',
      code: 'AUTHENTICATION_ERROR',
      request_id: req.id
    });
  }
};

// Role-based authorization
const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Role '${req.user?.role || 'unauthenticated'}' is not authorized to access this route`,
        code: 'FORBIDDEN_ERROR',
        request_id: req.id
      });
    }
    next();
  };
};

// Block mutating operations on the shared demo cafe account
const blockDemoMutation = (req, res, next) => {
  if (req.user?.email === 'cafe@demo.com') {
    return res.status(403).json({
      success: false,
      message: 'Demo Café account is read-only. Register your own café to save changes!',
      code: 'DEMO_READ_ONLY',
      request_id: req.id
    });
  }
  next();
};

const { resolveCafeSubscriptionLifecycle, isCafeSubscriptionActive } = require('../utils/subscriptionLifecycle');

// Enforce active & unexpired subscription for owner operations (auto-promotes queued upcoming plans)
const requireActiveSubscription = async (req, res, next) => {
  try {
    if (!req.user || req.user.role !== 'owner') return next();
    const resolved = await resolveCafeSubscriptionLifecycle(req.user, req.app?.get?.('io'));
    if (resolved && typeof resolved === 'object') {
      req.user.subscription_status = resolved.subscription_status;
      req.user.subscription = resolved.subscription;
      req.user.upcoming_subscription = resolved.upcoming_subscription;
    }
    if (!isCafeSubscriptionActive(req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Your subscription has expired or is suspended. Please renew your plan to continue.',
        code: 'SUBSCRIPTION_REQUIRED',
        request_id: req.id
      });
    }
    next();
  } catch (err) {
    next(err);
  }
};

module.exports = { protect, authorize, blockDemoMutation, requireActiveSubscription };
