export type ClientSessionEvent = {
  at: string
  stage: string
  detail?: Record<string, string | number | boolean | null>
}

export type ClientSession = {
  id: string
  startedAt: string
  jobId?: string
  events: ClientSessionEvent[]
}

const STORAGE_KEY = 'shengman_current_session_v1'
const EVENT_KEY = 'shengman-session-updated'
let lifecycleBound = false
let volatileSession: ClientSession | null = null

export function currentClientSession(): ClientSession | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value ? JSON.parse(value) as ClientSession : volatileSession
  } catch { return volatileSession }
}

function save(session: ClientSession) {
  volatileSession = session
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(session)) } catch { /* 当前页面内仍可继续 */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(EVENT_KEY, { detail: session }))
}

export function startClientSession(jobId?: string) {
  const session: ClientSession = { id: crypto.randomUUID(), startedAt: new Date().toISOString(), jobId, events: [] }
  save(session)
  traceClientEvent('新创作会话已开始', { jobId: jobId || null })
  return session
}

export function ensureClientSession(jobId?: string) {
  const existing = currentClientSession()
  if (existing?.id && /^[a-f0-9-]{36}$/.test(existing.id)) {
    if (jobId && existing.jobId !== jobId) { existing.jobId = jobId; save(existing) }
    return existing
  }
  return startClientSession(jobId)
}

export function traceClientEvent(stage: string, detail?: ClientSessionEvent['detail'], level: 'info' | 'warn' | 'error' = 'info') {
  const session = ensureClientSession()
  const event = { at: new Date().toISOString(), stage: stage.slice(0, 120), detail }
  session.events = [...(session.events || []), event].slice(-60)
  save(session)
  if (typeof window === 'undefined') return event
  // 仅发送阶段和数值元数据，不包含视频、转写、作品正文或图片。
  void fetch('/api/diagnostics', {
    method: 'POST', headers: { 'content-type': 'application/json' }, keepalive: true,
    body: JSON.stringify({
      clientRequestId: session.id, jobId: session.jobId, stage,
      method: 'LOCAL', path: location.pathname, level,
      message: `本次会话：${stage}`, detail: { ...detail, online: navigator.onLine },
    }),
  }).catch(() => undefined)
  return event
}

export function bindClientLifecycle(jobId?: string) {
  const session = ensureClientSession(jobId)
  if (lifecycleBound) return () => undefined
  lifecycleBound = true
  const visibility = () => traceClientEvent(document.hidden ? '页面进入后台' : '页面恢复可见', { visibility: document.visibilityState })
  const hide = (event: PageTransitionEvent) => traceClientEvent('页面 pagehide', { persisted: event.persisted }, 'warn')
  const show = (event: PageTransitionEvent) => traceClientEvent('页面 pageshow', { persisted: event.persisted }, event.persisted ? 'warn' : 'info')
  const error = (event: ErrorEvent) => traceClientEvent('页面脚本错误', { message: String(event.message || '').slice(0, 240) }, 'error')
  const rejection = (event: PromiseRejectionEvent) => traceClientEvent('未处理的异步错误', { message: String(event.reason?.message || event.reason || '').slice(0, 240) }, 'error')
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('pagehide', hide)
  window.addEventListener('pageshow', show)
  window.addEventListener('error', error)
  window.addEventListener('unhandledrejection', rejection)
  traceClientEvent('本次诊断已启用', { jobId: session.jobId || null, userAgent: navigator.userAgent.slice(0, 240) })
  return () => {
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('pageshow', show)
    window.removeEventListener('error', error)
    window.removeEventListener('unhandledrejection', rejection)
    lifecycleBound = false
  }
}

export function onClientSession(listener: (session: ClientSession | null) => void) {
  const handler = (event: Event) => listener((event as CustomEvent<ClientSession>).detail)
  window.addEventListener(EVENT_KEY, handler)
  return () => window.removeEventListener(EVENT_KEY, handler)
}

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text)
  const area = document.createElement('textarea')
  area.value = text; area.style.position = 'fixed'; area.style.opacity = '0'
  document.body.appendChild(area); area.select()
  const copied = document.execCommand('copy'); area.remove()
  if (!copied) throw new Error('浏览器未允许复制')
}

export async function copyCurrentDiagnostics() {
  const session = ensureClientSession()
  const snapshotId = crypto.randomUUID()
  const copiedAt = new Date().toISOString()
  // 每次复制都是独立工作快照；会话编号只负责串联，不再被误当成一次故障报告的唯一编号。
  traceClientEvent('复制本次诊断快照', { snapshotId, copiedAt })
  const current = currentClientSession() || session
  const events = current.events.slice(-60).map(event => `${new Date(event.at).toLocaleString('zh-CN')}｜${event.stage}${event.detail ? `｜${JSON.stringify(event.detail)}` : ''}`).join('\n')
  const last = current.events.at(-1)
  const text = [
    '【生漫本次诊断快照】每次复制都有独立编号，请勿沿用旧快照',
    `诊断快照编号：${snapshotId}`,
    `复制时间：${new Date(copiedAt).toLocaleString('zh-CN')}`,
    `创作会话编号：client-${current.id}`,
    `任务编号：${current.jobId || '尚未创建或未关联'}`,
    `会话开始：${new Date(current.startedAt).toLocaleString('zh-CN')}`,
    `最后阶段：${last?.stage || '尚未记录'}`,
    `最后事件时间：${last ? new Date(last.at).toLocaleString('zh-CN') : '无'}`,
    `浏览器在线状态：${navigator.onLine ? '在线' : '离线'}`,
    `浏览器：${navigator.userAgent}`,
    '最近本地事件：', events || '无',
    '双端查询：服务端按创作会话编号汇总请求和本地阶段；本次复制事件已异步上报，不以等待查询结果阻塞剪贴板。',
  ].join('\n')
  // 不先 await 网络请求：iOS 可能因此失去用户手势，导致剪贴板仍保留上一份内容。
  await copyText(text)
  return snapshotId
}
