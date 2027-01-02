const test = require('node:test');
const assert = require('node:assert/strict');
const { Chess } = require('chess.js');
const { computeBestMove, searchPosition, searchWithDeadline } = require('../../shared/engine.mts');

const passant = '4k3/7p/8/3pP3/8/8/6P1/4K3 w - d6 0 31';

test('timed search returns only a completed depth and restores every move on interruption',()=>{
  const board = new Chess();
  board.move('e4');
  const fen = board.fen();
  const one = searchPosition(board,1);
  let polls=0;
  const limited = searchWithDeadline(board,4,()=>++polls===2);
  assert.equal(polls,2);
  assert.deepEqual(limited,{move:one.move,depth:1,limited:true});
  assert.equal(board.fen(),fen);
  assert.deepEqual(board.history(),['e4']);
  assert.deepEqual(searchWithDeadline(board,4,()=>true),limited);
  assert.throws(()=>searchWithDeadline(board,3,()=>{throw Error('Clock failure');}),/Clock failure/);
  assert.throws(()=>searchWithDeadline(board,5,()=>true),/depth/);
});

test('uninterrupted deepening reaches Expert depth and agrees with full minimax',()=>{
  const board = new Chess(passant);
  const best = searchPosition(board,4);
  assert.deepEqual(searchWithDeadline(board,4,()=>false),{move:best.move,depth:4,limited:false});
  assert.equal(board.fen(),passant);
});

test('a busy HTTP worker returns a legal shallow move and can immediately search again',async t=>{
  const { Worker } = require('node:worker_threads');
  const { once } = require('node:events');
  const worker = new Worker(require.resolve('../utils/engineWorker'));
  t.after(()=>worker.terminate());
  const board = new Chess(passant);
  for (const [searchUntil,depth] of [[0,1],[Infinity,4]]) {
    const reply = once(worker,'message',{signal:AbortSignal.timeout(10000)});
    worker.postMessage({fen:passant,level:4,searchUntil});
    const [{result}] = await reply;
    assert.deepEqual(result,{fen:passant,move:searchPosition(board,depth).move,depth,limited:depth<4});
  }
});

function compare(game) {
  const fen = game.fen();
  const history = game.history();
  const original = searchPosition(game, 4, false);
  assert.equal(original.entries, 0);
  const cached = searchPosition(game, 4);
  assert.equal(cached.score, original.score);
  assert.equal(cached.move, original.move);
  assert.equal(game.fen(), fen);
  assert.deepEqual(game.history(), history);
  assert.ok(cached.nodes <= original.nodes);
  return cached;
}

test('depth four reuses search results for either side without altering the board', () => {
  for (const [fen, expected] of [
    [passant, 'exd6'],
    ['4k3/6p1/8/8/3Pp3/8/7P/4K3 b - d3 0 31', 'exd3'],
  ]) {
    const game = new Chess(fen);
    const result = compare(game);
    assert.equal(result.move, expected);
    assert.ok(result.hits > 0);
    assert.ok(result.entries > 0 && result.entries <= 4096);
    assert.deepEqual(searchPosition(game, 4), result, 'a new search starts with an empty table');
  }
});

test('the draw clock, a pawn reset and terminal positions retain their scores', () => {
  const game = new Chess('8/8/8/8/8/2k5/5K2/6R1 w - - 97 50');
  assert.equal(compare(game).score, 0);
  assert.ok(compare(new Chess(passant.replace('d6 0', '- 97'))).move);
  for (const [fen, score] of [
    ['7k/6Q1/6K1/8/8/8/8/8 b - - 100 51', 99999],
    ['7k/5Q2/6K1/8/8/8/8/8 b - - 0 51', 0],
    ['7k/8/8/8/8/8/8/KR6 b - - 100 51', 0],
  ]) {
    const board = new Chess(fen);
    assert.equal(searchPosition(board, 4).score, score);
    assert.equal(computeBestMove(board, 4), null);
  }
});

test('a repeated position retains its path-dependent draw and never shares a cached score', () => {
  const board = new Chess('6k1/7p/8/8/8/8/P7/1K6 w - - 0 1');
  const cycle = ['Ka1', 'Kh8', 'Kb1', 'Kg8'];
  cycle.forEach(move => board.move(move));
  assert.equal(compare(board).entries, 0);
  cycle.forEach(move => board.move(move));
  assert.ok(board.isThreefoldRepetition());
  assert.equal(computeBestMove(board, 4), null);
  assert.ok(searchPosition(new Chess(board.fen()), 4).move);
});

test('shallow levels skip allocation and the existing beginner random choice is preserved', () => {
  const board = new Chess(passant);
  for (const depth of [1, 2, 3]) {
    const result = searchPosition(board, depth);
    assert.equal(result.entries, 0);
    assert.equal(result.hits, 0);
    assert.equal(computeBestMove(board, depth, () => 1), result.move);
  }
  assert.equal(computeBestMove(board, 1, () => 0), board.moves()[0]);
  for (const invalid of [0, -1, 5, 3.5, NaN]) assert.throws(() => searchPosition(board, invalid), RangeError);
});
