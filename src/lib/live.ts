import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny'
import type { ComicPanel } from '@/types'

// Explicit opt-in only. Decode a short silent sequence for each selected cell.
// Neither the video blob, the browser's object URL nor the soundtrack leaves the device.
export async function liveSequences(file: File, panels: ComicPanel[]) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('无法读取原片，建议改为静态分享')
    const duration = await track.computeDuration()
    const scale = Math.min(1, 448 / Math.max(track.displayWidth, track.displayHeight))
    const width = Math.round(track.displayWidth * scale), height = Math.round(track.displayHeight * scale)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    const sink = new CanvasSink(track, {width, height, fit:'fill', poolSize:2})
    const live = []
    for (const [index,panel] of panels.entries()) {
      if (!panel.motionEnabled || !panel.motionSrc || live.length >= 4) continue
      const start = Math.max(0, Math.min(duration - 1.5, panel.clipStart ?? panel.time))
      const times = Array.from({length:9}, (_,i)=>start + i*Math.min(1.5,duration)/9)
      const frames:string[] = []
      for await (const item of sink.canvasesAtTimestamps(times)) {
        if (!item) continue
        ctx.drawImage(item.canvas,0,0,width,height)
        const frame = canvas.toDataURL('image/jpeg',.69)
        frames.push(frame.length < 85000 ? frame : canvas.toDataURL('image/jpeg',.43))
      }
      if (frames.length < 2) throw new Error('Live 取帧未完成，请改用静态分享')
      live.push({index,frames})
    }
    return live
  } finally { input.dispose() }
}
