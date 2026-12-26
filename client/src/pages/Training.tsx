import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { dashboard, scanGames, type Dashboard } from '@/lib/api'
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

function TrainingPlan({member}:{member:boolean}) {
  const [data, setData] = useState<Dashboard>()
  const [refresh, setRefresh] = useState(0)
  const [pending, setPending] = useState(member)
  const [failed, setFailed] = useState(false)
  const [complete, setComplete] = useState(false)
  function reload() {
    setPending(member)
    setFailed(false)
    setComplete(false)
    setRefresh(r=>r+1)
  }
  useEffect(()=>{
    if (!member) return
    let active = true
    let timer:number
    async function sync() {
      try {
        const result = await dashboard()
        if (!active) return
        setData(result)
        if (result.status === 'running') timer = window.setTimeout(sync, 1800)
        else setPending(false)
      } catch {
        if (active) { setFailed(true); setPending(false) }
      }
    }
    void sync()
    return ()=>{ active = false; clearTimeout(timer) }
  }, [refresh, member])

  async function scan() {
    setPending(true)
    try { await scanGames(); reload() }
    catch { setPending(false); setFailed(true) }
  }

  return <div className="max-w-[1060px] mx-auto px-4 sm:px-6 py-8">
    <div className="mb-6 flex justify-between gap-4 flex-wrap items-center">
      <h1 className="display text-[clamp(2.2rem,5vw,3.6rem)] leading-tight">{member ? 'Your training' : 'Tactics training'}</h1>
      <div className="flex flex-wrap items-center gap-4">
      <Link className="action" to="/progress">{member ? 'View progress' : 'Explore sample progress'}</Link>
      {!member ? <Link className="text-gold-light" to="/login?next=training">Sign in for personal lessons</Link> :
        !pending && !complete && !!data?.remaining && <button className="action primary" onClick={scan}>Analyze my games</button>}
      </div>
    </div>
    {!member ? <TrainingBoard key={refresh} initial={example} onNext={reload} onComplete={()=>{}}/> :
      failed ? <p role="alert">Training could not sync. Check your connection and sign-in. <button className="action" onClick={reload}>Retry</button></p> :
      pending ? <p role="status">{data ? 'Checking your recent games with Stockfish… You can leave this page.' : 'Loading training…'}</p> :
      data && <>
        {data.status === 'failed' && <p role="alert" className="mb-4">Analysis stopped early. Your saved puzzles are safe. Try analyzing again.</p>}
        {data.card ? <TrainingBoard key={refresh} initial={data.card} onNext={reload} onComplete={()=>setComplete(true)}/> :
          <div className="rounded-xl p-6 md:p-10 bg-dark-card border border-dark-border space-y-4">
            <p className="eyebrow">Stockfish 18 Lite</p>
            <h2 className="display text-3xl">{data.remaining ? 'Find a missed chance' : data.upcoming ? 'You’re caught up' :
              data.scanned ? 'No clear tactic found' : 'Play your first game'}</h2>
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
