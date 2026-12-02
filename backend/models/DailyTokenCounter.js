const mongoose = require('mongoose');

const dailyTokenCounterSchema = new mongoose.Schema({
  cafe_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Cafe',
    required: true,
    index: true
  },
  date: {
    type: String, // 'YYYY-MM-DD'
    required: true
  },
  seq: {
    type: Number,
    default: 0
  }
}, {
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }
});

// Ensure only 1 counter document exists per café per calendar day
dailyTokenCounterSchema.index({ cafe_id: 1, date: 1 }, { unique: true });

const { getBusinessDateString, getStartOfBusinessDay } = require('../utils/dateTime');

/**
 * Concurrency-safe atomic token generator for restaurant orders.
 * Uses atomic $inc with upsert to prevent token collisions.
 */
dailyTokenCounterSchema.statics.getNextToken = async function (cafeId) {
  const Order = mongoose.model('Order');
  const now = new Date();
  const dateStr = getBusinessDateString(now);
  const maxRetries = 3;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      // Atomic increment with upsert
      const counter = await this.findOneAndUpdate(
        { cafe_id: cafeId, date: dateStr },
        { $inc: { seq: 1 } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      // If counter was just inserted (seq === 1), check if existing orders today had higher token numbers
      // This smoothly handles server restarts or preexisting orders created before this counter
      if (counter.seq === 1) {
        const startOfDay = getStartOfBusinessDay(now);

        const existingOrders = await Order.find({
          cafe_id: cafeId,
          created_at: { $gte: startOfDay },
          token_number: { $regex: /^#\d+$/ }
        }).select('token_number').lean();

        let maxExisting = 0;
        for (const o of existingOrders) {
          const num = parseInt(o.token_number.replace('#', ''), 10);
          if (!isNaN(num) && num > maxExisting) {
            maxExisting = num;
          }
        }

        if (maxExisting >= 1) {
          // Adjust counter to maxExisting + 1 so seq === 1 recovery never collides with an existing token
          const nextSeq = maxExisting + 1;
          const updated = await this.findOneAndUpdate(
            { cafe_id: cafeId, date: dateStr, seq: 1 },
            { $set: { seq: nextSeq } },
            { new: true }
          );
          if (updated) {
            return `#${updated.seq}`;
          }
          const bumped = await this.findOneAndUpdate(
            { cafe_id: cafeId, date: dateStr },
            { $inc: { seq: 1 } },
            { new: true }
          );
          return `#${bumped.seq}`;
        }
      }

      return `#${counter.seq}`;
    } catch (err) {
      // Catch MongoDB Duplicate Key Error on concurrent upsert collision (E11000)
      const isDuplicateKey = err.code === 11000 || err.codeName === 'DuplicateKey' || (err.message && err.message.includes('E11000'));
      if (isDuplicateKey && attempt < maxRetries) {
        // Concurrency collision on upsert creation: another worker created the counter document in this millisecond.
        // Wait briefly (exponential backoff: 25ms, 50ms) and retry in-place increment on the newly existing document.
        await new Promise((resolve) => setTimeout(resolve, attempt * 25));
        continue;
      }
      throw err;
    }
  }
};

module.exports = mongoose.model('DailyTokenCounter', dailyTokenCounterSchema);
