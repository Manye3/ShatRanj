const { Chess } = require('chess.js');
const { calculateElo } = require('../utils/elo');

const CONTROLS = new Map([['1+0', [60000, 0]], ['3+2', [180000, 2000]], ['10+0', [600000, 0]]]);
const GRACE = 15000;
const WAIT = 10 * 60000;
const REMATCH = 5 * 60000;
const other = color => color === 'w' ? 'b' : 'w';
const win = color => color === 'w' ? 'white_win' : 'black_win';

class RuleError extends Error {}
function requireRule(condition, message) {
  if (!condition) throw new RuleError(message);
}

function player(user) {
  return { id: user.id, username: user.username, rating: user.rating };
}

function newRound(id, round, timeControl, white, now, black = null) {
  requireRule(CONTROLS.has(timeControl), 'Unknown time control');
  const [base, increment] = CONTROLS.get(timeControl);
  return {
    id, round, roundNumber: 0, timeControl, increment, players: { w: player(white), b: black && player(black) },
    phase: black ? 'active' : 'waiting', turn: 'w', clock: { w: base, b: base },
    since: now, created: now, revision: 0, expires: black ? null : now + WAIT,
    offline: { w: null, b: null }, draw: null, votes: [], end: null,
    pgn: '', fen: new Chess().fen(), last: null, ply: 0,
  };
}

function colorOf(room, id) {
  return room.players.w.id === id ? 'w' : room.players.b?.id === id ? 'b' : null;
}

function position(room) {
  const chess = new Chess();
  if (room.pgn) chess.loadPgn(room.pgn);
  return chess;
}

function clocks(room, now) {
  const times = { ...room.clock };
  if (room.phase === 'active') {
    times[room.turn] = Math.max(0, times[room.turn] - Math.max(0, now - room.since));
  }
  return times;
}

function finish(room, result, termination, now, chess = position(room)) {
  const { w, b } = room.players;
  const { whiteNew, blackNew, whiteDelta, blackDelta } = calculateElo(w.rating, b.rating, result);
  const date = new Date(room.created).toISOString().slice(0, 10).replaceAll('-', '.');
  for (const [tag, value] of Object.entries({
    Event: 'ShatRanj rated game', Site: 'ShatRanj', Date: date, Round: '1',
    White: w.username, Black: b.username, WhiteElo: String(w.rating), BlackElo: String(b.rating),
    TimeControl: room.timeControl.replace(/^\d+/, m => String(Number(m) * 60)),
    Result: result === 'draw' ? '1/2-1/2' : result === 'white_win' ? '1-0' : '0-1',
  })) chess.setHeader(tag, value.replace(/["\\\r\n]/g, ''));
  room.clock = clocks(room, now);
  room.pgn = chess.pgn();
  room.phase = 'settling';
  room.draw = null;
  room.end = {
    result, termination, moves: room.ply, whiteNewRating: whiteNew, blackNewRating: blackNew,
    whiteRatingDelta: whiteDelta, blackRatingDelta: blackDelta, finishedAt: now,
  };
}

// Evaluate all deadlines in timestamp order before accepting any event, even a reconnect.
function expire(room, now) {
  if (room.phase !== 'active') return false;
  const flag = room.since + room.clock[room.turn];
  const gone = Math.min(room.offline.w ?? Infinity, room.offline.b ?? Infinity);
  if (now < Math.min(flag, gone)) return false;
  if (flag <= gone) {
    const winner = other(room.turn);
    const board = position(room);
    const bareKing = !board.board().flat().some(p => p?.color === winner && p.type !== 'k');
    finish(room, bareKing || board.isInsufficientMaterial() ? 'draw' : win(winner), 'timeout', flag, board);
  } else {
    const loser = room.offline.w === gone ? 'w' : 'b';
    finish(room, room.offline.w === room.offline.b ? 'draw' : win(other(loser)), 'abandonment', gone);
  }
  return true;
}

// Rooms often share opening positions. Only these two tests depend solely on
// the position. In particular, equal FENs do not imply equal repetition counts.
const endings = new Map();
function drawReason(chess, fen) {
  let position = endings.get(fen);
  if (!position) {
    position = { stale: chess.isStalemate(), insufficient: chess.isInsufficientMaterial() };
    if (endings.size >= 2048) endings.delete(endings.keys().next().value);
    endings.set(fen, position);
  }
  if (position.stale) return 'stalemate';
  if (chess.isThreefoldRepetition()) return 'threefold_repetition';
  if (position.insufficient) return 'insufficient_material';
  if (chess.isDrawByFiftyMoves()) return 'fifty_move_rule';
}

function move(room, color, input, now, chess) {
  requireRule(room.turn === color, 'Not your turn');
  requireRule(input && typeof input === 'object' && typeof input.from === 'string' &&
    typeof input.to === 'string' && /^[a-h][1-8]$/.test(input.from) &&
    /^[a-h][1-8]$/.test(input.to) && (input.promotion === undefined || ['q','r','b','n'].includes(input.promotion)), 'Invalid move');
  let action;
  if (input.promotion !== undefined) {
    requireRule(chess.get(input.from)?.type === 'p' && /[18]$/.test(input.to), 'Invalid promotion');
  }
  try {
    action = chess.move({ from: input.from, to: input.to, promotion: input.promotion });
  } catch { throw new RuleError('Invalid move'); }

  room.clock = clocks(room, now);
  room.clock[color] += room.increment;
  room.since = now;
  room.turn = chess.turn();
  room.draw = null;
  room.ply++;
  room.fen = action.after;
  room.last = { from: action.from, to: action.to, san: action.san };
  // Record the SAN already computed by chess.js. Exporting the whole game
  // here would replay every preceding move on every turn.
  const prefix = color === 'w' ? Math.ceil(room.ply / 2) + '. ' : '';
  room.pgn += (room.pgn ? ' ' : '') + prefix + action.san;
  if (action.san.endsWith('#')) finish(room, win(color), 'checkmate', now, chess);
  else {
    const reason = drawReason(chess, room.fen);
    if (reason) finish(room, 'draw', reason, now, chess);
  }
}

function play(room, color, event, data, now, chess) {
  requireRule(room.phase === 'active', 'This game is not active');
  if (expire(room, now)) return;
  switch (event) {
    case 'makeMove':
      move(room, color, data.move, now, chess);
      break;
    case 'resign':
      finish(room, win(other(color)), 'resignation', now);
      break;
    case 'offerDraw':
      requireRule(!room.draw, 'A draw offer is already pending');
      room.draw = color;
      break;
    case 'withdrawDraw':
      requireRule(room.draw === color, 'No current draw offer');
      room.draw = null;
      break;
    case 'acceptDraw':
    case 'declineDraw':
      requireRule(room.draw === other(color), 'No current draw offer');
      if (event === 'acceptDraw') finish(room, 'draw', 'draw_agreement', now);
      else room.draw = null;
      break;
    default: throw new RuleError('Unsupported game action');
  }
}

function snapshot(room, now, full = true) {
  const info = p => p && ({ username: p.username, rating: p.rating });
  const times = clocks(room, now);
  return {
    roomId: room.id, round: room.round, roundNumber: room.roundNumber ?? 0, revision: room.revision, phase: room.phase,
    expiresIn: remaining(room.expires, now),
    white: info(room.players.w), black: info(room.players.b), timeControl: room.timeControl,
    turn: room.turn, whiteTimeMs: times.w, blackTimeMs: times.b, draw: room.draw,
    rematch: room.votes, fen: room.fen, ply: room.ply, last: room.last,
    offline: { w: remaining(room.offline.w, now), b: remaining(room.offline.b, now) },
    ...(full && { pgn: room.pgn }), end: room.phase === 'finished' ? room.end : null,
  };
}
function remaining(deadline, now) {
  return deadline === null ? null : Math.max(0, deadline - now);
}

module.exports = { RuleError, requireRule, GRACE, REMATCH, newRound, colorOf, clocks, expire, play, position, snapshot };
