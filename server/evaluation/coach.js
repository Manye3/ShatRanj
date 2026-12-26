// Fixed board checks. Live mode explicitly opts into sending the listed public
// positions to a configured model. Never send private player data in this set.
const assert = require('node:assert/strict');
const { Chess } = require('chess.js');
const { observation, prompts } = require('../training/coach');
const { aiService } = require('../controllers/aiController');
const commentary = require('../utils/commentary');
const { createProvider } = require('../utils/provider');

const cases = [
  ['1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#', /bishop on c4 guards f7/, 'Missed mate'],
  ['1. f3 e5 2. g4 Qh4#', /Checkmate.*No legal reply/, 'Missed mate'],
  ['1. e4 e5 2. Qh5 Nc6 3. Qxe5+ Nxe5', /knight captures a queen on e5/, 'Capture'],
  ['1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O', /king to g1 and the rook to f1/, 'Quiet move'],
  ['1. e4 a6 2. e5 d5 3. exd6', /En passant removes the pawn on d5/, 'Capture'],
  ['1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6', /knight attacks the queen on h5/, 'Quiet move'],
  ['1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+', /only legal reply is Ke7/, 'Capture'],
  ['1. e4 e5 2. Qh5 Nc6 3. Qxe5+', /5 legal replies/, 'Capture'],
  ['1. d4 d5 2. c4', /pawn attacks the pawn on d5/],
  ['1. d4 d5 2. c4 dxc4', /pawn captures a pawn on c4/],
  ['1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4', /bishop attacks the knight on c6/],
  ['1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5#', /bishop on f7 guards d5/],
  ['1. f3 e5 2. g4', /pawn on f3 guards g4/],
  ['1. f3 e5', /no friendly piece guarding/],
  ['1. a8=N', /promotes to a knight on a8/, null, '8/P7/5k2/8/8/8/8/K7 w - - 0 1'],
  ['1. Qg6', /Stalemate/, null, '7k/5K2/8/6Q1/8/8/8/8 w - - 0 1'],
];

async function evaluate(provider) {
  const coach = aiService(provider);
  const answers = [];
  for (const [pgn,expected,theme,fen] of cases) {
    const board = new Chess();
    board.loadPgn(fen ? '[SetUp "1"]\n[FEN "'+fen+'"]\n\n'+pgn : pgn);
    const move = board.history({verbose:true}).at(-1);
    const fact = observation(board,move);
    assert.match(fact,expected);
    if (!theme) continue;
    const start = performance.now();
    const result = await coach.lesson({fen:move.before,line:[move.san],theme},fact);
    const allowed=prompts({fen:move.before,line:[move.san]});
    assert.ok(allowed.some(p=>p.question===result.question && p.analysis===result.analysis));
    if (board.isCheckmate()) assert.doesNotMatch(result.analysis, /draw|stalemate/);
    answers.push({pgn, fact, ...result, ms:Math.round(performance.now()-start)});
  }
  const rejected = [
    'The answer is 1...c5.', 'Try Qh5!', 'Consider 2.Nf3.', 'This is forced mate.',
    'See https://example.invalid/', 'The best move is obvious.', 'This gives check.', 'Threatens the pawn on f7.',
  ];
  for (const text of rejected)
    assert.throws(()=>commentary(text,{label:'1.e4',from:'e2',to:'e4',check:false,checkmate:false}));
  return {boardChecks:cases.length, rejected:rejected.length, answers, live:answers.filter(a=>a.mode==='live').length,
    usage:provider?.usage() || {calls:0}};
}

if (require.main===module) {
  const live=process.argv.includes('--live');
  const provider=live ? createProvider(process.env) : null;
  if (live && !provider) throw Error('Configure a provider before live evaluation');
  evaluate(provider).then(result=>{
    console.log(JSON.stringify(result,null,2));
    if (live && !result.live) process.exitCode=1;
  }).catch(error=>{console.error(error);process.exitCode=1;});
}
module.exports = evaluate;
