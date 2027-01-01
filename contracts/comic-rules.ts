export const AI_STYLE_IDS = ['ghibli', 'hojo', 'toriyama', 'katsura', 'american', 'vermilion'] as const
export type AiStyleId = typeof AI_STYLE_IDS[number]
export const REDRAW_RECIPE_VERSION = 'manga-v6' as const

// 积分是人民币计价单位，不把不同价格的输入、输出 Token 混称为一种固定 Token。
export const BILLING = {
  creditsPerYuan: 1000,
  inputYuanPerMTok: 13,
  cachedInputYuanPerMTok: 1.3,
  outputYuanPerMTok: 68,
  understandingReserveCredits: 100,
  redrawCreditsPerPanel: 80,
} as const

export const CREDIT_PACKAGES = [
  { id: 'starter', yuan: 6, credits: 6000 },
  { id: 'standard', yuan: 18, credits: 18000 },
  { id: 'creator', yuan: 30, credits: 30000 },
] as const

export function tokensPerCredit(kind: 'input' | 'output' | 'cachedInput') {
  const yuanPerMTok = kind === 'input' ? BILLING.inputYuanPerMTok : kind === 'output' ? BILLING.outputYuanPerMTok : BILLING.cachedInputYuanPerMTok
  return 1_000_000 / (yuanPerMTok * BILLING.creditsPerYuan)
}

export function creditsForTextUsage(inputTokens: number, outputTokens: number) {
  const yuan = inputTokens / 1_000_000 * BILLING.inputYuanPerMTok + outputTokens / 1_000_000 * BILLING.outputYuanPerMTok
  return Math.max(1, Math.ceil(yuan * BILLING.creditsPerYuan))
}

export type TitleArtDirection = { fill: string, stroke: string, shadow: string, accent: string }

/** 阅读封面与 PNG 导出共享同一组艺术字颜色；所有本地与 AI 风格都有明确标题。 */
export function titleArtFor(style?: string): TitleArtDirection {
  if (style === 'toriyama') return { fill: '#FFD45C', stroke: '#17202A', shadow: '#E4572E', accent: '#47A8D8' }
  if (style === 'katsura' || style === 'delicate' || style === 'romance') return { fill: '#FFF4EF', stroke: '#3E4855', shadow: '#D98F92', accent: '#5688A6' }
  if (style === 'american') return { fill: '#F2D08B', stroke: '#111111', shadow: '#9E4638', accent: '#123D46' }
  if (style === 'vermilion') return { fill: '#F4E7CE', stroke: '#15110F', shadow: '#D92D25', accent: '#F2BD36' }
  if (style === 'ghibli' || style === 'watercolor' || style === 'painted') return { fill: '#FFF1C9', stroke: '#3D493C', shadow: '#6E9B78', accent: '#F2D69B' }
  if (style === 'retro' || style === 'paper' || style === 'inkColor') return { fill: '#F2DFC0', stroke: '#28221E', shadow: '#B56E4C', accent: '#D8C7A0' }
  return { fill: '#F7F7F3', stroke: '#111111', shadow: style === 'hojo' ? '#6B6B6B' : '#B52F58', accent: '#111111' }
}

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
  return { enabled: index % 3 !== 2, type: index % 3 === 1 ? 'video' : 'effect', effect: 'drift', reason: '约三分之二分镜保留轻微动态，其余静态格维持阅读节奏' }
}

export function emphasisKind(panel: { layout?: string, action?: string, motionEffect?: string }): 'speed' | 'focus' | null {
  if (panel.motionEffect === 'speed' || /跑|冲|追|跳|飞|撞|快速/.test(panel.action || '')) return 'speed'
  return panel.layout === 'breakout' ? 'focus' : null
}

export function recommendedSfx(panel: { layout?: string, action?: string, expression?: string, ambience?: string, sfx?: string, motionEffect?: string }) {
  if (panel.sfx?.trim()) return panel.sfx.trim()
  const text = `${panel.action || ''}${panel.expression || ''}${panel.ambience || ''}`
  if (/碰撞|撞上|坠落|落地|敲门|关门|关上|拍下|重击|踩踏/.test(text)) return '咚！'
  if (emphasisKind(panel) === 'speed' || /车辆|汽车|巴士|自行车|驶过|横贯|疾行/.test(text)) return '唰——！'
  if (panel.layout === 'breakout') {
    if (/雨|雪|风|流水/.test(text)) return '哗——'
    if (/喊|叫|惊|笑/.test(text)) return '哇！'
    return '砰！'
  }
  return ''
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
