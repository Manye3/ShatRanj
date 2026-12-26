const router = require('express').Router();
const Study = require('../models/Study');
const { limit } = require('../middleware/limits');
const { card, lesson, update, progress } = require('../training/practice');
const { analysisVersion, insights } = require('../training/insights');
const { recent } = require('../training/queue');

router.use(async (req, res, next) => {
  const user = await req.app.locals.sessions.identify(req.cookies.token);
  if (!user) return res.status(401).json({ message: 'Sign in to access your training' });
  req.player = user.id;
  next();
});

router.get('/insights', async (req, res) => {
  const rows = await Study.find({ player: req.player, analysisVersion })
    .sort({ playedAt: -1, game: -1 }).limit(20)
    .select('playedAt turns choices puzzle.theme firstPractice history sessions').lean();
  res.json(insights(rows.map(row => ({
    ...row, theme: row.puzzle?.theme,
    firstPractice: row.firstPractice || (row.sessions === row.history.length ? row.history[0]?.at : null),
  }))));
});

router.get('/', async (req, res) => {
  const player = req.player;
  const now = new Date();
  const [remaining, scanned, next, due, history] = await Promise.all([
    recent(player), Study.countDocuments({ player }),
    Study.findOne({ player, due: { $exists: true } }).sort({ due: 1 }).lean(),
    Study.countDocuments({ player, due: { $lte: now } }),
    Study.find({ player, lastAt: { $exists: true } }).sort({ lastAt: -1 }).limit(20)
      .select('puzzle.theme history').lean(),
  ]);
  res.json({
    scanned, remaining: remaining.length, status: req.app.locals.training.status(player),
    due, upcoming: next && next.due > now ? next.due : null,
    card: next && next.due <= now ? card(next) : null, progress: progress(history),
  });
});

router.post('/scan', limit(10, 60000), (req, res) => {
  if (!req.app.locals.training.enqueue(req.player))
    return res.status(503).json({ message: 'Training is busy. Please try again shortly.' });
  res.status(202).json({ status: 'running' });
});

router.param('id', (req, res, next, id) => {
  if (!/^[a-f0-9]{24}$/.test(id)) return res.status(400).json({ message: 'Invalid puzzle' });
  next();
});

router.post('/:id/attempt', limit(60, 60000), async (req, res) => {
  const now = new Date();
  const filter = { _id: req.params.id, player: req.player, due: { $lte: now } };
  const stale = () => res.status(409).json({ message: 'Training has changed. Refresh your board.' });
  const row = await Study.findOne(filter).lean();
  if (!row) return res.status(404).json({ message: 'Puzzle unavailable' });
  if (row.version !== req.body?.version) return stale();
  const changes = update(row, req.body, now);
  if (!changes) return res.status(400).json({ message: 'Invalid action or move' });
  const fresh = await Study.findOneAndUpdate({ ...filter, version: row.version }, changes, { returnDocument: 'after' }).lean();
  if (!fresh) return stale();
  res.json(fresh.sessions > row.sessions ? { lesson: lesson(fresh) } : { card: card(fresh) });
});

router.post('/:id/explain', limit(8, 60000), async (req, res) => {
  const row = await Study.findOne({ _id: req.params.id, player: req.player, due: { $gt: new Date() },
    sessions: { $gt: 0 } }).lean();
  if (!row) return res.status(404).json({ message: 'Finish the puzzle before asking the coach' });
  res.json(await req.app.locals.ai.lesson(row.puzzle, lesson(row).fact));
});
module.exports = router;
