import { guestSite } from '@/lib/online'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowDownUp, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Download, RotateCcw } from 'lucide-react'
import type { Replay } from '@/lib/replay.worker'
import { explainMove } from '@/lib/api'
import { formatAnalysis } from '@/lib/analysis'
import StudyBoard from './StudyBoard'

const MateChallenge = lazy(() => import('./MateChallenge'))

type Answer = Awaited<ReturnType<typeof explainMove>>
type Props = { pgn: string; initial?: number; title?: string; compact?: boolean }

function download(pgn: string) {
  const url = URL.createObjectURL(new Blob([pgn], {type:'application/x-chess-pgn'}))
  const a = document.createElement('a')
  a.href = url
  a.download = 'shatranj.pgn'
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function ReplayPanel(props: Props) {
  const [game, setGame] = useState<Replay | null>()
  const { pgn } = props
  useEffect(() => {
    setGame(undefined)
    if (new TextEncoder().encode(pgn).length > 32000) { setGame(null); return }
    const parser = new Worker(new URL('../../lib/replay.worker.ts', import.meta.url), { type: 'module' })
    const timer = window.setTimeout(() => finish(null), 7000)
    function finish(result: Replay | null) {
      window.clearTimeout(timer)
      parser.terminate()
      setGame(result)
    }
    parser.onmessage = ({ data }) => finish(data)
    parser.onerror = () => finish(null)
    parser.postMessage(pgn)
    return () => { window.clearTimeout(timer); parser.terminate() }
  }, [pgn])
  if (game === undefined) return <p role="status">Reading moves…</p>
  if (!game) return <p role="alert" className="text-red-300">Could not read this game. Check the PGN, its starting position and the 32 KB limit.</p>
  return <ReplayControls key={pgn} {...props} game={game} />
}

function ReplayControls({ pgn, initial = 1, title, compact, game }: Props & { game: Replay }) {
  const { turns, start, movesOnly } = game
  const [ply, setPly] = useState(Math.max(0, Math.min(initial, turns.length)))
  const [challenge, setChallenge] = useState(false)
  const [flipped, setFlipped] = useState(false)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [failure, setFailure] = useState(false)
  const [question, setQuestion] = useState('')
  const [pending, setPending] = useState(false)
  const cache = useRef(new Map<string, Answer>())
  const request = useRef<AbortController>()
  const current = useRef<HTMLButtonElement>(null)
  const turn = turns[ply - 1]
  const name = turn?.label ?? 'Starting position'
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    const item = current.current
    const list = item?.parentElement
    if (item && list) list.scrollTop = item.offsetTop - list.clientHeight / 2
  }, [ply])
  function go(index: number) {
    request.current?.abort()
    setQuestion('')
    setPly(Math.max(0, Math.min(index, turns.length)))
    setPending(false)
    setAnswer(null)
    setFailure(false)
  }
  async function explain(agent: boolean) {
    if (!turn || pending) return
    const key = ply + '-' + agent + '-' + question.trim()
    setFailure(false)
    const saved = cache.current.get(key)
    if (saved) return setAnswer(saved)
    const task = new AbortController()
    request.current = task
    setPending(true)
    setAnswer(null)
    try {
      const result = guestSite
        ? await (await import('@/lib/guest')).explainLocally(game, ply - 1, question.trim())
        : await explainMove(movesOnly, ply - 1, agent, task.signal, question.trim())
      if (task.signal.aborted) return
      if (result.fen !== turn.fen || result.moveIndex !== ply - 1) throw Error('Wrong position')
      if (result.mode !== 'local') {
        if (cache.current.size >= 32) cache.current.delete(cache.current.keys().next().value!)
        cache.current.set(key, result)
      }
      setAnswer(result)
    } catch {
      if (!task.signal.aborted) setFailure(true)
    } finally {
      if (!task.signal.aborted) setPending(false)
    }
  }

  const last = turns[turns.length - 1]
  if (challenge && last?.mate) return <Suspense fallback={<p role="status">Preparing position…</p>}>
    <MateChallenge fen={turns[turns.length - 2]?.fen ?? start} solution={last.label} close={() => setChallenge(false)}/>
  </Suspense>

  return <section aria-label="Game replay" className="space-y-4 min-w-0" onKeyDown={e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const index = ({ ArrowLeft:ply-1, ArrowRight:ply+1, Home:0, End:turns.length } as Record<string,number>)[e.key]
    if (typeof index === 'number') { e.preventDefault(); go(index) }
  }}>
    <div className="flex items-center gap-3 flex-wrap">
      <h2 className="font-medium flex-1 break-words min-w-24">{title || game.title}</h2>
      <span className="font-mono text-gold-light">{game.result}</span>
      {last?.mate && <button className="action text-gold-light !px-3 !py-2" onClick={() => {
        go(ply)
        setChallenge(true)
      }}>Find the finish</button>}
      <button className="action !px-3 !py-2" onClick={() => download(pgn)}><Download size={15}/> PGN</button>
    </div>
    <div className={compact ? 'grid gap-3' : 'grid md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-6'}>
      <div className="w-full mx-auto max-w-[525px] min-w-0">
        <div className="wood"><StudyBoard label={'Board · ' + name} fen={turn?.fen || start} flipped={flipped} last={turn}/></div>
        <div className="flex mt-3 gap-1 justify-between">
          <button aria-label="Starting position" className="icon-action" disabled={!ply} onClick={() => go(0)}><ChevronsLeft/></button>
          <button aria-label="Previous move" className="icon-action" disabled={!ply} onClick={() => go(ply-1)}><ChevronLeft/></button>
          <button aria-label="Flip board" aria-pressed={flipped} className="icon-action" onClick={() => setFlipped(!flipped)}><ArrowDownUp size={18}/></button>
          <button aria-label="Next move" className="icon-action" disabled={ply === turns.length} onClick={() => go(ply+1)}><ChevronRight/></button>
          <button aria-label="Final position" className="icon-action" disabled={ply === turns.length} onClick={() => go(turns.length)}><ChevronsRight/></button>
        </div>
      </div>
      <div className="space-y-4 min-w-0">
        <div className="flex justify-between items-center gap-2">
          <h3 className="text-lg font-semibold" aria-live="polite">{name}</h3>
          <span className="text-stone-300 text-sm">{ply} / {turns.length}</span>
        </div>
        {turns.length === 0 ? <p>No moves recorded in this game.</p> :
          <div className="relative flex flex-wrap gap-1 max-h-44 overflow-y-auto p-2 rounded-lg bg-black/20">
            {turns.map((t,i) => <button key={i} ref={i+1 === ply ? current : null} onClick={() => go(i+1)}
              aria-current={i+1 === ply ? 'step' : undefined}
              className={'rounded-md px-2 py-2 text-sm font-mono ' + (i+1 === ply ? 'bg-gold-light text-black' : 'text-gray-200 hover:bg-white/10')}>{t.label}</button>)}
          </div>}
        {turn && <div className="space-y-3">
          <div className="border-t border-white/15 pt-3 text-sm">
            <p className="text-gray-300">{turn.from} → {turn.to} · {turn.mate ? 'Checkmate' :
              'Static score for White ' + (turn.score > 0 ? '+' : '') + (turn.score / 100).toFixed(2)}</p>
            {!answer && <p className="text-gray-400 mt-1">Local evaluation · {name} · {turn.mate ? 'The king has no legal escape.' : 'Material and placement estimate.'}</p>}
          </div>
          <label className="block text-sm">Ask about this move (optional)
            <input className="w-full bg-dark-bg rounded-md p-3 mt-2 border border-dark-border" value={question} maxLength={240}
              placeholder="What should I watch for?" disabled={pending} onChange={e=>{ setAnswer(null); setFailure(false); setQuestion(e.target.value) }}
              onKeyDown={e=>{ e.stopPropagation(); if (e.key === 'Enter') void explain(false) }} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button className="action primary !px-3" disabled={pending} onClick={() => explain(false)}>Explain Move</button>
            {!guestSite && <button className="action !px-3" disabled={pending} onClick={() => explain(true)}>Deep Analysis (Agent)</button>}
          </div>
          <p className="text-xs text-gray-400">{guestSite ? 'Review runs locally. Your game and question stay in this browser.' :
            'Your question and chess positions may go to an AI service. PGN headers with names and comments are removed.'}</p>
          <div role="status" className="text-sm leading-relaxed">
            {pending && 'Reviewing this position…'}
            {failure && <span className="text-red-300">Analysis unavailable. Please try again.</span>}
            {answer && <>
              {answer.mode !== 'local' && <p className="mb-2 text-gold-light">{answer.fact}</p>}
              <p className="whitespace-pre-line break-words">{formatAnalysis(answer)}</p>
              {answer.observation && <div className="border-l-2 border-gold-light pl-3 mt-4">
                <p className="text-xs text-gold-light uppercase tracking-widest mb-1">On the board</p>
                <p>{answer.observation}</p>
              </div>}
              {answer.references?.map(doc => <details key={doc.id} className="mt-2 bg-dark-bg p-3 rounded border border-dark-border">
                <summary className="cursor-pointer text-gold-light">{doc.title}</summary><p className="mt-2">{doc.content}</p>
              </details>)}
            </>}
          </div>
        </div>}
        {!turn && turns.length > 0 && <button className="action" onClick={() => go(1)}><RotateCcw size={15}/> Start replay</button>}
      </div>
    </div>
  </section>
}
