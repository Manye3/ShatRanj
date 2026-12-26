const { comparison } = require('./coach');
const { Chess } = require('chess.js');
const names = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const day = 86400000;

function hint(puzzle) {
  const square = puzzle.answer.slice(0, 2);
  const piece = new Chess(puzzle.fen).get(square);
  return 'Look at the ' + names[piece.type] + ' on ' + square + '.';
}

function lesson(row) {
  const { puzzle: p } = row;
  const board = new Chess(p.fen);
  const move = board.move(p.line[0]);
  const action = 'The ' + names[move.piece] + (move.captured ? ' takes the ' + names[move.captured] + ' on ' : ' moves to ') + move.to;
  const promotion = move.promotion ? ' and promotes to a ' + names[move.promotion] : '';
  const ending = board.isCheckmate() ? ' with checkmate.' : board.isCheck() ? ' with check.' : '.';
  const [support] = board.attackers(move.to, move.color);
  const detail = support ? ' The ' + names[board.get(support).type] + ' on ' + support + ' guards ' + move.to + '.' :
    board.isCheckmate() ? ' The king has no escape and no legal reply can stop the check.' :
    ' Compare the replies in the two lines.';
  const fact = action + promotion + ending + detail;
  const outcome = row.history.at(-1).outcome;
  return { ...p, fact, guidance: p.original?.length ? comparison(p, outcome) : undefined, engine: row.engine, scanNodes: row.scanNodes, confirmNodes: row.confirmNodes,
    game: row.game, id: row._id, due: row.due, outcome };
}

function card(row) {
  const { fen, color, turn, mate } = row.puzzle;
  return { id: row._id, fen, color, turn, mate, opponent: row.opponent, version: row.version,
    misses: row.misses, hint: row.hinted ? hint(row.puzzle) : null, sessions: row.sessions };
}

function matches(puzzle, uci) {
  if (typeof uci !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  const board = new Chess(puzzle.fen);
  try {
    const move = board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    if (move.lan !== uci) return null;
    return move.lan === puzzle.answer || board.isCheckmate();
  } catch { return null; }
}

function update(row, body, now) {
  const inc = { version: 1 };
  if (body.action === 'hint' && !row.hinted)
    return { $inc: inc, $set: { hinted: true } };
  if (body.action === 'move') {
    const correct = matches(row.puzzle, body.move);
    if (correct === null) return null;
    if (!correct) return { $inc: { ...inc, misses: 1 } };
  } else if (body.action !== 'reveal') return null;
  const outcome = body.action === 'reveal' ? 'revealed' : row.hinted || row.misses ? 'assisted' : 'clean';
  const streak = outcome === 'clean' ? row.streak + 1 : 0;
  const interval = [1, 3, 7, 14, 30][Math.min(4, streak)];
  return {
    $inc: { ...inc, sessions: 1 },
    $set: { firstPractice: row.firstPractice || (row.sessions ? row.history?.[0]?.at : now), lastAt: now, streak, due: new Date(now.getTime() + interval * day), misses: 0, hinted: false },
    $push: { history: { $each: [{ outcome, at: now }], $slice: -20 } },
  };
}

// At most 20 rows can contribute to the most recent 20 attempts.
function progress(studies) {
  const rounds = studies.flatMap(s => s.history.map(h => ({ ...h, theme: s.puzzle.theme })))
    .sort((a, b) => b.at - a.at).slice(0, 20);
  function stats(group) {
    return { clean: group.filter(r => r.outcome === 'clean').length, total: group.length };
  }
  const weak = new Map();
  for (const round of rounds) {
    if (round.outcome !== 'clean') weak.set(round.theme, (weak.get(round.theme) || 0) + 1);
  }
  const focus = [...weak].sort((a,b) => b[1] - a[1])[0];
  return { recent: stats(rounds.slice(0, 10)), previous: stats(rounds.slice(10)),
    focus: focus ? { theme: focus[0], count: focus[1] } : null };
}

module.exports = { card, lesson, matches, update, progress };
