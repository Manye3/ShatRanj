import { useMemo, useState } from 'react'
import { Chess } from 'chess.js'
import ChessBoard from './ChessBoard'

type Props = { fen: string; solution: string; close: () => void }

export default function MateChallenge({ fen, solution, close }: Props) {
  const [solved, setSolved] = useState('')
  const [note, setNote] = useState('')
  const game = useMemo(() => new Chess(fen), [fen])
  const color = game.turn()

  function tryMove(from: string, to: string, promotion?: string) {
    const test = new Chess(fen)
    const move = test.move({from,to,promotion})
    if (test.isCheckmate()) {
      setSolved(test.fen())
      setNote('Checkmate! ' + move.san + ' ends the game.')
    } else {
      const escape = test.moves()[0]
      setNote(escape ? 'The opponent can reply ' + escape + '. Try another move.' : 'That move draws the game. Try again.')
    }
  }

  return <section className="max-w-[560px] mx-auto space-y-3" aria-label="Checkmate challenge">
    <h2 className="text-xl font-medium">{color === 'w' ? 'White' : 'Black'} to move · Mate in one</h2>
    <p className="text-sm text-gray-300">Play the finishing move from this game. Any legal checkmate counts.</p>
    <ChessBoard fen={solved || fen} onMoveMade={tryMove} gameOver={Boolean(solved)}
      playerColor={color} isPlayerTurn={!solved} lastMove={null} isCheck={Boolean(solved) || game.isCheck()} />
    <p role="status" className="text-gold-light">{note}</p>
    <div className="flex gap-2 flex-wrap">
      <button className="action primary" onClick={close}>Back to replay</button>
      {!solved && <button className="action" onClick={() => setNote('The game ended with ' + solution)}>Show answer</button>}
    </div>
  </section>
}
