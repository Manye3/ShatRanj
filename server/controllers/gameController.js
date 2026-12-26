const Game = require('../models/Game');

async function getGame(req, res) {
  if (!/^[0-9a-f]{24}$/i.test(req.params.id)) return res.status(400).json({ message: 'Invalid game ID' });
  const game = await Game.findById(req.params.id).select('-white.userId -black.userId -__v').lean();
  if (!game) return res.status(404).json({ message: 'Game not found' });
  res.json(game);
}

module.exports = { getGame };
