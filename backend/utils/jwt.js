const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const generateToken = (id, role, tokenVersion) => {
  const payload = { id, role, jti: crypto.randomBytes(16).toString('hex') };
  if (tokenVersion !== undefined) {
    payload.tv = tokenVersion;
  }
  return jwt.sign(payload, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE || '7d'
  });
};

module.exports = { generateToken };
