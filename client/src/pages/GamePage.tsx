import { useParams, useNavigate } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { useChessGame } from '@/hooks/useChessGame'
import { getSocket } from '@/lib/socket'
import ChessBoard from '@/components/game/ChessBoard'
import ChessClock from '@/components/game/ChessClock'
import PlayerCard from '@/components/game/PlayerCard'
import MoveHistory from '@/components/game/MoveHistory'
import GameChat from '@/components/game/GameChat'
import GameControls from '@/components/game/GameControls'
import GameOverModal from '@/components/game/GameOverModal'
import VideoChat from '@/components/game/VideoChat'
import { toast } from 'sonner'
import { useState, useEffect } from 'react'

function Countdown({until}: {until:number}) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 500)
    return () => window.clearInterval(timer)
  }, [])
  const left = Math.max(0, Math.ceil((until - now) / 1000))
  return <span className="font-mono" role="timer">{Math.floor(left / 60)}:{String(left % 60).padStart(2,'0')}</span>
}

export default function GamePage() {
  const { roomId } = useParams<{ roomId: string }>()
  const { user, loading } = useAuth()
  const navigate = useNavigate()
  const [tab, setTab] = useState<'moves' | 'chat' | 'video'>('moves')

  useEffect(() => { if (!loading && !user) navigate('/login?room=' + encodeURIComponent(roomId || ''), { replace: true }) }, [user, loading, navigate, roomId])

  const game = useChessGame(roomId || '')

  if (loading || !user || !roomId) return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center">
      <div className="w-8 h-8 border-2 border-gold border-t-transparent rounded-full animate-spin" />
    </div>
  )

  if (game.issue || (!game.connected && !game.round)) return (
    <div className="max-w-md mx-auto text-center py-24 space-y-5">
      <p role="status">{game.issue || 'Connecting to game…'}</p>
      {game.issue && <button className="text-gold mx-4" onClick={game.retry}>Reconnect</button>}
      {game.resume && <button className="text-gold mx-4" onClick={() => navigate('/game/' + game.resume)}>Resume game</button>}
      <button className="text-gold" onClick={() => navigate('/lobby')}>Back to Lobby</button>
    </div>
  )

  if (game.waitingForOpponent) return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4">
      <div className="bg-dark-card border border-dark-border rounded-xl p-8 text-center max-w-md animate-fade-in">
        <div className="w-10 h-10 border-2 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4" />
        <h3 className="text-lg font-semibold mb-2">Waiting for opponent</h3>
        <p className="text-sm text-gray-400 mb-4">Share this code with a friend.</p>
        <div className="bg-dark-bg border border-gold/30 rounded-lg p-3 mb-4">
          <span data-testid="room-code" className="text-gold font-mono text-xl">{roomId}</span>
        </div>
        {game.expiresAt && <p className="text-sm text-gray-300 mb-3">Room expires in <Countdown until={game.expiresAt}/></p>}
        {!game.connected && <p role="status">Reconnecting…</p>}
        <button className="text-gold mr-4 py-2" onClick={async () => {
          try { await navigator.clipboard.writeText(window.location.href); toast.success('Link copied') }
          catch { toast.error('Copy the room code or browser address instead.') }
        }}>Copy Link</button>
        <button onClick={() => navigate('/lobby')}>Cancel room</button>
      </div>
    </div>
  )

  const isWhite = game.playerColor === 'w'
  const myUsername = user.username
  const oppUsername = game.opponent?.username || 'Opponent'
  const oppRating = game.opponent?.rating || 1200

  // Top = opponent (inverted perspective)
  const topColor = isWhite ? 'b' : 'w'
  const bottomColor = isWhite ? 'w' : 'b'
  const topClockMs = isWhite ? game.clocks.blackMs : game.clocks.whiteMs
  const bottomClockMs = isWhite ? game.clocks.whiteMs : game.clocks.blackMs
  const topName = oppUsername
  const bottomName = myUsername
  const topRating = oppRating
  const bottomRating = game.myRating ?? user.rating

  return (
    <div className="min-h-[calc(100vh-4rem)] flex justify-center px-4 py-6">
      <div className="flex flex-col lg:flex-row gap-4 max-w-5xl w-full animate-fade-in">
        {/* Left: Board */}
        <div className="flex flex-col items-center gap-2 flex-1">
          {/* Top player */}
          <div className="w-full max-w-[560px] flex items-center gap-3">
            <div className="flex-1 min-w-0"><PlayerCard username={topName} rating={topRating} color={topColor} isActive={game.turn === topColor} /></div>
            <ChessClock at={game.clocks.at} timeMs={topClockMs} isActive={game.turn === topColor && game.active} />
          </div>

          <ChessBoard
            fen={game.fen}
            playerColor={game.playerColor}
            onMoveMade={game.makeMove}
            lastMove={game.lastMove}
            isCheck={game.isCheck}
            gameOver={!game.active}
            isPlayerTurn={game.turn === game.playerColor}
          />

          {/* Bottom player */}
          <div className="w-full max-w-[560px] flex items-center gap-3">
            <div className="flex-1 min-w-0"><PlayerCard username={bottomName} rating={bottomRating} color={bottomColor} isActive={game.turn === bottomColor} /></div>
            <ChessClock at={game.clocks.at} timeMs={bottomClockMs} isActive={game.turn === bottomColor && game.active} />
          </div>
        </div>

        {/* Right sidebar */}
        <div className="w-full lg:w-80 space-y-3">
          {!game.connected && <p role="status">Reconnecting…</p>}
          {game.settling && <p role="status">Saving result…</p>}
          {game.offlineUntil && game.active && <p>Opponent disconnected. Time to rejoin <Countdown until={game.offlineUntil}/></p>}
          <div className="flex bg-dark-card border border-dark-border rounded-lg p-1">
            {(['moves', 'chat', 'video'] as const).map(t => (
              <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}
                className={`flex-1 py-1.5 rounded text-xs font-medium transition-all capitalize ${
                  tab === t ? 'bg-gold text-black' : 'text-gray-400 hover:text-gray-300'
                }`}>{t}</button>
            ))}
          </div>

          {tab === 'moves' && <MoveHistory moves={game.moveHistory} />}
          {tab === 'chat' && <GameChat messages={game.messages} onSend={game.sendMessage} username={myUsername} />}
          {tab === 'video' && game.active && game.round && <VideoChat key={game.round} socket={getSocket()} roomId={roomId} round={game.round} />}

          <GameControls
            onResign={game.resign}
            onOfferDraw={game.offerDraw}
            onWithdrawDraw={game.withdrawDraw}
            onAcceptDraw={game.acceptDraw}
            onDeclineDraw={game.declineDraw}
            drawOfferedToMe={game.drawOfferedToMe}
            myDrawOffered={game.myDrawOffered}
            gameOver={!game.active}
          />
        </div>
      </div>

      {game.isGameOver && game.gameOverData && game.round && (
        <GameOverModal
          round={game.round}
          data={game.gameOverData}
          playerColor={game.playerColor}
          onRematch={game.requestRematch}
          onBackToLobby={() => navigate('/lobby')}
          rematchOffered={game.rematchOffered}
          waitingForRematch={game.waitingForRematch}
        />
      )}
    </div>
  )
}
