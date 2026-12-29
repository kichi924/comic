import type { AudioAnalysis, TranscriptSegment } from './audio'

const TIMING = /^((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{1,3})(?:\s+.*)?$/

function seconds(clock: string) {
  const parts = clock.replace(',', '.').split(':').map(Number)
  const sec = parts.pop()!, minute = parts.pop()!
  if (minute >= 60 || sec >= 60) return NaN
  return (parts[0] || 0) * 3600 + minute * 60 + sec
}

/** 只读取可见文本。永远不把导入的标记插入 DOM。 */
function plainText(lines: string[]) {
  // WebVTT 的 voice 标签是说话者证据；转换为与 SRT 一致的显式前缀。
  return lines.join(' ').replace(/<v(?:\.[\w-]+)*\s+([^<>]+)>/gi, ' $1：')
    .replace(/<[^>]*>|\{\\[^}]*\}/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
}

/** UTF-8 SRT 和 WebVTT，允许重叠时间轴，但同一时间同一句只计一次。 */
export function parseSubtitles(text: string): AudioAnalysis {
  if (text.length > 256 * 1024) throw new Error('字幕文件过大，请选择 256 KB 以内的 SRT 或 VTT')
  if (text.includes('\uFFFD') || text.includes('\0')) throw new Error('请将字幕另存为 UTF-8 编码后再导入')
  const blocks = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n+/)
  const segments: TranscriptSegment[] = []
  const seen = new Set<string>()
  for (const block of blocks) {
    const lines = block.split('\n').map(line => line.trim())
    if (/^(NOTE|STYLE|REGION)(\s|$)/.test(lines[0])) continue
    if (/^WEBVTT(\s|$)/.test(lines[0])) {
      if (!block.includes('-->')) continue
      lines.shift()
    }
    if (!lines[0]?.includes('-->')) lines.shift()
    const timing = lines.shift()?.match(TIMING)
    if (!timing || lines.some(line => TIMING.test(line))) {
      throw new Error(`第 ${segments.length + 1} 条字幕格式不正确，请检查时间码和段落空行`)
    }
    const start = seconds(timing[1]), end = seconds(timing[2])
    if (!(start < end && end <= 181)) throw new Error(`第 ${segments.length + 1} 条字幕时间无效，请使用 3 分钟以内的字幕`)
    const content = plainText(lines)
    if (!content || content.length > 500) throw new Error('字幕每条须包含 1 至 500 个字符')
    const key = JSON.stringify([start, end, content])
    if (seen.has(key)) continue
    seen.add(key)
    segments.push({ start, end, text: content })
  }
  if (!segments.length) throw new Error('未找到有效的 SRT 或 WebVTT 字幕')
  segments.sort((a, b) => a.start - b.start || a.end - b.end)
  const transcript = segments.map(item => item.text).join('\n')
  if (segments.length > 180 || transcript.length > 16000) throw new Error('请控制在 180 条字幕、总计 16000 字以内')
  return { status: 'recognized', source: 'subtitles', transcript, segments }
}
