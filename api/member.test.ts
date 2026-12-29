import { describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { users, comicShares, shareLikes } from '@db/schema'
import { PLUS, memberRate, nextExpiry } from '@contracts/membership'
import { BILLING } from '@contracts/comic-rules'
import { appRouter } from './router'
import { getDb } from './queries/connection'
import { authenticateRequest } from './local-auth'
import { ensureWallet, settleCredits } from './credits'
import { env } from './lib/env'

const anonymous = () => appRouter.createCaller({ req: new Request('http://localhost:3000'), resHeaders: new Headers() })

describe('会员边界', () => {
  it('禁止游客切换皮肤', async () => {
    await expect(anonymous().admin.siteSkin()).rejects.toMatchObject({code:'UNAUTHORIZED'})
    await expect(anonymous().admin.saveSiteSkin({skin:'classic'})).rejects.toMatchObject({code:'UNAUTHORIZED'})
  })

  it('续费叠加有效天数，过期自动恢复普通价', () => {
    const day = 86400000
    const now = Date.now()
    const until = nextExpiry(null, now)
    expect(until.getTime()).toBe(now + PLUS.days * day)
    expect(memberRate(until, now)).toBe(PLUS.redrawPerPanel)
    expect(memberRate(until, until.getTime())).toBe(BILLING.redrawCreditsPerPanel)
    expect(nextExpiry(until, now + day).getTime()).toBe(now + 2 * PLUS.days * day)
    expect(nextExpiry(new Date(now - day), now)).toEqual(until)
  })

  it('访客无法读取会员和管理数据', async () => {
    await expect(anonymous().member.overview()).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(anonymous().admin.summary()).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})

// 仅测试专用的已迁移 *_qa 库。每次使用随机账号，保留流水供核查。
// RUN_MEMBER_DB=1 SIGNUP_CREDITS=2000 DATABASE_URL=.../comic_qa npm test -- api/member.test.ts
describe.runIf(process.env.RUN_MEMBER_DB === '1')('会员交易与权限 · MySQL', () => {
  async function register(ref?: string) {
    const username = 'qa_' + crypto.randomUUID().slice(0, 8)
    const password = crypto.randomUUID()
    const req = new Request('http://localhost:3000', { headers: { host: 'localhost:3000' } })
    const resHeaders = new Headers()
    const visitor = appRouter.createCaller({ req, resHeaders })
    const account = await visitor.auth.register({ username, password, ref })
    const cookie = resHeaders.getSetCookie()[0].split(';')[0]
    const headers = new Headers({ cookie })
    const user = await authenticateRequest(headers)
    const api = appRouter.createCaller({ req, resHeaders: new Headers(), user })
    return { username, password, account, cookie, headers, user, api }
  }

  it('私人预览关闭转写时不再下载模型', async () => {
    expect(new URL(env.databaseUrl).pathname).toMatch(/_qa$/)
    const { default: app } = await import('./boot')
    try {
      vi.stubEnv('PRIVATE_PREVIEW', 'true')
      vi.stubEnv('ASR_ENABLED', 'false')
      const result = await app.request('/api/capabilities')
      expect(result.headers.get('cache-control')).toBe('no-store')
      expect(await result.json()).toMatchObject({ asr:false, privatePreview:true })
      const model = await app.request('/api/local-ai/models/onnx-community/whisper-base/resolve/main/config.json')
      expect(model.status).toBe(503)
    } finally {
      vi.unstubAllEnvs()
    }
  }, 25_000)

  it('验证注册归因、钱包并发、账务边界、后台权限和支付占位', async ({ onTestFinished }) => {
    expect(new URL(env.databaseUrl).pathname).toMatch(/_qa$/)
    expect(process.env.SIGNUP_CREDITS).toBe('2000')
    const db = getDb()
    const staff = await register()
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, staff.user.id))
    onTestFinished(async () => {
      await db.update(users).set({ role: 'user' }).where(eq(users.id, staff.user.id))
    })
    const admin = appRouter.createCaller({
      req: new Request('http://localhost:3000'), resHeaders: new Headers(), user: await authenticateRequest(staff.headers),
    }).admin
    const token = crypto.randomUUID().replaceAll('-', '').slice(0, 24)
    const [share] = await db.insert(comicShares).values({ title: '会员测试', token, ownerKey: staff.user.ownerKey!, snapshot: '{}' }).$returningId()
    const { user, api, account, username, password, headers, cookie } = await register(token)
    expect(account).not.toHaveProperty('passwordHash')
    expect(user.ownerKey).not.toBe(staff.user.ownerKey)
    expect((await admin.shares({ page: 0 })).rows.find(x => x.token === token)?.invites).toBe(1)
    await expect(anonymous().auth.register({ username, password, ref: token })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(api.admin.members({ page: 0, search: '' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await api.member.profile({ name: '测试读者', email: 'test@example.com', avatar: '🐱', bio: '漫画' })
    expect((await authenticateRequest(headers)).name).toBe('测试读者')
    const wallet = await ensureWallet(user.ownerKey!)
    expect(wallet.balance).toBe(2000)
    const requestId = crypto.randomUUID()
    const receipts = await Promise.all([api.member.redeem({ requestId }), api.member.redeem({ requestId })])
    expect(receipts.filter(r => r.duplicate)).toHaveLength(1)
    expect((await api.member.overview()).balance).toBe(1000)
    const taskId = crypto.randomUUID()
    const jobId = crypto.randomUUID()
    await settleCredits(jobId, wallet.id, taskId, 'redraw', 64, '折扣')
    await expect(settleCredits(jobId, wallet.id, taskId, 'understand', 0, '冲突')).rejects.toThrow('TASK_ID_CONFLICT')
    await expect(settleCredits(crypto.randomUUID(), wallet.id, taskId, 'redraw', 0, '冲突')).rejects.toThrow('TASK_ID_CONFLICT')
    await expect(api.member.redeem({ requestId: crypto.randomUUID() })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect((await api.member.overview()).balance).toBe(936)
    await settleCredits(jobId, wallet.id, taskId, 'redraw', 0, '退款')
    const adjust = { action: 'adjust' as const, targetId: user.id, amount: -100, reason: '金额调整', requestId: crypto.randomUUID() }
    expect((await admin.edit(adjust)).duplicate).toBe(false)
    expect((await admin.edit(adjust)).duplicate).toBe(true)
    await expect(admin.edit({ ...adjust, amount: -9999, requestId: crypto.randomUUID() })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect((await admin.ledger({ page: 0, targetId: user.id })).rows).toHaveLength(5)
    const previous = (await admin.channels()).find(draft => draft.channel === 'alipay')?.merchantId || ''
    onTestFinished(async () => {
      await admin.saveChannel({ channel: 'alipay', merchantId: previous })
    })
    await admin.saveChannel({ channel: 'alipay', merchantId: 'TEST123' })
    expect((await admin.channels()).some(x => x.channel === 'alipay' && x.merchantId === 'TEST123')).toBe(true)
    for (const channel of ['alipay','wechat'] as const) {
      await expect(api.member.checkout({ channel, packageId: 'starter' })).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' })
    }
    const { default: app } = await import('./boot')
    for (const channel of ['alipay','wechat']) {
      expect((await app.request('/api/payments/' + channel + '/notify', { method: 'POST' })).status).toBe(501)
    }
    const res = await app.request('/api/wallet', { headers: { cookie } })
    expect(await res.json()).toMatchObject({ balance: 900, pricing: { redrawPerPanel: 64 }, paymentAvailable: false })
    await db.insert(shareLikes).values({ token, ownerKey: user.ownerKey! })
    const shares = await admin.shares({ page: 0 })
    expect(shares.rows.find(x => x.token === token)).toMatchObject({ invites: 1, likes: 1 })
    await admin.removeShare({ id: share.id, reason: '撤销测试分享' })
    expect(await db.select().from(shareLikes).where(eq(shareLikes.token, token))).toHaveLength(0)
    await api.member.password({ current: password, next: crypto.randomUUID() })
    await expect(authenticateRequest(headers)).rejects.toThrow('AUTH_REQUIRED')
    await admin.edit({ action: 'suspend', targetId: user.id, reason: '暂停测试', requestId: crypto.randomUUID() })
    expect((await admin.members({ page: 0, search: username })).rows[0].suspendedAt).toBeTruthy()
    await admin.edit({ action: 'restore', targetId: user.id, reason: '恢复测试', requestId: crypto.randomUUID() })
    expect((await admin.members({ page: 0, search: username })).rows[0].suspendedAt).toBeNull()
    expect((await admin.audit({ page: 0 })).rows.filter(x => x.actorId === staff.user.id)).toHaveLength(5)
    const before = await admin.siteSkin()
    await expect(api.admin.saveSiteSkin({skin:'blossom'})).rejects.toMatchObject({code:'FORBIDDEN'})
    await expect(admin.saveSiteSkin({skin:'unknown' as 'journal'})).rejects.toMatchObject({code:'BAD_REQUEST'})
    expect(await admin.siteSkin()).toEqual(before)
    try {
      await admin.saveSiteSkin({skin:'blossom'})
      const publicRead = await app.request('/api/site-skin')
      expect(publicRead.headers.get('cache-control')).toBe('no-store')
      expect(await publicRead.json()).toEqual({skin:'blossom'})
      expect((await admin.audit({ page:0 })).rows).toContainEqual(expect.objectContaining({
        actorId:staff.user.id, action:'siteSkin', reason:expect.stringContaining('樱花粉'),
      }))
    } finally {
      await admin.saveSiteSkin(before)
    }
  }, 25_000)
})
