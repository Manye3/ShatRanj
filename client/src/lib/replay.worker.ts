import { Chess } from 'chess.js'
import { evaluateBoard } from '../../../shared/engine.mts'

export type Turn = {
  label: string; fen: string; from: string; to: string; score: number; mate: boolean
}
export type Replay = { turns: Turn[]; start: string; title: string; result: string; movesOnly: string }

self.onmessage = ({ data }: MessageEvent<string>) => {
  try {
    const game = new Chess()
    game.loadPgn(data.replace(/^\uFEFF/, '').trim())
    const moves = game.history({ verbose: true })
    const start = moves[0]?.before ?? game.fen()
    const headers = game.getHeaders()
    if (!moves.length && !headers.FEN && !['0-1', '1-0', '1/2-1/2'].includes(headers.Result ?? '')) throw Error()
    const copy = new Chess(start)
    const turns = moves.map(move => {
      const label = copy.moveNumber() + (move.color === 'w' ? '.' : '...') + move.san
      copy.move(move.san)
      if (copy.fen() !== move.after) throw Error()
      return { label, fen: move.after, from: move.from, to: move.to, score: evaluateBoard(copy), mate: copy.isCheckmate() }
    })
    const pair = headers.White && headers.Black && headers.White !== '?' && headers.Black !== '?'
    const result = game.isCheckmate() ? game.turn() === 'b' ? '1-0' : '0-1' :
      game.isDraw() ? '1/2-1/2' : headers.Result || '*'
    const title = pair ? headers.White + ' vs ' + headers.Black : 'Imported game'
    // Only the validated main line and initial position go to the API.
    self.postMessage({ start, turns, result, title, movesOnly: copy.pgn() } satisfies Replay)
  } catch { self.postMessage(null) }
}
