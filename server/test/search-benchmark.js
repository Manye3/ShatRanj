const assert = require('node:assert/strict')
const { performance } = require('node:perf_hooks')
const { Chess } = require('chess.js')
const { searchPosition } = require('../../shared/engine.mts')

const cases = [
  ['Initial', ''],
  ['King pawn', 'e4'],
  ['Queen gambit', 'd4 d5 c4 e6 Nc3 Nf6'],
  ['Italian', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4'],
  ['Spanish', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O'],
  ['Sicilian', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3'],
  ['Mate threat', 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4'],
  ['Rook ending', '8/4k3/7p/1R1p4/8/5P2/4K1P1/6r1 w - - 5 46'],
  ['En passant', '4k3/7p/8/3pP3/8/8/6P1/4K3 w - d6 0 31'],
  ['Promotion', '8/P7/4k3/8/3K4/8/7p/8 b - - 0 46'],
  ['Draw clock', '5rk1/8/8/4N3/8/8/1K6/R7 w - - 97 50'],
  ['Castling', 'r3k2r/ppp2ppp/2n5/8/8/2N5/PPP2PPP/R3K2R b KQkq - 2 18'],
]
function position(line) {
  if (line.includes('/')) return line
  const game = new Chess()
  if (line) for (const san of line.split(' ')) game.move(san)
  return game.fen()
}

function run(fen, enabled) {
  const game = new Chess(fen)
  const cpu = process.cpuUsage()
  const start = performance.now()
  const result = searchPosition(game, 4, enabled)
  const ms = performance.now() - start
  const used = process.cpuUsage(cpu)
  assert.equal(game.fen(), fen)
  assert.equal(game.history().length, 0)
  assert.ok(game.moves().includes(result.move))
  return { ...result, ms: +ms.toFixed(2), cpuMs: (used.user + used.system) / 1000 }
}

function benchmark(rounds) {
  const reductions = []
  const totals = { off: 0, on: 0, nodesOff: 0, nodesOn: 0, hits: 0, faster: 0 }
  const boards = cases.map(([name, line]) => [name, position(line)])
  // Warm both paths before collecting paired samples. Reverse the order on
  // alternating boards and rounds to spread JIT, thermal and scheduling costs.
  const warmup = boards.find(([name]) => name === 'En passant')[1]
  run(warmup, false)
  run(warmup, true)
  for (let round = 1; round <= rounds; round++) {
    for (const [index, [name, fen]] of boards.entries()) {
      const first = (round + index) % 2 === 0
      const a = run(fen, first)
      const b = run(fen, !first)
      const [on, off] = first ? [a, b] : [b, a]
      assert.equal(on.move, off.move, name)
      assert.equal(on.score, off.score, name)
      assert.ok(on.nodes <= off.nodes, name)
      reductions.push(100 * (1 - on.ms / off.ms))
      totals.off += off.ms
      totals.on += on.ms
      totals.nodesOff += off.nodes
      totals.nodesOn += on.nodes
      totals.hits += on.hits
      totals.faster += Number(on.ms < off.ms)
      console.log(JSON.stringify({round, name, first: first ? 'on' : 'off', off, on}))
    }
  }
  assert.ok(totals.hits > 0, 'The table was never used')
  reductions.sort((a, b) => a - b)
  const middle = Math.floor(reductions.length / 2)
  const median = reductions.length % 2 ? reductions[middle] : (reductions[middle - 1] + reductions[middle]) / 2
  console.log(JSON.stringify({
    pairs: reductions.length, ...totals,
    off: +totals.off.toFixed(2), on: +totals.on.toFixed(2),
    medianPairedReductionPercent: +median.toFixed(2),
    elapsedReductionPercent: +(100 * (1 - totals.on / totals.off)).toFixed(2),
    nodeReductionPercent: +(100 * (1 - totals.nodesOn / totals.nodesOff)).toFixed(2),
  }))
}

if (require.main === module) {
  const rounds = Number(process.argv[2] ?? 2)
  if (!Number.isSafeInteger(rounds) || rounds < 1) throw Error('Expected a positive number of rounds')
  benchmark(rounds)
}

module.exports = { cases, position }
