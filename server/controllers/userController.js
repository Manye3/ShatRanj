const User = require('../models/User');
const Game = require('../models/Game');

function number(value, fallback, max) {
  if (value === undefined) return fallback;
  return typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number(value) <= max ? Number(value) : null;
}

async function getProfile(req, res) {
  const user = await User.findOne({ username: req.params.username });
  if (!user) return res.status(404).json({ message: 'Player not found' });
  res.json(user.toPublic());
}

async function getGameHistory(req, res) {
  const page = number(req.query.page, 1, 10000);
  const limit = number(req.query.limit, 10, 50);
  if (!page || !limit) return res.status(400).json({ message: 'Invalid page or limit' });
  const user = await User.findOne({ username: req.params.username }).select('_id').lean();
  if (!user) return res.status(404).json({ message: 'Player not found' });
  const filter = { $or: [{ 'white.userId': user._id }, { 'black.userId': user._id }] };
  const projection = '-white.userId -black.userId -__v' +
    (req.query.summary === '1' ? ' -pgn -aiSummary' : '');
  const [games, total] = await Promise.all([
    Game.find(filter).select(projection).sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit).limit(limit).lean(),
    Game.countDocuments(filter),
  ]);
  res.json({ games, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
}

async function getLeaderboard(req, res) {
  const limit = number(req.query.limit, 20, 100);
  if (!limit) return res.status(400).json({ message: 'Invalid limit' });
  const users = await User.find({}).sort({ rating: -1, _id: 1 }).limit(limit)
    .select('username rating wins losses draws gamesPlayed -_id').lean();
  res.json(users);
}

module.exports = { getProfile, getGameHistory, getLeaderboard };
