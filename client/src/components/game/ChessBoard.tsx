import { memo, useState, useMemo, useRef, useEffect } from 'react'
import { Chessboard } from 'react-chessboard'
import { Chess, type Square } from 'chess.js'

interface Props {
  fen: string
  playerColor: 'w' | 'b' | null
  onMoveMade: (from: string, to: string, promotion?: string) => void
  lastMove: { from: string; to: string } | null
  isCheck: boolean
  gameOver: boolean
  isPlayerTurn: boolean
}

function ChessBoard({ fen, playerColor, onMoveMade, lastMove, isCheck, gameOver, isPlayerTurn }: Props) {
  const [selectedSq, setSelectedSq] = useState<Square | null>(null)
  const [legalMoves, setLegalMoves] = useState<Square[]>([])
  const [promotion, setPromotion] = useState<{ from: Square; to: Square } | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [entry, setEntry] = useState('')
  const [feedback, setFeedback] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)
  const [boardWidth, setBoardWidth] = useState(480)

  // Responsive board size
  useEffect(() => {
    const update = () => {
      if (containerRef.current) {
        const w = Math.min(containerRef.current.offsetWidth, 560)
        setBoardWidth(w || 280)
      }
    }
    update()
    const observer = new ResizeObserver(update)
    if (containerRef.current) observer.observe(containerRef.current)
    return () => observer.disconnect()
  }, [])

  const chess = useMemo(() => {
    try { return new Chess(fen) } catch { return new Chess() }
  }, [fen])

  // Custom square styles
  const customSquareStyles = useMemo(() => {
    const styles: Record<string, React.CSSProperties> = {}

    // Last move highlight
    if (lastMove) {
      styles[lastMove.from] = { backgroundColor: 'rgba(196,162,86,0.3)' }
      styles[lastMove.to] = { backgroundColor: 'rgba(196,162,86,0.4)' }
    }

    // Check highlight
    if (isCheck) {
      const board = chess.board()
      const turn = chess.turn()
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p = board[r][c]
          if (p && p.type === 'k' && p.color === turn) {
            const sq = 'abcdefgh'[c] + (8 - r)
            styles[sq] = { background: 'radial-gradient(circle, rgba(255,0,0,0.6) 0%, rgba(255,0,0,0) 70%)' }
          }
        }
      }
    }

    // Selected square
    if (selectedSq) {
      styles[selectedSq] = { ...styles[selectedSq], backgroundColor: 'rgba(196,162,86,0.5)' }
    }

    // Legal move dots
    for (const sq of legalMoves) {
      const isOccupied = chess.get(sq)
      styles[sq] = {
        ...styles[sq],
        background: isOccupied
          ? 'radial-gradient(circle, rgba(0,0,0,0.3) 60%, transparent 60%)'
          : 'radial-gradient(circle, rgba(0,0,0,0.25) 25%, transparent 25%)',
        borderRadius: '50%',
      }
    }

    return styles
  }, [fen, lastMove, isCheck, selectedSq, legalMoves, chess])

  useEffect(() => {
    setSelectedSq(null)
    setLegalMoves([])
    setPromotion(null)
    setEntry('')
    setFeedback('')
  }, [fen, gameOver, playerColor])

  useEffect(() => {
    if (promotion) dialog.current?.showModal()
    else dialog.current?.close()
  }, [promotion])

  function submitMove(from: Square, to: Square, promoteTo?: string) {
    if (gameOver || !isPlayerTurn) return false
    setSelectedSq(null)
    setLegalMoves([])
    const moves = chess.moves({ square: from, verbose: true }).filter(m => m.to === to)
    if (!moves.length || (promoteTo && !moves.some(m => m.promotion === promoteTo))) {
      setFeedback('Illegal move. Check the source and destination.')
      return false
    }
    setFeedback('')
    if (moves[0].promotion && !promoteTo) {
      setPromotion({ from, to })
      return false
    }
    setPromotion(null)
    onMoveMade(from, to, promoteTo)
    return true
  }

  function onSquareClick(square: Square) {
    if (gameOver || !isPlayerTurn) return
    if (selectedSq && legalMoves.includes(square)) return submitMove(selectedSq, square)
    const own = square !== selectedSq && chess.get(square)?.color === playerColor
    setSelectedSq(own ? square : null)
    setLegalMoves(own ? chess.moves({ square, verbose: true }).map(m => m.to) : [])
  }

  return (
    <div ref={containerRef} className="w-full max-w-[560px]">
      <Chessboard
        position={fen}
        onSquareClick={onSquareClick}
        onPromotionCheck={() => false}
        onPieceDrop={(from, to) => submitMove(from, to)}
        boardOrientation={playerColor === 'b' ? 'black' : 'white'}
        boardWidth={boardWidth}
        customSquareStyles={customSquareStyles}
        customDarkSquareStyle={{ backgroundColor: '#927057' }}
        customLightSquareStyle={{ backgroundColor: '#ead9bc' }}
        animationDuration={200}
        arePiecesDraggable={isPlayerTurn && !gameOver}
      />
      <dialog ref={dialog} aria-label="Promote pawn" onCancel={() => setPromotion(null)}
        className="m-auto rounded-xl p-5 text-white bg-dark-card backdrop:bg-black/60">
        <h3 className="font-medium mb-3">Promote pawn to</h3>
        <div className="flex flex-wrap gap-3 text-gold">
          {Object.entries({ q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' }).map(([piece, name]) =>
            <button key={piece} onClick={() => promotion && submitMove(promotion.from, promotion.to, piece)}>
              {name}
            </button>)}
          <button onClick={() => setPromotion(null)} className="text-gray-300">Cancel</button>
        </div>
      </dialog>
      {!gameOver && <details className="text-xs text-gray-300 mt-2">
        <summary className="cursor-pointer">Keyboard moves</summary>
        <form className="mt-2 flex flex-wrap gap-3 items-center" onSubmit={event => {
          event.preventDefault()
          const value = entry.trim().toLowerCase()
          if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(value)) return setFeedback('Enter a move like e2e4 or a7a8n.')
          submitMove(value.slice(0, 2) as Square, value.slice(2, 4) as Square, value[4])
        }}>
          <label>Move <input value={entry} onChange={e => setEntry(e.target.value)} maxLength={5}
            autoComplete="off" placeholder="e2e4" className="bg-dark-card px-2 py-1 w-20" /></label>
          <button disabled={!isPlayerTurn} className="text-gold">{isPlayerTurn ? 'Play move' : 'Waiting for opponent'}</button>
          <span role="status">{feedback}</span>
        </form>
      </details>}
    </div>
  )
}

export default memo(ChessBoard)
