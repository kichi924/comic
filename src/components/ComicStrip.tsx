import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { AudioLines, Move, Play, Square, ScanLine } from 'lucide-react'
import type { ComicPanel } from '@/types'
import { buildComicPages, LETTER_FONT, letteringLines, posterFocus, type Lettering, type OverlayKind, type PanelLayout } from '@/lib/overlay-layout'
import { ART_FONT, glyphTransform, soundInk, titleInk, type InkArt } from '@/lib/ink-art'
import { emphasisKind } from '@contracts/comic-rules'
import { SPEECH_BUBBLE_HEIGHT, SPEECH_BUBBLE_WIDTH, speechBubblePath } from '@/lib/speech-bubble'
import { imageHasVisibleContent } from '@/lib/image-content'
import { hasDisplayableComicImage } from '@/lib/comic'
import { isFilmStyle } from '@/lib/styles'
import { LivePreview } from './LivePreview'
import { LiveClip } from './LiveClip'
import './ComicStrip.css'

type StripProps = {
  title: string
  panels: ComicPanel[]
  styleId?: string
  editable?: boolean
  readOnly?: boolean
  selectedId?: string
  onReframe?: (index:number)=>void
  onSelect?: (index: number) => void
  onMoveOverlay?: (panelId: string, kind: OverlayKind, point: { x: number, y: number }) => void
  onEditOverlay?: (panelId: string, kind: 'caption' | 'dialogue' | 'sfx') => void
  onToggleMotion?: (panelId: string) => void
  onToggleSfx?: (panelId: string) => void
}

function PanelImage({ panel, index, backing = false, onUnavailable }: { panel: ComicPanel, index: number, backing?: boolean, onUnavailable?: () => void }) {
  const preferred = hasDisplayableComicImage(panel) ? panel.styledImage : panel.image
  const [failed, setFailed] = useState<string[]>([])
  const src = [preferred, panel.image].find(value => value && !failed.includes(value))
  useEffect(() => { if (!src) onUnavailable?.() }, [src, onUnavailable])
  if (!src) return <div className="manga-image-error" role="alert">第 {index + 1} 格画面读取失败，请重新打开作品</div>
  const reject = () => setFailed(previous => [...previous, src])
  return <>
    {backing && <img className="sm-screen-glow" src={src} alt="" loading={index < 3 ? 'eager' : 'lazy'} decoding="async" />}
    <img key={src} src={src} alt={`第 ${index + 1} 格 · ${panel.action || panel.scene || '漫画'}`} loading={index < 3 ? 'eager' : 'lazy'} decoding="async" fetchPriority={index < 3 ? 'high' : 'low'} onError={reject} onLoad={event => {
      try { if (!imageHasVisibleContent(event.currentTarget)) reject() }
      catch { reject() }
    }} />
  </>
}

function Ink({ art }: { art: InkArt }) {
  const id = useId()
  return <g strokeLinejoin="round" textAnchor="middle" dominantBaseline="central" fontFamily={ART_FONT} fontWeight={400}>
    <defs><g id={id}>{art.glyphs.map((g, i) =>
      <text key={i} transform={glyphTransform(g)} fontSize={g.size}>{g.text}</text>)}</g></defs>
    {art.inks.map((ink, i) => <use key={i} href={`#${id}`} x={ink.dx} y={ink.dy}
      stroke={ink.color} fill={ink.color} strokeWidth={ink.width} />)}
    {art.marks.map((mark, i) => <path key={i} d={mark.path} fill={mark.color} stroke="#161514" strokeWidth={art.outline} />)}
  </g>
}

type LetterProps = Pick<StripProps, 'styleId' | 'editable' | 'onEditOverlay' | 'onMoveOverlay'> & {
  item: Lettering
  panel: ComicPanel
  layout: PanelLayout
}

function PanelLettering({ item, panel, layout, styleId, editable, onEditOverlay, onMoveOverlay }: LetterProps) {
  const { kind, rect, width, height, bubble, subtitle } = item
  const drag = useRef<{ x: number, y: number, moved: boolean } | null>(null)
  const handleMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const start = drag.current
    if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    if (!start.moved && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return
    start.moved = true
    const frame = event.currentTarget.closest('.sm-frame')?.getBoundingClientRect()
    if (!frame) return
    onMoveOverlay?.(panel.id, kind, {
      x: Math.min(100, Math.max(0, (event.clientX - frame.left) * 100 / frame.width)),
      y: Math.min(100, Math.max(0, (event.clientY - frame.top) * 100 / frame.height * layout.height / layout.frame.height)),
    })
  }
  const edit = () => { if (kind !== 'ambience') onEditOverlay?.(panel.id, kind) }
  const sound = kind === 'ambience'
  const label = { sfx: '拟声词', caption: '旁白', dialogue: '对白', ambience: '环境声' }[kind]
  const style = {
    width: `${100 * width / layout.frame.width}%`, height: `${100 * height / layout.height}%`,
    left: `${100 * rect.x / layout.frame.width}%`, top: `${100 * rect.y / layout.height}%`,
  }
  return <svg className={`sm-letter sm-letter--${kind}`} viewBox={`0 0 ${width} ${height}`} style={style}
    aria-label={`${label}，${kind === 'dialogue' && panel.speaker ? panel.speaker + '，' : ''}${panel[kind]}`}
    data-tail={bubble?.side} data-outside={item.outside} role={editable && kind !== 'ambience' ? 'button' : 'img'}
    tabIndex={editable && kind !== 'ambience' ? 0 : undefined}
    onPointerDown={editable && !subtitle ? event => {
      event.stopPropagation()
      drag.current = { x: event.clientX, y: event.clientY, moved: false }
      event.currentTarget.setPointerCapture(event.pointerId)
    } : undefined}
    onPointerMove={editable && !subtitle ? handleMove : undefined}
    onPointerCancel={() => { drag.current = null }}
    onClick={editable ? event => {
      event.stopPropagation()
      if (!drag.current?.moved) edit()
      drag.current = null
    } : undefined}
    onKeyDown={editable ? event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); edit() }
    } : undefined}
  >
    {subtitle ? <g fontFamily={LETTER_FONT} fill={subtitle.color} fontWeight={subtitle.weight}
      textAnchor="middle" dominantBaseline="central">
      {letteringLines(item).map((line, i) => <text key={i} x={line.x} y={line.y} fontSize={line.fontSize}>{line.text}</text>)}
    </g> : <>
    {kind === 'caption' && <>
      <rect x="3" y="3" width={width - 6} height={height - 6} fill="#fffdf3" stroke="#161514" strokeWidth="5" />
      <rect x="6" y="6" width="12" height={height - 12} fill="#ffdb31" />
    </>}
    {bubble && <path className="sm-speech-outline" d={speechBubblePath(bubble.side, bubble.tip)}
      transform={`scale(${width / SPEECH_BUBBLE_WIDTH}, ${height / SPEECH_BUBBLE_HEIGHT})`}
      stroke="#161514" strokeWidth="4" strokeLinejoin="round" fill="white" />}
    {kind === 'sfx' ? <Ink art={soundInk(item, styleId)} /> : <g transform={sound ? `rotate(-7 ${width / 2} ${height / 2})` : undefined} fontFamily={LETTER_FONT}
       textAnchor={kind === 'caption' ? 'start' : 'middle'} dominantBaseline="central" strokeLinejoin="round" paintOrder="stroke fill">
      {letteringLines(item).map((line, i) => <g key={i} fontSize={line.fontSize} fontWeight={sound ? 900 : kind === 'caption' || line.speaker ? 600 : 800}>
        <text x={line.x} y={line.y} fill={line.speaker ? '#635247' : '#161514'}
          stroke={sound ? '#fff' : 'none'} strokeWidth={line.fontSize * .13}>{line.text}</text>
      </g>)}
    </g>}
    </>}
  </svg>
}

type CellProps = Omit<StripProps, 'panels' | 'title'> & {
  panel: ComicPanel
  index: number
  layout: PanelLayout
  active: boolean
  setLive: (id: string | null) => void
}

function PanelCell({ panel, index, layout, styleId, editable, selectedId, onSelect, onReframe, onMoveOverlay, onEditOverlay, onToggleMotion, onToggleSfx, active, setLive }: CellProps) {
  const frameRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState(false)
  const hasLive = Boolean(panel.motionSrc || (panel.liveFrames?.length ?? 0) > 1)
  const canPlay = panel.motionEnabled && hasLive
  const playing = active && canPlay
  const fail = useCallback(() => { setError(true); setLive(null) }, [setLive])
  const toggle = () => { setError(false); setLive(playing ? null : panel.id) }
  useEffect(() => {
    if (!playing || !frameRef.current || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(entries => { if (!entries[0]?.isIntersecting) setLive(null) })
    observer.observe(frameRef.current)
    return () => observer.disconnect()
  }, [playing, setLive])
  const emphasis = emphasisKind(panel)
  const selected = selectedId === panel.id
  const redraw = panel.redrawStatus
  const status = redraw === 'pending' ? '等待重绘' : redraw === 'processing' ? '重绘中' : redraw === 'degraded' ? '原片' : ''
  const number = index + 1
  const screen = layout.screen
  const picture = <>
    <PanelImage panel={panel} index={index} backing={screen?.fit === 'contain'} />
    {!screen && !playing && emphasis && <div className={`manga-impact manga-impact--${emphasis}`} aria-hidden="true" />}
    {playing && <LiveClip panel={panel} onFailure={fail} />}
  </>
  return <article className={`sm-cell sm-cell--${panel.layout || 'full'} ${selected ? 'is-selected' : ''}`}
    data-panel-id={panel.id} data-motion={playing ? 'playing' : canPlay ? 'ready' : 'off'}
    aria-label={`第 ${number} 格`}>
    <div className="sm-sheet" style={{ aspectRatio: `${layout.frame.width} / ${layout.height}` }}>
      <div ref={frameRef} className="sm-frame" style={{ '--sm-picture-height': `${100 * layout.frame.height / layout.height}%` } as CSSProperties}>
        {screen ? <div className="sm-screen" style={{
          top: `${100 * screen.y / layout.height}%`, height: `${100 * screen.height / layout.height}%`,
          '--sm-screen-fit': screen.fit, '--sm-screen-position': `${screen.position}%`,
        } as CSSProperties}>{picture}</div> : picture}
        {(editable || canPlay) && <button type="button" className="sm-frame-hit"
          aria-label={editable ? `编辑第 ${number} 格` : playing ? `停止第 ${number} 格 Live` : `播放第 ${number} 格 Live`}
          onClick={() => editable ? onSelect?.(index) : toggle()} />}
        {layout.lettering.map(item => <PanelLettering styleId={styleId} key={item.kind}
          item={item} panel={panel} layout={layout} editable={editable} onMoveOverlay={onMoveOverlay} onEditOverlay={onEditOverlay} />)}
      </div>
    </div>
    {(canPlay || editable) && <div className="sm-panel-tools">
      {editable && <button type="button" onClick={() => onSelect?.(index)} aria-label={`第 ${number} 格设置`}><Move size={12} />{number}</button>}
      {editable && onReframe && <button type="button" onClick={()=>onReframe(index)} aria-label={`第 ${number} 格重选画面`}><ScanLine size={14}/>选帧</button>}
      {canPlay && !playing && <LivePreview key={panel.id+':'+panel.time} panel={panel} index={index}/>}
      {editable && status && <small>{status}</small>}
      {canPlay && <button type="button" className="sm-replay" aria-pressed={!!playing} onClick={toggle} aria-label={`第 ${number} 格${playing ? '暂停' : '播放'}原片节选`}>
        {playing ? <Square size={10} fill="currentColor" /> : <Play size={10} fill="currentColor" />} LIVE{!editable && <span>{playing ? screen ? '返回电影' : '返回漫画' : '原片回放'}</span>}
      </button>}
      {editable && <>
        <button type="button" disabled={!hasLive} aria-pressed={!!canPlay}
          onClick={() => { if (playing) setLive(null); onToggleMotion?.(panel.id) }}
          aria-label={`第 ${number} 格切换为${canPlay ? '静态' : 'Live'}`}>{canPlay ? '转静态' : hasLive ? '开 Live' : '静态'}</button>
        <button type="button" onClick={() => onToggleSfx?.(panel.id)} aria-pressed={Boolean(panel.sfx && !panel.sfxDisabled)} aria-label={`第 ${number} 格${panel.sfx && !panel.sfxDisabled ? '关闭' : '添加'}拟声词`}>
          <AudioLines size={13} />拟声词
        </button>
      </>}
    </div>}
    {!editable && redraw==='degraded' && <p className="sm-clip-error" role="status">原片 · 本格未通过重绘</p>}
    {error && <p role="status" className="sm-clip-error">原片暂不可用，已恢复{screen ? '电影画面' : '漫画'}</p>}
  </article>
}

export function ComicStrip({ title, panels, styleId, editable = false, readOnly, ...actions }: StripProps) {
  const [live, setLive] = useState<string | null>(null)
  const [coverIndex, setCoverIndex] = useState(0)
  const nextCover = useCallback(() => setCoverIndex(index => index + 1), [])
  const editing = editable && !readOnly
  const coverPanel = panels[coverIndex]
  const teaser=panels.findIndex(panel=>panel.motionEnabled && (panel.motionSrc || (panel.liveFrames?.length??0)>1))
  const titleStyleId = styleId || panels.find(panel => panel.redrawStyle)?.redrawStyle || 'noir'
  const film = isFilmStyle(titleStyleId)
  const focus = film && coverPanel ? posterFocus(coverPanel) : null
  const displayTitle = title.trim() || (film ? '我的电影' : '我的漫画')
  const art = titleInk(displayTitle, titleStyleId)
  const brand = film ? 'SHENGMAN / CINEMA' : 'SHENGMAN / ORIGINAL'
  const pages = buildComicPages(panels, titleStyleId)
  const titleHeading = <h1 className="manga-art-title" aria-label={displayTitle}>
    <svg viewBox={`0 0 ${art.width} ${art.height}`} aria-hidden="true"><Ink art={art} /></svg>
  </h1>
  return <div className={`manga-page sm-comic ${film ? 'sm-cinema' : ''} ${editing ? 'manga-page--editing' : ''}`}>
    {editing || !coverPanel ? <header className="manga-title"><span>{brand}</span>{titleHeading}</header>
      : <section id="comic-cover" data-testid="comic-cover" className="manga-cover" aria-label={`${film ? '电影' : '漫画'}封面，${displayTitle}`}
          style={focus ? { '--sm-poster-focus': `${focus.x * 100}% ${focus.y * 100}%` } as CSSProperties : undefined}>
        <PanelImage panel={coverPanel} index={coverIndex} onUnavailable={nextCover} />
        {teaser>=0 && !live && <LivePreview panel={panels[teaser]} index={teaser}/>}
        <div className="manga-cover-label"><b>生漫</b><span>{brand}</span></div>
        <div className="manga-cover-copy">
          {titleHeading}
          <p>{pages.length} 页 · {panels.length} 格</p>
        </div>
      </section>}
    {pages.map(group => <section className="sm-chapter" key={group.page} aria-label={`${film ? '电影' : '漫画'}第 ${group.page} 页`}>
      <div className="sm-page-number"><b>{String(group.page).padStart(2, '0')}</b><span>{film ? 'REEL' : 'PAGE'}</span></div>
      <div className="sm-grid">
        {group.panels.map(item => <PanelCell styleId={titleStyleId} key={item.panel.id} {...item} {...actions}
          editable={editing} active={live === item.panel.id} setLive={setLive} />)}
      </div>
    </section>)}
    <footer className="manga-finish"><b>完</b><span>{film ? '生漫 · 把生活拍成电影' : '生漫 · 把生活画成漫画'}</span></footer>
  </div>
}
