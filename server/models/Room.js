const mongoose = require('mongoose');

// Only server-generated snapshots enter this collection. Pending settlements never expire.
module.exports = mongoose.model('Room', new mongoose.Schema({
  _id: String,
  state: { type: mongoose.Schema.Types.Mixed, required: true },
  expiresAt: { type: Date, expires: 0 },
}, { versionKey: false }));
