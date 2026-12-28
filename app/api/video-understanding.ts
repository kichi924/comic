import { z } from "zod";
import { streamObject } from "ai";
import { balanceHalfPanels, candidateBudget, pageBudget, panelBudget } from "../contracts/comic-rules";
import { createKimiGateway, listModels, classifyAiError, AiUnavailable, AiMisconfigured, ContentRejected, AiInvalidRequest, AiTransient } from "./ai/ai-client";
import { STORY_RESTRUCTURE_RULES, STORYBOARD_DIRECTION_RULES } from "./narrative-skills";
import { dialogueAssignmentIssues, dialogueMatchesSegment, repeatedDialogue } from "./dialogue-fidelity";

const shotSchema = z.enum(["远景", "全景", "中景", "近景", "特写", "大特写"]);
const boxSchema = z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), width: z.number().min(1).max(100), height: z.number().min(1).max(100) }).nullable();
const storyboardPanelSchema = z.object({
  sourceIndex: z.number().int().min(1).max(30),
  beatId: z.string().min(1).max(20),
  factIds: z.array(z.string().min(1).max(20)).min(1).max(4),
  caption: z.string().max(28),
  dialogue: z.string().max(48),
  dialogueSource: z.enum(["画面字幕", "语音对白", "无"]),
  dialogueTranscriptIndex: z.number().int().min(1).max(180).nullable(),
  layout: z.enum(["full", "half", "breakout"]),
});

export const understandingInput = z.object({
  duration: z.number().min(0).max(181),
  hint: z.string().max(500),
  panels: z.array(z.object({ time: z.number(), image: z.string().startsWith("data:image/") })).min(5).max(30),
  transcript: z.string().max(16000).default(""),
  transcriptSegments: z.array(z.object({ start: z.number().min(0), end: z.number().min(0), text: z.string().max(500) })).max(180).default([]),
  audioStatus: z.enum(["recognized", "no_audio"]).default("no_audio"),
});

export function understandingCompletionBudget(candidateCount: number) {
  return Math.min(24000, Math.max(8000, candidateCount * 1000));
}

function visualUnderstandingSchema(input: z.infer<typeof understandingInput>) {
  const candidateCount = input.panels.length;
  return z.object({
    characterBible: z.string().max(500),
    visualMood: z.string().max(120),
    candidateVisuals: z.array(z.object({
      sourceIndex: z.number().int().min(1).max(candidateCount),
      scene: z.string().min(1).max(100),
      action: z.string().min(1).max(100),
      expression: z.string().max(80),
      composition: z.string().max(120),
      speaker: z.string().max(20),
      ambience: z.string().max(6),
      subjectBox: boxSchema,
      faceBox: boxSchema,
      sfx: z.string().max(8),
      shot: shotSchema,
      evidence: z.string().min(1).max(120),
    })).length(candidateCount),
  }).superRefine((value, context) => {
    value.candidateVisuals.forEach((visual, index) => {
      if (visual.sourceIndex !== index + 1) context.addIssue({ code: "custom", message: "逐图视觉依据必须按候选序号完整排列" });
    });
  });
}

function narrativeUnderstandingSchema(input: z.infer<typeof understandingInput>) {
  const candidateCount = input.panels.length;
  return z.object({
    sourceFacts: z.array(z.object({
      id: z.string().min(1).max(20),
      fact: z.string().min(1).max(120),
      sourceIndexes: z.array(z.number().int().min(1).max(candidateCount)).max(candidateCount),
      transcriptIndexes: z.array(z.number().int().min(1).max(input.transcriptSegments.length || 1)).max(input.transcriptSegments.length || 1),
    })).min(1).max(30),
    centralIdea: z.string().min(1).max(100),
    title: z.string().min(1).max(24),
    synopsis: z.string().min(1).max(240),
    storyBeats: z.array(z.object({
      id: z.string().min(1).max(20),
      summary: z.string().min(1).max(100),
      narrativePurpose: z.enum(["建立", "推进", "揭示", "收束"]),
      factIds: z.array(z.string().min(1).max(20)).min(1).max(8),
      sourceIndexes: z.array(z.number().int().min(1).max(candidateCount)).min(1).max(candidateCount),
    })).min(2).max(8),
    dialogueCoverage: z.array(z.object({
      segmentIndex: z.number().int().min(1).max(input.transcriptSegments.length || 1),
      treatment: z.enum(["保留原句", "精简保留", "仅作旁白", "重复或噪声", "非人物对白"]),
      panelSourceIndexes: z.array(z.number().int().min(1).max(candidateCount)).max(4),
      reason: z.string().max(100),
    })).max(input.transcriptSegments.length),
  }).transform(value => {
    // 上游偶尔返回无证据事实；只能删除，不能替它补证据或放宽事实约束。
    const sourceFacts = value.sourceFacts.filter(fact => fact.sourceIndexes.length > 0 || fact.transcriptIndexes.length > 0);
    const factIds = new Set(sourceFacts.map(fact => fact.id));
    const storyBeats = value.storyBeats.map(beat => ({ ...beat, factIds: beat.factIds.filter(id => factIds.has(id)) })).filter(beat => beat.factIds.length > 0);
    return { ...value, sourceFacts, storyBeats };
  }).superRefine((value, context) => {
    if (!value.sourceFacts.length) context.addIssue({ code: "custom", message: "没有任何带画面或原声依据的事实" });
    if (value.storyBeats.length < 2) context.addIssue({ code: "custom", message: "带依据的故事节拍不足两个" });
    const factIds = new Set(value.sourceFacts.map(fact => fact.id));
    if (factIds.size !== value.sourceFacts.length) context.addIssue({ code: "custom", message: "事实编号不能重复" });
    value.storyBeats.forEach(beat => beat.factIds.forEach(id => {
      if (!factIds.has(id)) context.addIssue({ code: "custom", message: `节拍 ${beat.id} 引用了不存在的事实 ${id}` });
    }));
    const beatIds = new Set(value.storyBeats.map(beat => beat.id));
    if (beatIds.size !== value.storyBeats.length) context.addIssue({ code: "custom", message: "故事节拍编号不能重复" });
    if (value.storyBeats[0]?.narrativePurpose !== "建立" || value.storyBeats.at(-1)?.narrativePurpose !== "收束") context.addIssue({ code: "custom", message: "故事必须有建立与收束" });
    const coverageIds = value.dialogueCoverage.map(item => item.segmentIndex);
    if (new Set(coverageIds).size !== coverageIds.length) context.addIssue({ code: "custom", message: "每条转写只能出现一次" });
    input.transcriptSegments.forEach((_, index) => {
      if (!coverageIds.includes(index + 1)) context.addIssue({ code: "custom", message: `转写 T${index + 1} 没有去向说明` });
    });
  });
}

export type VisualAnalysis = z.infer<ReturnType<typeof visualUnderstandingSchema>>;
export type NarrativeAnalysis = z.infer<ReturnType<typeof narrativeUnderstandingSchema>>;
export type VideoAnalysis = VisualAnalysis & NarrativeAnalysis;

type UnderstandingInput = z.infer<typeof understandingInput>;
type StoryboardPages = z.infer<ReturnType<typeof basePagesSchema>>["pages"];

function basePagesSchema(input: UnderstandingInput) {
  const maxPages = pageBudget(input.duration);
  const maxPanels = panelBudget(input.duration);
  return z.object({ pages: z.array(z.object({ page: z.number().int().min(1).max(maxPages), panels: z.array(storyboardPanelSchema).min(2).max(5) })).min(1).max(maxPages) })
    .refine(value => value.pages.reduce((sum, page) => sum + page.panels.length, 0) <= maxPanels, { message: "超过当前时长的分镜预算" });
}

function pagesSchema(input: UnderstandingInput, analysis: VideoAnalysis) {
  return basePagesSchema(input)
    .superRefine((value, context) => {
      const outputPanels = value.pages.flatMap(page => page.panels).map(panel => {
        const visual = analysis.candidateVisuals[panel.sourceIndex - 1];
        return { ...visual, ...panel, speaker: panel.dialogue.trim() ? visual?.speaker ?? "" : "" };
      });
      const outputSources = new Set(outputPanels.map(panel => panel.sourceIndex));
      if (outputSources.size !== outputPanels.length) context.addIssue({ code: "custom", message: "同一候选画面不得重复占多个漫画格" });
      analysis.dialogueCoverage.forEach(coverage => {
        if (!["保留原句", "精简保留"].includes(coverage.treatment)) return;
        const segment = input.transcriptSegments[coverage.segmentIndex - 1];
        if (!coverage.panelSourceIndexes.length) context.addIssue({ code: "custom", message: `人物对白 T${coverage.segmentIndex} 必须落入对白气泡` });
        coverage.panelSourceIndexes.forEach(source => {
          if (!outputSources.has(source)) context.addIssue({ code: "custom", message: `对白 T${coverage.segmentIndex} 引用了不存在的画面` });
          else if (!outputPanels.some(panel => panel.sourceIndex === source && dialogueMatchesSegment(panel.dialogue, segment))) context.addIssue({ code: "custom", message: `对白 T${coverage.segmentIndex} 没有以该条连续原文进入所引画面的对白气泡` });
        });
      });
      dialogueAssignmentIssues(outputPanels, input.transcriptSegments, analysis.dialogueCoverage).forEach(message => context.addIssue({ code: "custom", message }));
      repeatedDialogue(outputPanels).forEach(dialogue => context.addIssue({ code: "custom", message: `同一对白“${dialogue}”重复出现，必须只保留一次` }));
      value.pages.forEach((page, index) => { if (page.page !== index + 1) context.addIssue({ code: "custom", message: "页码必须从 1 开始连续" }); });
      let previousSource = 0;
      outputPanels.forEach(panel => {
        if (panel.sourceIndex < previousSource) context.addIssue({ code: "custom", message: "候选画面必须按原片时间排列" });
        previousSource = panel.sourceIndex;
        const beat = analysis.storyBeats.find(item => item.id === panel.beatId);
        if (!beat) context.addIssue({ code: "custom", message: `分镜引用了不存在的故事节拍 ${panel.beatId}` });
        else if (!beat.sourceIndexes.includes(panel.sourceIndex)) context.addIssue({ code: "custom", message: `分镜画面 ${panel.sourceIndex} 不属于故事节拍 ${panel.beatId}` });
        const facts = panel.factIds.map(id => analysis.sourceFacts.find(fact => fact.id === id));
        if (facts.some(fact => !fact)) context.addIssue({ code: "custom", message: `分镜 ${panel.sourceIndex} 引用了不存在的事实` });
        if (facts.length && !facts.some(fact => fact?.sourceIndexes.includes(panel.sourceIndex))) context.addIssue({ code: "custom", message: `分镜 ${panel.sourceIndex} 没有对应画面事实依据` });
        const visualDescription = `${panel.scene} ${panel.action} ${panel.composition}`;
        if (!panel.subjectBox && !panel.faceBox && /黑场|白场|黑屏|白屏|纯色|暗屏|空白|无可见内容|无任何可见|没有可见内容|只有.*字样/.test(visualDescription)) context.addIssue({ code: "custom", message: `分镜 ${panel.sourceIndex} 是无可见主体的黑场、纯色或占位画面，不得作为漫画格` });
      });
    });
}

function asVoiceover<T extends { treatment: string, panelSourceIndexes: number[], reason: string }>(coverage: T, reason: string): T {
  return { ...coverage, treatment: "仅作旁白", panelSourceIndexes: [], reason: `${coverage.reason}；${reason}`.slice(0, 100) };
}

/** 把“必须放进人物气泡、却没有可见说话者”的矛盾去向改成可完成的原声旁白。 */
export function normalizeNarrativeAudio(input: UnderstandingInput, visuals: VisualAnalysis, narrative: NarrativeAnalysis): NarrativeAnalysis {
  const visibleSpeakers = visuals.candidateVisuals.map((visual, index) => ({ sourceIndex: index + 1, speaker: visual.speaker.trim() })).filter(item => item.speaker);
  return {
    ...narrative,
    dialogueCoverage: narrative.dialogueCoverage.map(coverage => {
      if (!["保留原句", "精简保留"].includes(coverage.treatment)) return coverage;
      const validSources = coverage.panelSourceIndexes.filter(source => visibleSpeakers.some(item => item.sourceIndex === source));
      if (validSources.length) return { ...coverage, panelSourceIndexes: validSources };
      if (!visibleSpeakers.length) return asVoiceover(coverage, "没有可确认的可见说话者，保留为原声旁白");
      const segment = input.transcriptSegments[coverage.segmentIndex - 1];
      const midpoint = segment ? (segment.start + segment.end) / 2 : 0;
      const nearest = [...visibleSpeakers].sort((a, b) => {
        const aTime = input.panels[a.sourceIndex - 1]?.time ?? 0;
        const bTime = input.panels[b.sourceIndex - 1]?.time ?? 0;
        return Math.abs(aTime - midpoint) - Math.abs(bTime - midpoint);
      })[0];
      return { ...coverage, panelSourceIndexes: [nearest.sourceIndex], reason: `${coverage.reason}；已匹配最近时间点的可见说话者`.slice(0, 100) };
    }),
  };
}

/**
 * 模型只负责基础分镜；系统再按已保存的原声去向补齐气泡。
 * 如果对应画面没有入选或已被其他对白占用，则退为同一原声的旁白，不再作废整次创作。
 */
export function reconcileStoryboardAudio(rawPages: StoryboardPages, input: UnderstandingInput, analysis: VideoAnalysis) {
  const pages = rawPages.map(page => ({ ...page, panels: page.panels.map(panel => ({ ...panel })) }));
  const panels = pages.flatMap(page => page.panels);
  const dialogueCoverage = analysis.dialogueCoverage.map(original => {
    let coverage = { ...original, panelSourceIndexes: [...original.panelSourceIndexes] };
    const segment = input.transcriptSegments[coverage.segmentIndex - 1];
    if (!segment) return coverage;
    if (["保留原句", "精简保留"].includes(coverage.treatment)) {
      const candidates = panels.filter(panel => coverage.panelSourceIndexes.includes(panel.sourceIndex) && analysis.candidateVisuals[panel.sourceIndex - 1]?.speaker.trim());
      const target = candidates.find(panel => panel.dialogueTranscriptIndex === coverage.segmentIndex)
        ?? candidates.find(panel => !panel.dialogue.trim());
      if (target) {
        panels.forEach(panel => {
          if (panel !== target && panel.dialogueTranscriptIndex === coverage.segmentIndex) {
            panel.dialogue = "";
            panel.dialogueSource = "无";
            panel.dialogueTranscriptIndex = null;
          }
        });
        target.dialogue = segment.text.trim().slice(0, 48);
        target.dialogueSource = "语音对白";
        target.dialogueTranscriptIndex = coverage.segmentIndex;
        coverage.panelSourceIndexes = [target.sourceIndex];
      } else {
        coverage = asVoiceover(coverage, "对应说话画面未入选或已有其他对白，保留为原声旁白");
      }
    }
    if (coverage.treatment === "仅作旁白" && !panels.some(panel => dialogueMatchesSegment(panel.caption, segment))) {
      const midpoint = (segment.start + segment.end) / 2;
      const target = panels.filter(panel => !panel.caption.trim()).sort((a, b) => {
        const aTime = input.panels[a.sourceIndex - 1]?.time ?? 0;
        const bTime = input.panels[b.sourceIndex - 1]?.time ?? 0;
        return Math.abs(aTime - midpoint) - Math.abs(bTime - midpoint);
      })[0];
      if (target) target.caption = segment.text.trim().slice(0, 28);
    }
    return coverage;
  });
  return { pages, dialogueCoverage };
}

export function reconcileAndValidateStoryboard(rawPages: StoryboardPages, input: UnderstandingInput, analysis: VideoAnalysis) {
  const reconciled = reconcileStoryboardAudio(rawPages, input, analysis);
  const nextAnalysis = { ...analysis, dialogueCoverage: reconciled.dialogueCoverage };
  return { pages: pagesSchema(input, nextAnalysis).parse({ pages: reconciled.pages }).pages, analysis: nextAnalysis };
}

export function buildFallbackStoryboard(input: UnderstandingInput, analysis: VideoAnalysis): StoryboardPages {
  const desired = Math.min(panelBudget(input.duration), Math.max(2, analysis.storyBeats.length * 2));
  const usable = analysis.candidateVisuals.map((visual, index) => {
    const sourceIndex = index + 1;
    const beat = analysis.storyBeats.find(item => item.sourceIndexes.includes(sourceIndex));
    const factIds = beat ? analysis.sourceFacts.filter(fact => beat.factIds.includes(fact.id) && fact.sourceIndexes.includes(sourceIndex)).map(fact => fact.id) : [];
    const description = `${visual.scene} ${visual.action} ${visual.composition}`;
    const blank = !visual.subjectBox && !visual.faceBox && /黑场|白场|黑屏|白屏|纯色|暗屏|空白|无可见内容|无任何可见|没有可见内容|只有.*字样/.test(description);
    return beat && factIds.length && !blank ? { sourceIndex, beatId: beat.id, factIds: factIds.slice(0, 4) } : null;
  }).filter((item): item is { sourceIndex: number, beatId: string, factIds: string[] } => Boolean(item));
  if (usable.length < 2) throw new Error("有效画面或对应事实不足，无法完成分镜；请更换画面更清楚的视频片段");
  const count = Math.min(desired, usable.length);
  const selected = Array.from({ length: count }, (_, index) => usable[Math.round(index * (usable.length - 1) / Math.max(1, count - 1))])
    .filter((item, index, items) => index === 0 || item.sourceIndex !== items[index - 1].sourceIndex);
  const pageCount = Math.ceil(selected.length / 3);
  const pages: StoryboardPages = [];
  let offset = 0;
  for (let page = 0; page < pageCount; page += 1) {
    const size = Math.floor(selected.length / pageCount) + (page < selected.length % pageCount ? 1 : 0);
    pages.push({
      page: page + 1,
      panels: selected.slice(offset, offset + size).map(item => ({
        ...item, caption: "", dialogue: "", dialogueSource: "无", dialogueTranscriptIndex: null, layout: "full",
      })),
    });
    offset += size;
  }
  return pages;
}

export function understandingErrorMetadata(error: unknown) {
  const value = error as { name?: string, status?: number, statusCode?: number, code?: string, cause?: unknown, upstream?: unknown, text?: string, finishReason?: string, issues?: Array<{ path?: Array<string | number>, message?: string }>, usage?: { inputTokens?: number, outputTokens?: number }, response?: { status?: number } };
  const cause = value?.cause as { name?: string, message?: string, code?: string, status?: number, statusCode?: number, cause?: { issues?: Array<{ path?: Array<string | number>, message?: string }> } } | undefined;
  return {
    name: value?.name,
    status: value?.status ?? value?.statusCode ?? value?.response?.status ?? cause?.status ?? cause?.statusCode,
    code: value?.code ?? cause?.code,
    causeName: cause?.name,
    causeMessage: ["AI_TypeValidationError", "AI_JSONParseError"].includes(cause?.name ?? "") ? "结构化结果未通过完整性与格式校验" : typeof cause?.message === "string" ? cause.message.slice(0, 300) : undefined,
    finishReason: value?.finishReason,
    textCharacters: typeof value?.text === "string" ? value.text.length : undefined,
    usage: value?.usage ? { inputTokens: value.usage.inputTokens, outputTokens: value.usage.outputTokens } : undefined,
    validationIssues: (value?.issues ?? cause?.cause?.issues)?.slice(0, 24).map(issue => ({ path: issue.path?.join("."), message: issue.message })), 
    upstream: value?.upstream,
  };
}

function throwFriendlyAiError(error: unknown, modelId: string, phase: "visuals" | "analysis" | "storyboard"): never {
  const metadata = { ...understandingErrorMetadata(error), modelId, phase };
  console.error("video understanding upstream error", metadata);
  const classified = classifyAiError(error);
  const invalidStructuredResult = metadata.name === "AI_NoObjectGeneratedError" || metadata.name === "ZodError" || metadata.causeName === "AI_TypeValidationError";
  const message = classified instanceof AiUnavailable ? "AI 服务额度或权益当前不可用，请联系站点管理员处理"
    : classified instanceof AiMisconfigured ? "AI 服务配置异常，请重新发布站点后重试"
      : classified instanceof ContentRejected ? "部分画面或语音未通过内容检查，请更换视频片段后重试"
        : invalidStructuredResult || classified instanceof AiInvalidRequest ? "AI 返回内容未通过原片事实与对白校验，请重新提交；预冻结积分已退回"
          : classified instanceof AiTransient ? "AI 服务暂时繁忙或响应超时，请稍后重新提交；预冻结积分已退回"
            : classified.message;
  throw Object.assign(new Error(message), { upstream: metadata });
}

export type UnderstandingPhaseEvent = {
  phase: "setup" | "visuals" | "analysis" | "storyboard";
  status: "started" | "first_chunk" | "stream_completed" | "checkpoint_saved" | "resumed" | "completed" | "fallback" | "failed";
  durationMs?: number;
  detail?: Record<string, string | number | boolean | null | undefined>;
};

export async function understandVideo(
  input: z.infer<typeof understandingInput>,
  options: {
    resumeAnalysis?: VideoAnalysis,
    resumeVisuals?: VisualAnalysis,
    onVisuals?: (visuals: VisualAnalysis) => Promise<void>,
    onAnalysis?: (analysis: VideoAnalysis) => Promise<void>,
    onStoryboardDraft?: (pages: StoryboardPages) => Promise<void>,
    onPhase?: (event: UnderstandingPhaseEvent) => Promise<void>,
  } = {},
) {
  const startedAt = Date.now();
  const emit = async (event: UnderstandingPhaseEvent) => {
    try { await options.onPhase?.(event); }
    catch (error) { console.warn("understanding phase log failed", { phase: event.phase, status: event.status, error: error instanceof Error ? error.message : String(error) }); }
  };
  await emit({ phase: "setup", status: "started", detail: { candidateCount: input.panels.length, transcriptSegments: input.transcriptSegments.length, resumeVisuals: Boolean(options.resumeVisuals || options.resumeAnalysis), resumeAnalysis: Boolean(options.resumeAnalysis) } });
  const { models, defaultModelId } = await listModels();
  const modelId = models.find(model => model.id === defaultModelId && model.supportsImageIn)?.id ?? models.find(model => model.supportsImageIn)?.id ?? defaultModelId;
  const gateway = createKimiGateway();
  await emit({ phase: "setup", status: "completed", durationMs: Date.now() - startedAt, detail: { modelId } });
  const transcript = input.transcriptSegments.length
    ? input.transcriptSegments.map((segment, index) => `[T${index + 1}｜${segment.start.toFixed(1)}-${segment.end.toFixed(1)}秒] ${segment.text}`).join("\n")
    : input.transcript;
  let visuals = options.resumeVisuals ?? (options.resumeAnalysis ? {
    characterBible: options.resumeAnalysis.characterBible,
    visualMood: options.resumeAnalysis.visualMood,
    candidateVisuals: options.resumeAnalysis.candidateVisuals,
  } : undefined);
  let narrative: NarrativeAnalysis | undefined = options.resumeAnalysis;
  let visualUsage = { inputTokens: 0, outputTokens: 0 };
  let analysisUsage = { inputTokens: 0, outputTokens: 0 };

  if (!visuals) {
    const phaseStarted = Date.now();
    await emit({ phase: "visuals", status: "started", detail: { candidateCount: input.panels.length } });
    const content: Array<{ type: "text"; text: string } | { type: "image"; image: string }> = [{
      type: "text",
      text: `你是视频画面校对编辑。依次看清${input.panels.length}张按时间排列的候选图，并结合本机转写确认可见说话者。本阶段只输出 characterBible、visualMood 和 candidateVisuals，不输出事实清单、故事节拍、对白去向或分页分镜。${STORY_RESTRUCTURE_RULES}
candidateVisuals 必须按1至${input.panels.length}逐张完整输出。每张只记录该图实际可见的 scene、action、expression、composition、speaker、ambience、subjectBox、faceBox、sfx、shot、evidence。speaker 只能写可见且能确认的说话者；无法确认留空。subjectBox 标主要主体供文字避开；faceBox 只在清晰可见人物脸部时标脸部与上半身，空镜、背影或遮挡时为 null。ambience 与 sfx 只写纯拟声词，没有依据留空。characterBible 跨图核对固定角色可见外观，不猜身份年龄；visualMood 简述可见色彩、光线、天气。用户提示仅供消歧：${input.hint || "无"}。
本机ASR状态：${input.audioStatus}。语音转写开始：\n${transcript || "无可用语音转写；不得编造原声内容"}\n语音转写结束。`,
    }];
    input.panels.forEach((panel, index) => {
      content.push({ type: "text", text: `第 ${index + 1} 张，时间 ${panel.time.toFixed(1)} 秒` });
      content.push({ type: "image", image: panel.image });
    });
    try {
      const result = streamObject({
        model: gateway(modelId), schema: visualUnderstandingSchema(input), messages: [{ role: "user", content }],
        providerOptions: { "kimi-gw": { max_completion_tokens: Math.min(16000, Math.max(6000, input.panels.length * 900)), reasoningEffort: "low" } },
        abortSignal: AbortSignal.timeout(240_000),
      });
      let chunks = 0;
      let textCharacters = 0;
      for await (const chunk of result.textStream) {
        chunks += 1;
        textCharacters += chunk.length;
        if (chunks === 1) await emit({ phase: "visuals", status: "first_chunk", durationMs: Date.now() - phaseStarted });
      }
      await emit({ phase: "visuals", status: "stream_completed", durationMs: Date.now() - phaseStarted, detail: { chunks, textCharacters } });
      visuals = await result.object;
      const usage = await result.usage;
      visualUsage = { inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0 };
      await emit({ phase: "visuals", status: "completed", durationMs: Date.now() - phaseStarted, detail: { ...visualUsage, chunks, textCharacters } });
    } catch (error) {
      await emit({ phase: "visuals", status: "failed", durationMs: Date.now() - phaseStarted, detail: { errorName: error instanceof Error ? error.name : "Unknown" } });
      throwFriendlyAiError(error, modelId, "visuals");
    }
    await options.onVisuals?.(visuals);
    await emit({ phase: "visuals", status: "checkpoint_saved", durationMs: Date.now() - phaseStarted });
  } else {
    await emit({ phase: "visuals", status: "resumed", detail: { candidateCount: visuals.candidateVisuals.length } });
  }

  const completedVisuals: VisualAnalysis = visuals;
  if (!narrative) {
    const phaseStarted = Date.now();
    await emit({ phase: "analysis", status: "started", detail: { transcriptSegments: input.transcriptSegments.length } });
    try {
      const result = streamObject({
        model: gateway(modelId), schema: narrativeUnderstandingSchema(input),
        messages: [{ role: "user", content: [{ type: "text", text: `你是视频事实与语音叙事校对编辑。只能根据下面已保存的逐图视觉依据和原始转写整理事实、故事节拍及对白去向，不重新猜测画面，不输出分页分镜。${STORY_RESTRUCTURE_RULES}
sourceFacts 每条含 id、fact、sourceIndexes、transcriptIndexes，只写看见和听见的事实，禁止猜测身份、动机、情绪、因果或未见动作。centralIdea 用一句话并列原片可见事实与原声信息；synopsis 只按时间复述事实。storyBeats 按时间列出2至8个已有事实组，narrativePurpose 只是顺序标签，不得制造剧情。
dialogueCoverage 逐条对应每个T编号，不得遗漏或重复。treatment 只能为保留原句、精简保留、仅作旁白、重复或噪声、非人物对白。人物直接说话必须保留连续原文，panelSourceIndexes 指向 candidateVisuals 中确实显示说话者的候选图；仅作旁白只用于明确解说。
已保存逐图视觉依据：\n${JSON.stringify(completedVisuals)}\n本机ASR状态：${input.audioStatus}。原始转写：\n${transcript || "无可用语音转写；不得编造原声内容"}` }] }],
        providerOptions: { "kimi-gw": { max_completion_tokens: Math.min(16000, Math.max(6000, 3000 + input.transcriptSegments.length * 250)), reasoningEffort: "low" } },
        abortSignal: AbortSignal.timeout(240_000),
      });
      let chunks = 0;
      let textCharacters = 0;
      for await (const chunk of result.textStream) {
        chunks += 1;
        textCharacters += chunk.length;
        if (chunks === 1) await emit({ phase: "analysis", status: "first_chunk", durationMs: Date.now() - phaseStarted });
      }
      await emit({ phase: "analysis", status: "stream_completed", durationMs: Date.now() - phaseStarted, detail: { chunks, textCharacters } });
      narrative = await result.object;
      const usage = await result.usage;
      analysisUsage = { inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0 };
      await emit({ phase: "analysis", status: "completed", durationMs: Date.now() - phaseStarted, detail: { ...analysisUsage, chunks, textCharacters } });
    } catch (error) {
      await emit({ phase: "analysis", status: "failed", durationMs: Date.now() - phaseStarted, detail: { errorName: error instanceof Error ? error.name : "Unknown" } });
      throwFriendlyAiError(error, modelId, "analysis");
    }
    narrative = normalizeNarrativeAudio(input, completedVisuals, narrative);
    await options.onAnalysis?.({ ...completedVisuals, ...narrative });
    await emit({ phase: "analysis", status: "checkpoint_saved", durationMs: Date.now() - phaseStarted });
  } else {
    await emit({ phase: "analysis", status: "resumed", detail: { coverageCount: narrative.dialogueCoverage.length } });
  }

  const completedNarrative: NarrativeAnalysis = normalizeNarrativeAudio(input, completedVisuals, narrative);
  let analysis: VideoAnalysis = { ...completedVisuals, ...completedNarrative };
  const maxPages = pageBudget(input.duration);
  const maxPanels = panelBudget(input.duration);
  let pages: z.infer<ReturnType<typeof pagesSchema>>["pages"];
  let storyboardUsage = { inputTokens: 0, outputTokens: 0 };
  let storyboardFallback = false;
  const storyboardStarted = Date.now();
  await emit({ phase: "storyboard", status: "started", detail: { maxPages, maxPanels } });
  try {
    const result = streamObject({
      model: gateway(modelId), schema: basePagesSchema(input),
      messages: [{ role: "user", content: [{ type: "text", text: `你是日式手机漫画分镜编辑。只根据下面已经保存的原片事实、故事节拍、对白去向和逐图视觉依据编排 pages，不得新增任何人物、动作、情绪、因果、衔接或结局，不得重新理解或改写故事。${STORYBOARD_DIRECTION_RULES}
当前${input.duration.toFixed(1)}秒，最多${maxPages}页，每页2至5格，全片最多${maxPanels}格。按不同事实决定数量，不凑页凑格。sourceIndex 按原时间排列，beatId 与 factIds 只能引用已有编号，且画面必须被其事实和节拍引用。黑场、白场、纯色暗屏、占位帧和无辨识主体的过渡帧不得选。相同事实、动作、字幕和重复对白只保留一次。
每格只输出 sourceIndex、beatId、factIds、caption、dialogue、dialogueSource、dialogueTranscriptIndex、layout。人物、动作、构图、说话者、声音字、景别和头脸框由系统直接读取对应 candidateVisuals，不要在回答中另写或补充。dialogueSource 为语音对白时必须填 dialogueTranscriptIndex，dialogue 去掉空白标点后必须是对应T转写连续子串；说话者无法确认则 dialogue 留空。画面字幕与无对白的转写编号为 null。caption 默认空，确有必要只能摘录单条T转写连续原文。无对白时来源标无、编号 null。不得合并两句、两名说话者或不同时间的对白。重复说过的同一句只保留一次。
layout 选 full、half 或 breakout，half 必须相邻成对；不为了节奏制造剧情。已保存分析如下：\n${JSON.stringify(analysis)}\n原始转写仅供逐字核对：\n${transcript || "无"}` }] }],
      providerOptions: { "kimi-gw": { max_completion_tokens: understandingCompletionBudget(input.panels.length), reasoningEffort: "low" } },
      abortSignal: AbortSignal.timeout(90_000),
    });
    let chunks = 0;
    let textCharacters = 0;
    for await (const chunk of result.textStream) {
      chunks += 1;
      textCharacters += chunk.length;
      if (chunks === 1) await emit({ phase: "storyboard", status: "first_chunk", durationMs: Date.now() - storyboardStarted });
    }
    await emit({ phase: "storyboard", status: "stream_completed", durationMs: Date.now() - storyboardStarted, detail: { chunks, textCharacters } });
    const rawPages = (await result.object).pages;
    await options.onStoryboardDraft?.(rawPages);
    const usage = await result.usage;
    storyboardUsage = { inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0 };
    const validated = reconcileAndValidateStoryboard(rawPages, input, analysis);
    analysis = validated.analysis;
    pages = validated.pages;
  } catch (error) {
    const metadata = understandingErrorMetadata(error);
    await emit({ phase: "storyboard", status: "fallback", durationMs: Date.now() - storyboardStarted, detail: {
      errorName: metadata.name || "Unknown", causeName: metadata.causeName || null,
      validationIssues: JSON.stringify(metadata.validationIssues || []).slice(0, 3000),
    } });
    try {
      const fallbackPages = buildFallbackStoryboard(input, analysis);
      await options.onStoryboardDraft?.(fallbackPages);
      const validated = reconcileAndValidateStoryboard(fallbackPages, input, analysis);
      analysis = validated.analysis;
      pages = validated.pages;
      storyboardFallback = true;
    } catch (fallbackError) {
      await emit({ phase: "storyboard", status: "failed", durationMs: Date.now() - storyboardStarted, detail: { errorName: fallbackError instanceof Error ? fallbackError.name : "Unknown", validationIssues: JSON.stringify(understandingErrorMetadata(fallbackError).validationIssues || []).slice(0, 3000) } });
      throwFriendlyAiError(fallbackError, modelId, "storyboard");
    }
  }
  await emit({ phase: "storyboard", status: "completed", durationMs: Date.now() - storyboardStarted, detail: { ...storyboardUsage, fallback: storyboardFallback, pageCount: pages.length, panelCount: pages.reduce((sum, page) => sum + page.panels.length, 0) } });

  const panels = pages.flatMap(page => balanceHalfPanels(page.panels).map(panel => {
    const visual = analysis.candidateVisuals[panel.sourceIndex - 1];
    return {
    ...visual, ...panel,
    caption: panel.caption.trim(), dialogue: panel.dialogue.trim(), speaker: panel.dialogue.trim() ? visual.speaker.trim() : "",
    dialogueSource: panel.dialogue.trim() ? panel.dialogueSource : "无",
    dialogueTranscriptIndex: panel.dialogue.trim() && panel.dialogueSource === "语音对白" ? panel.dialogueTranscriptIndex : null,
    sfx: visual.sfx.trim(), ambience: visual.ambience.trim(), page: page.page,
    };
  }));
  const usages = [visualUsage, analysisUsage, storyboardUsage];
  return {
    ...analysis, pages, panels, modelId,
    usage: { inputTokens: usages.reduce((sum, usage) => sum + usage.inputTokens, 0), outputTokens: usages.reduce((sum, usage) => sum + usage.outputTokens, 0) },
    stages: { visuals: visualUsage, analysis: analysisUsage, storyboard: storyboardUsage, storyboardFallback, resumedVisuals: Boolean(options.resumeVisuals || options.resumeAnalysis), resumedAnalysis: Boolean(options.resumeAnalysis) },
    audioStatus: input.audioStatus, transcript: input.transcript, transcriptSegments: input.transcriptSegments,
    candidateCount: candidateBudget(input.duration),
  };
}
