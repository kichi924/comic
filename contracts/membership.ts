import { z } from 'zod'
import { BILLING } from './comic-rules'

export const MEMBER_AVATARS = ['🐱','🐶','🐼','🐰','🦊','🦆','👾','🍙'] as const
export const PLUS = { days: 30, credits: 1000, redrawPerPanel: 64 } as const
export const CHANNELS = { alipay: '支付宝', wechat: '微信支付' } as const

export function memberRate(plusUntil: Date | null, now = Date.now()) {
  return plusUntil && plusUntil.getTime() > now ? PLUS.redrawPerPanel : BILLING.redrawCreditsPerPanel
}

export function nextExpiry(plusUntil: Date | null, now = Date.now()) {
  return new Date(Math.max(now, plusUntil?.getTime() || 0) + PLUS.days * 86_400_000)
}

export function signupCredits(setting?: string) {
  return z.coerce.number().int().min(0).max(100000).parse(setting || 0)
}
