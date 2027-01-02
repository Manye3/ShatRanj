const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { parseArgs } = require('node:util');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const { Chess } = require('chess.js');
const { fixture, config, password } = require('./harness');
const database = require('./mongo');
const makeSessions = require('../middleware/auth');
const Game = require('../models/Game');
const Room = require('../models/Room');

// Observe real driver calls only in this disposable benchmark process.
function measureWrites() {
  const durations = [];
  const originals = new Map();
  for (const name of ['bulkWrite', 'replaceOne', 'updateOne']) {
    const original = Room.collection[name];
    originals.set(name, original);
    Room.collection[name] = async function (...args) {
      const start = performance.now();
      try { return await original.apply(this, args); }
      finally { durations.push(performance.now() - start); }
    };
  }
  return () => {
    for (const [name, original] of originals) Room.collection[name] = original;
    durations.sort((a,b)=>a-b);
    return { calls: durations.length, p95Ms: percentile(durations, .95) };
  };
}
const User = require('../models/User');

const line = ['e4','e5','Nf3','Nc6','Bb5','a6','Ba4','Nf6','O-O','Be7','Re1','b5'];
const percentile = (times, p) => Number(times[Math.ceil(times.length * p) - 1].toFixed(2));
async function act(s, name, data) {
  const ack = await s.sendAction(name,data);
  assert.ok(ack.ok,ack.message);
  return ack;
}

// An acknowledgement on one socket is not a delivery barrier on the other.
// Wait for the state a player would actually see before pressing the next button.
function waitForState(socket, matches) {
  if (matches(socket.state)) return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>{
      socket.off('roomState',receive);
      reject(Error('Timed out waiting for the next room state'));
    },6500);
    function receive(frame) {
      if (!matches(frame)) return;
      socket.off('roomState',receive);
      clearTimeout(timer);
      resolve();
    }
    socket.on('roomState',receive);
  });
}

async function run() {
  const { values } = parseArgs({ options: {
    clients: { type: 'string', default: '50' },
    training: { type: 'boolean', default: false },
    samples: { type: 'boolean', default: false },
  } });
  const count = Number(values.clients);
  if (!Number.isSafeInteger(count) || count < 2 || count % 2 !== 0)
    throw Error('--clients must be an even number of players, at least 2');
  const db = await database();
  let app;
  try {
    app = await fixture(db.uri);
    const pairs = [];
    const clients = [];
    let trainee;
    const verifyConnections = () => {
      assert.equal(clients.length, count);
      assert.ok(clients.every(s => s.connected && s.io.engine.transport.name === 'websocket'));
    };
    // Seed accounts outside the timed interval. Exercise the real session and socket handshake.
    const sessions = makeSessions(config);
    for (let i=0; i<count; i++) {
      const player = await User.create({ username:'Player'+i, passwordHash:password });
      let cookie;
      await sessions.create({ cookies:{} }, { cookie(name,value) { cookie=name+'='+value; } }, player);
      if (!i) trainee = cookie;
      clients.push(await app.connect(cookie));
    }
    for (let i=0;i<count;i+=2) {
      const pair = clients.slice(i,i+2);
      const {roomId} = await act(pair[0],'createRoom',{timeControl:'3+2'});
      await act(pair[0],'joinRoom',{roomId});
      await act(pair[1],'joinRoom',{roomId});
      pairs.push(pair);
    }
    await Promise.all(clients.map(s=>waitForState(s,f=>f?.phase==='active')));
    for (const mixed of [false,true]) {
      verifyConnections();
      const g = new Chess(), times = [], probes = [];
      const loop = monitorEventLoopDelay({resolution:10});
      const writes = measureWrites();
      const cpu = process.cpuUsage();
      const begin = performance.now();
      loop.enable();
      let searching = false;
      const search = async () => {
        searching = true;
        const result = await app.api('ai/move',{fen:new Chess().fen(),level:4});
        searching = false;
        assert.equal(result.status,200);
      };
      const scan = mixed && values.training;
      if (scan) assert.equal((await app.api('training/scan', {}, trainee)).status,202);
      const work = mixed ? search() : null;
      const health = async () => {
        while (searching) {
          await delay(75);
          const t = performance.now();
          assert.equal((await app.api('health')).status,200);
          probes.push(performance.now()-t);
        }
      };
      const check = health();
      for (const san of line) {
        const side = g.turn() === 'w' ? 0 : 1;
        const {from,to} = g.move(san);
        const fen = g.fen();
        await Promise.all(pairs.map(async pair => {
          const p = pair[side], q = pair[1-side];
          const received = new Promise((resolve,reject) => {
            const timeout = setTimeout(() => reject(Error('Missing opponent frame')),6500);
            const expectedPly = p.state.ply + 1, revision = p.state.revision + 1;
            const round = p.state.round, room = p.state.roomId;
            q.on('roomState', function receivedFrame(frame) {
              if (frame.round !== round || frame.roomId !== room ||
                  frame.ply !== expectedPly || frame.revision !== revision) return;
              q.off('roomState',receivedFrame);
              clearTimeout(timeout);
              times.push(performance.now()-start);
              resolve(frame);
            });
          });
          const start = performance.now();
          await act(p,'makeMove',{move:{from,to}});
          assert.equal((await received).fen,fen);
          assert.equal(p.state.fen,fen);
        }));
        await delay(150);
      }
      const elapsedMs = performance.now()-begin;
      const usage = process.cpuUsage(cpu);
      const databaseWrites = writes();
      await Promise.all([work,check]);
      loop.disable();
      verifyConnections();
      assert.equal(times.length, pairs.length * line.length);
      times.sort((a,b)=>a-b);
      probes.sort((a,b)=>a-b);
      console.log(JSON.stringify({
        clients:count, rooms:pairs.length, mixed, scan, n:times.length, ms:[.5,.95,.99,1].map(p=>percentile(times,p)),
        ...(values.samples && { samplesMs:times.map(ms => Number(ms.toFixed(3))) }),
        loopP95Ms: Number((loop.percentile(95)/1e6).toFixed(2)),
        databaseWrites, cpuMs: Math.round((usage.user+usage.system)/1000),
        movesPerSecond: Number((times.length*1000/elapsedMs).toFixed(2)),
        rssMiB: Math.round(process.memoryUsage().rss/1048576),
        healthSamples:probes.length, healthP95: probes.length ? percentile(probes,.95) : null,
      }));
      if (scan) {
        let plan;
        for (let i=0; i<200; i++) {
          plan=(await app.api('training',null,trainee)).data;
          if (!['queued','running','retrying'].includes(plan.status)) break;
          await delay(250);
        }
        assert.equal(plan.status,'completed');
        assert.equal(plan.scanned,1);
        console.log('Concurrent postgame analysis completed');
      }
      await Promise.all(pairs.map(async pair=>{
        const round = pair[0].state.round;
        await act(pair[0],'offerDraw');
        await waitForState(pair[1],f=>f.round===round && f.draw==='w');
        await act(pair[1],'acceptDraw');
        await Promise.all(pair.map(s=>waitForState(s,f=>f.round===round && f.phase==='finished')));
        if (!mixed) {
          await act(pair[0],'requestRematch');
          await waitForState(pair[1],f=>f.round===round && f.rematch.includes('w'));
          await act(pair[1],'requestRematch');
          await Promise.all(pair.map(s=>waitForState(s,f=>f.round!==round && f.phase==='active')));
          pair.reverse();
        }
      }));
    }
    assert.equal(await Game.countDocuments(),count);
    assert.equal(await User.countDocuments({ gamesPlayed:2, draws:2 }),count);
    console.log(count, 'completed matches and', count * 2, 'player results verified');
    for (const suffix of ['', '?summary=1']) {
      const {data} = await app.api('users/Player0/games'+suffix);
      assert.equal(data.games.length,2);
      console.log('history bytes',suffix || 'full',Buffer.byteLength(JSON.stringify(data)));
    }
    const user = await User.findOne({username:'Player0'});
    for (const [name,q] of [
      ['ranking', User.find().sort({rating:-1,_id:1}).limit(20)],
      ['history', Game.find({$or:[{'white.userId':user._id},{'black.userId':user._id}]}).sort({createdAt:-1,_id:-1}).limit(10)],
    ]) {
      const plan=await q.explain('executionStats');
      const {nReturned,totalDocsExamined,totalKeysExamined}=plan.executionStats;
      console.log(name, nReturned,totalDocsExamined,totalKeysExamined, JSON.stringify(plan.queryPlanner.winningPlan).match(/"stage":"[A-Z_]+"/g));
    }
  } finally { await app?.close(); await db.close(); }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
