import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import * as cookie from 'cookie'
import * as jose from 'jose'
import { Session } from '@contracts/constants'
import type { User } from '@db/schema'
import { env } from './lib/env'
import { getSessionCookieOptions } from './lib/cookies'
import { findUserByUnionId } from './queries/users'

const scrypt = promisify(scryptCallback)
const HASH_VERSION = 'scrypt-v1'
const HASH_BYTES = 64
const SESSION_ISSUER = 'shengman-local-auth'
const SESSION_AUDIENCE = 'shengman-app'
const LEGACY_COOKIE = 'kimi_sid'

function signingSecret() {
  if (!env.appSecret) throw new Error('AUTH_UNAVAILABLE')
  return new TextEncoder().encode(env.appSecret)
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  const derived = await scrypt(password, salt, HASH_BYTES) as Buffer
  return [HASH_VERSION, salt.toString('base64url'), derived.toString('base64url')].join('$')
}

export async function verifyPassword(password: string, stored: string) {
  const [version, saltText, hashText] = stored.split('$')
  const validFormat = version === HASH_VERSION && Boolean(saltText) && Boolean(hashText)
  const salt = validFormat ? Buffer.from(saltText, 'base64url') : Buffer.alloc(16)
  const expected = validFormat ? Buffer.from(hashText, 'base64url') : Buffer.alloc(HASH_BYTES)
  const usableHash = expected.length === HASH_BYTES ? expected : Buffer.alloc(HASH_BYTES)
  const actual = await scrypt(password, salt, HASH_BYTES) as Buffer
  return validFormat && expected.length === HASH_BYTES && timingSafeEqual(actual, usableHash)
}

export async function createLocalSession(user: Pick<User, 'id' | 'unionId' | 'sessionVersion'>) {
  if (!user.unionId.startsWith('local:')) throw new Error('LOCAL_ACCOUNT_REQUIRED')
  return new jose.SignJWT({ unionId: user.unionId, kind: 'shengman-account', sessionVersion: user.sessionVersion })
    .setSubject(String(user.id))
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(SESSION_ISSUER)
    .setAudience(SESSION_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(Math.floor((Date.now() + Session.maxAgeMs) / 1000))
    .sign(signingSecret())
}

export async function verifyLocalSession(token: string) {
  try {
    // Accept only the canonical, unpadded Base64url encoding written by SignJWT.
    const parts = token.split('.')
    if (parts.length !== 3 || parts.some(part => !part || jose.base64url.encode(jose.base64url.decode(part)) !== part)) return null
    const { payload } = await jose.jwtVerify(token, signingSecret(), {
      algorithms: ['HS256'],
      issuer: SESSION_ISSUER,
      audience: SESSION_AUDIENCE,
    })
    const userId = Number(payload.sub)
    const unionId = payload.unionId
    if (!Number.isSafeInteger(userId) || userId <= 0 || typeof unionId !== 'string' || !unionId.startsWith('local:') || payload.kind !== 'shengman-account') return null
    return { userId, unionId, sessionVersion: payload.sessionVersion ?? 0 }
  } catch {
    return null
  }
}

export async function authenticateRequest(headers: Headers) {
  const cookies = cookie.parse(headers.get('cookie') || '')
  const token = cookies[Session.cookieName]
  const claim = token ? await verifyLocalSession(token) : null
  if (!claim) throw new Error('AUTH_REQUIRED')
  const user = await findUserByUnionId(claim.unionId)
  if (!user || user.id !== claim.userId || !user.passwordHash || user.suspendedAt || user.sessionVersion !== claim.sessionVersion) throw new Error('AUTH_REQUIRED')
  return user
}

export function toPublicUser(user: User) {
  return {
    id: user.id,
    unionId: user.unionId,
    ownerKey: user.ownerKey,
    name: user.name,
    email: user.email,
    avatar: user.avatar,
    role: user.role,
    bio: user.bio,
    plusUntil: user.plusUntil,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastSignInAt: user.lastSignInAt,
  }
}

function appendSessionCookie(resHeaders: Headers, reqHeaders: Headers, name: string, value: string, maxAge: number) {
  const options = getSessionCookieOptions(reqHeaders)
  resHeaders.append('set-cookie', cookie.serialize(name, value, {
    httpOnly: true,
    path: '/',
    sameSite: options.sameSite?.toLowerCase() as 'lax' | 'none' | 'strict',
    secure: options.secure,
    maxAge,
  }))
}

export async function startLocalSession(user: User, reqHeaders: Headers, resHeaders: Headers) {
  const token = await createLocalSession(user)
  appendSessionCookie(resHeaders, reqHeaders, Session.cookieName, token, Session.maxAgeMs / 1000)
  // 旧第三方 Cookie 不再作为身份依据；成功登录项目账号时一并移除。
  appendSessionCookie(resHeaders, reqHeaders, LEGACY_COOKIE, '', 0)
}

export function clearLocalSession(reqHeaders: Headers, resHeaders: Headers) {
  appendSessionCookie(resHeaders, reqHeaders, Session.cookieName, '', 0)
  appendSessionCookie(resHeaders, reqHeaders, LEGACY_COOKIE, '', 0)
}
