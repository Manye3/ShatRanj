const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const Scan = require('../models/Scan');
const Study = require('../models/Study');
const Game = require('../models/Game');
const { analysisVersion } = require('./insights');

const capacity = 8;
const maxAttempts = 3;
const leaseMs = 15000;
const durable = { w:'majority', j:true };

function summary(job) {
  if (!job) return {status:'idle'};
  const count = status=>job.items.filter(item=>item.status === status).length;
  return {
    scanId:String(job._id), status:job.status, total:job.items.length,
    completed:count('completed'), failed:count('failed'),
    reasons:[...new Set(job.items.filter(item=>item.status==='failed').map(item=>item.reason))],
    retryAt:job.status === 'retrying' ? job.availableAt : undefined,
  };
}

async function status(player, id) {
  const job = await Scan.findOne({player,...(id && {_id:id})})
    .sort({active:-1,updatedAt:-1,_id:-1}).select('items.status items.reason status availableAt').lean();
  return id && !job ? null : summary(job);
}

async function recent(player) {
  const games = await Game.find({
    $or:[{'white.userId':player},{'black.userId':player}],
    result:{$in:['white_win','black_win','draw']}, moves:{$gt:0},
  }).sort({createdAt:-1,_id:-1}).limit(12).select('_id').lean();
  const ids = games.map(g=>g._id);
  if (!ids.length) return [];
  const [done,assigned] = await Promise.all([
    Study.find({player,analysisVersion:{$gte:analysisVersion},game:{$in:ids}}).select('game').lean(),
    Scan.find({player,analysisVersion,'items.game':{$in:ids}}).select('items.game').lean(),
  ]);
  const seen = new Set(done.map(row=>String(row.game)));
  // Quarantined items stay out of automatic selection, even after a restart.
  for (const job of assigned) for (const item of job.items) seen.add(String(item.game));
  return ids.filter(id=>!seen.has(String(id)));
}

async function admit(player, retryId) {
  for (let attempt=0; attempt<=capacity; attempt++) {
    const active = await Scan.find({active:true}).select('player slot status items.status items.reason availableAt').lean();
    const current = active.find(job=>String(job.player)===String(player));
    if (current) return !retryId || String(current._id)===retryId ? summary(current) : null;
    const retry = retryId && await Scan.findOne({_id:retryId,player,active:false,analysisVersion,
      status:{$in:['failed','partial']}}).lean();
    if (retryId && !retry) return null;
    const games = retry ? [] : (await recent(player)).slice(0,3);
    if (!retry && !games.length) {
      // A concurrent request may have assigned the same games since our first read.
      return summary(await Scan.findOne({player,active:true}).lean());
    }
    const used = new Set(active.map(job=>job.slot));
    let slot = 0;
    while (used.has(slot)) slot++;
    if (slot >= capacity) return {status:'busy'};
    try {
      if (retry) {
        const now = new Date();
        const items = retry.items.map(item=>item.status === 'failed'
          ? {game:item.game,attempts:0,status:'queued'} : item);
        const job = await Scan.findOneAndUpdate({_id:retryId,player,active:false,revision:retry.revision},{
          $set:{items,active:true,slot,status:'queued',turnAt:now,availableAt:now},
          $unset:{finishedAt:1},$inc:{revision:1},
        },{returnDocument:'after'}).lean();
        if (job) return summary(job);
      } else {
        const job = await Scan.create({player,analysisVersion,slot,items:games.map(game=>({game}))});
        return summary(job);
      }
    } catch (err) {
      // Partial unique indexes decide simultaneous claims on a player or slot.
      if (err.code !== 11000) throw err;
    }
  }
  return {status:'busy'};
}

// availableAt is the earliest eligible item time while waiting and the lease
// deadline while running. A dead process therefore needs no separate sweeper.
async function claim(now = new Date()) {
  const ready = {active:true,availableAt:{$lte:now}};
  const candidate = await Scan.findOne(ready).sort({turnAt:1,_id:1}).lean();
  if (!candidate) return null;
  const expired = candidate.status === 'running';
  const index = candidate.items.findIndex(item=>expired ? item.status==='running' :
    item.status==='queued' || (item.status==='retrying' && item.nextAt<=now));
  if (index<0) throw Error('No eligible analysis item');
  const token = randomUUID();
  const exhausted = candidate.items[index].attempts>=maxAttempts;
  const job = await Scan.findOneAndUpdate({...ready,_id:candidate._id,revision:candidate.revision},{
    $set:{token,status:'running',lastStartedAt:now,availableAt:new Date(+now+leaseMs),
      ['items.'+index+'.status']:'running'},
    $inc:{revision:1,['items.'+index+'.attempts']:exhausted ? 0 : 1},
  },{returnDocument:'after'}).lean();
  if (!job) return null;
  return {job,index,expired,exhausted};
}

function owns(job) {
  return {_id:job._id,token:job.token,active:true,status:'running',availableAt:{$gt:new Date()}};
}

async function renew(job) {
  const result = await Scan.updateOne(owns(job),{$set:{availableAt:new Date(Date.now()+leaseMs)}});
  return result.matchedCount===1;
}

async function saveStudy(job, game, result, session) {
  const {choices,puzzle,...metadata} = result;
  const white = String(game.white.userId)===String(job.player);
  const filter = {player:job.player,game:game._id};
  // A standalone restart can find a study saved just before the worker stopped.
  if (await Study.exists({...filter,analysisVersion:{$gte:job.analysisVersion}}).session(session)) return;
  await Study.updateOne({...filter,$or:[{analysisVersion:{$lt:job.analysisVersion}},
    {analysisVersion:{$exists:false}}]},{
    $set:{choices,analysisVersion:job.analysisVersion,playedAt:game.createdAt},
    $setOnInsert:{...metadata,puzzle,opponent:(white ? game.black : game.white).username,
      ...(puzzle && {due:new Date()})},
  },{upsert:true,runValidators:true,session});
}

async function finish(claimed, outcome, transactions) {
  const {job,index} = claimed;
  const now = Date.now();
  const {game,attempts} = job.items[index];
  const items = job.items.slice();
  const item = items[index] = {game,attempts,durationMs:now-job.lastStartedAt.getTime()};
  if (outcome.stopped) {
    item.status = 'queued';
    item.attempts--;
  } else if (outcome.reason) {
    item.reason = outcome.reason;
    if (outcome.transient && attempts<maxAttempts) {
      item.status = 'retrying';
      item.nextAt = new Date(now + 1000 * 2**(attempts-1) + Math.floor(Math.random()*500));
    } else item.status = 'failed';
  } else item.status = 'completed';

  const waiting = items.filter(i=>i.status==='queued' || i.status==='retrying');
  const active = waiting.length>0;
  const failures = items.filter(i=>i.status==='failed').length;
  const update = {items,active,turnAt:new Date(now)};
  if (active) {
    // Rotate to the back after one game, including failures and retries.
    const earliest = Math.min(...waiting.map(i=>i.status==='queued' ? now : +i.nextAt));
    update.availableAt = new Date(earliest);
    update.status = earliest>now ? 'retrying' : 'queued';
  } else {
    update.finishedAt = new Date(now);
    update.status = failures===items.length ? 'failed' : failures ? 'partial' : 'completed';
  }
  const closeClaim = async session=>{
    const result = await Scan.updateOne(owns(job),{
      $set:update,$inc:{revision:1},$unset:{token:1,...(!active && {slot:1,availableAt:1})},
    },{session});
    if (!result.matchedCount) throw Error('Analysis lease lost');
  };
  if (outcome.result && transactions) {
    await mongoose.connection.transaction(async session=>{
      await closeClaim(session);
      await saveStudy(job,outcome.game,outcome.result,session);
    },{writeConcern:durable});
  } else {
    if (outcome.result) {
      if (!await Scan.exists(owns(job))) throw Error('Analysis lease lost');
      await saveStudy(job,outcome.game,outcome.result,null);
    }
    await closeClaim(null);
  }
  return item;
}

module.exports = { admit, status, recent, claim, renew, finish, leaseMs, maxAttempts };
