import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, Target } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { getInsights, type Insights, type Rate } from '@/lib/api'

function percent(data:Rate) {
  return data.percent === null ? '—' : data.percent + '%'
}
function ratio(data:Rate) {
  return data.chances ? data.found+' of '+data.chances : 'No chances'
}
function date(at:string|Date) {
  return new Date(at).toLocaleDateString(undefined,{day:'numeric', month:'short',year:'numeric'})
}

function Comparison({label,data}:{label:string;data:Rate}) {
  return <div>
    <div className="flex justify-between flex-wrap gap-1 text-sm mb-2">
      <span className="text-stone-300">{label}</span>
      <span className="tabular-nums">{ratio(data)} · {percent(data)}</span>
    </div>
    <div className="h-2 rounded bg-stone-700 overflow-hidden" aria-hidden="true">
      <div className="h-full bg-gold-light" style={{width:(data.percent ?? 0)+'%'}}/>
    </div>
  </div>
}

function Results({data}:{data:Insights}) {
  const [index, setIndex] = useState(0)
  const [game, setGame] = useState(data.games - 1)
  const chart = useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const strip = chart.current
    const bar = strip?.children[game] as HTMLElement|undefined
    if (!strip || !bar) return
    const reveal = () => {
      const left = bar.offsetLeft
      const right = left + bar.offsetWidth
      if (left < strip.scrollLeft) strip.scrollLeft = left
      else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(strip)
    return ()=>observer.disconnect()
  },[game])
  if (!data.games) return <section className="rounded-xl bg-dark-card border border-dark-border p-7 space-y-5">
    <h2 className="display text-3xl">Start with a finished game</h2>
    <p className="max-w-xl text-stone-300">Analyze an online game in Training to see your first results. Games analyzed before this feature need another scan. Your existing puzzles and practice history stay intact.</p>
    <Link to="/training" className="action primary">Open training</Link>
  </section>
  const group = data.groups[index]
  const selected = group.series[game]
  const {transfer, delta} = group
  const windowSize = data.size+(data.size===1?' game':' games')
  return <div className="space-y-6">
    <p className="text-stone-300">{data.games===1 ? 'First' : 'Latest '+data.games} {data.games===1 ? 'game' : 'games'} with full analysis · {data.turns} {data.turns===1?'turn':'turns'} examined</p>
    <div className="flex gap-2 flex-wrap" role="group" aria-label="Choice type">
      {data.groups.map((g,i)=><button key={g.theme} onClick={()=>setIndex(i)} aria-pressed={index === i}
        className={'action !px-3 !py-2 '+(index===i?'primary':'')}>{g.theme}</button>)}
    </div>
    <section aria-label="Game trends" className="rounded-xl border border-stone-700 bg-dark-card p-5 sm:p-7 grid grid-cols-1 md:grid-cols-[1.4fr_1fr] gap-8">
      <div>
        <p className="eyebrow">Choices matched</p>
        <div className="flex gap-4 flex-wrap items-center" aria-live="polite">
          <h2 className="display text-6xl text-gold-light tabular-nums">{percent(group)}</h2>
          <p className="text-stone-300">{ratio(group)} · {group.theme}</p>
        </div>
        <p className="text-sm text-stone-400 mt-3">How often you found the move Stockfish preferred in a position with a clear choice.</p>
        <div ref={chart} role="group" aria-label="Select a game, oldest first" className="relative my-5 flex gap-1 items-end overflow-x-auto py-1">
          {group.series.map((point,i)=><button key={i} onClick={()=>setGame(i)}
            className={'relative flex-1 min-w-[32px] h-28 rounded-sm overflow-hidden focus-visible:!outline-offset-[-4px] '+(i===game?'bg-stone-600':'bg-white/5 hover:bg-white/15')}
            aria-label={'Game '+(i+1)+' · '+date(point.at)+' · '+ratio(point)} aria-pressed={i===game}>
            <span className={'absolute bottom-0 inset-x-0 '+(point.percent===null?'bg-stone-500':i===game?'bg-gold-light':'bg-[#8eb6a5]')}
              style={{height:point.percent===null?'1px':point.percent===0?'4px':point.percent+'%'}}/>
          </button>)}
        </div>
        <div className="flex items-center justify-between gap-2">
          <button aria-label="Previous game" className="icon-action" disabled={game===0} onClick={()=>setGame(game-1)}>←</button>
          <p className="text-center text-sm tabular-nums" role="status">{date(selected.at)}<br/>{ratio(selected)} · {percent(selected)}</p>
          <button aria-label="Next game" className="icon-action" disabled={game===data.games-1} onClick={()=>setGame(game+1)}>→</button>
        </div>
        <p className="text-xs text-stone-400 mt-3">Oldest to newest. Scroll or use the arrows to select a game. Gray marks mean no opportunity of this type.</p>
      </div>
      <div className="space-y-5">
        <h2 className="display text-3xl">Change over time</h2>
        {data.size > 0 && <>
          <Comparison label={'Latest '+windowSize} data={group.recent}/>
          <Comparison label={'Previous '+windowSize} data={group.previous}/>
        </>}
        {delta===null ? <p className="text-stone-300 text-sm">A comparison needs three games and five chances in each period.</p> :
          <p className="text-gold-light text-lg tabular-nums">{delta>0?'+':''}{delta} percentage {Math.abs(delta)===1?'point':'points'}</p>}
        {transfer && <div className="border-t border-dark-border pt-4 space-y-4">
          <h3>Practice started {date(transfer.since)}</h3>
          <Comparison label="Before practice" data={transfer.before}/>
          <Comparison label="After practice" data={transfer.after}/>
          <p className="text-xs text-stone-400">Grouped by match finish time around the first recorded practice of this theme in these games.</p>
        </div>}
      </div>
    </section>
    <div className="grid gap-5 sm:grid-cols-2">
      <section className="rounded-xl border border-stone-700 p-5 space-y-3">
        <p className="eyebrow flex gap-2 items-center"><Target size={17}/>Training focus</p>
        <h2 className="display text-3xl">{data.focus?.theme ?? 'Keep playing'}</h2>
        {data.focus ? <>
          <p className="text-sm text-stone-300">You chose a different move in {data.focus.missed} of {data.focus.chances} {data.focus.chances===1?'position':'positions'} of this type {data.games===1?'in your game':'across your latest '+Math.min(10,data.games)+' analyzed games'}.</p>
          <p>{data.focus.advice}</p>
        </> : <p>Scan more games to identify a recurring missed opportunity.</p>}
        <Link className="action" to="/training">Open training</Link>
      </section>
      <section className="rounded-xl border border-stone-700 p-5 space-y-3">
        <p className="eyebrow">Delayed recall</p>
        <h2 className="display text-3xl">{data.recall.chances ? data.recall.found+' of '+data.recall.chances+' solved unaided' : 'Awaiting a review'}</h2>
        <p className="text-stone-300 text-sm">Only repeat attempts at least seven days after the previous session count. A first try must be correct without hints.</p>
      </section>
    </div>
    <details className="text-stone-300 text-sm leading-relaxed">
      <summary className="cursor-pointer text-gold-light">How these numbers work</summary>
      <p className="mt-3">Up to 20 scanned games, ordered by completion. Each comparison uses equally sized groups, leaving out the oldest game if the total is odd. A zero is a missed opportunity. A dash means no data.</p>
      <p className="mt-2">Stockfish checks up to 40 of your turns per game. We count immediate mates and strong engine preferences that pass two searches. Captures take priority over checks in the labels. Several moves may be playable. The stricter exercise filter keeps one clear mistake per game. These rates do not measure Elo or prove that training caused a change.</p>
    </details>
  </div>
}

function Report({example}:{example:boolean}) {
  const [data,setData] = useState<Insights>()
  const [failed,setFailed] = useState(false)
  const [attempt,setAttempt] = useState(0)
  useEffect(()=>{
    const task = new AbortController()
    getInsights(example,task.signal).then(result=>{if (!task.signal.aborted) setData(result)})
      .catch(()=>{if (!task.signal.aborted) setFailed(true)})
    return ()=>task.abort()
  },[example,attempt])
  return <div className="max-w-[1060px] mx-auto px-4 sm:px-6 py-8 space-y-5">
    <Link to="/training" className="inline-flex items-center gap-1 text-gold-light"><ChevronLeft size={16}/>Training</Link>
    <h1 className="display text-5xl">{example?'Sample progress':'Your progress'}</h1>
    {example && <p className="p-3 border border-stone-600 text-sm rounded-lg text-stone-300">Illustration using fictional games. Sign in and analyze your matches to see your own progress.</p>}
    {failed ? <p role="alert">Unable to load progress. Check your sign-in or connection. <button className="action" onClick={()=>{setFailed(false);setAttempt(attempt+1)}}>Retry</button></p> :
      data ? <Results data={data}/> : <p role="status">Loading progress…</p>}
  </div>
}

export default function Progress(){
  const {loading,user} = useAuth()
  return loading ? <p role="status">Loading…</p> : <Report key={user?.id ?? 'guest'} example={!user}/>
}
