import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchRequestHandler } from '@trpc/server/adapters/fetch'
import { authRouter } from './auth-router'
import { createContext } from './context'
import * as auth from './local-auth'

function me() {
  return fetchRequestHandler({
    endpoint: '/api/trpc',
    req: new Request('http://localhost:3000/api/trpc/me'),
    router: authRouter,
    createContext,
  })
}

describe('身份查询与登录状态', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('只有无会话或已失效的会话返回游客，响应不存入缓存', async () => {
    const result = await me()
    expect(result.status).toBe(200)
    expect(result.headers.get('cache-control')).toBe('private, no-store')
    expect(await result.json()).toMatchObject({ result: { data: { json: null } } })
  })

  it('身份服务故障不能把已登录用户改为游客，也不能泄露错误详情', async () => {
    vi.spyOn(auth, 'authenticateRequest').mockRejectedValueOnce(new Error('private database failure'))
    const result = await me()
    expect(result.status).toBe(500)
    const payload = await result.text()
    expect(payload).not.toContain('private database failure')
    expect(JSON.parse(payload)).toHaveProperty('error.json.data.code', 'INTERNAL_SERVER_ERROR')
  })
})
