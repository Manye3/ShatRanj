const { parentPort } = require('node:worker_threads');
const { Chess } = require('chess.js');
const { evaluateBoard, computeBestMove } = require('./minimax');

function run({ fen, level, pgn, moveIndex }) {
  if (pgn) {
    const chess = new Chess();
    chess.loadPgn(pgn);
    const history = chess.history({ verbose: true });
    const move = history[moveIndex];
    if (!move) throw Error('Invalid ply');
    const before = new Chess(move.before);
    const after = new Chess(move.after);
    const label = before.moveNumber() + (move.color === 'w' ? '.' : '...') + move.san;
    const sequence = history.slice(Math.max(0, moveIndex - 7), moveIndex + 1).map(m => m.san).join(' ');
    return {
      label, sequence, before: move.before, after: move.after, from: move.from, to: move.to,
      scoreBefore: evaluateBoard(before), scoreAfter: evaluateBoard(after),
      checkmate: after.isCheckmate(), check: after.isCheck(),
    };
  }
  const chess = new Chess(fen);
  if (chess.isGameOver()) throw Error('Game is over');
  return { move: computeBestMove(chess, level), fen: chess.fen() };
}

parentPort.on('message', job => {
  try { parentPort.postMessage({ result: run(job) }); }
  catch { parentPort.postMessage({ error: 'Invalid position, finished game or move index' }); }
});
