// 浏览器基础稿与云端分镜共享同一套时间、原句和去重规则。
export type TimedText = { start: number, end: number, text: string }

export function normalizedText(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

/** 保留同一条原文。长句优先在分句处停顿，避免切断英文单词或 UTF-16 代理对。 */
export function sourceExcerpt(text: string, limit: number) {
  const trimmed = text.trim()
  if (trimmed.length <= limit) return trimmed
  const prefix = trimmed.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '')
  const clauses = Array.from(prefix.matchAll(/[。？！；，、,.!?;…]|\s/gu))
  const stop = clauses.at(-1)?.index ?? -1
  return (stop >= limit / 3 ? prefix.slice(0, stop + 1) : prefix).trim()
}

export function nearCue(time: number, cue: TimedText, tolerance = .4) {
  return Number.isFinite(time) && time >= cue.start - tolerance && time <= cue.end + tolerance
}

export function cueDistance(time: number, cue: TimedText) {
  return Math.abs(time - (cue.start + cue.end) / 2)
}

/** 多人对话、明确画外音和音效不直接分配给人物。 */
export function cueKind(text: string) {
  if (!normalizedText(text) || /^(?:【|\[|（|\()?(?:音乐|配乐|掌声|笑声|噪音|无声|静音|music|applause|silence)(?:】|\]|）|\))?$/i.test(text.trim())) return 'noise'
  if (/^(?:旁白|解说|画外音|[Vv]\.?[Oo]\.?)[：:\s]|(?:^|\s)[-—]\s*\S.*\s[-—]\s*\S/.test(text)) return 'voiceover'
  return 'speech'
}
