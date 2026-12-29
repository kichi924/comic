import { signupCredits } from '@contracts/membership'
import { z } from 'zod'
import { TRPCError } from '@trpc/server'
import { eq, sql } from 'drizzle-orm'
import { localCredentialsSchema, localUnionId } from '@contracts/auth'
import { comicShares, creditEntries, users, wallets } from '@db/schema'
import { createRouter, publicQuery } from './middleware'
import { getDb } from './queries/connection'
import { findUserByUnionId } from './queries/users'
import { clearLocalSession, hashPassword, startLocalSession, toPublicUser, verifyPassword } from './local-auth'

// 对单实例的重复密码尝试限流。集群还需在网关实施按来源/IP 的频控。
const attempts = new Map<string, { count: number, expires: number }>()
function throttle(unionId: string) {
  const now = Date.now()
  if (attempts.size >= 10000) {
    for (const [key, record] of attempts) if (record.expires <= now) attempts.delete(key)
    if (attempts.size >= 10000) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: '请求过多，请稍后再试' })
  }
  const record = attempts.get(unionId)
  if (!record || record.expires <= now) attempts.set(unionId, { count: 1, expires: now + 60_000 })
  else if (++record.count > 10) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: '请求过多，请一分钟后再试' })
}

export const authRouter = createRouter({
  // 身份探测允许匿名返回 null；返回结构永远不含密码哈希。
  me: publicQuery.query(({ ctx }) => ctx.user ? toPublicUser(ctx.user) : null),

  register: publicQuery.input(localCredentialsSchema.extend({ ref: z.string().regex(/^[a-f0-9]{24}$/).optional() })).mutation(async ({ ctx, input }) => {
    const unionId = localUnionId(input.username)
    throttle(unionId)
    const ownerKey = crypto.randomUUID()
    const bonus = signupCredits(process.env.SIGNUP_CREDITS)
    const passwordHash = await hashPassword(input.password)
    try {
      await getDb().transaction(async tx => {
        await tx.insert(users).values({
        ownerKey,
        unionId,
        name: input.username,
        passwordHash,
        role: 'user',
        lastSignInAt: new Date(),
        })
        if (input.ref) await tx.update(comicShares).set({ invites: sql`invites + 1` }).where(eq(comicShares.token, input.ref))
        const [wallet] = await tx.insert(wallets).values({ visitorKey: ownerKey, balance: bonus }).$returningId()
        if (bonus) await tx.insert(creditEntries).values({
          walletId: wallet.id, taskId: 'welcome:' + ownerKey, kind: 'welcome', amount: bonus, note: '新用户体验积分',
        })
      })
    } catch (error) {
      if (/duplicate|ER_DUP_ENTRY/i.test(String(error instanceof Error ? error.cause || error : error))) {
        throw new TRPCError({ code: 'CONFLICT', message: '这个账号已被注册，请直接登录' })
      }
      throw error
    }
    const user = await findUserByUnionId(unionId)
    if (!user) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: '账号已创建，但登录状态建立失败，请重新登录' })
    await startLocalSession(user, ctx.req.headers, ctx.resHeaders)
    return toPublicUser(user)
  }),

  login: publicQuery.input(localCredentialsSchema).mutation(async ({ ctx, input }) => {
    throttle(localUnionId(input.username))
    const user = await findUserByUnionId(localUnionId(input.username))
    const valid = await verifyPassword(input.password, user?.passwordHash || '')
    if (!user || !valid) throw new TRPCError({ code: 'UNAUTHORIZED', message: '账号或密码不正确' })
    if (user.suspendedAt) throw new TRPCError({ code: 'FORBIDDEN', message: '该账号已暂停使用，请联系管理员' })
    attempts.delete(user.unionId)
    const lastSignInAt = new Date()
    await getDb().update(users).set({ lastSignInAt }).where(eq(users.id, user.id))
    const signedIn = { ...user, lastSignInAt }
    await startLocalSession(signedIn, ctx.req.headers, ctx.resHeaders)
    return toPublicUser(signedIn)
  }),

  // 退出始终清除本项目会话及旧第三方 Cookie；过期会话也可以正常退出。
  logout: publicQuery.mutation(({ ctx }) => {
    clearLocalSession(ctx.req.headers, ctx.resHeaders)
    return { success: true }
  }),
})
