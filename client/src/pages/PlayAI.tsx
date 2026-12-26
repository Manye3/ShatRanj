import { guestSite } from '@/lib/online'
import { useState, useCallback, useEffect, useRef } from 'react'
import { Chess, Move } from 'chess.js'
import ChessBoard from '@/components/game/ChessBoard'
import MoveHistory from '@/components/game/MoveHistory'
import GameChat from '@/components/game/GameChat'
import ReplayPanel from '@/components/game/ReplayPanel'
import catalog from '../../../shared/bots.json'
import { toast } from 'sonner'
import { ChatMessage } from '@/types'
import * as api from '@/lib/api'
import { RotateCcw, Loader2, ChevronLeft, MessageSquare, List } from 'lucide-react'

type Personality = typeof catalog[number]
const levels = ['All levels', 'Beginner', 'Club', 'Advanced', 'Expert']

export default function PlayAI() {
  // Use a ref for the chess instance so history is never lost
  const [initialBoard] = useState(() => new Chess())
  const chessRef = useRef(initialBoard)
  const [fen, setFen] = useState(chessRef.current.fen())
  const [playerColor, setPlayerColor] = useState<'w' | 'b'>('w')
  const [thinking, setThinking] = useState(false)
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null)
  const [gameResult, setGameResult] = useState<string | null>(null)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [sidebarTab, setSidebarTab] = useState<'moves' | 'chat'>('chat')
  const [selectedBot, setSelectedBot] = useState<Personality | null>(null)
  const selectedBotRef = useRef<Personality | null>(null)
  const [personalities, setPersonalities] = useState<Personality[]>(catalog)
  const [gameStarted, setGameStarted] = useState(false)
  const [moveList, setMoveList] = useState<Move[]>([])
  const generation = useRef(0)
  const [difficulty, setDifficulty] = useState(0)
  const [searchError, setSearchError] = useState(false)
  const watchdog = useRef<number>()
  const timer = useRef<number>()
  const search = useRef<Worker | null>(null)
  const cancel = useCallback(() => {
    generation.current++
    window.clearTimeout(watchdog.current)
    window.clearTimeout(timer.current)
    search.current?.terminate()
    search.current = null
  }, [])
  useEffect(() => cancel, [cancel])

  const isPlayerTurn = chessRef.current.turn() === playerColor
  const isCheck = chessRef.current.isCheck()

  // Keep selectedBotRef in sync
  useEffect(() => { selectedBotRef.current = selectedBot }, [selectedBot])

  useEffect(() => {
    if (guestSite) return
    let active = true
    api.getPersonalities().then(data => {
      if (active && Array.isArray(data) && data.length) setPersonalities(data)
    }).catch(() => { /* The bundled catalog also supports local practice. */ })
    return () => { active = false }
  }, [])

  const requestBotChat = useCallback(async (bot: Personality, context: {
    event: string
    playerMove?: string
    aiMove?: string
    fen: string
    moveNumber: number
    capturedPiece?: string
    text?: string
  }) => {
    const game = generation.current
    try {
      const result = guestSite ? {
        mode: 'local',
        message: context.event === 'player_chat' ? 'Live replies are unavailable. I can still play locally.' :
          (await import('../../../server/utils/personalityChat.js')).getMockChat(bot.id, context),
      } : await api.getPersonalityChat(bot.id, context)
      if (game === generation.current && result.message) {
        setChatMessages(prev => [...prev.slice(-99), {
          username: bot.name + (result.mode === 'local' ? ' · Local' : ''),
          text: result.message,
          timestamp: new Date().toISOString(),
        }])
      }
    } catch {
      if (context.text && game === generation.current) toast.error('Chat is unavailable')
    }
  }, [])

  const checkGameEnd = useCallback((g: Chess, bot: Personality, pColor: string) => {
    if (g.isGameOver()) {
      g.setHeader('Event', 'ShatRanj practice')
      g.setHeader('White', pColor === 'w' ? 'You' : bot.name)
      g.setHeader('Black', pColor === 'b' ? 'You' : bot.name)
      g.setHeader('Result', g.isCheckmate() ? g.turn() === 'w' ? '0-1' : '1-0' : '1/2-1/2')
      g.setHeader('Date', new Date().toISOString().slice(0, 10).split('-').join('.'))
      g.setHeader('Site', 'ShatRanj')
      g.setHeader('Round', '1')
    }
    if (g.isCheckmate()) {
      const playerWins = g.turn() !== pColor
      setGameResult(playerWins ? 'You win by checkmate!' : 'AI wins by checkmate')
      requestBotChat(bot, {
        event: playerWins ? 'player_wins' : 'ai_wins',
        fen: g.fen(),
        moveNumber: g.moveNumber(),
      })
    } else if (g.isStalemate()) {
      setGameResult('Stalemate — Draw')
    } else if (g.isDraw()) {
      setGameResult('Draw')
    }
  }, [requestBotChat])

  const aiMove = useCallback((g: Chess, bot: Personality, pColor: string) => {
    if (g.isGameOver()) return
    setThinking(true)
    const worker = new Worker(new URL('../ai/engine.worker.ts', import.meta.url), { type: 'module' })
    search.current = worker
    setSearchError(false)
    function fail() {
      if (search.current !== worker) return
      worker.terminate()
      setThinking(false)
      search.current = null
      window.clearTimeout(watchdog.current)
      setSearchError(true)
    }
    worker.onerror = fail
    watchdog.current = window.setTimeout(fail, 15000)
    worker.onmessage = ({ data: best }: MessageEvent<string | null>) => {
      if (g !== chessRef.current || worker !== search.current) return
      if (!best || !g.moves().includes(best)) return fail()
      window.clearTimeout(watchdog.current)
      worker.terminate()
      search.current = null
      if (best) {
        const result = g.move(best)
        if (result) {
          setLastMove({ from: result.from, to: result.to })
          setFen(g.fen())
          setMoveList(moves => [...moves, result])
          checkGameEnd(g, bot, pColor)

          // Bot commentary on its own move
          const moveNum = g.moveNumber()
          const shouldComment = result.captured || g.isCheck() || moveNum <= 3 || moveNum % 4 === 0
          if (shouldComment && !g.isGameOver()) {
            requestBotChat(bot, {
              event: result.captured ? 'ai_captures' : g.isCheck() ? 'ai_checks' : 'ai_moves',
              aiMove: result.san,
              fen: g.fen(),
              moveNumber: moveNum,
              capturedPiece: result.captured || undefined,
            })
          }
        }
      }
      setThinking(false)
    }
    worker.postMessage({ fen: g.fen(), depth: bot.depth })
  }, [checkGameEnd, requestBotChat])

  const handleMove = useCallback((from: string, to: string, promotion?: string) => {
    const g = chessRef.current
    const bot = selectedBotRef.current
    if (!bot) return
    try {
      const result = g.move({ from, to, promotion })
      if (result) {
        setLastMove({ from, to })
        setFen(g.fen())
        setMoveList(moves => [...moves, result])
        checkGameEnd(g, bot, playerColor)

        // Bot commentary on player's move
        const shouldComment = result.captured || g.isCheck() || g.moveNumber() <= 2
        if (shouldComment && !g.isGameOver()) {
          requestBotChat(bot, {
            event: result.captured ? 'player_captures' : g.isCheck() ? 'player_checks' : 'player_moves',
            playerMove: result.san,
            fen: g.fen(),
            moveNumber: g.moveNumber(),
            capturedPiece: result.captured || undefined,
          })
        }

        if (!g.isGameOver()) {
          aiMove(g, bot, playerColor)
        }
      }
    } catch { /* invalid move */ }
  }, [aiMove, checkGameEnd, playerColor, requestBotChat])

  const startGame = (bot: Personality) => {
    cancel()
    setSearchError(false)
    setSelectedBot(bot)
    selectedBotRef.current = bot
    const g = new Chess()
    chessRef.current = g
    setFen(g.fen())
    setLastMove(null)
    setGameResult(null)
    setChatMessages([])
    setMoveList([])
    setThinking(false)
    setGameStarted(true)
    setSidebarTab('chat')

    // Bot greeting
    requestBotChat(bot, { event: 'game_start', fen: g.fen(), moveNumber: 1 })

    if (playerColor === 'b') {
      timer.current = window.setTimeout(() => aiMove(g, bot, 'b'), 300)
    }
  }

  const reset = () => {
    cancel()
    setSearchError(false)
    const bot = selectedBotRef.current
    if (!bot) return
    const g = new Chess()
    chessRef.current = g
    setFen(g.fen())
    setLastMove(null)
    setGameResult(null)
    setChatMessages([])
    setMoveList([])
    setThinking(false)

    requestBotChat(bot, { event: 'game_start', fen: g.fen(), moveNumber: 1 })
    if (playerColor === 'b') timer.current = window.setTimeout(() => aiMove(g, bot, 'b'), 300)
  }

  const goBackToSelection = () => {
    cancel()
    setSearchError(false)
    setSelectedBot(null)
    selectedBotRef.current = null
    setGameStarted(false)
    setGameResult(null)
    setChatMessages([])
    setMoveList([])
    chessRef.current = new Chess()
    setFen(chessRef.current.fen())
    setLastMove(null)
    setThinking(false)
  }

  const switchColor = () => {
    cancel()
    setSearchError(false)
    setThinking(false)
    const newColor = playerColor === 'w' ? 'b' : 'w'
    setPlayerColor(newColor)
    const bot = selectedBotRef.current
    if (bot) {
      const g = new Chess()
      chessRef.current = g
      setFen(g.fen())
      setLastMove(null)
      setGameResult(null)
      setChatMessages([])
      setMoveList([])
      if (newColor === 'b') timer.current = window.setTimeout(() => aiMove(g, bot, 'b'), 300)
    }
  }

  const handleChatSend = (text: string) => {
    setChatMessages(prev => [...prev.slice(-99), {
      username: 'You',
      text,
      timestamp: new Date().toISOString(),
    }])
    const bot = selectedBotRef.current
    if (bot) {
      requestBotChat(bot, { event: 'player_chat', text, fen: chessRef.current.fen(), moveNumber: chessRef.current.moveNumber() })
    }
  }

  // ── Character Selection Screen ──
  if (!gameStarted) {
    return (
      <div className="min-h-[calc(100vh-4rem)] px-4 py-8 animate-fade-in">
        <div className="max-w-4xl mx-auto">
          <div className="text-center mb-8">
            <h1 className="text-3xl font-bold mb-2">
              <span className="text-gold">♛</span> Choose Your Opponent
            </h1>
            <p className="text-gray-400 text-sm">16 personalities · Four search depths · Ratings are illustrative</p>
            <p className="text-xs text-gray-300 mt-2">{guestSite ? 'Practice runs in your browser. Bot commentary is scripted.' :
              'Online coaching may send move data and bot chat to an AI provider. Keep personal information out of chat.'}</p>
          </div>

          <div className="flex flex-wrap justify-center gap-3 mb-5">
            <button aria-pressed={playerColor === 'w'} onClick={() => setPlayerColor('w')}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${
                playerColor === 'w' ? 'bg-white text-black shadow-lg shadow-white/10' : 'bg-dark-card border border-dark-border text-gray-400 hover:text-white'
              }`}>♔ Play as White</button>
            <button aria-pressed={playerColor === 'b'} onClick={() => setPlayerColor('b')}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${
                playerColor === 'b' ? 'bg-gray-800 text-white shadow-lg shadow-white/5 border border-gray-600' : 'bg-dark-card border border-dark-border text-gray-400 hover:text-white'
              }`}>♚ Play as Black</button>
          </div>

          <div className="flex justify-center flex-wrap gap-2 mb-6" role="group" aria-label="Difficulty">
            {levels.map((name, depth) => <button key={depth} onClick={() => setDifficulty(depth)}
              aria-pressed={depth === difficulty}
              className={'action !px-3 !py-2 ' + (depth === difficulty ? 'text-gold-light !border-gold' : 'text-stone-300')}>{name}</button>)}
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {personalities.filter(bot => !difficulty || difficulty === bot.depth).map(bot =>
              <button key={bot.id} onClick={() => startGame(bot)}
                className="group flex flex-col gap-2 bg-dark-card border border-dark-border rounded-xl p-5 text-left hover:border-gold transition-colors">
                <span className="flex justify-between w-full items-center">
                  <span className="text-3xl" aria-hidden="true">{bot.emoji}</span>
                  <span className="text-sm text-gold-light">{levels[bot.depth]} · {bot.rating}</span>
                </span>
                <strong className="text-lg group-hover:text-gold-light">{bot.name}</strong>
                <span className="text-sm text-stone-300">{bot.title}{bot.id === 'coach' && ' · Recommended'}</span>
                <span className="text-sm text-stone-400 leading-relaxed">{bot.description}</span>
              </button>)}
          </div>
        </div>
      </div>
    )
  }

  // ── Game Screen ──
  return (
    <div className="min-h-[calc(100vh-4rem)] flex justify-center px-4 py-6">
      <div className="flex flex-col lg:flex-row gap-4 max-w-5xl w-full animate-fade-in">
        {/* Board column */}
        <div className="flex flex-col items-center min-w-0 gap-3 flex-1">
          <div className="w-full max-w-[560px] flex items-center gap-2 px-3 py-2 bg-dark-card border border-dark-border rounded-lg">
            <span className="text-xl">{selectedBot?.emoji}</span>
            <div className="flex-1 min-w-0">
              <span className="text-sm font-medium">{selectedBot?.name}</span>
              <span className="text-xs text-gray-400 block">{selectedBot?.title}</span>
            </div>
            <span className="text-xs font-mono text-gold">{selectedBot?.rating}</span>
            {thinking && <Loader2 size={14} className="text-gold animate-spin ml-1" />}
          </div>

          {gameResult ? <div className="w-full max-w-[560px]">
            <ReplayPanel compact pgn={chessRef.current.pgn()} initial={moveList.length}/>
          </div> : <ChessBoard
            fen={fen}
            playerColor={playerColor}
            onMoveMade={handleMove}
            lastMove={lastMove}
            isCheck={isCheck}
            gameOver={false}
            isPlayerTurn={isPlayerTurn && !thinking}
          />}

          <div className="w-full max-w-[560px] flex items-center gap-2 px-3 py-2 bg-dark-card border border-gold/30 rounded-lg">
            <span className="text-lg">♔</span>
            <span className="text-sm font-medium">You</span>
            <span className="text-xs text-gray-400 ml-auto">Playing as {playerColor === 'w' ? 'White' : 'Black'}</span>
          </div>
        </div>

        {/* Sidebar */}
        <div className="w-full lg:w-80 space-y-3">
          {searchError && selectedBot && <div role="alert">Bot search stopped.
            <button className="action" onClick={() => aiMove(chessRef.current, selectedBot, playerColor)}>Retry search</button></div>}
          {gameResult && (
            <div className="bg-gold/10 border border-gold/30 rounded-lg p-4 text-center animate-fade-in">
              <p className="text-gold font-semibold">{gameResult}</p>
            </div>
          )}

          <div className="flex gap-1 bg-dark-card border border-dark-border rounded-lg p-1">
            <button aria-pressed={sidebarTab === 'chat'} onClick={() => setSidebarTab('chat')}
              className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded text-xs font-medium transition-all ${
                sidebarTab === 'chat' ? 'bg-gold/15 text-gold' : 'text-gray-400 hover:text-gray-300'
              }`}><MessageSquare size={12} /> Chat</button>
            <button aria-pressed={sidebarTab === 'moves'} onClick={() => setSidebarTab('moves')}
              className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded text-xs font-medium transition-all ${
                sidebarTab === 'moves' ? 'bg-gold/15 text-gold' : 'text-gray-400 hover:text-gray-300'
              }`}><List size={12} /> Moves</button>
          </div>

          {sidebarTab === 'chat' ? (
            <GameChat messages={chatMessages} onSend={handleChatSend} username="You" />
          ) : (
            <div className="space-y-2">
              <MoveHistory moves={moveList} />
            </div>
          )}

          <div className="flex gap-2">
            <button onClick={reset}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-dark-card border border-dark-border rounded-lg text-sm text-gray-400 hover:text-gold hover:border-gold/30 transition-all">
              <RotateCcw size={14} /> New Game
            </button>
            <button onClick={switchColor}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-dark-card border border-dark-border rounded-lg text-sm text-gray-400 hover:text-gold hover:border-gold/30 transition-all">
              {playerColor === 'w' ? '♚' : '♔'} Switch Color
            </button>
          </div>
          <button onClick={goBackToSelection}
            className="w-full flex items-center justify-center gap-1.5 py-2 bg-dark-card border border-dark-border rounded-lg text-sm text-gray-400 hover:text-gold hover:border-gold/30 transition-all">
            <ChevronLeft size={14} /> Choose Another Bot
          </button>
        </div>
      </div>
    </div>
  )
}
