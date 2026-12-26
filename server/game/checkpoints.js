// The room queue prevents a newer state of the same room being submitted
// until this promise settles. A retry therefore replaces exactly the same
// snapshot, even if the first write reached MongoDB before a network error.
const durability = { w: 'majority', j: true };

function checkpoints(collection) {
  let pending = [];
  function single(doc, session) {
    return collection.replaceOne({ _id: doc._id }, doc, {
      upsert: true, ...(session ? { session } : { writeConcern: durability }),
    });
  }

  async function flush() {
    const batch = pending.splice(0, 64);
    if (pending.length) setImmediate(flush);
    if (batch.length > 1) {
      try {
        const operations = batch.map(({ doc }) => ({
          replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true },
        }));
        const result = await collection.bulkWrite(operations, { ordered: false, writeConcern: durability });
        if (result.matchedCount + result.upsertedCount === batch.length) {
          for (const item of batch) item.resolve();
          return;
        }
      } catch {
        // Partial or ambiguous batch result. Only acknowledge each room
        // after its own idempotent replacement succeeds.
      }
    }
    for (const item of batch) {
      Promise.resolve().then(() => single(item.doc)).then(item.resolve, item.reject);
    }
  }

  return function save(room, session) {
    const doc = { _id: room.id, state: room, expiresAt: room.expires ? new Date(room.expires) : null };
    if (session || room.phase !== 'active' || !room.ply) return single(doc, session);
    // Collect concurrent turns in one event-loop iteration, without a timed wait.
    return new Promise((resolve, reject) => {
      if (!pending.length) setImmediate(flush);
      pending.push({ doc, resolve, reject });
    });
  };
}

module.exports = checkpoints;
