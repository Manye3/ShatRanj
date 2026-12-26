import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { onlineOrigin, prepareOnline } from '@/lib/online'

export default function Connect() {
  const { pathname, search } = useLocation()
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    setFailed(false)
    prepareOnline().then(() => {
      // Preserve a room invitation or review link. Never navigate after the
      // visitor has chosen to stay on the practice board instead.
      if (current) window.location.replace(onlineOrigin + pathname + search)
    }).catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [pathname, search, attempt])

  return <section className="mx-auto max-w-xl space-y-5 px-6 py-16">
    <h1 className="display text-4xl">{failed ? 'Online play is unavailable' : 'Connecting to the chess server'}</h1>
    <p role="status" className="text-stone-300">{failed
      ? 'Check your connection and try again. You can still play a bot or solve a puzzle.'
      : 'Your game will open automatically. A quiet server can take up to a minute to start.'}</p>
    <div className="flex flex-wrap gap-3">
      {failed && <button className="action primary" onClick={() => setAttempt(n => n + 1)}>Try again</button>}
      <Link className="action" to="/training">Try a training puzzle</Link>
      <Link className="action" to="/play-ai">Play a bot</Link>
    </div>
  </section>
}
