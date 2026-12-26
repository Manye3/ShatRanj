const { Chess, SQUARES } = require('chess.js');
const { advice } = require('./insights');
const names = { p:'pawn', n:'knight', b:'bishop', r:'rook', q:'queen', k:'king' };
const values = { p:1, n:3, b:3, r:5, q:9, k:0 };

// Derive the note from the resulting board. Attacks are geometric, so avoid
// promises of material gain, legal recaptures or forced continuations.
function observation(board, move) {
  if (board.isCheckmate()) {
    const [guard] = board.attackers(move.to, move.color);
    return guard ? 'Checkmate. The ' + names[board.get(guard).type] + ' on ' + guard + ' guards ' + move.to + '.'
      : 'Checkmate. No legal reply can stop the check.';
  }
  if (board.isStalemate()) return 'Stalemate. The side to move has no legal move and is not in check.';
  if (move.promotion) return 'The pawn promotes to a ' + names[move.promotion] + ' on ' + move.to + '.';
  if (move.isEnPassant()) return 'En passant removes the pawn on ' + move.to[0] + move.from[1] + '.';
  if (move.isKingsideCastle() || move.isQueensideCastle()) {
    return 'Castling moves the king to ' + move.to + ' and the rook to ' + (move.isKingsideCastle() ? 'f' : 'd') + move.to[1] + '.';
  }
  if (board.isCheck()) {
    const replies = board.moves();
    return replies.length === 1 ? 'Check. The only legal reply is ' + replies[0] + '.' :
      'Check. Compare the ' + replies.length + ' legal replies.';
  }
  if (move.captured) return 'The ' + names[move.piece] + ' captures a ' + names[move.captured] + ' on ' + move.to + '.';
  const targets = SQUARES.filter(sq => {
    const target = board.get(sq);
    return target && target.color !== move.color && board.attackers(sq, move.color).includes(move.to);
  }).sort((a,b) => values[board.get(b).type] - values[board.get(a).type]);
  if (targets.length) {
    const sq = targets[0];
    return 'From ' + move.to + ' the ' + names[move.piece] + ' attacks the ' + names[board.get(sq).type] + ' on ' + sq + '.';
  }
  const [guard] = board.attackers(move.to, move.color);
  if (guard) return 'The ' + names[board.get(guard).type] + ' on ' + guard + ' guards ' + move.to + '.';
  return 'The ' + names[move.piece] + ' on ' + move.to + ' has no friendly piece guarding its square.';
}

function notes(fen, line) {
  const board = new Chess(fen);
  return line.map(san => {
    const move = board.move(san);
    return { san:move.san, text:observation(board,move) };
  });
}

function comparison(puzzle, outcome) {
  const line = notes(puzzle.fen, puzzle.line);
  const original = notes(puzzle.fen, puzzle.original);
  const answer = new Chess(puzzle.fen);
  answer.move(line[0].san);
  const difference = puzzle.best.unit === 'cp' && puzzle.played.unit === 'cp'
    ? puzzle.best.value - puzzle.played.value : null;
  const advantage = answer.isCheckmate() ? line[0].san + ' ends the game immediately.' :
    difference === null ? 'Compare both continuations.' :
      'Stockfish favors ' + line[0].san + ' by ' + difference + ' centipawns for ' + puzzle.perspective + '.';
  const reply = original[1] ? ' After ' + original[0].san + ', the engine suggests ' + original[1].san + '. ' + original[1].text : '';
  const theme = puzzle.mate ? 'Mate in one' : puzzle.theme;
  const drill = outcome === 'clean' ? 'Calculate the line from memory next time. ' :
    outcome === 'revealed' ? 'Reset the position and name the idea before replaying it. ' :
      'On your next attempt, try this before using a hint. ';
  return { line, original, summary: advantage + reply, drill: drill + advice[theme] };
}
// The provider ranks these explanations. Only server-generated words can
// reach the lesson, even if a model emits a plausible but false explanation.
function prompts(puzzle) {
  const board = new Chess(puzzle.fen);
  const move = board.move(puzzle.line[0]);
  const fact = observation(board, move);
  const replies = board.moves();
  const ideas = [{
    question: 'What changed after ' + move.san + '?',
    analysis: fact,
  }];
  if (board.isCheckmate()) {
    const side = board.turn() === 'w' ? 'White' : 'Black';
    ideas.push({ question: 'Could the defender answer the check?',
      analysis: side + ' is in check and has no legal move. The king cannot escape, and no capture or block resolves the check.' });
  } else if (replies.length) {
    const reply = puzzle.line[1] && board.move(puzzle.line[1]);
    ideas.push({ question: 'What options does the defender have?',
      analysis: 'After ' + move.san + ' there ' + (replies.length===1 ? 'is one legal reply.' : 'are ' + replies.length + ' legal moves.') +
        (reply ? ' The engine explores ' + reply.san + '. ' + observation(board,reply) : '') });
  }
  const source = new Chess(puzzle.fen);
  const piece = names[move.piece];
  const target = source.get(move.to);
  const detail = move.isEnPassant() ? 'The pawn lands on an empty square and removes the pawn on ' + move.to[0] + move.from[1] + '.' :
    target ? 'It captures the ' + names[target.type] + ' on ' + move.to + '.' :
      move.isKingsideCastle() || move.isQueensideCastle() ? fact :
      'The destination ' + move.to + ' was empty.';
  ideas.push({ question:'Which piece moves and what was on the destination?',
    analysis:'The ' + piece + ' moves from ' + move.from + ' to ' + move.to + '. ' + detail });
  return ideas;
}

module.exports = { observation, notes, comparison, prompts };
