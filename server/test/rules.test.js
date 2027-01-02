const test = require('node:test');
const assert = require('node:assert/strict');
const { Chess } = require('chess.js');
const { newRound, play, expire, position, snapshot } = require('../game/match');
const { calculateElo } = require('../utils/elo');
const { bucket } = require('../middleware/limits');
const settings = require('../config/settings');
const { validCredentials } = require('../controllers/authController');

const user = id => ({ id, username: id, rating: 1200 });
const round = () => newRound('test','round','3+2',user('Alice'), 0, user('Bob'));
const open = { move: { from: 'e2', to: 'e4' } };

test('equal final FENs with different histories keep their own repetition counts', () => {
  for (const line of [
    'Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8',
    'Nf3 Nf6 Nc3 Nc6 Nb1 Nb8 Ng1 Ng8',
  ]) {
    const game = round(), board = new Chess(), reference = new Chess();
    for (const san of line.split(' ')) {
      const move = reference.move(san);
      const previous = structuredClone(game);
      const next = {...game};
      play(next,game.turn,'makeMove',{move},game.ply+1,board);
      assert.deepEqual(game,previous);
      assert.equal(next.fen,reference.fen());
      assert.equal(next.phase==='settling',reference.isGameOver());
      Object.assign(game,next);
    }
    assert.equal(game.end?.termination,line.includes('Nc3') ? undefined : 'threefold_repetition');
  }
});

test('reject unknown clocks, invalid moves, wrong turn and move before both seats', () => {
  assert.throws(() => newRound('a','r','0+0',user('A'),0));
  const wait = newRound('a','r','1+0',user('A'),0);
  assert.throws(() => play(wait,'w','makeMove',open,1,new Chess()));
  const r = round();
  assert.throws(() => play(r,'b','makeMove',open,1,new Chess()));
  assert.throws(() => play(r,'w','makeMove',{ move: { from: 'e2', to: 'e5' } },1,new Chess()));
  assert.throws(() => play(r,'w','makeMove',{move:{from:['e2'],to:'e4'}},1,new Chess()));
  assert.equal(r.ply, 0);
});

test('check elapsed time before adding increment, including the exact flag instant', () => {
  for (const now of [179999,180000,180001]) {
    const r = round();
    play(r,'w','makeMove',open,now,new Chess());
    if (now < 180000) assert.equal(r.clock.w, 2001);
    else {
      assert.equal(r.ply,0);
      assert.equal(r.end.termination,'timeout');
      assert.equal(r.end.result,'black_win');
    }
  }
});

test('an earlier grace deadline takes precedence and cannot settle twice', () => {
  const r = round();
  r.offline.b = 15000;
  assert.equal(expire(r,14999),false);
  assert.equal(expire(r,180001),true);
  assert.equal(r.end.result,'white_win');
  assert.equal(expire(r,180002),false);
});

test('replay preserves repetition, capture, castling and underpromotion', () => {
  for (const line of [
    'Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8', 'e4 a6 e5 d5 exd6',
    'a4 h5 a5 h4 a6 h3 axb7 hxg2 bxa8=N', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O',
  ]) {
    const expected = new Chess();
    const r = round();
    for (const san of line.split(' ')) {
      const { from, to, promotion } = expected.move(san);
      play(r,r.turn,'makeMove',{ move: { from,to,promotion } },10,position(r));
      assert.equal(r.fen,expected.fen());
    }
    if (line.startsWith('Nf3')) assert.equal(r.end.termination,'threefold_repetition');
    assert.deepEqual(position(r).history(),expected.history());
  }
});

test('rating floor and snapshots reflect effective changes and hide account IDs', () => {
  assert.equal(calculateElo(100,100,'black_win').whiteDelta,0);
  assert.equal(snapshot(round(),10).white.id,undefined);
});

test('production settings, password bytes and throttle boundaries', () => {
  assert.throws(() => settings({ NODE_ENV:'production', CLIENT_URL:'https://site.test' }));
  assert.throws(() => settings({ MONGO_URI:'mongodb://localhost' }));
  assert.equal(validCredentials({ username:'Abe',password:'👌'.repeat(19) },true),false);
  assert.equal(validCredentials({ username:'leaderboard',password:'z'.repeat(16) },true),false);
  assert.equal(validCredentials({ username:'Abe',password:'z'.repeat(16) },true),true);
  const take = bucket(1,100);
  assert.ok(take('a',1)); assert.ok(!take('a',100)); assert.ok(take('a',101));
});

test('timeout beats a simultaneous departure, equal departures draw, and increments cannot rescue an expired clock',()=>{
  for (const [departure,result,reason] of [
    [179999,'draw','abandonment'], [180000,'black_win','timeout'], [180001,'black_win','timeout'],
  ]) {
    const r = round();
    r.offline = {w:departure,b:departure};
    assert.ok(expire(r,190000));
    assert.equal(r.end.result,result);
    assert.equal(r.end.termination,reason);
    assert.equal(r.end.finishedAt,Math.min(180000,departure));
    assert.equal(expire(r,190001),false);
  }
});

test('flagging against a bare king or globally insufficient material draws',()=>{
  for (const [material,expected] of [['R7','draw'],['7b','draw'],['7r','black_win']]) {
    const r = round();
    const board = new Chess('4k3/8/8/8/8/8/'+material+'/4K3 w - - 0 1');
    r.pgn = board.pgn();
    assert.ok(expire(r,180000));
    assert.equal(r.end.result,expected);
    assert.equal(r.end.termination,'timeout');
  }
});

test('promotion fields are mandatory only for promotion and invalid input leaves the position alone',()=>{
  const r = round(), board = new Chess();
  for (const promotion of ['q','K',null]) {
    assert.throws(()=>play(r,'w','makeMove',{move:{...open.move,promotion}},10,board));
    assert.equal(board.fen(),r.fen);
    assert.equal(r.ply,0);
  }
  for (const san of 'a4 h5 a5 h4 a6 h3 axb7 hxg2'.split(' ')) {
    const {from,to} = new Chess(r.fen).move(san);
    play(r,r.turn,'makeMove',{move:{from,to}},20,board);
  }
  assert.throws(()=>play(r,'w','makeMove',{move:{from:'b7',to:'a8'}},30,board));
  assert.equal(board.fen(),r.fen);
  play(r,'w','makeMove',{move:{from:'b7',to:'a8',promotion:'r'}},30,board);
  assert.equal(board.get('a8').type,'r');
});
