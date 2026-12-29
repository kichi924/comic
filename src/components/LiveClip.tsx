import { useEffect, useRef, useState } from 'react'
import type { ComicPanel } from '@/types'

// Local playback seeks the original blob. Shared playback only receives the
// selected stills and never needs the original file or its audio.
export function LiveClip({ panel, onFailure }: { panel: ComicPanel, onFailure: () => void }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [useFrames, setUseFrames] = useState(!panel.motionSrc)
  const [frame, setFrame] = useState(0)
  const { liveFrames, clipStart, clipEnd, motionSrc } = panel
  useEffect(() => {
    if (useFrames) {
      if (!liveFrames || liveFrames.length < 2) { onFailure(); return }
      const timer = window.setInterval(() => setFrame(value => (value + 1) % liveFrames.length), 1000 / 6)
      return () => window.clearInterval(timer)
    }
    const video = ref.current
    if (!video) return
    let active = true
    let animation = 0
    const timeout = window.setTimeout(() => {
      if (video.readyState < 2) setUseFrames(true)
    }, 8000)
    const play = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : Infinity
      const end = Math.min(duration, clipEnd ?? ((clipStart ?? 0) + 2.4))
      const start = Math.max(0, Math.min(clipStart ?? 0, end - .25))
      if (!(end > start)) { setUseFrames(true); return }
      video.currentTime = start
      void video.play().catch(() => { if (active) setUseFrames(true) })
      const loop = () => {
        if (!video.seeking && video.readyState >= 2 && (video.ended || video.currentTime >= end || video.currentTime < start - .02)) {
          video.currentTime = start
          if (video.paused) void video.play().catch(() => { if (active) setUseFrames(true) })
        }
        animation = requestAnimationFrame(loop)
      }
      animation = requestAnimationFrame(loop)
    }
    if (video.readyState >= 1) play()
    else video.addEventListener('loadedmetadata', play, { once: true })
    return () => {
      active = false
      video.removeEventListener('loadedmetadata', play)
      window.clearTimeout(timeout)
      cancelAnimationFrame(animation)
      video.pause()
    }
  }, [useFrames, liveFrames, clipStart, clipEnd, motionSrc, onFailure])
  // Keep the active sequence mounted so that private, no-store assets do not
  // need to be requested again every time the clip loops.
  if (useFrames) return <>{liveFrames?.map((src, i) =>
    <img key={i} className="sm-live-media" src={src} onError={onFailure} alt="原片节选"
      style={{ visibility: frame === i ? 'visible' : 'hidden' }} />)}</>
  return <video className="sm-live-media" ref={ref} src={motionSrc} muted playsInline preload="auto" onError={() => setUseFrames(true)} aria-label="原片节选" />
}
