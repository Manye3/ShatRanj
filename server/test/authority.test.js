const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { fork } = require('node:child_process');
const mongoose = require('mongoose');
const database = require('./mongo');
const connectDB = require('../config/db');
const Room = require('../models/Room');
const storage = require('../game/storage');
const manager = require('../game/rooms');
const { newRound, expire } = require('../game/match');

const io = { to: () => ({ emit() {} }) };
const player = username => ({ id: new mongoose.Types.ObjectId().toString(), username, rating: 1200, expires:Infinity });
function socket(user) {
  return {
    connected: true, data: { player: user }, join() {}, leave() {},
    emit(name, frame) { if (name === 'roomState') this.frame = frame; },
  };
}
const scope = s => ({ roomId:s.frame.roomId, round:s.frame.round, revision:s.frame.revision });
const move = file => ({ from:file+'2', to:file+'4' });

async function setup(t) {
  const db = await database();
  const m = manager(io,true,()=>true);
  t.after(async () => { await m.close(); await mongoose.disconnect(); await db.close(); });
  await connectDB(db.uri);
  const w = socket(player('White')), b = socket(player('Black'));
  const state = newRound('abcd1234',storage.roundId(),'3+2',w.data.player,Date.now(),b.data.player);
  await Room.create({_id:state.id,state});
  await m.start();
  await m.join(w,state.id);
  await m.join(b,state.id);
  return { m, w, b, db, read: () => Room.findById(state.id).lean() };
}

test('70 concurrent rooms survive a lost bulk reply without publishing a move twice', async t=>{
  const db = await database();
  const m = manager(io,true,()=>true);
  t.after(async ()=>{ await m.close(); await mongoose.disconnect(); await db.close(); });
  await connectDB(db.uri);
  const rooms = Array.from({length:70},(_,i)=>{
    const id = i.toString(16).padStart(8,'0');
    const w = socket(player('White'+i)), b = socket(player('Black'+i));
    const state = newRound(id,storage.roundId(),'10+0',w.data.player,Date.now(),b.data.player);
    return {id,state,w,b};
  });
  await Room.insertMany(rooms.map(({id,state})=>({_id:id,state})));
  await m.start();
  await Promise.all(rooms.map(async ({id,w,b})=>{
    await m.join(w,id);
    await m.join(b,id);
  }));
  const bulk = Room.collection.bulkWrite.bind(Room.collection);
  let lost = false;
  t.mock.method(Room.collection,'bulkWrite',async (operations,options)=>{
    const result = await bulk(operations,options);
    if (!lost) {
      lost = true;
      throw Error('Lost reply after durable commit');
    }
    return result;
  });
  const publications = [];
  for (const {b} of rooms) {
    const emit = b.emit;
    b.emit = function(name,frame) {
      if (name==='roomState' && frame.ply===1) publications.push(frame.roomId);
      return emit.call(this,name,frame);
    };
  }
  const moves = rooms.map(({w},i)=>m.action(w,'makeMove',{...scope(w),move:move(i%2?'e':'d')}));
  await Promise.all(moves);
  assert.ok(lost);
  assert.deepEqual(publications.sort(),rooms.map(r=>r.id));
  const saved = await Room.find().sort({_id:1}).lean();
  assert.equal(saved.length,rooms.length);
  for (const [i,{state}] of saved.entries()) {
    assert.equal(state.ply,1);
    assert.equal(state.pgn,i%2?'1. e4':'1. d4');
    assert.equal(rooms[i].b.frame.fen,state.fen);
    assert.equal(rooms[i].w.frame.revision,state.revision);
  }
  await Promise.all(rooms.map(({b})=>m.action(b,'makeMove',{...scope(b),move:{from:'e7',to:'e5'}})));
  assert.equal(await Room.countDocuments({'state.ply':2}),70);
});

test('a committed move survives a lost save acknowledgement and a different retry', async t => {
  const {m,w,b,read} = await setup(t);
  const before = scope(w);
  const save = storage.save;
  t.mock.method(storage,'save',async (...args) => {
    await save(...args);
    throw Error('Lost acknowledgement');
  }, {times:1});
  await m.action(w,'makeMove',{...before,move:move('e')}).catch(()=>{});
  assert.equal((await read()).state.last.san,'e4');
  await assert.rejects(m.action(w,'makeMove',{...before,move:move('d')}));
  const {state} = await read();
  assert.equal(state.last.san,'e4');
  assert.equal(state.revision,before.revision+1);
  assert.equal(w.frame.fen,state.fen);
  assert.equal(b.frame.fen,state.fen);
});

test('overlapping managers cannot both restore and write the same game', async t => {
  const {read} = await setup(t);
  const other = manager(io,true,()=>true);
  t.after(()=>other.close());
  const before = await read();
  await assert.rejects(other.start(), /owner/i);
  assert.deepEqual(await read(),before);
});

test('a second Node process cannot take over a live owner', {timeout:60000}, async t => {
  const {db,read} = await setup(t);
  const before = await read();
  const child = fork(require.resolve('./owner-probe'), [], {
    silent:true, windowsHide:true, env:{ TEST_DB:db.uri },
  });
  t.after(()=>{ if (child.exitCode === null) child.kill(); });
  const [exit] = await once(child,'exit',{signal:AbortSignal.timeout(40000)});
  assert.equal(exit,0);
  assert.deepEqual(await read(),before);
});

test('a process crash leaves a bounded lease and preserves the acknowledged move', {timeout:60000}, async t=>{
  const {db,m,w,read} = await setup(t);
  await m.action(w,'makeMove',{...scope(w),move:move('e')});
  const before = await read();
  await m.close();
  const child = fork(require.resolve('./owner-probe'), ['--crash'],{
    silent:true, windowsHide:true, env:{TEST_DB:db.uri},
  });
  t.after(()=>{ if (child.exitCode === null) child.kill(); });
  const [exit] = await once(child,'exit',{signal:AbortSignal.timeout(30000)});
  assert.equal(exit,17);
  const interrupted = await read();
  const replacement = manager(io,true,()=>true);
  try {
    await replacement.start(true);
    const restored = await read();
    assert.ok(restored.generation > interrupted.generation);
    assert.equal(restored.state.fen,before.state.fen);
    assert.equal(restored.state.pgn,before.state.pgn);
    assert.deepEqual(restored.state.offline,interrupted.state.offline);
  } finally { await replacement.close(); }
});

test('restart assigns both previously connected seats an identical deadline', async t => {
  const {m,read} = await setup(t);
  await m.close();
  let time = Date.now();
  const other = manager(io,true,()=>true,null,()=>++time);
  t.after(()=>other.close());
  await other.start();
  const {state} = await read();
  assert.equal(state.offline.w,state.offline.b);
  assert.ok(expire(state,state.offline.b));
  assert.equal(state.end.result,'draw');
});

test('receipt before the grace deadline survives a slow room write', {timeout:30000}, async t => {
  const db = await database();
  let now = 0;
  const m = manager(io,true,()=>true,null,()=>now);
  t.after(async () => { await m.close(); await mongoose.disconnect(); await db.close(); });
  await connectDB(db.uri);
  await m.start();
  const w = socket(player('Alice')), b = socket(player('Bob'));
  t.mock.method(storage,'account',async id=>({id,username:'Test',rating:1200}));
  t.mock.method(storage,'settle',async state=>({...state,phase:'finished'}));
  const save = t.mock.method(storage,'save',async()=>{});
  const {roomId} = await m.create(w,{timeControl:'3+2'});
  await m.join(w,roomId);
  await m.join(b,roomId);
  now = 1000;
  await m.leave(w,false);
  const gate = Promise.withResolvers(), entered = Promise.withResolvers();
  save.mock.mockImplementationOnce(async()=>{ entered.resolve(); await gate.promise; });
  now = 15500;
  const offer = m.action(b,'offerDraw',scope(b));
  await Promise.race([entered.promise,offer.then(()=>assert.fail('Save was not delayed'))]);
  const fresh = socket(w.data.player);
  now = 15900;
  const join = m.join(fresh,roomId);
  now = 16150;
  gate.resolve();
  await Promise.all([offer,join]);
  assert.equal(fresh.frame.phase,'active');
  assert.equal(fresh.frame.offline.w,null);
  assert.equal(fresh.frame.draw,'b');
  for (const [offset,expected] of [[-1,'active'],[0,'finished'],[1,'finished']]) {
    const first = socket(player('A')), second = socket(player('B'));
    now += 100;
    const created = await m.create(first,{timeControl:'3+2'});
    await m.join(first,created.roomId);
    await m.join(second,created.roomId);
    await m.leave(first,false);
    const wait = Promise.withResolvers(), started = Promise.withResolvers();
    save.mock.mockImplementationOnce(async()=>{ started.resolve(); await wait.promise; });
    const pending = m.action(second,'offerDraw',scope(second));
    await Promise.race([started.promise,pending.then(()=>assert.fail('Save was not delayed'))]);
    now += 15000 + offset;
    const replacement = socket(first.data.player);
    const incoming = m.join(replacement,created.roomId);
    now += 500;
    wait.resolve();
    await Promise.all([pending,incoming]);
    assert.equal(replacement.frame.phase,expected);
    if (expected === 'finished') assert.equal(replacement.frame.end.termination,'abandonment');
  }
});

test('a failed write and unavailable readback block newer input until recovery', async t => {
  const {m,w,b,read} = await setup(t);
  const before = scope(w);
  t.mock.method(storage,'save',async()=>{throw Error('Write unavailable');},{times:1});
  t.mock.method(storage,'read',async()=>{throw Error('Read unavailable');},{times:1});
  await assert.rejects(m.action(w,'makeMove',{...before,move:move('e')}),/Read unavailable/);
  assert.equal((await read()).state.ply,0);
  assert.equal(b.frame.ply,0);
  await assert.rejects(m.action(w,'makeMove',{...before,move:move('d')}),/Position changed/);
  assert.equal((await read()).state.last.san,'e4');
  assert.equal(w.frame.fen,b.frame.fen);
  assert.equal(m.metrics().recovered,1);
});

test('a new generation rejects stale writes, deletes and creation',async t=>{
  const {m,w,read} = await setup(t);
  const before = await read();
  const {checkpoints} = require('../game/checkpoints');
  const save = checkpoints(Room.collection);
  // Simulate a paused owner whose lease elapsed while a request was in flight.
  await mongoose.connection.db.collection('room_owners').updateOne({_id:'rated'},{$set:{until:new Date(0)}});
  const other = manager(io,true,()=>true);
  try {
    await other.start();
    const current = await read();
    assert.ok(current.generation > before.generation);
    const stale = {...current.state,revision:current.state.revision+1,ply:1};
    const old = {generation:before.generation,current:()=>true};
    await assert.rejects(save(stale,current.state,old.generation),/conflict/);
    await assert.rejects(storage.cancel(current.state,old),/owner/);
    await assert.rejects(m.create(socket(player('Third')),{timeControl:'1+0'}),/owner/);
    await assert.rejects(m.action(w,'makeMove',{...scope(w),move:move('e')}),/owner/);
    assert.deepEqual(await read(),current);
    assert.equal(await Room.countDocuments(),1);
  } finally { await other.close(); }
});

test('same generation still rejects wrong rounds, stale revisions and missing rooms in a batch',async t=>{
  const {read} = await setup(t);
  const {state,generation} = await read();
  const save = require('../game/checkpoints').checkpoints(Room.collection);
  const next = {...state,revision:state.revision+1,ply:1};
  const attempts = await Promise.allSettled([
    save(next,{...state,round:'old'},generation),
    save(next,{...state,revision:state.revision-1},generation),
    save({...next,id:'aaaaaaaa'},{...state,id:'aaaaaaaa'},generation),
  ]);
  assert.ok(attempts.every(a=>a.status==='rejected'));
  assert.deepEqual((await read()).state,state);
  assert.equal(await Room.countDocuments(),1);
});
