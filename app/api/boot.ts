import { z } from "zod";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { HttpBindings } from "@hono/node-server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter, generateStory, storyInput } from "./router";
import { understandVideo, understandingInput } from "./video-understanding";
import { createContext } from "./context";
import { env } from "./lib/env";
import { createOAuthCallbackHandler } from "./kimi/auth";
import { Paths } from "@contracts/constants";
import { log } from "./lib/logger";
import { handleClientLog } from "./lib/clientlog";
import { REQUEST_ID_HEADER, runWithRequestId } from "./lib/requestcontext";
import { getDb } from "./queries/connection";
import { projects } from "@db/schema";
import { chargeOnce, costFor, refundOnce, TEST_CREDIT_GRANT, walletFor } from "./credits";
import { jobsRoutes } from "./jobs";
import { rememberServerError, serverErrorReport } from "./error-reports";
import { currentRequestId } from "./lib/requestcontext";
import { cleanupOperationLogs, jobIdFromPath, operationTrace, requestStage, writeOperationLog } from "./operation-logs";

const app = new Hono<{ Bindings: HttpBindings }>();

// One middleware for both halves of request observability, because they need the
// same scope and the same id:
//   - G3 correlation: mint a request id, echo it on the response header (what the
//     browser logger reads), and run the rest of the request inside it so every
//     server log line carries it.
//   - G4 access log: one line per request with method/path/status/duration, so
//     "who called what and how long did it take" is answerable. Until now only
//     failures were logged at all, and success left no trace.
// /api/log is skipped: it is the browser's log sink, and an access line per
// POSTed batch would be self-amplifying noise in the very file it writes.
app.use("*", async (c, next) => {
  const requestId = crypto.randomUUID();
  if (c.req.path === "/api/log" || c.req.path === "/api/diagnostics") {
    await next();
    return;
  }
  const start = Date.now();
  await runWithRequestId(requestId, async () => {
    const clientRequestId = c.req.header("x-client-request-id");
    if (c.req.path.startsWith("/api/")) {
      await writeOperationLog({
        kind: "request.received", requestId, clientRequestId,
        jobId: jobIdFromPath(c.req.path), stage: requestStage(c),
        method: c.req.method, path: c.req.path, message: "服务端已收到请求",
      });
    }
    try {
      await next();
    // Set the header AFTER next(): the tRPC route hands Hono a raw Response
    // built by fetchRequestHandler, which carries its own headers, so a
    // c.header() called before dispatch is dropped on that path. Setting it on
    // the resolved c.res covers every route, including the tRPC one.
    c.res.headers.set(REQUEST_ID_HEADER, requestId);
    if (clientRequestId && /^[a-f0-9-]{36}$/.test(clientRequestId)) c.res.headers.set("x-client-request-id", clientRequestId);
    // Only /api/* is logged. In production serveStaticFiles() registers a
    // catch-all AFTER this middleware, so a page load pulls in every asset as
    // its own request — logging those would bury the API calls the agent reads
    // this file for, and inflate the log for no diagnostic gain.
    if (!c.req.path.startsWith("/api/")) return;
      log.info("request", {
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        durationMs: Date.now() - start,
        clientRequestId: clientRequestId || undefined,
      });
      await writeOperationLog({
        kind: "request.finished", requestId, clientRequestId,
        jobId: jobIdFromPath(c.req.path), stage: requestStage(c),
        method: c.req.method, path: c.req.path, status: c.res.status,
        durationMs: Date.now() - start, message: "服务端请求处理完成",
      });
    } finally {
      // 未处理异常由 onError 生成 500 后，这里仍能留下完成记录。
      if (c.req.path.startsWith("/api/") && c.error) {
        await writeOperationLog({
          kind: "request.finished", level: "error", requestId, clientRequestId,
          jobId: jobIdFromPath(c.req.path), stage: requestStage(c),
          method: c.req.method, path: c.req.path, status: 500,
          durationMs: Date.now() - start, message: c.error.message,
        });
      }
    }
  });
});

// Scoped to the tRPC route, NOT global: on the dev server (@hono/vite-dev-server)
// a global bodyLimit breaks bodyless requests. Hono's bodyLimit reads any truthy
// request stream to the end and then rebuilds the Request with `new Request(raw,
// { body, duplex: "half" })`; the dev server's Response/Request class makes that
// rebuild throw `TypeError: Cannot read private member #state ...`, so every
// bodyless request (DELETE/PATCH on the app's own REST routes) 500s at dispatch.
// /api/log keeps its own 64KB caps in lib/clientlog.ts, so it needs no middleware.
app.use("/api/trpc/*", bodyLimit({ maxSize: 50 * 1024 * 1024 }));
app.get(Paths.oauthCallback, createOAuthCallbackHandler());
app.use("/api/trpc/*", async (c) => {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: c.req.raw,
    router: appRouter,
    createContext,
  });
});
app.route("/api/jobs", jobsRoutes);
// Whisper 模型不随站点打包。同源转发只读取固定的公开模型仓库，避免镜像站
// 重定向时偶发缺少 CORS 响应头；视频、音轨和识别文字都不会经过这个接口。
app.get("/api/local-ai/models/*", async c => {
  const path = c.req.path.slice("/api/local-ai/models/".length);
  if (!path.startsWith("onnx-community/whisper-base/resolve/main/") || path.includes("..") || !/^[\w./-]+$/.test(path)) {
    return c.json({ error: "不支持的本地语音模型资源" }, 400);
  }
  try {
    const modelHost = (process.env.ASR_MODEL_HOST || "https://hf-mirror.com").replace(/\/$/, "");
    const upstream = await fetch(`${modelHost}/${path}`, {
      headers: { "user-agent": "Shengman-Local-ASR/1.0" },
      redirect: "follow",
      signal: AbortSignal.timeout(300_000),
    });
    const headers = new Headers();
    for (const name of ["content-type", "content-length", "cache-control", "etag", "last-modified"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set("cache-control", "public, max-age=86400, stale-while-revalidate=604800");
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    log.error("local speech model proxy failed", { error: error instanceof Error ? error.message : String(error) });
    return c.json({ error: "语音模型暂时下载失败，请稍后重试" }, 502);
  }
});
// 测试钱包：1积分=0.001元成本计量，测试额度不代表人民币充值。
app.get("/api/wallet", async c => {
  const wallet = await walletFor(c);
  return c.json({ balance: wallet.balance, creditsPerYuan: 1000, pricing: { input: 13, output: 68, cachedInput: 1.3 }, testMode: true });
});
app.post("/api/wallet/test-credit", async c => {
  const wallet = await walletFor(c);
  await chargeOnce(wallet.id, `grant-${wallet.id}-${Date.now()}`, "grant", -TEST_CREDIT_GRANT, `测试版赠送${TEST_CREDIT_GRANT}积分`);
  const updated = await walletFor(c);
  return c.json({ balance: updated.balance });
});
// 浏览器只上传六个临时 JPEG 关键画面用于多模态理解，不上传原视频。
app.post(
  "/api/understand-video",
  bodyLimit({ maxSize: 6 * 1024 * 1024, onError: (c) => c.body(null, 413) }),
  async (c) => {
    const taskId = c.req.header("x-task-id") || crypto.randomUUID();
    const wallet = await walletFor(c);
    let reserved = false;
    try {
      await chargeOnce(wallet.id, taskId, "reserve", 100, "画面理解预冻结100积分");
      reserved = true;
      const result = await understandVideo(understandingInput.parse(await c.req.json()));
      const credits = Math.max(1, Math.ceil(costFor(result.usage.inputTokens, result.usage.outputTokens) * 1000));
      await chargeOnce(wallet.id, taskId, "settlement", 0, "画面理解实际Token用量", { input: result.usage.inputTokens, output: result.usage.outputTokens });
      if (credits < 100) await refundOnce(wallet.id, taskId, 100 - credits, "按实际Token结算，退回差额");
      if (credits > 100) await chargeOnce(wallet.id, taskId, "extra", credits - 100, "实际Token超出预冻结差额", { input: result.usage.inputTokens, output: result.usage.outputTokens });
      const current = await walletFor(c);
      return c.json({ ...result, cost: { credits, rmb: credits / 1000, balance: current.balance, pricing: "K3.1 Pro标准版：输入¥13/MTok，输出¥68/MTok" } });
    } catch (error) {
      if (reserved) await refundOnce(wallet.id, taskId, 100).catch(() => undefined);
      const insufficient = error instanceof Error && error.message === "INSUFFICIENT_CREDITS";
      log.error("video understanding failed", { error: error instanceof Error ? error.message : String(error) });
      return c.json({ error: insufficient ? "积分不足，请先领取测试额度" : "AI 画面理解未完成；如已冻结积分将自动退回" }, insufficient ? 402 : 500);
    }
  },
);
// 旧接口会把整段生图阻塞在单个 HTTP 请求中，已不再接收任务，避免新旧前端混用时再次出现 524。
app.post("/api/redraw-panel", c => c.json({ error: "请刷新到新版后重试：原片修饰已改为后台任务，不再长时间占用单个请求" }, 410));
// 微信小程序通过 HTTPS 调用；密钥仍只留在服务端。小程序后台需配置该域名。
app.post(
  "/api/miniprogram/story",
  bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.body(null, 413) }),
  async (c) => {
    try {
      const input = storyInput.parse(await c.req.json());
      return c.json(await generateStory(input));
    } catch (error) {
      log.error("miniprogram story generation failed", { error: error instanceof Error ? error.message : String(error) });
      return c.json({ error: "AI 叙事暂时不可用，请保留本地分镜或稍后重试" }, 500);
    }
  },
);
// 阅读页仅在用户点击保存时调用，避免首屏加载完整数据请求客户端。
app.post(
  "/api/projects",
  bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.body(null, 413) }),
  async (c) => {
    try {
      const input = z.object({
        title: z.string().min(1).max(80),
        style: z.enum(["watercolor", "urban", "romance", "noir", "retro", "paper", "painted", "cityInk", "delicate", "inkColor"]),
        duration: z.number().min(0).max(181),
        synopsis: z.string().max(500),
      }).parse(await c.req.json());
      const [result] = await getDb().insert(projects).values({ ...input, duration: input.duration.toFixed(2) }).$returningId();
      return c.json({ id: result.id });
    } catch (error) {
      log.error("project save failed", { error: error instanceof Error ? error.message : String(error) });
      return c.json({ error: "保存失败，请稍后重试" }, 500);
    }
  },
);
// Browser-side log sink (see lib/clientlog.ts). Must be registered before the
// /api/* 404 catch-all below. bodyLimit guards it too: lib/clientlog.ts caps the
// body itself, but only AFTER Hono has read it into memory, and this route sits
// on the public preview URL — the cap has to bite before the read.
app.post(
  "/api/log",
  bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.body(null, 413) }),
  handleClientLog,
);
app.post(
  "/api/diagnostics",
  bodyLimit({ maxSize: 16 * 1024, onError: c => c.body(null, 413) }),
  async c => {
    const input = z.object({
      clientRequestId: z.string().uuid().optional(),
      jobId: z.string().uuid().optional(),
      stage: z.string().max(120).optional(),
      method: z.string().max(12).optional(),
      path: z.string().max(240).optional(),
      status: z.number().int().min(0).max(599).optional(),
      level: z.enum(["info", "warn", "error"]).default("error"),
      message: z.string().min(1).max(1600),
      detail: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
    }).parse(await c.req.json());
    await writeOperationLog({ ...input, source: "client", kind: "client.diagnostic" });
    return c.json({ ok: true }, 202);
  },
);
app.get("/api/errors/:requestId", async c => {
  const reference = c.req.param("requestId");
  if (!/^(client-)?[a-f0-9-]{36}$/i.test(reference)) return c.json({ error: "请求编号格式不正确" }, 400);
  const durable = await operationTrace(reference);
  if (durable) return c.json({ report: durable });
  const requestId = reference.startsWith("client-") ? reference.slice(7) : reference;
  const report = serverErrorReport(requestId);
  if (!report) return c.json({ error: "近 14 天未找到该编号；旧版本请求、已过期日志或未更新线上版本均无法回溯" }, 404);
  return c.json({ report });
});
app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

// Unhandled request errors must reach /tmp/kimi-logs/app.log, not just stdout:
// that file is what the building agent reads when a preview 500s, and without
// this the log looks clean while the request actually failed. Response stays a
// generic 500 (no stack leaked to the caller); the detail goes to the log only.
app.onError((err, c) => {
  const report = rememberServerError(c, err);
  log.error("unhandled request error", {
    method: c.req.method,
    path: c.req.path,
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  return c.json({
    error: "服务暂时异常，请稍后重试；可点击右下角日志挂件复制错误链路",
    requestId: report.requestId || currentRequestId(),
  }, 500);
});

export default app;

if (env.isProduction) {
  void cleanupOperationLogs().catch(error => log.warn("startup log cleanup failed", { error: String(error) }));
  const cleanupTimer = setInterval(() => {
    void cleanupOperationLogs(new Date(), true).catch(error => log.warn("scheduled log cleanup failed", { error: String(error) }));
  }, 24 * 60 * 60 * 1000);
  cleanupTimer.unref();
  const { serve } = await import("@hono/node-server");
  const { serveStaticFiles } = await import("./lib/vite");
  serveStaticFiles(app);

  const port = parseInt(process.env.PORT || "3000");
  serve({ fetch: app.fetch, port }, () => {
    log.info(`Server running on http://localhost:${port}/`);
  });
}
