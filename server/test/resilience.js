// Isolated drills for a replica set on loopback. No external hosts or application data.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer, connect } = require('node:net');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { Chess } = require('chess.js');
const { start } = require('../server');
const { clientPool, config } = require('./harness');
const database = require('./mongo');
const { act, openings, deliver, waitForState, verifyHistory } = require('./benchmark');
const { seed, reconnect, stats } = require('./soak');
const Game = require('../models/Game');
const User = require('../models/User');
const Room = require('../models/Room');
const Study = require('../models/Study');
const scans = require('../training/scans');
const probe = require('../ops/probe');
const observer = require('../../ops/watch.cjs');

async function until(read, timeout=15000) {
  const end = performance.now()+timeout;
  do {
    const result = await read();
    if (result) return result;
    await delay(100);
  } while (performance.now()<end);
  assert.fail('Condition timed out');
}

// Delay each direction in order, or disconnect both ends. Never inspect payloads.
async function bridge(port) {
  const open = new Set();
  let offline = false, lag = false, tick = 0;
  async function forward(source,target) {
    try {
      for await (const chunk of source) {
        if (lag) await delay(20+(tick++*17)%41);
        if (target.destroyed) break;
        target.write(chunk);
      }
    } catch (error) {
      if (!source.destroyed) throw error;
    } finally { target.destroy(); }
  }
  const listener = createServer(front=>{
    if (offline) return front.destroy();
    const back = connect(port,'127.0.0.1');
    for (const socket of [front,back]) {
      socket.setNoDelay();
      open.add(socket);
      socket.on('close',()=>open.delete(socket));
    }
    void forward(front,back);
    void forward(back,front);
  }).listen(0,'127.0.0.1');
  await once(listener,'listening');
  function cut() {
    offline=true;
    for (const socket of open) socket.destroy();
  }
  return { port:listener.address().port, cut, restore(){ offline=false; }, jitter(){ lag=true; },
    close(){ cut(); return new Promise(resolve=>listener.close(resolve)); } };
}

async function setup(t, network) {
  const db = await database();
  let app, link, pool;
  t.after(async()=>{
    link?.restore();
    pool?.close();
    await app?.close();
    await link?.close();
    await db.close();
  });
  const uri = new URL(db.uri);
  if (!network) {
    link=await bridge(Number(uri.port));
    uri.port=String(link.port);
  }
  const token = randomBytes(32).toString('hex');
  app = await start({...config,mongo:uri.href,metricsToken:token,serveClient:true},null);
  if (network) link=await bridge(app.server.address().port);
  const base = 'http://127.0.0.1:'+(network ? link.port : app.server.address().port);
  pool=clientPool(base);
  // Exercise the probe's HTTP paths on loopback. TLS is covered by the release drill.
  const read = () => probe('https://localhost',app.revision,token,(url,options)=>
    fetch(base+new URL(url).pathname,options));
  return {link,pool,read};
}

test('100 clients preserve both boards through delay, jitter and three simultaneous reconnect waves',
  {timeout:120000},async t=>{
    const {pool,link,read} = await setup(t,true);
    const {pairs} = await seed(100,pool);
    const times = [], rejoins = [], boards = pairs.map(()=>new Chess());
    const expected = new Map();
    link.jitter();
    for (let ply=0;ply<12;ply++) {
      if (ply%4===2) {
        const wave = await Promise.all(pairs.map((pair,i)=>reconnect(pool,pair,(i+Math.floor(ply/4))%2,250)));
        rejoins.push(...wave);
      }
      await Promise.all(pairs.map((pair,i)=>
        deliver(pair.map(p=>p.socket),boards[i].move(openings[i%openings.length][ply]),times)));
    }
    await Promise.all(pairs.map(async ([white,black],i)=>{
      const w=white.socket, b=black.socket, round=w.state.round;
      expected.set(round,{white:white.id,black:black.id,fen:boards[i].fen(),moves:boards[i].history()});
      await act(w,'offerDraw');
      await waitForState(b,f=>f.draw==='w');
      await act(b,'acceptDraw');
      await Promise.all([w,b].map(s=>waitForState(s,f=>f.phase==='finished')));
    }));
    assert.equal(times.length,600);
    assert.equal(rejoins.length,150);
    assert.equal(await User.countDocuments({gamesPlayed:1,draws:1}),100);
    await verifyHistory(expected);
    const summary = await read();
    assert.equal(summary.checkpointFailures+summary.settlementFailures+summary.settling+summary.active,0);
    t.diagnostic(JSON.stringify({moves:times.length,moveMs:stats(times),rejoins:rejoins.length,rejoinMs:stats(rejoins)}));
  });

test('a connection cut at the write boundary delays publication and recovers one move',
  {timeout:90000},async t=>{
    const {pool,link,read} = await setup(t,false);
    const {pairs:[[white,black]]} = await seed(2,pool);
    const w=white.socket, b=black.socket;
    const observe = observer();
    assert.deepEqual(observe(await read()),[]);
    const {roomId,round,revision,fen} = w.state;
    let frames=0;
    b.on('roomState',frame=>{ if (frame.ply===1) frames++; });
    // Cut immediately before the real driver write. Keep the DB isolated until
    // the server has also had a chance to attempt its recovery read.
    const original = Room.collection.updateOne;
    const cut = t.mock.method(Room.collection,'updateOne',function(...args) {
      link.cut();
      return original.apply(this,args);
    },{times:1});
    const reply = await w.timeout(30000).emitWithAck('makeMove',{
      roomId,round,revision,move:{from:'e2',to:'e4'},
    });
    cut.mock.restore();
    assert.equal(reply.ok,false);
    assert.match(reply.message,/unconfirmed/);
    assert.equal(w.state.fen,fen);
    assert.equal(frames,0);
    link.restore();
    await until(async()=>(await pool.api('ready')).status===200,30000);
    await Promise.all([w,b].map(s=>waitForState(s,f=>f.ply===1)));
    const board = new Chess();
    board.move('e4');
    assert.equal(b.state.fen,board.fen());
    assert.equal((await Room.findById(roomId).lean()).state.fen,board.fen());
    assert.deepEqual(observe(await read()),[{condition:'checkpoint',state:'alert'}]);
    const stale = await w.sendAction('makeMove',{revision,move:{from:'d2',to:'d4'}});
    assert.equal(stale.ok,false);
    await deliver([w,b],board.move('c5'),[]);
    assert.equal(frames,1);
    assert.equal(await Game.countDocuments(),0);
    assert.deepEqual(observe(await read()),[{condition:'checkpoint',state:'clear'}]);
    t.diagnostic('Checkpoint alerted, confirmed once after recovery, rejected stale input and cleared');
  });

test('database outage beyond the lease, aborted settlement and delayed training raise and clear alerts',
  {timeout:240000},async t=>{
    const {pool,link,read} = await setup(t,false);
    const {pairs:[[white,black]]} = await seed(2,pool);
    const w=white.socket, b=black.socket;
    const board = new Chess(), times = [];
    const {roomId,round} = w.state;
    const observe = observer();
    function check(sample,condition,state) {
      const events = observe(sample);
      assert.deepEqual(events,condition ? [{condition,state}] : []);
      if (condition) t.diagnostic(JSON.stringify({condition,state}));
    }
    check(await read());
    await deliver([w,b],board.move('e4'),times);
    const down = performance.now();
    link.cut();
    await until(async()=>(await pool.api('ready')).status===503);
    await assert.rejects(read(),/ready failed with HTTP 503/);
    check(null,'probe','alert');
    assert.equal((await pool.api('health')).data.rated,false);
    assert.equal((await pool.api('training/example')).status,200);
    assert.equal((await pool.api('ai/move',{fen:board.fen(),level:1})).status,200);
    assert.equal((await pool.api('auth/me',null,white.cookie)).status,503);
    assert.equal((await b.sendAction('resign')).ok,false);
    assert.equal(w.state.fen,board.fen());
    await delay(Math.max(0,15000-(performance.now()-down)));
    assert.equal((await pool.api('ready')).status,503);
    link.restore();
    const restored = performance.now();
    await until(async()=>(await pool.api('ready')).status===200,30000);
    t.diagnostic(JSON.stringify({outageMs:Math.round(restored-down),readyAfterMs:Math.round(performance.now()-restored)}));
    check(await read(),'probe','clear');
    assert.equal((await Room.findById(roomId).lean()).state.fen,board.fen());
    assert.equal(await Game.countDocuments(),0);
    for (const san of ['e5','Nf3','Nc6']) await deliver([w,b],board.move(san),times);
    await act(w,'offerDraw');
    await waitForState(b,f=>f.draw==='w');
    // Fail after both player updates, before the game is written. Neither update may leak.
    const failure = t.mock.method(Game,'updateOne',async()=>{throw Error('Test settlement interruption');});
    assert.equal((await b.sendAction('acceptDraw')).ok,false);
    const pending = await read();
    assert.equal(pending.settling,1);
    check(pending,'settlement','alert');
    assert.equal(await Game.countDocuments(),0);
    assert.equal(await User.countDocuments({gamesPlayed:0}),2);
    failure.mock.restore();
    await Promise.all([w,b].map(s=>waitForState(s,f=>f.phase==='finished')));
    check(await read(),'settlement','clear');
    assert.equal(await User.countDocuments({gamesPlayed:1,draws:1}),2);
    await verifyHistory(new Map([[round,{white:white.id,black:black.id,fen:board.fen(),moves:board.history()}]]));

    // Keep a real job waiting for the full alert interval, then let Stockfish claim it.
    const hold = t.mock.method(scans,'claim',async()=>null);
    const job = await pool.api('training/scan',{},white.cookie);
    assert.equal(job.status,202);
    const queued = await read();
    assert.equal(queued.queued,1);
    check(queued);
    await delay(120100);
    const stalled = await read();
    assert.ok(stalled.oldestWaitMs>=120000);
    check(stalled,'training-wait','alert');
    hold.mock.restore();
    const status = await until(async()=>{
      const result=await pool.api('training/scans/'+job.data.scanId,null,white.cookie);
      assert.equal(result.status,200);
      if (result.data.status==='completed') return result.data;
      await delay(800);
    },35000);
    assert.equal(status.completed,1);
    assert.equal(await Study.countDocuments(),1);
    check(await read(),'training-wait','clear');
    t.diagnostic(JSON.stringify({delayedMs:stalled.oldestWaitMs,completed:status.completed}));
  });
