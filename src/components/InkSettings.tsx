import { useState } from 'react'
import type { InkEngine } from '@/lib/anime'
import { Download, Check } from 'lucide-react'

export function InkSettings({
  server,
  engine,
  change,
}: {
  server: boolean
  engine: InkEngine
  change: (value: InkEngine) => void
}) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  async function prepare() {
    setStatus('loading')
    try {
      await (await import('@/lib/anime')).prepareAnime()
      setStatus('ready')
    } catch {
      setStatus('failed')
    }
  }
  return (
    <div className="sm-ink-settings">
      <label>
        日漫线稿
        <select aria-label="日漫线稿" value={engine} onChange={e => change(e.target.value as InkEngine)}>
          <option value="local">本机 AI · 免费</option>
          {server && <option value="server">云端 AI · 免费</option>}
        </select>
      </label>
      {engine === 'local' ? (
        <>
          <p>生成时自动下载线稿组件，约 32 MB，浏览器可缓存。也可以提前下载。</p>
          <button type="button" onClick={prepare} disabled={status === 'loading' || status === 'ready'}>
            {status === 'ready' ? <Check size={15} /> : <Download size={15} />}
            {status === 'loading'
              ? '正在下载并校验…'
              : status === 'ready'
                ? '已下载并校验'
                : status === 'failed'
                  ? '下载失败，点此重试'
                  : '下载日漫组件'}
          </button>
        </>
      ) : (
        <p>本次将选中的分镜缩到 320 × 320 后发送到本站，线稿服务只在内存中处理。上色和人物绘制在本机完成。</p>
      )}
      <p>清晰正脸效果最好。五官定位组件首次约 15 MB，无法定位时保留模型线稿。</p>
    </div>
  )
}
