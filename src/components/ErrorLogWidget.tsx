import { useEffect, useState } from 'react'
import { Activity, Check, Copy, LoaderCircle } from 'lucide-react'
import { toast } from 'sonner'
import { latestClientError, onClientError, type ClientErrorReport } from '@/lib/error-report'
import { copyCurrentDiagnostics, currentClientSession, onClientSession, type ClientSession } from '@/lib/client-session'

export function ErrorLogWidget() {
  const [latest, setLatest] = useState<ClientErrorReport | null>(() => latestClientError())
  const [session, setSession] = useState<ClientSession | null>(() => currentClientSession())
  const [copying, setCopying] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => onClientError(report => { setLatest(report); setCopied(false) }), [])
  useEffect(() => onClientSession(value => { setSession(value); setCopied(false) }), [])

  const copy = async () => {
    setCopying(true)
    try {
      const snapshotId = await copyCurrentDiagnostics()
      setCopied(true)
      toast.success(`已复制新诊断快照 ${snapshotId.slice(0, 8)}，每次复制编号都不同`, { duration: 5000 })
    } catch {
      toast.error('浏览器未允许复制，请在系统浏览器中打开后重试')
    } finally { setCopying(false) }
  }
  const lastStage = session?.events.at(-1)?.stage
  return <button
    type="button"
    className={`error-log-widget${latest ? ' has-error' : ''}`}
    onClick={copy}
    disabled={copying}
    aria-label={copied ? '本次会话诊断已复制' : '复制本次会话诊断'}
    title={`本次会话：${session?.id || '尚未开始'}${lastStage ? `\n最后阶段：${lastStage}` : ''}\n点击复制本次诊断，不再默认复制旧错误`}
  >
    {copying ? <LoaderCircle className="spin" size={17} /> : copied ? <Check size={17} /> : session ? <Copy size={17} /> : <Activity size={17} />}
    <span>{copying ? '整理中' : copied ? '已复制' : '本次诊断'}</span>
    {latest && !copied && <i aria-label="有错误，诊断将优先使用本次会话" />}
  </button>
}
