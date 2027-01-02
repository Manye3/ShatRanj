const router = require('express').Router();
const Study = require('../models/Study');
const { limit } = require('../middleware/limits');
const { card, lesson, update, progress } = require('../training/practice');
const { analysisVersion, insights } = require('../training/insights');
const { recent } = require('../training/queue');
const byPlayer = req=>req.player;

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
  // Once a terminal status is visible, read the resulting studies afterwards.
  const scan = await req.app.locals.training.status(player);
  const [remaining, scanned, next, due, history] = await Promise.all([
    recent(player), Study.countDocuments({ player }),
    Study.findOne({ player, due: { $exists: true } }).sort({ due: 1 }).lean(),
    Study.countDocuments({ player, due: { $lte: now } }),
    Study.find({ player, lastAt: { $exists: true } }).sort({ lastAt: -1 }).limit(20)
      .select('puzzle.theme history').lean(),
  ]);
  res.json({
    scanned, remaining: remaining.length, ...scan,
    due, upcoming: next && next.due > now ? next.due : null,
    card: next && next.due <= now ? card(next) : null, progress: progress(history),
  });
});

router.param('scanId',(req,res,next,id)=>{
  if (!/^[a-f0-9]{24}$/.test(id)) return res.status(404).json({message:'Scan unavailable'});
  next();
});

router.get('/scans/:scanId',limit(60,60000,byPlayer),async (req,res)=>{
  const job = await req.app.locals.training.status(req.player,req.params.scanId);
  if (!job) return res.status(404).json({message:'Scan unavailable'});
  res.json(job);
});

async function submit(req,res) {
  const job = await req.app.locals.training.enqueue(req.player,req.params.scanId);
  if (!job) return res.status(404).json({message:'Scan unavailable'});
  if (job.status==='busy') return res.set('Retry-After','10').status(503)
    .json({message:'Training is busy. Please try again shortly.'});
  if (job.status==='idle') return res.status(200).json(job);
  res.location('/api/training/scans/'+job.scanId).status(202).json(job);
}
router.post('/scan',limit(10,60000,byPlayer),submit);
router.post('/scans/:scanId/retry',limit(2,60000,byPlayer),submit);

router.param('id', (req, res, next, id) => {
  if (!/^[a-f0-9]{24}$/.test(id)) return res.status(400).json({ message: 'Invalid puzzle' });
  next();
});

router.post('/:id/attempt', limit(60, 60000, byPlayer), async (req, res) => {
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

router.post('/:id/explain', limit(8, 60000, byPlayer), async (req, res) => {
  const row = await Study.findOne({ _id: req.params.id, player: req.player, due: { $gt: new Date() },
    sessions: { $gt: 0 } }).lean();
  if (!row) return res.status(404).json({ message: 'Finish the puzzle before asking the coach' });
  res.json(await req.app.locals.ai.lesson(row.puzzle, lesson(row).fact));
});
module.exports = router;
