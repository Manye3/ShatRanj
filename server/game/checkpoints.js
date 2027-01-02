const durability = { w:'majority', j:true };

function selector(state, generation) {
  return {
    _id:state.id, generation,
    'state.round':state.round, 'state.revision':state.revision, 'state.phase':state.phase,
  };
}

function document(state, generation) {
  return { _id:state.id, generation, state, expiresAt:state.expires ? new Date(state.expires) : null };
}

// Updates can never insert. A missing match can also mean a previous attempt
// committed without its reply. The room manager must read back before continuing.
function checkpoints(collection) {
  const pending = [];
  async function single({filter,replacement,update}, session) {
    const options = session ? {session} : {writeConcern:durability};
    const result = update ? await collection.updateOne(filter,update,options)
      : await collection.replaceOne(filter,replacement,options);
    if (result.matchedCount !== 1) throw Error('Checkpoint conflict');
  }

  async function flush() {
    const batch = pending.splice(0,64);
    if (pending.length) setImmediate(flush);
    if (batch.length > 1) {
      try {
        const operations = batch.map(({change})=>change.update ? {updateOne:change} : {replaceOne:change});
        const result = await collection.bulkWrite(operations,{ordered:false,writeConcern:durability});
        if (result.matchedCount === batch.length) {
          for (const item of batch) item.resolve();
          return;
        }
      } catch {
        // Unknown batch outcome. Repeating a guarded change is safe.
      }
    }
    for (const item of batch) single(item.change).then(item.resolve,item.reject);
  }

  return function replace(room, previous, generation, session) {
    const filter = selector(previous,generation);
    let change;
    if (!session && room.phase === 'active' && previous.phase === 'active' && room.last &&
        room.round === previous.round && room.ply === previous.ply + 1) {
      // Normal moves replace changed fields, leaving players, votes and
      // presence untouched. Match the exact same owner, round and revision.
      const fields = {};
      for (const key of Object.keys(room)) {
        if (room[key] !== previous[key]) fields['state.'+key] = room[key];
      }
      change = {filter,update:{$set:fields}};
    } else change = {filter,replacement:document(room,generation)};
    if (session || room.phase !== 'active' || !room.ply) return single(change,session);
    return new Promise((resolve,reject)=>{
      if (!pending.length) setImmediate(flush);
      pending.push({change,resolve,reject});
    });
  };
}

module.exports = { checkpoints, selector, document, durability };
