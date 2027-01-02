const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const mongoose = require('mongoose');
const database = require('./mongo');
const connectDB = require('../config/db');
const { fixture } = require('./harness');
const { queue } = require('../training/queue');
const scans = require('../training/scans');
const { analysisVersion } = require('../training/insights');
const Scan = require('../models/Scan');
const Study = require('../models/Study');
const Game = require('../models/Game');

const id = () => new mongoose.Types.ObjectId();
const success = {turns:1,choices:[]};
function game(player, pgn='1. e4 e5', age=0) {
  return {white:{userId:player,username:'Alice',rating:1200},black:{userId:id(),username:'Bob',rating:1200},
    pgn,result:'draw',moves:2,timeControl:'3+2',createdAt:new Date(Date.now()-age)};
}
async function setup(t, replica=true) {
  const db = await database(replica);
  const workers = [];
  t.after(async ()=>{
    for (const worker of workers) await worker.close();
    await mongoose.disconnect();
    await db.close();
  });
  const transactions = await connectDB(db.uri);
  return execute=>{
    const worker = queue({execute});
    workers.push(worker);
    worker.start(transactions,()=>true);
    return worker;
  };
}

async function until(check, ms=15000) {
  const deadline = Date.now()+ms;
  while (Date.now()<deadline) {
    const result = await check();
    if (result) return result;
    await delay(40);
  }
  assert.fail('Timed out waiting for training state');
}

test('concurrent admission reserves eight slots, coalesces a player and freezes three of twelve', async t=>{
  await setup(t);
  const players = Array.from({length:9},id);
  await Game.create([...players.map(p=>game(p)),...Array.from({length:13},(_,i)=>game(players[0],'1. d4',i*1000))]);
  assert.equal((await scans.recent(players[0])).length,12);
  const dup = await Promise.all(Array.from({length:8},()=>scans.admit(players[0])));
  assert.equal(new Set(dup.map(row=>row.scanId)).size,1);
  assert.equal(dup[0].total,3);
  assert.equal((await scans.recent(players[0])).length,9);
  const admitted = await Promise.all(players.slice(1).map(p=>scans.admit(p)));
  assert.equal(admitted.filter(row=>row.status==='busy').length,1);
  assert.equal(await Scan.countDocuments({active:true}),8);
  assert.equal((await scans.admit(players[0])).scanId,dup[0].scanId);
  assert.equal(await scans.status(players[1],dup[0].scanId),null);
  assert.equal(await scans.admit(players[0],String(id())),null);
  const original = await Scan.findById(dup[0].scanId).lean();
  await Game.create(game(players[0],'1. c4'));
  const current = await Scan.findById(dup[0].scanId).lean();
  assert.deepEqual(current.items,original.items);
  // Even after a slot is freed, duplicate work for the same game version is impossible.
  await Scan.updateOne({_id:original._id},{$set:{active:false}});
  await assert.rejects(Scan.create({player:players[0],analysisVersion,items:original.items,slot:original.slot}),{code:11000});
});

test('worker rotates by player, reports a live lease and returns interrupted work on shutdown', async t=>{
  const start = await setup(t);
  const a = id(), b = id();
  await Game.create([game(a,'a1'),game(a,'a2',1000),game(a,'a3',2000),game(b,'b1')]);
  const scan = await scans.admit(a);
  await scans.admit(b);
  const started = Promise.withResolvers();
  const first = start(async ({pgn}, signal)=>{
    started.resolve(pgn);
    await delay(30000,undefined,{signal});
  });
  assert.equal(await started.promise,'a1');
  assert.equal((await scans.status(a)).status,'running');
  assert.equal((await scans.status(b)).status,'queued');
  const stats = await first.metrics();
  assert.equal(stats.running,1);
  assert.equal(stats.queued,1);
  await first.close();
  assert.equal((await Scan.findById(scan.scanId)).items[0].attempts,0);
  assert.equal((await scans.status(a)).status,'queued');
  const order = [];
  start(async ({pgn})=>{ order.push(pgn); return success; });
  await until(async ()=>await Study.countDocuments()===4);
  assert.deepEqual(order,['b1','a1','a2','a3']);
  assert.equal((await scans.status(a)).status,'completed');
  assert.equal((await scans.admit(a)).status,'idle');
});

test('a stale worker cannot renew or publish, and transaction rollback preserves recoverable work', async t=>{
  await setup(t);
  const player = id();
  const record = await Game.create(game(player));
  const {scanId} = await scans.admit(player);
  const [first,second] = await Promise.all([scans.claim(),scans.claim()]);
  assert.equal([first,second].filter(Boolean).length,1);
  const old = first || second;
  assert.equal(await scans.renew(old.job),true);
  const expire = ()=>Scan.updateOne({_id:scanId},{$set:{availableAt:new Date(0)}});
  await expire();
  const next = await scans.claim();
  assert.equal(next.expired,true);
  assert.equal(await scans.renew(old.job),false);
  await assert.rejects(scans.finish(old,{game:record,result:success},true),/lease lost/);
  await assert.rejects(scans.finish(next,{game:record,result:{...success,choices:[{chances:'broken'}]}},true));
  assert.equal((await scans.status(player)).status,'running');
  assert.equal(await Study.countDocuments(),0);
  await expire();
  const last = await scans.claim();
  await scans.finish(last,{game:record,result:success},true);
  assert.equal(await Study.countDocuments(),1);
  assert.equal((await scans.status(player)).completed,1);
  await assert.rejects(scans.finish(last,{game:record,result:success},true),/lease lost/);
});

test('standalone restart reconciles saved work and preserves newer studies without rerunning the engine', async t=>{
  const start = await setup(t,false);
  const player = id();
  const record = await Game.create(game(player));
  const {scanId} = await scans.admit(player);
  await scans.claim();
  const due = new Date();
  await Study.create({player,game:record._id,analysisVersion:analysisVersion+1,sessions:2,due,history:[{at:due,outcome:'clean'}]});
  await Scan.updateOne({_id:scanId},{$set:{availableAt:new Date(0)}});
  let calls=0;
  const worker = start(async ()=>{calls++; return success;});
  await until(async ()=>(await scans.status(player)).status==='completed');
  assert.equal(calls,0);
  assert.equal((await worker.metrics()).recovered,1);
  const study = await Study.findOne({player});
  assert.equal(study.sessions,2);
  assert.equal(study.history.length,1);
  assert.equal(study.analysisVersion,analysisVersion+1);
  assert.deepEqual(study.due,due);
});

test('retry delays are bounded, persistent failures pause the worker, manual retry touches only failures', async t=>{
  const start = await setup(t);
  const player = id();
  await Game.create([game(player,'good'),game(player,'unavailable',2000)]);
  const {scanId} = await scans.admit(player);
  const attempts = [];
  let corrected = false;
  const worker = start(async ({pgn})=>{
    if (pgn==='unavailable' && !corrected) {
      attempts.push(Date.now());
      throw Error('transient engine issue');
    }
    return success;
  });
  await until(async ()=>(await scans.status(player)).status==='retrying');
  const waiting = await scans.status(player);
  assert.ok(waiting.retryAt);
  await until(async ()=>(await scans.status(player)).status==='partial');
  assert.equal(attempts.length,3);
  assert.ok(attempts[1]-attempts[0]>=1000 && attempts[2]-attempts[1]>=2000);
  assert.equal((await worker.metrics()).paused,true);
  assert.equal((await worker.metrics()).retries,2);
  assert.equal((await scans.admit(player)).status,'idle');
  const partial = await scans.status(player);
  assert.deepEqual(partial.reasons,['worker_error']);
  assert.equal(partial.failed,1);
  assert.equal(partial.completed,1);
  corrected = true;
  await worker.close();
  const retry = await scans.admit(player,scanId);
  assert.equal(retry.completed,1);
  start(async ({pgn})=>{ assert.equal(pgn,'unavailable'); return success; });
  await until(async ()=>(await scans.status(player)).status==='completed');
  assert.equal(await Study.countDocuments(),2);
  assert.equal(await scans.admit(player,scanId),null);
});

test('real HTTP service restarts accepted Stockfish scans, isolates invalid records and supports targeted retry', async t=>{
  const db = await database();
  let app;
  t.after(async ()=>{ try {await app?.close();} finally {await db.close();} });
  app = await fixture(db.uri);
  const [a,b] = await Promise.all([app.register('RestartA'),app.register('RestartB')]);
  const path = 'training/scans/';
  const submit = player=>app.api('training/scan',{},player.cookie);
  const check = async (user,scanId)=>{
    await delay(250);
    const response = await app.api(path+scanId,null,user.cookie);
    assert.equal(response.status,200);
    return response;
  };
  const games = await Game.create([game(a.data.id),game(b.data.id)]);
  const jobs = await Promise.all([submit(a),submit(b)]);
  assert.ok(jobs.every(r=>r.status===202 && r.data.scanId));
  await app.close();
  app = await fixture(db.uri);
  await Promise.all([a,b].map(async (user,i)=>{
    const scanId = jobs[i].data.scanId;
    await until(async ()=>(await check(user,scanId)).data.status==='completed',30000);
    assert.equal(await Study.countDocuments({game:games[i]._id,player:user.data.id}),1);
    assert.equal((await submit(user)).status,200);
  }));
  const bad = await Game.create([0,1,2,3].map(i=>game(a.data.id,i===3?'1. d4 d5':'1. BadGame',1000*i)));
  const failed = (await submit(a)).data.scanId;
  await until(async ()=>(await check(a,failed)).data.status==='failed');
  const failure = (await check(a,failed)).data;
  assert.equal(failure.failed,3);
  assert.deepEqual(failure.reasons,['invalid_game']);
  assert.equal((await app.api(path+failed+'/retry',{},b.cookie)).status,404);
  const fresh = (await submit(a)).data.scanId;
  await until(async ()=>(await check(a,fresh)).data.status==='completed');
  assert.ok(await Study.exists({game:bad[3]._id,player:a.data.id}));
  await Game.updateOne({_id:bad[0]._id},{$set:{pgn:'1. e4 e5'}});
  assert.equal((await app.api(path+failed+'/retry',{},a.cookie)).status,202);
  await until(async ()=>(await check(a,failed)).data.status==='partial');
  assert.equal((await check(a,failed)).data.completed,1);
  assert.equal((await check(a,failed)).data.failed,2);
});

test('overload rejects before admission with Retry-After and one account cannot spend another’s quota', async t=>{
  const db = await database();
  let app;
  t.after(async ()=>{ try {await app?.close();} finally {await db.close();} });
  app = await fixture(db.uri);
  const [a,b] = await Promise.all([app.register('QuotaA'),app.register('QuotaB')]);
  await Game.create(game(a.data.id));
  await Scan.create(Array.from({length:8},(_,slot)=>({slot,player:id(),analysisVersion,
    items:[{game:id()}],availableAt:new Date(Date.now()+60000)})));
  const submit = user=>app.api('training/scan',{},user.cookie);
  const full = await submit(a);
  assert.equal(full.status,503);
  assert.equal(full.retryAfter,'10');
  const burst = await Promise.all(Array.from({length:10},()=>submit(a)));
  assert.equal(burst.filter(r=>r.status===429 && r.retryAfter==='6').length,1);
  assert.equal((await submit(b)).status,200);
  assert.equal(await Scan.countDocuments({player:a.data.id}),0);
});

test('three expired attempts isolate a broken game without starting a fourth engine', async t=>{
  const start = await setup(t);
  const player = id();
  await Game.create(game(player));
  const {scanId} = await scans.admit(player);
  for (let attempt=1;attempt<=3;attempt++) {
    const claim = await scans.claim();
    assert.equal(claim.job.items[0].attempts,attempt);
    await Scan.updateOne({_id:scanId},{$set:{availableAt:new Date(0)}});
  }
  let calls = 0;
  start(async ()=>{ calls++; return success; });
  await until(async ()=>(await scans.status(player)).status==='failed');
  assert.equal(calls,0);
  const final = await Scan.findById(scanId);
  assert.equal(final.items[0].attempts,3);
  assert.equal(final.items[0].reason,'worker_interrupted');
  assert.equal(final.active,false);
  assert.equal(final.slot,undefined);
  assert.equal((await scans.admit(player)).status,'idle');
});
