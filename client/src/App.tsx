import { guestSite, prepareOnline } from './lib/online'
import Connect from './pages/Connect'
import { ensureAwake } from './lib/availability'
import { Component, lazy, Suspense, useEffect, useRef, type ReactNode } from 'react'
import { useAuth } from './context/AuthContext'
import { Link, Routes, Route, useLocation } from 'react-router-dom'
import Navbar from './components/layout/Navbar'
import Home from './pages/Home'
import Login from './pages/Login'
import Lobby from './pages/Lobby'
import { Toaster } from 'sonner'

function lazyPage(load: () => Promise<{ default: React.ComponentType }>) {
  return lazy(guestSite ? load : () => ensureAwake().then(load))
}

const GamePage = lazyPage(() => import('./pages/GamePage'))
const PlayAI = lazyPage(() => import('./pages/PlayAI'))
const Review = lazyPage(() => import('./pages/Review'))
const Progress = lazyPage(() => import('./pages/Progress'))
const Training = lazyPage(() => import('./pages/Training'))
const Profile = lazyPage(() => import('./pages/Profile'))

class PageBoundary extends Component<{children:ReactNode}> {
  state = {failed:false}
  static getDerivedStateFromError() { return {failed:true} }
  render() {
    if (!this.state.failed) return this.props.children
    return <section className="max-w-md mx-auto py-16 px-5 space-y-5" role="alert">
      <h1 className="text-2xl">This page could not load</h1>
      <p>Check your connection and reload to get the latest version.</p>
      <button className="action primary" onClick={() => window.location.reload()}>Reload</button>
      <a className="ml-4 text-gold-light" href="/">Return home</a>
    </section>
  }
}

const titles: Record<string, string> = {
  login: 'Sign in', lobby: 'Play online', game: 'Live game', 'play-ai': 'Practice',
  progress: 'Progress', training: 'Training', review: 'Game review', profile: 'Player profile',
}

export default function App() {
  const { unavailable, retry } = useAuth()
  useEffect(() => {
    if (guestSite) void prepareOnline().catch(() => { /* Guest features work independently. */ })
  }, [])
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const previous = useRef(pathname)
  const section = pathname.split('/')[1].toLowerCase()
  const needsSession = ['login', 'lobby', 'game', 'training', 'progress'].includes(section)
  useEffect(() => {
    document.title = section ? (titles[section] || 'Page unavailable') + ' · ShatRanj' : 'ShatRanj · Play, review and train'
    if (previous.current !== pathname) {
      previous.current = pathname
      window.scrollTo(0, 0)
      main.current?.focus({preventScroll:true})
    }
  }, [pathname, section])
  return (
    <div className="min-h-screen bg-dark-bg">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:z-[60] focus:top-3 focus:left-3 focus:p-3 focus:bg-dark-bg">Skip to content</a>
      <Navbar />
      <main id="main" ref={main} tabIndex={-1} className="pt-16">
        {unavailable && <section role="alert" className="mx-auto max-w-3xl px-5 py-6 space-y-3">
          <p>We couldn’t check your account. Check your connection and try again.</p>
          <div className="flex flex-wrap items-center gap-4">
            <button className="action primary" onClick={retry}>Retry sign-in check</button>
            {needsSession && <Link className="text-gold-light" to="/play-ai">Practice as a guest</Link>}
          </div>
        </section>}
        {!(unavailable && needsSession) && <PageBoundary key={pathname}>
        <Suspense fallback={<p className="p-8 text-center" role="status">Loading…</p>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={guestSite ? <Connect /> : <Login />} />
          <Route path="/lobby" element={guestSite ? <Connect /> : <Lobby />} />
          <Route path="/game/:roomId" element={guestSite ? <Connect /> : <GamePage />} />
          <Route path="/play-ai" element={<PlayAI />} />
          <Route path="/progress" element={<Progress />} />
          <Route path="/training" element={<Training />} />
          <Route path="/review" element={<Review />} />
          <Route path="/review/:gameId" element={guestSite ? <Connect /> : <Review />} />
          <Route path="/profile/:username" element={guestSite ? <Connect /> : <Profile />} />
          <Route path="*" element={<div className="p-8 text-center">Page unavailable. <a href="/" className="text-gold">Return home</a></div>} />
        </Routes>
        </Suspense>
        </PageBoundary>}
      </main>
      <Toaster
        position="top-right"
        toastOptions={{
          style: { background: '#1a1a1a', border: '1px solid #2a2a2a', color: '#f0f0f0' },
        }}
      />
    </div>
  )
}
