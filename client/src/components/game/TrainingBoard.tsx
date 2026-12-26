import { useState } from 'react'
import { Chess } from 'chess.js'
import { Link } from 'react-router-dom'
import { Lightbulb, RotateCcw } from 'lucide-react'
import ChessBoard from './ChessBoard'
import { attempt, explainPuzzle, type Card, type Lesson } from '@/lib/api'

export const example: Card = {
  id:'example', opponent:'Club example', turn:4, color:'w', mate:true, version:0,
  fen:'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
  misses:0, hint:null, sessions:0,
}

function tryExample(card:Card, action:string, move?:string): {card:Card; lesson?:never}|{card?:never; lesson:Lesson} {
  const next = { ...card, version:card.version+1 }
  if (action === 'hint') return { card:{ ...next, hint:'Look at the queen on h5.' } }
  const chess = new Chess(card.fen)
  if (move) chess.move(move)
  if (action !== 'reveal' && !chess.isCheckmate()) return { card:{ ...next, misses:card.misses+1 } }
  return { lesson:{
    id:card.id, perspective:'White', theme:'Missed mate', line:['Qxf7#'], original:['a3','Nxh5'],
    fact:'The bishop on c4 protects the queen on f7. Black cannot capture the queen, block the check or escape. Playing a3 instead leaves the queen hanging.',
    outcome:action === 'reveal' ? 'revealed' : card.misses || card.hint ? 'assisted' : 'clean',
  } }
}

function score(value:Lesson['best']) {
  if (!value) return null
  return value.unit === 'mate' ? (value.value < 0 ? 'Mated in ' : 'Mate in ') + Math.abs(value.value)
    : (value.value > 0 ? '+' : '') + value.value + ' cp'
}

function Variation({label, moves, value, select, ply}: {
  label:string; moves:string[]; value:Lesson['best']; select:(index:number)=>void; ply:number
}) {
  return <div className="border-t border-dark-border pt-3">
    <div className="flex justify-between text-sm mb-2"><span>{label}</span><span>{score(value)}</span></div>
    <div className="flex gap-1 flex-wrap">{moves.map((move,i)=>
      <button key={i} aria-pressed={ply === i+1} onClick={()=>select(i+1)}
        className={'py-2 px-3 rounded-md font-mono text-sm ' + (ply === i+1 ? 'bg-gold-light text-black' : 'bg-white/5 hover:bg-white/15')}>{move}</button>
    )}</div>
  </div>
}

export default function TrainingBoard({initial, onNext, onComplete}: {
  initial:Card; onNext:()=>void; onComplete:()=>void
}) {
  const [card, setCard] = useState(initial)
  const [lesson, setLesson] = useState<Lesson>()
  const [step, setStep] = useState({original:false, ply:1})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [coach, setCoach] = useState<Awaited<ReturnType<typeof explainPuzzle>>>()
  const demo = card.id === example.id
  const player = card.color === 'w' ? 'White' : 'Black'
  const board = new Chess(card.fen)
  let last = null
  if (lesson) {
    const moves = step.original ? lesson.original : lesson.line
    for (const move of moves.slice(0, step.ply)) last = board.move(move)
  }
  const note = lesson?.guidance?.[step.original?'original':'line'][step.ply-1]
  const ply = 2 * card.turn - (card.color === 'w' ? 1 : 0)
  async function submit(action:string, move?:string) {
    if (busy || lesson) return
    setBusy(true)
    setError('')
    try {
      const result = demo ? tryExample(card, action, move) : await attempt(card, action, move)
      if (result.lesson) {
        setLesson(result.lesson)
        onComplete()
      } else setCard(result.card)
    } catch { setError('Could not confirm this attempt. Reload your training to check the saved position.') }
    finally { setBusy(false) }
  }
  async function explain() {
    setBusy(true)
    try {
      const reply = await explainPuzzle(card.id)
      setCoach(reply)
    } catch { setCoach({mode:'unavailable',question:'Could not load an extra question.',analysis:'You can still play through both lines.'}) }
    finally { setBusy(false) }
  }
  return <section className="grid grid-cols-1 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-6 lg:gap-10 items-start">
    <div className="min-w-0 max-w-[580px] w-full mx-auto">
      <div className="mb-3 text-sm text-stone-300 flex justify-between gap-3">
        <span className="truncate">{demo ? card.opponent : 'vs ' + card.opponent}</span>
        <span className="shrink-0">Move {card.turn} · {board.turn()==='w' ? 'White' : 'Black'} {board.isCheckmate() ? 'is mated' : 'to play'}</span>
      </div>
      <div className="wood training-board">
        <ChessBoard key={card.version} fen={board.fen()} playerColor={card.color} lastMove={last}
          isCheck={board.isCheck()} gameOver={!!lesson} isPlayerTurn={!busy && !lesson}
          onMoveMade={(from,to,promotion)=>void submit('move',from+to+(promotion||''))}/>
      </div>
    </div>
    <div className="space-y-4 md:mt-8">
      <p className="eyebrow">{demo ? 'Sample lesson' : card.sessions ? 'Scheduled review' : 'From your game'}</p>
      {!lesson ? <>
        <h2 className="display text-4xl">{card.mate ? 'Mate in one' : 'Find the stronger move'}</h2>
        <p className="text-stone-300">{card.mate ? 'Finish the game as ' + player + ' in one move.' : 'Find the move Stockfish preferred for ' + player + '. Compare the replies after you finish.'}</p>
        <div role="status" className="space-y-2 text-gold-light">
          {card.misses > 0 && <p>{card.mate ? 'That move misses the mate.' : 'That differs from the engine line.'} Try again. · {card.misses} {card.misses===1?'try':'tries'}</p>}
          {card.hint && <p>{card.hint}</p>}
        </div>
        <div className="flex gap-2 flex-wrap">
          <button className="action" disabled={busy || !!card.hint} onClick={()=>submit('hint')}><Lightbulb size={16}/>Hint</button>
          <button className="action" disabled={busy} onClick={()=>submit('reveal')}>Show solution</button>
        </div>
        {error && <p role="alert">{error} <button className="text-gold-light" onClick={onNext}>Reload training</button></p>}
        <p className="text-sm text-stone-400">{demo ? 'This example is unscored. Play online to turn your own missed chances into puzzles.' :
          'Hints and retries count as assisted solves. Revealing the solution schedules a review tomorrow.'}</p>
      </> : <>
        <h2 className="display text-4xl" aria-live="polite">{lesson.outcome==='revealed' ? 'Solution' : lesson.outcome==='clean' ? 'First try!' : 'Solved with help'}</h2>
        <p className="text-stone-300">{lesson.fact}</p>
        <Variation label={demo ? 'Winning move' : 'Stockfish line'} moves={lesson.line} value={lesson.best}
          ply={step.original ? 0 : step.ply} select={ply=>setStep({original:false, ply})}/>
        <Variation label={demo ? 'If White waits' : 'Your move + engine replies'} moves={lesson.original} value={lesson.played}
          ply={step.original ? step.ply : 0} select={ply=>setStep({original:true, ply})}/>
        <button className="text-sm text-gold-light flex gap-2 items-center" onClick={()=>setStep({original:false,ply:0})}><RotateCcw size={15}/>Starting position</button>
        {lesson.guidance && <div className="bg-dark-card rounded-xl p-4 text-sm space-y-3">
          <p className="eyebrow">Coach notes</p>
          <p>{lesson.guidance.summary}</p>
          <div aria-live="polite" className="border-l-2 border-gold-light text-stone-300 pl-3">
            {note ? <><strong>{note.san}</strong> · {note.text}</> : 'Select a move in either line for a board explanation.'}
          </div>
          <p>{lesson.guidance.drill}</p>
        </div>}
        {lesson.game && <>
          <p className="text-xs leading-relaxed text-stone-400">{lesson.engine} · {lesson.scanNodes} scan / {lesson.confirmNodes} confirmation nodes. Scores are estimates in centipawns for {lesson.perspective}. Select moves to replay.</p>
          <div className="text-sm text-stone-300">{coach ? <div className="space-y-2">
            <p role="status">{coach.mode === 'live' ? 'Model-selected question · Board-verified answer' : 'Live commentary unavailable. Local coach'}</p>
            <details><summary className="text-gold-light cursor-pointer">{coach.question}</summary>
              <p className="mt-2">{coach.analysis}</p>
            </details>
          </div> :
            <div className="space-y-1"><p className="text-xs text-stone-400">A model can select a question using the position, line and theme. The answer comes from the board.</p>
            <button className="text-gold-light" disabled={busy} onClick={explain}>{busy ? 'Asking…' : 'Ask coach about this line'}</button></div>}</div>
          {lesson.due && <p className="text-sm">Next review · {new Date(lesson.due).toLocaleString()}</p>}
        </>}
        <div className="flex flex-wrap gap-3">
          <button className="action primary" onClick={onNext}>{demo ? 'Try again' : 'Continue training'}</button>
          {lesson.game && <Link className="action" to={'/review/'+lesson.game+'?ply='+ply}>Replay game</Link>}
        </div>
      </>}
    </div>
  </section>
}
