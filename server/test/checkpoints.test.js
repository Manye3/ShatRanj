const test = require('node:test');
const assert = require('node:assert/strict');
const {checkpoints} = require('../game/checkpoints');

const active = id => ({id, round:'round1', phase:'active', ply:3, revision:6});
const before = id => ({...active(id),revision:5,ply:2});
test('partial bulk acknowledgement retries the same guarded move delta with durable writes', async () => {
  const changes = [], players = {w:'white',b:'black'};
  const save = checkpoints({
    async bulkWrite(ops) {
      changes.push(...ops.map(op=>op.updateOne));
      return {matchedCount:1};
    },
    async updateOne(filter,update,options) {
      assert.deepEqual(options.writeConcern,{w:'majority',j:true});
      assert.deepEqual({filter,update},changes.find(c=>c.filter._id===filter._id));
      return {matchedCount:filter._id==='a' ? 0 : 1};
    },
  });
  const last = {from:'f1',to:'c4'};
  const changeset = await Promise.allSettled(['a','b'].map(id=>save(
    {...active(id),players,draw:null,last},{...before(id),players,draw:'b'},4)));
  assert.deepEqual(changes[0].filter,{_id:'a',generation:4,'state.round':'round1','state.revision':5,'state.phase':'active'});
  assert.deepEqual(changes[0].update.$set,{'state.draw':null,'state.last':last,'state.ply':3,'state.revision':6});
  assert.match(changeset[0].reason.message,/Checkpoint conflict/);
  assert.equal(changeset[1].status,'fulfilled');
});
test('concurrent rooms share a durable checkpoint but settlement stays in its own transaction', async () => {
  const batches = [], direct = [];
  const save = checkpoints({
    async bulkWrite(ops, options) {
      batches.push(ops.length);
      assert.deepEqual(options.writeConcern,{w:'majority',j:true});
      return {matchedCount: ops.length, upsertedCount:0};
    },
    async replaceOne(filter, doc, options) { direct.push({filter,doc,options}); return {matchedCount:1}; },
  });
  const session = {};
  await Promise.all([...Array.from({length:70}, (_,i) => save(active(String(i)),before(String(i)),4)),
    save(active('txn'),before('txn'),4,session)]);
  assert.deepEqual(batches,[16,16,16,16,6]);
  assert.equal(direct.length,1);
  assert.equal(direct[0].options.session, session);
  assert.equal(direct[0].options.writeConcern, undefined);
  assert.deepEqual(direct[0].filter,{_id:'txn',generation:4,'state.round':'round1','state.revision':5,'state.phase':'active'});
});

test('bounded batches start early, release independent rooms and never acknowledge an outstanding write', async ()=>{
  const batches = [], delivered = [];
  const save = checkpoints({
    bulkWrite(ops, options) {
      assert.deepEqual(options.writeConcern,{w:'majority',j:true});
      const {promise,resolve} = Promise.withResolvers();
      batches.push({ids:ops.map(op=>op.replaceOne.filter._id),finish:()=>resolve({matchedCount:ops.length})});
      return promise;
    },
  });
  const submit = id=>save(active(id),before(id),4).then(()=>delivered.push(id));
  const first = Array.from({length:16},(_,i)=>submit(i));
  assert.equal(batches.length,1);
  const rest = Array.from({length:64},(_,i)=>submit(i+16));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(batches.length,4);
  assert.deepEqual(delivered,[]);
  batches[1].finish();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(delivered,batches[1].ids);
  assert.equal(batches.length,5);
  assert.equal(batches[4].ids[0],64);
  for (const batch of batches.slice(2)) batch.finish();
  await Promise.all(rest);
  assert.equal(delivered.length,64);
  assert.ok(delivered.every(id=>id>=16));
  batches[0].finish();
  await Promise.all(first);
  assert.equal(new Set(delivered).size,80);
});

test('a retrying batch keeps its slot until its last guarded write settles', async () => {
  const held = Promise.withResolvers();
  const retry = Promise.withResolvers();
  const batches = [], retried = [];
  const save = checkpoints({
    async bulkWrite(ops) {
      const first = ops[0].replaceOne.filter._id;
      batches.push(first);
      if (first === 0) throw Error('Lost reply');
      if (first < 64) await held.promise;
      return {matchedCount:ops.length};
    },
    async replaceOne(filter, doc, options) {
      retried.push(filter._id);
      assert.deepEqual(options.writeConcern,{w:'majority',j:true});
      if (filter._id === 15) await retry.promise;
      return {matchedCount:1};
    },
  });
  const moves = Array.from({length:80},(_,i)=>save(active(i),before(i),9));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(retried.length,16);
  assert.deepEqual(batches,[0,16,32,48]);
  retry.resolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(batches,[0,16,32,48,64]);
  held.resolve();
  await Promise.all(moves);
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
        return {matchedCount:1};
      },
    });
    const results = await Promise.allSettled(['a','b','c'].map(id=>save(active(id),before(id),1)));
    assert.deepEqual(results.map(x=>x.status),['fulfilled','rejected','fulfilled']);
    assert.equal(results[1].reason.message,'Unavailable');
    assert.deepEqual([...writes.keys()],['a','c']);
  }
});
