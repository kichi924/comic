import type { ComicPanel } from '@/types'
import type { AiStyleId, StyleId } from './styles'
import { apiFetch } from './api'
import { ensureClientSession, traceClientEvent } from './client-session'

export type ComicResult = {
  title: string
  hint: string
  centralIdea?: string
  storyBeats?: Array<{ id: string, summary: string, narrativePurpose: string, sourceIndexes: number[] }>
  duration: number
  creationMode: string
  understandingStatus?: 'complete' | 'failed'
  redrawRecipeVersion?: string
  style?: StyleId
  aiStyle?: AiStyleId
  panels: ComicPanel[]
}

function dataImage(src: string) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(src)
  if (!match) return null
  const binary = atob(match[2])
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return { bytes, contentType: match[1] }
}

async function uploadAsset(jobId: string, panel: ComicPanel, kind: 'image' | 'styledImage') {
  ensureClientSession(jobId)
  const parsed = dataImage(panel[kind])
  if (!parsed) throw new Error('漫画图片格式无法保存，请重新生成该格')
  const startedAt = performance.now()
  traceClientEvent('单张图片开始上传', { kind, bytes: parsed.bytes.length })
  try {
    const saved = await apiFetch(`/api/jobs/${jobId}/assets`, {
      method: 'POST',
      headers: { 'content-type': parsed.contentType, 'x-asset-kind': kind },
      body: parsed.bytes,
    }) as { key: string, size: number }
    traceClientEvent('单张图片上传完成', { kind, bytes: saved.size, durationMs: Math.round(performance.now() - startedAt) })
    return saved
  } catch (error) {
    traceClientEvent('单张图片上传失败', { kind, bytes: parsed.bytes.length, durationMs: Math.round(performance.now() - startedAt), message: error instanceof Error ? error.message : String(error) }, 'error')
    throw error
  }
}

/** 数据库只保存资产 key；恢复时换成经过作品归属校验的同源图片地址。 */
export async function persistComicResult(jobId: string, result: ComicResult, onProgress?: (completed: number, total: number) => void) {
  const uploaded = new Map<string, Promise<{ key: string, size: number }>>()
  const panels = result.panels.map(panel => ({ ...panel }))
  const tasks: Array<{ panel: ComicPanel, kind: 'image' | 'styledImage' }> = []
  panels.forEach(panel => {
    for (const kind of ['image', 'styledImage'] as const) {
      const keyName = kind === 'image' ? 'imageKey' : 'styledImageKey'
      if (!panel[keyName] && panel[kind].startsWith('data:image/')) tasks.push({ panel, kind })
    }
  })
  let cursor = 0
  let completed = 0
  // 单路转换和上传：iOS 不再同时保留三份 Base64、二进制与请求缓冲。
  const workers = Array.from({ length: Math.min(1, tasks.length) }, async () => {
    while (cursor < tasks.length) {
      const task = tasks[cursor++]
      const { panel, kind } = task
      const keyName = kind === 'image' ? 'imageKey' : 'styledImageKey'
      const src = panel[kind]
      let pending = uploaded.get(src)
      if (!pending) {
        pending = uploadAsset(jobId, panel, kind)
        uploaded.set(src, pending)
      }
      panel[keyName] = (await pending).key
      completed += 1
      onProgress?.(completed, tasks.length)
    }
  })
  await Promise.all(workers)
  const storedPanels = panels.map(panel => ({
    ...panel,
    motionSrc: undefined, liveFrames: undefined,
    image: panel.imageKey ? '' : panel.image,
    styledImage: panel.styledImageKey ? '' : panel.styledImage,
  }))
  const assetUrl = (key: string) => `/api/jobs/${encodeURIComponent(jobId)}/asset/${encodeURIComponent(key)}`
  return {
    result: { ...result, panels: storedPanels },
    // 上传完成后立即用受归属校验的服务器 URL 替换 Base64，避免长漫在内存里保留两三套图片。
    panels: panels.map(panel => ({
      ...panel,
      image: panel.imageKey ? assetUrl(panel.imageKey) : panel.image,
      styledImage: panel.styledImageKey ? assetUrl(panel.styledImageKey) : panel.styledImage,
    })),
  }
}
