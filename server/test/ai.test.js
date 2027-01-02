const test = require('node:test');
const assert = require('node:assert/strict');
const { Chess } = require('chess.js');
const { fixture } = require('./harness');
const { createProvider } = require('../utils/provider');
const { retriever } = require('../utils/vectorDb');
const { getAllPersonalities } = require('../utils/personalityData');

function example() {
  const chess = new Chess();
  chess.setHeader('White', 'private player name');
  chess.move('e4');
  const fen = chess.fen();
  chess.move('c5');chess.move('Nf3');
  return { fen, pgn: chess.pgn() };
}

test('no database: guest chess and PGN work, no temporary accounts or ratings', async t => {
  const app = await fixture();
  t.after(()=>app.close());
  const { api } = app;
  assert.equal((await api('health')).data.rated,false);
  assert.equal((await api('ready')).status,503);
  assert.equal((await api('auth/me')).status,401);
  assert.equal((await app.register('Player')).status,503);
  const bots = (await api('ai/personalities')).data;
  assert.equal(bots.length,16);
  assert.deepEqual(bots,getAllPersonalities());
  for (const bot of bots) {
    assert.equal(bot.systemPrompt,undefined);
    const reply = await api('ai/personality/chat',{personalityId:bot.id});
    assert.equal(reply.data.mode,'local');
    assert.ok(reply.data.message);
  }
  const { fen,pgn } = example();
  assert.equal((await api('ai/move',{fen:'invalid'})).status,400);
  assert.equal((await api('ai/move',{fen,level:0})).status,400);
  for (const level of [1,2,3,4]) {
    const game = new Chess();
    const move = await api('ai/move',{fen:game.fen(),level});
    assert.equal(move.status,200);
    assert.ok(game.moves().includes(move.data.move));
    assert.equal(move.data.fen,game.fen());
    assert.ok(move.data.depth>=1 && move.data.depth<=level);
    assert.equal(move.data.limited,move.data.depth<level);
  }
  for (const moveIndex of [-1,null,'0',999]) {
    assert.equal((await api('ai/coach/explain',{ pgn,moveIndex })).status,400);
  }
  const result = await api('ai/coach/explain?agent=true',{ pgn,moveIndex:0 });
  assert.equal(result.data.label,'1.e4');
  assert.equal(result.data.fen,fen);
  assert.equal(result.data.mode,'local');
  assert.equal((await retriever(null)('e4 c5')).docs[0].id,'opening-sicilian');
});

test('provider contract: chat context, ranked retrieval and bounded agent tools', async t => {
  let requests = 0, indexBuilds = 0;
  const { pgn } = example();
  const provider = createProvider({ AI_BASE_URL:'http://localhost:9010/v1', AI_MODEL:'test-model',
    AI_EMBEDDING_MODEL:'test-embeddings' }, async (url, options) => {
    requests++;
    const body = JSON.parse(options.body);
    assert.equal(body.model.startsWith('test-'),true);
    assert.equal(options.body.includes('private player name'),false);
    if (url.pathname.endsWith('/embeddings')) {
      if (body.input.length > 1) indexBuilds++;
      return Response.json({ data:body.input.map((_,i)=>({index:i,embedding:i===0?[1,0]:[0,1]})) });
    }
    const message = body.tools ? { role:'assistant',content:null,tool_calls:body.tools.map((tool,i)=>({
      type:'function',id:'tool'+i, function:{name:tool.function.name,arguments:'{}'},
    })) } : { content:body.messages.some(msg=>msg.content?.includes('castle?'))?'Castle reply':'Analysis' };
    return Response.json({choices:[{message}]});
  });
  const app = await fixture(undefined,provider);
  t.after(()=>app.close());
  const chat = await app.api('ai/personality/chat',{personalityId:'bob',gameContext:{text:'Can I castle?'}});
  assert.equal(chat.data.message,'Castle reply');
  const rag = await app.api('ai/coach/explain',{pgn,moveIndex:1,question:'How does the Sicilian Defense work?'});
  assert.equal(rag.data.mode,'rag');
  assert.equal(rag.data.retrieval,'hybrid');
  assert.equal(rag.data.references[0].id,'opening-sicilian');
  assert.deepEqual(rag.data.sources,['Sicilian Defense']);
  const agent = await app.api('ai/coach/explain?agent=true',{pgn,moveIndex:2,question:'Why respond to e4 with c5?'});
  assert.equal(agent.data.mode,'agent');
  assert.deepEqual(agent.data.tools,['engine_evaluator','strategy_retriever']);
  assert.equal(agent.data.analysis,'Analysis');
  assert.equal(indexBuilds,1);
  assert.equal(requests,7);
});

test('provider failure explicitly downgrades to the selected local position', async t => {
  const provider = createProvider({ GEMINI_API_KEY:'test-key' },async()=>new Response('',{status:503}));
  const app = await fixture(undefined,provider);
  t.after(()=>app.close());
  const {pgn,fen} = example();
  const result = await app.api('ai/coach/explain',{pgn,moveIndex:0});
  assert.equal(result.data.mode,'local');
  assert.equal(result.data.reason,'provider unavailable');
  assert.equal(result.data.fen,fen);
});

test('provider budget includes embeddings and tool calls and stops before sending', async () => {
  const config = { AI_BASE_URL:'https://example.test/v1', AI_MODEL:'test', AI_EMBEDDING_MODEL:'embed',
    AI_API_KEY:'test-only', AI_DAILY_REQUEST_LIMIT:'2' };
  assert.throws(()=>createProvider({...config, AI_DAILY_REQUEST_LIMIT:'-1'}));
  assert.throws(()=>createProvider({...config, AI_BASE_URL:'http://example.test/v1'}));
  let calls = 0;
  const provider = createProvider(config,async url=>{
    calls++;
    return url.pathname.endsWith('/embeddings') ? Response.json({data:[{index:0,embedding:[1]}]}) :
      Response.json({choices:[{message:{content:'Reply'}}]});
  });
  await provider.embed(['position']);
  await provider.chat([]);
  await assert.rejects(provider.chat([]),/limit reached/);
  assert.equal(calls,2);
});

test('a model response about another ply shows the local facts and a precise reason',async t=>{
  const provider = createProvider({GEMINI_API_KEY:'test-key'}, async url=>{
    if (url.pathname.endsWith('embeddings')) throw Error('Opening should use the book');
    return Response.json({choices:[{message:{content:'Play 7.Qh5.'}}]});
  });
  const app = await fixture(undefined,provider);
  t.after(()=>app.close());
  const {pgn} = example();
  const {data} = await app.api('ai/coach/explain',{pgn,moveIndex:1});
  assert.equal(data.reason,'model response could not be verified');
  assert.equal(data.mode,'local');
  assert.match(data.analysis,/1\.\.\.c5/);
  assert.equal(data.references[0].id,'opening-sicilian');
  assert.equal(provider.usage().calls,1);
});
