import { Chess } from 'chess.js'
import { computeBestMove } from '../../../shared/engine.mts'

self.onmessage = ({ data }: MessageEvent<{ fen: string; depth: number }>) => {
  self.postMessage(computeBestMove(new Chess(data.fen), data.depth))
}
