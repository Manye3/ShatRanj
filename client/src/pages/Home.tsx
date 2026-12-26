import { guestSite } from '@/lib/online'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, ChevronLeft, ChevronRight, Swords, Play, BookOpen, ChartNoAxesColumn } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import StudyBoard from '@/components/game/StudyBoard'
import { buildInfo } from '@/lib/api'
import positions from '@/lib/demoPositions.json'

export default function Home() {
  const { user, loading, unavailable } = useAuth()
  const [ply, setPly] = useState(9)
  const [revision, setRevision] = useState('')
  useEffect(() => { if (!guestSite) buildInfo().then(setRevision).catch(() => {}) }, [])
  const move = positions[ply - 1]
  return (
    <div className="welcome">
      <div className="mx-auto w-full max-w-[1120px] grid items-center gap-10 lg:gap-20 md:grid-cols-[1fr_46%] px-6 py-10 lg:py-16">
        <section>
          <p className="eyebrow"><span aria-hidden="true">◆</span> Chess club</p>
          <h1 className="display mt-5 text-[clamp(2.6rem,13vw,3.5rem)] md:text-[clamp(2.5rem,5.55vw,5.15rem)] leading-[1.02]">
            Play a game.<br/><em className="text-gold-light">Learn a move.</em>
          </h1>
          <p className="mt-6 max-w-md text-base md:text-lg leading-relaxed text-stone-300">
            Play a friend or practice against 16 bots. Turn missed chances from your online games into puzzles and track what you remember.
          </p>
          <div className="flex flex-wrap gap-3 mt-8">
            <Link className="action primary" to="/play-ai"><Play size={16} fill="currentColor"/>Play vs AI</Link>
            <Link className="action" to="/lobby"><Swords size={18}/> Play Online</Link>
          </div>
          <p className="text-sm mt-4 text-stone-400">No account needed for practice or review.</p>
          <Link className="mt-8 border-t border-white/15 flex items-center gap-3 pt-6 text-gold-light group max-w-sm" to="/review">
            <BookOpen size={19}/> Review a game or import PGN <ArrowRight className="group-hover:translate-x-1 transition-transform" size={17}/>
          </Link>
          <Link className="mt-4 flex items-center gap-3 text-gold-light" to="/training">
            <span className="text-xl" aria-hidden="true">♞</span> Try a training puzzle <ArrowRight size={17}/>
          </Link>
          {!loading && !unavailable && <Link className="mt-4 flex items-center gap-3 text-gold-light" to="/progress">
            <ChartNoAxesColumn size={19}/> {user ? 'View your progress' : 'Explore sample progress'} <ArrowRight size={17}/>
          </Link>}
          {revision && <p className="mt-6 text-xs text-stone-400 font-mono">Build {revision}</p>}
        </section>
        <section aria-label="Interactive game preview" className="max-w-[500px] w-full mx-auto">
          <div className="flex justify-between items-center mb-3">
            <h2 className="display text-2xl">Légal’s mate</h2>
            <span className="text-sm text-stone-300 tabular-nums">{ply} / {positions.length}</span>
          </div>
          <div className="wood"><StudyBoard label={'Légal’s mate after ' + move.label} fen={move.fen} last={move}/></div>
          <div className="flex justify-between items-center mt-3 gap-3">
            <button aria-label="Previous preview move" className="icon-action" disabled={ply === 1} onClick={() => setPly(ply - 1)}><ChevronLeft/></button>
            <Link aria-live="polite" className="text-center text-sm hover:underline underline-offset-4" to={'/review?ply=' + ply}>
              <strong className="text-gold-light">{move.label}</strong> · {ply === 13 ? 'Checkmate' : ply === 9 ? 'The queen sacrifice' : 'Review this move'}
            </Link>
            <button aria-label="Next preview move" className="icon-action" disabled={ply === positions.length} onClick={() => setPly(ply + 1)}><ChevronRight/></button>
          </div>
        </section>
      </div>
    </div>
  )
}
