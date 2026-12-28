import type { Context } from "hono";
import { asc, eq, lt, or } from "drizzle-orm";
import { getDb } from "./queries/connection";
import { operationLogs } from "@db/schema";
import { log } from "./lib/logger";
import { currentRequestId } from "./lib/requestcontext";
import { scrubValue } from "./lib/scrub";

export const OPERATION_LOG_RETENTION_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
let lastCleanupDay = "";

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function validId(value: unknown) {
  return typeof value === "string" && /^[a-f0-9-]{36}$/i.test(value) ? value : undefined;
}

function short(value: unknown, max: number) {
  return typeof value === "string" && value ? String(scrubValue(value)).slice(0, max) : undefined;
}

export function jobIdFromPath(path: string) {
  const match = /^\/api\/jobs\/([a-f0-9-]{36})(?:\/|$)/i.exec(path);
  return match?.[1];
}

export async function cleanupOperationLogs(now = new Date(), force = false) {
  const today = dateKey(now);
  if (!force && lastCleanupDay === today) return 0;
  lastCleanupDay = today;
  const cutoff = new Date(now.getTime() - OPERATION_LOG_RETENTION_DAYS * DAY_MS);
  const result = await getDb().delete(operationLogs).where(lt(operationLogs.logDate, cutoff));
  return result[0].affectedRows;
}

type WorkLogInput = {
  source?: "server" | "client";
  kind: string;
  level?: "info" | "warn" | "error";
  clientRequestId?: string;
  requestId?: string;
  jobId?: string;
  stage?: string;
  method?: string;
  path?: string;
  status?: number;
  durationMs?: number;
  message?: string;
  detail?: unknown;
};

/** 日志故障不影响作品处理；访问日志在请求进入时先落库，再记录真实处理结果。 */
export async function writeOperationLog(input: WorkLogInput) {
  try {
    const now = new Date();
    await getDb().insert(operationLogs).values({
      id: crypto.randomUUID(),
      logDate: now,
      source: input.source || "server",
      kind: input.kind.slice(0, 40),
      level: input.level || "info",
      requestId: validId(input.requestId) || currentRequestId(),
      clientRequestId: validId(input.clientRequestId),
      jobId: validId(input.jobId),
      stage: short(input.stage, 120),
      method: short(input.method, 12),
      path: short(input.path, 240),
      status: Number.isInteger(input.status) ? input.status : undefined,
      durationMs: Number.isInteger(input.durationMs) ? input.durationMs : undefined,
      message: short(input.message, 1200),
      detail: input.detail === undefined ? undefined : JSON.stringify(scrubValue(input.detail)).slice(0, 8000),
    });
    void cleanupOperationLogs(now).catch(error => {
      log.warn("operation log cleanup failed", { error: error instanceof Error ? error.message : String(error) });
    });
  } catch (error) {
    log.warn("durable operation log failed", { error: error instanceof Error ? error.message : String(error), kind: input.kind });
  }
}

export function requestStage(c: Context) {
  const value = c.req.header("x-work-stage");
  if (!value) return undefined;
  try { return decodeURIComponent(value).slice(0, 120); } catch { return value.slice(0, 120); }
}

export function workLog(c: Context, input: Omit<WorkLogInput, "requestId" | "clientRequestId" | "method" | "path">) {
  return writeOperationLog({
    ...input,
    requestId: currentRequestId(),
    clientRequestId: validId(c.req.header("x-client-request-id")),
    jobId: input.jobId || jobIdFromPath(c.req.path),
    stage: input.stage || requestStage(c),
    method: c.req.method,
    path: c.req.path,
  });
}

export async function operationTrace(reference: string) {
  const clientRequestId = reference.startsWith("client-") ? validId(reference.slice(7)) : undefined;
  const requestId = clientRequestId ? undefined : validId(reference);
  if (!clientRequestId && !requestId) return null;
  const selection = {
    source: operationLogs.source,
    kind: operationLogs.kind,
    level: operationLogs.level,
    jobId: operationLogs.jobId,
    stage: operationLogs.stage,
    method: operationLogs.method,
    path: operationLogs.path,
    status: operationLogs.status,
    durationMs: operationLogs.durationMs,
    message: operationLogs.message,
    detail: operationLogs.detail,
    createdAt: operationLogs.createdAt,
  };
  const where = clientRequestId ? eq(operationLogs.clientRequestId, clientRequestId) : eq(operationLogs.requestId, requestId!);
  let rows = await getDb().select(selection).from(operationLogs).where(where).orderBy(asc(operationLogs.createdAt)).limit(300);
  if (!rows.length) return null;
  const linkedJobId = rows.find(row => row.jobId)?.jobId;
  if (clientRequestId && linkedJobId) {
    rows = await getDb().select(selection).from(operationLogs).where(or(eq(operationLogs.clientRequestId, clientRequestId), eq(operationLogs.jobId, linkedJobId))).orderBy(asc(operationLogs.createdAt)).limit(300);
  }
  const serverRows = rows.filter(row => row.source === "server");
  const received = serverRows.find(row => row.kind === "request.received");
  const finished = [...serverRows].reverse().find(row => row.kind === "request.finished");
  const failed = [...rows].reverse().find(row => row.level === "error");
  return {
    reference,
    received: Boolean(received),
    outcome: finished ? "finished" : received ? "no_completion_record" : "client_observation_only",
    httpStatus: finished?.status ?? null,
    jobId: linkedJobId || null,
    retentionDays: OPERATION_LOG_RETENTION_DAYS,
    totalEvents: rows.length,
    omittedRoutineRequests: rows.filter(row => row.kind === "request.received" || row.kind === "request.finished").length,
    summary: failed?.message || (finished ? "服务端已完成请求" : received ? "服务端已收到请求，但未取得完成记录" : "已取得本次客户端会话诊断；这不是原请求的服务端到达记录"),
    events: rows.filter(row => !["request.received", "request.finished"].includes(row.kind) || row.level === "error" || (row.status ?? 0) >= 400).slice(-160),
  };
}
