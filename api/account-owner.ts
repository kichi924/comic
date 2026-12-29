import { and, eq, isNull } from 'drizzle-orm'
import type { Context } from 'hono'
import { users, type User } from '@db/schema'
import { getDb } from './queries/connection'
import { authenticateRequest } from './local-auth'

export type AccountIdentity = { user: User, ownerKey: string }
const CONTEXT_KEY = 'shengmanAccount'

// 历史账号首次使用时分配服务端随机 ID。客户端 Cookie 不能认领任意作品或钱包。
export async function ensureOwner(user: Pick<User, 'ownerKey' | 'id'>) {
  if (user.ownerKey) return user.ownerKey
  await getDb().update(users).set({ ownerKey: crypto.randomUUID() })
    .where(and(eq(users.id, user.id), isNull(users.ownerKey)))
  const [current] = await getDb().select({ key: users.ownerKey }).from(users).where(eq(users.id, user.id))
  if (!current?.key) throw new Error('ACCOUNT_OWNER_UNAVAILABLE')
  return current.key
}

export async function requireAccountOwner(c: Context): Promise<AccountIdentity> {
  const cached = c.get(CONTEXT_KEY) as AccountIdentity | undefined
  if (cached) return cached
  const user = await authenticateRequest(c.req.raw.headers)
  const identity = { user, ownerKey: await ensureOwner(user) }
  c.set(CONTEXT_KEY, identity)
  return identity
}

export function accountOwnerOf(c: Context) {
  const identity = c.get(CONTEXT_KEY) as AccountIdentity | undefined
  if (!identity) throw new Error('AUTH_REQUIRED')
  return identity.ownerKey
}
