const mongoose = require('mongoose');
const Room = require('../models/Room');
const User = require('../models/User');
const Game = require('../models/Game');
const { REMATCH, requireRule } = require('./match');

const roundId = () => new mongoose.Types.ObjectId().toString();

async function account(id) {
  const user = await User.findById(id).select('username rating');
  requireRule(user, 'Player unavailable');
  return user;
}

const { checkpoints, selector, document, durability } = require('./checkpoints');
const { isDeepStrictEqual } = require('node:util');
const replace = checkpoints(Room.collection);

async function read(id, generation) {
  const doc = await Room.collection.findOne({ _id:id }, { readConcern:{level:'majority'} });
  if (doc && doc.generation !== generation) throw Error('Room owner changed');
  return doc?.state;
}

async function save(room, previous, owner, transactions) {
  if (!owner.current()) throw Error('Room owner unavailable');
  if (!previous) return owner.insert(document(room,owner.generation),transactions);
  return replace(room,previous,owner.generation);
}

async function cancel(room, owner) {
  if (!owner.current()) throw Error('Room owner unavailable');
  const { deletedCount } = await Room.collection.deleteOne(selector(room,owner.generation),
    {writeConcern:durability});
  if (!deletedCount && await read(room.id,owner.generation)) throw Error('Room changed before cancellation');
}

async function applyOutcome(room, session) {
  const { result, termination, moves, whiteRatingDelta, blackRatingDelta, finishedAt } = room.end;
  const players = {};
  for (const [key, side] of [['w','white'], ['b','black']]) {
    const player = room.players[key];
    const stat = result === 'draw' ? 'draws' : result === side + '_win' ? 'wins' : 'losses';
    const rating = room.end[side + 'NewRating'];
    // One live round per user. On a local standalone DB, replaying a partially
    // completed settlement must never increment a player's counters twice.
    const update = await User.updateOne({
      _id: player.id, lastGameId: { $ne: room.round }, rating: player.rating,
    }, {
      $set: { rating, lastGameId: room.round }, $inc: { [stat]: 1, gamesPlayed: 1 },
    }, { session });
    if (!update.matchedCount && !await User.exists({ _id: player.id, lastGameId: room.round }).session(session)) {
      throw Error('Rating changed during settlement');
    }
    players[side] = { userId: player.id, username: player.username, rating };
  }
  // A retry for a different outcome must conflict with the unique round ID.
  await Game.updateOne({ _id:room.round, result, termination, pgn:room.pgn,
    'white.userId':players.white.userId, 'black.userId':players.black.userId }, { $setOnInsert:{
    ...players, result, termination, moves, pgn:room.pgn, timeControl:room.timeControl,
    whiteRatingDelta, blackRatingDelta, createdAt:new Date(finishedAt),
  } }, { upsert:true, runValidators:true, session });
}

async function settle(room, transactions, generation) {
  requireRule(room.phase === 'settling','No pending result');
  const finished = structuredClone(room);
  finished.phase = 'finished';
  finished.expires = Date.now() + REMATCH;
  finished.revision++;
  finished.players.w.rating = room.end.whiteNewRating;
  finished.players.b.rating = room.end.blackNewRating;
  try {
    if (transactions) {
      await mongoose.connection.transaction(async session => {
        // Reject a stale owner or round before changing ratings or history.
        await replace(finished,room,generation,session);
        await applyOutcome(room,session);
      },{writeConcern:durability});
    } else {
      // Standalone is for local development only. Keep the pending record
      // until both idempotent player updates have completed.
      if (!isDeepStrictEqual(await read(room.id,generation),room)) throw Error('Settlement changed');
      await applyOutcome(room,null);
      await replace(finished,room,generation);
    }
  } catch (err) {
    const stored = await read(room.id,generation);
    if (stored?.phase === 'finished' && isDeepStrictEqual(stored,{...finished,expires:stored.expires})) return stored;
    throw err;
  }
  return finished;
}

module.exports = { account, save, settle, roundId, read, cancel };
