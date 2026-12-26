const test = require('node:test');
const assert = require('node:assert/strict');
const { Chess } = require('chess.js');
const { fixture } = require('./harness');
const { createProvider } = require('../utils/provider');
const { retriever } = require('../utils/vectorDb');
const { computeBestMove } = require('../../shared/engine.mts');
const positions = require('../../client/src/lib/demoPositions.json');

test('all preview plies agree with coach, server labels and legal FEN, including mate', async t => {
  const app = await fixture();
  t.after(()=>app.close());
  const game = new Chess();
  for (const {from,to,fen} of positions) {
    game.move({from,to});
    assert.equal(game.fen(),fen);
  }
  assert.ok(game.isCheckmate());
  const pgn = game.pgn();
  for(const [moveIndex,turn] of positions.entries()) {
    const {status,data} = await app.api('ai/coach/explain',{pgn,moveIndex});
    assert.equal(status,200);
    assert.equal(data.fen,turn.fen);
    assert.equal(data.label,turn.label);
    assert.equal(data.moveIndex,moveIndex);
    assert.equal(data.mode,'local');
  }
  for (const question of [[],42,'x'.repeat(241)]) {
    assert.equal((await app.api('ai/coach/explain',{pgn,moveIndex:0,question})).status,400);
  }
  const {data} = await app.api('ai/coach/explain',{pgn,moveIndex:2,question:'Why is early piece development important?'});
  assert.ok(data.references.length);
  assert.equal(data.retrieval,'keyword');
  assert.equal(data.mode,'local');
});

test('a separate embeddings host never gets the chat credential and invalid vectors are rejected',async()=>{
  const provider = createProvider({
    AI_BASE_URL:'https://chat.test/v1', AI_API_KEY:'chat-only',AI_MODEL:'sample',
    AI_EMBEDDING_BASE_URL:'http://127.0.0.1:1234/v1', AI_EMBEDDING_MODEL:'vec',
  }, async (url,options) => {
    assert.equal(url.hostname,'127.0.0.1');
    assert.equal(options.headers.Authorization,undefined);
    return Response.json({data:[{index:1,embedding:[1,2]}]});
  });
  await assert.rejects(provider.embed(['test']), /Invalid embedding/);
});

test('exact opening prefixes skip inference and a failed vector request falls back with cooldown',async()=>{
  let calls=0;
  const retrieve = retriever({async embed(){ calls++; throw Error('unavailable'); }});
  const exact = await retrieve('e4 c5',null,{opening:'e4 c5',movesOnly:true});
  assert.equal(exact.docs[0].id,'opening-sicilian');
  assert.equal(exact.retrieval,'opening');
  assert.equal(calls,0);
  for (let i=0;i<2;i++) {
    const result=await retrieve('Sicilian Defense');
    assert.equal(result.docs[0].id,'opening-sicilian');
    assert.equal(result.retrieval,'keyword');
  }
  assert.equal(calls,1);
});

test('seeded engine decisions are reproducible, legal and leave the input untouched',()=>{
  const game = new Chess();
  const fen = game.fen();
  assert.equal(computeBestMove(game,1,()=>0),game.moves()[0]);
  assert.equal(computeBestMove(game,2),computeBestMove(game,2));
  assert.equal(game.fen(),fen);
  for (const {from,to} of positions.slice(0,-1)) game.move({from,to});
  const reply = computeBestMove(game,1,()=>1);
  game.move(reply);
  assert.ok(game.isCheckmate());
  assert.equal(computeBestMove(game,2),null);
});

test('prose cannot relabel a selected move or insert an earlier numbered reply',()=>{
  const commentary = require('../utils/commentary');
  const move = { label:'4.Ba4' };
  assert.equal(commentary('4.Ba4 retreats the bishop. The reply is 3...a6. Keep the diagonal.',move),
    '4.Ba4 retreats the bishop. Keep the diagonal.');
  assert.throws(()=>commentary('Play 4.Qh5.',move), /No usable commentary/);
  assert.throws(()=>commentary('Go to https://example.test/',move));
});
