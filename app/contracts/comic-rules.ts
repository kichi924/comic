export const COMIC_RULES = {
  maxVideoSeconds: 180,
  maxVideoBytes: 300 * 1024 * 1024,
  secondsPerPageBudget: 60,
  pagesPerMinute: 5,
  maxPages: 15,
  minPanelsPerPage: 2,
  maxPanelsPerPage: 5,
  maxCandidates: 30,
  motionClipSeconds: 2.4,
} as const

export function pageBudget(duration: number) {
  return Math.min(COMIC_RULES.maxPages, Math.max(1, Math.ceil(duration / COMIC_RULES.secondsPerPageBudget) * COMIC_RULES.pagesPerMinute))
}

export function panelBudget(duration: number) {
  return pageBudget(duration) * COMIC_RULES.maxPanelsPerPage
}

export function candidateBudget(duration: number) {
  return Math.min(COMIC_RULES.maxCandidates, Math.max(5, pageBudget(duration) * 2))
}

export type MotionRecommendation = {
  enabled: boolean
  type: 'effect' | 'video'
  effect: 'drift' | 'rain' | 'sparkle' | 'speed'
  reason: string
}

export function recommendMotion(panel: { action?: string, expression?: string, ambience?: string, sfx?: string }, index: number): MotionRecommendation {
  const text = `${panel.action || ''}${panel.expression || ''}${panel.ambience || ''}${panel.sfx || ''}`
  if (/雨|雪|流水|哗啦|沙沙|滴答/.test(text)) return { enabled: true, type: 'effect', effect: 'rain', reason: '雨丝与环境声适合强化氛围' }
  if (/跑|冲|追|跳|飞|车|撞|咚|砰|快速|转身/.test(text)) return { enabled: true, type: index % 2 ? 'video' : 'effect', effect: 'speed', reason: '关键动作适合速度线或原视频节选' }
  if (/灯|光|亮|笑|闪|星|暖/.test(text)) return { enabled: true, type: 'effect', effect: 'sparkle', reason: '光线与情绪落点适合微光' }
  return { enabled: index % 2 === 0, type: index % 3 === 1 ? 'video' : 'effect', effect: 'drift', reason: '用轻微镜头呼吸保持阅读节奏' }
}

export function emphasisKind(panel: { layout?: string, action?: string, motionEffect?: string }): 'speed' | 'focus' | null {
  if (panel.motionEffect === 'speed' || /跑|冲|追|跳|飞|撞|快速/.test(panel.action || '')) return 'speed'
  return panel.layout === 'breakout' ? 'focus' : null
}

export function pageCount(panels: Array<{ page?: number }>) {
  return new Set(panels.map((panel, index) => panel.page || Math.floor(index / 3) + 1)).size
}

export function balanceHalfPanels<T extends { layout?: 'full' | 'half' | 'breakout' }>(panels: T[]): T[] {
  const paired = new Set<number>()
  for (let index = 0; index < panels.length - 1; index += 1) {
    if (panels[index].layout === 'half' && panels[index + 1].layout === 'half') {
      paired.add(index)
      paired.add(index + 1)
      index += 1
    }
  }
  return panels.map((panel, index) => panel.layout === 'half' && !paired.has(index) ? { ...panel, layout: 'full' } : panel)
}
