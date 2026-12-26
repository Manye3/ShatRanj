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

const save = require('./checkpoints')(Room.collection);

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
  await Game.updateOne({ _id: room.round }, { $setOnInsert: {
    ...players, result, termination, moves, pgn: room.pgn, timeControl: room.timeControl,
    whiteRatingDelta, blackRatingDelta, createdAt: new Date(finishedAt),
  } }, { upsert: true, runValidators: true, session });
}

async function settle(room, transactions) {
  const finished = structuredClone(room);
  finished.phase = 'finished';
  finished.expires = Date.now() + REMATCH;
  finished.revision++;
  finished.players.w.rating = room.end.whiteNewRating;
  finished.players.b.rating = room.end.blackNewRating;
  const write = async session => {
    await applyOutcome(room, session);
    await save(finished, session);
  };
  if (transactions) await mongoose.connection.transaction(write, { writeConcern: { w: 'majority' } });
  else await write(null);
  return finished;
}

module.exports = { account, save, settle, roundId };
