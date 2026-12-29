import { useSiteSkin } from '@/hooks/useSiteSkin'

export function Brand() {
  const {active} = useSiteSkin()
  return <span className="sm-brand" aria-label="生漫">
    {active==='classic'?<svg viewBox="0 0 50 48" fill="none" aria-hidden>
      <g transform="rotate(-8 24 24)" stroke="#161617" strokeWidth="3.1" strokeLinejoin="round">
        <path d="M5 16Q5 7 15 7H35Q45 7 45 17V28Q45 38 36 38H24L13 45L14 38Q5 37 5 28Z" fill="#ffda20"/>
        <path d="M16 19V24M31 19V24M21 28Q24 31 27 28" strokeLinecap="round"/>
        <path d="M37 13L43 4M43 15L49 11" strokeLinecap="round"/>
      </g>
    </svg>:<svg viewBox="0 0 50 50" fill="none" aria-hidden>
      <path d="M6 20Q5 11 17 11H33Q45 11 45 23V29Q45 41 32 41H21L11 47L12 39Q5 38 5 28Z" fill="currentColor"/>
      <path d="M24 13Q12 12 13 2Q25 2 24 13ZM26 13Q27 1 40 3Q37 13 26 13Z" fill="currentColor"/>
      <path d="M17 23v4M33 23v4M22 30q3 4 6 0" stroke="white" strokeWidth="2.4" strokeLinecap="round"/>
      <path d="M9 29l4 0M36 29l4 0" stroke="#ffd7ac" strokeWidth="2.6" strokeLinecap="round"/>
    </svg>}
    <b>生漫</b>
  </span>
}
