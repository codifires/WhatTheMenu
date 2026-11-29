const Cafe = require('../models/Cafe');
const Category = require('../models/Category');
const MenuItem = require('../models/MenuItem');
const logger = require('./logger');

/**
 * ensureDemoCafe — Guarantees demo credentials (cafe@demo.com / cafe123)
 * exist in the database with active subscription and initial sample dishes.
 * Prevents "Login failed" error when reviewers, owners, or testers use demo credentials.
 */
const ensureDemoCafe = async () => {
  try {
    let demoCafe = await Cafe.findOne({ email: 'cafe@demo.com' });
    if (!demoCafe) {
      logger.info('Initializing Demo Café account (cafe@demo.com)...');
      demoCafe = await Cafe.create({
        name: 'Demo Café',
        email: 'cafe@demo.com',
        password: 'cafe123',
        phone: '9876543210',
        address: '123 Demo Street, Foodie Lane',
        tagline: 'Good Food. Great Mood.',
        opening_hours: 'Closes at 11:00 PM',
        is_open: true,
        is_active: true,
        subscription_status: 'active',
        subscription: {
          plan_name: 'pro_plus',
          status: 'active',
          start_date: new Date(),
          end_date: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
        },
        theme_settings: {
          active_theme: 'classic',
          unlocked_themes: ['classic', 'midnight', 'blackgold', 'forest', 'rose']
        }
      });
      logger.info('✅ Demo Café account created successfully');

      // Add standard demo categories and menu items
      const existingCats = await Category.find({ cafe_id: demoCafe._id });
      if (existingCats.length === 0) {
        const catPizza = await Category.create({ cafe_id: demoCafe._id, name: 'Pizzas', sort_order: 0 });
        const catBurgers = await Category.create({ cafe_id: demoCafe._id, name: 'Burgers', sort_order: 1 });
        const catDrinks = await Category.create({ cafe_id: demoCafe._id, name: 'Drinks', sort_order: 2 });
        const catDesserts = await Category.create({ cafe_id: demoCafe._id, name: 'Desserts', sort_order: 3 });

        await MenuItem.create([
          {
            cafe_id: demoCafe._id,
            category_id: catPizza._id,
            name: 'Margherita Pizza',
            description: 'Fresh tomatoes, mozzarella and basil on wood-fired crust.',
            price: 249,
            is_veg: true,
            availability: true,
            image: 'https://images.unsplash.com/photo-1604382355076-af4b0eb60143?w=500&auto=format&fit=crop&q=80',
            sort_order: 0
          },
          {
            cafe_id: demoCafe._id,
            category_id: catBurgers._id,
            name: 'Classic Burger',
            description: 'Juicy patty with fresh veggies, crisp lettuce, cheddar, and house sauce.',
            price: 199,
            is_veg: true,
            availability: true,
            image: 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=500&auto=format&fit=crop&q=80',
            sort_order: 1
          },
          {
            cafe_id: demoCafe._id,
            category_id: catDrinks._id,
            name: 'Cold Brew Coffee',
            description: '16-hour slow steeped artisan coffee served over ice.',
            price: 149,
            is_veg: true,
            availability: true,
            image: 'https://images.unsplash.com/photo-1517701550927-30cf4ba1dba5?w=500&auto=format&fit=crop&q=80',
            sort_order: 2
          },
          {
            cafe_id: demoCafe._id,
            category_id: catDesserts._id,
            name: 'Chocolate Lava Cake',
            description: 'Warm molten dark chocolate center with powdered sugar dusting.',
            price: 179,
            is_veg: true,
            availability: true,
            image: 'https://images.unsplash.com/photo-1606313564200-e75d5e30476c?w=500&auto=format&fit=crop&q=80',
            sort_order: 3
          }
        ]);
        logger.info('✅ Demo Café sample menu items initialized');
      }
    }
  } catch (err) {
    if (err.code === 11000) {
      // Harmless race condition: another worker or process already created the demo account
      return;
    }
    logger.warn('Demo café initialization notice (non-fatal): ' + err.message);
  }
};

module.exports = ensureDemoCafe;
