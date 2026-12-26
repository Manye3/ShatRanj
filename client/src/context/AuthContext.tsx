import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react'
import { User } from '@/types'
import { isAxiosError } from 'axios'
import { disconnectSocket } from '@/lib/socket'
import * as api from '@/lib/api'

interface AuthContextType {
  user: User | null
  loading: boolean
  login: (username: string, password: string) => Promise<void>
  register: (username: string, password: string) => Promise<void>
  refresh: () => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextType>({
  user: null, loading: true, refresh: async () => {},
  login: async () => {}, register: async () => {}, logout: async () => {},
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.getMe().then(setUser).catch(() => setUser(null)).finally(() => setLoading(false))
  }, [])

  const login = useCallback(async (username: string, password: string) => {
    const u = await api.login(username, password)
    setUser(u)
  }, [])

  const register = useCallback(async (username: string, password: string) => {
    const u = await api.register(username, password)
    setUser(u)
  }, [])

  const refresh = useCallback(async () => {
    try {
      const next = await api.getMe()
      setUser(old => old?.id === next.id ? next : old)
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 401) {
        disconnectSocket()
        setUser(null)
      }
    }
  }, [])

  const logout = useCallback(async () => {
    await api.logout()
    disconnectSocket()
    setUser(null)
  }, [])

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, refresh }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
