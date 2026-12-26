import { useState, useEffect } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import ReplayPanel from '@/components/game/ReplayPanel'
import { demoPgn } from '@/lib/demo'
import { getGame } from '@/lib/api'

export default function Review() {
  const { gameId } = useParams()
  const [search] = useSearchParams()
  const [draft, setDraft] = useState('')
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const initial = Number(search.get('ply'))
  useEffect(() => {
    setText('')
    setError('')
    if (!gameId) return
    const task = new AbortController()
    getGame(gameId, task.signal).then(g => { if (!task.signal.aborted) setText(g.pgn) })
      .catch(() => { if (!task.signal.aborted) setError('Game unavailable. Check the link or retry.') })
    return () => task.abort()
  }, [gameId, retry])

  return <div className="max-w-5xl mx-auto px-4 py-8 space-y-5">
    <h1 className="display text-4xl">Game review</h1>
    {gameId ? <Link className="text-gold-light inline-block" to="/review">Import a PGN or try the example</Link> :
      <details className="rounded-lg border border-dark-border bg-dark-card px-4 py-3">
        <summary className="cursor-pointer text-gold-light">Import PGN</summary>
        <p className="text-sm text-gray-300 my-3">Choose one game up to 32 KB or paste it below. Replay runs in this browser.</p>
        <input type="file" accept=".pgn,.txt" aria-label="Choose PGN" className="block max-w-full text-sm mb-3"
          onChange={async event => {
            const file = event.target.files?.[0]
            if (!file) return
            setDraft('')
            if (file.size > 32000) return setError('Choose a PGN no larger than 32 KB.')
            try { setDraft(await file.text()); setError('') } catch { setError('Unable to read this file.') }
          }} />
        <textarea aria-label="Paste PGN" value={draft} rows={5} maxLength={32000} placeholder="1. e4 e5 2. Nf3 Nc6"
          className="bg-dark-bg w-full p-3 text-sm rounded mb-2" onChange={e => setDraft(e.target.value)}/>
        <div className="flex flex-wrap gap-3">
          <button className="action primary" disabled={!draft.trim()} onClick={() => { setText(draft.trim()); setError('') }}>Load game</button>
          <button className="action" onClick={() => {setDraft(''); setText(''); setError('')}}>Use example</button>
        </div>
      </details>}
    {error && <p role="alert">{error} {gameId && <button className="action" onClick={() => setRetry(n=>n+1)}>Retry</button>}</p>}
    {gameId && !text ? !error && <p role="status">Loading game…</p> :
      <ReplayPanel key={text || 'demo'} pgn={text || demoPgn} title={text ? undefined : 'Légal’s mate'}
        initial={(!!gameId || !text) && Number.isSafeInteger(initial) && initial > 0 ? initial : 1}/>}
  </div>
}
