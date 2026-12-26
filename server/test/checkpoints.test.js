const test = require('node:test');
const assert = require('node:assert/strict');
const checkpoints = require('../game/checkpoints');

const active = id => ({id, phase:'active', ply:3, revision:6});
test('concurrent rooms share a durable checkpoint but settlement stays in its own transaction', async () => {
  const batches = [], direct = [];
  const save = checkpoints({
    async bulkWrite(ops, options) {
      batches.push(ops.length);
      assert.deepEqual(options.writeConcern,{w:'majority',j:true});
      return {matchedCount: ops.length, upsertedCount:0};
    },
    async replaceOne(filter, doc, options) { direct.push({filter,doc,options}); },
  });
  const session = {};
  await Promise.all([...Array.from({length:70}, (_,i) => save(active(String(i)))), save(active('txn'), session)]);
  assert.deepEqual(batches,[64,6]);
  assert.equal(direct.length,1);
  assert.equal(direct[0].options.session, session);
  assert.equal(direct[0].options.writeConcern, undefined);
});

test('ambiguous or partial batch results retry the same snapshot and isolate failed rooms', async () => {
  for (const mode of ['ambiguous','partial']) {
    const writes = new Map();
    const save = checkpoints({
      async bulkWrite(ops) {
        writes.set('a',ops[0].replaceOne.replacement);
        if (mode === 'ambiguous') throw Error('Lost acknowledgement');
        return {matchedCount:1,upsertedCount:0};
      },
      async replaceOne({_id}, doc, options) {
        assert.deepEqual(options.writeConcern,{w:'majority',j:true});
        if (_id==='b') throw Error('Unavailable');
        if (_id==='a') assert.equal(doc,writes.get(_id));
        writes.set(_id,doc);
      },
    });
    const results = await Promise.allSettled(['a','b','c'].map(id=>save(active(id))));
    assert.deepEqual(results.map(x=>x.status),['fulfilled','rejected','fulfilled']);
    assert.equal(results[1].reason.message,'Unavailable');
    assert.deepEqual([...writes.keys()],['a','c']);
  }
});
