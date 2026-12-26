const { fork } = require('node:child_process');
const Game = require('../models/Game');
const Study = require('../models/Study');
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
      else reject(Error('Analysis failed'));
    });
    child.send(input, err => { if (err) { child.kill(); reject(err); } });
  });
}

async function recent(player) {
  const games = await Game.find({
    $or: [{ 'white.userId': player }, { 'black.userId': player }],
    result: { $in: ['white_win', 'black_win', 'draw'] }, moves: { $gt: 0 },
  }).sort({ createdAt: -1, _id: -1 }).limit(12).select('_id white black createdAt').lean();
  const done = await Study.find({ player, analysisVersion, game: { $in: games.map(g => g._id) } }).select('game').lean();
  const seen = new Set(done.map(row => String(row.game)));
  return games.filter(g => !seen.has(String(g._id)));
}

function queue() {
  const pending = new Set();
  const errors = new Set();
  const stop = new AbortController();
  let tail = Promise.resolve();
  let analyzed = 0, failures = 0, lastGameMs = 0;
  async function analyzeGame(player, game) {
    const begin = performance.now();
    const white = String(game.white.userId) === player;
    const { pgn } = await Game.findById(game._id).select('pgn').lean();
    const result = await run({ pgn, color: white ? 'w' : 'b' },
      AbortSignal.any([stop.signal, AbortSignal.timeout(45000)]));
    const { choices, puzzle, ...metadata } = result;
    // Backfill analytics without changing an existing puzzle or any attempt.
    const filter = { player, game: game._id };
    await Study.updateOne(filter, {
      $set: { choices, analysisVersion, playedAt: game.createdAt },
      $setOnInsert: {
        ...metadata, puzzle, opponent: (white ? game.black : game.white).username,
        ...(puzzle && { due: new Date() }),
      },
    }, { upsert: true, runValidators: true });
    lastGameMs = Math.round(performance.now() - begin);
    analyzed++;
  }
  async function scan(player) {
    if (stop.signal.aborted) return;
    const games = await recent(player);
    for (const game of games.slice(0, 3)) {
      if (stop.signal.aborted) return;
      try { await analyzeGame(player, game); }
      catch {
        if (stop.signal.aborted) return;
        recordError(player);
      }
    }
  }

  function recordError(player) {
    failures++;
    if (errors.size >= 500) errors.delete(errors.values().next().value);
    errors.add(player);
  }

  function enqueue(player) {
    if (pending.has(player)) return true;
    if (pending.size >= 8 || stop.signal.aborted) return false;
    pending.add(player);
    errors.delete(player);
    tail = tail.then(() => scan(player)).catch(() => recordError(player))
      .finally(() => pending.delete(player));
    return true;
  }
  return {
    enqueue, status: player => pending.has(player) ? 'running' : errors.has(player) ? 'failed' : 'idle',
    metrics: () => ({ queuedOrRunning: pending.size, analyzed, failures, lastGameMs }),
    close() { stop.abort(); return tail; },
  };
}
module.exports = { queue, recent, run };
