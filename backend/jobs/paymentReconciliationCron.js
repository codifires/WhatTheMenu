const cron = require('node-cron');
const Order = require('../models/Order');
const Cafe = require('../models/Cafe');
const OrderRevenue = require('../models/OrderRevenue');
const DailyTokenCounter = require('../models/DailyTokenCounter');
const Razorpay = require('razorpay');
const logger = require('../utils/logger');

const getRazorpayInstance = (cafe) => {
  if (cafe.razorpay_key_id && cafe.razorpay_key_secret) {
    return new Razorpay({ key_id: cafe.razorpay_key_id, key_secret: cafe.razorpay_key_secret });
  }
  if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
    return new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
  }
  return null;
};

const initPaymentReconciliationCron = (io) => {
  let isReconciling = false;

  cron.schedule('* * * * *', async () => {
    if (isReconciling) return;
    isReconciling = true;
    try {
      const thirtyMinsAgo = new Date(Date.now() - 30 * 60 * 1000);
      const oneMinAgo = new Date(Date.now() - 60 * 1000);

      const pendingOrders = await Order.find({
        payment_status: { $in: ['pending', 'failed'] },
        order_status: { $ne: 'cancelled' },
        payment_provider: 'razorpay',
        razorpay_order_id: { $exists: true, $ne: '' },
        created_at: { $gte: thirtyMinsAgo, $lte: oneMinAgo }
      });

      if (pendingOrders.length === 0) return;

      if (pendingOrders.length > 10) {
        logger.warn(`Elevated payment reconciliation backlog: ${pendingOrders.length} pending orders awaiting settlement`, {
          backlog_count: pendingOrders.length
        });
      }

      for (const order of pendingOrders) {
        try {
          const cafe = await Cafe.findById(order.cafe_id).select('+razorpay_key_secret razorpay_key_id');
          if (!cafe) continue;

          const rzp = getRazorpayInstance(cafe);
          if (!rzp) continue;

          const rzpOrder = await rzp.orders.fetch(order.razorpay_order_id);
          const expectedPaise = Math.round(order.total_amount * 100);

          if (
            rzpOrder &&
            rzpOrder.status === 'paid' &&
            (!rzpOrder.currency || rzpOrder.currency === 'INR') &&
            (rzpOrder.amount_paid || 0) >= expectedPaise
          ) {
            let verifiedMethod = 'online';
            let verifiedPaymentId = rzpOrder.id;
            try {
              const payments = await rzp.orders.fetchPayments(order.razorpay_order_id);
              if (payments && payments.items && payments.items.length > 0) {
                const successfulPayment = payments.items.find(p => p.status === 'captured');
                if (successfulPayment) {
                  verifiedPaymentId = successfulPayment.id;
                  if (successfulPayment.method) {
                    verifiedMethod = successfulPayment.method;
                  }
                }
              }
            } catch (err) {
              logger.warn('Payment reconciliation fetchPayments warning', { order_id: order._id, error: err.message });
            }

            let tokenNumber = order.token_number;
            if (!tokenNumber) {
              tokenNumber = await DailyTokenCounter.getNextToken(order.cafe_id);
            }

            const updatedOrder = await Order.findOneAndUpdate(
              {
                _id: order._id,
                payment_status: { $ne: 'received' },
                order_status: { $ne: 'cancelled' }
              },
              {
                $set: {
                  payment_status: 'received',
                  payment_provider: 'razorpay',
                  payment_transaction_id: verifiedPaymentId,
                  razorpay_payment_id: order.razorpay_payment_id || verifiedPaymentId,
                  payment_method: verifiedMethod,
                  token_number: tokenNumber,
                  order_status: order.order_status === 'new' ? 'new' : order.order_status
                }
              },
              { new: true }
            );

            if (!updatedOrder) continue;

            // Save to permanent revenue ledger idempotently
            try {
              await OrderRevenue.findOneAndUpdate(
                { order_number: updatedOrder.order_number },
                {
                  $setOnInsert: {
                    cafe_id: updatedOrder.cafe_id,
                    order_number: updatedOrder.order_number,
                    token_number: updatedOrder.token_number,
                    customer_name: updatedOrder.customer_name,
                    table_number: updatedOrder.table_number || '',
                    items: updatedOrder.items?.map(i => ({ name: i.name, quantity: i.quantity, price: i.price })) || [],
                    items_count: updatedOrder.items?.length || 0,
                    total_amount: updatedOrder.total_amount,
                    payment_provider: 'razorpay',
                    payment_method: verifiedMethod,
                    payment_method_details: updatedOrder.payment_transaction_id || 'razorpay',
                    payment_status: 'received',
                    order_created_at: updatedOrder.created_at,
                    payment_date: new Date()
                  }
                },
                { upsert: true, new: true }
              );
            } catch (revErr) {
              logger.warn('Payment reconciliation revenue insert warning', { order_number: updatedOrder.order_number, error: revErr.message });
            }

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
                message: `✅ Auto-Recovered Order: Token ${updatedOrder.token_number}`
              });

              io.to(`order-${updatedOrder.order_number}`).emit('order-updated', {
                order_number: updatedOrder.order_number,
                order_status: updatedOrder.order_status,
                payment_status: updatedOrder.payment_status,
                token_number: updatedOrder.token_number
              });
            }
          } else if (rzpOrder && (rzpOrder.status === 'attempted' || rzpOrder.status === 'created')) {
            const twentyFiveMinsAgo = new Date(Date.now() - 25 * 60 * 1000);
            if (order.created_at < twentyFiveMinsAgo && order.payment_status === 'pending') {
              await Order.updateOne(
                { _id: order._id, payment_status: 'pending' },
                { $set: { payment_status: 'failed' } }
              );
            }
          }
        } catch (err) {
          logger.warn('Payment reconciliation order check error', { order_id: order._id, error: err.message });
        }
      }
    } catch (error) {
      logger.error('Payment reconciliation cron error', { error: error.message });
    } finally {
      isReconciling = false;
    }
  });

  console.log('Payment reconciliation cron initialized (Runs every 1 minute).');
};

module.exports = initPaymentReconciliationCron;
