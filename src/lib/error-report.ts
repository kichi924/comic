export type ClientErrorReport = {
  id: string
  at: string
  message: string
  method: string
  path: string
  status?: number
  requestId?: string
  page: string
  userAgent: string
  jobId?: string
  stage?: string
  attempt?: number
  online?: boolean
}

const STORAGE_KEY = 'shengman_latest_error_v1'
const EVENT_KEY = 'shengman-error-recorded'

export function latestClientError(): ClientErrorReport | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value ? JSON.parse(value) as ClientErrorReport : null
  } catch { return null }
}

export function recordClientError(input: {
  message: string
  method?: string
  path?: string
  status?: number
  requestId?: string
  traceId?: string
  jobId?: string
  stage?: string
  attempt?: number
}) {
  const report: ClientErrorReport = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    message: input.message.slice(0, 1600),
    method: input.method || 'GET',
    path: input.path || location.pathname,
    status: input.status,
    requestId: input.requestId,
    page: location.href,
    userAgent: navigator.userAgent,
    jobId: input.jobId,
    stage: input.stage,
    attempt: input.attempt,
    online: navigator.onLine,
  }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(report)) } catch { /* 隐私模式下仍保留页面内事件 */ }
  window.dispatchEvent(new CustomEvent(EVENT_KEY, { detail: report }))
  // 独立小请求只发送诊断元数据；即使原 PATCH 未送达，也能留下“浏览器所见”。
  const clientRequestId = (input.traceId || input.requestId?.replace(/^client-/, ''))?.replace(/^client-/, '')
  if (clientRequestId && /^[a-f0-9-]{36}$/.test(clientRequestId)) {
    void fetch('/api/diagnostics', {
      method: 'POST', headers: { 'content-type': 'application/json' }, keepalive: true,
      body: JSON.stringify({
        clientRequestId, jobId: input.jobId, stage: input.stage,
        method: report.method, path: report.path, status: report.status,
        level: 'error', message: report.message,
        detail: { attempt: input.attempt ?? null, online: report.online ?? null, page: report.page },
      }),
    }).catch(() => undefined)
  }
  return report
}

export function clearClientError(traceId?: string) {
  const latest = latestClientError()
  if (!latest || (traceId && latest.requestId !== `client-${traceId}`)) return false
  try { localStorage.removeItem(STORAGE_KEY) } catch { /* 页面内状态仍会清除 */ }
  window.dispatchEvent(new CustomEvent(EVENT_KEY, { detail: null }))
  return true
}

export function onClientError(listener: (report: ClientErrorReport | null) => void) {
  const handler = (event: Event) => listener((event as CustomEvent<ClientErrorReport>).detail)
  window.addEventListener(EVENT_KEY, handler)
  return () => window.removeEventListener(EVENT_KEY, handler)
}

export async function copyLatestError(report = latestClientError()) {
  if (!report) return false
  let server: unknown = null
  if (report.requestId && /^(client-)?[a-f0-9-]{36}$/.test(report.requestId)) {
    try {
      const response = await fetch(`/api/errors/${report.requestId}`)
      if (response.ok) server = (await response.json()).report
    } catch { /* 本地报告仍可复制 */ }
  }
  const historical = !Number.isFinite(Date.parse(report.at)) || Date.now() - Date.parse(report.at) > 10 * 60 * 1000
  const text = [
    historical ? '【生漫历史错误链路】这是浏览器保留的旧错误，非本次操作' : '【生漫错误链路】请协助定位这个问题',
    `报告性质：${historical ? '历史错误；请先重新执行原操作，只有新编号的报告才代表新故障' : '本次操作错误'}`,
    `本地时间：${new Date(report.at).toLocaleString('zh-CN')}`,
    `请求编号：${report.requestId || '未取得（可能是浏览器本地错误）'}`,
    `任务编号：${report.jobId || '未关联'}`,
    `工作阶段：${report.stage || '未记录'}`,
    `保存尝试：${report.attempt ?? '不适用'}`,
    `接口：${report.method} ${report.path}`,
    `HTTP 状态：${report.status ?? '无响应'}`,
    `页面：${report.page}`,
    `错误：${report.message}`,
    `浏览器在线状态：${report.online === undefined ? '未记录' : report.online ? '在线' : '离线'}`,
    `浏览器：${report.userAgent}`,
    server ? `服务端链路摘要：${JSON.stringify(server, null, 2)}` : '服务端链路摘要：近14天未取得；请按请求编号查询服务日志。',
  ].join('\n')
  if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text)
  else {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const copied = document.execCommand('copy')
    area.remove()
    if (!copied) throw new Error('浏览器未允许复制')
  }
  return true
}
