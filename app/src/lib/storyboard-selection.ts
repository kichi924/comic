export type StoryboardCandidate = {
  metrics: { brightness: number, motion: number }
}

/** 时间段覆盖优先，再在局部邻域寻找动作变化；禁止全局高分帧挤掉故事段落。 */
export function selectStoryboardIndexes<T extends StoryboardCandidate>(candidates: T[], count: number) {
  const total = candidates.length
  const targetCount = Math.min(count, total)
  if (!total || targetCount <= 0) return []
  const chosen = new Set<number>()
  const radius = Math.max(1, Math.floor(total / targetCount / 2))
  for (let segment = 0; segment < targetCount; segment += 1) {
    const target = (segment + 0.5) * (total - 1) / targetCount
    const start = Math.max(0, Math.floor(target - radius))
    const end = Math.min(total - 1, Math.ceil(target + radius))
    const ranked = candidates.map((frame, index) => {
      const exposurePenalty = frame.metrics.brightness < 0.06 || frame.metrics.brightness > 0.97 ? 0.3 : 0
      const localMotion = Math.min(frame.metrics.motion, 0.35)
      return { index, score: localMotion * 1.8 - Math.abs(index - target) * 0.035 - exposurePenalty }
    }).filter(item => item.index >= start && item.index <= end && !chosen.has(item.index))
      .sort((a, b) => b.score - a.score)
    const fallback = candidates.map((_, index) => index).filter(index => !chosen.has(index)).sort((a, b) => Math.abs(a - target) - Math.abs(b - target))
    const next = ranked[0]?.index ?? fallback[0]
    if (next !== undefined) chosen.add(next)
  }
  return [...chosen].sort((a, b) => a - b)
}
