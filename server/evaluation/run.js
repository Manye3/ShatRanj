// Local by default. Opting into --live can incur provider charges.
const { Chess } = require('chess.js');
const { fixture } = require('../test/harness');
const { createProvider } = require('../utils/provider');
const { retriever } = require('../utils/vectorDb');
const knowledge = require('../utils/chessKnowledge');
const holdout = process.argv.includes('--holdout');
const questions = holdout ? require('./holdout.json') : require('./questions.json');
const assert = require('node:assert/strict');

const live = process.argv.includes('--live');
const provider = live ? createProvider(process.env) : null;
if (live && !provider?.embed) throw Error('Configure a chat model and embeddings for --live');
const ms = n => Number(n.toFixed(2));
const p95 = a => ms([...a].sort((a,b)=>a-b)[Math.ceil(a.length*.95)-1]);
const ids = new Set(knowledge.map(d=>d.id));

async function evaluate() {
  const retrieve = retriever(provider);
  const samples = [];
  for (const [query,expected] of questions) {
    assert.ok(ids.has(expected));
    const opening = expected.startsWith('opening-');
    if (opening) {
      const game = new Chess();
      for (const san of query.split(' ')) game.move(san);
    }
    const t = performance.now();
    const result = await retrieve(query,AbortSignal.timeout(30000),{compare:true});
    const choice = opening ? await retrieve(query,null,{opening:query,movesOnly:true}) : result;
    const names = docs => docs?.map(d=>d.id) || [];
    samples.push({group:opening?'line':'concept',expected,ms:ms(performance.now()-t),
      keyword:names(result.keyword),vector:names(result.vector),selected:names(choice.docs)});
  }

  const report = { set: holdout?'holdout':'development', model:provider?.model || null, embeddings:provider?.embedding || null,
    coldMs:samples[0].ms, warmP95:p95(samples.slice(1).map(s=>s.ms)), rankings:{} };
  for (const group of ['line','concept','all']) {
    const cases = samples.filter(s=>group==='all' || s.group===group);
    report.rankings[group] = {};
    for(const method of ['keyword','vector','selected']) {
      const rows=cases.filter(s=>s[method].length);
      report.rankings[group][method]={
        top1:rows.filter(s=>s[method][0]===s.expected).length,
        top3:rows.filter(s=>s[method].includes(s.expected)).length,
        n:cases.length, unavailable:cases.length-rows.length,
      };
    }
  }
  if (!holdout) assert.equal(report.rankings.line.selected.top1,report.rankings.line.selected.n);
  const app = await fixture(undefined,provider);
  const answers = [];
  try {
    for (const [query,expected] of questions.filter(([,id])=>id.startsWith('opening-')).slice(0,5)) {
      const game = new Chess();
      for (const san of query.split(' ')) game.move(san);
      const moveIndex = game.history().length-1;
      const t = performance.now();
      const {status,data} = await app.api('ai/coach/explain',{pgn:game.pgn(),moveIndex});
      assert.equal(status,200);
      assert.equal(data.moveIndex,moveIndex);
      assert.equal(data.fen,game.fen());
      const sources = data.references.map(d=>d.id);
      assert.ok(sources.every(id=>ids.has(id)));
      answers.push({expected, label:data.label, mode:data.mode, reason:data.reason, retrieval:data.retrieval,
        sources, ms:ms(performance.now()-t), text:data.analysis});
    }
    if (live) {
      const game = new Chess();
      game.move('e4'); game.move('c5');
      const t = performance.now();
      const { data } = await app.api('ai/coach/explain', {
        pgn: game.pgn(), moveIndex:1, question:'How does the Sicilian Defense respond to e4?',
      });
      assert.equal(data.fen,game.fen());
      report.semantic = {ms:ms(performance.now()-t),mode:data.mode,retrieval:data.retrieval,
        sources:data.sources, text:data.analysis};
    }
  } finally { await app.close(); }
  Object.assign(report,{apiP95:p95(answers.map(a=>a.ms)), localAnswers:answers.filter(a=>a.mode==='local').length,
    citedExpected:answers.filter(a=>a.sources.includes(a.expected)).length,
    usage:provider?.usage() || {calls:0},answers,samples});
  console.log(JSON.stringify(report,null,2));
  if(live && (report.rankings.all.vector.unavailable || report.localAnswers===answers.length || report.semantic.mode === 'local' || report.semantic.retrieval !== 'hybrid')) {
    throw Error('Live evaluation incomplete. Inspect the provider and fallback counts.');
  }
}
evaluate().catch(e=>{ console.error(e.message); process.exitCode=1; });
