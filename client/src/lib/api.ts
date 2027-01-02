import { guestSite } from '@/lib/online'
import { ensureAwake, noteContact } from './availability'
import { serverOrigin } from './origin'
import axios from 'axios'
import { User, GameRecord, GameSummary } from '@/types'

const API = axios.create({
  baseURL: `${serverOrigin}/api`,
  withCredentials: true,
  timeout: 17000,
})

API.interceptors.request.use(async config => {
  await ensureAwake()
  return config
})

API.interceptors.response.use(response => {
  const type = String(response.headers['content-type']).split(';')[0].trim().toLowerCase()
  if (type !== 'application/json' || !response.data || typeof response.data !== 'object') {
    throw new Error('Unexpected server response. Check your connection and try again.')
  }
  noteContact()
  return response
})

// ── Auth ──
export const login = (username: string, password: string) =>
  API.post<User>('/auth/login', { username, password }).then(r => r.data)

export const register = (username: string, password: string) =>
  API.post<User>('/auth/register', { username, password }).then(r => r.data)

export const logout = () => API.post('/auth/logout', {}).then(r => r.data)

export const getMe = (signal?: AbortSignal) => API.get<User>('/auth/me', {signal, timeout: 8000}).then(r => r.data)

// ── Users ──
export const getProfile = (username: string) =>
  API.get<User>(`/users/${encodeURIComponent(username)}`).then(r => r.data)

export const getGameHistory = (username: string, page = 1) =>
  API.get<{ games: GameSummary[]; total: number; pages: number }>(
    `/users/${encodeURIComponent(username)}/games?page=${page}&limit=10&summary=1`
  ).then(r => r.data)

export const getGame = (id: string, signal?: AbortSignal) =>
  API.get<GameRecord>('/games/' + encodeURIComponent(id), {signal}).then(r => r.data)

// ── AI Engine ──
export const getAiMove = (fen: string, level = 2) =>
  API.post<{ move: string }>('/ai/move', { fen, level }).then(r => r.data)

// ── AI Personalities ──
export const getPersonalities = () =>
  API.get<typeof import('../../../shared/bots.json')>('/ai/personalities').then(r => r.data)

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
export const explainMove = (pgn: string, moveIndex: number, useAgent = false, signal?: AbortSignal, question = '') =>
  API.post<{ analysis: string; fact: string; observation?:string; moveIndex: number; fen: string; references?: {id:string; title:string; content:string}[]; mode: string; model?: string; reason?: string; retrieval?: string; sources?: string[]; tools?: string[] }>(`/ai/coach/explain${useAgent ? '?agent=true' : ''}`, { pgn, moveIndex, question }, {signal}).then(r => r.data)

export const buildInfo = () => API.get<{revision:string}>('/health').then(r => r.data.revision)
export type Card = {
  id:string; fen:string; color:'w'|'b'; turn:number; mate:boolean; opponent:string
  version:number; misses:number; hint:string|null; sessions:number
}
type Score = {unit:'cp'|'mate'; value:number}
type Performance = {clean:number; total:number}
type Note = {san:string; text:string}
export type Lesson = {
  guidance?: {line:Note[]; original:Note[]; summary:string; drill:string}
  id:string; game?:string; outcome:'clean'|'assisted'|'revealed'; fact:string; line:string[]
  original:string[]; due?:string; theme:string; engine?:string; scanNodes?:number; confirmNodes?:number
  perspective:string; best?:Score; played?:Score
}
export type Scan = {status:'idle'} | {
  status:'queued'|'running'|'retrying'|'completed'|'partial'|'failed'
  scanId:string; total:number; completed:number; failed:number; reasons:string[]; retryAt?:string
}
export type Dashboard = Scan & {
  scanned:number; remaining:number; due:number; upcoming:string|null
  card:Card|null; progress:{recent:Performance; previous:Performance; focus:{theme:string; count:number}|null}
}
export const dashboard = (signal?:AbortSignal) => API.get<Dashboard>('/training',{signal}).then(r => r.data)
export const scanGames = (retryId?:string) =>
  API.post<Scan>(retryId ? '/training/scans/'+retryId+'/retry' : '/training/scan', {}).then(r => r.data)
export const getScan = (id:string, signal:AbortSignal) =>
  API.get<Scan>('/training/scans/'+id,{signal}).then(r => r.data)
export const attempt = (card:Card, action:string, move?:string) =>
  API.post<{card:Card; lesson?:never}|{card?:never; lesson:Lesson}>('/training/'+card.id+'/attempt',
    {version:card.version, action, move}).then(r => r.data)
export const explainPuzzle = (id:string) =>
  API.post<{mode:string; analysis:string; question:string}>('/training/'+id+'/explain', {}).then(r => r.data)

export type Rate = {found:number; chances:number; percent:number|null}
type Group = Rate & {
  theme:string; recent:Rate; previous:Rate; delta:number|null; series:(Rate & {at:string|Date})[]
  transfer:{since:string|Date; before:Rate; after:Rate}|null
}
export type Insights = {
  games:number; turns:number; size:number; groups:Group[]; recall:Rate
  focus:{theme:string; missed:number; chances:number; advice:string}|null
}
export const getInsights = async (example:boolean, signal:AbortSignal): Promise<Insights> => {
  if (guestSite && example) {
    const { default: sample } = await import('../../../server/training/example.js')
    return sample()
  }
  return API.get<Insights>(example?'/training/example':'/training/insights',{signal}).then(r=>r.data)
}
