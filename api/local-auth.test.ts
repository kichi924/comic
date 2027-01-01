import { describe, expect, it } from 'vitest'
import { localCredentialsSchema, localUnionId, normalizeLocalUsername } from '@contracts/auth'
import type { User } from '@db/schema'
import { createLocalSession, hashPassword, toPublicUser, verifyLocalSession, verifyPassword } from './local-auth'

const user: User = {
  id: 42,
  unionId: 'local:reader_1',
  ownerKey: '11111111-1111-4111-8111-111111111111',
  passwordHash: 'never-return-this-hash',
  name: 'reader_1',
  email: null,
  bio: null, plusUntil: null, suspendedAt: null, sessionVersion: 0,
  avatar: null,
  role: 'user',
  createdAt: new Date('2026-12-27T00:00:00Z'),
  updatedAt: new Date('2026-12-27T00:00:00Z'),
  lastSignInAt: new Date('2026-12-27T00:00:00Z'),
}

describe('生漫独立账号', () => {
  it('账号大小写归一，校验长度和允许字符', () => {
    expect(normalizeLocalUsername('  Reader_1  ')).toBe('reader_1')
    expect(localUnionId('Reader_1')).toBe('local:reader_1')
    expect(localCredentialsSchema.safeParse({ username: 'reader_1', password: '8chars-password' }).success).toBe(true)
    expect(localCredentialsSchema.safeParse({ username: 'ab', password: '8chars-password' }).success).toBe(false)
    expect(localCredentialsSchema.safeParse({ username: 'reader!', password: '8chars-password' }).success).toBe(false)
    expect(localCredentialsSchema.safeParse({ username: 'reader_1', password: 'short' }).success).toBe(false)
  })

  it('密码使用随机盐哈希，不明文保存且可正确校验', async () => {
    const first = await hashPassword('correct-horse-42')
    const second = await hashPassword('correct-horse-42')
    expect(first).toMatch(/^scrypt-v1\$/)
    expect(first).not.toContain('correct-horse-42')
    expect(second).not.toBe(first)
    expect(await verifyPassword('correct-horse-42', first)).toBe(true)
    expect(await verifyPassword('wrong-password', first)).toBe(false)
    expect(await verifyPassword('correct-horse-42', 'malformed')).toBe(false)
  })

  it('项目会话可验证，篡改后失效，第三方身份不能签成项目账号', async () => {
    const token = await createLocalSession(user)
    expect(await verifyLocalSession(token)).toEqual({ userId: 42, unionId: 'local:reader_1', sessionVersion: 0 })
    const tampered = `${token.slice(0, -1)}${token.endsWith('x') ? 'y' : 'x'}`
    expect(tampered).not.toBe(token)
    expect(await verifyLocalSession(tampered)).toBeNull()
    expect(await verifyLocalSession(token + '=')).toBeNull()
    await expect(createLocalSession({ ...user, unionId: 'external-user' })).rejects.toThrow('LOCAL_ACCOUNT_REQUIRED')
  })

  it('返回浏览器的用户结构不包含密码哈希', () => {
    const publicUser = toPublicUser(user)
    expect(publicUser).not.toHaveProperty('passwordHash')
    expect(JSON.stringify(publicUser)).not.toContain('never-return-this-hash')
    expect(publicUser).toMatchObject({ id: 42, name: 'reader_1', ownerKey: user.ownerKey })
  })
})
