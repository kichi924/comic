import { z } from "zod";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "./queries/connection";
import { comicJobs, comicShares } from "@db/schema";
import { authenticateRequest } from "./kimi/auth";
import { getCookie, setCookie } from "hono/cookie";
import { bodyLimit } from "hono/body-limit";
import { understandVideo, understandingCompletionBudget, understandingErrorMetadata, understandingInput } from "./video-understanding";
import { chargeOnce, costFor, refundOnce } from "./credits";
import { log } from "./lib/logger";
import { storage } from "./lib/storage";
import { resolvePanelAssets } from "./panel-assets";
import { redrawInput, redrawPanel } from "./redraw";
import { rememberServerError } from "./error-reports";
import { workLog } from "./operation-logs";

const runningUnderstanding = new Set<string>();
const runningRedraw = new Set<string>();
const runningFinalize = new Set<string>();

export const jobsRoutes = new Hono();

function ownerOf(c: any) {
  let key = getCookie(c, "sm_owner");
  if (!key || !/^[a-f0-9-]{36}$/.test(key)) {
    key = crypto.randomUUID();
    setCookie(c, "sm_owner", key, { httpOnly: true, sameSite: "Lax", secure: c.req.url.startsWith("https:"), maxAge: 31536000, path: "/" });
  }
  return key;
}

jobsRoutes.post("/", async c => {
  const ownerKey = ownerOf(c);
  if (!ownerKey) return c.json({ error: "任务归属缺失" }, 401);
  const input = z.object({ title: z.string().max(80), payload: z.any() }).parse(await c.req.json());
  const id = crypto.randomUUID();
  await getDb().insert(comicJobs).values({ id, ownerKey, title: input.title, payload: JSON.stringify(input.payload) });
  await workLog(c, { kind: "job.created", jobId: id, stage: "创建作品任务", message: "作品任务已创建" });
  return c.json({ id });
});

jobsRoutes.post(
  "/:id/understand",
  bodyLimit({ maxSize: 6 * 1024 * 1024, onError: c => c.body(null, 413) }),
  async c => {
    const ownerKey = ownerOf(c);
    const id = c.req.param("id");
    const [job] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).limit(1);
    if (!job) return c.json({ error: "任务不存在或无权访问" }, 404);
    const previous = JSON.parse(job.payload);
    if (previous.understanding) return c.json({ status: "complete" }, 200);
    const taskId = c.req.header("x-task-id") || id;
    if (!/^[a-f0-9-]{36}$/.test(taskId)) return c.json({ error: "理解任务编号无效" }, 400);
    // 同一个稳定任务号即使因网络重试到达多次，也只启动一次后台理解。
    if (previous.understandingTaskId === taskId && previous.submittedAt && job.status !== "failed") {
      return c.json({ status: "processing", taskId, duplicate: true }, 202);
    }
    if (runningUnderstanding.has(taskId)) return c.json({ status: "processing", taskId }, 202);
    const input = understandingInput.parse(await c.req.json());
    // 同一视频的本机 ASR 可能有轻微文字差异；检查点按文件、时长和候选数匹配，避免误重算前两阶段。
    const legacyInputHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const inputHash = createHash("sha256").update(JSON.stringify({ fileSignature: previous.fileSignature, duration: input.duration, candidateCount: input.panels.length })).digest("hex");
    const canResume = previous.understandingInputHash === inputHash || previous.understandingInputHash === legacyInputHash;
    const resumeAnalysis = canResume ? previous.understandingAnalysis : undefined;
    const resumeVisuals = canResume ? previous.understandingVisuals : undefined;
    const { walletFor } = await import("./credits");
    const wallet = await walletFor(c);
    try {
      await chargeOnce(wallet.id, taskId, "reserve", 100, "画面理解预冻结100积分");
    } catch (error) {
      const insufficient = error instanceof Error && error.message === "INSUFFICIENT_CREDITS";
      return c.json({ error: insufficient ? "积分不足，请先领取测试额度" : "任务暂时无法提交，请稍后重试" }, insufficient ? 402 : 500);
    }
    runningUnderstanding.add(taskId);
    await getDb().update(comicJobs).set({
      status: "processing", progress: 74, stage: "画面已提交，AI 正在后台理解故事", error: null,
      payload: JSON.stringify({ ...previous, understandingTaskId: taskId, submittedAt: new Date().toISOString() }),
    }).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey)));
    await workLog(c, { kind: "understanding.submitted", jobId: id, stage: "后台画面理解", message: "画面理解已进入后台", detail: { taskId, candidateCount: input.panels.length, transcriptSegments: input.transcriptSegments.length, resumeAnalysis: Boolean(resumeAnalysis), resumeVisuals: Boolean(resumeVisuals), checkpointMatched: canResume } });

    setImmediate(() => {
      void (async () => {
        const startedAt = Date.now();
        try {
          const result = await understandVideo(input, {
            resumeAnalysis,
            resumeVisuals,
            onPhase: async event => {
              const phaseNames = { setup: "模型准备", visuals: "逐图视觉依据", analysis: "事实与对白", storyboard: "分页分镜" };
              await workLog(c, {
                kind: `understanding.${event.phase}.${event.status}`, jobId: id,
                level: event.status === "failed" ? "error" : event.status === "fallback" ? "warn" : "info",
                stage: `${phaseNames[event.phase]}｜${event.status}`, durationMs: event.durationMs,
                message: `${phaseNames[event.phase]}阶段：${event.status}`,
                detail: { taskId, ...event.detail },
              });
            },
            onStoryboardDraft: async pages => {
              const [draftJob] = await getDb().select().from(comicJobs).where(eq(comicJobs.id, id)).limit(1);
              const draftPayload = draftJob ? JSON.parse(draftJob.payload) : previous;
              await getDb().update(comicJobs).set({
                progress: 82, stage: "分镜草稿已保存，正在核对原片事实与原声", error: null,
                payload: JSON.stringify({ ...draftPayload, understandingStoryboardDraft: { pages }, checkpoints: { ...draftPayload.checkpoints, understandingStoryboardDraftAt: new Date().toISOString() } }),
              }).where(eq(comicJobs.id, id));
              await workLog(c, { kind: "understanding.storyboard.draft_saved", jobId: id, stage: "分镜草稿已保存", message: "最终校验失败也可检查草稿，不再丢失原始分镜", detail: { taskId, pageCount: pages.length, panelCount: pages.reduce((sum, page) => sum + page.panels.length, 0) } });
            },
            onVisuals: async visuals => {
              const [visualJob] = await getDb().select().from(comicJobs).where(eq(comicJobs.id, id)).limit(1);
              const visualPayload = visualJob ? JSON.parse(visualJob.payload) : previous;
              await getDb().update(comicJobs).set({
                progress: 77, stage: "逐图视觉依据已保存，正在核对事实与原声", error: null,
                payload: JSON.stringify({ ...visualPayload, understandingVisuals: visuals, understandingInputHash: inputHash, checkpoints: { ...visualPayload.checkpoints, understandingVisualsCompleteAt: new Date().toISOString() } }),
              }).where(eq(comicJobs.id, id));
              await workLog(c, { kind: "understanding.visuals_completed", jobId: id, stage: "逐图视觉依据已保存", durationMs: Date.now() - startedAt, message: "视觉检查点已保存，后续失败不必重新读取全部画面", detail: { taskId, candidateCount: input.panels.length } });
            },
            onAnalysis: async analysis => {
              const [analysisJob] = await getDb().select().from(comicJobs).where(eq(comicJobs.id, id)).limit(1);
              const analysisPayload = analysisJob ? JSON.parse(analysisJob.payload) : previous;
              await getDb().update(comicJobs).set({
                progress: 80, stage: "原片事实与对白已保存，正在编排分页分镜", error: null,
                payload: JSON.stringify({ ...analysisPayload, understandingAnalysis: analysis, understandingInputHash: inputHash, checkpoints: { ...analysisPayload.checkpoints, understandingAnalysisCompleteAt: new Date().toISOString() } }),
              }).where(eq(comicJobs.id, id));
              await workLog(c, { kind: "understanding.analysis_completed", jobId: id, stage: "原片事实与对白已保存", durationMs: Date.now() - startedAt, message: "理解检查点已保存，分镜失败可从此阶段继续", detail: { taskId, candidateCount: input.panels.length, transcriptSegments: input.transcriptSegments.length, transcriptCharacters: input.transcript.length } });
            },
          });
          const credits = Math.max(1, Math.ceil(costFor(result.usage.inputTokens, result.usage.outputTokens) * 1000));
          await chargeOnce(wallet.id, taskId, "settlement", 0, "画面理解实际Token用量", { input: result.usage.inputTokens, output: result.usage.outputTokens });
          if (credits < 100) await refundOnce(wallet.id, taskId, 100 - credits, "按实际Token结算，退回差额");
          if (credits > 100) await chargeOnce(wallet.id, taskId, "extra", credits - 100, "实际Token超出预冻结差额", { input: result.usage.inputTokens, output: result.usage.outputTokens });
          const [currentJob] = await getDb().select().from(comicJobs).where(eq(comicJobs.id, id)).limit(1);
          const currentPayload = currentJob ? JSON.parse(currentJob.payload) : previous;
          await getDb().update(comicJobs).set({
            progress: 86, stage: "故事理解完成，正在准备漫画画面", error: null,
            payload: JSON.stringify({ ...currentPayload, understanding: result, understandingVisuals: undefined, understandingAnalysis: undefined, understandingStoryboardDraft: undefined, understandingInputHash: undefined, source: undefined, checkpoints: { ...currentPayload.checkpoints, understandingCompleteAt: new Date().toISOString() } }),
          }).where(eq(comicJobs.id, id));
          await workLog(c, { kind: "understanding.completed", jobId: id, stage: "画面理解完成", durationMs: Date.now() - startedAt, message: "理解结果与检查点已保存", detail: { taskId, resumedAnalysis: result.stages.resumedAnalysis, usage: result.usage } });
        } catch (error) {
          const failedAt = Date.now();
          await refundOnce(wallet.id, taskId, 100, "画面理解失败，预冻结积分已退回").catch(() => undefined);
          log.error("background video understanding failed", { taskId: id, error: error instanceof Error ? error.message : String(error) });
          const [failedJob] = await getDb().select().from(comicJobs).where(eq(comicJobs.id, id)).limit(1);
          const failedPayload = failedJob ? JSON.parse(failedJob.payload) : previous;
          await workLog(c, { kind: "understanding.failed", level: "error", jobId: id, stage: "画面理解失败", durationMs: failedAt - startedAt, message: error instanceof Error ? error.message : String(error), detail: { taskId, candidateCount: input.panels.length, completionBudget: understandingCompletionBudget(input.panels.length), transcriptSegments: input.transcriptSegments.length, transcriptCharacters: input.transcript.length, hasAnalysisCheckpoint: Boolean(resumeAnalysis || failedPayload.understandingAnalysis), hasVisualsCheckpoint: Boolean(resumeVisuals || failedPayload.understandingVisuals), upstream: understandingErrorMetadata(error) } });
          const message = error instanceof Error && error.message.length <= 180 ? error.message : "AI 画面理解未完成，请重新提交";
          const displayError = message.includes("预冻结积分已退回") ? message : `${message}；预冻结积分已退回`;
          await getDb().update(comicJobs).set({ status: "failed", stage: "画面理解失败，积分已退回", error: displayError }).where(eq(comicJobs.id, id)).catch(() => undefined);
        } finally {
          runningUnderstanding.delete(taskId);
        }
      })();
    });
    return c.json({ status: "processing" }, 202);
  },
);

// 原片修饰重绘拆成提交、查询两个短请求；同一作品最多两格并行，每格状态独立。
const jobLocks = new Map<string, Promise<void>>();
async function withJobLock<T>(id: string, work: () => Promise<T>): Promise<T> {
  const previous = jobLocks.get(id) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const queued = previous.catch(() => undefined).then(() => gate);
  jobLocks.set(id, queued);
  await previous.catch(() => undefined);
  try { return await work(); }
  finally {
    release();
    if (jobLocks.get(id) === queued) jobLocks.delete(id);
  }
}
function redrawTasks(payload: any) {
  return payload.redrawTasks || (payload.redraw?.taskId ? { [payload.redraw.taskId]: payload.redraw } : {});
}
function redrawClient(id: string, state: any) {
  if (!state) return state;
  const { image: _image, ...safe } = state;
  return { ...safe, image: state.styledImageKey ? `/api/jobs/${id}/asset/${encodeURIComponent(state.styledImageKey)}` : undefined };
}
async function updateRedrawState(id: string, ownerKey: string, taskId: string, state: any, stage: string) {
  await withJobLock(id, () => getDb().transaction(async tx => {
    const [current] = await tx.select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).for("update").limit(1);
    if (!current) return;
    const payload = JSON.parse(current.payload);
    const tasks = redrawTasks(payload);
    await tx.update(comicJobs).set({
      status: "waiting_redraw", stage, error: null,
      payload: JSON.stringify({ ...payload, redraw: state, redrawTasks: { ...tasks, [taskId]: state } }),
    }).where(eq(comicJobs.id, id));
  }));
}

jobsRoutes.post(
  "/:id/redraw",
  bodyLimit({ maxSize: 2 * 1024 * 1024, onError: c => c.body(null, 413) }),
  async c => {
    const ownerKey = ownerOf(c);
    const id = c.req.param("id");
    const taskId = c.req.header("x-task-id");
    if (!taskId || !/^[a-f0-9-]{36}$/.test(taskId)) return c.json({ error: "重绘任务编号无效" }, 400);
    const input = redrawInput.parse(await c.req.json());
    const { walletFor } = await import("./credits");
    const wallet = await walletFor(c);
    let charged = false;
    return withJobLock(id, async () => {
      const [job] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).limit(1);
      if (!job) return c.json({ error: "任务不存在或无权访问" }, 404);
      const previous = JSON.parse(job.payload);
      const tasks = redrawTasks(previous);
      const existing = tasks[taskId];
      if (existing?.status === "complete") return c.json({ ...redrawClient(id, existing), duplicate: true });
      if (existing?.status === "processing" || runningRedraw.has(`${id}:${taskId}`)) return c.json({ status: "processing", taskId, duplicate: true }, 202);
      const active = new Set([...runningRedraw].filter(key => key.startsWith(`${id}:`)));
      Object.values(tasks).forEach((state: any) => { if (state.status === "processing") active.add(`${id}:${state.taskId}`); });
      if (active.size >= 2) return c.json({ error: "当前作品已有两格正在处理，请等待本波完成后再提交" }, 429);
      if (input.imageKey) {
        const savedResult = job.result ? JSON.parse(job.result) : null;
        const allowed = (savedResult?.panels || []).some((panel: any) => panel.imageKey === input.imageKey);
        if (!allowed) return c.json({ error: "参考画面不属于当前作品" }, 403);
      }
      const ownedIdentityKeys = new Set<string>(previous.checkpoints?.identityReferenceKeys || []);
      if (input.identityReferenceKeys.some(key => !ownedIdentityKeys.has(key))) return c.json({ error: "角色参考图不属于当前作品" }, 403);
      try {
        await chargeOnce(wallet.id, taskId, "redraw", 80, "AI原片修饰重绘单格80积分（测试计量）");
        charged = true;
        runningRedraw.add(`${id}:${taskId}`);
        const processing = { taskId, status: "processing", submittedAt: new Date().toISOString(), heartbeatAt: Date.now() };
        await getDb().update(comicJobs).set({
          status: "processing", stage: "AI 正在后台按原片修饰画面，当前作品已保留", error: null,
          payload: JSON.stringify({ ...previous, redraw: processing, redrawTasks: { ...tasks, [taskId]: processing } }),
        }).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey)));
        await workLog(c, { kind: "redraw.submitted", jobId: id, stage: "单格后台修饰", message: "单格修饰已进入后台", detail: { taskId, panelId: input.panelId || input.panelIndex } });
      } catch (error) {
        runningRedraw.delete(`${id}:${taskId}`);
        if (charged) await refundOnce(wallet.id, taskId, 80, "重绘提交失败，退回80积分").catch(() => undefined);
        const insufficient = error instanceof Error && error.message === "INSUFFICIENT_CREDITS";
        return c.json({ error: insufficient ? "积分不足，请先领取测试额度" : "重绘任务暂时无法提交" }, insufficient ? 402 : 500);
      }
      setImmediate(() => {
        void (async () => {
          const startedAt = Date.now();
          try {
            const image = await redrawPanel(input, async event => {
              await workLog(c, { kind: `redraw.${event.stage}.${event.status}`, level: event.status === "failed" ? "error" : "info", jobId: id, stage: `单格修饰｜${event.stage}｜${event.status}`, durationMs: event.durationMs, message: `单格修饰 ${event.stage}：${event.status}`, detail: { taskId, panelId: input.panelId || input.panelIndex, ...event.detail } });
            });
            const match = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(image);
            if (!match) throw new Error("生成画面格式无法保存");
            const saved = await storage.uploadFile({
              fileContent: Buffer.from(match[2], "base64"),
              fileName: `comic/${ownerKey}/${id}/styled-${taskId}.${match[1] === "image/png" ? "png" : match[1] === "image/webp" ? "webp" : "jpg"}`,
              contentType: match[1],
            });
            await withJobLock(id, () => getDb().transaction(async tx => {
              const [current] = await tx.select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).for("update").limit(1);
              if (!current) throw new Error("作品不存在，无法保存本格");
              const payload = JSON.parse(current.payload);
              const result = current.result ? JSON.parse(current.result) : null;
              const panelIndex = input.panelId
                ? result?.panels?.findIndex((panel: any) => panel.id === input.panelId)
                : input.panelIndex - 1;
              if (panelIndex < 0 || !result?.panels?.[panelIndex]) throw new Error("原分镜已变化，本格未写入；请重新提交");
              result.panels[panelIndex].styledImageKey = saved.key;
              result.panels[panelIndex].styledImage = "";
              const panelKey = input.panelId || String(input.panelIndex);
              const generatedPanelIds = Array.from(new Set([...(payload.checkpoints?.generatedPanelIds || []), panelKey]));
              const currentWallet = await walletFor(c);
              const complete = { taskId, status: "complete", styledImageKey: saved.key, panelId: panelKey, balance: currentWallet.balance, completedAt: new Date().toISOString() };
              const tasksNow = redrawTasks(payload);
              await tx.update(comicJobs).set({
                status: "waiting_redraw", stage: `已完成 ${generatedPanelIds.length} 格重绘，进度已保存`, error: null,
                result: JSON.stringify(result),
                payload: JSON.stringify({ ...payload, redraw: complete, redrawTasks: { ...tasksNow, [taskId]: complete }, checkpoints: { ...payload.checkpoints, generatedPanelIds, redrawStyle: input.style, lastPanelSavedAt: new Date().toISOString() } }),
              }).where(eq(comicJobs.id, id));
            }));
            await workLog(c, { kind: "redraw.completed", jobId: id, stage: "单格修饰完成", durationMs: Date.now() - startedAt, message: "图片资产与单格检查点已保存", detail: { taskId, panelId: input.panelId || input.panelIndex } });
          } catch (error) {
            if (charged) await refundOnce(wallet.id, taskId, 80, "重绘失败，退回80积分").catch(() => undefined);
            const report = rememberServerError(c, error);
            const message = error instanceof Error ? error.message : "AI 重绘失败，当前作品已保留";
            log.error("background panel redraw failed", { taskId, jobId: id, error: message, refunded: charged });
            await workLog(c, { kind: "redraw.failed", level: "error", jobId: id, stage: "单格修饰失败", durationMs: Date.now() - startedAt, message, detail: { taskId, panelId: input.panelId || input.panelIndex, refunded: charged, errorName: error instanceof Error ? error.name : "Unknown" } });
            const currentWallet = await walletFor(c).catch(() => null);
            const failed = { taskId, status: "failed", error: message, requestId: report.requestId, refunded: charged, balance: currentWallet?.balance };
            await updateRedrawState(id, ownerKey, taskId, failed, "本格重绘失败，积分已退回，可重试").catch(() => undefined);
          } finally {
            runningRedraw.delete(`${id}:${taskId}`);
          }
        })();
      });
      return c.json({ status: "processing", taskId }, 202);
    });
  },
);

jobsRoutes.get("/:id/redraw/:taskId", async c => {
  const ownerKey = ownerOf(c);
  const id = c.req.param("id");
  const taskId = c.req.param("taskId");
  const [job] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).limit(1);
  if (!job) return c.json({ error: "任务不存在或无权访问" }, 404);
  const payload = JSON.parse(job.payload);
  const redraw = redrawTasks(payload)[taskId];
  if (!redraw) return c.json({ error: "重绘任务不存在，请重新提交" }, 404);
  if (redraw.status === "processing" && !runningRedraw.has(`${id}:${taskId}`) && Date.now() - redraw.heartbeatAt > 5 * 60 * 1000) {
    const { walletFor } = await import("./credits");
    const wallet = await walletFor(c);
    await refundOnce(wallet.id, taskId, 80, "服务重启导致重绘中断，退回80积分").catch(() => undefined);
    const failed = { taskId, status: "failed", error: "重绘服务中断，80 积分已退回；请重试当前格", refunded: true, balance: wallet.balance };
    await updateRedrawState(id, ownerKey, taskId, failed, "重绘中断，积分已退回，可重试");
    return c.json(failed);
  }
  return c.json(redrawClient(id, redraw));
});

// 漫画图片与分镜 JSON 分开提交，避免整部作品 Base64 触发网关 413。
// 匿名作品通过不可伪造的 HttpOnly owner cookie 做归属校验；不上传原视频或音轨。
jobsRoutes.post(
  "/:id/assets",
  bodyLimit({ maxSize: 8 * 1024 * 1024, onError: c => c.json({ error: "单格图片超过 8MB，请重新生成" }, 413) }),
  async c => {
    const ownerKey = ownerOf(c);
    const id = c.req.param("id");
    const [job] = await getDb().select({ id: comicJobs.id }).from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).limit(1);
    if (!job) return c.json({ error: "任务不存在或无权访问" }, 404);
    const contentType = c.req.header("content-type") || "";
    if (!/^image\/(jpeg|png|webp)$/.test(contentType)) return c.json({ error: "仅支持 JPEG、PNG 或 WebP 漫画图片" }, 415);
    const kind = c.req.header("x-asset-kind");
    if (kind !== "image" && kind !== "styledImage" && kind !== "identityReference") return c.json({ error: "图片用途不正确" }, 400);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (!bytes.length) return c.json({ error: "图片内容为空" }, 400);
    const extension = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
    const saved = await storage.uploadFile({
      fileContent: bytes,
      fileName: `comic/${ownerKey}/${id}/${kind}-${crypto.randomUUID()}.${extension}`,
      contentType,
    });
    await workLog(c, { kind: "asset.saved", jobId: id, stage: "保存图片资产", message: "图片资产已保存", detail: { kind, size: saved.size } });
    return c.json({ key: saved.key, size: saved.size });
  },
);

jobsRoutes.get("/:id/understanding", async c => {
  const ownerKey = ownerOf(c);
  const [job] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, c.req.param("id")), eq(comicJobs.ownerKey, ownerKey))).limit(1);
  if (!job) return c.json({ error: "任务不存在或无权访问" }, 404);
  const payload = JSON.parse(job.payload);
  if (payload.understanding) {
    const { walletFor } = await import("./credits");
    const wallet = await walletFor(c);
    const result = payload.understanding;
    const credits = Math.max(1, Math.ceil(costFor(result.usage.inputTokens, result.usage.outputTokens) * 1000));
    return c.json({ status: "complete", understanding: { ...result, cost: { credits, rmb: credits / 1000, balance: wallet.balance, pricing: "K3.1 Pro标准版：输入¥13/MTok，输出¥68/MTok" } } });
  }
  if (job.status === "failed") return c.json({ status: "failed", error: job.error || "画面理解失败，请重试" });
  if (!payload.understandingTaskId || !payload.submittedAt) return c.json({ status: "idle", progress: job.progress, stage: job.stage });
  const submittedAt = Date.parse(payload.submittedAt);
  if (!runningUnderstanding.has(payload.understandingTaskId) && Number.isFinite(submittedAt) && Date.now() - submittedAt > 5 * 60 * 1000) {
    const { walletFor } = await import("./credits");
    const wallet = await walletFor(c);
    await refundOnce(wallet.id, payload.understandingTaskId, 100, "服务重启导致理解中断，预冻结积分已退回").catch(() => undefined);
    const error = "理解服务中断，预冻结积分已退回；请重新继续任务";
    await getDb().update(comicJobs).set({ status: "failed", stage: "理解中断，积分已退回，可继续", error }).where(and(eq(comicJobs.id, job.id), eq(comicJobs.ownerKey, ownerKey)));
    return c.json({ status: "failed", error });
  }
  return c.json({ status: "processing", progress: job.progress, stage: job.stage });
});

jobsRoutes.get("/", async c => {
  const ownerKey = ownerOf(c);
  if (!ownerKey) return c.json({ error: "任务归属缺失" }, 401);
  const rows = await getDb().select({ id: comicJobs.id, title: comicJobs.title, status: comicJobs.status, progress: comicJobs.progress, stage: comicJobs.stage, updatedAt: comicJobs.updatedAt }).from(comicJobs).where(eq(comicJobs.ownerKey, ownerKey)).orderBy(desc(comicJobs.updatedAt)).limit(12);
  return c.json({ jobs: rows });
});

jobsRoutes.get("/:id", async c => {
  const ownerKey = ownerOf(c);
  const [job] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, c.req.param("id")), eq(comicJobs.ownerKey, ownerKey))).limit(1);
  if (!job) return c.json({ error: "任务不存在或无权访问" }, 404);
  const id = c.req.param("id");
  const result = job.result ? await resolvePanelAssets(JSON.parse(job.result), key => `/api/jobs/${id}/asset/${encodeURIComponent(key)}`) : null;
  return c.json({ ...job, payload: JSON.parse(job.payload), result });
});

jobsRoutes.get("/:id/asset/:key", async c => {
  const ownerKey = ownerOf(c);
  const id = c.req.param("id");
  const key = c.req.param("key");
  const [job] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).limit(1);
  if (!job?.result) return c.json({ error: "作品图片不存在或无权访问" }, 404);
  const result = JSON.parse(job.result);
  const payload = JSON.parse(job.payload);
  const allowed = (result.panels || []).some((panel: any) => panel.imageKey === key || panel.styledImageKey === key)
    || (payload.checkpoints?.identityReferenceKeys || []).includes(key)
    // 图片上传完成后、最终 JSON 提交前也可阅读；仍严格限定当前 owner 和 job 的存储前缀。
    || key.startsWith(`comic/${ownerKey}/${id}/`);
  if (!allowed) return c.json({ error: "作品图片不存在或无权访问" }, 404);
  const bytes = await storage.readFile({ fileKey: key });
  c.header("Cache-Control", "private, max-age=300");
  c.header("Content-Type", key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg");
  return c.body(bytes as any);
});

// 最终保存是后台幂等任务：短请求提交后立即返回，iOS 不再等待整包数据库写入。
// 同一 operationId 的响应丢失或重试不会重复并发写入。
jobsRoutes.post(
  "/:id/finalize",
  bodyLimit({ maxSize: 2 * 1024 * 1024, onError: c => c.json({ error: "分镜文字超过 2MB，图片可能未分离保存" }, 413) }),
  async c => {
    const ownerKey = ownerOf(c);
    const id = c.req.param("id");
    const operationId = c.req.header("x-save-operation-id");
    if (!operationId || !/^[a-f0-9-]{36}$/.test(operationId)) return c.json({ error: "保存操作编号无效" }, 400);
    const input = z.object({ result: z.any(), stage: z.string().max(120).default("漫画已完成"), finalSavedAt: z.string().max(40) }).parse(await c.req.json());
    const key = `${id}:${operationId}`;
    return withJobLock(id, async () => {
      const [job] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).limit(1);
      if (!job) return c.json({ error: "任务不存在或无权访问" }, 404);
      const previous = JSON.parse(job.payload);
      const existing = previous.finalizeOperations?.[operationId];
      if (existing?.status === "complete") return c.json({ status: "complete", checkpoints: previous.checkpoints || {}, duplicate: true });
      if (existing?.status === "processing" && runningFinalize.has(key)) return c.json({ status: "processing", operationId, duplicate: true }, 202);
      const processing = { operationId, status: "processing", submittedAt: new Date().toISOString() };
      await getDb().update(comicJobs).set({
        progress: 99, stage: "最终保存已提交，服务器正在写入作品", error: null,
        payload: JSON.stringify({ ...previous, finalizeOperations: { ...previous.finalizeOperations, [operationId]: processing } }),
      }).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey)));
      runningFinalize.add(key);
      await workLog(c, { kind: "finalize.submitted", jobId: id, stage: "最终后台保存", message: "最终保存已接收，开始异步写入", detail: { operationId } });
      setImmediate(() => {
        void (async () => {
          const startedAt = Date.now();
          try {
            await withJobLock(id, () => getDb().transaction(async tx => {
              const [current] = await tx.select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).for("update").limit(1);
              if (!current) throw new Error("作品不存在，无法完成保存");
              const payload = JSON.parse(current.payload);
              const complete = { operationId, status: "complete", completedAt: new Date().toISOString() };
              await tx.update(comicJobs).set({
                status: "complete", progress: 100, stage: input.stage, error: null, result: JSON.stringify(input.result),
                payload: JSON.stringify({
                  ...payload,
                  finalizeOperations: { ...payload.finalizeOperations, [operationId]: complete },
                  checkpoints: { ...payload.checkpoints, finalSavedAt: input.finalSavedAt, lastSavedAt: new Date().toISOString() },
                }),
              }).where(eq(comicJobs.id, id));
            }));
            await workLog(c, { kind: "finalize.completed", jobId: id, stage: input.stage, message: "最终作品与检查点已异步保存", status: 200, durationMs: Date.now() - startedAt, detail: { operationId } });
          } catch (error) {
            const message = error instanceof Error ? error.message : "最终保存失败";
            await workLog(c, { kind: "finalize.failed", level: "error", jobId: id, stage: "最终后台保存", message, detail: { operationId } });
            const [current] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).limit(1).catch(() => []);
            if (current) {
              const payload = JSON.parse(current.payload);
              await getDb().update(comicJobs).set({
                stage: "最终保存未完成，可从本页重试", error: message,
                payload: JSON.stringify({ ...payload, finalizeOperations: { ...payload.finalizeOperations, [operationId]: { operationId, status: "failed", error: message } } }),
              }).where(eq(comicJobs.id, id)).catch(() => undefined);
            }
          } finally { runningFinalize.delete(key); }
        })();
      });
      return c.json({ status: "processing", operationId }, 202);
    });
  },
);

jobsRoutes.get("/:id/finalize/:operationId", async c => {
  const ownerKey = ownerOf(c);
  const id = c.req.param("id");
  const operationId = c.req.param("operationId");
  const [job] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).limit(1);
  if (!job) return c.json({ error: "任务不存在或无权访问" }, 404);
  const payload = JSON.parse(job.payload);
  const operation = payload.finalizeOperations?.[operationId];
  if (!operation) return c.json({ error: "保存操作不存在" }, 404);
  if (operation.status === "processing" && !runningFinalize.has(`${id}:${operationId}`) && Date.now() - Date.parse(operation.submittedAt) > 5 * 60 * 1000) {
    return c.json({ status: "failed", error: "保存服务重启，服务器尚未确认；请使用原保存操作重试" });
  }
  return c.json({ ...operation, jobStatus: job.status, progress: job.progress, checkpoints: payload.checkpoints || {} });
});

jobsRoutes.patch("/:id", async c => {
  const ownerKey = ownerOf(c);
  const input = z.object({ status: z.enum(["processing", "waiting_redraw", "complete", "failed"]).optional(), progress: z.number().int().min(0).max(100).optional(), stage: z.string().max(120).optional(), payload: z.any().optional(), checkpoint: z.any().optional(), result: z.any().optional(), error: z.string().max(500).nullable().optional() }).parse(await c.req.json());
  const values: any = { ...input };
  delete values.checkpoint;
  if (input.checkpoint !== undefined) {
    const [job] = await getDb().select({ payload: comicJobs.payload }).from(comicJobs).where(and(eq(comicJobs.id, c.req.param("id")), eq(comicJobs.ownerKey, ownerKey))).limit(1);
    if (!job) return c.json({ error: "任务不存在或无权访问" }, 404);
    const payload = JSON.parse(job.payload);
    values.payload = JSON.stringify({ ...payload, checkpoints: { ...payload.checkpoints, ...input.checkpoint, lastSavedAt: input.checkpoint.lastSavedAt || new Date().toISOString() } });
  }
  if (input.payload !== undefined) values.payload = JSON.stringify(input.payload);
  if (input.result !== undefined) values.result = JSON.stringify(input.result);
  const updated = await getDb().update(comicJobs).set(values).where(and(eq(comicJobs.id, c.req.param("id")), eq(comicJobs.ownerKey, ownerKey)));
  if (!updated[0].affectedRows) return c.json({ error: "任务不存在或无权访问" }, 404);
  const [job] = await getDb().select({ id: comicJobs.id, status: comicJobs.status, progress: comicJobs.progress, stage: comicJobs.stage, error: comicJobs.error, payload: comicJobs.payload }).from(comicJobs).where(and(eq(comicJobs.id, c.req.param("id")), eq(comicJobs.ownerKey, ownerKey))).limit(1);
  await workLog(c, {
    kind: "job.saved", jobId: c.req.param("id"), stage: input.stage || "保存作品", message: "作品状态与检查点已写入",
    detail: { status: input.status, progress: input.progress, checkpointKeys: Object.keys(input.checkpoint || {}), hasResult: input.result !== undefined },
  });
  // 保存响应只需回传可核对的状态与检查点；整部作品由后续 GET 按需读取，避免 iOS 再下载一份大 JSON。
  return c.json({ ok: true, job: job ? { ...job, payload: JSON.parse(job.payload) } : null });
});

jobsRoutes.post("/share", async c => {
  try {
    const user = await authenticateRequest(c.req.raw.headers);
    const input = z.object({ title: z.string().min(1).max(80), snapshot: z.any(), ref: z.string().max(32).optional() }).parse(await c.req.json());
    const token = crypto.randomUUID().replaceAll("-", "").slice(0, 24);
    await getDb().insert(comicShares).values({ token, ownerKey: String(user.id), title: input.title, snapshot: JSON.stringify(input.snapshot) });
    if (input.ref) await getDb().update(comicShares).set({ invites: sql`invites + 1` }).where(eq(comicShares.token, input.ref));
    return c.json({ token, path: `/?share=${token}` });
  } catch { return c.json({ error: "请先登录 Kimi 后分享作品" }, 401); }
});

jobsRoutes.get("/share/:token/asset/:key", async c => {
  const token = c.req.param("token");
  const key = c.req.param("key");
  const [share] = await getDb().select().from(comicShares).where(eq(comicShares.token, token)).limit(1);
  if (!share) return c.json({ error: "分享图片不存在或已失效" }, 404);
  const snapshot = JSON.parse(share.snapshot);
  const allowed = (snapshot.panels || []).some((panel: any) => panel.imageKey === key || panel.styledImageKey === key);
  if (!allowed) return c.json({ error: "分享图片不存在或已失效" }, 404);
  const bytes = await storage.readFile({ fileKey: key });
  c.header("Cache-Control", "private, max-age=300");
  c.header("Content-Type", key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg");
  return c.body(bytes as any);
});

jobsRoutes.get("/share/:token", async c => {
  const token = c.req.param("token");
  const [share] = await getDb().select().from(comicShares).where(eq(comicShares.token, token)).limit(1);
  if (!share) return c.json({ error: "分享不存在或已失效" }, 404);
  await getDb().update(comicShares).set({ views: sql`views + 1` }).where(eq(comicShares.id, share.id));
  return c.json({ title: share.title, snapshot: await resolvePanelAssets(JSON.parse(share.snapshot), key => `/api/jobs/share/${token}/asset/${encodeURIComponent(key)}`), token });
});
