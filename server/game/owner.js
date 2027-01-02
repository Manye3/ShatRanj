const mongoose = require('mongoose');
const { setTimeout: delay } = require('node:timers/promises');
const Room = require('../models/Room');
const { durability } = require('./checkpoints');

const duration = 12000;
const update = { until: { $add:['$$NOW',duration] } };

// MongoDB time decides takeover. The local monotonic deadline only stops admission
// early. Every adopted room also fences delayed writes using its own generation.
async function acquire(waitForExpiry = false) {
  const collection = () => mongoose.connection.db.collection('room_owners');
  const key = { _id:'rated' };
  await collection().updateOne(key, { $setOnInsert:{ generation:0, until:new Date(0) } },
    { upsert:true, writeConcern:durability });
  // A process killed without cleanup leaves at most one lease interval.
  // A healthy incumbent keeps renewing and must never be displaced.
  const limit = performance.now() + duration;
  let start, lease;
  for (;;) {
    start = performance.now();
    lease = await collection().findOneAndUpdate(
      { ...key, $expr:{ $lte:['$until','$$NOW'] } },
      [{ $set:{ ...update, generation:{ $add:['$generation',1] } } }],
      { returnDocument:'after', includeResultMetadata:false, writeConcern:durability });
    if (lease) break;
    if (!waitForExpiry || start >= limit) throw Error('Another room owner is active');
    await delay(500);
  }
  const { generation } = lease;
  const identity = { ...key, generation };
  let deadline = start + duration;
  let pending, stopped = false;
  const current = () => !stopped && performance.now() < deadline;

  async function renew() {
    const begin = performance.now();
    const result = await collection().updateOne(identity,[{ $set:update }],{ writeConcern:durability });
    if (!result.matchedCount) {
      stopped = true;
      clearInterval(timer);
    } else deadline = begin + duration;
  }
  const timer = setInterval(()=>{
    if (pending || stopped || mongoose.connection.readyState !== 1) return;
    pending = renew().catch(()=>{ deadline = 0; }).finally(()=>{ pending = null; });
  },duration/4);
  timer.unref();

  async function close() {
    if (stopped) return;
    clearInterval(timer);
    stopped = true;
    await pending;
    if (mongoose.connection.readyState === 1) {
      await collection().updateOne(identity,{ $set:{until:new Date(0)} },{ writeConcern:durability });
    }
  }

  // New rooms have no previous revision to guard. Serialize insertion with
  // takeover by writing the lease inside the same replica-set transaction.
  async function insert(doc, transactions) {
    async function write(session) {
      if (!current()) throw Error('Room owner unavailable');
      const options = session ? {session} : {writeConcern:durability};
      const guard = await collection().updateOne({ ...identity, $expr:{ $gt:['$until','$$NOW'] } },
        { $inc:{ created:1 } }, options);
      if (!guard.matchedCount) throw Error('Room owner changed');
      await Room.collection.insertOne(doc,options);
    }
    if (transactions) await mongoose.connection.transaction(write,{writeConcern:durability});
    else await write(null);
  }

  try {
    // A paused process must never demote a room claimed by a newer owner.
    await Room.collection.updateMany({ $or:[{generation:{$exists:false}},{generation:{$lt:generation}}] },
      { $set:{generation} }, { writeConcern:durability });
    if (!current()) throw Error('Room owner expired during startup');
    return { generation, current, close, insert };
  } catch (error) {
    await close();
    throw error;
  }
}
module.exports = acquire;
