const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const UserSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    minlength: 3,
    maxlength: 20,
  },
  lastGameId: { type: String, select: false },
  passwordHash: {
    select: false,
    type: String,
    required: true,
  },
  rating: { type: Number, default: 1200 },
  wins: { type: Number, default: 0 },
  losses: { type: Number, default: 0 },
  draws: { type: Number, default: 0 },
  gamesPlayed: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
});

UserSchema.index({ rating: -1, _id: 1 });

// Hash password before save
UserSchema.pre('save', async function () {
  if (!this.isModified('passwordHash')) return;
  this.passwordHash = await bcrypt.hash(this.passwordHash, 10);
});

// Compare password
UserSchema.methods.comparePassword = async function (password) {
  return bcrypt.compare(password, this.passwordHash);
};

// Strip sensitive fields from JSON
UserSchema.methods.toPublic = function () {
  return {
    id: this.id,
    username: this.username,
    rating: this.rating,
    wins: this.wins,
    losses: this.losses,
    draws: this.draws,
    gamesPlayed: this.gamesPlayed,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('User', UserSchema);
