import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  CirclePlay,
  CirclePause,
  Check,
  ChevronLeft,
  ChevronRight,
  Crop,
  FlipHorizontal2,
  LoaderCircle,
  RotateCcw,
  ScanLine,
  Sun,
  X,
  ZoomIn,
} from 'lucide-react'
import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny'
import type { ComicPanel } from '@/types'
import { STYLES, LEGACY_STYLES, isFilmStyle, type StyleId } from '@/lib/styles'
import { canvasToJpeg, stylizeFrame } from '@/lib/comic'
import { measure } from '@/lib/video'
import { clamp, dragCrop, drawCrop, liveWindow, originalCrop } from '@/lib/frame-studio'
import { LiveClip } from './LiveClip'
import './FrameStudio.css'

type Props = {
  file: File
  panel: ComicPanel
  index: number
  styleId: StyleId
  onApply: (patch: Partial<ComicPanel>) => void
  onClose: () => void
}
type Source = { duration: number; first: number; last: number }
type Frame = { canvas: HTMLCanvasElement; time: number }
// Reopening another panel of the same File reuses its small contact sheet only.
const filmstrips = new WeakMap<File, string[]>()
const ratios = [
  ['原片', 0],
  ['1:1', 1],
  ['3:4', 0.75],
  ['4:3', 4 / 3],
] as const
const clock = (t: number) => {
  const cs = Math.round(t * 100)
  return (
    [Math.floor(cs / 6000), Math.floor(cs / 100) % 60].map(n => String(n).padStart(2, '0')).join(':') +
    '.' +
    String(cs % 100).padStart(2, '0')
  )
}

function useFrameReader(file: File, initial: number) {
  const [source, setSource] = useState<Source>()
  const [frame, setFrame] = useState<Frame>()
  const [time, setTime] = useState(initial)
  const [fault, setFault] = useState('')
  const [thumbs, setThumbs] = useState<string[]>([])
  const seek = useRef<(t: number) => void>(() => {})
  useEffect(() => {
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
    let stopped = false
    let releaseFilm: (() => void) | undefined
    const start = async () => {
      const track = await input.getPrimaryVideoTrack()
      if (!track || !(await track.canDecode())) throw new Error()
      const [duration, startAt] = await Promise.all([track.computeDuration(), track.getFirstTimestamp()])
      if (stopped) return
      const first = Math.max(0, startAt),
        last = Math.max(first, duration - 0.001)
      if (!Number.isFinite(duration) || duration <= first) throw new Error()
      const scale = Math.min(1, 1440 / Math.max(track.displayWidth, track.displayHeight))
      const width = Math.round(track.displayWidth * scale),
        height = Math.round(track.displayHeight * scale)
      const main = new CanvasSink(track, { width, height, fit: 'fill', poolSize: 1 })
      const film = new CanvasSink(track, { width: 112, height: 94, fit: 'cover', poolSize: 1 })
      let target: number | null = clamp(initial, first, last)
      let running = false
      const cached = filmstrips.get(file)
      if (cached) setThumbs(cached)
      const samples = film.canvasesAtTimestamps(
        Array.from({ length: 9 }, (_, i) => first + ((i + 0.5) / 9) * (last - first))
      )
      releaseFilm = () => {
        void samples.return(undefined).catch(() => undefined)
      }
      const tiles: string[] = []
      let done = !!cached
      const tiny = document.createElement('canvas')
      tiny.width = 112
      tiny.height = 94
      // Keep only the most recent scrub request. A single decoder job takes priority over thumbnails.
      async function pump() {
        if (running) return
        running = true
        try {
          while (!stopped && (target !== null || !done)) {
            if (target !== null) {
              const wanted = target
              target = null
              try {
                const sample = await main.getCanvas(wanted)
                if (stopped || target !== null) continue
                if (!sample) throw new Error()
                // A sink can reuse this canvas on the next seek.
                const copy = document.createElement('canvas')
                copy.width = width
                copy.height = height
                copy.getContext('2d')!.drawImage(sample.canvas, 0, 0)
                setFrame({ canvas: copy, time: wanted })
              } catch {
                if (!stopped && target === null) {
                  setFrame(undefined)
                  setFault('这帧读取失败，试试左右微调。')
                }
              }
            } else {
              try {
                const entry = await samples.next()
                if (stopped) return
                if (entry.done) {
                  done = true
                  if (tiles.length === 9 && tiles.every(Boolean)) filmstrips.set(file, tiles)
                  continue
                }
                const item = entry.value
                if (!item) throw new Error()
                tiny.getContext('2d')!.drawImage(item.canvas, 0, 0)
                const jpeg = tiny.toDataURL('image/jpeg', 0.74)
                tiles.push(jpeg)
              } catch {
                tiles.push('')
                if (tiles.length >= 9) done = true
              }
              if (!stopped) setThumbs([...tiles])
            }
          }
        } finally {
          running = false
        }
      }
      setSource({ duration, first, last })
      setTime(target)
      seek.current = value => {
        target = clamp(value, first, last)
        setTime(target)
        setFault('')
        void pump()
      }
      await pump()
    }
    void start().catch(() => {
      if (!stopped) setFault('无法读取原片，请重新关联可播放的 MP4 视频。')
    })
    return () => {
      stopped = true
      releaseFilm?.()
      input.dispose()
    }
  }, [file, initial])
  return { frame, source, thumbs, time, fault, seek: (t: number) => seek.current(t) }
}

export function FrameStudio({ file, panel, index, styleId, onApply, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const picture = useRef<HTMLCanvasElement>(null)
  const dragging = useRef<{ x: number; y: number; pointer: number } | null>(null)
  const { frame, source, thumbs, time, fault, seek } = useFrameReader(file, panel.time)
  const [crop, setCrop] = useState(originalCrop)
  const [preview, setPreview] = useState<Partial<ComicPanel>>()
  const [playing, setPlaying] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const clipFailed = useCallback(() => {
    setPlaying(false)
    setError('无法播放原片预览，仍可调整和替换截图。')
  }, [])
  const ready = !!frame && frame.time === time && !fault
  const styleName = [...STYLES,...LEGACY_STYLES].find(item => item.id === styleId)?.name
  useEffect(() => {
    const modal = dialog.current!
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    modal.showModal()
    return () => {
      modal.close()
      document.body.style.overflow = overflow
    }
  }, [])
  useLayoutEffect(() => {
    if (frame && picture.current) drawCrop(frame.canvas, picture.current, crop)
  }, [frame, crop])

  const adjust = (next: Partial<typeof crop>) => {
    setError('')
    setPlaying(false)
    setPreview(undefined)
    setCrop(current => ({ ...current, ...next }))
  }
  const scrub = (t: number) => {
    setError('')
    setPlaying(false)
    setPreview(undefined)
    seek(t)
  }
  async function render(apply: boolean) {
    if (!source || !ready || busy || !picture.current) return
    setPlaying(false)
    if (preview) {
      if (apply) onApply(preview)
      else setPreview(undefined)
      return
    }
    setBusy(true)
    setError('')
    try {
      const canvas = picture.current
      const { usable, brightness, saturation, warmth, sharpness, detailBox, width, height } = measure(
        canvas,
        document.createElement('canvas')
      )
      if (!usable) throw new Error('这张截图细节不足，请换个时刻或缩小取景。')
      const image = await canvasToJpeg(canvas, 0.91)
      if (!dialog.current?.open) return
      let faceBox: ComicPanel['faceBox'] = null
      const styledImage = await stylizeFrame(image, styleId, undefined, box => { faceBox = box })
      if (!dialog.current?.open) return
      const patch: Partial<ComicPanel> = {
        time,
        image,
        styledImage,
        imageKey: undefined,
        styledImageKey: undefined,
        metrics: { brightness, saturation, warmth, sharpness, detailBox, width, height, motion: 0 },
        subjectBox: detailBox ?? null,
        faceBox,
        keyObjectBox: null,
        ...liveWindow(time, source.duration, source.first),
        motionType: 'video',
        liveFrames: undefined,
        redrawError: undefined,
        redrawRecipeVersion: undefined,
        redrawStyle: undefined,
        redrawStatus: undefined,
        timingEvidence: '手动选帧',
        overlayPositions: undefined,
      }
      if (apply) onApply(patch)
      else setPreview(patch)
    } catch (e) {
      setError(e instanceof Error ? e.message : '截图生成失败，请换一帧重试。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      className="frame-studio"
      aria-label="重选画面"
      onCancel={e => {
        e.preventDefault()
        onClose()
      }}
    >
      <header>
        <div>
          <b>重选画面</b>
          <span>第 {index + 1} 格</span>
        </div>
        <button aria-label="关闭取景" onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      <div className="fs-body">
        <div className="fs-stage" aria-busy={!ready && !fault}>
          <canvas
            ref={picture}
            hidden={!frame}
            aria-label="截图取景"
            tabIndex={0}
            onPointerDown={e => {
              if (!ready || busy || playing) return
              dragging.current = { x: e.clientX, y: e.clientY, pointer: e.pointerId }
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onLostPointerCapture={() => {
              dragging.current = null
            }}
            onPointerMove={e => {
              const point = dragging.current
              if (!frame || !point || point.pointer !== e.pointerId || busy) return
              const box = e.currentTarget.getBoundingClientRect()
              const dx = (e.clientX - point.x) / box.width,
                dy = (e.clientY - point.y) / box.height
              point.x = e.clientX
              point.y = e.clientY
              setPreview(undefined)
              setCrop(c => dragCrop(frame.canvas.width, frame.canvas.height, c, dx, dy))
            }}
            onKeyDown={e => {
              if (!frame || busy || playing || !e.key.startsWith('Arrow')) return
              e.preventDefault()
              adjust(
                dragCrop(
                  frame.canvas.width,
                  frame.canvas.height,
                  crop,
                  e.key === 'ArrowLeft' ? -0.05 : e.key === 'ArrowRight' ? 0.05 : 0,
                  e.key === 'ArrowUp' ? -0.05 : e.key === 'ArrowDown' ? 0.05 : 0
                )
              )
            }}
          />
          {preview && <img src={preview.styledImage} alt="本格漫画预览" />}
          {playing && source && (
            <LiveClip
              panel={{ ...panel, ...liveWindow(time, source.duration, source.first), liveFrames: undefined }}
              onFailure={clipFailed}
            />
          )}
          {ready && !busy && panel.motionSrc && (
            <button
              className="fs-motion"
              aria-pressed={playing}
              aria-label={playing ? '暂停附近原片' : '预览附近原片'}
              onClick={() => {
                setPlaying(!playing)
                setError('')
              }}
            >
              {playing ? <CirclePause size={15} /> : <CirclePlay size={15} />}原片
            </button>
          )}
          {(!ready || busy) && !fault && (
            <span>
              <LoaderCircle size={16} className="spin" />
              {busy ? '正在绘制' : '读取画面'}
            </span>
          )}
          {fault && <span role="alert">{fault}</span>}
        </div>
        <fieldset disabled={!source || busy}>
          <div className="fs-controls">
            <button
              aria-label="向前微调 0.05 秒"
              disabled={!source || time <= source.first}
              onClick={() => scrub(time - 0.05)}
            >
              <ChevronLeft />
            </button>
            <output>
              {clock(time)} <small>/ {clock(source?.duration ?? 0)}</small>
            </output>
            <button
              aria-label="向后微调 0.05 秒"
              disabled={!source || time >= source.last}
              onClick={() => scrub(time + 0.05)}
            >
              <ChevronRight />
            </button>
            <button
              onClick={() => {
                scrub(panel.time)
                adjust(originalCrop)
              }}
            >
              <RotateCcw size={14} />
              重置
            </button>
          </div>
          <div className="fs-film">
            {Array.from({ length: 9 }, (_, i) =>
              thumbs[i] ? <img key={i} src={thumbs[i]} alt="" /> : <i key={i} />
            )}
            <input
              type="range"
              aria-label="视频时间轴"
              aria-valuetext={clock(time)}
              min={source?.first ?? 0}
              max={source?.last ?? 1}
              value={time}
              step="any"
              onChange={e => scrub(e.currentTarget.valueAsNumber)}
            />
          </div>
          <div className="fs-crops">
            <Crop size={17} />
            {ratios.map(([name, ratio]) => (
              <button
                key={name}
                aria-pressed={crop.ratio === ratio}
                onClick={() => adjust({ ratio, x: 0.5, y: 0.5 })}
              >
                {name}
              </button>
            ))}
            <button aria-pressed={crop.mirror} onClick={() => adjust({ mirror: !crop.mirror })}>
              <FlipHorizontal2 size={15} />
              镜像
            </button>
          </div>
          <label>
            <ZoomIn size={17} />
            缩放
            <input
              type="range"
              aria-label="截图缩放"
              min={1}
              max={3}
              step={0.01}
              value={crop.zoom}
              onChange={e => adjust({ zoom: e.currentTarget.valueAsNumber })}
            />
            <output>{crop.zoom.toFixed(2)}×</output>
          </label>
          <label>
            <Sun size={17} />
            曝光
            <input
              type="range"
              aria-label="截图曝光"
              min={-1}
              max={1}
              step={0.05}
              value={crop.exposure}
              onChange={e => adjust({ exposure: e.currentTarget.valueAsNumber })}
            />
            <output>
              {crop.exposure > 0 ? '+' : ''}
              {crop.exposure.toFixed(2)}
            </output>
          </label>
        </fieldset>
        <p>
          滑动时间轴换帧，放大后拖动画面取景。仅截图应用调整，Live 回放所选时刻的原片。替换后请核对原有台词。
        </p>
      </div>
      <footer>
        {error && <div role="alert">{error}</div>}
        <button disabled={!ready || busy} onClick={() => render(false)}>
          <ScanLine size={17} />
          {preview ? '看截图' : isFilmStyle(styleId) ? '预览胶片' : '预览漫画'}
        </button>
        <button disabled={!ready || busy} onClick={() => render(true)}>
          <Check size={17} />
          应用{styleName}
        </button>
      </footer>
    </dialog>
  )
}
