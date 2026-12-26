const mongoose = require('mongoose');
const { Schema } = mongoose;
const score = { unit: String, value: Number };
const puzzle = new Schema({
  fen: String, color: String, turn: Number, mate: Boolean, answer: String, theme: String,
  line: [String], original: [String], perspective: String, best: score, played: score,
}, { _id: false });

const study = new Schema({
  player: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  game: { type: Schema.Types.ObjectId, ref: 'Game', required: true },
  opponent: String, engine: String, scanNodes: Number, confirmNodes: Number, turns: Number,
  playedAt: Date, analysisVersion: Number, firstPractice: Date,
  choices: [{ _id: false, theme: String, chances: Number, found: Number }],
  puzzle, due: Date, version: { type: Number, default: 0 },
  misses: { type: Number, default: 0 }, hinted: { type: Boolean, default: false },
  sessions: { type: Number, default: 0 }, streak: { type: Number, default: 0 },
  history: [{ _id: false, outcome: String, at: Date }], lastAt: Date,
}, { timestamps: true });
study.index({ player: 1, game: 1 }, { unique: true });
study.index({ player: 1, analysisVersion: 1, playedAt: -1, game: -1 });
study.index({ player: 1, due: 1 });
study.index({ player: 1, lastAt: -1 });
module.exports = mongoose.model('Study', study);
