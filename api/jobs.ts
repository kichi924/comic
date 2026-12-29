import { z } from "zod";
import { createHash } from "node:crypto";
import { Hono, type Context } from "hono";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "./queries/connection";
import { comicJobs } from "@db/schema";
import { accountOwnerOf, requireAccountOwner } from "./account-owner";
import { bodyLimit } from "hono/body-limit";
import { understandVideo, understandingCompletionBudget, understandingErrorMetadata, understandingInput } from "./video-understanding";
import { settleCredits } from "./credits";
import { creditsForTextUsage } from "@contracts/comic-rules";
import { log } from "./lib/logger";
import { storage } from "./comic-storage";
import { shareRoutes } from "./share";
import { resolvePanelAssets } from "./panel-assets";
import { redrawInput, redrawPanel } from "./redraw";
import { rememberServerError } from "./error-reports";
import { workLog } from "./operation-logs";
import type { StoredResult, StoredPanel, RedrawState, JobPatch } from "./job-store";
import { canFinalizeRecoveryResult, claimWork, failedRedrawsNeedingSettlement, hasActiveWork, matchesRedrawBatch, mergeComicResult, mergeJobPayload, mergePayload, previousUnderstandingTaskToReconcile, releaseWork, startHeartbeat, updateJob } from "./job-store";
import { backfillResultNarrative, backfillVisualNarrative } from "../contracts/story";

const runningUnderstanding = new Set<string>();
const runningRedraw = new Set<string>();
const runningFinalize = new Set<string>();

export const jobsRoutes = new Hono();

// 除公开分享阅读外，作品、资产、理解与扣费全部要求登录；身份在同一请求内复用。
jobsRoutes.use("*", async (c, next) => {
  if (c.req.method === "GET" && c.req.path.startsWith("/api/jobs/share/")) return next();
  try { await requireAccountOwner(c); }
  catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    return c.json({ error: auth ? "请先登录后管理自己的作品" : "账号作品空间暂不可用" }, auth ? 401 : 500);
  }
  await next();
});

function resultAssetKeys(result: StoredResult): string[] {
  const keys: unknown[] = (result?.panels || []).flatMap((panel: StoredPanel) => [panel.imageKey, panel.styledImageKey]);
  return keys.filter((key): key is string => typeof key === "string" && Boolean(key));
}

function ownsAsset(key: string, ownerKey: string, jobId: string) {
  return key.startsWith(`comic/${ownerKey}/${jobId}/`) && !key.includes("..") && !key.includes("\\");
}

function assertOwnedResult(result: StoredResult, ownerKey: string, jobId: string) {
  if (resultAssetKeys(result).some(key => !ownsAsset(key, ownerKey, jobId))) throw new Error("ASSET_OWNERSHIP_MISMATCH");
}

function ownerOf(c: Context) {
  return accountOwnerOf(c);
}

jobsRoutes.post("/", async c => {
  const ownerKey = ownerOf(c);
  if (!ownerKey) return c.json({ error: "任务归属缺失" }, 401);
  // 计费任务、已保存的模型结果与服务端检查点只能由服务端创建。
  const input = z.object({ title: z.string().max(80), payload: z.object({
    fileName: z.string().max(512).optional(), fileSignature: z.string().max(1024).optional(),
    creationMode: z.string().max(32).optional(), style: z.string().max(32).optional(), aiStyle: z.string().max(32).optional(),
  }) }).parse(await c.req.json());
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
    return withJobLock(id, async () => {
    const [job] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).limit(1);
    if (!job) return c.json({ error: "任务不存在或无权访问" }, 404);
    const previous = JSON.parse(job.payload);
    if (previous.understanding) return c.json({ status: "complete" }, 200);
    const taskId = c.req.header("x-task-id") || id;
    if (!/^[a-f0-9-]{36}$/.test(taskId)) return c.json({ error: "理解任务编号无效" }, 400);
    // 同一个稳定任务号即使因网络重试到达多次，也只启动一次后台理解。
    if (previous.understandingTaskId === taskId && previous.submittedAt && job.status !== "failed" && await hasActiveWork(taskId)) {
      return c.json({ status: "processing", taskId, duplicate: true }, 202);
    }
    if (runningUnderstanding.has(taskId)) return c.json({ status: "processing", taskId }, 202);
    const input = understandingInput.parse(await c.req.json());
    // 抽帧、字幕或提示改变时，旧批次及分镜一并失效。
    const inputHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const canResume = previous.understandingInputHash === inputHash;
    const resumeAnalysis = canResume ? previous.understandingAnalysis : undefined;
    const resumeVisuals = canResume ? previous.understandingVisuals : undefined;
    const resumeVisualBatches = canResume ? previous.understandingVisualBatches : undefined;
    const resumeVisualUsage = canResume ? previous.understandingVisualUsage : undefined;
    const resumeAnalysisUsage = canResume ? previous.understandingAnalysisUsage : undefined;
    const { walletFor } = await import("./credits");
    const wallet = await walletFor(c);
    const previousTaskId = previousUnderstandingTaskToReconcile(previous, taskId);
    if (previousTaskId) {
      if (runningUnderstanding.has(previousTaskId) || await hasActiveWork(previousTaskId)) {
        return c.json({ error: "上一理解任务仍在执行，已阻止另起新扣费；请继续查询原任务" }, 409);
      }
      try {
        const receipt = await settleCredits(id, wallet.id, previousTaskId, "understand", 0, "旧理解任务已失活，重新提交前净额归零");
        await workLog(c, { kind: "understanding.previous_task_settled", jobId: id, stage: "旧理解任务费用核对", message: "失活的旧理解任务已净额归零", detail: { previousTaskId, nextTaskId: taskId, refundedCredits: Math.max(0, -receipt.delta) } });
      } catch {
        return c.json({ error: "上一理解任务费用暂未核对完成，已阻止新扣费；请稍后重试" }, 503);
      }
    }
    const leaseId = crypto.randomUUID();
    if (!await claimWork(taskId, id, "understand", leaseId)) return c.json({ status: "processing", taskId, duplicate: true }, 202);
    let charged = false;
    try {
      await settleCredits(id, wallet.id, taskId, "understand", 100, "画面理解预冻结100积分");
      charged = true;
      const stale = canResume ? {} : {
        understandingVisuals: undefined, understandingAnalysis: undefined, understandingVisualBatches: undefined,
        understandingVisualUsage: undefined, understandingAnalysisUsage: undefined, understandingStoryboardDraft: undefined,
      };
      await mergeJobPayload(id, ownerKey, { ...stale, understandingInputHash: inputHash, understandingTaskId: taskId, submittedAt: new Date().toISOString() }, {
        status: "processing", progress: 74, stage: "画面已提交，AI 正在后台理解故事", error: null,
      }, { taskId, leaseId });
    } catch (error) {
      if (charged) await settleCredits(id, wallet.id, taskId, "understand", 0, "提交失败，退回冻结积分").catch(() => undefined);
      await releaseWork(taskId, leaseId).catch(() => undefined);
      const insufficient = error instanceof Error && error.message === "INSUFFICIENT_CREDITS";
      return c.json({ error: insufficient ? "积分不足，请先充值；支付未配置时不会扣款" : "任务暂时无法提交，请稍后重试" }, insufficient ? 402 : 500);
    }
    runningUnderstanding.add(taskId);
    await workLog(c, { kind: "understanding.submitted", jobId: id, stage: "后台画面理解", message: "画面理解已进入后台", detail: { taskId, candidateCount: input.panels.length, transcriptSegments: input.transcriptSegments.length, resumeAnalysis: Boolean(resumeAnalysis), resumeVisuals: Boolean(resumeVisuals), resumeVisualBatches: Object.keys(resumeVisualBatches || {}).length, checkpointMatched: canResume } });

    setImmediate(() => {
      void (async () => {
        const startedAt = Date.now();
        const stopHeartbeat = startHeartbeat(taskId, leaseId);
        try {
          const result = await understandVideo(input, {
            resumeAnalysis,
            resumeVisuals,
            resumeVisualBatches,
            resumeVisualUsage,
            resumeAnalysisUsage,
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
              await mergeJobPayload(id, ownerKey, { understandingStoryboardDraft: { pages }, checkpoints: { understandingStoryboardDraftAt: new Date().toISOString() } }, {
                progress: 82, stage: "分镜草稿已保存，正在核对原片事实与原声", error: null,
              }, { taskId, leaseId });
              await workLog(c, { kind: "understanding.storyboard.draft_saved", jobId: id, stage: "分镜草稿已保存", message: "最终校验失败也可检查草稿，不再丢失原始分镜", detail: { taskId, pageCount: pages.length, panelCount: pages.reduce((sum, page) => sum + page.panels.length, 0) } });
            },
            onVisualBatch: async (checkpoint, batchIndex, batchCount) => {
              await mergeJobPayload(id, ownerKey, { understandingVisualBatches: { [String(batchIndex - 1)]: checkpoint }, understandingInputHash: inputHash }, {
                progress: 74 + Math.round(batchIndex / batchCount * 3), stage: `视觉依据已保存 ${batchIndex} / ${batchCount} 批，可续作`, error: null,
              }, { taskId, leaseId });
              await workLog(c, { kind: "understanding.visuals.batch_saved", jobId: id, stage: "逐批视觉依据已保存", durationMs: Date.now() - startedAt, message: `视觉第 ${batchIndex} / ${batchCount} 批已保存，后续失败不重做本批`, detail: { taskId, batchIndex, batchCount, inputTokens: checkpoint.usage.inputTokens, outputTokens: checkpoint.usage.outputTokens, candidateCount: checkpoint.analysis.candidateVisuals.length } });
            },
            onVisuals: async (visuals, usage) => {
              await mergeJobPayload(id, ownerKey, { understandingVisuals: visuals, understandingVisualUsage: usage, understandingInputHash: inputHash, checkpoints: { understandingVisualsCompleteAt: new Date().toISOString() } }, {
                progress: 77, stage: "逐图视觉依据已保存，正在核对事实与原声", error: null,
              }, { taskId, leaseId });
              await workLog(c, { kind: "understanding.visuals_completed", jobId: id, stage: "逐图视觉依据已保存", durationMs: Date.now() - startedAt, message: "视觉检查点已保存，后续失败不必重新读取全部画面", detail: { taskId, candidateCount: input.panels.length, ...usage } });
            },
            onAnalysis: async (analysis, usage) => {
              await mergeJobPayload(id, ownerKey, { understandingAnalysis: analysis, understandingAnalysisUsage: usage, understandingInputHash: inputHash, checkpoints: { understandingAnalysisCompleteAt: new Date().toISOString() } }, {
                progress: 80, stage: "原片事实与对白已保存，正在编排分页分镜", error: null,
              }, { taskId, leaseId });
              await workLog(c, { kind: "understanding.analysis_completed", jobId: id, stage: "原片事实与对白已保存", durationMs: Date.now() - startedAt, message: "理解检查点已保存，分镜失败可从此阶段继续", detail: { taskId, candidateCount: input.panels.length, transcriptSegments: input.transcriptSegments.length, transcriptCharacters: input.transcript.length, ...usage } });
            },
          });
          const credits = creditsForTextUsage(result.usage.inputTokens, result.usage.outputTokens);
          await settleCredits(id, wallet.id, taskId, "understand", credits, "按实际Token净额结算", { input: result.usage.inputTokens, output: result.usage.outputTokens });
          await mergeJobPayload(id, ownerKey, {
            understanding: result, understandingVisuals: undefined, understandingAnalysis: undefined,
            understandingVisualBatches: undefined, understandingVisualUsage: undefined, understandingAnalysisUsage: undefined,
            understandingStoryboardDraft: undefined, understandingInputHash: undefined, source: undefined,
            checkpoints: { understandingCompleteAt: new Date().toISOString() },
          }, { title: result.title, progress: 86, stage: "故事理解完成，正在准备漫画画面", error: null }, { taskId, leaseId });
          await workLog(c, { kind: "understanding.completed", jobId: id, stage: "画面理解完成", durationMs: Date.now() - startedAt, message: "理解结果与检查点已保存", detail: { taskId, resumedAnalysis: result.stages.resumedAnalysis, usage: result.usage } });
        } catch (error) {
          const failedAt = Date.now();
          let refundConfirmed = false;
          try { await settleCredits(id, wallet.id, taskId, "understand", 0, "画面理解失败，净额归零"); refundConfirmed = true; }
          catch (settlementError) { log.error("understanding settlement failed", { taskId, error: settlementError instanceof Error ? settlementError.message : String(settlementError) }); }
          log.error("background video understanding failed", { taskId: id, error: error instanceof Error ? error.message : String(error), refundConfirmed });
          const [failedJob] = await getDb().select().from(comicJobs).where(eq(comicJobs.id, id)).limit(1);
          const failedPayload = failedJob ? JSON.parse(failedJob.payload) : previous;
          await workLog(c, { kind: "understanding.failed", level: "error", jobId: id, stage: "画面理解失败", durationMs: failedAt - startedAt, message: error instanceof Error ? error.message : String(error), detail: { taskId, refundConfirmed, candidateCount: input.panels.length, completionBudget: understandingCompletionBudget(input.panels.length), transcriptSegments: input.transcriptSegments.length, transcriptCharacters: input.transcript.length, hasAnalysisCheckpoint: Boolean(resumeAnalysis || failedPayload.understandingAnalysis), hasVisualsCheckpoint: Boolean(resumeVisuals || failedPayload.understandingVisuals || Object.keys(failedPayload.understandingVisualBatches || {}).length), upstream: understandingErrorMetadata(error) } });
          const message = error instanceof Error && error.message.length <= 180 ? error.message : "AI 画面理解未完成，请重新提交";
          const cleanedMessage = message.replace(/；?预冻结积分已退回/g, "");
          const displayError = `${cleanedMessage}；${refundConfirmed ? "预冻结积分已退回" : "费用待核对，请勿重复提交"}`;
          await updateJob(id, ownerKey, () => ({ status: "failed", stage: refundConfirmed ? "画面理解失败，积分已退回" : "画面理解失败，费用待核对", error: displayError }), { taskId, leaseId }).catch(() => undefined);
        } finally {
          stopHeartbeat();
          runningUnderstanding.delete(taskId);
          await releaseWork(taskId, leaseId).catch(() => undefined);
        }
      })();
    });
    return c.json({ status: "processing" }, 202);
    });
  },
);

// 二维漫画重绘重绘拆成提交、查询两个短请求；同一作品最多两格并行，每格状态独立。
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
function redrawTasks(payload: { redraw?: RedrawState, redrawTasks?: Record<string, RedrawState> }): Record<string, RedrawState> {
  return payload.redrawTasks || (payload.redraw?.taskId ? { [payload.redraw.taskId]: payload.redraw } : {});
}
function redrawClient(id: string, state: RedrawState) {
  if (!state) return state;
  return { ...state, image: state.styledImageKey ? `/api/jobs/${id}/asset/${encodeURIComponent(state.styledImageKey)}` : undefined };
}
async function updateRedrawState(id: string, ownerKey: string, taskId: string, state: RedrawState, stage: string, lease?: { taskId: string, leaseId: string }) {
  await mergeJobPayload(id, ownerKey, { redraw: state, redrawTasks: { [taskId]: state } }, {
    status: "waiting_redraw", stage, error: null,
  }, lease);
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
    let leaseId = '';
    return withJobLock(id, async () => {
      const [job] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).limit(1);
      if (!job) return c.json({ error: "任务不存在或无权访问" }, 404);
      const previous = JSON.parse(job.payload);
      const tasks = redrawTasks(previous);
      const existing = tasks[taskId];
      if (existing?.status === "complete") return c.json({ ...redrawClient(id, existing), duplicate: true });
      if ((existing?.status === "processing" && await hasActiveWork(taskId)) || runningRedraw.has(`${id}:${taskId}`)) return c.json({ status: "processing", taskId, duplicate: true }, 202);
      const active = new Set([...runningRedraw].filter(key => key.startsWith(`${id}:`)));
      Object.values(tasks).forEach((state: RedrawState) => { if (state.status === "processing") active.add(`${id}:${state.taskId}`); });
      active.delete(`${id}:${taskId}`);
      if (active.size >= 2) return c.json({ error: "当前作品已有两格正在处理，请等待本波完成后再提交" }, 429);
      if (input.imageKey) {
        const savedResult = job.result ? JSON.parse(job.result) : null;
        const allowed = (savedResult?.panels || []).some((panel: StoredPanel) => panel.imageKey === input.imageKey);
        if (!allowed || !ownsAsset(input.imageKey, ownerKey, id)) return c.json({ error: "参考画面不属于当前作品" }, 403);
      }
      const ownedIdentityKeys = new Set<string>(previous.checkpoints?.identityReferenceKeys || []);
      if (input.identityReferenceKeys.some(key => !ownedIdentityKeys.has(key) || !ownsAsset(key, ownerKey, id))) return c.json({ error: "角色参考图不属于当前作品" }, 403);
      try {
        // 用户主动重试新规则前，先核对同作品所有失败旧账；settleCredits 幂等，已归零的不会重复退款。
        // 任一旧账无法确认时不收取新任务费用，避免规则升级后新旧任务同时净扣。
        for (const failed of failedRedrawsNeedingSettlement(tasks)) {
          let receipt;
          try { receipt = await settleCredits(id, wallet.id, failed.taskId, "redraw", 0, "新版重试前核对旧失败任务，净额归零"); }
          catch { throw new Error("REDRAW_RECONCILIATION_REQUIRED"); }
          await mergeJobPayload(id, ownerKey, { redrawTasks: { [failed.taskId]: { ...failed, refunded: true, refundVerifiedAt: new Date().toISOString(), error: "旧失败任务已在新版重试前核对，净额为 0" } } });
          await workLog(c, { kind: "redraw.previous_failure_settled", jobId: id, stage: "重试前旧账核对", message: "旧失败任务已确认净额归零", detail: { previousTaskId: failed.taskId, nextTaskId: taskId, refundedCredits: Math.max(0, -receipt.delta) } });
        }
        leaseId = crypto.randomUUID();
        if (!await claimWork(taskId, id, "redraw", leaseId)) return c.json({ status: "processing", taskId, duplicate: true }, 202);
        await settleCredits(id, wallet.id, taskId, "redraw", wallet.redrawPerPanel, "单格 AI 重绘");
        charged = true;
        runningRedraw.add(`${id}:${taskId}`);
        const processing = { taskId, status: "processing", submittedAt: new Date().toISOString(), heartbeatAt: Date.now() };
        await mergeJobPayload(id, ownerKey, { redraw: processing, redrawTasks: { [taskId]: processing } }, {
          status: "processing", stage: "AI 正在后台按二维漫画重绘画面，当前作品已保留", error: null,
        }, { taskId, leaseId });
        await workLog(c, { kind: "redraw.submitted", jobId: id, stage: "单格后台二维漫画重绘", message: "单格二维漫画重绘已进入后台", detail: { taskId, panelId: input.panelId || input.panelIndex, requestedStyle: input.style, recipeVersion: input.recipeVersion, referenceKind: input.imageKey ? 'saved_asset' : 'local_base64', identityReferenceCount: input.identityReferenceKeys.length } });
      } catch (error) {
        runningRedraw.delete(`${id}:${taskId}`);
        if (charged) await settleCredits(id, wallet.id, taskId, "redraw", 0, "重绘提交失败，净额归零").catch(() => undefined);
        if (leaseId) await releaseWork(taskId, leaseId).catch(() => undefined);
        const insufficient = error instanceof Error && error.message === "INSUFFICIENT_CREDITS";
        const reconciliationRequired = error instanceof Error && error.message === "REDRAW_RECONCILIATION_REQUIRED";
        const message = insufficient ? "积分不足，请先充值；支付未配置时不会扣款" : reconciliationRequired ? "上一失败任务的费用暂未核对完成，已阻止新扣费；请稍后重试" : "重绘任务暂时无法提交";
        return c.json({ error: message }, insufficient ? 402 : reconciliationRequired ? 503 : 500);
      }
      setImmediate(() => {
        void (async () => {
          const startedAt = Date.now();
          const stopHeartbeat = startHeartbeat(taskId, leaseId);
          try {
            const image = await redrawPanel(input, async event => {
              await workLog(c, { kind: `redraw.${event.stage}.${event.status}`, level: event.status === "failed" ? "error" : "info", jobId: id, stage: `单格二维漫画重绘｜${event.stage}｜${event.status}`, durationMs: event.durationMs, message: `单格二维漫画重绘 ${event.stage}：${event.status}`, detail: { taskId, panelId: input.panelId || input.panelIndex, ...event.detail } });
            });
            const match = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(image);
            if (!match) throw new Error("生成画面格式无法保存");
            const saved = await storage.uploadFile({
              fileContent: Buffer.from(match[2], "base64"),
              fileName: `comic/${ownerKey}/${id}/styled-${taskId}.${match[1] === "image/png" ? "png" : match[1] === "image/webp" ? "webp" : "jpg"}`,
              contentType: match[1],
            });
            const receipt = await settleCredits(id, wallet.id, taskId, "redraw", wallet.redrawPerPanel, "单格已完成");
            await updateJob(id, ownerKey, current => {
              const payload = JSON.parse(current.payload);
              const result = current.result ? JSON.parse(current.result) : null;
              if (!matchesRedrawBatch(result, input)) {
                throw new Error("作品已切换风格或重绘规则，本格旧结果未覆盖当前作品");
              }
              const panelIndex = input.panelId
                ? result?.panels?.findIndex((panel: StoredPanel) => panel.id === input.panelId)
                : input.panelIndex - 1;
              if (panelIndex < 0 || !result?.panels?.[panelIndex]) throw new Error("原分镜已变化，本格未写入；请重新提交");
              if (input.imageKey && result.panels[panelIndex].imageKey !== input.imageKey) throw new Error("原帧已变化，本格旧结果未覆盖当前作品");
              result.panels[panelIndex].styledImageKey = saved.key;
              result.panels[panelIndex].styledImage = "";
              result.panels[panelIndex].redrawStatus = "complete";
              result.panels[panelIndex].redrawStyle = input.style;
              result.panels[panelIndex].redrawRecipeVersion = input.recipeVersion;
              const panelKey = input.panelId || String(input.panelIndex);
              const generatedPanelIds = Array.from(new Set([...(payload.checkpoints?.generatedPanelIds || []), panelKey]));
              const complete = { taskId, status: "complete", styledImageKey: saved.key, panelId: panelKey, requestedStyle: input.style, recipeVersion: input.recipeVersion, balance: receipt.balance, completedAt: new Date().toISOString() };
              return {
                status: "waiting_redraw", stage: `已完成 ${generatedPanelIds.length} 格重绘，进度已保存`, error: null,
                result,
                payload: {
                  ...payload, redraw: complete, redrawTasks: { ...redrawTasks(payload), [taskId]: complete },
                  checkpoints: { ...payload.checkpoints, generatedPanelIds, redrawStyle: input.style, redrawRecipeVersion: input.recipeVersion, lastPanelSavedAt: new Date().toISOString() },
                },
              };
            }, { taskId, leaseId });
            await workLog(c, { kind: "redraw.completed", jobId: id, stage: "单格二维漫画重绘完成", durationMs: Date.now() - startedAt, message: "图片资产与单格检查点已保存", detail: { taskId, panelId: input.panelId || input.panelIndex, requestedStyle: input.style, recipeVersion: input.recipeVersion } });
          } catch (error) {
            let refundConfirmed = false;
            if (charged) {
              try { await settleCredits(id, wallet.id, taskId, "redraw", 0, "重绘失败，净额归零"); refundConfirmed = true; }
              catch { refundConfirmed = false; }
            }
            const report = rememberServerError(c, error);
            const message = error instanceof Error ? error.message : "AI 重绘失败，当前作品已保留";
            log.error("background panel redraw failed", { taskId, jobId: id, error: message, refunded: refundConfirmed });
            await workLog(c, { kind: "redraw.failed", level: "error", jobId: id, stage: "单格二维漫画重绘失败", durationMs: Date.now() - startedAt, message, detail: { taskId, panelId: input.panelId || input.panelIndex, requestedStyle: input.style, recipeVersion: input.recipeVersion, refunded: refundConfirmed, errorName: error instanceof Error ? error.name : "Unknown" } });
            const currentWallet = await walletFor(c).catch(() => null);
            const failed = { taskId, status: "failed", error: `${message}；${refundConfirmed ? "积分已退回" : "费用待核对，请勿重复提交"}`, requestId: report.requestId, refunded: refundConfirmed, balance: currentWallet?.balance };
            await updateRedrawState(id, ownerKey, taskId, failed, refundConfirmed ? "本格重绘失败，积分已退回，可重试" : "本格重绘失败，费用待核对", { taskId, leaseId }).catch(() => undefined);
          } finally {
            stopHeartbeat();
            runningRedraw.delete(`${id}:${taskId}`);
            await releaseWork(taskId, leaseId).catch(() => undefined);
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
  if (redraw.status === "processing" && !runningRedraw.has(`${id}:${taskId}`) && Date.now() - Number(redraw.heartbeatAt) > 5 * 60 * 1000) {
    return c.json({ ...redrawClient(id, redraw), stale: true, stage: "执行权待核对；请用同一格任务继续，不会由查询请求自动退款或重发" });
  }
  return c.json(redrawClient(id, redraw));
});

// 漫画图片与分镜 JSON 分开提交，避免整部作品 Base64 触发网关 413。
// 服务端按登录账号核对作品和资产归属。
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
    const result = backfillVisualNarrative(payload.understanding);
    const credits = creditsForTextUsage(result.usage.inputTokens, result.usage.outputTokens);
    return c.json({ status: "complete", understanding: { ...result, cost: { credits, rmb: credits / 1000, balance: wallet.balance, pricing: "K3.1 Pro标准版：输入¥13/MTok，输出¥68/MTok" } } });
  }
  if (job.status === "failed") return c.json({ status: "failed", error: job.error || "画面理解失败，请重试" });
  if (!payload.understandingTaskId || !payload.submittedAt) return c.json({ status: "idle", progress: job.progress, stage: job.stage });
  const submittedAt = Date.parse(payload.submittedAt);
  if (!runningUnderstanding.has(payload.understandingTaskId) && Number.isFinite(submittedAt) && Date.now() - submittedAt > 5 * 60 * 1000) {
    // GET 永不退款或改状态；重新提交时由持久租约接管，并先核对净额。
    return c.json({ status: "processing", progress: job.progress, stage: "服务可能已重启；请使用原任务继续，系统会先核对执行权与费用", stale: true });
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
  const payload = JSON.parse(job.payload);
  const storedResult = job.result ? JSON.parse(job.result) : null;
  const narrativeResult = storedResult && payload.understanding ? backfillResultNarrative(storedResult, payload.understanding) : storedResult;
  const result = narrativeResult ? await resolvePanelAssets(narrativeResult, key => `/api/jobs/${id}/asset/${encodeURIComponent(key)}`) : null;
  return c.json({ ...job, payload: { ...payload, understanding: payload.understanding ? backfillVisualNarrative(payload.understanding) : payload.understanding }, result });
});

jobsRoutes.get("/:id/asset/:key", async c => {
  const ownerKey = ownerOf(c);
  const id = c.req.param("id");
  const key = c.req.param("key");
  const [job] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).limit(1);
  if (!job?.result) return c.json({ error: "作品图片不存在或无权访问" }, 404);
  const result = JSON.parse(job.result);
  const payload = JSON.parse(job.payload);
  const allowed = (result.panels || []).some((panel: StoredPanel) => panel.imageKey === key || panel.styledImageKey === key)
    || (payload.checkpoints?.identityReferenceKeys || []).includes(key)
    // 图片上传完成后、最终 JSON 提交前也可阅读；仍严格限定当前 owner 和 job 的存储前缀。
    || key.startsWith(`comic/${ownerKey}/${id}/`);
  if (!allowed || !ownsAsset(key, ownerKey, id)) return c.json({ error: "作品图片不存在或无权访问" }, 404);
  const bytes = await storage.readFile({ fileKey: key });
  c.header("Cache-Control", "private, max-age=300");
  c.header("Content-Type", key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg");
  return c.body(bytes as Uint8Array<ArrayBuffer>);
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
    try { assertOwnedResult(input.result, ownerKey, id); }
    catch { return c.json({ error: "作品包含不属于当前任务的图片资产" }, 403); }
    const key = `${id}:${operationId}`;
    const leaseId = crypto.randomUUID();
    const requestStarted = Date.now();
    return withJobLock(id, async () => {
      const [job] = await getDb().select().from(comicJobs).where(and(eq(comicJobs.id, id), eq(comicJobs.ownerKey, ownerKey))).limit(1);
      if (!job) return c.json({ error: "任务不存在或无权访问" }, 404);
      const previous = JSON.parse(job.payload);
      const existing = previous.finalizeOperations?.[operationId];
      if (existing?.status === "complete") return c.json({ status: "complete", checkpoints: previous.checkpoints || {}, duplicate: true });
      if (!canFinalizeRecoveryResult(previous, input.result, input.stage)) {
        await workLog(c, { kind: "finalize.rejected", level: "warn", jobId: id, stage: "最终保存阶段核对", message: "理解尚未完成，已拒绝把旧基础稿标为断点续作完成", detail: { operationId, jobStatus: job.status, progress: job.progress } });
        return c.json({ error: "故事理解尚未完成，不能把旧原片基础稿保存为断点续作完成；请重新选择同一视频继续理解" }, 409);
      }
      if (existing?.status === "processing" && (runningFinalize.has(key) || await hasActiveWork(operationId))) return c.json({ status: "processing", operationId, duplicate: true }, 202);
      if (!await claimWork(operationId, id, "finalize", leaseId)) return c.json({ status: "processing", operationId, duplicate: true }, 202);
      const processing = { operationId, status: "processing", submittedAt: new Date().toISOString(), requestStarted };
      await mergeJobPayload(id, ownerKey, {
        latestFinalizeRequestAt: Math.max(previous.latestFinalizeRequestAt || 0, requestStarted),
        finalizeOperations: { [operationId]: processing },
      }, { progress: 99, stage: "最终保存已提交，服务器正在写入作品", error: null }, { taskId: operationId, leaseId });
      runningFinalize.add(key);
      await workLog(c, { kind: "finalize.submitted", jobId: id, stage: "最终后台保存", message: "最终保存已接收，开始异步写入", detail: { operationId } });
      setImmediate(() => {
        void (async () => {
          const startedAt = Date.now();
          const stopHeartbeat = startHeartbeat(operationId, leaseId);
          try {
            await updateJob(id, ownerKey, current => {
              const payload = JSON.parse(current.payload);
              const complete = { operationId, status: "complete", completedAt: new Date().toISOString(), requestStarted };
              const stale = (payload.latestFinalizeRequestAt || 0) > requestStarted;
              const mergedResult = stale ? JSON.parse(current.result || "null") : mergeComicResult(current.result ? JSON.parse(current.result) : null, input.result);
              const resultTitle = !stale && typeof mergedResult?.title === "string" ? mergedResult.title.trim().slice(0, 80) : "";
              return {
                title: resultTitle || current.title,
                status: stale ? current.status : "complete",
                progress: stale ? current.progress : 100,
                stage: stale ? current.stage : input.stage,
                error: null,
                result: mergedResult,
                payload: {
                  ...payload,
                  finalizeOperations: { ...payload.finalizeOperations, [operationId]: { ...complete, superseded: stale } },
                  checkpoints: stale ? payload.checkpoints : { ...payload.checkpoints, finalSavedAt: input.finalSavedAt, lastSavedAt: new Date().toISOString() },
                },
              };
            }, { taskId: operationId, leaseId });
            await workLog(c, { kind: "finalize.completed", jobId: id, stage: input.stage, message: "最终作品与检查点已异步保存", status: 200, durationMs: Date.now() - startedAt, detail: { operationId } });
          } catch (error) {
            const message = error instanceof Error ? error.message : "最终保存失败";
            await workLog(c, { kind: "finalize.failed", level: "error", jobId: id, stage: "最终后台保存", message, detail: { operationId } });
            await mergeJobPayload(id, ownerKey, { finalizeOperations: { [operationId]: { operationId, status: "failed", error: message } } }, {
              stage: "最终保存未完成，可从本页重试", error: message,
            }, { taskId: operationId, leaseId }).catch(() => undefined);
          } finally {
            stopHeartbeat();
            runningFinalize.delete(key);
            await releaseWork(operationId, leaseId).catch(() => undefined);
          }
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
  const input = z.object({ status: z.enum(["processing", "waiting_redraw", "complete", "failed"]).optional(), progress: z.number().int().min(0).max(100).optional(), stage: z.string().max(120).optional(), checkpoint: z.record(z.string(), z.unknown()).optional(), result: z.any().optional(), error: z.string().max(500).nullable().optional() }).parse(await c.req.json());
  try {
    if (input.result !== undefined) assertOwnedResult(input.result, ownerKey, c.req.param("id"));
    const refs = input.checkpoint?.identityReferenceKeys;
    if (refs !== undefined && (!Array.isArray(refs) || refs.some(key => typeof key !== "string" || !ownsAsset(key, ownerKey, c.req.param("id"))))) throw new Error("ASSET_OWNERSHIP_MISMATCH");
    await updateJob(c.req.param("id"), ownerKey, current => {
      const { status, progress, stage, error } = input;
      const values: JobPatch = { status, progress, stage, error };
      let payload = JSON.parse(current.payload);
      if (input.checkpoint !== undefined) payload = mergePayload(payload, { checkpoints: { ...input.checkpoint, lastSavedAt: input.checkpoint.lastSavedAt || new Date().toISOString() } });

      values.payload = payload;
      if (input.result !== undefined) {
        values.result = mergeComicResult(current.result ? JSON.parse(current.result) : null, input.result);
        const resultTitle = typeof values.result?.title === "string" ? values.result.title.trim() : "";
        if (resultTitle) values.title = resultTitle.slice(0, 80);
      }
      if (current.status === "complete" && (input.status === "failed" || input.status === "waiting_redraw")) {
        values.status = "complete";
        values.progress = Math.max(current.progress, input.progress || 0);
      }
      return values;
    });
  } catch (error) {
    if (error instanceof Error && error.message === "JOB_NOT_FOUND") return c.json({ error: "任务不存在或无权访问" }, 404);
    if (error instanceof Error && error.message === "ASSET_OWNERSHIP_MISMATCH") return c.json({ error: "作品包含不属于当前任务的图片资产" }, 403);
    throw error;
  }
  const [job] = await getDb().select({ id: comicJobs.id, status: comicJobs.status, progress: comicJobs.progress, stage: comicJobs.stage, error: comicJobs.error, payload: comicJobs.payload }).from(comicJobs).where(and(eq(comicJobs.id, c.req.param("id")), eq(comicJobs.ownerKey, ownerKey))).limit(1);
  await workLog(c, {
    kind: "job.saved", jobId: c.req.param("id"), stage: input.stage || "保存作品", message: "作品状态与检查点已写入",
    detail: { status: input.status, progress: input.progress, checkpointKeys: Object.keys(input.checkpoint || {}), hasResult: input.result !== undefined },
  });
  // 保存响应只需回传可核对的状态与检查点；整部作品由后续 GET 按需读取，避免 iOS 再下载一份大 JSON。
  return c.json({ ok: true, job: job ? { ...job, payload: JSON.parse(job.payload) } : null });
});

jobsRoutes.route("/", shareRoutes);
