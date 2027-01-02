import type { Chess } from 'chess.js'

const PIECE_VALUE: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 }

const PST: Record<string, number[]> = {
  p: [
    0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10,
    5,5,10,25,25,10,5,5, 0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5,
    5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0,
  ],
  n: [
    -50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40,
    -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30,
    -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30,
    -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50,
  ],
  b: [
    -20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10,
    -10,0,10,10,10,10,0,-10, -10,5,5,10,10,5,5,-10,
    -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10,
    -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20,
  ],
  r: [
    0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5,
    -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5,
    -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5,
    -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0,
  ],
  q: [
    -20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10,
    -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5,
    0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10,
    -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20,
  ],
  k: [
    -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
    -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10,
    20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20,
  ],
}

export function evaluateBoard(chess: Chess): number {
  if (chess.isCheckmate()) return chess.turn() === 'w' ? -99999 : 99999
  if (chess.isDraw()) return 0

  let score = 0
  const board = chess.board()
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const piece = board[row][col]
      if (!piece) continue
      const val = PIECE_VALUE[piece.type] || 0
      const idx = piece.color === 'w' ? row * 8 + col : (7 - row) * 8 + col
      const pos = PST[piece.type]?.[idx] || 0
      score += piece.color === 'w' ? val + pos : -(val + pos)
    }
  }
  return score
}

type Result = { score: number; move: string | null }
type Entry = Result & { bound: 'exact' | 'lower' | 'upper' }
type Search = {
  table?: Map<string, Entry>
  keepClock: boolean
  nodes: number
  hits: number
  expired?: () => boolean
}

const MAX_ENTRIES = 4096
const interrupted = Symbol('search interrupted')

function minimax(chess: Chess, depth: number, alpha: number, beta: number, search: Search, fen = ''): Result {
  if (search.expired && search.nodes % 16 === 0 && search.expired()) throw interrupted
  search.nodes++
  if (depth === 0) return { score: evaluateBoard(chess), move: null }

  // The earliest two move orders can converge is ply three. At our maximum
  // depth of four, that leaves exactly one ply of non-leaf work to reuse.
  const table = depth === 1 ? search.table : undefined
  let key = ''
  if (table) {
    // chess.js already produced this FEN. Retain the clock when a fifty-move
    // draw is reachable, otherwise only the first four fields affect play.
    key = search.keepClock ? fen : fen.slice(0, fen.lastIndexOf(' ', fen.lastIndexOf(' ') - 1))
    const cached = table.get(key)
    if (cached && (cached.bound === 'exact' ||
        (cached.bound === 'lower' && cached.score >= beta) ||
        (cached.bound === 'upper' && cached.score <= alpha))) {
      search.hits++
      return cached
    }
  }
  if (chess.isGameOver()) return { score: evaluateBoard(chess), move: null }

  const moves = chess.moves()
  moves.sort((a, b) => {
    const sc = (m: string) => (m.includes('x') ? 2 : 0) + (m.includes('+') ? 1 : 0)
    return sc(b) - sc(a)
  })

  const maximizing = chess.turn() === 'w'
  const startAlpha = alpha
  const startBeta = beta
  let bestMove = moves[0]
  let best = maximizing ? -Infinity : Infinity
  for (const move of moves) {
    const played = chess.move(move)
    let score: number
    try {
      score = minimax(chess, depth - 1, alpha, beta, search, played.after).score
    } finally {
      chess.undo()
    }
    if (maximizing ? score > best : score < best) {
      best = score
      bestMove = move
    }
    if (maximizing) alpha = Math.max(alpha, best)
    else beta = Math.min(beta, best)
    if (beta <= alpha) break
  }
  if (table && table.size < MAX_ENTRIES) {
    // A cutoff proves a bound, not necessarily the true minimax value.
    const bound = best <= startAlpha ? 'upper' : best >= startBeta ? 'lower' : 'exact'
    table.set(key, { score: best, move: bestMove, bound })
  }
  return { score: best, move: bestMove }
}

// Both workers start from a FEN. With no earlier history a threefold draw
// cannot occur in four plies. For callers with history, search every line.
function searchAtDepth(chess: Chess, depth: number, useTable: boolean, expired?: () => boolean) {
  if (!Number.isInteger(depth) || depth < 1 || depth > 4) throw new RangeError('Invalid search depth')
  const cacheable = useTable && depth === 4 && chess.history().length === 0
  const search: Search = {
    table: cacheable ? new Map() : undefined,
    keepClock: cacheable && Number(chess.fen().split(' ')[4]) + depth >= 100,
    nodes: 0, hits: 0, expired,
  }
  const result = minimax(chess, depth, -Infinity, Infinity, search)
  return { ...result, nodes: search.nodes, hits: search.hits, entries: search.table?.size ?? 0 }
}

export function searchPosition(chess: Chess, depth: number, useTable = true) {
  return searchAtDepth(chess, depth, useTable)
}

// The HTTP worker has a hard deadline. Finish one full ply before checking
// the budget and never compare a partial root with fully evaluated moves.
export function searchWithDeadline(chess: Chess, level: number, expired: () => boolean) {
  if (!Number.isInteger(level) || level < 1 || level > 4) throw new RangeError('Invalid search depth')
  let depth = 1
  let best = searchPosition(chess, depth)
  while (best.move && depth < level) {
    try {
      best = searchAtDepth(chess, depth + 1, true, expired)
      depth++
    } catch (error) {
      if (error !== interrupted) throw error
      break
    }
  }
  return { move: best.move, depth, limited: depth < level }
}

export function computeBestMove(chess: Chess, level = 2, random = Math.random): string | null {
  const depth = ({ 1: 1, 2: 2, 3: 3, 4: 4 } as Record<number, 1 | 2 | 3 | 4>)[level] || 2
  if (chess.isGameOver()) return null

  // For very low-level bots, occasionally make random moves (simulates blunders)
  if (level <= 1 && random() < 0.3) {
    const moves = chess.moves()
    if (moves.length > 0) return moves[Math.floor(random() * moves.length)]
  }

  const result = searchPosition(chess, depth)
  return result.move
}

