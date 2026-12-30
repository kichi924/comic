export type StoryboardCandidate = {
  metrics: { brightness: number, motion: number, sharpness?: number, saturation?: number, sceneChange?: number }
}

export function candidateReadabilityScore(candidate: StoryboardCandidate, distance: number) {
  const { brightness, motion, sharpness = 6 } = candidate.metrics
  const exposurePenalty = brightness < .08 || brightness > .94 ? .55 : brightness < .16 || brightness > .86 ? .16 : 0
  // 动作变化有价值，但剧烈变化常对应转场与运动模糊；清晰度必须优先于“变化越大越好”。
  const motionScore = motion <= .2 ? motion * 1.8 : Math.max(-.3, .36 - (motion - .2) * 2.4)
  const clarityScore = Math.min(1.2, sharpness / 10)
  return clarityScore * .9 + motionScore - distance * .028 - exposurePenalty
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
      const cut = (frame.metrics.sceneChange || 0) >= .18
      const stable = (candidates[index + 1]?.metrics.motion ?? 0) < .14
      const readableCut = cut && stable && (frame.metrics.sharpness ?? 0) >= 5
      return { index, score: candidateReadabilityScore(frame, Math.abs(index - target)) + (readableCut ? .55 : 0) }
    }).filter(item => item.index >= start && item.index <= end && !chosen.has(item.index))
      .sort((a, b) => b.score - a.score)
    const fallback = candidates.map((_, index) => index).filter(index => !chosen.has(index)).sort((a, b) => Math.abs(a - target) - Math.abs(b - target))
    const next = ranked[0]?.index ?? fallback[0]
    if (next !== undefined) chosen.add(next)
  }
  return [...chosen].sort((a, b) => a - b)
}

// PySceneDetect AdaptiveDetector's local comparison principle, applied to
// normalized thumbnail differences. Keep absolute cuts and reject slow pans.
export function adaptiveCutLevels(deltas:number[]) {
  return deltas.map((v,i)=>{
    if(i===0||i===deltas.length-1||v<.065||v>=.18)return v
    const others=deltas.slice(Math.max(1,i-2),i).concat(deltas.slice(i+1,i+3))
    const baseline=others.reduce((sum,n)=>sum+n,0)/others.length
    if(v<Math.max(.065,baseline*3) || deltas[i+1]>.06)return v
    return .18
  })
}
