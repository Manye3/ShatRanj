const { observation } = require('../training/coach');
const { parentPort } = require('node:worker_threads');
const { Chess } = require('chess.js');
const { evaluateBoard, searchWithDeadline } = require('../../shared/engine.mts');

// Cache one validated main line in this dedicated worker for consecutive
// review clicks. Neither comments nor player names enter model evidence.
let recent;
function historyFor(pgn) {
  if (recent?.pgn === pgn) return recent.moves;
  const game = new Chess();
  game.loadPgn(pgn);
  const moves = game.history({ verbose: true });
  recent = {pgn, moves};
  return moves;
}

function run({ fen, level, pgn, moveIndex, searchUntil }) {
  if (pgn) {
    const history = historyFor(pgn);
    const move = history[moveIndex];
    if (!move) throw Error('Invalid ply');
    const before = new Chess(move.before);
    const after = new Chess(move.after);
    const label = before.moveNumber() + (move.color === 'w' ? '.' : '...') + move.san;
    const sequence = history.slice(Math.max(0, moveIndex - 7), moveIndex + 1).map(m => m.san).join(' ');
    const opening = history[0].before === new Chess().fen() && moveIndex < 12
      ? history.slice(0,moveIndex+1).map(m=>m.san).join(' ') : '';
    const color = move.color === 'w' ? 'White' : 'Black';
    const pieces = { p:'pawn',n:'knight',b:'bishop',r:'rook',q:'queen',k:'king' };
    const fact = color + ' moved the ' + pieces[move.piece] + ' from ' + move.from + ' to ' + move.to +
      (move.captured ? ', capturing a ' + pieces[move.captured] : '') +
      (move.promotion ? ' and promoting to a ' + pieces[move.promotion] : '') + '.';
    return {
      label, sequence, opening, fact, observation: observation(after,move), before: move.before, after: move.after, from: move.from, to: move.to,
      scoreBefore: evaluateBoard(before), scoreAfter: evaluateBoard(after),
      checkmate: after.isCheckmate(), check: after.isCheck(),
    };
  }
  const chess = new Chess(fen);
  if (chess.isGameOver()) throw Error('Game is over');
  const result = searchWithDeadline(chess,level,()=>performance.now() >= searchUntil);
  return { ...result, fen: chess.fen() };
}

parentPort.on('message', job => {
  try { parentPort.postMessage({ result: run(job) }); }
  catch { parentPort.postMessage({ error: 'Invalid position, finished game or move index' }); }
});
