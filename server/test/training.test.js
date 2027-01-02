const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { Chess } = require('chess.js');
const { matches, update, progress, lesson } = require('../training/practice');
const { candidate, parseLines, variation } = require('../training/analyze');
const { run } = require('../training/queue');
const { aiService } = require('../controllers/aiController');
const { fixture } = require('./harness');
const database = require('./mongo');
const Game = require('../models/Game');
const Study = require('../models/Study');

test('comparison skips tied alternatives and incomplete or bounded UCI depths', () => {
  const lines = parseLines([
    'info depth 4 seldepth 7 multipv 1 score cp 235 nodes 100 nps 50 pv e2e4 e7e5',
    'info depth 4 seldepth 7 multipv 2 score cp 210 nodes 100 nps 50 pv d2d4',
    'info depth 5 seldepth 7 multipv 1 score cp 350 upperbound nodes 110 nps 50 pv a2a3',
  ], 2);
  assert.equal(lines[0].value,235);
  assert.equal(candidate(lines,'a2a3'),false);
  assert.equal(candidate([lines[0]],'a2a3'),false);
  assert.throws(()=>variation(new Chess().fen(),['e2e4','e2e3']));
});

test('accept every legal mate, validate promotions and reject illegal or malformed input', ()=>{
  const fen = '7k/8/5KQ1/8/8/8/8/R7 w - - 0 1';
  const moves = new Chess(fen).moves({verbose:true}).filter(m=>m.san.endsWith('#'));
  assert.ok(moves.length > 1);
  const puzzle = {fen,answer:moves[0].lan};
  for (const move of moves) assert.equal(matches(puzzle,move.lan),true);
  for (const invalid of [null,'a1a1','a1a2q','a1a2\n',{},'e9e8']) assert.equal(matches(puzzle,invalid),null);
  const promotion = {fen:'8/P7/5k2/8/8/8/8/K7 w - - 0 1',answer:'a7a8n'};
  assert.equal(matches(promotion,'a7a8n'),true);
  assert.equal(matches(promotion,'a7a8q'),false);
  assert.equal(matches(promotion,'a7a8'),null);
});

test('spaced practice distinguishes recall, help and reveal and compares rolling windows', ()=>{
  const now = new Date();
  const row = { puzzle:{fen:new Chess().fen(), answer:'e2e4'}, streak:0 };
  const move = {action:'move',move:'e2e4'};
  assert.equal(update(row,move,now).$set.due-now,3*86400000);
  row.streak = 10;
  assert.equal(update(row,move,now).$set.due-now,30*86400000);
  row.hinted = true;
  assert.equal(update(row,move,now).$set.due-now,86400000);
  assert.equal(update(row,{action:'reveal'},now).$push.history.$each[0].outcome,'revealed');
  const summary = progress([{ puzzle:{theme:'Capture'},history:Array.from({length:21},(_,i)=>({
    at:new Date(i), outcome:i>10?'clean':'assisted',
  })) }]);
  assert.deepEqual(summary,{ recent:{clean:10,total:10},previous:{clean:0,total:10},focus:{theme:'Capture',count:10} });
});

test('real Stockfish identifies a missed capture and verifies two legal lines for Black', async ()=>{
  const result = await run({pgn:'1. e4 e5 2. Qh5 Nc6 3. Qxe5+ Be7',color:'b'},AbortSignal.timeout(30000));
  const p = result.puzzle;
  assert.equal(result.engine,'Stockfish 18 Lite');
  assert.equal(p.answer,'c6e5');
  assert.equal(p.perspective,'Black');
  assert.equal(p.theme,'Capture');
  assert.equal(p.original[0],'Be7');
  assert.ok(p.best.value-p.played.value>=160);
  for (const moves of [p.original,p.line]) {
    const board = new Chess(p.fen);
    for (const move of moves) board.move(move);
  }
});

test('training only analyzes completed personal games, conceals answers and saves concurrent attempts once', async ()=>{
  const db = await database();
  let app;
  try {
    app = await fixture(db.uri);
    const a = await app.register('First'), b = await app.register('Second'), c = await app.register('Third');
    const player = u=>({userId:u.data.id,username:u.data.username,rating:1200});
    const game = {white:player(a),black:player(b),result:'draw',timeControl:'3+2',moves:4,pgn:'1. f3 e5 2. g4 a6'};
    await Game.create([game,{...game,result:'in_progress'},{...game,black:player(c)}, {...game,moves:0}]);
    const call = (suffix='',body,who=b)=>app.api('training'+suffix,body,who.cookie);
    assert.equal((await app.api('training')).status,401);
    assert.equal((await call()).data.remaining,1);
    const [start,duplicate] = await Promise.all([call('/scan',{}),call('/scan',{})]);
    assert.equal(start.status,202);
    assert.ok(start.data.scanId);
    assert.equal(start.data.scanId,duplicate.data.scanId);
    assert.equal((await call('/scans/'+start.data.scanId,undefined,c)).status,404);
    assert.equal((await call('/scans/'+start.data.scanId+'/retry',{},c)).status,404);
    let result;
    for (let i=0;i<150;i++) {
      result = (await call()).data;
      if (!['queued','running','retrying'].includes(result.status)) break;
      await delay(200);
    }
    assert.equal(result.status,'completed');
    assert.equal((await call('/scans/'+start.data.scanId)).data.completed,1);
    assert.equal((await call('/scan',{})).status,200);
    assert.equal(result.scanned,1);
    assert.equal(result.card.color,'b');
    assert.equal(JSON.stringify(result).includes('d8h4'),false);
    const path='/'+result.card.id;
    const move = {action:'move',move:'d8h4',version:0};
    assert.equal((await call(path+'/attempt',move,c)).status,404);
    assert.equal((await call(path+'/explain',{})).status,404);
    assert.equal((await call(path+'/attempt',{...move,move:'a1a5'})).status,400);
    const answers=await Promise.all([call(path+'/attempt',move),call(path+'/attempt',move)]);
    assert.equal(answers.filter(r=>r.status===200).length,1);
    assert.equal(answers.find(r=>r.status===200).data.lesson.line[0],'Qh4#');
    assert.equal((await call(path+'/explain',{},a)).status,404);
    assert.equal((await call(path+'/explain',{})).data.mode,'local');
    assert.equal((await call()).data.progress.recent.clean,1);
    assert.equal((await call()).data.card,null);
    await Study.updateOne({_id:result.card.id},{$set:{due:new Date(0)}});
    assert.equal((await call(path+'/attempt',move)).status,409);
    assert.equal((await call(path+'/attempt',{action:'reveal',version:1})).data.lesson.outcome,'revealed');
    assert.equal((await call()).data.progress.recent.total,2);
    assert.equal((await call('',undefined,a)).data.scanned,0);
  } finally { await app?.close(); await db.close(); }
});

test('optional commentary receives the verified line only and falls back on invented notation',async()=>{
  const puzzle={fen:new Chess().fen(),line:['e4'],theme:'Quiet move',opponent:'private'};
  const ai = aiService({model:'fixture',chat:async messages=>{
    assert.deepEqual(Object.keys(JSON.parse(messages[1].content)),['fen','line','theme','choices']);
    return '2';
  }});
  assert.equal((await ai.lesson(puzzle,'local')).mode,'live');
  const invalid = aiService({model:'fixture',chat:async ()=>'Try 1. d4 instead.'});
  assert.equal((await invalid.lesson(puzzle,'local')).mode,'local');
  const contradiction = aiService({model:'fixture',chat:async ()=>'The first move is a sacrifice to force a draw.'});
  const rejected = await contradiction.lesson(puzzle,'local');
  assert.equal(rejected.mode,'local');
  assert.doesNotMatch(rejected.analysis,/sacrifice|draw/);
  assert.match(rejected.analysis,/legal moves/);
});

test('offline commentary identifies the supporting piece from the resulting board',()=>{
  const board = new Chess();
  board.loadPgn('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6');
  const result = lesson({ puzzle:{ fen:board.fen(), line:['Qxf7#'] }, history:[{outcome:'clean'}] });
  assert.match(result.fact,/with checkmate. The bishop on c4 guards f7/);
});

test('cancelling an analysis interrupts the isolated engine',async()=>{
  await assert.rejects(run({pgn:'1. e4',color:'w'},AbortSignal.abort()),{name:'AbortError'});
});

test('completed game with no missed tactic produces no puzzle',async()=>{
  const result=await run({pgn:'1. f3 e5 2. g4 Qh4#',color:'b'},AbortSignal.timeout(30000));
  assert.equal(result.puzzle,undefined);
});
