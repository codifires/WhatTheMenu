const Category = require('../models/Category');
const MenuItem = require('../models/MenuItem');
const Order = require('../models/Order');
const OrderRevenue = require('../models/OrderRevenue');
const Feedback = require('../models/Feedback');
const crypto = require('crypto');
const axios = require('axios');
const Cafe = require('../models/Cafe');
const QRCodeModel = require('../models/QRCode');
const GlobalMedia = require('../models/GlobalMedia');
const Subscription = require('../models/Subscription');
const SubscriptionHistory = require('../models/SubscriptionHistory');
const SubscriptionRequest = require('../models/SubscriptionRequest');
const Settings = require('../models/Settings');
const { generateQRCode } = require('../utils/qrcode');
const { DEFAULT_TIMEZONE, getStartOfBusinessDay, getEndOfBusinessDay } = require('../utils/dateTime');
const { isValidOrderStatusTransition, isValidPaymentStatusTransition } = require('../utils/orderStateMachine');

const escapeRegex = (str) => String(str ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ALLOWED_THEMES = ['classic', 'midnight', 'blackgold', 'forest', 'rose'];

// ============ DASHBOARD ============

// @desc    Get owner dashboard stats
// @route   GET /api/owner/dashboard
const getDashboard = async (req, res, next) => {
  try {
    const cafeId = req.user._id;
    const today = getStartOfBusinessDay(new Date());

    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
    sixMonthsAgo.setDate(1);
    sixMonthsAgo.setHours(0, 0, 0, 0);

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    thirtyDaysAgo.setHours(0, 0, 0, 0);

    // Parallel fetch all dashboard metrics in 1 shot
    const [
      todayOrders,
      pendingOrders,
      completedToday,
      revenueResult,
      totalMenuItems,
      totalCategories,
      monthlyRevenueHistory,
      dailyRevenueHistory,
      recentOrders,
      ratingResult,
      activeSub,
      topItems
    ] = await Promise.all([
      Order.countDocuments({ cafe_id: cafeId, created_at: { $gte: today }, $or: [{ payment_method: { $ne: 'razorpay' } }, { payment_status: { $in: ['received', 'completed'] } }] }),
      Order.countDocuments({ cafe_id: cafeId, order_status: { $in: ['new', 'accepted', 'preparing'] }, created_at: { $gte: today }, $or: [{ payment_method: { $ne: 'razorpay' } }, { payment_status: { $in: ['received', 'completed'] } }] }),
      Order.countDocuments({ cafe_id: cafeId, order_status: 'completed', created_at: { $gte: today } }),
      Order.aggregate([
        { $match: { cafe_id: cafeId, created_at: { $gte: today }, payment_status: { $in: ['received', 'completed'] } } },
        { $group: { _id: null, total: { $sum: '$total_amount' } } }
      ]),
      MenuItem.countDocuments({ cafe_id: cafeId }),
      Category.countDocuments({ cafe_id: cafeId }),
      Order.aggregate([
        { $match: { cafe_id: cafeId, created_at: { $gte: sixMonthsAgo }, payment_status: { $in: ['received', 'completed'] } } },
        { $group: { _id: { year: { $year: "$created_at" }, month: { $month: "$created_at" } }, total: { $sum: "$total_amount" } } },
        { $sort: { "_id.year": -1, "_id.month": -1 } }
      ]),
      Order.aggregate([
        { $match: { cafe_id: cafeId, created_at: { $gte: thirtyDaysAgo }, payment_status: { $in: ['received', 'completed'] } } },
        { $group: { _id: { year: { $year: "$created_at" }, month: { $month: "$created_at" }, day: { $dayOfMonth: "$created_at" } }, total: { $sum: "$total_amount" } } },
        { $sort: { "_id.year": -1, "_id.month": -1, "_id.day": -1 } }
      ]),
      Order.find({ cafe_id: cafeId, $or: [{ payment_method: { $ne: 'razorpay' } }, { payment_status: { $in: ['received', 'completed'] } }] }).sort({ created_at: -1 }).limit(5).lean(),
      Feedback.aggregate([
        { $match: { cafe_id: cafeId } },
        { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } }
      ]),
      Subscription.findOne({ cafe_id: cafeId, status: { $in: ['active', 'cancelled'] } }).sort({ created_at: -1 }).lean(),
      Order.aggregate([
        { $match: { cafe_id: cafeId, order_status: 'completed' } },
        { $unwind: "$items" },
        { $group: { _id: "$items.name", sales: { $sum: "$items.quantity" } } },
        { $sort: { sales: -1 } },
        { $limit: 5 }
      ])
    ]);
    let subscriptionData = null;
    const effectiveSub = activeSub || req.user.subscription;
    if (effectiveSub?.end_date) {
      const now = new Date();
      const end = new Date(effectiveSub.end_date);
      const diffTime = end - now;
      const daysLeft = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      subscriptionData = {
        plan_name: effectiveSub.plan_name,
        end_date: effectiveSub.end_date,
        daysLeft: daysLeft > 0 ? daysLeft : 0
      };
    }

    res.json({
      success: true,
      data: {
        todayOrders,
        pendingOrders,
        completedToday,
        todayRevenue: revenueResult[0]?.total || 0,
        totalMenuItems,
        totalCategories,
        recentOrders,
        averageRating: ratingResult[0]?.avg?.toFixed(1) || '0.0',
        totalReviews: ratingResult[0]?.count || 0,
        subscription: subscriptionData,
        monthlyRevenueHistory,
        dailyRevenueHistory,
        topItems
      }
    });
  } catch (error) {
    next(error);
  }
};

// ============ CATEGORIES ============

// @desc    Get all categories for the café
// @route   GET /api/owner/categories
const getCategories = async (req, res, next) => {
  try {
    const categories = await Category.find({ cafe_id: req.user._id })
      .sort({ sort_order: 1 });

    // Get item count per category
    const categoriesWithCount = await Promise.all(
      categories.map(async (cat) => {
        const itemCount = await MenuItem.countDocuments({ category_id: cat._id });
        return { ...cat.toObject(), itemCount };
      })
    );

    res.json({ success: true, data: categoriesWithCount });
  } catch (error) {
    next(error);
  }
};

// @desc    Create category
// @route   POST /api/owner/categories
const createCategory = async (req, res, next) => {
  try {
    const { name, sort_order } = req.body;

    const existingCategory = await Category.findOne({ 
      cafe_id: req.user._id, 
      name: { $regex: new RegExp(`^${escapeRegex(name)}$`, 'i') } 
    });
    if (existingCategory) {
      return res.status(400).json({ success: false, message: 'Category with this name already exists' });
    }

    const category = await Category.create({
      cafe_id: req.user._id,
      name,
      sort_order: sort_order || 0
    });

    res.status(201).json({ success: true, data: category });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: 'Category with this name already exists'
      });
    }
    next(error);
  }
};

// @desc    Update category
// @route   PUT /api/owner/categories/:id
const updateCategory = async (req, res, next) => {
  try {
    if (req.body.name) {
      const existingCategory = await Category.findOne({ 
        cafe_id: req.user._id, 
        name: { $regex: new RegExp(`^${escapeRegex(req.body.name)}$`, 'i') },
        _id: { $ne: req.params.id }
      });
      if (existingCategory) {
        return res.status(400).json({ success: false, message: 'Category with this name already exists' });
      }
    }

    const category = await Category.findOneAndUpdate(
      { _id: req.params.id, cafe_id: req.user._id },
      req.body,
      { new: true, runValidators: true }
    );

    if (!category) {
      return res.status(404).json({ success: false, message: 'Category not found' });
    }

    res.json({ success: true, data: category });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete category
// @route   DELETE /api/owner/categories/:id
const deleteCategory = async (req, res, next) => {
  try {
    const category = await Category.findOneAndDelete({
      _id: req.params.id,
      cafe_id: req.user._id
    });

    if (!category) {
      return res.status(404).json({ success: false, message: 'Category not found' });
    }

    // Delete all items in this category
    await MenuItem.deleteMany({ category_id: category._id });

    res.json({ success: true, message: 'Category and its items deleted' });
  } catch (error) {
    next(error);
  }
};

// ============ MENU ITEMS ============

// @desc    Get all menu items for the café
// @route   GET /api/owner/menu-items
const getMenuItems = async (req, res, next) => {
  try {
    const { category } = req.query;
    const query = { cafe_id: req.user._id };

    if (category) query.category_id = category;

    const items = await MenuItem.find(query)
      .populate('category_id', 'name')
      .sort({ sort_order: 1, created_at: -1 });

    res.json({ success: true, data: items });
  } catch (error) {
    next(error);
  }
};

// @desc    Reorder menu items
// @route   PUT /api/owner/menu-items/reorder
const reorderMenuItems = async (req, res, next) => {
  try {
    const { itemIds } = req.body; // Array of MenuItem IDs in the new order

    if (!itemIds || !Array.isArray(itemIds)) {
      return res.status(400).json({ success: false, message: 'Invalid item IDs array' });
    }

    // Use bulkWrite to update all items' sort_order in a single database operation
    const bulkOps = itemIds.map((id, index) => ({
      updateOne: {
        filter: { _id: id, cafe_id: req.user._id },
        update: { $set: { sort_order: index } }
      }
    }));

    if (bulkOps.length > 0) {
      await MenuItem.bulkWrite(bulkOps);
    }

    res.json({ success: true, message: 'Menu items reordered successfully' });
  } catch (error) {
    next(error);
  }
};

// @desc    Create menu item
// @route   POST /api/owner/menu-items
const createMenuItem = async (req, res, next) => {
  try {
    const { name, description, price, category_id, is_veg, image_url } = req.body;

    const category = await Category.findOne({ _id: category_id, cafe_id: req.user._id });
    if (!category) {
      return res.status(400).json({ success: false, message: 'Invalid category: category does not belong to this café' });
    }

    // Enforce plan menu-item cap
    const planName = req.user.subscription?.plan_name || 'starter';
    const maxItems = planName === 'pro_plus' ? Infinity : planName === 'pro' ? 100 : 25;
    if (Number.isFinite(maxItems)) {
      const currentCount = await MenuItem.countDocuments({ cafe_id: req.user._id });
      if (currentCount >= maxItems) {
        return res.status(403).json({
          success: false,
          message: `Your ${planName} plan supports up to ${maxItems} menu items. Upgrade to add more.`
        });
      }
    }

    const existingItem = await MenuItem.findOne({ 
      cafe_id: req.user._id, 
      name: { $regex: new RegExp(`^${escapeRegex(name)}$`, 'i') } 
    });
    if (existingItem) {
      return res.status(400).json({ success: false, message: 'Menu item with this name already exists' });
    }

    const item = await MenuItem.create({
      cafe_id: req.user._id,
      category_id,
      name,
      description,
      price,
      is_veg: is_veg !== undefined ? is_veg : true,
      image: req.file ? req.file.path : (image_url || '')
    });

    const populated = await MenuItem.findById(item._id).populate('category_id', 'name');

    res.status(201).json({ success: true, data: populated });
  } catch (error) {
    next(error);
  }
};

// @desc    Update menu item
// @route   PUT /api/owner/menu-items/:id
const updateMenuItem = async (req, res, next) => {
  try {
    if (req.body.category_id) {
      const category = await Category.findOne({ _id: req.body.category_id, cafe_id: req.user._id });
      if (!category) {
        return res.status(400).json({ success: false, message: 'Invalid category: category does not belong to this café' });
      }
    }

    if (req.body.name) {
      const existingItem = await MenuItem.findOne({ 
        cafe_id: req.user._id, 
        name: { $regex: new RegExp(`^${escapeRegex(req.body.name)}$`, 'i') },
        _id: { $ne: req.params.id }
      });
      if (existingItem) {
        return res.status(400).json({ success: false, message: 'Menu item with this name already exists' });
      }
    }

    const updateData = { ...req.body };
    if (req.file) {
      updateData.image = req.file.path;
    } else if (req.body.image_url !== undefined) {
      updateData.image = req.body.image_url;
    }

    const item = await MenuItem.findOneAndUpdate(
      { _id: req.params.id, cafe_id: req.user._id },
      updateData,
      { new: true, runValidators: true }
    ).populate('category_id', 'name');

    if (!item) {
      return res.status(404).json({ success: false, message: 'Menu item not found' });
    }

    res.json({ success: true, data: item });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete menu item
// @route   DELETE /api/owner/menu-items/:id
const deleteMenuItem = async (req, res, next) => {
  try {
    const item = await MenuItem.findOneAndDelete({
      _id: req.params.id,
      cafe_id: req.user._id
    });

    if (!item) {
      return res.status(404).json({ success: false, message: 'Menu item not found' });
    }

    // Safely clean up Cloudinary storage asset ONLY if owned by this café tenant folder
    if (item.image && item.image.includes('cloudinary.com')) {
      try {
        const upload = require('../middleware/upload');
        const matches = item.image.match(/\/upload\/(?:v\d+\/)?(.+?)\.[a-zA-Z0-9]+$/);
        if (matches && matches[1] && matches[1].startsWith(`qrmenu/cafe_${req.user._id}/`)) {
          await upload.cloudinary.uploader.destroy(matches[1]);
        }
      } catch (cErr) {
        console.warn('Cloudinary destroy warning (menu item):', cErr.message);
      }
    }

    res.json({ success: true, message: 'Menu item deleted' });
  } catch (error) {
    next(error);
  }
};

// @desc    Toggle item availability
// @route   PUT /api/owner/menu-items/:id/availability
const toggleAvailability = async (req, res, next) => {
  try {
    const item = await MenuItem.findOne({
      _id: req.params.id,
      cafe_id: req.user._id
    });

    if (!item) {
      return res.status(404).json({ success: false, message: 'Menu item not found' });
    }

    item.availability = !item.availability;
    await item.save();

    const io = req.app.get('io');
    if (io) {
      io.to(`cafe-${req.user._id}`).emit('menu_item_updated', item);
      io.to(`menu-${req.user._id}`).emit('menu_item_updated', item);
      if (req.user.slug) {
        io.to(`menu-${req.user.slug}`).emit('menu_item_updated', item);
      }
    }

    res.json({ success: true, data: item });
  } catch (error) {
    next(error);
  }
};

// ============ ORDERS ============

// @desc    Get all orders for the café
// @route   GET /api/owner/orders
const getOrders = async (req, res, next) => {
  try {
    const pageNum = Math.max(1, parseInt(req.query.page) || 1);
    const limitNum = Math.min(Math.max(1, parseInt(req.query.limit) || 20), 100);
    const { status, date } = req.query;
    const query = { cafe_id: req.user._id };

    if (status) query.order_status = status;

    if (date === 'today') {
      query.created_at = { $gte: getStartOfBusinessDay(new Date()) };
    } else if (date) {
      query.created_at = {
        $gte: getStartOfBusinessDay(date),
        $lte: getEndOfBusinessDay(date)
      };
    }

    // Exclude abandoned online orders from the general order list
    query.$or = [
      { payment_method: { $ne: 'razorpay' } },
      { payment_status: { $in: ['received', 'completed'] } }
    ];

    const total = await Order.countDocuments(query);
    const orders = await Order.find(query)
      .sort({ created_at: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .select('-razorpay_signature');

    res.json({
      success: true,
      data: orders,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update order status
// @route   PUT /api/owner/orders/:id/status
const updateOrderStatus = async (req, res, next) => {
  try {
    const { order_status } = req.body;
    const order = await Order.findOne({ _id: req.params.id, cafe_id: req.user._id });

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    // State Machine Validation: Prevent impossible transitions
    if (!isValidOrderStatusTransition(order.order_status, order_status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid order status transition from "${order.order_status}" to "${order_status}"`
      });
    }

    order.order_status = order_status;
    await order.save();

    // If order is cancelled, ensure it is completely removed from the revenue ledger
    if (order_status === 'cancelled') {
      try {
        await OrderRevenue.deleteOne({ order_number: order.order_number });
      } catch (revDelErr) {
        console.error('OrderRevenue delete failed (order cancelled):', revDelErr.message);
      }
    }

    // Emit real-time update
    const io = req.app.get('io');
    if (io) {
      io.to(`order-${order.order_number}`).emit('order-status-update', {
        order_number: order.order_number,
        status: order.order_status
      });

      // Strip sensitive payment secrets/signatures before broadcasting
      const safeOrder = order.toObject ? order.toObject() : { ...order };
      delete safeOrder.razorpay_signature;
      io.to(`cafe-${req.user._id}`).emit('order-updated', safeOrder);
    }

    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
};

// @desc    Update payment status
// @route   PUT /api/owner/orders/:id/payment
const updatePaymentStatus = async (req, res, next) => {
  try {
    const { payment_status = 'received' } = req.body;
    const order = await Order.findOne({ _id: req.params.id, cafe_id: req.user._id });

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    // State Machine Validation: Reject impossible transitions
    const transitionCheck = isValidPaymentStatusTransition(order.payment_status, payment_status, order.order_status);
    if (!transitionCheck.valid) {
      return res.status(400).json({
        success: false,
        message: transitionCheck.reason || 'Invalid payment status transition'
      });
    }

    order.payment_status = payment_status;
    await order.save();

    // Save to permanent revenue ledger only if payment is received and order is NOT cancelled
    if (payment_status === 'received' && order.order_status !== 'cancelled') {
      try {
        await OrderRevenue.findOneAndUpdate(
          { order_number: order.order_number },
          {
            cafe_id: order.cafe_id,
            order_number: order.order_number,
            token_number: order.token_number || '',
            customer_name: order.customer_name || 'Guest',
            table_number: order.table_number || '',
            items: (order.items || []).map(i => ({
              name: i.name,
              quantity: i.quantity,
              price: i.price
            })),
            items_count: order.items?.length || 0,
            total_amount: order.total_amount,
            payment_provider: order.payment_provider || 'cash',
            payment_method: order.payment_method === 'razorpay' ? 'online' : order.payment_method,
            payment_method_details: order.payment_method === 'razorpay' ? 'razorpay' : '',
            payment_status: 'received',
            payment_date: new Date()
          },
          { upsert: true, new: true }
        );
      } catch (revErr) {
        console.error('OrderRevenue save failed (payment):', revErr.message);
      }
    } else {
      // If payment is not received or order is cancelled, remove from revenue ledger
      try {
        await OrderRevenue.deleteOne({ order_number: order.order_number });
      } catch (revDelErr) {
        console.error('OrderRevenue delete failed (non-received payment):', revDelErr.message);
      }
    }

    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
};

// ============ REVENUE HISTORY ============

// @desc    Get revenue history with year/month/day drill-down
// @route   GET /api/owner/revenue?view=yearly|monthly|daily&year=2026&month=7
const getRevenueHistory = async (req, res, next) => {
  try {
    const cafeId = req.user._id;
    const { view = 'monthly', year, month } = req.query;
    const targetYear = Number(year) || new Date().getFullYear();

    let matchStage = { cafe_id: cafeId };

    if (view === 'monthly' && year) {
      // Specific year: group by month
      const startOfYear = getStartOfBusinessDay(new Date(Date.UTC(targetYear, 0, 1)));
      const endOfYear   = getEndOfBusinessDay(new Date(Date.UTC(targetYear, 11, 31)));
      matchStage.payment_date = { $gte: startOfYear, $lte: endOfYear };
    } else if (view === 'daily' && year && month) {
      // Specific month in a year: group by day
      const targetMonth = Number(month);
      const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
      const startOfMonth = getStartOfBusinessDay(new Date(Date.UTC(targetYear, targetMonth - 1, 1)));
      const endOfMonth   = getEndOfBusinessDay(new Date(Date.UTC(targetYear, targetMonth - 1, lastDay)));
      matchStage.payment_date = { $gte: startOfMonth, $lte: endOfMonth };
    } else if (view === 'yearly') {
      // Last 5 years: group by year
      const startFiveYears = getStartOfBusinessDay(new Date(Date.UTC(new Date().getFullYear() - 4, 0, 1)));
      matchStage.payment_date = { $gte: startFiveYears };
    }

    let groupId;
    let sortStage;
    if (view === 'yearly') {
      groupId = { year: { $year: { date: '$payment_date', timezone: DEFAULT_TIMEZONE } } };
      sortStage = { '_id.year': -1 };
    } else if (view === 'daily') {
      groupId = {
        year:  { $year:  { date: '$payment_date', timezone: DEFAULT_TIMEZONE } },
        month: { $month: { date: '$payment_date', timezone: DEFAULT_TIMEZONE } },
        day:   { $dayOfMonth: { date: '$payment_date', timezone: DEFAULT_TIMEZONE } }
      };
      sortStage = { '_id.year': -1, '_id.month': -1, '_id.day': -1 };
    } else {
      // monthly (default)
      groupId = {
        year:  { $year:  { date: '$payment_date', timezone: DEFAULT_TIMEZONE } },
        month: { $month: { date: '$payment_date', timezone: DEFAULT_TIMEZONE } }
      };
      sortStage = { '_id.year': -1, '_id.month': -1 };
    }

    const history = await OrderRevenue.aggregate([
      { $match: matchStage },
      { $group: { _id: groupId, total: { $sum: '$total_amount' }, orders: { $sum: 1 } } },
      { $sort: sortStage }
    ]);

    // Available years (for year picker dropdown)
    const availableYearsAgg = await OrderRevenue.aggregate([
      { $match: { cafe_id: cafeId } },
      { $group: { _id: { year: { $year: { date: '$payment_date', timezone: DEFAULT_TIMEZONE } } } } },
      { $sort: { '_id.year': -1 } }
    ]);

    const availableYearsList = availableYearsAgg.map(y => y._id.year).filter(Boolean);
    const currentYear = new Date().getFullYear();
    if (!availableYearsList.includes(currentYear)) {
      availableYearsList.unshift(currentYear);
    }

    res.json({
      success: true,
      data: {
        view,
        year: year ? Number(year) : null,
        month: month ? Number(month) : null,
        history,
        availableYears: availableYearsList
      }
    });
  } catch (error) {
    next(error);
  }
};

// ============ QR CODE ============

// Helper to determine the actual frontend domain for QR menu URLs
const resolveFrontendUrl = (req) => {
  let fe = process.env.FRONTEND_URL;
  if (!fe || fe === '*' || fe.includes('*')) {
    let refererOrigin = null;
    if (req.headers.referer) {
      try {
        refererOrigin = new URL(req.headers.referer).origin;
      } catch (_) {}
    }
    fe = req.headers.origin || refererOrigin || 'http://localhost:3000';
  } else if (fe.includes(',')) {
    fe = fe.split(',')[0].trim();
  }
  return fe.replace(/\/$/, '');
};

// @desc    Get or generate QR code
// @route   GET /api/owner/qr-code
const getQRCode = async (req, res, next) => {
  try {
    const cafeId = req.user._id;
    let qrData = await QRCodeModel.findOne({ cafe_id: cafeId });
    const baseFe = resolveFrontendUrl(req);
    const cafeIdentifier = req.user.slug || cafeId;
      const expectedMenuUrl = `${baseFe}/${cafeIdentifier}/menu`;

    // Auto-heal any invalid legacy URLs (e.g. starting with '*' or missing http)
    if (!qrData || !qrData.menu_url || qrData.menu_url.startsWith('*') || !qrData.menu_url.startsWith('http') || qrData.menu_url !== expectedMenuUrl) {
      const qrImage = await generateQRCode(expectedMenuUrl);

      qrData = await QRCodeModel.findOneAndUpdate(
        { cafe_id: cafeId },
        { qr_image: qrImage, menu_url: expectedMenuUrl },
        { new: true, upsert: true }
      );
    }

    res.json({ success: true, data: qrData });
  } catch (error) {
    next(error);
  }
};

// @desc    Regenerate QR code
// @route   POST /api/owner/qr-code/regenerate
const regenerateQRCode = async (req, res, next) => {
  try {
    const cafeId = req.user._id;
    const baseFe = resolveFrontendUrl(req);
    const cafeIdentifier = req.user.slug || cafeId;
      const menuUrl = `${baseFe}/${cafeIdentifier}/menu`;
    const qrImage = await generateQRCode(menuUrl);

    const qrData = await QRCodeModel.findOneAndUpdate(
      { cafe_id: cafeId },
      { qr_image: qrImage, menu_url: menuUrl },
      { new: true, upsert: true }
    );

    res.json({ success: true, data: qrData });
  } catch (error) {
    next(error);
  }
};

// ============ FEEDBACK ============

// @desc    Get all feedback for the café
// @route   GET /api/owner/feedback
const getFeedback = async (req, res, next) => {
  try {
    const feedback = await Feedback.find({ cafe_id: req.user._id })
      .populate('order_id', 'order_number')
      .sort({ created_at: -1 })
      .limit(100);

    res.json({ success: true, data: feedback });
  } catch (error) {
    next(error);
  }
};

// ============ SETTINGS ============

// @desc    Update café settings
// @route   PUT /api/owner/settings
const updateSettings = async (req, res, next) => {
  try {
    const {
      name,
      email,
      phone,
      address,
      tagline,
      opening_hours,
      is_open,
      upi_id,
      tax_percentage,
      razorpay_key_id,
      razorpay_key_secret,
      razorpay_webhook_secret,
      billing_settings,
      slug
    } = req.body;
    const updateData = {};

    if (billing_settings !== undefined) {
      let parsedBilling = billing_settings;
      if (typeof billing_settings === 'string') {
        try {
          parsedBilling = JSON.parse(billing_settings);
        } catch (e) {
          return res.status(400).json({ success: false, message: 'Invalid billing_settings JSON format' });
        }
      }
      if (!parsedBilling || typeof parsedBilling !== 'object' || Array.isArray(parsedBilling)) {
        return res.status(400).json({ success: false, message: 'billing_settings must be an object' });
      }
      const allowedFormats = ['standard', 'minimal', 'detailed'];
      const cleanBilling = {};
      if (parsedBilling.format !== undefined) {
        if (!allowedFormats.includes(parsedBilling.format)) {
          return res.status(400).json({ success: false, message: 'Invalid receipt format' });
        }
        cleanBilling.format = parsedBilling.format;
      }
      if (parsedBilling.tax_number !== undefined) {
        cleanBilling.tax_number = String(parsedBilling.tax_number || '').trim().slice(0, 50);
      }
      if (parsedBilling.thank_you_message !== undefined) {
        cleanBilling.thank_you_message = String(parsedBilling.thank_you_message || '').trim().slice(0, 200);
      }
      updateData.billing_settings = {
        ...(req.user.billing_settings?.toObject ? req.user.billing_settings.toObject() : req.user.billing_settings || {}),
        ...cleanBilling
      };
    }

    if (slug !== undefined) {
      if (!/^[a-z0-9-]+$/.test(slug)) {
        return res.status(400).json({ success: false, message: 'Custom URL can only contain lowercase letters, numbers, and hyphens' });
      }
      const existingSlug = await Cafe.findOne({ slug, _id: { $ne: req.user._id } });
      if (existingSlug) {
        return res.status(400).json({ success: false, message: 'This Custom URL is already taken' });
      }
      updateData.slug = slug;
    }
    if (name !== undefined) updateData.name = name;
    if (email !== undefined && email.trim() !== '') {
      const emailLower = email.toLowerCase().trim();
      if (!/^[\w-.]+@([\w-]+\.)+[\w-]{2,4}$/.test(emailLower)) {
        return res.status(400).json({ success: false, message: 'Invalid email address' });
      }
      const existingEmail = await Cafe.findOne({ email: emailLower, _id: { $ne: req.user._id } });
      if (existingEmail) {
        return res.status(400).json({ success: false, message: 'This email is already in use by another café' });
      }
      const Admin = require('../models/Admin');
      const existingAdmin = await Admin.findOne({ email: emailLower });
      if (existingAdmin) {
        return res.status(400).json({ success: false, message: 'This email is already in use' });
      }
      updateData.email = emailLower;
    }
    if (phone !== undefined) updateData.phone = phone;
    if (address !== undefined) updateData.address = address;
    if (tagline !== undefined) updateData.tagline = tagline;
    if (opening_hours !== undefined) updateData.opening_hours = opening_hours;
    if (is_open !== undefined) updateData.is_open = is_open === true || is_open === 'true';
    if (upi_id !== undefined) updateData.upi_id = upi_id;
    if (tax_percentage !== undefined) updateData.tax_percentage = tax_percentage;
    if (razorpay_key_id !== undefined) updateData.razorpay_key_id = razorpay_key_id;
    if (razorpay_key_secret !== undefined && razorpay_key_secret.trim() !== '') {
      updateData.razorpay_key_secret = razorpay_key_secret;
    }
    if (razorpay_webhook_secret !== undefined && razorpay_webhook_secret.trim() !== '') {
      updateData.razorpay_webhook_secret = razorpay_webhook_secret;
    }
    if (req.file) {
      updateData.logo = req.file.path;
    }

    const cafe = await Cafe.findByIdAndUpdate(
      req.user._id,
      updateData,
      { new: true, runValidators: true }
    ).select('-password -razorpay_key_secret -razorpay_webhook_secret -active_sessions');

    res.json({ success: true, data: cafe });
  } catch (error) {
    next(error);
  }
};



// ============ MEDIA ============

// @desc    Get all global media
// @route   GET /api/owner/media/global
const getGlobalMedia = async (req, res, next) => {
  try {
    const media = await GlobalMedia.find().sort({ created_at: -1 });
    res.json({ success: true, data: media });
  } catch (error) {
    next(error);
  }
};



const updateThemeSettings = async (req, res, next) => {
  try {
    const { active_theme, unlock_theme } = req.body;
    const cafe = await Cafe.findById(req.user.id);
    if (!cafe) {
      return res.status(404).json({ success: false, message: 'Cafe not found' });
    }

    const isSubExpired = cafe.subscription?.end_date && new Date(cafe.subscription.end_date) <= new Date();
    const isSubActive = cafe.subscription_status === 'active' && !isSubExpired;
    const plan = isSubActive ? (cafe.subscription?.plan_name || 'starter') : 'starter';
    let maxThemes = 1;
    if (plan === 'pro') maxThemes = 3;
    if (plan === 'pro_plus') maxThemes = 5;

    if (!cafe.theme_settings) {
      cafe.theme_settings = { active_theme: 'classic', unlocked_themes: ['classic'] };
    }

    if (!cafe.theme_settings.unlocked_themes || cafe.theme_settings.unlocked_themes.length === 0) {
      cafe.theme_settings.unlocked_themes = ['classic'];
    }

    if (unlock_theme && !ALLOWED_THEMES.includes(unlock_theme)) {
      return res.status(400).json({ success: false, message: 'Invalid theme identifier' });
    }
    if (active_theme && !ALLOWED_THEMES.includes(active_theme)) {
      return res.status(400).json({ success: false, message: 'Invalid theme identifier' });
    }

    const actualUnlockedThemes = cafe.theme_settings.unlocked_themes
      .filter(t => ALLOWED_THEMES.includes(t))
      .slice(0, maxThemes);

    if (unlock_theme && !actualUnlockedThemes.includes(unlock_theme)) {
      if (actualUnlockedThemes.length >= maxThemes) {
        return res.status(403).json({ success: false, message: `Your ${plan} plan only allows ${maxThemes} theme(s). Please upgrade to unlock more.` });
      }
      cafe.theme_settings.unlocked_themes = [...actualUnlockedThemes, unlock_theme];
    }

    if (active_theme) {
      if (!actualUnlockedThemes.includes(active_theme) && active_theme !== unlock_theme) {
        return res.status(403).json({ success: false, message: 'Theme is locked. Unlock it first.' });
      }
      cafe.theme_settings.active_theme = active_theme;
    }

    cafe.markModified('theme_settings');
    await cafe.save();
    res.status(200).json({ success: true, data: cafe.theme_settings });
  } catch (error) {
    next(error);
  }
};

module.exports = {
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
  getGlobalMedia,
  updateThemeSettings
};
