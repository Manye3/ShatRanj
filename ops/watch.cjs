// Run separately on the monitor host. Never emit the token or an untrusted HTTP response.
const { setTimeout: delay } = require('node:timers/promises');
const probe = require('../server/ops/probe');

function observer() {
  const active = new Set();
  let previous;
  return function update(sample) {
    const events = [];
    function check(condition, raised) {
      if (active.has(condition) === raised) return;
      if (raised) active.add(condition);
      else active.delete(condition);
      events.push({condition, state:raised ? 'alert' : 'clear'});
    }
    const valid = sample?.ready === true &&
      ['settling','checkpointFailures','settlementFailures','analysisFailures','oldestWaitMs']
        .every(key => Number.isFinite(sample[key]) && sample[key]>=0);
    check('probe', !valid);
    // A failed poll has no information about outstanding incidents.
    if (!valid) return events;
    const grew = key => Boolean(previous && sample[key]>previous[key]);
    check('checkpoint', grew('checkpointFailures'));
    check('settlement', grew('settlementFailures') ||
      (sample.settling>0 && (active.has('settlement') || previous?.settling>0)));
    check('analysis', grew('analysisFailures'));
    check('training-wait', sample.oldestWaitMs>=120000);
    previous = sample;
    return events;
  };
}

async function watch() {
  const { CLIENT_URL, EXPECTED_REVISION, METRICS_TOKEN } = process.env;
  if (!CLIENT_URL || !EXPECTED_REVISION || !METRICS_TOKEN) {
    throw Error('Set CLIENT_URL, EXPECTED_REVISION and METRICS_TOKEN');
  }
  const update = observer();
  for (;;) {
    const sample = await probe(CLIENT_URL,EXPECTED_REVISION,METRICS_TOKEN).catch(()=>null);
    const at = new Date();
    for (const event of update(sample)) console.log(JSON.stringify({at,...event}));
    console.log(JSON.stringify({at,state:'poll',ok:Boolean(sample)}));
    await delay(30000);
  }
}

if (require.main === module) watch().catch(error=>{
  console.error(error.message);
  process.exitCode=1;
});
module.exports = observer;
