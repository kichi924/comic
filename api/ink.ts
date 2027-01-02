import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { Hono } from "hono";

const SIZE = 320;
const FRAME_BYTES = SIZE * SIZE * 3;
const BINARY = "application/octet-stream";
const bundled = process.env.NODE_ENV === "production";
const model = fileURLToPath(new URL(bundled ? "./public/ink-v1/anime.onnx" : "../public/ink-v1/anime.onnx", import.meta.url));
const entry = new URL(bundled ? "./ink-worker.js" : "./ink-worker.mjs", import.meta.url);
const runtime = ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"];
export const inkEnabled = process.env.INK_ENABLED !== "false" && existsSync(model) && existsSync(entry)
  && (!bundled || runtime.every(file => existsSync(new URL(file, import.meta.url))));

type Frame = Uint8Array<ArrayBuffer>;
type Infer = (rgb: Frame) => Promise<Frame>;
let worker: Worker | undefined;
let idle: NodeJS.Timeout | undefined;

// All frames are dispatched serially. A failed or stalled worker is discarded and the
// next call starts a clean one. Nothing from the request is written to disk or logged.
const infer: Infer = rgb => {
  clearTimeout(idle);
  if (!worker) {
    worker = new Worker(entry, { workerData: { model, size: SIZE }, execArgv: [] });
    const created = worker;
    created.once("exit", () => { if (worker === created) worker = undefined; });
    worker.on("error", () => { /* active calls reject on exit */ });
    worker.unref();
  }
  const thread = worker;
  return new Promise((resolve, reject) => {
    const retire = () => {
      if (worker === thread) worker = undefined;
      void thread.terminate();
    };
    const failed = () => {
      cleanup();
      retire();
      reject(new Error("Ink inference failed"));
    };
    const done = (gray: Frame) => {
      if (!(gray instanceof Uint8Array) || gray.length !== SIZE * SIZE) return failed();
      cleanup();
      idle = setTimeout(retire, 90_000).unref();
      resolve(gray);
    };
    const timer = setTimeout(failed, 25_000);
    function cleanup() {
      clearTimeout(timer);
      thread.off("exit", failed);
      thread.off("message", done);
    }
    thread.once("exit", failed);
    thread.once("message", done);
    try { thread.postMessage(rgb, [rgb.buffer]); } catch { failed(); }
  });
};

function sameOrigin(request: Request) {
  // Fetch metadata survives TLS termination and cloud proxy host rewrites. Older
  // browsers without it must send an exact Origin. This endpoint has no CORS policy.
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  return request.headers.get("origin") === new URL(request.url).origin;
}

// The slot limit covers both upload and inference. Never let a stalled upload
// occupy one indefinitely. Stream into a fixed-size buffer even without a
// Content-Length (e.g. after TLS proxying), avoiding a second Request wrapper.
async function readFrame(request: Request): Promise<Frame | 400 | 408 | 413> {
  if (!request.body) return 400;
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) !== FRAME_BYTES)
    return Number(declared) > FRAME_BYTES ? 413 : 400;
  const reader = request.body.getReader();
  const rgb = new Uint8Array(FRAME_BYTES);
  let filled = 0;
  let timedOut = false;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  const timer = setTimeout(() => { timedOut = true; cancel(); }, 15_000);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (timedOut) return 408;
      if (done) return filled === FRAME_BYTES ? rgb : 400;
      if (filled + value.length > FRAME_BYTES) { cancel(); return 413; }
      rgb.set(value, filled);
      filled += value.length;
    }
  } catch {
    return timedOut ? 408 : 400;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

export function createInkApi(render: Infer, enabled: boolean) {
  const routes = new Hono();
  let pending = 0;
  let tail = Promise.resolve();
  let start = Date.now(), admitted = 0;

  routes.post("/", async c => {
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    if (!sameOrigin(c.req.raw)) return c.json({ error: "请从本站发起请求" }, 403);
    if (!enabled) return c.json({ error: "云端线稿暂不可用" }, 503);
    if (c.req.header("content-type")?.split(";")[0].trim().toLowerCase() !== BINARY)
      return c.json({ error: "仅支持 RGB 像素" }, 415);
    // Process-wide limits also apply to callers with rotating addresses or headers.
    if (Date.now() - start >= 60_000) { start = Date.now(); admitted = 0; }
    if (pending >= 3 || admitted >= 40) {
      c.header("Retry-After", "5");
      return c.json({ error: "云端任务繁忙，请稍后重试" }, 429);
    }
    pending++;
    admitted++;
    try {
      const rgb = await readFrame(c.req.raw);
      if (rgb === 408) return c.json({ error: "原帧传输超时" }, 408);
      if (rgb === 413) return c.json({ error: "原帧过大" }, 413);
      if (rgb === 400) return c.json({ error: "原帧尺寸无效" }, 400);
      const task = tail.then(() => {
        if (c.req.raw.signal.aborted) throw new Error("Cancelled");
        return render(rgb);
      });
      tail = task.then(() => {}, () => {});
      const gray = await task;
      c.header("Content-Type", BINARY);
      return c.body(gray);
    } catch {
      return c.json({ error: "云端线稿生成失败，可使用本机模型重试" }, 503);
    } finally {
      pending--;
    }
  });

  return routes;
}

export const inkRoutes = createInkApi(infer, inkEnabled);
