import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Move, Play } from 'lucide-react'
import type { ComicPanel } from '@/types'
import { dialogueTailSide, getOverlayLayout, overlayStyle, panelAspectRatio, sfxFontSize, type OverlayKind } from '@/lib/overlay-layout'
import { balanceHalfPanels, emphasisKind } from '@contracts/comic-rules'
import { SPEECH_BUBBLE_HEIGHT, SPEECH_BUBBLE_WIDTH, speechBubblePath } from '@/lib/speech-bubble'
import { imageHasVisibleContent } from '@/lib/image-content'

function PanelImage({ panel, index, onUnavailable }: { panel: ComicPanel, index: number, onUnavailable?: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const notifiedUnavailable = useRef('')
  const [videoFailed, setVideoFailed] = useState(false)
  const preferredImage = panel.styledImage || panel.image
  const [imageSrc, setImageSrc] = useState(preferredImage)
  const [imageFailed, setImageFailed] = useState(false)
  const useVideo = Boolean(panel.motionEnabled && panel.motionType === 'video' && panel.motionSrc && !videoFailed)
  useEffect(() => setVideoFailed(false), [panel.motionSrc])
  useEffect(() => { setImageSrc(preferredImage); setImageFailed(false) }, [preferredImage])
  useEffect(() => { if (!imageSrc) onUnavailable?.() }, [imageSrc, onUnavailable])
  useEffect(() => {
    const image = imageRef.current
    if (!image?.complete || !image.naturalWidth) return
    try { if (!imageHasVisibleContent(image)) rejectImage() }
    catch { rejectImage() }
  }, [imageSrc])
  useEffect(() => {
    if (!useVideo) return
    const video = videoRef.current
    if (!video) return
    const start = panel.clipStart || 0
    const end = Math.max(start + 0.5, panel.clipEnd || start + 2.4)
    const restart = () => { if (video.currentTime >= end || video.currentTime < start) video.currentTime = start }
    const begin = () => { video.currentTime = start; void video.play().catch(() => undefined) }
    video.addEventListener('loadedmetadata', begin)
    video.addEventListener('timeupdate', restart)
    // 只让视口内的一格解码和播放；整页自动播放会在 iOS 同时占用多个视频解码器。
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      if (entries[0]?.isIntersecting) {
        if (video.readyState >= 1) begin()
        else video.load()
      } else video.pause()
    }, { rootMargin: '120px 0px', threshold: 0.01 })
    if (observer) observer.observe(video)
    else if (video.readyState >= 1) begin()
    return () => {
      observer?.disconnect()
      video.pause()
      video.removeEventListener('loadedmetadata', begin)
      video.removeEventListener('timeupdate', restart)
    }
  }, [panel.clipStart, panel.clipEnd, panel.motionSrc, useVideo])
  const className = panel.motionEnabled && panel.motionType !== 'video' ? `living-image living-image--${panel.motionEffect || 'drift'}` : ''
  if (useVideo) return <video key={panel.motionSrc} ref={videoRef} className="living-video" src={panel.motionSrc} muted loop playsInline preload="none" onError={() => setVideoFailed(true)} aria-label={`第 ${index + 1} 格视频节选`} />
  if (imageFailed || !imageSrc) return <div className="manga-image-error" role="img" aria-label={`第 ${index + 1} 格画面读取失败`}>第 {index + 1} 格画面读取失败<br />请重新打开作品，不会用空白图替代</div>
  const rejectImage = () => {
    if (panel.image && imageSrc !== panel.image) setImageSrc(panel.image)
    else {
      setImageFailed(true)
      if (notifiedUnavailable.current !== imageSrc) { notifiedUnavailable.current = imageSrc; onUnavailable?.() }
    }
  }
  return <img ref={imageRef} key={`${panel.motionEffect}-${panel.motionEnabled}`} className={className} src={imageSrc} alt={`第 ${index + 1} 格漫画`} loading={index < 3 ? 'eager' : 'lazy'} decoding="async" fetchPriority={index < 3 ? 'high' : 'low'} onError={rejectImage} onLoad={event => {
    try { if (!imageHasVisibleContent(event.currentTarget)) rejectImage() }
    catch { rejectImage() }
  }} />
}

type StripProps = {
  title: string
  panels: ComicPanel[]
  editable?: boolean
  selectedId?: string
  onSelect?: (index: number) => void
  onMoveOverlay?: (panelId: string, kind: OverlayKind, point: { x: number, y: number }) => void
}

export function ComicStrip({ title, panels, editable = false, selectedId, onSelect, onMoveOverlay }: StripProps) {
  const dragging = useRef(false)
  const [coverIndex, setCoverIndex] = useState(0)
  const previousPanels = useRef(panels)
  useEffect(() => {
    if (previousPanels.current !== panels) { previousPanels.current = panels; setCoverIndex(0) }
  }, [panels])
  const coverPanel = panels[coverIndex]
  const pages = panels.reduce<Array<{ page: number, panels: Array<{ panel: ComicPanel, index: number }> }>>((groups, panel, index) => {
    const number = panel.page || Math.floor(index / 3) + 1
    let group = groups.find(item => item.page === number)
    if (!group) { group = { page: number, panels: [] }; groups.push(group) }
    group.panels.push({ panel, index })
    return groups
  }, [])
  const dragProps = (panel: ComicPanel, kind: OverlayKind) => {
    if (!editable || !onMoveOverlay) return {}
    const move = (event: ReactPointerEvent<HTMLElement>) => {
      if (!dragging.current) return
      const box = event.currentTarget.parentElement?.getBoundingClientRect()
      if (!box) return
      onMoveOverlay(panel.id, kind, {
        x: Math.min(96, Math.max(4, (event.clientX - box.left) / box.width * 100)),
        y: Math.min(96, Math.max(4, (event.clientY - box.top) / box.height * 100)),
      })
    }
    return {
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
        event.stopPropagation(); dragging.current = true; event.currentTarget.setPointerCapture(event.pointerId); move(event)
      },
      onPointerMove: move,
      onPointerUp: (event: ReactPointerEvent<HTMLElement>) => { dragging.current = false; event.currentTarget.releasePointerCapture(event.pointerId) },
      onPointerCancel: () => { dragging.current = false },
      onClick: (event: ReactMouseEvent<HTMLElement>) => event.stopPropagation(),
      title: '拖动调整位置，避开人物与关键动作',
    }
  }
  return (
    <div className={`manga-page ${editable ? 'manga-page--editing' : ''}`}>
      {editable
        ? <header className="manga-title"><span>VIDEO COMIC · VOL. 01</span><h1>{title}</h1><p>生漫 · 生活入镜，故事成漫</p></header>
        : coverPanel && <section id="comic-cover" data-testid="comic-cover" className="manga-cover" aria-label={`漫画封面：${title}`}>
          <PanelImage panel={{ ...coverPanel, motionEnabled: false }} index={coverIndex} onUnavailable={() => setCoverIndex(index => index + 1)} />
          <div className="manga-cover-label"><b>标题封面</b><span>COVER · 00</span></div>
          <div className="manga-cover-copy"><span>SHENGMAN · ORIGINAL COMIC</span><h1>{title}</h1><p>生活入镜，故事成漫</p><small>向下阅读正文 · 第 1 页在封面之后</small></div>
        </section>}
      {pages.map(group => {
        const balanced = balanceHalfPanels(group.panels.map(item => item.panel))
        return <section className="manga-chapter" key={group.page} aria-label={`漫画第 ${group.page} 页`} style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 1100px' }}>
          <div className="manga-page-number"><span>PAGE</span><b>{String(group.page).padStart(2, '0')}</b></div>
          <div className="manga-layout" data-count={group.panels.length}>
            {balanced.map((panel, pageIndex) => {
              const index = group.panels[pageIndex].index
              const layout = getOverlayLayout(panel, index)
              const shape = panel.layout === 'half' ? 'half' : panel.layout === 'breakout' ? 'breakout' : 'wide'
              const emphasis = emphasisKind(panel)
              const tailSide = layout.dialogue ? dialogueTailSide(panel, layout.dialogue) : 'bottom'
              const selected = selectedId === panel.id
              return <article
                className={`manga-cell manga-cell--${shape} ${emphasis ? `manga-cell--${emphasis}` : ''} ${editable ? 'manga-cell--editable' : ''} ${selected ? 'manga-cell--selected' : ''}`}
                style={{ aspectRatio: String(panelAspectRatio(panel.layout)) }} key={panel.id}
                onClick={() => editable && onSelect?.(index)}
                onKeyDown={event => { if (editable && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onSelect?.(index) } }}
                role={editable ? 'button' : undefined} tabIndex={editable ? 0 : undefined} aria-label={editable ? `编辑第 ${index + 1} 格` : undefined}
                data-panel-id={panel.id} data-motion={panel.motionEnabled ? panel.motionType : 'off'}
              >
                <PanelImage panel={panel} index={index} />
                {emphasis && <div className={`manga-impact manga-impact--${emphasis}`} aria-hidden="true" />}
                {panel.motionEnabled && panel.motionType !== 'video' && <div className={`living-effect living-effect--${panel.motionEffect || 'drift'}`} aria-hidden="true" />}
                <div className="screentone" aria-hidden="true" />
                {panel.caption && <p className={`manga-caption ${editable ? 'manga-overlay--draggable' : ''}`} style={overlayStyle(layout.caption)} {...dragProps(panel, 'caption')}>{panel.caption}</p>}
                {panel.dialogue && <div className={`manga-bubble manga-bubble--${layout.dialogue.horizontal} manga-bubble--${layout.dialogue.vertical} ${editable ? 'manga-overlay--draggable' : ''}`} style={overlayStyle(layout.dialogue)} {...dragProps(panel, 'dialogue')} data-tail={tailSide}>
                  <svg className="manga-bubble-shape" viewBox={`0 0 ${SPEECH_BUBBLE_WIDTH} ${SPEECH_BUBBLE_HEIGHT}`} preserveAspectRatio="none" aria-hidden="true"><path d={speechBubblePath(tailSide)} /></svg>
                  {panel.speaker && <small>{panel.speaker}</small>}<span>{panel.dialogue}</span>
                </div>}
                {panel.ambience && <span className={`manga-ambience ${editable ? 'manga-overlay--draggable' : ''}`} style={overlayStyle(layout.ambience)} {...dragProps(panel, 'ambience')}>{panel.ambience}</span>}
                {panel.sfx && <strong className={`manga-sfx ${editable ? 'manga-overlay--draggable' : ''}`} aria-label={panel.sfx} style={{ ...overlayStyle(layout.sfx), '--sfx-size': `${sfxFontSize(panel) / 10}cqw` } as CSSProperties} {...dragProps(panel, 'sfx')}><span className="manga-sfx-outline" aria-hidden="true">{panel.sfx}</span><span className="manga-sfx-inner" aria-hidden="true">{panel.sfx}</span><span className="manga-sfx-fill" aria-hidden="true">{panel.sfx}</span></strong>}
                {editable && <span className="panel-edit-hint">{selected ? <Move size={14} /> : `${index + 1}`}</span>}
                {panel.motionEnabled && <span className="panel-live-hint"><Play size={10} fill="currentColor" /> LIVE</span>}
              </article>
            })}
          </div>
        </section>
      })}
      <footer className="manga-finish"><b>完</b><span>下一话，由你的下一段视频开始</span></footer>
    </div>
  )
}
