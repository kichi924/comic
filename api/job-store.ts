import { and, eq, gt, sql } from "drizzle-orm";
import { comicJobs, jobWork } from "@db/schema";
import { getDb } from "./queries/connection";

const LEASE_MS = 60_000;

type JobTransaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
type Document = Record<string, unknown>;
type Batch = { creationMode?: string, style?: string, aiStyle?: string, redrawRecipeVersion?: string };
export type StoredPanel = Document & {
  id: string, imageKey?: string, styledImageKey?: string, styledImage?: string, redrawStatus?: string,
};
export type StoredResult = Batch & { title?: string, panels: StoredPanel[] };
export type RedrawState = { taskId: string, status: string, refunded?: boolean, styledImageKey?: string, heartbeatAt?: number };
type RecoveryPayload = {
  understanding?: unknown, understandingTaskId?: string, submittedAt?: string,
  checkpoints?: { understandingCompleteAt?: string },
};
export type JobPatch = Partial<Pick<typeof comicJobs.$inferInsert, "title" | "progress" | "stage" | "status" | "error">> & {
  payload?: Document | string, result?: StoredResult | string | null,
};

export async function claimWork(taskId: string, jobId: string, kind: "understand" | "redraw" | "finalize", leaseId: string) {
  return getDb().transaction(async tx => {
    const [existing] = await tx.select().from(jobWork).where(eq(jobWork.taskId, taskId)).for("update").limit(1);
    const now = new Date();
    if (existing && existing.leaseExpiresAt.getTime() > now.getTime() && existing.leaseId !== leaseId) return false;
    if (existing && existing.leaseId === leaseId) return true;
    const expires = new Date(now.getTime() + LEASE_MS);
    if (existing) {
      await tx.update(jobWork).set({ leaseId, leaseExpiresAt: expires, heartbeatAt: now, revision: existing.revision + 1, kind, jobId }).where(eq(jobWork.taskId, taskId));
    } else {
      await tx.insert(jobWork).values({ taskId, jobId, kind, leaseId, leaseExpiresAt: expires, heartbeatAt: now });
    }
    return true;
  }).catch(error => {
    if (String(error).includes("Duplicate")) return false;
    throw error;
  });
}

export async function heartbeatWork(taskId: string, leaseId: string) {
  const now = new Date();
  const updated = await getDb().update(jobWork).set({ heartbeatAt: now, leaseExpiresAt: new Date(now.getTime() + LEASE_MS) })
    .where(and(eq(jobWork.taskId, taskId), eq(jobWork.leaseId, leaseId)));
  return Number(updated[0].affectedRows) > 0;
}

export async function releaseWork(taskId: string, leaseId: string) {
  await getDb().delete(jobWork).where(and(eq(jobWork.taskId, taskId), eq(jobWork.leaseId, leaseId)));
}

async function assertLease(tx: JobTransaction, taskId: string | undefined, leaseId: string | undefined) {
  if (!taskId || !leaseId) return;
  const [work] = await tx.select().from(jobWork).where(and(eq(jobWork.taskId, taskId), eq(jobWork.leaseId, leaseId))).limit(1);
  if (!work || work.leaseExpiresAt.getTime() <= Date.now()) throw new Error("STALE_WORK_LEASE");
}

function isObject(value: unknown): value is Document {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

type MergeFields<A, B> = {
  [K in keyof A | keyof B]: K extends keyof B
    ? K extends keyof A
      ? B[K] extends Document ? MergeFields<A[K], B[K]> : B[K]
      : B[K]
    : K extends keyof A ? A[K] : never;
};
export function mergePayload<A extends Document, B extends Document>(current: A, incoming: B): MergeFields<A, B>;
export function mergePayload(current: unknown, incoming: unknown): unknown {
  if (!isObject(current) || !isObject(incoming)) return incoming;
  const output: Document = { ...current };
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined) {
      if (["understandingVisuals", "understandingAnalysis", "understandingVisualBatches", "understandingVisualUsage", "understandingAnalysisUsage", "understandingStoryboardDraft", "understandingInputHash", "source"].includes(key)) delete output[key];
      continue;
    }
    output[key] = isObject(value) && isObject(output[key]) ? mergePayload(output[key], value) : value;
  }
  return output;
}

export function failedRedrawsNeedingSettlement(tasks: Record<string, RedrawState>) {
  const unique = new Map<string, RedrawState>();
  Object.values(tasks || {}).forEach(state => {
    if (state?.status === "failed" && state.refunded !== true && typeof state.taskId === "string") unique.set(state.taskId, state);
  });
  return Array.from(unique.values());
}

export function matchesRedrawBatch(result: Batch | null, input: { style: string, recipeVersion: string }) {
  return result?.creationMode === "redraw" && result.aiStyle === input.style && result.redrawRecipeVersion === input.recipeVersion;
}

/** 只拦截“断点续作完成”的伪完成；理解失败后的明确原片基础稿和合法换风格仍按原语义保存。 */
export function canFinalizeRecoveryResult(payload: RecoveryPayload, result: Batch | null, stage: string) {
  if (stage !== "断点续作完成，漫画已保存" || result?.creationMode !== "redraw") return true;
  return Boolean(payload?.understanding && payload?.checkpoints?.understandingCompleteAt);
}

/** 换用新理解任务号前，必须核对上一个已提交但未完成任务的费用和执行权。 */
export function previousUnderstandingTaskToReconcile(payload: RecoveryPayload, nextTaskId: string) {
  const previousTaskId = typeof payload?.understandingTaskId === "string" ? payload.understandingTaskId : "";
  if (!previousTaskId || previousTaskId === nextTaskId || payload?.understanding || !payload?.submittedAt) return "";
  return previousTaskId;
}

/** 成功格资产单调保留：旧页面的整份结果不能擦掉服务端已确认的重绘 key。 */
export function mergeComicResult(current: StoredResult | null, incoming: StoredResult): StoredResult {
  if (!current || !incoming) return incoming;
  const oldPanels = new Map((current.panels || []).map(panel => [panel.id, panel]));
  const styleChanged = current.creationMode !== incoming.creationMode || current.style !== incoming.style || current.aiStyle !== incoming.aiStyle || current.redrawRecipeVersion !== incoming.redrawRecipeVersion;
  const panels = (incoming.panels || []).map(panel => {
    const old = oldPanels.get(panel.id);
    if (!old) return panel;
    const explicitlyOriginal = panel.redrawStatus === "pending" || panel.redrawStatus === "processing" || panel.redrawStatus === "degraded";
    return {
      ...old, ...panel,
      styledImageKey: panel.styledImageKey || (styleChanged || explicitlyOriginal ? undefined : old.styledImageKey),
      styledImage: panel.styledImage || (panel.styledImageKey || styleChanged || explicitlyOriginal ? panel.styledImage : old.styledImage),
    };
  });
  return { ...current, ...incoming, panels };
}

export async function updateJob(
  id: string,
  ownerKey: string,
  updater: (current: typeof comicJobs.$inferSelect) => JobPatch,
  lease?: { taskId: string, leaseId: string },
) {
  return getDb().transaction(async tx => {
    await assertLease(tx, lease?.taskId, lease?.leaseId);
    const [current] = await tx.select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).for("update").limit(1);
    if (!current) throw new Error("JOB_NOT_FOUND");
    const {payload, result, ...fields} = updater(current);
    const patch = {
      ...fields,
      payload: typeof payload === "object" ? JSON.stringify(payload) : payload,
      result: result && typeof result === "object" ? JSON.stringify(result) : result,
    };
    await tx.update(comicJobs).set(patch).where(eq(comicJobs.id, id));
    return current;
  });
}

export async function mergeJobPayload(
  id: string,
  ownerKey: string,
  incoming: Document,
  extra: JobPatch = {},
  lease?: { taskId: string, leaseId: string },
) {
  return updateJob(id, ownerKey, current => ({
    ...extra,
    payload: mergePayload(JSON.parse(current.payload), incoming),
  }), lease);
}

export function startHeartbeat(taskId: string, leaseId: string) {
  const timer = setInterval(() => { void heartbeatWork(taskId, leaseId).catch(() => undefined); }, 15_000);
  timer.unref();
  return () => clearInterval(timer);
}

export async function hasActiveWork(taskId: string) {
  const [work] = await getDb().select().from(jobWork).where(and(eq(jobWork.taskId, taskId), gt(jobWork.leaseExpiresAt, sql`CURRENT_TIMESTAMP(3)`))).limit(1);
  return Boolean(work);
}
