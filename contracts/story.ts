// 纯故事编排：只消费已验证的画面与事件，不联网、不扣费、不补写事实。
export type StoryFrame = { id: string, time: number, usable: boolean }
export type StoryEvent = {
  id: string
  start: number
  end: number
  frames: string[]
  actor: string
  before: string
  action: string
  after: string
  importance: number
}

export type NarrativeEvidencePanel = { sourceIndex: number, factIds?: string[], caption?: string }
export type NarrativeEvidence = {
  sourceFacts?: Array<{ id: string, fact: string, sourceIndexes: number[] }>
  candidateVisuals?: Array<{ action?: string }>
}

/** 只摘录该格已经保存的事实；用于新分镜补白和旧理解结果的无扣费迁移。 */
export function visualFactCaption(panel: NarrativeEvidencePanel, analysis: NarrativeEvidence) {
  const facts = (panel.factIds ?? []).map(id => (analysis.sourceFacts ?? []).find(fact => fact.id === id))
    .filter(fact => fact?.sourceIndexes.includes(panel.sourceIndex))
  const evidence = facts[0]?.fact?.trim() || analysis.candidateVisuals?.[panel.sourceIndex - 1]?.action?.trim() || ''
  return evidence.slice(0, 28)
}

const GENERIC_STORY_TITLES = new Set(['', '未命名故事', '故事理解中', '原片漫画', '视频漫画', '我的漫画', '漫画', '视频', '作品'])
const VIDEO_FILE_TITLE = /\.(mp4|mov|webm|mkv|avi|m4v|mpeg|mpg|mts)$/i

function cleanStoryTitle(value: string) {
  return value.replace(/[\r\n]+/g, ' ').replace(/^标题\s*[:：]/, '').replace(/^[《“”"'<]+|[》“”"'>]+$/g, '').trim()
}

/** 没有可用模型标题时，也只能从全片事实概括，绝不退回视频文件名。 */
export function storyTitleFromEvidence(evidence: unknown[], fallback = '我的漫画') {
  const candidates = evidence.flatMap(value => typeof value === 'string' ? value.split(/[。！？!?；;]/) : [])
    .map(value => cleanStoryTitle(value))
    .filter(value => value && !GENERIC_STORY_TITLES.has(value) && !VIDEO_FILE_TITLE.test(value))
  const source = candidates[0]
  if (!source) return fallback
  const firstClause = source.split(/[，、：:]/).map(value => value.trim()).find(Boolean) || source
  const condensed = firstClause.replace(/^(一位|一名|一个|这段|本片|原片|视频|故事|画面)/, '').trim()
  return (condensed || source).slice(0, 18) || fallback
}

export function normalizeGeneratedStoryTitle(candidate: unknown, evidence: unknown[], fallback = '我的漫画') {
  const title = typeof candidate === 'string' ? cleanStoryTitle(candidate).slice(0, 24) : ''
  return title && !GENERIC_STORY_TITLES.has(title) && !VIDEO_FILE_TITLE.test(title)
    ? title
    : storyTitleFromEvidence(evidence, fallback)
}

export type StoredNarrative = NarrativeEvidence & { pages?: Array<{ panels: NarrativeEvidencePanel[] }>, panels?: NarrativeEvidencePanel[] }

export function backfillVisualNarrative<T extends StoredNarrative>(input: T): T {
  const fill = (panel: NarrativeEvidencePanel) => panel.caption?.trim() ? panel : { ...panel, caption: visualFactCaption(panel, input) }
  const pages = (input.pages ?? []).map(page => ({ ...page, panels: page.panels.map(fill) }))
  const flattened = pages.flatMap(page => page.panels)
  const panels = (input.panels ?? []).map((panel, index) => panel.caption?.trim() ? panel : { ...panel, caption: flattened[index]?.caption || visualFactCaption(panel, input) })
  return { ...input, pages, panels }
}

export function backfillResultNarrative<T extends { panels?: Array<{ caption?: string, captionEdited?: boolean }> }>(result: T, understanding: StoredNarrative): T {
  const narrative = backfillVisualNarrative(understanding)
  return { ...result, panels: (result.panels ?? []).map((panel, index) => panel.captionEdited || panel.caption?.trim() ? panel : { ...panel, caption: narrative.panels?.[index]?.caption || '' }) }
}

export function timeline(frames: StoryFrame[], rows: StoryEvent[], duration: number) {
  const byId = new Map(frames.map(frame => [frame.id, frame]))
  if (byId.size !== frames.length) throw new Error('duplicate sourceId')
  const seen = new Set<string>()
  const rejected: string[] = []
  const events = rows.flatMap(event => {
    const ids = [...new Set(event.frames)].filter(id => {
      const frame = byId.get(id)
      return frame?.usable && frame.time >= event.start && frame.time <= event.end
    })
    if (!event.id || seen.has(event.id) || !(0 <= event.start && event.start <= event.end && event.end <= duration)
      || !ids.length || !event.action.trim() || !Number.isInteger(event.importance) || event.importance < 1 || event.importance > 5) {
      rejected.push(event.id || '(missing)')
      return []
    }
    seen.add(event.id)
    return [{ ...event, frames: ids }]
  }).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))
  return { events, rejected }
}

/** 仅提示可能的状态变化缺口；文字顺序本身不能证明因果。 */
export function reviewWindows(events: StoryEvent[], remaining = 6) {
  const windows: number[] = []
  const budget = Math.max(0, Math.min(8, Math.floor(remaining)))
  for (let index = 1; index < events.length; index += 1) {
    const previous = events[index - 1], next = events[index]
    if (!previous.actor || previous.actor !== next.actor || !previous.after || !next.before
      || previous.after === next.before || next.start - previous.end < 0.4) continue
    for (const ratio of [0.25, 0.5, 0.75]) {
      if (windows.length >= budget) return windows
      windows.push(previous.end + ratio * (next.start - previous.end))
    }
  }
  return windows
}

export function plan(frames: StoryFrame[], rows: StoryEvent[], duration: number, version: string) {
  if (!version || !Number.isFinite(duration) || duration <= 0 || duration > 180.5) throw new Error('invalid input')
  const valid = frames.filter(frame => frame.usable && frame.id && Number.isFinite(frame.time) && frame.time >= 0 && frame.time <= duration)
    .sort((a, b) => a.time - b.time || a.id.localeCompare(b.id))
  if (new Set(valid.map(frame => frame.id)).size !== valid.length) throw new Error('duplicate sourceId')
  const { events, rejected } = timeline(valid, rows, duration)
  const picks = new Set<string>()
  const limit = Math.min(valid.length, 30, Math.ceil(duration / 60) * 25)
  if (valid.length) { picks.add(valid[0].id); picks.add(valid[valid.length - 1].id) }
  const ranked = [...events].sort((a, b) => b.importance - a.importance || a.start - b.start)
  for (const event of ranked) {
    if (picks.size >= limit) break
    if (!event.frames.some(id => picks.has(id))) picks.add(event.frames[0])
  }
  const target = Math.min(limit, Math.max(picks.size, Math.ceil(duration / 15) + 2))
  while (picks.size < target) {
    const chosen = valid.filter(frame => picks.has(frame.id))
    const remaining = valid.filter(frame => !picks.has(frame.id))
    if (!remaining.length || !chosen.length) break
    const distance = (frame: StoryFrame) => Math.min(...chosen.map(item => Math.abs(item.time - frame.time)))
    remaining.sort((a, b) => distance(b) - distance(a) || a.time - b.time)
    picks.add(remaining[0].id)
  }
  const selected = valid.filter(frame => picks.has(frame.id))
  // 阅读与导出要求每页 2–5 格；单帧由调用方明确作为单格静态稿处理。
  const count = selected.length >= 2 ? Math.ceil(selected.length / 5) : 0
  const pages = Array.from({ length: count }, (_, index) => ({
    page: index + 1,
    panels: selected.slice(Math.floor(index * selected.length / count), Math.floor((index + 1) * selected.length / count))
      .map(frame => ({
        sourceId: frame.id,
        panelId: JSON.stringify([version, frame.id]),
        time: frame.time,
        eventIds: events.filter(event => event.frames.includes(frame.id)).map(event => event.id),
        layout: 'full' as const,
        dialogue: '',
        caption: '',
      })),
  }))
  return {
    pages, rejected,
    single: selected.length === 1 ? selected[0] : undefined,
    uncovered: events.filter(event => !event.frames.some(id => picks.has(id))).map(event => event.id),
    review: reviewWindows(events, 30 - valid.length),
  }
}

export function enhancementDecision(reason: 'isolated' | 'unknown' | 'budget' | 'policy' | 'outage', authorized: boolean) {
  return {
    keepBase: reason !== 'policy',
    continueQueue: authorized && reason === 'isolated',
    reconcile: reason === 'unknown',
    retryAutomatically: false,
  }
}
