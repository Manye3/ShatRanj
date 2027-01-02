import { useState, useEffect, useCallback, useRef } from 'react'
import { Chess, type Move } from 'chess.js'
import { toast } from 'sonner'
import { ensureAwake } from '@/lib/availability'
import { getSocket, request } from '@/lib/socket'
import { useAuth } from '@/context/AuthContext'
import type { GameOverData, ChatMessage } from '@/types'

type Color = 'w' | 'b'
type Player = { username: string; rating: number }
type Scope = { roomId: string; round: string }
type Tick = Scope & { revision: number; whiteTimeMs: number; blackTimeMs: number }
type Frame = Tick & {
  roundNumber: number
  color: Color; turn: Color; white: Player; black: Player | null
  phase: 'waiting' | 'active' | 'settling' | 'finished'
  fen: string; pgn?: string; ply: number; last: { from: string; to: string; san: string } | null
  draw: Color | null; rematch: Color[]; end: GameOverData | null
  expiresIn: number | null; offline: Record<Color, number | null>
}
type Clock = Tick & { at: number }

export function useChessGame(roomId: string) {
  const { user, refresh } = useAuth()
  const [frame, setFrame] = useState<Frame | null>(null)
  const current = useRef<Frame | null>(null)
  const [moveHistory, setMoveHistory] = useState<Move[]>([])
  const [isCheck, setCheck] = useState(false)
  const [clock, setClock] = useState<Clock | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [issue, setIssue] = useState('')
  const [receivedAt, setReceivedAt] = useState(0)
  const [connected, setConnected] = useState(false)
  const [retry, setRetry] = useState(0)
  const [resume, setResume] = useState('')
  const active = frame?.phase === 'active'
  const userId = user?.id

  useEffect(() => {
    if (!userId || !roomId) return
    const socket = getSocket()
    let disposed = false
    let attached = false
    let received = -1
    setIssue('')
    setResume('')
    setConnected(false)
    setFrame(null)
    setMessages([])
    current.current = null

    const join = async () => {
      const res = await request(socket, 'joinRoom', { roomId })
      if (!disposed && !res.ok) {
        setIssue(res.message || 'Unable to join this game')
        setResume(res.resume || '')
      }
    }
    const matches = (data: Scope) => data.roomId === roomId && data.round === current.current?.round
    const tick = (data: Tick) => {
      if (!matches(data) || current.current?.revision !== data.revision) return
      const at = performance.now()
      setClock({ ...data, at })
    }
    const receive = (data: Frame) => {
      if (data.roomId !== roomId || disposed) return
      const prev = current.current
      if (prev && data.roundNumber < prev.roundNumber) return
      if (matches(data) && data.revision < received) return
      const next = new Chess()
      try {
        if (data.pgn !== undefined) {
          if (data.pgn) next.loadPgn(data.pgn)
          setMoveHistory(next.history({ verbose: true }))
        } else {
          if (!prev || !matches(data) || prev.ply + 1 !== data.ply || !data.last) return void join()
          next.load(prev.fen)
          const move = next.move(data.last.san)
          if (next.fen() !== data.fen) throw Error('Position mismatch')
          setMoveHistory(history => [...history, move])
        }
        if (next.fen() !== data.fen) throw Error('Position mismatch')
      } catch {
        if (data.pgn === undefined) void join()
        else setIssue('Could not restore this position. Please reconnect.')
        return
      }
      if (!matches(data)) setMessages([])
      received = data.revision
      current.current = data
      if (prev?.round === data.round && prev.draw === prev.color && prev.draw && data.draw === null &&
          data.phase === 'active' && data.ply === prev.ply) toast.info('Draw offer closed.')
      setReceivedAt(performance.now())
      setFrame(data)
      setCheck(next.isCheck())
      setIssue('')
      setConnected(true)
      tick(data)
      if (data.phase === 'finished' && prev?.phase !== 'finished') void refresh()
    }
    const disconnected = (reason: string) => {
      setConnected(false)
      if (reason === 'io server disconnect') {
        setIssue('Your session ended. Sign in again.')
        void refresh()
      }
    }
    const error = (err: Error) => {
      setIssue(err.message || 'Connection failed')
      if (err.message === 'Sign in to play') void refresh()
    }
    const replaced = (data: Scope) => {
      if (data.roomId === roomId) {
        setConnected(false)
        setIssue('This seat is open in another tab.')
      }
    }
    const expired = (data: Scope) => {
      if (data.roomId === roomId) setIssue('This room has expired.')
    }
    const chat = (data: ChatMessage & Scope) => {
      if (matches(data)) setMessages(list => [...list.slice(-99), data])
    }
    // Do not join during a discarded StrictMode effect or while /me is still loading.
    const start = window.setTimeout(async () => {
      if (!socket.connected) {
        try { await ensureAwake() }
        catch {
          if (!disposed) setIssue('Could not reach the chess server. Please reconnect.')
          return
        }
        if (disposed) return
      }
      attached = true
      socket.on('connect', join).on('disconnect', disconnected).on('connect_error', error)
        .on('roomState', receive).on('clockTick', tick).on('chatMessage', chat)
        .on('seatReplaced', replaced).on('roomExpired', expired)
      if (socket.connected) void join()
      else socket.connect()
    }, 0)
    return () => {
      disposed = true
      window.clearTimeout(start)
      socket.off('connect', join).off('disconnect', disconnected).off('connect_error', error)
        .off('roomState', receive).off('clockTick', tick).off('chatMessage', chat)
        .off('seatReplaced', replaced).off('roomExpired', expired)
      if (attached && socket.connected) socket.emit('leaveRoom', { roomId })
    }
  }, [roomId, userId, retry, refresh])

  const action = useCallback(async (event: string, extra: object = {}) => {
    const data = current.current
    if (!data || data.roomId !== roomId) return
    const res = await request(getSocket(), event, { ...extra, roomId, revision: data.revision, round: data.round })
    if (!res.ok) toast.error(res.message || 'Request failed')
  }, [roomId])

  const color = frame?.color
  const white = color === 'w'
  const opponent = white ? frame?.black : frame?.white
  const makeMove = useCallback((from: string, to: string, promotion?: string) =>
    action('makeMove', { move: { from, to, promotion } }), [action])
  return {
    issue, resume, connected, retry: () => setRetry(x => x + 1),
    waitingForOpponent: frame?.phase === 'waiting', settling: frame?.phase === 'settling',
    expiresAt: frame?.expiresIn == null ? null : receivedAt + frame.expiresIn,
    offlineUntil: frame?.offline[white ? 'b' : 'w'] == null ? null : receivedAt + (frame.offline[white ? 'b' : 'w'] ?? 0),
    round: frame?.round, opponent, playerColor: color ?? null, myRating: (white ? frame?.white : frame?.black)?.rating,
    clocks: { whiteMs: clock?.whiteTimeMs ?? 0, blackMs: clock?.blackTimeMs ?? 0, at: clock?.at ?? 0 },
    isGameOver: frame?.phase === 'finished', gameOverData: frame?.end, active: active && connected,
    turn: frame?.turn, lastMove: frame?.last ?? null, fen: frame?.fen || '', isCheck,
    messages, moveHistory,
    myDrawOffered: Boolean(color && frame?.draw === color),
    drawOfferedToMe: Boolean(frame?.draw && frame.draw !== color),
    waitingForRematch: Boolean(color && frame?.rematch.includes(color)),
    rematchOffered: Boolean(frame?.rematch.length && !frame.rematch.includes(white ? 'w' : 'b')),
    makeMove,
    withdrawDraw: () => action('withdrawDraw'), offerDraw: () => action('offerDraw'), resign: () => action('resign'),
    acceptDraw: () => action('acceptDraw'), declineDraw: () => action('declineDraw'),
    requestRematch: () => action('requestRematch'), sendMessage: (text: string) => action('sendMessage',{ text }),
  }
}
