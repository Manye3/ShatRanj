import ReplayPanel from '@/components/game/ReplayPanel'
import { isAxiosError } from 'axios'
import { toast } from 'sonner'
import { useParams } from 'react-router-dom'
import { useState, useEffect, useRef } from 'react'
import { User, GameRecord, GameSummary } from '@/types'
import * as api from '@/lib/api'
import { Trophy, TrendingDown, Minus, Clock, ChevronDown, ChevronUp, Sparkles } from 'lucide-react'

export default function Profile() {
  const { username } = useParams<{ username: string }>()
  const [profile, setProfile] = useState<User | null>(null)
  const [games, setGames] = useState<GameSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [expandedGameId, setExpandedGameId] = useState<string | null>(null)
  const [detail, setDetail] = useState<GameRecord | null>(null)
  const pageRequest = useRef(0)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!username) return
    let active = true
    setLoading(true)
    setProfile(null)
    pageRequest.current++
    setPage(1)
    setExpandedGameId(null)
    setError('')
    Promise.all([
      api.getProfile(username),
      api.getGameHistory(username, 1),
    ]).then(([u, g]) => {
      if (!active) return
      setProfile(u)
      setGames(g.games)
      setTotalPages(g.pages)
    }).catch(e => { if (active) setError(isAxiosError(e) && e.response?.status === 404 ? 'Player not found' : 'Unable to load player') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [username, retry])

  const loadPage = async (p: number) => {
    if (!username) return
    const requestId = ++pageRequest.current
    const g = await api.getGameHistory(username, p).catch(() => null)
    if (requestId !== pageRequest.current) return
    setExpandedGameId(null)
    if (!g) return toast.error('Unable to load match history')
    setGames(g.games)
    setPage(p)
    setTotalPages(g.pages)
  }

  useEffect(() => {
    setDetail(null)
    if (!expandedGameId) return
    const task = new AbortController()
    let active = true
    api.getGame(expandedGameId, task.signal).then(game => {
      if (active) setDetail(game)
    }).catch(() => {
      if (!active) return
      setExpandedGameId(null)
      toast.error('Unable to load this game. Try again.')
    })
    return () => { active = false; task.abort() }
  }, [expandedGameId])

  const toggleExpand = (gameId: string) => {
    setExpandedGameId(prev => prev === gameId ? null : gameId)
  }

  if (loading) return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center">
      <div className="w-8 h-8 border-2 border-gold border-t-transparent rounded-full animate-spin" />
    </div>
  )

  if (!profile) return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center">
      <p role="alert" className="text-gray-300">{error} <button className="action" onClick={() => setRetry(n=>n+1)}>Retry</button></p>
    </div>
  )

  const winRate = profile.gamesPlayed > 0
    ? Math.round((profile.wins / profile.gamesPlayed) * 100) : 0

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 animate-fade-in">
      {/* Profile header */}
      <div className="bg-dark-card border border-dark-border rounded-xl p-3 sm:p-6 mb-6">
        <div className="flex flex-wrap items-center gap-4 mb-6 break-all">
          <div className="w-16 h-16 rounded-full bg-gold/10 flex items-center justify-center text-2xl border border-gold/30">♛</div>
          <div>
            <h1 className="text-lg sm:text-2xl font-bold">{profile.username}</h1>
            <p className="text-gray-400 text-sm">Joined {new Date(profile.createdAt).toLocaleDateString()}</p>
          </div>
          <div className="sm:ml-auto sm:text-right">
            <div className="text-xl sm:text-3xl font-bold text-gold">{profile.rating}</div>
            <div className="text-xs text-gray-400">Elo Rating</div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: 'Games', value: profile.gamesPlayed, icon: <Clock size={14} /> },
            { label: 'Wins', value: profile.wins, icon: <Trophy size={14} className="text-green-400" /> },
            { label: 'Losses', value: profile.losses, icon: <TrendingDown size={14} className="text-red-400" /> },
            { label: 'Win Rate', value: `${winRate}%`, icon: <Minus size={14} className="text-yellow-400" /> },
          ].map((s, i) => (
            <div key={i} className="bg-dark-bg rounded-lg p-3 text-center">
              <div className="flex justify-center mb-1">{s.icon}</div>
              <div className="text-lg font-bold">{s.value}</div>
              <div className="text-xs text-gray-400">{s.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Match history */}
      <div className="bg-dark-card border border-dark-border rounded-xl p-3 sm:p-6">
        <h3 className="text-lg font-semibold mb-4">Match History</h3>
        {games.length === 0 ? (
          <p className="text-gray-400 text-sm text-center py-8">No games played yet</p>
        ) : (
          <div className="space-y-2">
            {games.map(g => {
              const isWhite = g.white.username === username
              const won = (isWhite && g.result === 'white_win') || (!isWhite && g.result === 'black_win')
              const lost = (isWhite && g.result === 'black_win') || (!isWhite && g.result === 'white_win')
              const delta = isWhite ? g.whiteRatingDelta : g.blackRatingDelta
              const opponent = isWhite ? g.black.username : g.white.username
              const isExpanded = expandedGameId === g._id

              return (
                <div key={g._id} className="bg-dark-bg rounded-lg border border-dark-border/50 overflow-hidden">
                  {/* Collapsed row */}
                  <button
                    aria-expanded={isExpanded}
                    onClick={() => toggleExpand(g._id)}
                    className="w-full flex flex-wrap items-center gap-3 p-3 break-all text-sm hover:bg-dark-hover/30 transition-colors"
                  >
                    <div className={`w-2 h-2 rounded-full flex-shrink-0 ${won ? 'bg-green-500' : lost ? 'bg-red-500' : 'bg-yellow-500'}`} />
                    <span className="text-gray-400">vs</span>
                    <span className="font-medium min-w-20 flex-1 text-left">{opponent}</span>
                    <span className="text-xs text-gray-400">{g.timeControl}</span>
                    <span className="text-xs text-gray-400">{Math.ceil(g.moves / 2)} moves</span>
                    <span className={`text-xs font-mono font-bold ${delta >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                      {delta >= 0 ? '+' : ''}{delta}
                    </span>
                    {isExpanded ? <ChevronUp size={14} className="text-gray-400" /> : <ChevronDown size={14} className="text-gray-400" />}
                  </button>

                  {/* Expanded panel */}
                  {isExpanded && detail?._id !== g._id && <p role="status" className="p-3 text-sm">Loading game…</p>}
                  {isExpanded && detail?._id === g._id && (
                    <div className="border-t border-dark-border/50 p-2 sm:p-4 space-y-4 animate-fade-in">
                      {/* Game details */}
                      <div className="flex flex-wrap gap-2 text-xs">
                        <span className={`px-2 py-1 rounded ${won ? 'bg-green-500/10 text-green-400' : lost ? 'bg-red-500/10 text-red-400' : 'bg-yellow-500/10 text-yellow-400'}`}>
                          {won ? 'Victory' : lost ? 'Defeat' : 'Draw'}
                        </span>
                        <span className="px-2 py-1 rounded bg-dark-card text-gray-400">{g.termination}</span>
                        <span className="px-2 py-1 rounded bg-dark-card text-gray-400">{g.timeControl}</span>
                      </div>
                      <ReplayPanel key={detail._id} pgn={detail.pgn} />

                      {detail.aiSummary && (
                        <div className="bg-dark-card border border-gold/20 rounded-lg p-3">
                          <div className="flex items-center gap-1.5 mb-2">
                            <Sparkles size={12} className="text-gold" />
                            <span className="text-xs font-medium text-gold">AI Match Summary</span>
                          </div>
                          <p className="text-sm text-gray-300 leading-relaxed">{detail.aiSummary}</p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex justify-center gap-2 mt-4">
            <button aria-label="Previous page" onClick={() => loadPage(page - 1)} disabled={page <= 1}
              className="px-3 py-1 text-sm border border-dark-border rounded disabled:opacity-30 hover:border-gold/30 text-gray-400">
              ←
            </button>
            <span className="text-sm text-gray-400 flex items-center">{page} / {totalPages}</span>
            <button aria-label="Next page" onClick={() => loadPage(page + 1)} disabled={page >= totalPages}
              className="px-3 py-1 text-sm border border-dark-border rounded disabled:opacity-30 hover:border-gold/30 text-gray-400">
              →
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
