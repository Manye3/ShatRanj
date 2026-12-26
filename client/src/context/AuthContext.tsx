import { guestSite } from '@/lib/online'
import { createContext, useContext, useState, useRef, useEffect, useCallback, ReactNode } from 'react'
import { User } from '@/types'
import { isAxiosError } from 'axios'
import { disconnectSocket } from '@/lib/socket'
import * as api from '@/lib/api'

interface AuthContextType {
  user: User | null
  loading: boolean
  unavailable: boolean
  retry: () => void
  login: (username: string, password: string) => Promise<void>
  register: (username: string, password: string) => Promise<void>
  refresh: () => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextType>({
  user: null, loading: true, unavailable: false, retry: () => {}, refresh: async () => {},
  login: async () => {}, register: async () => {}, logout: async () => {},
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(!guestSite)

  const [unavailable, setUnavailable] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const generation = useRef(0)
  const retry = useCallback(() => {
    setLoading(true)
    setUnavailable(false)
    setAttempt(previous => previous + 1)
  }, [])

  useEffect(() => {
    if (guestSite) return
    const task = new AbortController()
    api.getMe(task.signal).then(next => {
      if (!task.signal.aborted) setUser(next)
    }).catch(error => {
      if (task.signal.aborted) return
      if (isAxiosError(error) && error.response?.status === 401) setUser(null)
      else setUnavailable(true)
    }).finally(() => {
      if (!task.signal.aborted) setLoading(false)
    })
    return () => task.abort()
  }, [attempt])

  const login = useCallback(async (username: string, password: string) => {
    const u = await api.login(username, password)
    generation.current++
    setUser(u)
  }, [])

  const register = useCallback(async (username: string, password: string) => {
    const u = await api.register(username, password)
    generation.current++
    setUser(u)
  }, [])

  const refresh = useCallback(async () => {
    const current = ++generation.current
    try {
      const next = await api.getMe()
      if (current !== generation.current) return
      setUser(old => old?.id === next.id ? next : null)
    } catch (error) {
      if (current === generation.current && isAxiosError(error) && error.response?.status === 401) {
        disconnectSocket()
        setUser(null)
      }
    }
  }, [])

  const logout = useCallback(async () => {
    await api.logout()
    generation.current++
    disconnectSocket()
    setUser(null)
  }, [])

  return (
    <AuthContext.Provider value={{ user, loading, unavailable, retry, login, register, logout, refresh }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
