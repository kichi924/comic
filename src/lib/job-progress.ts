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
  redrawRecipeVersion?: string
  lastPanelSavedAt?: string
  redrawTotalPanels?: number
  redrawCompletedWaves?: number
  redrawWaveMsTotal?: number
  redrawLastWaveMs?: number
  finalSavedAt?: string
  interruptedAt?: string
  lastSavedAt?: string
}

export function savedTime(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function formatElapsed(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
    : `${minutes}:${String(rest).padStart(2, '0')}`
}

/** 预估只做粗粒度取整，避免把服务等待包装成精确倒计时。 */
export function formatEstimatedDuration(milliseconds: number) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return ''
  const actualSeconds = Math.max(1, Math.ceil(milliseconds / 1000))
  const seconds = actualSeconds < 60
    ? Math.ceil(actualSeconds / 10) * 10
    : Math.ceil(actualSeconds / 30) * 30
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`
}

export type ProcessingHealth = 'normal' | 'waiting' | 'near_timeout' | 'overdue'

export function buildProcessingReport(input: {
  now: number
  startedAt: number
  lastUpdateAt: number
  progress: number
  redraw: boolean
  checkpoints: JobCheckpoints
  panelTotal: number
  panelCompleted: number
  panelProcessing: number
  panelDegraded: number
}) {
  const elapsedMs = Math.max(0, input.now - input.startedAt)
  const idleMs = Math.max(0, input.now - input.lastUpdateAt)
  const redrawPhase = input.redraw && input.progress >= 86
  const understandingPhase = input.progress >= 72 && input.progress < 86
  // 与真实服务限制同量级，仅用于解释等待状态；绝不用作正常耗时或 ETA。
  const responseLimitMs = redrawPhase ? 180_000 : understandingPhase ? 120_000 : 0
  const health: ProcessingHealth = responseLimitMs && idleMs >= responseLimitMs
    ? 'overdue'
    : responseLimitMs && idleMs >= responseLimitMs - 15_000
      ? 'near_timeout'
      : idleMs >= 60_000 ? 'waiting' : 'normal'
  const healthLabel = health === 'normal'
    ? redrawPhase || understandingPhase ? '正在等待服务结果' : '本机处理中'
    : health === 'waiting' ? '等待时间较久'
      : health === 'near_timeout' ? '接近无响应处理点' : '长时间没有新进度'
  const idleText = formatElapsed(idleMs / 1000)
  const healthDetail = health === 'normal'
    ? redrawPhase ? '每轮最多重绘 2 格；完成并保存后更新本次预估。'
      : understandingPhase ? '理解结果会按阶段保存；无需重复提交。'
        : '正在读取本机视频；原视频与音轨不上传。'
    : health === 'near_timeout'
      ? redrawPhase
        ? '若图像服务确认超时，本格会明确保留原片，成功格不受影响。'
        : '若本阶段确认无响应，将使用已保存事实降级或明确报错，不会无限等待。'
      : health === 'overdue'
        ? redrawPhase || understandingPhase
          ? `已 ${idleText} 没有新结果，不再显示可靠倒计时；可退出等待，稍后按原任务继续。`
          : `本机处理已 ${idleText} 没有新进度；可退出等待，再从已保存阶段继续。`
        : redrawPhase || understandingPhase
          ? `已 ${idleText} 没有新进度；请保持原任务，不要重复提交或重新扣费。`
          : `本机处理已 ${idleText} 没有新进度；大视频或设备性能可能影响速度。`

  const total = Math.max(0, input.panelTotal)
  const completed = Math.min(total, Math.max(0, input.panelCompleted))
  const degraded = Math.min(Math.max(0, total - completed), Math.max(0, input.panelDegraded))
  const remainingPanels = Math.max(0, total - completed - degraded)
  const rawSampleCount = Number(input.checkpoints.redrawCompletedWaves)
  const rawSampleMsTotal = Number(input.checkpoints.redrawWaveMsTotal)
  const sampleCount = Number.isFinite(rawSampleCount) ? Math.max(0, Math.floor(rawSampleCount)) : 0
  const sampleMsTotal = Number.isFinite(rawSampleMsTotal) ? Math.max(0, rawSampleMsTotal) : 0
  let remainingMs: number | null = null
  let estimateTitle = input.redraw ? '正在建立本次预估' : '本机处理，不显示假倒计时'
  let estimateDetail = input.redraw
    ? '首批 1–2 格完成并保存后，按本次实际生成耗时计算。'
    : '本地速度取决于视频与设备；这里持续报告真实阶段，不套用云端等待时间。'

  if (redrawPhase && total > 0 && remainingPanels === 0) {
    estimateTitle = '本轮画面已结束，正在保存作品'
    estimateDetail = degraded ? `${completed} 格成功，${degraded} 格保留原片；保存后可整体重试未完成部分。` : '正在核对图片与分镜文字，服务器确认保存后才会到 100%。'
  } else if (redrawPhase && sampleCount > 0 && sampleMsTotal > 0 && remainingPanels > 0) {
    if (health === 'near_timeout' || health === 'overdue') {
      estimateTitle = '等待超出本次可靠预估'
      estimateDetail = '不再继续假倒计时；已保存画面不受影响，服务恢复后再按新样本调整。'
    } else {
      const averageWaveMs = sampleMsTotal / sampleCount
      const wavesLeft = Math.ceil(remainingPanels / 2)
      const lastPanelSavedMs = Date.parse(input.checkpoints.lastPanelSavedAt || '')
      const currentWaveElapsed = input.panelProcessing > 0 && Number.isFinite(lastPanelSavedMs)
        ? Math.min(averageWaveMs * 0.8, Math.max(0, input.now - lastPanelSavedMs))
        : 0
      remainingMs = Math.max(0, Math.round(averageWaveMs * wavesLeft - currentWaveElapsed))
      const lastWave = input.checkpoints.redrawLastWaveMs
      estimateTitle = `约 ${formatEstimatedDuration(remainingMs)}`
      estimateDetail = `预计总耗时约 ${formatEstimatedDuration(elapsedMs + remainingMs)}；按本次 ${sampleCount} 轮实测估算${lastWave ? `，最近一轮 ${formatEstimatedDuration(lastWave)}` : ''}，随服务响应调整。`
    }
  }
  return { elapsedMs, idleMs, health, healthLabel, healthDetail, remainingPanels, remainingMs, estimateTitle, estimateDetail }
}

export function activeSkills(progress: number, redraw: boolean) {
  if (progress < 72) return ['本机画面解码', '事实候选帧筛选', '本机 Whisper 语音转写']
  if (progress < 86) return ['原片事实提取 · 0 创作', '连续性审校', '时间顺序与重复合并']
  return redraw ? ['AI 非写实二维漫画重绘', '漫画连续性审校', '逐格服务器保存'] : ['本地墨线彩墨网点', '漫画排版', '作品服务器保存']
}
