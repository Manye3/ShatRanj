const test = require('node:test');
const assert = require('node:assert/strict');
const settings = require('../config/settings');
const { preflight, checkCertificate } = require('../config/preflight');
const probe = require('../ops/probe');
const observer = require('../../ops/watch.cjs');
const site = require('../../tests/site.cjs');
const { randomBytes } = require('node:crypto');

test('production refuses ambiguous TLS, invalid proxy values and wrong revisions', ()=>{
  const env={NODE_ENV:'production',CLIENT_URL:'https://localhost',MONGO_URI:'mongodb://localhost/test',
    JWT_SECRET:randomBytes(32).toString('hex')};
  assert.throws(()=>settings(env),/TLS/);
  assert.throws(()=>settings({...env,TRUSTED_PROXY_IP:'true'}),/proxy IP/);
  assert.throws(()=>settings({...env,TRUSTED_PROXY_IP:'127.0.0.1',SERVE_CLIENT:'yes'}),/SERVE_CLIENT/);
  assert.throws(()=>settings({...env,TRUSTED_PROXY_IP:'127.0.0.1',METRICS_TOKEN:env.JWT_SECRET}),/separate/);
  const proxy=settings({...env,TRUSTED_PROXY_IP:'127.0.0.1'});
  assert.equal(proxy.host,'127.0.0.1');
  assert.throws(()=>preflight(proxy,'wrong-build'),/revision/);
  const {tls}=site(null);
  assert.doesNotThrow(()=>checkCertificate(tls,env.CLIENT_URL));
  assert.throws(()=>checkCertificate(tls,'https://wrong.invalid'),/certificate/);
});

test('monitor stops on wrong revision before sending the private monitoring header',async()=>{
  const calls=[];
  const request=async (url,opts)=>{
    assert.equal(opts.redirect,'error');
    calls.push(opts.headers);
    if(url.endsWith('/training')) return new Response('<script src="/assets/app.js"></script>');
    if(url.endsWith('.js')) return new Response('ok',{headers:{'content-type':'text/javascript'}});
    return Response.json({status:'ok',rated:true,revision:'wrong'});
  };
  await assert.rejects(probe('https://site.invalid','abcdabcdabcdabcd','private',request),/mismatch/);
  assert.ok(calls.every(c=>!c.Authorization));
  await assert.rejects(probe('http://site.invalid','abcdabcdabcdabcd','private',request),/CLIENT_URL/);
});

test('monitor reports changes once and cannot clear an incident on a missing sample',()=>{
  const update = observer();
  const base = {ready:true, settling:0, checkpointFailures:2, settlementFailures:0,
    analysisFailures:1, oldestWaitMs:0};
  assert.deepEqual(update(base),[]);
  const rising = {...base,checkpointFailures:3,analysisFailures:2,oldestWaitMs:120000};
  const conditions = ['checkpoint','analysis','training-wait'];
  assert.deepEqual(update(rising),conditions.map(condition=>({condition,state:'alert'})));
  assert.deepEqual(update(null),[{condition:'probe',state:'alert'}]);
  assert.deepEqual(update({ready:true}),[]);
  assert.deepEqual(update({...rising,oldestWaitMs:0}),['probe',...conditions].map(condition=>({condition,state:'clear'})));
  assert.deepEqual(update({...base,checkpointFailures:0,analysisFailures:0}),[]);
});

test('monitor tolerates a transient settlement and reports consecutive pending samples once',()=>{
  const update = observer();
  const pending = {ready:true, settling:1, checkpointFailures:0, settlementFailures:0,
    analysisFailures:0, oldestWaitMs:0};
  assert.deepEqual(update(pending),[]);
  assert.deepEqual(update({...pending,settling:0}),[]);
  assert.deepEqual(update(pending),[]);
  assert.deepEqual(update(pending),[{condition:'settlement',state:'alert'}]);
  assert.deepEqual(update(pending),[]);
  assert.deepEqual(update({...pending,settling:0}),[{condition:'settlement',state:'clear'}]);
});

test('proxy mode accepts HTTPS forwarding from the configured hop only',async()=>{
  const { start }=require('../server');
  const {config}=require('./harness');
  const app=await start({...config,production:true,proxy:'127.0.0.1',client:'https://localhost'},null);
  try {
    const base='http://127.0.0.1:'+app.server.address().port+'/api/';
    assert.equal((await fetch(base+'health')).status,200);
    assert.equal((await fetch(base+'training/example')).status,403);
    assert.equal((await fetch(base+'training/example',{headers:{'x-forwarded-proto':'https'}})).status,200);
  } finally { await app.close(); }
  const blocked=await start({...config,production:true,proxy:'192.0.2.1',client:'https://localhost'},null);
  try {
    const url='http://127.0.0.1:'+blocked.server.address().port+'/api/training/example';
    assert.equal((await fetch(url,{headers:{'x-forwarded-proto':'https'}})).status,403);
  } finally { await blocked.close(); }
});

test('optional relay accepts only complete configuration and issues short-lived coturn credentials', () => {
  const relay = require('../config/relay');
  const secret = randomBytes(32).toString('hex');
  const env = { TURN_SECRET:secret, TURN_URLS:'turn:relay.test:3478?transport=udp, turns:[::1]:5349?transport=tcp' };
  assert.equal(relay({}),null);
  for (const bad of ['', 'https://host', 'turn:user@host', 'turn:bad..test', 'turn:host:0', 'turns:test?transport=udp', 'turn:host:65536'])
    assert.throws(()=>relay({...env,TURN_URLS:bad}),/TURN_URLS/);
  for (const bad of [{TURN_SECRET:''},{JWT_SECRET:secret},{METRICS_TOKEN:secret},{TURN_SECRET:'short'}])
    assert.throws(()=>relay({...env,...bad}),/TURN_SECRET/);
  const issue = settings(env).relay;
  const first = issue();
  const lifetime = Number(first.username.split(':')[0]) - Math.floor(Date.now()/1000);
  assert.ok(lifetime >= 1799 && lifetime <= 1800);
  assert.equal(first.urls.length,2);
  assert.notEqual(issue().username,first.username);
  assert.equal(first.credential,require('node:crypto').createHmac('sha1',secret).update(first.username).digest('base64'));
  assert.ok(!JSON.stringify(first).includes(secret));
});

test('Render uses the assigned origin, one proxy hop and the platform port only in production', async () => {
  const env = {
    NODE_ENV:'production', RENDER:'true', RENDER_SERVICE_TYPE:'web', PORT:'10000',
    RENDER_EXTERNAL_URL:'https://shatranj-test.onrender.com', MONGO_URI:'mongodb://localhost/test',
    JWT_SECRET:randomBytes(32).toString('hex'),
  };
  const config = settings(env);
  assert.equal(config.client,env.RENDER_EXTERNAL_URL);
  assert.equal(config.port,10000);
  assert.equal(config.proxy,1);
  assert.equal(config.host,'0.0.0.0');
  assert.throws(()=>settings({...env,RENDER_EXTERNAL_URL:'https://bad.onrender.com.invalid'}),/RENDER_EXTERNAL_URL/);
  assert.throws(()=>settings({...env,RENDER_SERVICE_TYPE:'worker'}),/HTTPS/);
  assert.throws(()=>settings({...env,TRUSTED_PROXY_IP:'127.0.0.1'}),/Render ingress/);
  const { start } = require('../server');
  const app = await start({...config, host:'127.0.0.1', port:0, mongo:undefined},null);
  try {
    const url = 'http://127.0.0.1:'+app.server.address().port+'/api/training/example';
    const forwarded = { 'x-forwarded-proto':'https' };
    assert.equal((await fetch(url,{headers:forwarded})).status,403);
    const http = require('node:http');
    const check = proto => new Promise((resolve,reject) => {
      http.get(url,{headers:{Host:config.renderHost,'x-forwarded-proto':proto}},res=>{
        res.resume();
        resolve(res.statusCode);
      }).on('error',reject);
    });
    assert.equal(await check('http'),403);
    assert.equal(await check('https'),200);
  } finally { await app.close(); }
});
