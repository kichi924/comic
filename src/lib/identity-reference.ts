import type { ComicPanel } from '@/types'
import { apiFetch } from './api'
import { traceClientEvent } from './client-session'

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    const timeout = setTimeout(() => { image.src = ''; reject(new Error('角色参考画面读取超时')) }, 12000)
    image.onload = () => { clearTimeout(timeout); resolve(image) }
    image.onerror = () => { clearTimeout(timeout); reject(new Error('角色参考画面读取失败')) }
    image.src = src
  })
}

export function identityCandidates(panels: ComicPanel[]) {
  return panels.map((panel, index) => {
    const box = panel.faceBox
    const closeup = /特写|近景/.test(panel.shot) ? 8 : /中景/.test(panel.shot) ? 3 : 0
    const subject = box ? Math.min(5, box.height / 12) + Math.min(3, box.width / 18) : 0
    const faceHighEnough = box && box.y < 58 ? 2 : 0
    return { panel, index, score: closeup + subject + faceHighEnough - index * .001 }
  }).filter(item => item.panel.image && item.panel.faceBox).sort((a, b) => b.score - a.score).slice(0, 2)
}

async function colorReference(panel: ComicPanel) {
  const image = await loadImage(panel.image)
  const box = panel.faceBox
  // 参考图保留完整脸部、发型和上半身服饰，不只截取一小块皮肤颜色。
  const sx = box ? Math.max(0, (box.x - box.width * .35) / 100 * image.width) : image.width * .12
  const sy = box ? Math.max(0, (box.y - box.height * .12) / 100 * image.height) : image.height * .04
  const ex = box ? Math.min(image.width, (box.x + box.width * 1.35) / 100 * image.width) : image.width * .88
  const ey = box ? Math.min(image.height, (box.y + box.height * 1.45) / 100 * image.height) : image.height * .94
  const sw = Math.max(1, ex - sx), sh = Math.max(1, ey - sy)
  const width = 600
  const height = 800
  const cover = Math.max(width / sw, height / sh)
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  const context = canvas.getContext('2d')!
  context.drawImage(image, sx, sy, sw, sh, (width - sw * cover) / 2, (height - sh * cover) / 2, sw * cover, sh * cover)
  const {stylizeFrame} = await import('./comic')
  let found = false
  const drawing = await stylizeFrame(canvas.toDataURL('image/jpeg', .92),'manga',undefined,()=>{found=true})
  if (!found) throw new Error('未检出可靠五官，跳过辅助角色图')
  return drawing
}

function bytes(data: string) {
  const binary = atob(data.split(',')[1])
  const result = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) result[index] = binary.charCodeAt(index)
  return result
}

/** 只上传已绘制的辅助草图，避免反复以同一张照片强化写实脸；每部作品每种画风开始前固定参考。 */
export async function prepareIdentityReferences(jobId: string, panels: ComicPanel[]) {
  const candidates = identityCandidates(panels)
  traceClientEvent('角色参考准备开始', { candidateCount: candidates.length })
  if (!candidates.length) return []
  const keys: string[] = []
  let failed = 0
  for (const { panel, index } of candidates) {
    try {
      const data = await colorReference(panel)
      const saved = await apiFetch(`/api/jobs/${jobId}/assets`, {
        method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-asset-kind': 'identityReference' }, body: bytes(data),
      }, { stage: '角色辅助参考上传', timeoutMs: 15000 }) as { key: string }
      if (!saved.key) throw new Error('服务器未返回参考图编号')
      keys.push(saved.key)
      traceClientEvent('角色参考单张完成', { panelId: panel.id, panelIndex: index + 1 })
    } catch (error) {
      failed += 1
      // 角色参考只是辅助增强；单张失败不能阻断整批付费漫画生成。
      traceClientEvent('角色参考单张降级', { panelId: panel.id, panelIndex: index + 1, message: error instanceof Error ? error.message.slice(0, 180) : '未知错误' }, 'warn')
    }
  }
  traceClientEvent('角色参考准备完成', { readyCount: keys.length, failedCount: failed }, failed ? 'warn' : 'info')
  return keys
}
