const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { fixture } = require('./harness');
const database = require('./mongo');
const Study = require('../models/Study');
const Game = require('../models/Game');
const { insights, analysisVersion } = require('../training/insights');

const day = 86400000;
const when = n => new Date(day*n);
const game = (n, chances, found) => ({
  playedAt:when(n), theme:'Missed mate', turns:10,
  choices:[{theme:'Mate in one',chances,found}], history:[],
});

test('zero opportunities are distinct from a missed choice, including odd windows',()=>{
  const empty = insights([]);
  assert.equal(empty.games,0);
  assert.equal(empty.groups[0].percent,null);
  assert.equal(empty.focus,null);
  const study = insights([game(3,1,0),game(2,0,0),game(1,2,2)]);
  assert.equal(study.size,1);
  const all = study.groups[0];
  assert.equal(all.delta,null);
  assert.equal(all.percent,67);
  assert.equal(all.recent.percent,0);
  assert.equal(all.previous.percent,null);
  assert.deepEqual(all.series.map(g=>g.percent),[100,null,0]);
  assert.equal(study.focus.missed,1);
});

test('opportunity-weighted trend, delayed recall and practice boundaries use observed dates',()=>{
  const rows = [game(6,4,3),game(5,1,1),game(4,1,1),game(3,2,0),game(2,3,1),game(1,1,0)];
  rows[4].firstPractice=when(3);
  rows[4].history=[{at:when(3),outcome:'revealed'},{at:when(4),outcome:'clean'},
    {at:when(11),outcome:'clean'},{at:when(19),outcome:'assisted'}];
  const data=insights(rows);
  const mate=data.groups[1];
  assert.equal(mate.delta,66);
  assert.equal(mate.transfer.before.found,1);
  assert.equal(mate.transfer.after.found,5);
  assert.equal(data.groups[2].transfer,null);
  assert.deepEqual(data.recall,{chances:2,found:1,percent:50});
  assert.equal(data.turns,60);
  assert.equal(insights([...rows,...rows,...rows,...rows]).games,20);
  rows[5].choices=[];
  rows[4].choices=[];
  assert.equal(insights(rows).groups[0].delta,null);
});

test('training backfill preserves attempts and computes later-game transfer privately',async()=>{
  const db=await database();
  let f;
  try {
    f=await fixture(db.uri);
    const a=await f.register('OnePlayer'), b=await f.register('TwoPlayer');
    const side=u=>({userId:u.data.id,username:u.data.username,rating:1200});
    const common={white:side(a),black:side(b),result:'black_win',timeControl:'3+2',moves:4};
    const first=await Game.create({...common,pgn:'1. f3 e5 2. g4 a6',createdAt:when(1)});
    await Game.create({...common,pgn:'1. f3 e5 2. g4 Qh4#',createdAt:when(4)});
    const saved=await Study.create({player:b.data.id,game:first.id,version:7,sessions:1,
      puzzle:{theme:'Missed mate',answer:'d8h4'},due:when(100000),history:[{outcome:'clean',at:when(2)}]});
    assert.equal((await f.api('training/insights')).status,401);
    assert.equal((await f.api('training/scan',{},b.cookie)).status,202);
    let status;
    for(let i=0;i<160;i++){
      status=(await f.api('training',null,b.cookie)).data.status;
      if (!['queued','running','retrying'].includes(status)) break;
      await delay(250);
    }
    assert.equal(status,'completed');
    const {data}=await f.api('training/insights',null,b.cookie);
    assert.equal(data.games,2);
    const mate=data.groups[1];
    assert.deepEqual(mate.series.map(s=>s.percent),[0,100]);
    assert.equal(mate.transfer.before.found,0);
    assert.equal(mate.transfer.after.found,1);
    assert.ok(!/d8h4|OnePlayer|TwoPlayer|Qh4/.test(JSON.stringify(data)));
    const other=await f.api('training/insights?player='+b.data.id,null,a.cookie);
    assert.equal(other.data.games,0);
    const after=await Study.findById(saved._id);
    assert.equal(after.analysisVersion,analysisVersion);
    assert.equal(after.version,7);
    assert.equal(after.puzzle.answer,'d8h4');
    assert.equal(after.history.length,1);
    assert.equal(after.due.getTime(),when(100000).getTime());
    assert.equal((await f.api('training',null,b.cookie)).data.remaining,0);
  } finally { await f?.close(); await db.close(); }
});
