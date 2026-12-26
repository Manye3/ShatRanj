import { Component, lazy, Suspense, type ReactNode } from 'react'
import { Routes, Route } from 'react-router-dom'
import Navbar from './components/layout/Navbar'
import Home from './pages/Home'
import Login from './pages/Login'
import Lobby from './pages/Lobby'
const GamePage = lazy(() => import('./pages/GamePage'))
const PlayAI = lazy(() => import('./pages/PlayAI'))
const Review = lazy(() => import('./pages/Review'))
const Progress = lazy(() => import('./pages/Progress'))
const Training = lazy(() => import('./pages/Training'))
const Profile = lazy(() => import('./pages/Profile'))
import { Toaster } from 'sonner'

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

export default function App() {
  return (
    <div className="min-h-screen bg-dark-bg">
      <Navbar />
      <main className="pt-16">
        <PageBoundary>
        <Suspense fallback={<p className="p-8 text-center" role="status">Loading…</p>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/lobby" element={<Lobby />} />
          <Route path="/game/:roomId" element={<GamePage />} />
          <Route path="/play-ai" element={<PlayAI />} />
          <Route path="/progress" element={<Progress />} />
          <Route path="/training" element={<Training />} />
          <Route path="/review/:gameId?" element={<Review />} />
          <Route path="/profile/:username" element={<Profile />} />
          <Route path="*" element={<div className="p-8 text-center">Page unavailable. <a href="/" className="text-gold">Return home</a></div>} />
        </Routes>
        </Suspense>
        </PageBoundary>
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
