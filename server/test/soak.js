// An isolated app process keeps the simulated players and their history out of server RSS.
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
const { parseArgs } = require('node:util');
const mongoose = require('mongoose');
const { Chess } = require('chess.js');
const { start } = require('../server');
const { config, password, clientPool } = require('./harness');
const database = require('./mongo');
const makeSessions = require('../middleware/auth');
const { act, deliver, openings, percentile, verifyHistory, waitForState } = require('./benchmark');
const User = require('../models/User');
const Study = require('../models/Study');
const Scan = require('../models/Scan');

const log = data => console.log(JSON.stringify(data));
const mib = bytes => +(bytes / 1048576).toFixed(2);
const now = () => performance.now();

async function serve(settings) {
  const app = await start(settings, null);
  const loop = monitorEventLoopDelay({resolution:10});
  loop.enable();
  let initial = process.cpuUsage();
  process.on('message', async message => {
    if (message === 'stop') {
      loop.disable();
      await app.close();
      process.disconnect();
      return;
    }
    const {rss, heapUsed, external} = process.memoryUsage();
    const usage = process.cpuUsage(initial);
    initial = process.cpuUsage();
    process.send({ rssMiB:mib(rss), heapMiB:mib(heapUsed), externalMiB:mib(external),
      loopP99Ms:+(loop.percentile(99)/1e6).toFixed(2), cpuMs:Math.round((usage.user+usage.system)/1000) });
    loop.reset();
  });
  process.send({port:app.server.address().port, revision:app.revision});
}

async function seed(count, pool) {
  const users = [], sessions = makeSessions(config);
  for (let i=0;i<count;i++) {
    const username = 'Player'+i;
    const player = await User.create({username, passwordHash:password});
    let cookie;
    await sessions.create({cookies:{}}, {cookie(name,value) {cookie=name+'='+value;}}, player);
    users.push({id:player.id, cookie, username, games:0, socket:await pool.connect(cookie)});
  }
  const pairs = [];
  for (let i=0;i<count;i+=2) {
    const pair = users.slice(i,i+2);
    const {roomId} = await act(pair[0].socket,'createRoom',{timeControl:['3+2','1+0','10+0'][i%3]});
    for (const p of pair) await act(p.socket,'joinRoom',{roomId});
    await Promise.all(pair.map(p=>waitForState(p.socket,f=>f?.phase==='active')));
    pairs.push(pair);
  }
  return {users,pairs};
}

async function reconnect(pool,pair,side,ms) {
  const player = pair[side], peer = pair[1-side].socket;
  const {round, roomId, fen, color} = player.socket.state;
  const begin = now();
  player.socket.disconnect();
  await waitForState(peer,f=>f.offline[color] > 0);
  await delay(ms);
  player.socket = await pool.connect(player.cookie);
  await act(player.socket,'joinRoom',{roomId});
  await Promise.all(pair.map(p=>waitForState(p.socket,f=>f?.round===round && f.offline[color]===null)));
  for (const p of pair) assert.equal(p.socket.state.fen,fen);
  assert.equal(player.socket.state.color,color);
  return now()-begin;
}

async function chat(sender,peer) {
  const message = once(peer,'chatMessage',{signal:AbortSignal.timeout(6000)});
  const text = 'Good game';
  const [, [reply]] = await Promise.all([act(sender,'sendMessage',{text}), message]);
  assert.equal(reply.round,sender.state.round);
  assert.equal(reply.roomId,peer.state.roomId);
  assert.equal(reply.text,text);
}

async function play(pair, index, env) {
  await delay((index*727)%env.spread);
  for (let game=0; !env.stop; game++) {
    const board = new Chess();
    const round = pair[0].socket.state.round;
    const moves = openings[(index+game)%openings.length];
    for (const [ply,san] of moves.entries()) {
      if (env.stop) return;
      const wait = env.moveMs * (.6 + ((index*43 + ply*17 + game*23)%81)/100);
      await delay(wait);
      if (ply===4 && (game+index)%10===0) {
        env.rejoins.push(await reconnect(env.pool,pair,game%2,100+index%5*60));
      }
      if (ply===7) {
        await chat(pair[0].socket,pair[1].socket);
        env.chats++;
      }
      await deliver(pair.map(p=>p.socket),board.move(san),env.times);
    }
    const [w,b] = pair.map(p=>p.socket);
    await act(w,'offerDraw');
    await waitForState(b,f=>f.round===round && f.draw==='w');
    await act(b,'acceptDraw');
    await Promise.all([w,b].map(s=>waitForState(s,f=>f.round===round && f.phase==='finished')));
    assert.ok(!env.expected.has(round));
    env.expected.set(round,{moves,fen:board.fen(),white:pair[0].id,black:pair[1].id});
    for (const p of pair) p.games++;
    if (now()>=env.end) return;
    await act(w,'requestRematch');
    await waitForState(b,f=>f.round===round && f.rematch.includes('w'));
    await act(b,'requestRematch');
    await Promise.all([w,b].map(s=>waitForState(s,f=>f.round!==round && f.phase==='active')));
    pair.reverse();
  }
}

async function background(env, users) {
  const {api} = env.pool;
  for (let n=0; !env.stop && now()<env.end; n++) {
    const player = users[n%users.length];
    const login = await api('auth/login',{username:player.username,password});
    assert.equal(login.status,200);
    assert.equal((await api('auth/me',null,login.cookie)).status,200);
    assert.equal((await api('auth/logout',{},login.cookie)).status,200);
    env.logins++;
    if (player.games) {
      const job = await api('training/scan',{},player.cookie);
      assert.equal(job.status,202);
      assert.ok(job.data.scanId && !env.jobs.has(job.data.scanId));
      env.jobs.add(job.data.scanId);
    }
    const bot = await api('ai/move',{fen:new Chess().fen(),level:4});
    assert.equal(bot.status,200);
    env.searches++;
    await delay(Math.max(0,Math.min(30000,env.end-now())));
  }
}

function stats(values) {
  if (!values.length) return [];
  const sorted = [...values].sort((a,b)=>a-b);
  return [.5,.95,.99,1].map(p=>percentile(sorted,p));
}

async function sample(child, env) {
  const begin = now();
  const health = await env.pool.api('ready');
  const readyMs = now()-begin;
  assert.equal(health.status,200);
  const metrics = await env.pool.api('metrics',null,null,{Authorization:'Bearer '+env.token});
  assert.equal(metrics.status,200);
  const {rooms,training,sockets,errors,ready} = metrics.data;
  assert.ok(ready);
  const response = once(child,'message',{signal:AbortSignal.timeout(6000)});
  child.send('sample');
  const [usage] = await response;
  env.probes.push(readyMs);
  log({event:'sample',at:new Date(),seconds:+((now()-env.begin)/1000).toFixed(2),...usage,
    readyMs:+readyMs.toFixed(2),sockets,errors,rooms,training,moves:env.times.length,
    recentMs:stats(env.times.slice(env.offset)),chats:env.chats,games:env.expected.size,
    rejoins:env.rejoins.length,logins:env.logins,searches:env.searches,scans:env.jobs.size});
  env.offset=env.times.length;
  assert.equal(rooms.settlementFailures+rooms.checkpointFailures+training.failures+errors,0);
  return metrics.data;
}

async function monitor(child,env) {
  while (!env.stop && now()<env.end) {
    await sample(child,env);
    await delay(Math.max(0,Math.min(10000,env.end-now())));
  }
}

async function verify(env,users,child) {
  for (let i=0;i<120 && await Scan.exists({active:true});i++) await delay(500);
  const jobs = await Scan.find().lean();
  assert.deepEqual(new Set(jobs.map(job=>String(job._id))),env.jobs);
  for (const job of jobs) {
    assert.equal(job.status,'completed');
    assert.ok(job.items.every(item=>item.status==='completed'));
  }
  const studies = await Study.countDocuments();
  assert.equal(studies,jobs.reduce((n,j)=>n+j.items.length,0));
  const final = await sample(child,env);
  assert.equal(final.sockets,users.length);
  assert.equal(final.rooms.rejoined,env.rejoins.length);
  const counts = new Map(users.map(user=>[user.id,user.games]));
  const actual = await User.find().lean();
  assert.equal(actual.length,users.length);
  for (const user of actual) {
    assert.equal(counts.get(String(user._id)),user.gamesPlayed);
    assert.equal(user.gamesPlayed,user.draws);
    assert.equal(user.rating,1200);
  }
  const games = env.expected.size;
  assert.equal(games*openings[0].length,env.times.length);
  assert.equal(games,env.chats);
  assert.ok(games>=users.length/2);
  await verifyHistory(env.expected);
  log({event:'verified',at:new Date(),games,results:games*2,studies,scans:jobs.length,moves:env.times.length,
    moveMs:stats(env.times),readyMs:stats(env.probes),rejoinMs:stats(env.rejoins),samples:env.probes.length});
}

async function run() {
  const {values} = parseArgs({options:{clients:{type:'string',default:'100'},
    seconds:{type:'string',default:'3600'},'move-ms':{type:'string',default:'3000'}}});
  const [clients,seconds,moveMs] = [values.clients,values.seconds,values['move-ms']].map(Number);
  assert.ok([clients,seconds,moveMs].every(Number.isSafeInteger));
  assert.ok(clients>=2 && clients%2===0 && moveMs>=100 && moveMs<=5000 && seconds>0);
  const db = await database();
  const child = fork(__filename,['--serve'],{windowsHide:true});
  const exit = once(child,'exit');
  const token = randomBytes(32).toString('hex');
  const env = {moveMs,spread:moveMs*3,token,times:[],rejoins:[],probes:[],offset:0,
    expected:new Map(),jobs:new Set(),chats:0,logins:0,searches:0};
  try {
    const startup = once(child,'message',{signal:AbortSignal.timeout(30000)});
    child.send({...config,mongo:db.uri,metricsToken:token,serveClient:true});
    const [{port,revision}] = await startup;
    env.pool=clientPool('http://127.0.0.1:'+port);
    await mongoose.connect(db.uri,{serverSelectionTimeoutMS:5000});
    const {users,pairs} = await seed(clients,env.pool);
    env.begin=now();
    env.end=env.begin+seconds*1000;
    log({event:'start',at:new Date(),revision,clients,seconds,moveMs,node:process.version});
    await Promise.all([...pairs.map((pair,i)=>play(pair,i,env)),background(env,users),monitor(child,env)]);
    assert.ok(now()>=env.end);
    log({event:'drained',at:new Date(),seconds:+((now()-env.begin)/1000).toFixed(2)});
    await verify(env,users,child);
  } finally {
    env.stop=true;
    if (child.connected) child.send('stop');
    const kill = setTimeout(()=>child.kill(),15000);
    const [code] = await exit;
    clearTimeout(kill);
    env.pool?.close();
    await mongoose.disconnect();
    await db.close();
    assert.equal(code,0);
  }
}

if (require.main===module) {
  if (process.argv[2]==='--serve' && process.send) process.once('message',serve);
  else run().catch(error=>{ console.error(error); process.exitCode=1; });
}
module.exports = { seed, reconnect, stats };
