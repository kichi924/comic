import { ChevronDown, ScanLine } from 'lucide-react'
import type { AudioAnalysis } from '@/lib/audio'
import type { ComicPanel } from '@/types'
import './story-evidence.css'

function timecode(time: number) {
  const tenths = Math.round(time * 10)
  return `${Math.floor(tenths / 600)}:${(Math.floor(tenths / 10) % 60).toString().padStart(2, '0')}.${tenths % 10}`
}

function referencedCues(panel: ComicPanel) {
  const cues = [panel.caption.trim() ? panel.captionTranscriptIndex : null, panel.dialogue.trim() ? panel.dialogueTranscriptIndex : null, panel.sfx?.trim()&&!panel.sfxDisabled ? panel.sfxTranscriptIndex : null]
  return [...new Set(cues.filter((index): index is number => Boolean(index)))].sort((a, b) => a - b)
}

/** 作者查看的素材时间线。只在本地显示完整转写，分享页不挂载。 */
export function StoryEvidence({ panels, audio }: { panels: ComicPanel[], audio?: AudioAnalysis }) {
  if (!panels.length) return null
  const used = new Set(panels.flatMap(referencedCues))
  const dialogueCount = panels.filter(panel => panel.dialogue.trim()).length
  const hasSegments = Boolean(audio?.segments.length)
  const hasEvidence = panels.some(panel => panel.beatSummary)
  const source = audio?.source === 'subtitles' ? '导入字幕' : '原声转写'
  return <details className="story-evidence">
    <summary>
      <ScanLine size={18} aria-hidden />
      <strong>分镜解析</strong>
      <span>{panels.length} 格 · {dialogueCount} 句对白</span>
      <ChevronDown className="evidence-toggle" size={16} aria-hidden />
    </summary>
    <div className="evidence-body">
      <p>{hasEvidence ? 'AI 按时间核对画面和台词，人物与动作仍可能认错。' : '本地按清晰度和画面变化选帧。字幕标有“人名：台词”时生成对白，其他原句默认作旁白。'}
        {hasSegments && ` 本次采用 ${used.size} / ${audio!.segments.length} 条${source}。`}
        {audio?.status === 'unavailable' && ' 本机语音识别不可用，已改用画面。'}
        {audio?.source==='asr' && ' 转写按句式区分对白与旁白，未识别说话人。'}
        {panels.some(p=>p.captionSource==='创作配文'||p.dialogueSource==='创作配文') && ' 创作配文按画面节奏拟写，不代表人物原话。'}
        可在「编辑漫画」里校对台词与气泡指向。
      </p>
      <ol>
        {panels.map((panel, index) => {
          const cueIndexes = referencedCues(panel)
          return <li key={panel.id}>
            <span className="evidence-index">{String(index + 1).padStart(2, '0')}</span>
            <div>
              <small>{timecode(panel.time)} · {panel.narrativePurpose || panel.timingEvidence || panel.shot}</small>
              {panel.beatSummary && <strong>{panel.beatSummary}</strong>}
              {(panel.evidence || panel.action) && <div>画面&#x3000;{panel.evidence || panel.action}</div>}
              {panel.caption && <div>旁白&#x3000;{panel.caption} <small>{panel.captionSource !== '无' && panel.captionSource}</small></div>}
              {panel.dialogue && <div>对白&#x3000;{panel.speaker && `${panel.speaker} · `}{panel.dialogue} <small>{panel.dialogueSource && panel.dialogueSource !== '无'
                  ? panel.dialogueSource : panel.dialogueTranscriptIndex && (hasSegments ? source : '原句摘录')}</small></div>}
              {panel.sfx && !panel.sfxDisabled && <div>拟声词&#x3000;{panel.sfx} <small>{panel.sfxTranscriptIndex?'导入字幕':'漫画音效'}</small></div>}
              {cueIndexes.map(cueIndex => {
                const cue = audio?.segments[cueIndex - 1]
                return cue ? <small key={cueIndex}>原句 T{cueIndex}&#x3000;{timecode(cue.start)} – {timecode(cue.end)}&#x3000;{cue.text}</small> : null
              })}
            </div>
          </li>
        })}
      </ol>
      {audio && hasSegments && used.size < audio.segments.length && <details>
        <summary>未排入的原句（重复、无同期画面或格数不足）</summary>
        {audio.segments.map((segment, index) => used.has(index + 1) ? null : <p key={index}>{timecode(segment.start)}&#x3000;{segment.text}</p>)}
      </details>}
    </div>
  </details>
}
