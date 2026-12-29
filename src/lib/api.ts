import { recordClientError } from './error-report'

export type ApiWorkContext = {
  traceId?: string
  jobId?: string
  stage?: string
  attempt?: number
  timeoutMs?: number
}

export async function apiFetch(url: string, init?: RequestInit, work: ApiWorkContext = {}) {
  const method = init?.method || 'GET'
  const clientTraceId = work.traceId || crypto.randomUUID()
  const headers = new Headers(init?.headers)
  headers.set('x-client-request-id', clientTraceId)
  if (work.stage) headers.set('x-work-stage', encodeURIComponent(work.stage.slice(0, 120)))
  const diagnostic = { method, path: url, requestId: `client-${clientTraceId}`, ...work }
  let response: Response
  const controller = work.timeoutMs ? new AbortController() : undefined
  const timeout = controller ? setTimeout(() => controller.abort(new Error('请求超时')), work.timeoutMs) : undefined
  try {
    response = await fetch(url, { ...init, headers, signal: init?.signal || controller?.signal })
  } catch (error) {
    const message = `网络连接失败，请检查网络后重试（${error instanceof Error ? error.message : '请求未送达'}）`
    recordClientError({ ...diagnostic, message })
    throw new Error(message)
  } finally {
    if (timeout) clearTimeout(timeout)
  }
  const text = await response.text()
  const requestId = response.headers.get('x-request-id') || `client-${clientTraceId}`
  let data
  try { data = text ? JSON.parse(text) : {} }
  catch {
    const message = response.status === 413
      ? '提交内容超过网关限制，请求未到达应用服务；请使用最新版本重试'
      : `服务返回异常（HTTP ${response.status}），请稍后重试`
    recordClientError({ ...diagnostic, message, status: response.status, requestId })
    throw new Error(message)
  }
  if (!response.ok) {
    const message = response.status === 413
      ? '画面数据超过服务端限制，请压缩视频或选择较短片段后重试'
      : data?.error || `请求失败（HTTP ${response.status}）`
    recordClientError({ ...diagnostic, message, status: response.status, requestId: data?.requestId || requestId })
    throw new Error(requestId ? `${message}（请求编号 ${requestId}）` : message)
  }
  return data
}
