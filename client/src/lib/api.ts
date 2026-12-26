import axios from 'axios'
import { User, GameRecord, GameSummary } from '@/types'

const SERVER = import.meta.env.VITE_SERVER_URL || 'http://localhost:4000'
const API = axios.create({
  baseURL: `${SERVER}/api`,
  withCredentials: true,
  timeout: 17000,
})

// ── Auth ──
export const login = (username: string, password: string) =>
  API.post<User>('/auth/login', { username, password }).then(r => r.data)

export const register = (username: string, password: string) =>
  API.post<User>('/auth/register', { username, password }).then(r => r.data)

export const logout = () => API.post('/auth/logout', {}).then(r => r.data)

export const getMe = () => API.get<User>('/auth/me').then(r => r.data)

// ── Users ──
export const getProfile = (username: string) =>
  API.get<User>(`/users/${encodeURIComponent(username)}`).then(r => r.data)

export const getGameHistory = (username: string, page = 1) =>
  API.get<{ games: GameSummary[]; total: number; pages: number }>(
    `/users/${encodeURIComponent(username)}/games?page=${page}&limit=10&summary=1`
  ).then(r => r.data)

export const getGame = (id: string) =>
  API.get<GameRecord>('/games/' + encodeURIComponent(id)).then(r => r.data)

// ── AI Engine ──
export const getAiMove = (fen: string, level = 2) =>
  API.post<{ move: string }>('/ai/move', { fen, level }).then(r => r.data)

// ── AI Personalities ──
export const getPersonalities = () =>
  API.get<any[]>('/ai/personalities').then(r => r.data)

export const getPersonalityChat = (personalityId: string, gameContext: {
  event: string
  playerMove?: string
  aiMove?: string
  fen: string
  moveNumber: number
  capturedPiece?: string
  text?: string
}) =>
  API.post<{ message: string; mode: string; model?: string }>('/ai/personality/chat', { personalityId, gameContext }).then(r => r.data)

// ── AI Coach (RAG) ──
export const explainMove = (pgn: string, moveIndex: number, useAgent = false) =>
  API.post<{ analysis: string; mode: string; model?: string; reason?: string; retrieval?: string; sources?: string[]; tools?: string[] }>(`/ai/coach/explain${useAgent ? '?agent=true' : ''}`, { pgn, moveIndex }).then(r => r.data)
