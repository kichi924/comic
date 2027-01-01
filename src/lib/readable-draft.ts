import { cueDistance, cueKind, nearCue, normalizedText, sourceExcerpt } from '@contracts/narration'
import { panelBudget } from '@contracts/comic-rules'
import { plan, type StoryEvent } from '@contracts/story'
import type { ComicPanel } from '@/types'
import type { ExtractedFrame } from './video'
import type { AudioAnalysis } from './audio'

/**
 * 视频一解码完成即可生成的无 AI 基础稿。
 * 空白文案是有意设计：没有画面事实和原声依据时，不写套话、不猜剧情。
 */
export function frameToReadablePanel(frame: ExtractedFrame): ComicPanel {
  return {
    ...frame,
    id: frame.id,
    styledImage: frame.image,
    caption: '',
    dialogue: '',
    speaker: '',
    ambience: '',
    subjectBox: frame.metrics.detailBox ?? null,
    sfx: '',
    shot: '中景',
    scene: '',
    action: '',
    expression: '',
    composition: '',
    evidence: '',
    timingEvidence: (frame.metrics.sceneChange ?? 0) >= .18 ? '镜头变化' : frame.metrics.motion >= .06 ? '动作变化' : '时间采样',
    dialogueSource: '无',
    dialogueTranscriptIndex: null,
    layout: 'full',
  }
}

export function buildReadableDraft(frames: ExtractedFrame[], duration: number, version: string, events: StoryEvent[] = []) {
  const planned = plan(frames.map(frame => ({ id: frame.id, time: frame.time, usable: true })), events, duration, version)
  const picks = planned.pages.flatMap(page => page.panels)
  const ids = new Set(picks.map(item => item.sourceId))
  if (planned.single) ids.add(planned.single.id)
  const anchors = new Set(picks.filter(item => item.eventIds.length).map(item => item.sourceId))
  if (frames.length) { anchors.add(frames[0].id); anchors.add(frames[frames.length - 1].id) }
  const limit = Math.min(panelBudget(duration), 14, Math.ceil(duration / 5) + 3)
  // 连续低变化画面只留一个候选，首尾、事件锚点和较长时间空档除外。
  // motion 是与上一个候选比较的 16×12 网格 RGB 平均差值，不能跳过中间的切镜。
  let lastKept: ExtractedFrame | undefined
  let variation = 0
  for (const frame of frames) {
    variation += Math.max(frame.metrics.motion, frame.metrics.sceneChange ?? 0)
    if (!ids.has(frame.id)) continue
    if (lastKept && !anchors.has(frame.id) && variation < .025 && frame.time - lastKept.time < 12) {
      ids.delete(frame.id)
      continue
    }
    lastKept = frame
    variation = 0
  }
  // 优先补上被均匀采样遗漏的切镜。已有相邻选帧时，用走势相近的一格代表这段镜头。
  const sceneCuts = frames.filter(f => (f.metrics.sceneChange ?? 0) >= .18 || f.metrics.motion >= .18)
  sceneCuts.forEach((cut, i) => {
    if (ids.size >= limit) return
    const end = sceneCuts[i + 1]?.time ?? Infinity
    const shot = frames.filter(f => f.time >= cut.time && f.time < end)
    if (shot.some(f => ids.has(f.id))) return
    const clearest = shot.sort((a,b) => (b.metrics.sharpness ?? 0) - (a.metrics.sharpness ?? 0))[0]
    ids.add(clearest.id)
  })
  // 余下格数留给动作峰值，避免反复挑中前后几乎相同的画面。

  const changes = frames.filter(frame => frame.metrics.motion > .05 || (frame.metrics.sceneChange ?? 0) >= .18)
    .sort((a, b) => b.metrics.motion - a.metrics.motion)
  for (const frame of changes) {
    if (ids.size >= limit) break
    if (frames.some(other => ids.has(other.id) && Math.abs(frame.time - other.time) < Math.min(2, duration / 12))) continue
    const sameShot = frames.some(other => {
      if (!ids.has(other.id)) return false
      const start = Math.min(other.time, frame.time)
      const end = Math.max(other.time, frame.time)
      return end - start < 6 && !frames.some(f => f.time > start && f.time <= end && Math.max(f.metrics.motion, f.metrics.sceneChange ?? 0) > .05)
    })
    if (!sameShot) ids.add(frame.id)
  }
  const panels = arrangeLocalPanels(frames.filter(frame => ids.has(frame.id)).map(frameToReadablePanel))
  return { panels, rejected: planned.rejected, uncovered: planned.uncovered, review: planned.review }
}

function arrangeLocalPanels(panels: ComicPanel[]) {
  const count = Math.ceil(panels.length / 5)
  const peak = panels.filter(panel => panel.metrics.motion > .12).sort((a, b) => b.metrics.motion - a.metrics.motion)[0]
  for (let page = 1; page <= count; page++) {
    const group = panels.slice(Math.floor((page - 1) * panels.length / count), Math.floor(page * panels.length / count))
    group.forEach(panel => {
      panel.page = page
      panel.layout = panel === peak ? 'breakout' : 'full'
    })
    // 竖屏无长句的连续镜头可成对阅读。
    for (let i = 1; i + 1 < group.length; i++) {
      const pair = group.slice(i, i + 2)
      if (pair.every(item => item.layout === 'full' && !item.dialogue && !item.speaker && item.caption.length < 7 && (item.metrics.height ?? 0) > (item.metrics.width ?? 0))) {
        pair.forEach(panel => { panel.layout = 'half' })
        break
      }
    }
  }
  return panels
}

// 只有作者导入字幕里的单一角色标签可以证明说话者。语音识别不做声纹或口型归属。
const narrator = /^(?:旁白|解说(?:员)?|画外音|独白|旁述|narrator|voice[ -]?over|v\.?o\.?)(?:\s*[：:]\s*|\s+)/i
const role = /^([\p{L}][\p{L}\d·._-]{0,11})\s*[：:]\s*(.+)$/u
const metadata = /^(?:字幕|时间|地点|提示|背景|说明|注意|音效|拟声(?:词)?|sfx|音乐|歌词|翻译|制作|导演|来源|镜头|日期|电话|地址|https?|题目|标题|场景|第.+[章节幕集]|注|画面|未知|多人|合声|众人|合唱|对话|对白)$/i

// 句式只决定显示方式，不能确定是谁说的。保留原句、原标点和完整转写索引。
// 专门处理无标点的短语音，把说明、转述和疑似多轮混合句留给作者校对。
function conversational(source: string, afterQuestion: boolean) {
  if (source.length > 48 || cueKind(source) !== 'speech' ||
    /[：:「」“”]|[。？！?!].*\p{L}/u.test(source) ||
    /^(?:旁白|解说|画外音|画面中|据说|据悉|当时|后来|那天|原来|接下来|今天(?:我们|我来|给大家)|欢迎(?:收看|来到))/.test(source) ||
    /(?:他|她|他们|她们)(?:又|曾|刚才)?(?:说|问|回答)/.test(source)) return false
  // 只在检测副本上去空白和标点，避免改变转写文本。
  const cue = normalizedText(source)
  if (!cue) return false
  if (/[?？]\s*$/.test(source) || /(?:吗|么|呢|好不好|是不是|行不行|有没有|对不对)$/.test(cue)) return true
  if (/^(?:你|您|咱们|谁|怎么|为什么|什么|在哪|要不要|能不能|可不可以|请问)/.test(cue)) return true
  if (/^(?:等一下|等等|慢点|慢一点|快看|快来|走吧|别急|小心|喂|哎呀|哇|好呀|好啊|好的|行啊|行吧|当然|没问题|没事|谢谢|对不起|再见)/.test(cue)) return true
  if (/^我(?:来帮|来啦|回来|在等|等你|想你|好想|也想|陪|帮|跟你|给你|知道了|不信|不要|也要|好饿|好累|好冷|害怕|爱你)/.test(cue)) return true
  if (/^我.{0,12}(?:你|您|啦|啊|呀|吧|嘛)$/.test(cue)) return true
  if (/^(?:hi|hey|hello|ok(?:ay)?|yes|no|thanks|thank you|let['’]s|look|wait|can you|could you|would you|do you)\b/i.test(source)) return true
  if (/^(?:嗯+|好+|行|可以|知道了|收到|来啦|来了|不行|不要|对啊|对呀|对|不对)$/.test(cue)) return true
  return afterQuestion && (cue.length <= 5 || cue.length <= 12 && /^(?:没|有|不|是|我|能|在|就|还|马上|快|已经|刚|挺|差不多)/.test(cue))
}

type LocalLine = { slot: 'caption' | 'dialogue' | 'sfx', speaker: string, text: string }
const sound = /^(?:音效|拟声(?:词)?|sfx)\s*[：:]\s*([^：:]{1,8})$/i

function localLine(raw: string, origin: AudioAnalysis['source'], afterQuestion: boolean): LocalLine {
  const source = raw.trim()
  const effect = origin === 'subtitles' && source.match(sound)
  if (effect) return { slot: 'sfx', speaker: '', text: effect[1].trim() }
  if (narrator.test(source)) return { slot: 'caption', speaker: '', text: sourceExcerpt(source.replace(narrator,''), 28) }
  const label = origin === 'subtitles' && source.match(role)
  if (label && !metadata.test(label[1]) && !/[：:]|(?:^|\s)[-—]\s*/u.test(label[2]) && cueKind(label[2]) !== 'voiceover') {
    return { slot: 'dialogue', speaker: label[1], text: sourceExcerpt(label[2], 48) }
  }
  if (origin === 'asr' && conversational(source, afterQuestion)) {
    return { slot: 'dialogue', speaker: '', text: source }
  }
  return { slot: 'caption', speaker: '', text: sourceExcerpt(source, 28) }
}

/** 同一格支持一条旁白、一条对白和一条显式拟声字幕。没有同期画面时保留原句供核对。 */
export function applyAudioToReadableDraft(panels: ComicPanel[], audio: AudioAnalysis, frames?: ExtractedFrame[], duration?: number): ComicPanel[] {
  if (audio.source === 'subtitles' && duration && audio.segments.some(s => s.start >= duration || s.end > duration + .5)) {
    throw new Error('字幕时间超出视频范围，请检查是否选择了同一段视频的字幕')
  }
  const next = panels.map(panel => ({ ...panel }))
  const available = new Map(next.map(panel => [panel.id, panel]))
  frames?.forEach(frame => {
    if (!available.has(frame.id)) available.set(frame.id, frameToReadablePanel(frame))
  })
  const seen = new Set(next.flatMap(panel => [normalizedText(panel.caption), normalizedText(panel.dialogue)]))
  const heard = new Set(next.map(panel => normalizedText(panel.sfx)))
  let previousTime = -Infinity
  const limit = panelBudget(duration || 60)
  audio.segments.forEach((segment, index) => {
    const prior = audio.segments[index - 1]
    const followsQuestion = Boolean(prior && segment.start >= prior.start && segment.start - prior.end <= 2 &&
      /(?:[吗呢?？]\s*$|怎么|谁|哪里|去哪|几点|多少|什么|能不能|可不可以|是不是)/.test(prior.text) && conversational(prior.text, false))
    const { slot, speaker, text } = localLine(segment.text, audio.source, followsQuestion)
    const key = normalizedText(text)
    const used = slot === 'sfx' ? heard : seen
    if (!key || used.has(key) || cueKind(text) === 'noise') return
    const target = [...available.values()]
      .filter(panel => panel.time >= previousTime && !panel[slot].trim() && nearCue(panel.time, segment) && (next.includes(panel) || next.length < limit))
      .sort((a, b) => {
        // 先选真实落在字幕窗口内的，再在中心点附近优先复用当前格，减少插入静止近似帧。
        const score = (panel: ComicPanel) => cueDistance(panel.time, segment) + (next.includes(panel) ? 0 : .25) + (nearCue(panel.time, segment, 0) ? 0 : 1)
        return score(a) - score(b)
      })[0]
    if (!target) return
    if (!next.includes(target)) next.push(target)
    if (slot === 'sfx') {
      target.sfx = text
      target.sfxTranscriptIndex = index + 1
    } else if (slot === 'dialogue') {
      target.dialogue = text
      target.speaker = speaker
      target.dialogueSource = audio.source === 'subtitles' ? '导入字幕' : '语音对白'
      target.dialogueTranscriptIndex = index + 1
    } else {
      target.caption = text
      target.captionSource = audio.source === 'subtitles' ? '导入字幕' : '原声转写'
      target.captionTranscriptIndex = index + 1
    }
    previousTime = target.time
    used.add(key)
  })
  next.sort((a, b) => a.time - b.time)
  // When a subtitle introduces a more accurate frame, omit its unlettered
  // static twin. Never move a cue or compare across a cut or an action.
  if (!frames || !audio.segments.length) return arrangeLocalPanels(next)
  const hasLine = (p: ComicPanel) => Boolean(p.caption || p.dialogue || p.sfx || p.ambience)
  const duplicatesCue = (p: ComicPanel, other?: ComicPanel) => {
    if (!other || !hasLine(other) || Math.abs(p.time-other.time)>2) return false
    const from = Math.min(p.time,other.time)
    const to = Math.max(p.time,other.time)
    const samples = frames.filter(f=>f.time>from && f.time<=to)
    return samples.length>0 && samples.every(({metrics:m}) =>
      m.sceneChange !== undefined && m.sceneChange < .016 && m.motion < .016)
  }
  return arrangeLocalPanels(next.filter((p,i)=>hasLine(p) ||
    (!duplicatesCue(p,next[i-1]) && !duplicatesCue(p,next[i+1]))))
}

// Keep creative lettering opt-in and separate from the evidence-only draft.
export { applyComicVoice, type ComicVoiceMode, type ComicVoiceOptions } from './comic-voice'
