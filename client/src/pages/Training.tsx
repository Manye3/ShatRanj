import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { isAxiosError } from 'axios'
import { dashboard, scanGames, getScan, type Dashboard, type Scan } from '@/lib/api'
import TrainingBoard, { example } from '@/components/game/TrainingBoard'

function Progress({data}:{data:Dashboard}) {
  const { recent, previous, focus } = data.progress
  return <aside className="mt-8 border-t border-dark-border pt-6">
    <h2 className="display text-3xl">Your progress</h2>
    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-4">
      {[
        ['Games analyzed',data.scanned], ['Puzzles due',data.due],
        ['Recent first tries',recent.total ? recent.clean+' / '+recent.total : '—'],
        ['Previous first tries',previous.total ? previous.clean+' / '+previous.total : '—'],
      ].map(([name,value])=><div key={name} className="border-l border-stone-700 pl-4">
        <dt className="text-sm text-stone-300">{name}</dt>
        <dd className="text-gold-light text-2xl mt-1 tabular-nums">{value}</dd>
      </div>)}
    </dl>
    <p className="text-sm text-stone-400 mt-4">First tries count solves without hints or retries in your latest ten finished puzzles and the ten before them.</p>
    {focus && <p className="mt-3">Focus on <strong className="text-gold-light">{focus.theme.toLowerCase()}</strong> · {focus.count} assisted or revealed in these sessions.</p>}
  </aside>
}

function activeId(scan?:Scan) {
  if (scan?.status === 'queued' || scan?.status === 'running' || scan?.status === 'retrying') return scan.scanId
}

function retryDelay(error:unknown) {
  const seconds = isAxiosError(error) && Number(error.response?.headers['retry-after'])
  return seconds && seconds > 0 ? Math.min(120, seconds) : 0
}

function ScanProgress({scan}:{scan:Scan}) {
  if (scan.status === 'idle') return null
  const label = {
    queued:'Waiting for Stockfish', running:'Analyzing your games', retrying:'Analysis will retry shortly',
    failed:'Analysis failed', partial:'Some games could not be analyzed', completed:'Analysis complete',
  }[scan.status]
  return <p className="mb-4" role="status">
    {label} · {scan.completed} of {scan.total} analyzed{scan.failed > 0 && ', '+scan.failed+' failed'}.
    {activeId(scan) && ' You can leave this page.'}
    {scan.reasons?.includes('invalid_game') && ' A saved game has invalid moves. Retry after correction.'}
  </p>
}

function TrainingPlan({member}:{member:boolean}) {
  const [data, setData] = useState<Dashboard>()
  const [refresh, setRefresh] = useState(0)
  const [job, setJob] = useState<Scan>()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState('')
  const [wait, setWait] = useState(0)
  const [complete, setComplete] = useState(false)
  const scanId = activeId(job)
  function reload() {
    setData(undefined)
    setJob(undefined)
    setFailed('')
    setComplete(false)
    setRefresh(r=>r+1)
  }
  useEffect(()=>{
    if (!wait) return
    const timer = window.setTimeout(()=>setWait(0),wait*1000)
    return ()=>clearTimeout(timer)
  },[wait])
  useEffect(()=>{
    if (!member) return
    const controller = new AbortController()
    const {signal} = controller
    dashboard(signal).then(result=>{
      if (signal.aborted) return
      setData(result)
      setJob(result)
    }).catch(()=>{
      if (!signal.aborted) setFailed('Training could not sync. Check your connection and sign-in.')
    })
    return ()=>controller.abort()
  }, [refresh, member])

  const saved = data && data.status !== 'idle' ? data.completed : 0
  useEffect(()=>{
    if (!scanId) return
    const id = scanId
    const controller = new AbortController()
    const {signal} = controller
    let delay = 1200
    let timer = window.setTimeout(poll, delay)
    async function poll() {
      try {
        const result = await getScan(id,signal)
        if (signal.aborted) return
        if (result.status === 'idle' || !activeId(result) || result.completed !== saved) {
          const fresh = await dashboard(signal)
          if (signal.aborted) return
          // Keep a live attempt or its answer on screen until the player moves on.
          setData(current=>({...fresh,card:current?.card ?? fresh.card}))
          setJob(fresh)
          if (!activeId(fresh)) return
        } else setJob(result)
        delay = Math.min(5000,Math.ceil(delay*1.5))
      } catch (error) {
        if (signal.aborted) return
        delay = retryDelay(error)*1000
        if (!delay) {
          setFailed('Could not check analysis. Your saved progress is safe.')
          return
        }
      }
      timer = window.setTimeout(poll, delay)
    }
    return ()=>{ controller.abort(); clearTimeout(timer) }
  },[scanId,saved])

  async function scan(retryId?:string) {
    setPending(true)
    setFailed('')
    try {
      const result = await scanGames(retryId)
      if (result.status === 'idle') {
        const fresh = await dashboard()
        setData(current=>({...fresh,card:current?.card ?? fresh.card}))
        setJob(fresh)
      } else setJob(result)
    } catch (error) {
      const seconds = retryDelay(error)
      setWait(seconds)
      setFailed(seconds ? 'Training is busy. Try again in '+seconds+' seconds.' : 'Could not start analysis. Refresh to check its status.')
    } finally { setPending(false) }
  }

  return <div className="max-w-[1060px] mx-auto px-4 sm:px-6 py-8">
    <div className="mb-6 flex justify-between gap-4 flex-wrap items-center">
      <h1 className="display text-[clamp(2.2rem,5vw,3.6rem)] leading-tight">{member ? 'Your training' : 'Tactics training'}</h1>
      <div className="flex flex-wrap items-center gap-4">
      <Link className="action" to="/progress">{member ? 'View progress' : 'Explore sample progress'}</Link>
      {!member ? <Link className="text-gold-light" to="/login?next=training">Sign in for personal lessons</Link> :
        !scanId && !complete && !!data?.remaining && <button className="action primary" disabled={pending || !!wait} onClick={()=>scan()}>Analyze my games</button>}
      {!complete && (job?.status === 'failed' || job?.status === 'partial') &&
        <button className="action" disabled={pending || !!wait} onClick={()=>scan(job.scanId)}>Retry failed games</button>}
      </div>
    </div>
    {failed && <p role="alert" className="mb-4">{failed} <button disabled={!!wait} className="action" onClick={reload}>Refresh</button></p>}
    {job && <ScanProgress scan={job}/>}
    {!member ? <TrainingBoard key={refresh} initial={example} onNext={reload} onComplete={()=>{}}/> :
      !data && !failed ? <p role="status">Loading training…</p> :
      data && <>
        {data.card ? <TrainingBoard key={refresh} initial={data.card} onNext={reload} onComplete={()=>setComplete(true)}/> :
          !scanId && <div className="rounded-xl p-6 md:p-10 bg-dark-card border border-dark-border space-y-4">
            <p className="eyebrow">Stockfish 18 Lite</p>
            <h2 className="display text-3xl">{data.remaining ? 'Find a missed chance' : data.upcoming ? 'You’re caught up' :
              data.scanned ? 'No clear tactic found' : job?.status === 'failed' ? 'No puzzle available' : 'Play your first game'}</h2>
            <p className="text-stone-300 max-w-xl">{data.upcoming ? 'Next review · '+new Date(data.upcoming).toLocaleString() :
              'Complete an online game, then analyze it here. Each game can yield one puzzle when the engine finds a clear improvement.'}</p>
            <Link className="action" to="/lobby">Play online</Link>
          </div>}
        {!complete && <>
          <Progress data={data}/>
          <p className="text-sm mt-5 leading-relaxed text-stone-400">Each scan checks up to three games needing analysis among your last twelve completed online games with moves. Stockfish considers your last forty turns per game. Close alternatives are skipped. Scores depend on the search budget.</p>
        </>}
      </>}
  </div>
}

export default function Training() {
  const { user, loading } = useAuth()
  if (loading) return <p className="p-8" role="status">Loading…</p>
  return <TrainingPlan key={user?.id || 'guest'} member={!!user}/>
}
