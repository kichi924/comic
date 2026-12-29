import { z } from 'zod'

export const localUsernameSchema = z.string()
  .trim()
  .min(3, '账号至少需要 3 个字符')
  .max(24, '账号最多 24 个字符')
  .regex(/^[A-Za-z0-9_]+$/, '账号只能使用字母、数字和下划线')

export const localPasswordSchema = z.string()
  .min(8, '密码至少需要 8 个字符')
  .max(72, '密码最多 72 个字符')

export const localCredentialsSchema = z.object({
  username: localUsernameSchema,
  password: localPasswordSchema,
})

export function normalizeLocalUsername(value: string) {
  return value.normalize('NFKC').trim().toLowerCase()
}

export function localUnionId(username: string) {
  return `local:${normalizeLocalUsername(username)}`
}
