const test = require('node:test');
const assert = require('node:assert/strict');
const settings = require('../config/settings');
const { preflight, checkCertificate } = require('../config/preflight');
const probe = require('../ops/probe');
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
