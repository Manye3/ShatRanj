const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { Chess } = require('chess.js');
const { fixture, password, config } = require('./harness');
const database = require('./mongo');
const Room = require('../models/Room');
const User = require('../models/User');
const Game = require('../models/Game');
const storage = require('../game/storage');
const { newRound, play } = require('../game/match');

async function until(condition) {
  for (let i = 0; i < 150; i++) {
    if (condition()) return;
    await wait(25);
  }
  assert.fail('Timed out waiting for state');
}

async function send(s, name, data) {
  const reply = await s.sendAction(name, data);
  assert.ok(reply.ok, reply.message);
  return reply;
}

test('replica set: sessions, two-player game, restart, reconnect, rematch and logout', { timeout: 100000 }, async t => {
  const db = await database();
  let f;
  t.after(async () => { await f?.close(); await db.close(); });
  f = await fixture(db.uri);
  assert.equal((await f.api('ready')).status,200);
  const duplicate = await Promise.all([f.register('Twin'),f.register('Twin')]);
  assert.deepEqual(duplicate.map(r=>r.status).sort(),[201,409]);
  assert.equal((await f.api('auth/register',{ username:'    ',password })).status,400);
  assert.equal((await f.api('auth/register',{ username:'Valid', password:'短'.repeat(25) })).status,400);
  assert.equal((await f.api('auth/me')).status,401);
  assert.equal((await f.api('auth/login', { username:'Ada', password }, null, { origin:'https://other.test' })).status,403);
  const first = await f.register('Ada');
  assert.equal(first.status,201);
  assert.equal(first.data.passwordHash,undefined);
  assert.equal((await f.register('Ada')).status,409);
  const second = await f.register('Bob');
  assert.equal((await f.api('auth/login',{ username:'Ada', password:'wrong' })).status,401);
  assert.equal((await f.api('auth/login',{ username:'Ada', password })).status,200);
  assert.equal((await f.api('auth/me',null,first.cookie)).data.username,'Ada');
  await assert.rejects(f.connect(), /Sign in/);
  let a = await f.connect(first.cookie), b = await f.connect(second.cookie);
  const { roomId } = await send(a,'createRoom',{timeControl:'3+2'});
  assert.equal((await b.sendAction('joinRoom',{roomId})).ok,false);
  await send(a,'joinRoom',{roomId});
  assert.ok(a.state.expiresIn > 0 && a.state.expiresIn <= 600000);
  await send(b,'joinRoom',{roomId});
  await until(()=>a.state.phase==='active');
  assert.equal(a.state.white.username,'Ada');
  assert.equal((await b.sendAction('makeMove',{move:{from:'e7',to:'e5'}})).ok,false);
  const third = await f.connect((await f.register('Carl')).cookie);
  assert.equal((await third.sendAction('joinRoom',{roomId})).ok,false);
  for (const action of ['sendMessage','declineDraw','signal','requestRematch']) {
    assert.equal((await third.sendAction(action,{roomId,round:a.state.round})).ok,false);
  }
  const chat = once(b,'chatMessage');
  await send(a,'sendMessage',{ text:'Hello!' });
  assert.equal((await chat)[0].username,'Ada');
  await send(a,'offerDraw');
  await until(()=>b.state.draw==='w');
  await send(b,'declineDraw');
  await until(()=>!a.state.draw);
  const turn = async (s,other,from,to) => {
    const rev = s.state.revision;
    await send(s,'makeMove',{move:{from,to}});
    await until(()=>other.state.revision > rev);
  };
  await turn(a,b,'f2','f3');
  a.disconnect();
  await until(()=>b.state.offline.w!==null);
  await wait(14000);
  a = await f.connect(first.cookie);
  await send(a,'joinRoom',{roomId});
  assert.match(a.state.pgn,/f3/);
  await until(()=>b.state.offline.w===null);
  await turn(b,a,'e7','e5');
  await wait(1600);
  assert.equal(a.state.phase,'active');
  await f.close(); f = null;
  f = await fixture(db.uri);
  a = await f.connect(first.cookie); b = await f.connect(second.cookie);
  await send(a,'joinRoom',{roomId});await send(b,'joinRoom',{roomId});
  await until(()=>a.state.offline.b===null);
  assert.match(a.state.pgn,/f3 e5/);
  await turn(a,b,'g2','g4');
  await turn(b,a,'d8','h4');
  await until(()=>a.state.phase==='finished');
  assert.equal(a.state.end.termination,'checkmate');
  const history = await f.api('users/Ada/games');
  assert.equal(history.data.total,1);
  const game = history.data.games[0];
  const summary = await f.api('users/Ada/games?summary=1');
  assert.equal(summary.data.games[0]._id, game._id);
  assert.equal(summary.data.games[0].pgn, undefined);
  assert.equal(game.white.userId,undefined);
  assert.equal((await f.api('games/'+game._id)).data.pgn,game.pgn);
  assert.equal((await f.api('games/bad-id')).status,400);
  assert.equal((await f.api('users/Ada/games?page=-1')).status,400);
  const chess = new Chess();chess.loadPgn(game.pgn);
  assert.equal(chess.getHeaders().Result,'0-1');
  assert.deepEqual(chess.history(),['f3','e5','g4','Qh4#']);
  assert.equal((await f.api('users/Ada')).data.rating,1184);
  assert.equal((await f.api('users/leaderboard?limit=1')).data[0].username,'Bob');
  const prior = a.state.round;
  await send(a,'requestRematch');await send(b,'requestRematch');
  await until(()=>a.state.round!==prior);
  assert.equal(a.state.color,'b');
  assert.equal(a.state.black.rating,1184);
  assert.equal((await a.sendAction('resign',{round:prior})).ok,false);
  await send(b,'offerDraw');await until(()=>a.state.draw==='w');
  await send(a,'acceptDraw');
  await until(()=>b.state.phase==='finished');
  assert.equal((await f.api('users/Ada/games?limit=1&page=2')).data.total,2);
  const disconnected = once(a,'disconnect');
  assert.equal((await f.api('auth/logout',{},first.cookie)).status,200);
  await disconnected;
  assert.equal((await f.api('auth/me',null,first.cookie)).status,401);
  await assert.rejects(f.connect(first.cookie), /Sign in/);
});

test('standalone recovery applies an interrupted settlement exactly once', async t => {
  const db = await database(false);
  let f;
  t.after(async () => { await f?.close(); await db.close(); });
  f = await fixture(db.uri);
  const white = (await f.register('White')).data, black = (await f.register('Black')).data;
  const r = newRound('12345678',storage.roundId(),'1+0',white,Date.now(),black);
  play(r,'w','resign',{},Date.now(),new Chess());
  await storage.save(r);
  await User.updateOne({_id:white.id},{lastGameId:r.round,rating:1184,losses:1,gamesPlayed:1});
  await storage.settle(r,false);await storage.settle(r,false);
  assert.equal((await User.findById(white.id)).gamesPlayed,1);
  assert.equal((await User.findById(black.id)).wins,1);
  assert.equal(await Game.countDocuments(),1);
  assert.equal((await Room.findById(r.id)).state.phase,'finished');
});

test('replica rollback, recovery of a pending result, and automatic forfeiture', { timeout:60000 }, async t => {
  const db = await database();
  let f;
  t.after(async () => { await f?.close(); await db.close(); });
  f = await fixture(db.uri);
  const white = await f.register('Walker'), black = await f.register('Runner');
  const room = newRound('abcdef12',storage.roundId(),'3+2',white.data,Date.now(),black.data);
  play(room,'w','resign',{},Date.now(),new Chess());
  await storage.save(room);
  const inconsistent = structuredClone(room);
  inconsistent.players.b.rating++;
  await assert.rejects(storage.settle(inconsistent,true), /Rating changed/);
  assert.equal((await User.findById(white.data.id)).gamesPlayed,0);
  assert.equal(await Game.countDocuments(),0);
  await f.close(); f = null;
  f = await fixture(db.uri);
  assert.equal((await User.findById(white.data.id)).losses,1);
  assert.equal((await User.findById(black.data.id)).wins,1);
  assert.equal(await Game.countDocuments(),1);
  const a = await f.connect(white.cookie), b = await f.connect(black.cookie);
  const { roomId } = await send(a,'createRoom',{timeControl:'10+0'});
  await send(a,'joinRoom',{roomId});
  await send(b,'joinRoom',{roomId});
  await until(()=>a.state.phase==='active');
  const invalid = await b.sendAction('signal',{data:{kind:'ice',candidate:{candidate:'test'}}});
  assert.equal(invalid.ok,false);
  const other = await f.connect(white.cookie);
  await send(other,'joinRoom',{roomId});
  assert.equal((await a.sendAction('resign')).ok,false);
  other.disconnect();
  await until(()=>b.state.offline.w!==null);
  await wait(15100);
  await until(()=>b.state.phase==='finished');
  assert.equal(b.state.end.termination,'abandonment');
  await send(a,'joinRoom',{roomId});
  assert.equal(a.state.phase,'finished');
  assert.equal((await User.findById(black.data.id)).wins,2);
  assert.equal(await Game.countDocuments(),2);
});

test('database interruption blocks rated actions and recovers without an invented result', async t => {
  const mongoose = require('mongoose');
  const connectDB = require('../config/db');
  const db = await database();
  let f;
  t.after(async () => { await f?.close(); await db.close(); });
  f = await fixture(db.uri);
  const a = await f.connect((await f.register('Alice')).cookie);
  const b = await f.connect((await f.register('Robert')).cookie);
  const {roomId} = await send(a,'createRoom',{timeControl:'1+0'});
  await send(a,'joinRoom',{roomId});
  await send(b,'joinRoom',{roomId});
  await until(()=>a.state.phase==='active');
  await mongoose.disconnect();
  assert.equal((await f.api('ready')).status,503);
  assert.equal((await f.register('Temporary')).status,503);
  assert.equal((await a.sendAction('resign')).ok,false);
  assert.equal(a.state.phase,'active');
  assert.equal(a.state.white.rating,1200);
  await connectDB(db.uri,true);
  assert.equal((await f.api('ready')).status,200);
  assert.equal(await Game.countDocuments(),0);
  assert.equal(await User.countDocuments({gamesPlayed:0}),2);
  await send(a,'resign');
  assert.equal(a.state.phase,'finished');
  assert.equal(await Game.countDocuments(),1);
});

test('expiring login closes the live socket and blocks a later handshake', async t => {
  const jwt = require('jsonwebtoken');
  const Session = require('../models/Session');
  const db = await database();
  let f;
  t.after(async () => { await f?.close(); await db.close(); });
  f = await fixture(db.uri);
  const player = (await f.register('Player')).data;
  const session = await Session.findOne({userId:player.id});
  const token = jwt.sign({}, config.secret, {
    jwtid:session.id, subject:player.id, expiresIn:3, issuer:'shatranj', audience:'player',
  });
  const cookie = 'token=' + token;
  const a = await f.connect(cookie);
  const [reason] = await once(a,'disconnect',{signal:AbortSignal.timeout(5000)});
  assert.equal(reason,'io server disconnect');
  await assert.rejects(f.connect(cookie), /Sign in/);
  assert.equal((await f.api('auth/me',null,cookie)).status,401);
});
