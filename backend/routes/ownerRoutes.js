const express = require('express');
const router = express.Router();
const {
  getDashboard,
  getCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  getMenuItems,
  createMenuItem,
  updateMenuItem,
  deleteMenuItem,
  reorderMenuItems,
  toggleAvailability,
  getOrders,
  updateOrderStatus,
  updatePaymentStatus,
  getRevenueHistory,
  getQRCode,
  regenerateQRCode,
  getFeedback,
  updateSettings,
  updateThemeSettings,
  getGlobalMedia
} = require('../controllers/ownerController');
const { protect, authorize, blockDemoMutation, requireActiveSubscription } = require('../middleware/auth');
const upload = require('../middleware/upload');
const {
  apiLimiter,
  uploadLimiter,
  analyticsLimiter,
  sensitiveActionLimiter
} = require('../middleware/rateLimiter');
const {
  mongoIdParamValidator,
  categoryValidator,
  updateCategoryValidator,
  menuItemValidator,
  updateMenuItemValidator,
  reorderMenuItemsValidator,
  toggleAvailabilityValidator,
  getOrdersValidator,
  orderStatusValidator,
  updatePaymentStatusValidator,
  getRevenueValidator,
  settingsValidator,
  themeSettingsValidator
} = require('../validators/ownerValidators');

// All routes below require owner auth
router.use(protect, authorize('owner'), apiLimiter);

// Dashboard
router.get('/dashboard', getDashboard);

// Revenue History (permanent ledger - heavy aggregation)
router.get('/revenue', analyticsLimiter, getRevenueValidator, getRevenueHistory);

// Categories
router.route('/categories')
  .get(getCategories)
  .post(blockDemoMutation, requireActiveSubscription, categoryValidator, createCategory);

router.route('/categories/:id')
  .put(blockDemoMutation, requireActiveSubscription, updateCategoryValidator, updateCategory)
  .delete(blockDemoMutation, requireActiveSubscription, mongoIdParamValidator, deleteCategory);

// Menu Items
router.put('/menu-items/reorder', blockDemoMutation, requireActiveSubscription, reorderMenuItemsValidator, reorderMenuItems);

router.route('/menu-items')
  .get(getMenuItems)
  .post(blockDemoMutation, requireActiveSubscription, uploadLimiter, upload.single('image'), menuItemValidator, createMenuItem);

router.route('/menu-items/:id')
  .put(blockDemoMutation, requireActiveSubscription, uploadLimiter, upload.single('image'), updateMenuItemValidator, updateMenuItem)
  .delete(blockDemoMutation, requireActiveSubscription, mongoIdParamValidator, deleteMenuItem);

router.put('/menu-items/:id/availability', blockDemoMutation, requireActiveSubscription, toggleAvailabilityValidator, toggleAvailability);

// Orders
router.get('/orders', getOrdersValidator, getOrders);
router.put('/orders/:id/status', blockDemoMutation, orderStatusValidator, updateOrderStatus);
router.put('/orders/:id/payment', blockDemoMutation, updatePaymentStatusValidator, updatePaymentStatus);

// QR Code
router.get('/qr-code', getQRCode);
router.post('/qr-code/regenerate', blockDemoMutation, requireActiveSubscription, sensitiveActionLimiter, regenerateQRCode);

// Feedback
router.get('/feedback', getFeedback);

// Settings
router.put('/settings', blockDemoMutation, uploadLimiter, upload.single('logo'), settingsValidator, updateSettings);
router.put('/settings/theme', blockDemoMutation, requireActiveSubscription, themeSettingsValidator, updateThemeSettings);

// Global Media
router.get('/media/global', getGlobalMedia);

module.exports = router;
