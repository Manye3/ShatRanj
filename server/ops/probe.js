// For an authenticated monitor on a trusted host. Never follow redirects with credentials.
const assert = require('node:assert/strict');
async function probe(origin, expected, token, request = fetch) {
  const target = new URL(origin);
  if (target.origin !== origin || target.protocol !== 'https:' || !/^[a-f0-9]{16}$/.test(expected || '') || !token)
    throw Error('Set CLIENT_URL, EXPECTED_REVISION and METRICS_TOKEN');
  async function get(path, auth=false) {
    const result = await request(origin + path, {
      signal:AbortSignal.timeout(6000), redirect:'error',
      headers:auth ? {Authorization:'Bearer '+token} : {},
    });
    if (!result.ok) throw Error(path+' failed with HTTP '+result.status);
    return result;
  }
  const page = await (await get('/training')).text();
  const asset = /src="(\/assets\/[\w.-]+\.js)"/.exec(page)?.[1];
  assert.ok(asset, 'Missing entry script');
  const bundle = await get(asset);
  assert.ok(bundle.headers.get('content-type')?.includes('javascript'), 'Wrong entry script content type');
  await bundle.arrayBuffer();
  const health = await (await get('/api/health')).json();
  const ready = await (await get('/api/ready')).json();
  assert.ok(health.status === 'ok' && health.revision === expected && ready.rated, 'Revision or readiness mismatch');
  const metrics = await (await get('/api/metrics',true)).json();
  assert.ok(metrics.ready && metrics.revision === expected, 'Metrics mismatch');
  return { revision:expected, ready:true, active:metrics.rooms.phases.active, settling:metrics.rooms.phases.settling,
    checkpointFailures:metrics.rooms.checkpointFailures, settlementFailures:metrics.rooms.settlementFailures,
    analysisFailures:metrics.training.failures, queued:metrics.training.queued, running:metrics.training.running,
    retrying:metrics.training.retrying, oldestWaitMs:metrics.training.oldestWaitMs, errors:metrics.errors };
}
if (require.main === module) {
  const { CLIENT_URL, EXPECTED_REVISION, METRICS_TOKEN } = process.env;
  probe(CLIENT_URL, EXPECTED_REVISION, METRICS_TOKEN).then(result=>console.log(JSON.stringify(result)))
    .catch(err=>{ console.error('Probe failed',err.name==='Error' || err.name==='AssertionError' ? err.message : err.name); process.exitCode=1; });
}
module.exports = probe;
