import { memo } from 'react'

const names: Record<string, string> = {
  p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king',
}

function Piece({ code }: { code: string }) {
  const white = code === code.toUpperCase()
  const kind = code.toLowerCase()
  const detail = white ? '#342921' : '#dfc49a'
  return (
    <g fill={white ? '#fff7df' : '#28211e'} stroke="#241c17" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
      {kind === 'p' && <path d="M13 41 Q12 35 20 32 Q25 28 25 22 A8 8 0 1 1 35 22 Q35 28 40 32 Q48 35 47 41Z"/>}
      {kind === 'r' && <>
        <path d="M12 7h8v6h6V7h8v6h6V7h8v12l-7 5 1 12 4 5H14l4-5 1-12-7-5Z"/>
        <path d="M14 19h32M19 24h22M18 36h24" stroke={detail}/>
      </>}
      {kind === 'b' && <>
        <path d="M15 41q7-3 8-9C9 24 23 14 30 8c8 7 21 17 7 24q1 6 8 9Z"/>
        <circle cx="30" cy="7" r="3.3"/>
        <path d="M35 15l-7 10m-5 7h14m-15 4h16" fill="none" stroke={detail}/>
      </>}
      {kind === 'n' && <>
        <path d="M14 41c0-10 13-12 12-22L16 29l-7-4 6-11 6-3 2-7 6 5c15 1 19 15 19 32Z"/>
        <path d="M32 14q9 6 10 21M23 16l-3 1m-8 7 1-1" fill="none" stroke={detail} strokeWidth="2.2"/>
      </>}
      {kind === 'q' && <>
        <path d="M16 41 9 15l12 12-1-16 8 14 2-18 3 18 8-14-2 16 12-12-7 26Z"/>
        {[[9,15],[20,11],[30,7],[41,11],[51,15]].map(([x,y]) => <circle key={x} cx={x} cy={y} r="3"/>)}
        <path d="M16 34q14-5 28 0M17 38q13-5 26 0" stroke={detail} fill="none"/>
      </>}
      {kind === 'k' && <>
        <path d="M30 3v12m-6-7h12" strokeWidth="3"/>
        <path d="M16 41C12 30 3 23 11 18q7-5 15 5l-2-5q0-5 6-5t6 5l-2 5q8-10 15-5c8 5-1 12-5 23Z"/>
        <path d="M26 23l4 8 4-8M15 34q15-6 30 0M16 38q14-6 28 0" stroke={detail} fill="none"/>
      </>}
      <path d="M13 41h34q2 1 2 5l3 4v3H8v-3l3-4q0-4 2-5Z"/>
      <path d="M12 46h36" stroke={detail}/>
    </g>
  )
}

interface Props {
  fen: string
  last?: {from:string; to:string}
  flipped?: boolean
  label: string
}

export default memo(function StudyBoard({ fen, last, flipped, label }: Props) {
  const squares = Array.from(fen.split(' ')[0].split('/').join('').replace(/[1-8]/g, n => ' '.repeat(Number(n))))
  const pieces: string[] = []
  const cells = squares.map((piece, i) => {
    const file = i % 8, rank = 8 - Math.floor(i / 8)
    const square = 'abcdefgh'[file] + rank
    const x = flipped ? 7 - file : file, y = flipped ? rank - 1 : 8 - rank
    const dark = (x + y) % 2
    const active = square === last?.from || square === last?.to
    if (piece !== ' ') pieces.push((piece === piece.toUpperCase() ? 'White ' : 'Black ') + names[piece.toLowerCase()] + ' ' + square)
    return <g key={square} transform={'translate(' + x * 60 + ',' + y * 60 + ')'} data-cell={square}>
      <rect width="60" height="60" fill={active ? (dark ? '#c8a047' : '#f6d883') : (dark ? '#927057' : '#ead9bc')} />
      <g fill={dark ? '#fff0d4' : '#65492e'} fontSize="10" fontWeight="600">
        {x === 0 && <text x="3" y="11">{rank}</text>}
        {y === 7 && <text x="50" y="57">{square[0]}</text>}
      </g>
      {piece !== ' ' && <Piece code={piece} />}
    </g>
  })
  return <svg viewBox="0 0 480 480" role="img" aria-label={label} data-fen={fen} className="w-full block rounded-[3px]">
    <desc>{pieces.join(', ')}</desc>{cells}
  </svg>
})
