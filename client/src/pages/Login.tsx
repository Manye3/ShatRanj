import { useState, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { toast } from 'sonner'
import { isAxiosError } from 'axios'

export default function Login() {
  const { user, login, register, loading } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const room = params.get('room') || ''
  const destination = /^[a-f0-9]{8,16}$/.test(room) ? '/game/' + room : params.get('next') === 'training' ? '/training' : '/lobby'
  const [tab, setTab] = useState<'login' | 'register'>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [wait, setWait] = useState(0)

  useEffect(()=>{
    if (!wait) return
    const timer = window.setTimeout(()=>setWait(wait-1),1000)
    return ()=>clearTimeout(timer)
  },[wait])

  useEffect(() => { if (!loading && user) navigate(destination, { replace: true }) }, [user, loading, navigate, destination])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!username || !password || submitting || wait) return
    if (tab === 'register' && password !== confirmPw) {
      toast.error('Passwords do not match')
      return
    }
    if (tab === 'register' && ([...password].length < 15 || new TextEncoder().encode(password).length > 72)) {
      toast.error('Use at least 15 characters and at most 72 bytes.')
      return
    }
    setSubmitting(true)
    try {
      if (tab === 'login') await login(username, password)
      else await register(username, password)
    } catch (err) {
      const response = isAxiosError(err) ? err.response : undefined
      const seconds = Number(response?.headers['retry-after'])
      if (seconds > 0) setWait(Math.min(120, Math.ceil(seconds)))
      toast.error(response?.data?.message || 'Could not connect. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) return <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center"><div className="w-8 h-8 border-2 border-gold border-t-transparent rounded-full animate-spin" /></div>

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4">
      <div className="w-full max-w-md bg-dark-card border border-dark-border rounded-xl p-6 animate-fade-in">
        <div className="text-center mb-6">
          <span className="text-4xl block mb-2">♛</span>
          <h2 className="text-2xl font-bold bg-gradient-to-r from-gold to-gold-light bg-clip-text text-transparent">
            Welcome to ShatRanj
          </h2>
        </div>

        {/* Tabs */}
        <div className="flex mb-6 bg-dark-bg rounded-lg p-1">
          {(['login', 'register'] as const).map(t => (
            <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}
              className={`flex-1 py-2 rounded-md text-sm font-medium transition-all ${tab === t ? 'bg-gold text-black' : 'text-gray-400 hover:text-white'}`}>
              {t === 'login' ? 'Sign In' : 'Sign Up'}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="username" className="block text-sm text-gray-400 mb-1">Username</label>
            <input required maxLength={20} id="username" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} placeholder="Enter username"
              className="w-full px-3 py-2.5 bg-dark-bg border border-dark-border rounded-lg text-white text-sm placeholder:text-gray-400 focus:outline-none focus:border-gold/50" />
          </div>
          <div>
            <label htmlFor="password" className="block text-sm text-gray-400 mb-1">Password</label>
            <input required id="password" autoComplete={tab === 'login' ? 'current-password' : 'new-password'} type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter password"
              className="w-full px-3 py-2.5 bg-dark-bg border border-dark-border rounded-lg text-white text-sm placeholder:text-gray-400 focus:outline-none focus:border-gold/50" />
          </div>
          {tab === 'register' && (
            <div>
              <label htmlFor="confirm" className="block text-sm text-gray-400 mb-1">Confirm Password</label>
              <input id="confirm" required autoComplete="new-password" type="password" value={confirmPw} onChange={e => setConfirmPw(e.target.value)} placeholder="Confirm password"
                className="w-full px-3 py-2.5 bg-dark-bg border border-dark-border rounded-lg text-white text-sm placeholder:text-gray-400 focus:outline-none focus:border-gold/50" />
            </div>
          )}
          {tab === 'register' && <p className="text-xs text-gray-300">
            Choose 3–20 letters, digits, underscores or hyphens and a password of at least 15 characters (72 bytes maximum).
            Your username, rating and online match history are public.
          </p>}
          {wait > 0 && <p role="status" className="text-sm text-stone-300">Try again in {wait} seconds.</p>}
          <button type="submit" disabled={submitting || wait > 0}
            className="w-full py-2.5 bg-gold hover:bg-gold-dark text-black font-semibold rounded-lg transition-all disabled:opacity-50">
            {submitting ? <span className="flex items-center justify-center gap-2"><span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" /> {tab === 'login' ? 'Signing in...' : 'Creating account...'}</span>
              : tab === 'login' ? 'Sign In' : 'Create Account'}
          </button>
        </form>
      </div>
    </div>
  )
}
