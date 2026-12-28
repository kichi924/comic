export function Brand({ compact = false }: { compact?: boolean }) {
  return <div className={`brand-lockup ${compact ? 'brand-lockup--compact' : ''}`} aria-label="生漫，生活入镜，故事成漫">
    <svg className="brand-mark" viewBox="0 0 52 52" role="img" aria-label="生漫标志">
      <path d="M7 10 39 5l7 34-32 8Z" fill="#ffd85a" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="m10 14 27-4 4 24-27 7Z" fill="#fff9ed" stroke="currentColor" strokeWidth="2" />
      <path d="M24 12v25M12 25l27-5" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="m33 2 3 12 3-9 4 12" fill="#ff6b62" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M16 17h4m-4 14h4m11 1h5" stroke="#4f7df3" strokeWidth="3" strokeLinecap="round" />
    </svg>
    <span className="brand-copy"><b>生漫</b>{!compact && <small>生活入镜，故事成漫</small>}</span>
  </div>
}
