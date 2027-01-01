export type RedrawPanelState = {
  image: string
  imageKey?: string
  styledImage: string
  styledImageKey?: string
  redrawStatus?: 'pending' | 'processing' | 'complete' | 'degraded'
  redrawError?: string
  redrawStyle?: string
  redrawRecipeVersion?: string
}

export function hasCompleteRedrawAsset(panel: RedrawPanelState, expected?: { style: string, recipeVersion: string }) {
  if (expected && (panel.redrawStyle !== expected.style || panel.redrawRecipeVersion !== expected.recipeVersion)) return false
  return panel.redrawStatus === 'complete' && Boolean(panel.styledImage) && Boolean(
    (panel.styledImageKey && panel.styledImageKey !== panel.imageKey) ||
    (panel.styledImage && panel.styledImage !== panel.image)
  )
}

/** 升级只影响未生成的格子。同作品、同风格、同原图且服务器确认完成的 v4、v5 格不重新计费。 */
export function confirmedRedrawIds(
  source: Array<RedrawPanelState & { id: string }>,
  job: { result?: { creationMode?: string, aiStyle?: string, panels?: Array<RedrawPanelState & { id: string }> } },
  checkpointIds: Set<string>,
  style: string,
  recipeVersion: string,
) {
  const done = new Set<string>()
  if (job.result?.creationMode !== 'redraw' || job.result.aiStyle !== style) return done
  const stored = new Map((job.result.panels || []).map(panel => [panel.id, panel]))
  for (const panel of source) {
    if (!checkpointIds.has(panel.id)) continue
    const server = stored.get(panel.id)
    if (!server || !server.imageKey || !server.styledImageKey || panel.imageKey !== server.imageKey || panel.styledImageKey !== server.styledImageKey) continue
    const previous = server.redrawRecipeVersion
    const version = (recipeVersion === 'manga-v6' && (previous === 'manga-v4' || previous === 'manga-v5')) ||
      (recipeVersion === 'manga-v5' && previous === 'manga-v4') ? previous : recipeVersion
    if (hasCompleteRedrawAsset(panel, { style, recipeVersion: version }) && hasCompleteRedrawAsset(server, { style, recipeVersion: version })) done.add(panel.id)
  }
  return done
}

export function hasPendingRedrawWork(result?: { creationMode?: string, panels?: RedrawPanelState[] } | null) {
  return result?.creationMode === 'redraw' && Boolean(result.panels?.some(panel => panel.redrawStatus === 'pending' || panel.redrawStatus === 'processing'))
}

type RecoveryJob = {
  status?: string
  progress?: number
  result?: { creationMode?: string, understandingStatus?: string }
  payload?: { understanding?: unknown, checkpoints?: { understandingCompleteAt?: string, generatedPanelIds?: string[] } }
}

/** 理解结果和完成检查点由服务端原子写入；只有旧基础稿或 creationMode 不能证明理解已完成。 */
export function hasCompletedServerUnderstanding(job: RecoveryJob | null | undefined) {
  return Boolean(job?.payload?.understanding && job?.payload?.checkpoints?.understandingCompleteAt)
}

/** 包括曾被旧版误标 complete 的任务：没有理解检查点时不得打开成“续作完成”或直接重绘。 */
export function needsUnderstandingBeforeRedrawRecovery(job: RecoveryJob | null | undefined) {
  if (job?.result?.creationMode !== 'redraw' || hasCompletedServerUnderstanding(job)) return false
  return job.status !== 'complete' || job.result.understandingStatus !== 'failed'
}

export function serverCreditBalance(payload: unknown) {
  const balance = (payload as { balance?: unknown } | null)?.balance
  if (typeof balance !== 'number' || !Number.isSafeInteger(balance) || balance < 0) {
    throw new Error('服务端积分余额无法确认，未提交任何付费重绘')
  }
  return balance
}

export function authorizedRedrawPanelCount(remaining: number, serverBalance: number, creditsPerPanel = 80) {
  const balance = serverCreditBalance({ balance: serverBalance })
  return Math.max(0, Math.min(Math.max(0, Math.floor(remaining)), Math.floor(balance / creditsPerPanel)))
}

/** AI 等待格只有原片，没有可冒充漫画完成稿的 styled 资产。 */
export function resetPanelForRedraw<T extends RedrawPanelState>(panel: T): T {
  return {
    ...panel,
    styledImage: '',
    styledImageKey: undefined,
    redrawStatus: 'pending',
    redrawError: undefined,
    redrawStyle: undefined,
    redrawRecipeVersion: undefined,
  }
}

/** 明确降级到原片，不套用本地滤镜，也不保留上一批漫画资产。 */
export function degradePanelToOriginal<T extends RedrawPanelState>(panel: T, message: string): T {
  return {
    ...resetPanelForRedraw(panel),
    redrawStatus: 'degraded',
    redrawError: message.slice(0, 180),
  }
}
