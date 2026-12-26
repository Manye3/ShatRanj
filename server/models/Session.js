const mongoose = require('mongoose');

module.exports = mongoose.model('Session', new mongoose.Schema({
  _id: String,
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  expiresAt: { type: Date, required: true, expires: 0 },
}, { versionKey: false }));
