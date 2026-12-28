export type JobCheckpoints = {
  fileSignature?: string
  localStartedAt?: string
  localVideoCompleteAt?: string
  candidateCount?: number
  localAudioCompleteAt?: string
  audioStatus?: string
  understandingCompleteAt?: string
  generatedPanelIds?: string[]
  redrawStyle?: string
  lastPanelSavedAt?: string
  finalSavedAt?: string
  interruptedAt?: string
  lastSavedAt?: string
}

export function savedTime(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

export function activeSkills(progress: number, redraw: boolean) {
  if (progress < 72) return ['本机画面解码', '事实候选帧筛选', '本机 Whisper 语音转写']
  if (progress < 86) return ['原片事实提取 · 0 创作', '连续性审校', '时间顺序与重复合并']
  return redraw ? ['AI 原片修饰', '漫画连续性审校', '逐格服务器保存'] : ['本地墨线彩墨网点', '漫画排版', '作品服务器保存']
}
