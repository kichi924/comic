import { and, eq, sql } from "drizzle-orm";
import type { Context } from "hono";
import { getDb } from "./queries/connection";
import { comicJobs, creditEntries, creditSettlements, wallets } from "@db/schema";
import { BILLING } from "@contracts/comic-rules";
import { memberRate } from "@contracts/membership";
import { requireAccountOwner } from "./account-owner";

export const PRICE = { input: BILLING.inputYuanPerMTok, output: BILLING.outputYuanPerMTok, cachedInput: BILLING.cachedInputYuanPerMTok };
export const CREDITS_PER_YUAN = BILLING.creditsPerYuan;
export const INITIAL_ACCOUNT_CREDITS = 0;

export async function ensureWallet(key: string) {
  await getDb().insert(wallets).values({ visitorKey: key, balance: INITIAL_ACCOUNT_CREDITS }).onDuplicateKeyUpdate({ set: { visitorKey: key } });
  const [wallet] = await getDb().select().from(wallets).where(eq(wallets.visitorKey, key)).limit(1);
  return wallet;
}

export async function walletFor(c: Context) {
  const { ownerKey, user } = await requireAccountOwner(c);
  return { ...await ensureWallet(ownerKey), redrawPerPanel: memberRate(user.plusUntil) };
}

export function costFor(inputTokens: number, outputTokens: number) {
  return inputTokens / 1e6 * PRICE.input + outputTokens / 1e6 * PRICE.output;
}

export function netCreditDelta(target: number, settled: number) {
  if (!Number.isInteger(target) || target < 0 || !Number.isInteger(settled) || settled < 0) throw new Error("INVALID_CREDIT_TARGET");
  return target - settled;
}

/**
 * 同一业务单只跟踪累计净额，不再用 reserve/refund/extra 的唯一流水互相堵死。
 * 失败目标为 0；用户授权重试且成功后目标恢复为单价，差额会重新正确扣除。
 */
export async function settleCredits(
  jobId: string,
  walletId: number,
  taskId: string,
  kind: "understand" | "redraw",
  target: number,
  note: string,
  tokens = { input: 0, output: 0 },
) {
  netCreditDelta(target, 0);
  await getDb().insert(creditSettlements).values({ taskId, walletId, jobId, operation: kind }).onDuplicateKeyUpdate({ set: { taskId } });
  return getDb().transaction(async tx => {
    const [account] = await tx.select().from(creditSettlements).where(eq(creditSettlements.taskId, taskId)).for("update").limit(1);
    if (!account) throw new Error("CREDIT_ACCOUNT_MISSING");
    if (account.walletId !== walletId || (account.jobId && account.jobId !== jobId) ||
        (account.operation && account.operation !== kind)) throw new Error("TASK_ID_CONFLICT");
    // v77 没有记录 jobId。已扣费的旧编号仅能由已登记该编号的原任务认领。
    if (!account.jobId) {
      if (account.settled) {
        const [job] = await tx.select({ payload: comicJobs.payload }).from(comicJobs).where(eq(comicJobs.id, jobId));
        const saved = JSON.parse(job?.payload || "{}");
        const known = kind === "understand" ? saved.understandingTaskId === taskId :
          saved.redrawTasks?.[taskId]?.taskId === taskId || saved.redraw?.taskId === taskId;
        if (!known) throw new Error("TASK_ID_CONFLICT");
      }
      await tx.update(creditSettlements).set({ jobId, operation: kind }).where(eq(creditSettlements.taskId, taskId));
    }
    const delta = netCreditDelta(target, account.settled);
    let balance = (await tx.select().from(wallets).where(eq(wallets.id, walletId)).for("update").limit(1))[0]?.balance ?? 0;
    if (delta) {
      const revision = account.revision + 1;
      if (delta > 0) {
        const updated = await tx.update(wallets).set({ balance: sql`balance - ${delta}` }).where(and(eq(wallets.id, walletId), sql`balance >= ${delta}`));
        if (Number(updated[0].affectedRows) === 0) throw new Error("INSUFFICIENT_CREDITS");
      } else {
        await tx.update(wallets).set({ balance: sql`balance + ${-delta}` }).where(eq(wallets.id, walletId));
      }
      balance += -delta;
      await tx.insert(creditEntries).values({
        walletId, taskId, kind: `${kind}#${revision}`.slice(0, 24), amount: -delta,
        note: note.slice(0, 160), inputTokens: tokens.input, outputTokens: tokens.output,
      });
      await tx.update(creditSettlements).set({ settled: target, revision }).where(eq(creditSettlements.taskId, taskId));
    }
    return { duplicate: delta === 0, delta, balance, settled: target };
  });
}
