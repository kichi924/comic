import type { Context } from "hono";
import { currentRequestId } from "./lib/requestcontext";
import { scrubValue } from "./lib/scrub";

export type ServerErrorReport = {
  requestId: string;
  at: string;
  method: string;
  path: string;
  message: string;
  stack?: string;
};

const reports = new Map<string, ServerErrorReport>();
const MAX_REPORTS = 100;

export function rememberServerError(c: Context, error: unknown) {
  const requestId = currentRequestId() || c.res.headers.get("x-request-id") || crypto.randomUUID();
  const report: ServerErrorReport = {
    requestId,
    at: new Date().toISOString(),
    method: c.req.method,
    path: c.req.path,
    message: String(scrubValue(error instanceof Error ? error.message : String(error))).slice(0, 1200),
    stack: error instanceof Error ? String(scrubValue(error.stack || "")).slice(0, 5000) : undefined,
  };
  reports.delete(requestId);
  reports.set(requestId, report);
  while (reports.size > MAX_REPORTS) reports.delete(reports.keys().next().value!);
  return report;
}

export function serverErrorReport(requestId: string) {
  return reports.get(requestId);
}
