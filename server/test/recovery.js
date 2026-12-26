// Uses only disposable data. No production URI or application secrets are read.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { execFileSync, fork } = require('node:child_process');
const { mkdtempSync, writeFileSync, rmSync, statSync } = require('node:fs');
const { request } = require('node:https');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { fingerprint } = require('../config/release');
const { setTimeout: delay } = require('node:timers/promises');
const { io } = require('../../client/node_modules/socket.io-client');
const site = require('../../tests/site.cjs');
const database = require('./mongo');

async function exercise() {
  for (const name of ['mongodump', 'mongorestore'])
    execFileSync(name, ['--version'], { windowsHide: true });
  const db = await database();
  const dir = mkdtempSync(join(tmpdir(),'shatranj-drill-'));
  let server;
  try {
    const listener = createServer().listen(0,'127.0.0.1');
    await once(listener,'listening');
    const port = listener.address().port;
    await new Promise(resolve=>listener.close(resolve));
    const config = site(db.uri,port);
    const cert = join(dir,'cert.pem'), key = join(dir,'key.pem');
    writeFileSync(cert,config.tls.cert);
    writeFileSync(key,config.tls.key,{mode:0o600});
    const url = 'https://127.0.0.1:' + port;
    const ca = config.tls.cert;
    const password = randomBytes(24).toString('hex');
    async function http(path, body, cookie, auth) {
      return new Promise((resolve,reject)=>{
        const req = request(url + path, { ca, agent:false, method:body ? 'POST':'GET', headers:{
          'Content-Type':'application/json', ...(cookie && {cookie}), ...(auth && {authorization:'Bearer '+auth}),
        }}, res=>{
          const chunks=[];
          res.on('data',chunk=>chunks.push(chunk));
          res.on('end',()=>{
            const text = Buffer.concat(chunks).toString();
            try {
              resolve({ code:res.statusCode, headers:res.headers, cookie:res.headers['set-cookie']?.[0].split(';')[0],
                data:res.headers['content-type']?.includes('json') ? JSON.parse(text) : text });
            } catch (error) { reject(error); }
          });
        });
        req.setTimeout(10000,()=>req.destroy(Error('Request timed out')));
        req.on('error',reject);
        req.end(body && JSON.stringify(body));
      });
    }
    const expected=fingerprint(true);
    const root=resolve(__dirname,'../..');
    const candidate=process.argv.includes('--packaged') ? join(root,'dist/releases',expected) : root;
    const env = {
      NODE_ENV:'production', HOST:'127.0.0.1', PORT:String(port), CLIENT_URL:url, MONGO_URI:db.uri,
      SERVE_CLIENT:'true', TLS_KEY_FILE:key, TLS_CERT_FILE:cert, EXPECTED_REVISION:expected,
      JWT_SECRET:config.secret, METRICS_TOKEN:config.metricsToken,
    };
    const runCheck = script => execFileSync(process.execPath,[join(candidate,'server/ops',script)], {
      cwd:dir, windowsHide:true, env:{ ...env, NODE_EXTRA_CA_CERTS:cert }, timeout:90000, encoding:'utf8',
    }).trim();
    console.log('Production checks',runCheck('preflight.js'));
    async function boot(uri, release=candidate) {
      const begin=performance.now();
      server = fork(join(release,'server/server.js'),[],{
        cwd:dir, windowsHide:true, silent:true, env:{...env, MONGO_URI:uri, EXPECTED_REVISION:fingerprint(true,release)},
      });
      server.stdout.resume();
      server.stderr.pipe(process.stderr);
      for (let i=0;i<150;i++) {
        if (server.exitCode !== null) throw Error('Server stopped during startup');
        const ready = await http('/api/ready').catch(()=>null);
        if (ready?.code===200) {
          const { data:{revision} }=await http('/api/health');
          assert.match(revision,/^[a-f0-9]{16}$/);
          console.log('Ready',revision,Math.round(performance.now()-begin),'ms');
          return revision;
        }
        await delay(200);
      }
      throw Error('Readiness deadline exceeded');
    }
    async function shutdown() {
      const exit=once(server,'exit',{signal:AbortSignal.timeout(20000)});
      server.send('shutdown');
      const [code] = await exit;
      assert.equal(code,0);
      server=null;
    }
    async function connect(cookie) {
      const s=io(url,{ca,extraHeaders:{cookie,Origin:url},transports:['websocket'],reconnection:false});
      s.on('roomState',state=>{s.frame=state;});
      await new Promise((resolve,reject)=>s.once('connect',resolve).once('connect_error',reject));
      s.act=async (event,payload={})=>{
        const reply=await s.timeout(8000).emitWithAck(event,{
          roomId:s.frame?.roomId, round:s.frame?.round, revision:s.frame?.revision, ...payload,
        });
        assert.ok(reply.ok,reply.message);
        return reply;
      };
      return s;
    }
    const revision=await boot(db.uri);
    assert.equal(revision,expected);
    console.log('HTTPS monitor',runCheck('probe.js'));
    const page=await http('/training');
    assert.match(page.data,/id="root"/);
    assert.ok(page.headers['strict-transport-security']);
    const asset=page.data.match(/src="(\/assets\/[^"]+\.js)"/)[1];
    assert.match((await http(asset)).headers['cache-control'],/immutable/);
    assert.equal((await http('/assets/missing.js')).code,404);
    assert.equal((await http('/api/missing')).code,404);
    assert.equal((await http('/api/metrics')).code,401);
    const alice={username:'VisitorOne',password}, bob={username:'VisitorTwo',password};
    const a=await http('/api/auth/register',alice), b=await http('/api/auth/register',bob);
    assert.equal(a.code,201);
    assert.equal(b.code,201);
    const white=await connect(a.cookie),black=await connect(b.cookie);
    const {roomId}=await white.act('createRoom',{timeControl:'3+2'});
    await white.act('joinRoom',{roomId});
    const start=once(white,'roomState');
    await black.act('joinRoom',{roomId});
    await start;
    for (const [player,opponent,from,to] of [[white,black,'f2','f3'],[black,white,'e7','e5'],
      [white,black,'g2','g4'],[black,white,'a7','a6']]) {
      const frame=once(opponent,'roomState',{signal:AbortSignal.timeout(5000)});
      await player.act('makeMove',{move:{from,to}});
      await frame;
    }
    const done=once(black,'gameOver',{signal:AbortSignal.timeout(5000)});
    await white.act('resign');
    await done;
    white.close(); black.close();
    assert.equal((await http('/api/training/scan',{},b.cookie)).code,202);
    let card;
    for (let i=0; i<160 && !card; i++) {
      await delay(250);
      card=(await http('/api/training',null,b.cookie)).data.card;
    }
    assert.ok(card);
    const solve=await http('/api/training/'+card.id+'/attempt',{version:0,action:'move',move:'d8h4'},b.cookie);
    assert.equal(solve.data.lesson.outcome,'clean');
    const {data:metrics}=await http('/api/metrics',null,null,config.metricsToken);
    assert.equal(metrics.revision,revision);
    assert.equal(metrics.training.analyzed,1);
    assert.equal(metrics.rooms.phases.finished,1);
    assert.ok(!JSON.stringify(metrics).includes('Visitor'));
    console.log('TLS, WSS, secure sign-in, rated settlement, training and metrics checked',JSON.stringify(metrics));
    async function verify(cookie, legacy=false) {
      const profile=await http('/api/auth/me',null,cookie);
      assert.equal(profile.data.gamesPlayed,1);
      assert.equal(profile.data.rating,1216);
      const history=await http('/api/users/VisitorTwo/games',null,cookie);
      assert.equal(history.data.games.length,1);
      assert.match(history.data.games[0].pgn,/a6/);
      const plan=await http('/api/training',null,cookie);
      assert.equal(plan.data.progress.recent.clean,1);
      assert.equal(plan.data.upcoming,solve.data.lesson.due);
      if (!legacy) {
        const report=await http('/api/training/insights',null,cookie);
        assert.equal(report.data.games,1);
        assert.equal(report.data.groups[1].chances,1);
        assert.equal(report.data.groups[1].found,0);
      }
    }
    await shutdown();
    assert.equal(await boot(db.uri),revision);
    await verify(b.cookie);
    await shutdown();
    console.log('Restart preserved the session, game, rating and training schedule');
    const archive=join(dir,'test.archive');
    const tools={windowsHide:true,timeout:60000,stdio:'pipe'};
    const begin=performance.now();
    execFileSync('mongodump',['--uri='+db.uri,'--gzip','--archive='+archive,'--excludeCollection=sessions'],tools);
    execFileSync('mongorestore',['--uri='+db.uri.replace('/test?','/?'),'--gzip','--archive='+archive,
      '--nsInclude=test.*','--nsFrom=test.*','--nsTo=drill.*','--stopOnError'],tools);
    console.log('Dump and restore to fresh namespace',statSync(archive).size,'bytes',Math.round(performance.now()-begin),'ms');
    assert.equal(await boot(db.uri.replace('/test?','/drill?')),revision);
    assert.equal((await http('/api/auth/me',null,b.cookie)).code,401);
    const login=await http('/api/auth/login',bob);
    assert.equal(login.code,200);
    await verify(login.cookie);
    await shutdown();
    console.log('Restored login and data checked, original sessions excluded');
    assert.equal(await boot(db.uri),revision);
    await verify(b.cookie);
    assert.equal((await http('/api/auth/me',null,login.cookie)).code,401);
    await shutdown();
    console.log('Cut back to the original database with one owner, data verified');
    if (process.env.PREVIOUS_RELEASE) {
      const previous=resolve(process.env.PREVIOUS_RELEASE);
      const previousId=fingerprint(true,previous);
      assert.notEqual(previousId,expected);
      assert.equal(await boot(db.uri,previous),previousId);
      await verify(b.cookie,true);
      await shutdown();
      assert.equal(await boot(db.uri),expected);
      await verify(b.cookie);
      await shutdown();
      console.log('Application rollback and re-upgrade verified',previousId,expected);
    }
  } finally {
    if (server?.exitCode===null) {
      const stopped=once(server,'exit');
      server.kill();
      await stopped;
    }
    await db.close();
    rmSync(dir,{recursive:true,force:true});
  }
}
exercise().catch(error=>{console.error(error);process.exitCode=1;});
