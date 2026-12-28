import { and, eq, sql } from "drizzle-orm";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { getDb } from "./queries/connection";
import { creditEntries, wallets } from "@db/schema";

export const PRICE = { input: 13, output: 68, cachedInput: 1.3 };
export const CREDITS_PER_YUAN = 1000;
export const INITIAL_TEST_CREDITS = 100_000;
export const TEST_CREDIT_GRANT = 20_000;

export async function walletFor(c: Context) {
  let key = getCookie(c, "ft_wallet");
  if (!key || !/^[a-f0-9]{48}$/.test(key)) {
    key = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    setCookie(c, "ft_wallet", key, { httpOnly: true, sameSite: "Lax", secure: c.req.url.startsWith("https:"), maxAge: 60 * 60 * 24 * 365, path: "/" });
  }
  await getDb().insert(wallets).values({ visitorKey: key, balance: INITIAL_TEST_CREDITS }).onDuplicateKeyUpdate({ set: { visitorKey: key } });
  const [wallet] = await getDb().select().from(wallets).where(eq(wallets.visitorKey, key)).limit(1);
  return wallet;
}

export function costFor(inputTokens: number, outputTokens: number) {
  return inputTokens / 1e6 * PRICE.input + outputTokens / 1e6 * PRICE.output;
}

export async function chargeOnce(walletId: number, taskId: string, kind: string, amount: number, note: string, tokens = { input: 0, output: 0 }) {
  return getDb().transaction(async tx => {
    const [existing] = await tx.select().from(creditEntries).where(and(eq(creditEntries.taskId, taskId), eq(creditEntries.kind, kind))).limit(1);
    if (existing) {
      if (existing.walletId !== walletId) throw new Error("TASK_ID_CONFLICT");
      return { duplicate: true, balance: (await tx.select().from(wallets).where(eq(wallets.id, walletId)))[0]?.balance ?? 0 };
    }
    const updated = await tx.update(wallets).set({ balance: sql`balance - ${amount}` }).where(and(eq(wallets.id, walletId), sql`balance >= ${amount}`));
    if (Number(updated[0].affectedRows) === 0) throw new Error("INSUFFICIENT_CREDITS");
    await tx.insert(creditEntries).values({ walletId, taskId, kind, amount: -amount, note, inputTokens: tokens.input, outputTokens: tokens.output });
    const [wallet] = await tx.select().from(wallets).where(eq(wallets.id, walletId));
    return { duplicate: false, balance: wallet.balance };
  });
}

export async function refundOnce(walletId: number, taskId: string, amount: number, note = "生成失败，积分已退回") {
  if (amount <= 0) return;
  return getDb().transaction(async tx => {
    const [existing] = await tx.select().from(creditEntries).where(and(eq(creditEntries.taskId, taskId), eq(creditEntries.kind, "refund"))).limit(1);
    if (existing) {
      if (existing.walletId !== walletId) throw new Error("TASK_ID_CONFLICT");
      return;
    }
    await tx.update(wallets).set({ balance: sql`balance + ${amount}` }).where(eq(wallets.id, walletId));
    await tx.insert(creditEntries).values({ walletId, taskId, kind: "refund", amount, note });
  });
}
