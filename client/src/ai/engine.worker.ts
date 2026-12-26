import { Chess } from 'chess.js'
import { computeBestMove } from './minimax'

self.onmessage = ({ data }: MessageEvent<{ fen: string; depth: number }>) => {
  self.postMessage(computeBestMove(new Chess(data.fen), data.depth))
}
