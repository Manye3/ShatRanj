const { fork } = require('node:child_process');
const Game = require('../models/Game');
const Scan = require('../models/Scan');
const Study = require('../models/Study');
const scans = require('./scans');
const { analysisVersion } = require('./insights');

function run(input, signal) {
  return new Promise((resolve, reject) => {
    const child = fork(require.resolve('./worker'), [], {
      env: {}, execArgv: [], windowsHide: true, silent: true, signal,
    });
    let result;
    child.stdout.resume();
    child.stderr.resume();
    child.once('message', data => { result = data; });
    child.once('error', reject);
    child.once('exit', code => {
      if (code === 0 && result) resolve(result);
      else if (code === 2) reject(Object.assign(Error('Invalid game record'),{code:'INVALID_GAME'}));
      else reject(Error('Analysis failed'));
    });
    child.send(input, err => { if (err) { child.kill(); reject(err); } });
  });
}

async function analyze(claim, execute, signal) {
  const {job,index} = claim;
  const item = job.items[index];
  if (job.analysisVersion!==analysisVersion) return {reason:'version_changed'};
  if (await Study.exists({player:job.player,game:item.game,analysisVersion:{$gte:analysisVersion}})) return {};
  if (claim.exhausted) return {reason:'worker_interrupted'};
  const game = await Game.findOne({
    _id:item.game,$or:[{'white.userId':job.player},{'black.userId':job.player}],
    result:{$in:['white_win','black_win','draw']},moves:{$gt:0},
  }).select('white black pgn createdAt').lean();
  if (!game?.pgn) return {reason:'invalid_game'};
  const color = String(game.white.userId)===String(job.player) ? 'w':'b';
  const result = await execute({pgn:game.pgn,color}, signal);
  return {game,result};
}

function queue({execute=run}={}) {
  const stats = {analyzed:0,failures:0,retries:0,recovered:0,workerErrors:0,lastGameMs:0,lastWaitMs:0};
  const stop = new AbortController();
  let timer, working, transactions, available, wakeRequested = false;
  let consecutiveErrors = 0, pauseUntil = 0;

  async function processOne(claim) {
    const {job} = claim;
    if (claim.expired) stats.recovered++;
    stats.lastWaitMs = Math.max(0,job.lastStartedAt-job.turnAt);
    const lost = new AbortController();
    const heartbeat = setInterval(async()=>{
      try {
        if (!await scans.renew(job)) lost.abort();
      } catch { lost.abort(); }
    },scans.leaseMs/3);
    heartbeat.unref();
    try {
      const timeout = AbortSignal.timeout(45000);
      const signal = AbortSignal.any([stop.signal,lost.signal,timeout]);
      let outcome;
      try {
        outcome = await analyze(claim,execute,signal);
      } catch (err) {
        outcome = err.code==='INVALID_GAME' ? {reason:'invalid_game'} :
          {reason:timeout.aborted ? 'timeout':'worker_error',transient:true};
      }
      if (lost.signal.aborted) return;
      if (stop.signal.aborted && !claim.exhausted) outcome = {stopped:true};
      const item = await scans.finish(claim,outcome,transactions);
      if (item.status==='completed') stats.analyzed++;
      if (item.status==='failed') stats.failures++;
      if (item.status==='retrying') stats.retries++;
      stats.lastGameMs = item.durationMs;
      consecutiveErrors = outcome.transient ? consecutiveErrors+1 : 0;
      // Slow down a broken engine instead of exhausting the entire backlog.
      if (consecutiveErrors>=3) pauseUntil = Date.now()+5000;
    } finally { clearInterval(heartbeat); }
  }

  async function pump() {
    while (!stop.signal.aborted && available()) {
      if (pauseUntil>Date.now()) return pauseUntil-Date.now();
      const claim = await scans.claim();
      if (!claim) {
        // Enqueue wakes us immediately. Poll only as a fallback for recovered
        // work or a missed wake-up, and respect the earliest delayed retry.
        const next = await Scan.findOne({active:true}).sort({availableAt:1}).select('availableAt').lean();
        return next ? Math.max(100,Math.min(15000,next.availableAt-Date.now())) : 15000;
      }
      await processOne(claim);
    }
    return 1000;
  }

  function wake(ms=0) {
    if (stop.signal.aborted || !available) return;
    if (working) { wakeRequested=true; return; }
    clearTimeout(timer);
    timer = setTimeout(()=>{
      working = pump().catch(()=>{
        // A database failure leaves the claim recoverable by expiry.
        stats.workerErrors++;
        return 2000;
      }).then(wait=>{
        working = null;
        wake(wakeRequested ? 0 : wait);
        wakeRequested = false;
      });
    },ms);
    timer.unref();
  }

  async function enqueue(player, retryId) {
    if (!available?.() || stop.signal.aborted) return {status:'busy'};
    const job = await scans.admit(player,retryId);
    if (job?.scanId) wake();
    return job;
  }

  async function metrics() {
    const jobs = available?.() ? await Scan.find({active:true}).select('status turnAt').lean() : [];
    const counts = {queued:0,running:0,retrying:0};
    let oldestWaitMs = 0;
    for (const job of jobs) {
      counts[job.status]++;
      if (job.status!=='running') oldestWaitMs=Math.max(oldestWaitMs,Date.now()-job.turnAt);
    }
    return {...stats,...counts,oldestWaitMs,queuedOrRunning:jobs.length,paused:pauseUntil>Date.now()};
  }

  return {
    start(useTransactions,isAvailable) { transactions=useTransactions; available=isAvailable; wake(); },
    enqueue, status:scans.status, metrics,
    async close() {
      clearTimeout(timer);
      stop.abort();
      await working;
    },
  };
}
module.exports = { queue, recent:scans.recent, run };
