import { Chess } from 'chess.js'
import { evaluateBoard } from '../../../shared/engine.mts'
import { observation } from '../../../server/training/coach.js'
import { retriever } from '../../../server/utils/vectorDb.js'
import type { explainMove } from './api'
import type { Replay } from './replay.worker'

const notes = retriever(null)

// The replay worker has already validated every position. Evaluate just the
// selected move, including arbitrary starting positions, without uploading a PGN.
export async function explainLocally(game: Replay, index: number, question: string): ReturnType<typeof explainMove> {
  const turn = game.turns[index]
  const before = new Chess(index ? game.turns[index - 1].fen : game.start)
  const initial = evaluateBoard(before)
  const move = before.move(turn.label.replace(/^\d+\.+/, ''))
  if (before.fen() !== turn.fen) throw Error('Position mismatch')
  const opening = !question && index < 12 && game.start === new Chess().fen()
    ? game.turns.slice(0, index + 1).map(t => t.label.replace(/^\d+\.+/, '')).join(' ') : ''
  const result = await notes(question, undefined, { movesOnly: !question, opening: question ? undefined : opening })
  const fact = turn.label + ' · ' + turn.from + ' → ' + turn.to
  const score = turn.mate ? 'Checkmate.' :
    'Static evaluation for White changed from ' + initial + ' to ' + turn.score + ' centipawns.'
  return {
    mode: 'local', reason: 'offline', moveIndex: index, fen: turn.fen, fact,
    analysis: fact + '. ' + score, observation: observation(before, move),
    references: result.docs.slice(0, 1),
  }
}
