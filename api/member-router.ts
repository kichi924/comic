import { appearanceProcedures } from './site-appearance'
import { TRPCError } from '@trpc/server'
import { and, count, desc, eq, gt, like, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { localPasswordSchema } from '@contracts/auth'
import { MEMBER_AVATARS, PLUS, nextExpiry } from '@contracts/membership'
import { adminEvents, comicJobs, comicShares, shareLikes, creditEntries, paymentDrafts, users, wallets } from '@db/schema'
import { ensureOwner } from './account-owner'
import { ensureWallet } from './credits'
import { hashPassword, startLocalSession, verifyPassword } from './local-auth'
import { adminQuery, authedQuery, createRouter } from './middleware'
import { getDb } from './queries/connection'

const page = z.number().int().min(0).max(100000)
const requestId = z.string().uuid()
const channel = z.enum(['alipay', 'wechat'])
const limit = 10
const profile = z.object({
  name: z.string().trim().min(1).max(24),
  bio: z.string().trim().max(120),
  email: z.union([z.string().trim().email().max(254), z.literal('')]),
  avatar: z.enum(MEMBER_AVATARS),
}).strict()

function changeBalance(balance: number, delta: number) {
  const next = balance + delta
  if (next < 0) throw new TRPCError({ code: 'BAD_REQUEST', message: '可用积分不足' })
  if (!Number.isSafeInteger(next) || next > 2_000_000_000) throw new TRPCError({ code: 'BAD_REQUEST', message: '积分超出范围' })
  return next
}

async function ledger(walletId: number, index: number) {
  const rows = await getDb().select().from(creditEntries)
    .where(eq(creditEntries.walletId, walletId)).orderBy(desc(creditEntries.id))
    .limit(limit + 1).offset(limit * index)
  return { rows: rows.slice(0, limit), more: rows.length > limit }
}

export const memberRouter = createRouter({
  overview: authedQuery.query(async ({ ctx }) => {
    const key = await ensureOwner(ctx.user)
    const [wallet, [jobs], [shares], [likes]] = await Promise.all([
      ensureWallet(key),
      getDb().select({ works: count() }).from(comicJobs).where(and(eq(comicJobs.ownerKey, key), eq(comicJobs.status, 'complete'))),
      getDb().select({ shares: count(), views: sql<number>`coalesce(sum(${comicShares.views}), 0)`.mapWith(Number) })
        .from(comicShares).where(eq(comicShares.ownerKey, key)),
      getDb().select({ likes: count() }).from(shareLikes).innerJoin(comicShares, eq(shareLikes.token, comicShares.token))
        .where(eq(comicShares.ownerKey, key)),
    ])
    return { balance: wallet.balance, ...jobs, ...shares, ...likes, plusUntil: ctx.user.plusUntil }
  }),

  ledger: authedQuery.input(z.object({ page })).query(async ({ ctx, input }) => {
    return ledger((await ensureWallet(await ensureOwner(ctx.user))).id, input.page)
  }),

  profile: authedQuery.input(profile).mutation(async ({ ctx, input }) => {
    await getDb().update(users).set({ ...input, email: input.email || null }).where(eq(users.id, ctx.user.id))
    return { success: true }
  }),

  password: authedQuery.input(z.object({ current: localPasswordSchema, next: localPasswordSchema }))
    .mutation(async ({ ctx, input }) => {
      if (!await verifyPassword(input.current, ctx.user.passwordHash || '')) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: '当前密码不正确' })
      }
      if (input.current === input.next) throw new TRPCError({ code: 'BAD_REQUEST', message: '请设置与当前不同的新密码' })
      const sessionVersion = ctx.user.sessionVersion + 1
      const [updated] = await getDb().update(users).set({ passwordHash: await hashPassword(input.next), sessionVersion })
        .where(and(eq(users.id, ctx.user.id), eq(users.sessionVersion, ctx.user.sessionVersion)))
      if (!updated.affectedRows) throw new TRPCError({ code: 'CONFLICT', message: '登录状态已变更，请重新登录' })
      await startLocalSession({ ...ctx.user, sessionVersion }, ctx.req.headers, ctx.resHeaders)
      return { success: true }
    }),

  // 同一请求号、同一用户只兑换一次。先锁用户，再锁钱包，统一锁顺序。
  redeem: authedQuery.input(z.object({ requestId }).strict()).mutation(async ({ ctx, input }) => {
    const wallet = await ensureWallet(await ensureOwner(ctx.user))
    const taskId = 'plus:' + ctx.user.id + ':' + input.requestId
    return getDb().transaction(async tx => {
      const [user] = await tx.select().from(users).where(eq(users.id, ctx.user.id)).for('update')
      if (!user || user.suspendedAt) throw new TRPCError({ code: 'FORBIDDEN' })
      const [current] = await tx.select().from(wallets).where(eq(wallets.id, wallet.id)).for('update')
      const [duplicate] = await tx.select().from(creditEntries)
        .where(and(eq(creditEntries.taskId, taskId), eq(creditEntries.kind, 'membership')))
      if (duplicate) return { balance: current.balance, plusUntil: user.plusUntil, duplicate: true }
      const balance = changeBalance(current.balance, -PLUS.credits)
      const plusUntil = nextExpiry(user.plusUntil)
      if (plusUntil.getTime() > Date.now() + 365 * 86400000) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: '最多可续期至 365 天后' })
      }
      await tx.update(wallets).set({ balance }).where(eq(wallets.id, current.id))
      await tx.insert(creditEntries).values({ walletId: current.id, taskId, kind: 'membership',
        amount: -PLUS.credits, note: `兑换生漫 Plus · ${PLUS.days} 天` })
      await tx.update(users).set({ plusUntil }).where(eq(users.id, user.id))
      return { balance, plusUntil, duplicate: false }
    })
  }),

  // 尚无支付服务商适配器。只能由服务端从套餐表定价，将来验签并核对商户、订单和金额后方可入账。
  checkout: authedQuery.input(z.object({ channel, packageId: z.enum(['starter', 'standard', 'creator']) }).strict()).mutation(() => {
    throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: '支付渠道尚未开通，当前不能付款' })
  }),
})

const edit = z.object({
  requestId,
  targetId: z.number().int().positive(),
  action: z.enum(['adjust', 'suspend', 'restore', 'grantPlus']),
  reason: z.string().trim().min(2).max(120),
  amount: z.number().int().min(-100000).max(100000).optional(),
}).strict().refine(x => x.action === 'adjust' ? !!x.amount : x.amount === undefined)

export const adminRouter = createRouter({
  ...appearanceProcedures,
  summary: adminQuery.query(async () => {
    const db = getDb()
    const [[all], [plus], [works], [shares], [failed]] = await Promise.all([
      db.select({ count: count() }).from(users),
      db.select({ count: count() }).from(users).where(gt(users.plusUntil, new Date())),
      db.select({ count: count() }).from(comicJobs).where(eq(comicJobs.status, 'complete')),
      db.select({ count: count() }).from(comicShares),
      db.select({ count: count() }).from(comicJobs).where(eq(comicJobs.status, 'failed')),
    ])
    return { members: all.count, plus: plus.count, works: works.count, shares: shares.count, failed: failed.count }
  }),

  members: adminQuery.input(z.object({ page, search: z.string().trim().max(32) })).query(async ({ input }) => {
    const term = '%' + input.search + '%'
    const rows = await getDb().select({
      id: users.id, name: users.name, unionId: users.unionId, role: users.role, suspendedAt: users.suspendedAt,
      balance: wallets.balance, plusUntil: users.plusUntil, createdAt: users.createdAt, lastSignInAt: users.lastSignInAt,
    }).from(users).leftJoin(wallets, eq(users.ownerKey, wallets.visitorKey))
      .where(input.search ? or(like(users.name, term), like(users.unionId, term), eq(users.id, Number(input.search) || 0)) : undefined)
      .orderBy(desc(users.id)).limit(limit + 1).offset(limit * input.page)
    return { rows: rows.slice(0, limit), more: rows.length > limit }
  }),

  ledger: adminQuery.input(z.object({ page, targetId: z.number().int().positive() })).query(async ({ input }) => {
    const [wallet] = await getDb().select({ id: wallets.id }).from(wallets)
      .innerJoin(users, eq(users.ownerKey, wallets.visitorKey)).where(eq(users.id, input.targetId))
    return wallet ? ledger(wallet.id, input.page) : { rows: [], more: false }
  }),

  edit: adminQuery.input(edit).mutation(async ({ ctx, input }) => {
    const { targetId, action, requestId, reason } = input
    const [target] = await getDb().select().from(users).where(eq(users.id, targetId))
    if (!target || target.role === 'admin') throw new TRPCError({ code: 'FORBIDDEN', message: '仅可管理普通用户' })
    const wallet = await ensureWallet(await ensureOwner(target))
    return getDb().transaction(async tx => {
      const [user] = await tx.select().from(users).where(eq(users.id, targetId)).for('update')
      if (!user || user.role === 'admin') throw new TRPCError({ code: 'FORBIDDEN' })
      const [event] = await tx.select().from(adminEvents).where(eq(adminEvents.requestId, requestId))
      if (event) {
        if (event.targetId !== targetId || event.actorId !== ctx.user.id || event.action !== action ||
          event.amount !== (input.amount ?? null) || event.reason !== reason) throw new TRPCError({ code: 'CONFLICT' })
        return { duplicate: true }
      }
      await tx.insert(adminEvents).values({ requestId, actorId: ctx.user.id, targetId, action, reason, amount: input.amount })
      if (action === 'adjust' && input.amount) {
        const [current] = await tx.select().from(wallets).where(eq(wallets.id, wallet.id)).for('update')
        const balance = changeBalance(current.balance, input.amount)
        await tx.update(wallets).set({ balance }).where(eq(wallets.id, wallet.id))
        await tx.insert(creditEntries).values({ walletId: wallet.id, taskId: 'adjust:' + requestId, kind: 'adjust',
          amount: input.amount, note: '管理调整 · ' + reason })
      } else if (action === 'grantPlus') {
        await tx.update(users).set({ plusUntil: nextExpiry(user.plusUntil) }).where(eq(users.id, targetId))
      } else {
        await tx.update(users).set({
          suspendedAt: action === 'suspend' ? new Date() : null, sessionVersion: user.sessionVersion + 1,
        }).where(eq(users.id, targetId))
      }
      return { duplicate: false }
    })
  }),

  audit: adminQuery.input(z.object({ page })).query(async ({ input }) => {
    const rows = await getDb().select().from(adminEvents).orderBy(desc(adminEvents.id)).limit(limit + 1).offset(limit * input.page)
    return { rows: rows.slice(0, limit), more: rows.length > limit }
  }),

  shares: adminQuery.input(z.object({ page })).query(async ({ input }) => {
    const rows = await getDb().select({ id: comicShares.id, token: comicShares.token, title: comicShares.title,
      name: users.name, ownerId: users.id, views: comicShares.views, invites: comicShares.invites, createdAt: comicShares.createdAt,
      likes: sql<number>`(select count(*) from ${shareLikes} where ${shareLikes.token} = ${comicShares.token})`.mapWith(Number),
    }).from(comicShares).leftJoin(users, eq(users.ownerKey, comicShares.ownerKey))
      .orderBy(desc(comicShares.id)).limit(limit + 1).offset(limit * input.page)
    return { rows: rows.slice(0, limit), more: rows.length > limit }
  }),
  removeShare: adminQuery.input(z.object({ id: z.number().int().positive(), reason: z.string().trim().min(2).max(96) }))
    .mutation(async ({ ctx, input }) => getDb().transaction(async tx => {
      const [share] = await tx.select({ ownerKey: comicShares.ownerKey }).from(comicShares).where(eq(comicShares.id, input.id)).for('update')
      if (!share) throw new TRPCError({ code: 'NOT_FOUND', message: '分享已失效' })
      const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.ownerKey, share.ownerKey))
      await tx.delete(comicShares).where(eq(comicShares.id, input.id))
      await tx.insert(adminEvents).values({ requestId: crypto.randomUUID(), actorId: ctx.user.id, targetId: owner?.id,
        action: 'removeShare', reason: '#' + input.id + ' ' + input.reason })
      return { success: true }
    })),

  channels: adminQuery.query(async () => getDb().select().from(paymentDrafts)),
  saveChannel: adminQuery.input(z.object({ channel, merchantId: z.string().trim().regex(/^([A-Za-z0-9_-]{4,32})?$/) }).strict())
    .mutation(async ({ ctx, input }) => getDb().transaction(async tx => {
      await tx.insert(paymentDrafts).values(input).onDuplicateKeyUpdate({ set: { merchantId: input.merchantId } })
      await tx.insert(adminEvents).values({ requestId: crypto.randomUUID(), actorId: ctx.user.id,
        action: 'paymentDraft', reason: input.channel + (input.merchantId ? ' 更新商户号草稿' : ' 清空商户号草稿') })
      return { enabled: false }
    })),
})
