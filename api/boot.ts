import { websiteSkin } from "./site-appearance";
import { authenticateRequest } from "./local-auth";
import { z } from "zod";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { HttpBindings } from "@hono/node-server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "./router";
import { createContext } from "./context";
import { env } from "./lib/env";
import { Paths } from "@contracts/constants";
import { log } from "./lib/logger";
import { handleClientLog } from "./lib/clientlog";
import { REQUEST_ID_HEADER, runWithRequestId } from "./lib/requestcontext";
import { walletFor } from "./credits";
import { BILLING, CREDIT_PACKAGES } from "@contracts/comic-rules";
import { jobsRoutes } from "./jobs";
import { inkRoutes, inkEnabled } from "./ink";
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
app.use("/api/trpc/*", bodyLimit({ maxSize: 64 * 1024 }));
app.get(Paths.oauthCallback, c => c.redirect("/login?reason=oauth-removed", 302));
app.use("/api/trpc/*", async (c) => {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: c.req.raw,
    router: appRouter,
    createContext,
  });
});
app.route("/api/jobs", jobsRoutes);
app.route("/api/ink", inkRoutes);
app.get("/api/site-skin", async c => {
  c.header("Cache-Control", "no-store");
  return c.json(await websiteSkin());
});
app.get("/api/capabilities", c => {
  const ai = Boolean(process.env.KIMI_AGENTGW_API_KEY && process.env.KIMI_AGENTGW_BASE_URL);
  c.header("Cache-Control", "no-store");
  return c.json({
    ai,
    ink: inkEnabled,
    redraw: Boolean(ai && process.env.KIMI_STORAGE_RESOURCE_ID && !process.env.COMIC_MEDIA_DIR),
    asr: process.env.ASR_ZH_LOCAL === "true" || process.env.ASR_ENABLED !== "false",
    zhLocal: process.env.ASR_ZH_LOCAL === "true",
    privatePreview: process.env.PRIVATE_PREVIEW === "true",
  });
});
// Whisper 模型不随站点打包。同源转发只读取固定的公开模型仓库，避免镜像站
// 重定向时偶发缺少 CORS 响应头；视频、音轨和识别文字都不会经过这个接口。
app.get("/api/local-ai/models/*", async c => {
  if (process.env.ASR_ENABLED === "false") return c.json({ error: "当前站点暂未启用语音识别" }, 503);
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
// 账号钱包：1积分=0.001元；新账号按配置赠送体验积分，支付未配置时绝不伪造到账。
app.get("/api/wallet", async c => {
  try {
    const wallet = await walletFor(c);
    return c.json({ balance: wallet.balance, creditsPerYuan: BILLING.creditsPerYuan, pricing: { input: BILLING.inputYuanPerMTok, output: BILLING.outputYuanPerMTok, cachedInput: BILLING.cachedInputYuanPerMTok, redrawPerPanel: wallet.redrawPerPanel }, packages: CREDIT_PACKAGES, paymentAvailable: false, testMode: false });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    return c.json({ error: auth ? "请先登录后查看积分" : "钱包暂不可用" }, auth ? 401 : 500);
  }
});
app.post("/api/wallet/test-credit", c => c.json({ error: "测试额度入口已关闭；请使用正式充值，支付未配置时不会扣款" }, 410));
for (const name of ["alipay", "wechat"]) {
  app.post(`/api/payments/${name}/notify`, c => c.json({ error: "支付渠道尚未接入" }, 501));
}
// 客户端不能提交无作品归属的费用单，后续小程序复用同一作品、鉴权与扣费链路。
for (const path of ["/api/understand-video", "/api/miniprogram/story", "/api/redraw-panel"]) {
  app.post(path, c => c.json({ error: "旧接口已下线，请登录生漫使用新版作品服务" }, 410));
}
// 旧项目表没有账号归属，停止接收新写入；完整作品统一走 /api/jobs/:id/finalize。
app.post("/api/projects", c => c.json({ error: "请刷新到新版：完整作品改由当前登录账号的作品空间保存" }, 410));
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
  const actor = await authenticateRequest(c.req.raw.headers).catch(()=>null);
  if (actor?.role !== "admin") return c.json({error:"诊断详情仅限管理员"},403);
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
  if (err instanceof z.ZodError || err instanceof SyntaxError) return c.json({error:"请求数据无效，请核对输入"},400);
  const report = rememberServerError(c, err);
  log.error("unhandled request error", {
    method: c.req.method,
    path: c.req.path,
    error: err.name,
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
