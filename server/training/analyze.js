const { Chess } = require('chess.js');

const engine = 'Stockfish 18 Lite';
const scanNodes = 1800;
const confirmNodes = 10000;
const maxTurns = 40;

// Use the last complete pair at a single depth. A search stopped by the
// node budget often ends with a partial iteration and a bound, not a score.
function parseLines(output, count) {
  const depths = new Map();
  for (const line of output) {
    const hit = /^info depth (\d+) .*multipv (\d+) score (cp|mate) (-?\d+) nodes \d+ .* pv (.+)$/.exec(line);
    if (!hit) continue;
    const [, depth, rank, unit, value, pv] = hit;
    if (!depths.has(depth)) depths.set(depth, new Map());
    depths.get(depth).set(+rank, { unit, value: +value, moves: pv.trim().split(/\s+/) });
  }
  for (const row of [...depths.values()].reverse()) {
    if (row.has(1) && (count === 1 || row.has(2))) return [row.get(1), row.get(2)];
  }
  return [];
}

async function stockfish() {
  const file = require.resolve('stockfish/src/stockfish-18-lite-single.js');
  const output = [];
  const sf = await require(file)()({
    locateFile: () => file.replace(/\.js$/, '.wasm'),
    listener: line => { if (line.startsWith('info depth ')) output.push(line); },
  });
  const send = command => sf.ccall('command', 'void', ['string'], [command], { async: command.startsWith('go ') });
  send('uci');
  // Wait for Asyncify to unwind before touching the next position.
  return async (fen, nodes, played) => {
    const count = played ? 1 : 2;
    send('ucinewgame');
    send('setoption name MultiPV value ' + count);
    send('position fen ' + fen);
    output.length = 0;
    await send('go nodes ' + nodes + (played ? ' searchmoves ' + played : ''));
    return parseLines(output, count);
  };
}

function variation(fen, moves) {
  const position = new Chess(fen);
  return moves.slice(0, 6).map(uci => {
    const move = position.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    if (move.lan !== uci) throw Error('Invalid engine line');
    return move.san;
  });
}

function candidate([best, second], played) {
  if (!best || best.moves[0] === played) return false;
  if (best.unit === 'mate') return best.value === 1;
  if (!second || best.value < -100 || second.moves[0] === best.moves[0]) return false;
  return second.unit === 'mate' ? second.value < 0 : best.value - second.value >= 110;
}

async function analyze(pgn, color) {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const turns = chess.history({ verbose: true }).filter(move => move.color === color).slice(-maxTurns);
  const search = await stockfish();
  let puzzle, largest = 0;
  for (const move of turns.reverse()) {
    const fen = move.before;
    const scan = await search(fen, scanNodes);
    if (!candidate(scan, move.lan)) continue;
    const confirmed = await search(fen, confirmNodes);
    if (!candidate(confirmed, move.lan)) continue;
    const [best] = confirmed;
    const [played] = await search(fen, confirmNodes, move.lan);
    if (!played || played.moves[0] !== move.lan) continue;
    const line = variation(fen, best.moves);
    const mate = line[0].endsWith('#');
    if (best.unit === 'mate' && !mate) continue;
    if (mate && move.san.endsWith('#')) continue;
    if (!mate && (played.unit !== 'cp' || best.value - played.value < 160)) continue;
    const loss = mate ? Infinity : best.value - played.value;
    if (loss <= largest) continue;
    const { unit, value } = best;
    largest = loss;
    puzzle = {
      fen, color, turn: Number(fen.split(' ')[5]), mate, answer: best.moves[0],
      line, original: variation(fen, played.moves), perspective: color === 'w' ? 'White' : 'Black',
      best: { unit, value }, played: { unit: played.unit, value: played.value },
      theme: mate ? 'Missed mate' : line[0].includes('x') ? 'Capture' :
        line[0].includes('+') ? 'Check' : 'Quiet move',
    };
    if (mate) break;
  }
  return { engine, scanNodes, confirmNodes, turns: turns.length, puzzle };
}

module.exports = { analyze, candidate, parseLines, variation };
