import { z } from "zod";
import { streamObject } from "ai";
import { balanceHalfPanels, pageBudget, panelBudget, recommendedSfx } from "../contracts/comic-rules";
import { normalizeGeneratedStoryTitle, storyTitleFromEvidence, visualFactCaption } from "../contracts/story";
import { createKimiGateway, listModels, classifyAiError, AiUnavailable, AiMisconfigured, ContentRejected, AiInvalidRequest, AiTransient } from "./ai/ai-client";
import { STORY_RESTRUCTURE_RULES, STORYBOARD_DIRECTION_RULES, SOURCE_POLICY } from "./narrative-skills";
import { cueDistance, cueKind, nearCue, sourceExcerpt } from "../contracts/narration";
import { dialogueAssignmentIssues, dialogueMatchesSegment, normalizeDialogue, repeatedDialogue } from "./dialogue-fidelity";
import { buildEventTimeline } from "./event-timeline";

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
  duration: z.number().positive().max(180.5),
  hint: z.string().max(500),
  panels: z.array(z.object({ time: z.number(), image: z.string().max(1500000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/) })).min(2).max(30),
  transcript: z.string().max(16000).default(""),
  transcriptSegments: z.array(z.object({ start: z.number().min(0), end: z.number().min(0), text: z.string().max(500) })).max(180).default([]),
  audioStatus: z.enum(["recognized", "no_audio", "unavailable"]).default("no_audio"),
  transcriptSource: z.enum(["subtitles", "asr"]).optional(),
}).superRefine((input, ctx) => {
  input.panels.forEach((panel, i) => {
    if (panel.time < 0 || panel.time > input.duration || i > 0 && input.panels[i - 1].time >= panel.time) {
      ctx.addIssue({ code: "custom", path: ["panels", i], message: "候选时间必须在视频内且严格递增" });
    }
  });
  if (input.audioStatus !== "recognized" && (input.transcriptSegments.length || input.transcript.trim())) {
    ctx.addIssue({ code: "custom", message: "无可用语音时不能提供转写" });
  }
  input.transcriptSegments.forEach((segment, i) => {
    if (!segment.text.trim() || segment.start >= segment.end || segment.start >= input.duration || segment.end > input.duration + .5 ||
        (i > 0 && segment.start < input.transcriptSegments[i - 1].start)) {
      ctx.addIssue({ code: "custom", path: ["transcriptSegments", i], message: "转写时间无效或超出视频范围" });
    }
  });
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
      subtitle: z.string().max(120),
      speechEvidence: z.enum(["口型清晰", "字幕署名", "不确定"]),
      speakerSegmentIndex: z.number().int().min(1).max(180).nullable(),
      actionPhase: z.enum(["准备", "动作", "反应", "结果", "静态"]),
      ambience: z.string().max(6),
      subjectBox: boxSchema,
      faceBox: boxSchema,
      keyObjectBox: boxSchema.optional(),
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
    })).min(1).max(8),
    dialogueCoverage: z.array(z.object({
      segmentIndex: z.number().int().min(1).max(input.transcriptSegments.length || 1),
      treatment: z.enum(["保留原句", "精简保留", "仅作旁白", "重复或噪声", "非人物对白"]),
      panelSourceIndexes: z.array(z.number().int().min(1).max(candidateCount)).max(4),
      reason: z.string().max(100),
    })).max(input.transcriptSegments.length),
  }).transform(value => {
    // 上游偶尔返回无证据事实；只能删除，不能替它补证据或放宽事实约束。
    const sourceFacts = value.sourceFacts.map(fact => ({
      ...fact,
      transcriptIndexes: fact.transcriptIndexes.filter(index => {
        const cue = input.transcriptSegments[index - 1];
        return cue && (!fact.sourceIndexes.length || fact.sourceIndexes.some(source => nearCue(input.panels[source - 1].time, cue)));
      }),
    })).filter(fact => fact.sourceIndexes.length > 0 || fact.transcriptIndexes.length > 0);
    const factIds = new Set(sourceFacts.map(fact => fact.id));
    const storyBeats = value.storyBeats.map(beat => ({
      ...beat,
      factIds: beat.factIds.filter(id => factIds.has(id)),
      sourceIndexes: beat.sourceIndexes.filter(index => sourceFacts.some(fact => beat.factIds.includes(fact.id) && fact.sourceIndexes.includes(index))),
    })).filter(beat => beat.factIds.length && beat.sourceIndexes.length);
    const title = normalizeGeneratedStoryTitle(value.title, [value.centralIdea, ...storyBeats.map(beat => beat.summary), ...sourceFacts.map(fact => fact.fact)]);
    return { ...value, sourceFacts, storyBeats, title };
  }).superRefine((value, context) => {
    if (!value.sourceFacts.length) context.addIssue({ code: "custom", message: "没有任何带画面或原声依据的事实" });
    if (!value.storyBeats.length) context.addIssue({ code: "custom", message: "没有带依据的故事节拍" });
    const factIds = new Set(value.sourceFacts.map(fact => fact.id));
    if (factIds.size !== value.sourceFacts.length) context.addIssue({ code: "custom", message: "事实编号不能重复" });
    value.storyBeats.forEach(beat => beat.factIds.forEach(id => {
      if (!factIds.has(id)) context.addIssue({ code: "custom", message: `节拍 ${beat.id} 引用了不存在的事实 ${id}` });
    }));
    const beatIds = new Set(value.storyBeats.map(beat => beat.id));
    if (beatIds.size !== value.storyBeats.length) context.addIssue({ code: "custom", message: "故事节拍编号不能重复" });
    if (value.storyBeats.length > 1 && (value.storyBeats[0]?.narrativePurpose !== "建立" || value.storyBeats.at(-1)?.narrativePurpose !== "收束")) context.addIssue({ code: "custom", message: "多节拍故事必须有建立与收束" });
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
type StoryboardPanel = StoryboardPages[number]["panels"][number];

function hasSpeaker(visual: VisualAnalysis["candidateVisuals"][number] | undefined) {
  if (!visual?.speaker.trim() || /^(无|未知|不详|无法确认|不确定|画外音|旁白|unknown|null|none)$/i.test(visual.speaker.trim())) return false;
  // 兼容旧版已保存的视觉批。新版必须同时有说话迹象与可避让的说话者锚点。
  return visual.speechEvidence === undefined ||
    (visual.speechEvidence !== "不确定" && Boolean(visual.faceBox || visual.subjectBox));
}

function speakerMatchesCue(input: UnderstandingInput, visuals: VisualAnalysis, source: number, segmentIndex: number) {
  const segment = input.transcriptSegments[segmentIndex - 1];
  const visual = visuals.candidateVisuals[source - 1];
  if (!segment || !hasSpeaker(visual) || cueKind(segment.text) !== "speech") return false;
  return nearCue(input.panels[source - 1]?.time, segment) &&
    (visual.speakerSegmentIndex === undefined || visual.speakerSegmentIndex === segmentIndex);
}

function subtitleMatches(dialogue: string, visual: VisualAnalysis["candidateVisuals"][number]) {
  return Boolean(visual?.subtitle && normalizeDialogue(dialogue) && normalizeDialogue(visual.subtitle).includes(normalizeDialogue(dialogue)));
}

function speechCaptionIndex(panel: StoryboardPanel, analysis: VideoAnalysis, input: UnderstandingInput) {
  return analysis.dialogueCoverage.find(item => item.treatment === "仅作旁白" && item.panelSourceIndexes.includes(panel.sourceIndex)
    && dialogueMatchesSegment(panel.caption, input.transcriptSegments[item.segmentIndex - 1]))?.segmentIndex;
}

function captionMatchesVisualFact(caption: string, panel: StoryboardPanel, analysis: VideoAnalysis) {
  const needle = normalizeDialogue(caption);
  if (!needle) return true;
  const visual = analysis.candidateVisuals[panel.sourceIndex - 1];
  const facts = panel.factIds.map(id => analysis.sourceFacts.find(fact => fact.id === id))
    .filter(fact => fact?.sourceIndexes.includes(panel.sourceIndex));
  return facts.some(fact => normalizeDialogue(fact?.fact ?? "").includes(needle))
    || normalizeDialogue(visual?.action ?? "").includes(needle);
}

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
        if (facts.some(fact => !fact?.sourceIndexes.includes(panel.sourceIndex) || !beat?.factIds.includes(fact.id))) context.addIssue({ code: "custom", message: `分镜 ${panel.sourceIndex} 没有对应画面事实依据` });
        const visual = analysis.candidateVisuals[panel.sourceIndex - 1];
        if (panel.dialogue.trim() && panel.dialogueSource === "无") context.addIssue({ code: "custom", message: "对白缺少来源" });
        if (panel.dialogueSource === "画面字幕" && (!hasSpeaker(visual) || !subtitleMatches(panel.dialogue, visual))) {
          context.addIssue({ code: "custom", message: "画面字幕缺少同帧原文或可见说话者" });
        }
        if (panel.caption.trim() && !speechCaptionIndex(panel, analysis, input) && !subtitleMatches(panel.caption, visual) && !captionMatchesVisualFact(panel.caption, panel, analysis)) {
          context.addIssue({ code: "custom", message: "旁白不是单条原声或对应画面事实的连续原文" });
        }
        const visualDescription = `${panel.scene} ${panel.action} ${panel.composition}`;
        if (!panel.subjectBox && !panel.faceBox && /黑场|白场|黑屏|白屏|纯色|暗屏|空白|无可见内容|无任何可见|没有可见内容|只有.*字样/.test(visualDescription)) context.addIssue({ code: "custom", message: `分镜 ${panel.sourceIndex} 是无可见主体的黑场、纯色或占位画面，不得作为漫画格` });
      });
    });
}

function asVoiceover<T extends { treatment: string, panelSourceIndexes: number[], reason: string }>(coverage: T, reason: string): T {
  return { ...coverage, treatment: "仅作旁白", panelSourceIndexes: [], reason: `${coverage.reason}；${reason}`.slice(0, 100) };
}

/** 只从已引用、同一时刻且有说话证据的画面选一个。禁止改配给时间较近的陌生人。 */
export function normalizeNarrativeAudio(input: UnderstandingInput, visuals: VisualAnalysis, narrative: NarrativeAnalysis): NarrativeAnalysis {
  const seen = new Set<string>();
  return {
    ...narrative,
    dialogueCoverage: [...narrative.dialogueCoverage].sort((a, b) => a.segmentIndex - b.segmentIndex).map(coverage => {
      const cue = input.transcriptSegments[coverage.segmentIndex - 1];
      if (!cue || coverage.treatment === "重复或噪声" || coverage.treatment === "非人物对白") return { ...coverage, panelSourceIndexes: [] };
      const key = normalizeDialogue(cue.text);
      if (seen.has(key) || cueKind(cue.text) === "noise") {
        return { ...coverage, treatment: "重复或噪声", panelSourceIndexes: [], reason: "重复原句或明确的音效标记" };
      }
      seen.add(key);
      if (coverage.treatment === "仅作旁白") return { ...coverage, panelSourceIndexes: [] };
      const validSources = coverage.panelSourceIndexes.filter(source => speakerMatchesCue(input, visuals, source, coverage.segmentIndex));
      const speakers = new Set(validSources.map(index => visuals.candidateVisuals[index - 1].speaker.trim()));
      if (speakers.size !== 1) return asVoiceover(coverage, "缺少同一时刻唯一可确认的说话者");
      const nearest = validSources.sort((a, b) => cueDistance(input.panels[a - 1].time, cue) - cueDistance(input.panels[b - 1].time, cue))[0];
      return { ...coverage, panelSourceIndexes: [nearest] };
    }),
  };
}

/** 模型选择镜头和节奏，最终文字重新对齐已保存的原始证据。 */
export function reconcileStoryboardAudio(rawPages: StoryboardPages, input: UnderstandingInput, analysis: VideoAnalysis) {
  const pages = rawPages.map(page => ({ ...page, panels: page.panels.map(panel => ({ ...panel })) }));
  const panels = pages.flatMap(page => page.panels);
  const seen = new Set<string>();
  const reserved = new Set<StoryboardPanel>();
  const coverage = normalizeNarrativeAudio(input, analysis, analysis).dialogueCoverage;
  for (const panel of panels) {
    // 所有原声对白和旁白按时间码重新绑定，防止模型串人、跨格重复或误用噪声。
    if (panel.dialogueSource === "语音对白") {
      panel.dialogue = "";
      panel.dialogueSource = "无";
      panel.dialogueTranscriptIndex = null;
    }
    if (input.transcriptSegments.some(segment => dialogueMatchesSegment(panel.caption, segment))) panel.caption = "";
  }

  let lastSource = 0;
  const dialogueCoverage = coverage.map(item => {
    const segment = input.transcriptSegments[item.segmentIndex - 1];
    if (!segment || item.treatment === "重复或噪声" || item.treatment === "非人物对白") return item;
    let entry = item;
    if (entry.treatment !== "仅作旁白") {
      const target = panels.find(panel => panel.sourceIndex >= lastSource && entry.panelSourceIndexes.includes(panel.sourceIndex) && !panel.dialogue.trim());
      if (target) {
        const excerpt = sourceExcerpt(segment.text, 48);
        const key = normalizeDialogue(excerpt);
        if (!seen.has(key)) {
          target.dialogue = excerpt;
          target.dialogueSource = "语音对白";
          target.dialogueTranscriptIndex = entry.segmentIndex;
          seen.add(key);
          lastSource = target.sourceIndex;
          return { ...entry, treatment: excerpt === segment.text.trim() ? "保留原句" as const : "精简保留" as const };
        }
      }
      entry = asVoiceover(entry, "对应画面未入选或已有对白");
    }
    const targets = panels.filter(panel => panel.sourceIndex >= lastSource && !reserved.has(panel) &&
      nearCue(input.panels[panel.sourceIndex - 1].time, segment));
    const target = targets.sort((a, b) => {
      const aDiff = cueDistance(input.panels[a.sourceIndex - 1].time, segment);
      const bDiff = cueDistance(input.panels[b.sourceIndex - 1].time, segment);
      return aDiff - bDiff || Number(Boolean(a.caption.trim())) - Number(Boolean(b.caption.trim()));
    })[0];
    const text = sourceExcerpt(segment.text, 28);
    if (!target || seen.has(normalizeDialogue(text))) return { ...entry, panelSourceIndexes: [], reason: "同期画面未入选、已占用或原句重复，未排入漫画" };
    target.caption = text;
    reserved.add(target);
    seen.add(normalizeDialogue(text));
    lastSource = target.sourceIndex;
    return { ...entry, panelSourceIndexes: [target.sourceIndex] };
  });
  panels.forEach(panel => {
    const visual = analysis.candidateVisuals[panel.sourceIndex - 1];
    const subtitle = visual?.subtitle?.trim();
    if (subtitle && !panel.dialogue && !seen.has(normalizeDialogue(subtitle)) &&
        !input.transcriptSegments.some(segment => dialogueMatchesSegment(subtitle, segment))) {
      if (hasSpeaker(visual) && visual.speechEvidence === "字幕署名") {
        panel.dialogue = sourceExcerpt(subtitle, 48);
        panel.dialogueSource = "画面字幕";
        panel.dialogueTranscriptIndex = null;
      } else if (!reserved.has(panel)) {
        panel.caption = sourceExcerpt(subtitle, 28);
      }
      seen.add(normalizeDialogue(subtitle));
    }
    if (!panel.caption.trim()) panel.caption = visualFactCaption(panel, analysis);
    if (!reserved.has(panel) && !panel.dialogue && panel.caption && !normalizeDialogue(panel.caption)) panel.caption = "";
    if (panel.dialogue && normalizeDialogue(panel.caption) === normalizeDialogue(panel.dialogue)) panel.caption = "";
  });
  return { pages, dialogueCoverage };
}

export function reconcileAndValidateStoryboard(rawPages: StoryboardPages, input: UnderstandingInput, analysis: VideoAnalysis) {
  const reconciled = reconcileStoryboardAudio(rawPages, input, analysis);
  const nextAnalysis = { ...analysis, dialogueCoverage: reconciled.dialogueCoverage };
  return { pages: pagesSchema(input, nextAnalysis).parse({ pages: reconciled.pages }).pages, analysis: nextAnalysis };
}

export function buildFallbackStoryboard(input: UnderstandingInput, analysis: VideoAnalysis): StoryboardPages {

  const usable = analysis.candidateVisuals.map((visual, index) => {
    const sourceIndex = index + 1;
    const beat = analysis.storyBeats.find(item => item.sourceIndexes.includes(sourceIndex));
    const factIds = beat ? analysis.sourceFacts.filter(fact => beat.factIds.includes(fact.id) && fact.sourceIndexes.includes(sourceIndex)).map(fact => fact.id) : [];
    const description = `${visual.scene} ${visual.action} ${visual.composition}`;
    const blank = !visual.subjectBox && !visual.faceBox && /黑场|白场|黑屏|白屏|纯色|暗屏|空白|无可见内容|无任何可见|没有可见内容|只有.*字样/.test(description);
    return beat && factIds.length && !blank ? { sourceIndex, beatId: beat.id, factIds: factIds.slice(0, 4) } : null;
  }).filter((item): item is { sourceIndex: number, beatId: string, factIds: string[] } => Boolean(item));
  if (usable.length < 2) throw new Error("有效画面或对应事实不足，无法完成分镜；请更换画面更清楚的视频片段");
  // 优先建立、收束、同期原声及不同故事节拍，余量留给动作和反应。
  const picked = new Set<number>([usable[0].sourceIndex, usable[usable.length - 1].sourceIndex]);
  const limit = Math.min(usable.length, panelBudget(input.duration));
  const priority = (source: number) => {
    const visual = analysis.candidateVisuals[source - 1];
    if (visual.actionPhase === "反应" || visual.actionPhase === "结果") return 3;
    if (visual.actionPhase === "动作") return 2;
    return visual.faceBox || visual.keyObjectBox ? 1 : 0;
  };
  for (const item of analysis.dialogueCoverage ?? []) {
    if (item.treatment === "重复或噪声" || item.treatment === "非人物对白" || picked.size >= limit) continue;
    const cue = input.transcriptSegments[item.segmentIndex - 1];
    if (!cue) continue;
    const best = usable.filter(candidate => nearCue(input.panels[candidate.sourceIndex - 1].time, cue))
      .sort((a, b) => Number(item.panelSourceIndexes.includes(b.sourceIndex)) - Number(item.panelSourceIndexes.includes(a.sourceIndex)) ||
        cueDistance(input.panels[a.sourceIndex - 1].time, cue) - cueDistance(input.panels[b.sourceIndex - 1].time, cue))[0];
    if (best) picked.add(best.sourceIndex);
  }
  for (const beat of analysis.storyBeats) {
    if (picked.size >= limit || beat.sourceIndexes.some(index => picked.has(index))) continue;
    const best = usable.filter(item => item.beatId === beat.id).sort((a, b) => priority(b.sourceIndex) - priority(a.sourceIndex))[0];
    if (best) picked.add(best.sourceIndex);
  }
  const desired = Math.min(limit, Math.max(2, analysis.storyBeats.length * 2));
  const distance = (index: number) => Math.min(...[...picked].map(other => Math.abs(index - other)));
  while (picked.size < desired) {
    const best = usable.filter(item => !picked.has(item.sourceIndex)).sort((a, b) => distance(b.sourceIndex) - distance(a.sourceIndex) ||
      priority(b.sourceIndex) - priority(a.sourceIndex))[0];
    if (!best) break;
    picked.add(best.sourceIndex);
  }
  const selected = usable.filter(item => picked.has(item.sourceIndex));
  const pageCount = Math.min(pageBudget(input.duration), Math.ceil(selected.length / 3));
  const pages: StoryboardPages = [];
  let offset = 0;
  for (let page = 0; page < pageCount; page += 1) {
    const size = Math.floor(selected.length / pageCount) + (page < selected.length % pageCount ? 1 : 0);
    pages.push({
      page: page + 1,
      panels: selected.slice(offset, offset + size).map(item => ({
        ...item, caption: "", dialogue: "", dialogueSource: "无", dialogueTranscriptIndex: null,
        layout: priority(item.sourceIndex) >= 3 ? "breakout" : "full",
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

function throwFriendlyAiError(error: unknown, modelId: string, phase: "setup" | "visuals" | "analysis" | "storyboard"): never {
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
  status: "started" | "first_chunk" | "stream_completed" | "checkpoint_saved" | "resumed" | "completed" | "fallback" | "failed" | "suspension_detected";
  durationMs?: number;
  detail?: Record<string, string | number | boolean | null | undefined>;
};

export function buildVisualOnlyNarrative(input: UnderstandingInput, visuals: VisualAnalysis): NarrativeAnalysis {
  const sourceFacts = visuals.candidateVisuals.map((visual, index) => ({
    id: `V${index + 1}`,
    fact: (visual.action.trim() || visual.scene.trim()).slice(0, 120),
    sourceIndexes: [index + 1],
    transcriptIndexes: [],
  })).filter(fact => fact.fact)
  const groupCount = Math.min(8, sourceFacts.length, Math.max(2, Math.ceil(sourceFacts.length / 4)));
  const groups = Array.from({ length: groupCount }, (_, index) => sourceFacts.slice(
    Math.floor(index * sourceFacts.length / groupCount), Math.floor((index + 1) * sourceFacts.length / groupCount),
  ));
  const storyBeats = groups.map((group, index) => ({
    id: `VB${index + 1}`,
    summary: sourceExcerpt(group.map(fact => fact.fact).join("；"), 100),
    narrativePurpose: index === 0 ? "建立" as const : index === groupCount - 1 ? "收束" as const : "推进" as const,
    factIds: group.map(fact => fact.id),
    sourceIndexes: group.flatMap(fact => fact.sourceIndexes),
  }));
  const dialogueCoverage = input.transcriptSegments.map((_, index) => {
    const segmentIndex = index + 1;
    const sources = visuals.candidateVisuals.map((_, i) => i + 1).filter(source => speakerMatchesCue(input, visuals, source, segmentIndex));
    if (!sources.length || new Set(sources.map(source => visuals.candidateVisuals[source - 1].speaker)).size > 1) {
      return { segmentIndex, treatment: "仅作旁白" as const, panelSourceIndexes: [], reason: "同期说话者无法确认" };
    }
    return { segmentIndex, treatment: "保留原句" as const, panelSourceIndexes: sources, reason: "同期画面有唯一可确认的说话者" };
  });
  const synopsis = sourceFacts.map(fact => fact.fact).join("；").slice(0, 240)
  const centralIdea = sourceFacts.slice(0, 2).map(fact => fact.fact).join("；").slice(0, 100) || "原片可见画面"
  return {
    sourceFacts,
    centralIdea,
    title: storyTitleFromEvidence([centralIdea, ...storyBeats.map(beat => beat.summary), ...sourceFacts.map(fact => fact.fact)]),
    synopsis: synopsis || "按原片时间排列可见画面",
    storyBeats,
    dialogueCoverage,
  }
}

export type StreamTimeoutOptions = {
  resumeGraceMs?: number,
  suspensionThresholdMs?: number,
  onSuspension?: (overdueMs: number) => Promise<void>,
};

export async function consumeTextStreamWithTimeout(
  stream: AsyncIterable<string>,
  idleTimeoutMs: number,
  onChunk?: (chunk: string, count: number) => Promise<void>,
  options: StreamTimeoutOptions = {},
) {
  const iterator = stream[Symbol.asyncIterator]()
  let chunks = 0
  let textCharacters = 0
  while (true) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const nextResult = iterator.next()
      const timeout = new Promise<never>((_, reject) => {
        let graceUsed = false
        const arm = (delay: number) => {
          const expectedAt = Date.now() + delay
          timer = setTimeout(() => {
            const overdueMs = Math.max(0, Date.now() - expectedAt)
            const suspensionThreshold = options.suspensionThresholdMs ?? Math.max(5000, idleTimeoutMs / 2)
            if (!graceUsed && overdueMs >= suspensionThreshold) {
              graceUsed = true
              if (options.onSuspension) void Promise.resolve().then(() => options.onSuspension?.(overdueMs)).catch(() => undefined)
              timer = setTimeout(() => reject(Object.assign(new Error(`AI 文本流休眠恢复后 ${options.resumeGraceMs ?? 15_000}ms 仍无新内容`), {
                name: "AI_STREAM_IDLE_TIMEOUT", code: "AI_STREAM_IDLE_AFTER_SUSPENSION", suspensionOverdueMs: Math.round(overdueMs),
              })), options.resumeGraceMs ?? 15_000)
            } else {
              reject(Object.assign(new Error(`AI 文本流 ${idleTimeoutMs}ms 无新内容`), { name: "AI_STREAM_IDLE_TIMEOUT" }))
            }
          }, delay)
        }
        arm(idleTimeoutMs)
      })
      const next = await Promise.race([nextResult, timeout])
      if (next.done) break
      chunks += 1
      textCharacters += next.value.length
      await onChunk?.(next.value, chunks)
    } catch (error) {
      void iterator.return?.().catch(() => undefined)
      throw error
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  return { chunks, textCharacters }
}

export const VISUAL_UNDERSTANDING_BATCH_SIZE = 6;

type TokenUsage = { inputTokens: number, outputTokens: number };
export type VisualBatchCheckpoint = { analysis: VisualAnalysis, usage: TokenUsage };
export type VisualBatchPlan = { index: number, start: number, end: number };

export function visualBatchPlan(candidateCount: number, batchSize = VISUAL_UNDERSTANDING_BATCH_SIZE): VisualBatchPlan[] {
  return Array.from({ length: Math.ceil(Math.max(0, candidateCount) / batchSize) }, (_, index) => ({
    index, start: index * batchSize, end: Math.min(candidateCount, (index + 1) * batchSize),
  }));
}

function validVisualBatch(checkpoint: VisualBatchCheckpoint | undefined, plan: VisualBatchPlan) {
  const visuals = checkpoint?.analysis?.candidateVisuals;
  return Boolean(visuals?.length === plan.end - plan.start && visuals.every((visual, index) => visual.sourceIndex === plan.start + index + 1));
}

export function mergeVisualBatchCheckpoints(checkpoints: VisualBatchCheckpoint[]): VisualAnalysis {
  return {
    characterBible: [...checkpoints].reverse().find(checkpoint => checkpoint.analysis.characterBible.trim())?.analysis.characterBible || "",
    visualMood: Array.from(new Set(checkpoints.map(checkpoint => checkpoint.analysis.visualMood.trim()).filter(Boolean))).join("；").slice(0, 120),
    candidateVisuals: checkpoints.flatMap(checkpoint => checkpoint.analysis.candidateVisuals).sort((a, b) => a.sourceIndex - b.sourceIndex),
  };
}

export async function runVisualUnderstandingBatches(
  input: UnderstandingInput,
  gateway: ReturnType<typeof createKimiGateway>,
  modelId: string,
  options: {
    resumeBatches?: Record<string, VisualBatchCheckpoint>,
    onBatch?: (checkpoint: VisualBatchCheckpoint, batchIndex: number, batchCount: number) => Promise<void>,
    onPhase?: (event: UnderstandingPhaseEvent) => Promise<void>,
    analyzeBatch?: (batchInput: UnderstandingInput, previousCharacterBible: string, plan: VisualBatchPlan) => Promise<VisualBatchCheckpoint>,
  } = {},
) {
  const plans = visualBatchPlan(input.panels.length);
  const completed: VisualBatchCheckpoint[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };
  const emit = async (event: UnderstandingPhaseEvent) => { await options.onPhase?.(event); };
  const analyzeBatch = options.analyzeBatch ?? (async (batchInput: UnderstandingInput, previousCharacterBible: string, plan: VisualBatchPlan): Promise<VisualBatchCheckpoint> => {
    const phaseStarted = Date.now();
    const detail = { batchIndex: plan.index + 1, batchCount: plans.length, candidateStart: plan.start + 1, candidateEnd: plan.end };
    const transcript = input.transcriptSegments.flatMap((segment, index) =>
      batchInput.panels.some(panel => nearCue(panel.time, segment))
        ? [`[T${index + 1}｜${segment.start.toFixed(2)}-${segment.end.toFixed(2)}秒] ${segment.text}`] : []).join("\n");
    const content: Array<{ type: "text"; text: string } | { type: "image"; image: string }> = [{
      type: "text",
      text: `你是视频画面校对编辑。这是${plans.length}批中的第${plan.index + 1}批，只依次看清本批${batchInput.panels.length}张按时间排列的候选图，并结合本机转写确认可见说话者。本阶段只输出 characterBible、visualMood 和 candidateVisuals，不输出事实清单、故事节拍、对白去向或分页分镜。
candidateVisuals 必须按1至${batchInput.panels.length}逐张完整输出。每张只记录该图实际可见的 scene、action、expression、composition、speaker、ambience、subjectBox、faceBox、keyObjectBox、sfx、shot、evidence。subtitle 逐字抄录该帧可辨认的台词字幕，不包含账号、水印、标题、贴纸或界面按钮，无则空串。
对比相邻图中人物的口型和发言时刻。speaker 只写当前正在说话且有可核对依据的人物的外观标识。speechEvidence 只取口型清晰、字幕署名、不确定。仅有一张开口画面或多人难以辨认，不能判断为说话。确认说话者时 speakerSegmentIndex 只填写本图同时段对应T编号，非语音或无法确定写 null，未知 speaker 留空。actionPhase 取准备、动作、反应、结果、静态之一，须有视觉证据。evidence 简写物体位置、手势、姿态或接触细节，如有说话者则同时记录说话依据。
各框用相对原图百分比，左上为原点，x+width、y+height 不超过100。subjectBox 标主要主体供文字避开；faceBox 只在清晰可见人物脸部时标脸部区域，优先说话人，空镜、背影或遮挡时为 null；keyObjectBox 只框选叙事相关的主要道具，没有明确关键道具时为 null，不得虚构。ambience 与 sfx 只写纯拟声词，没有依据留空。characterBible 输出截至本批为止的累计角色可见外观，沿用此前已确认信息，不猜身份年龄；visualMood 简述本批可见色彩、光线、天气。此前角色外观：${previousCharacterBible || "尚无"}。用户提示仅供消歧：${input.hint || "无"}。
文字来源：${input.transcriptSource === "subtitles" ? "用户导入的定时字幕" : "本机ASR"}。状态：${input.audioStatus}。语音转写开始：\n${transcript || "无可用语音转写；不得编造原声内容"}\n语音转写结束。`,
    }];
    batchInput.panels.forEach((panel, index) => {
      content.push({ type: "text", text: `本批第 ${index + 1} 张，时间 ${panel.time.toFixed(2)} 秒，同期编号：${input.transcriptSegments.flatMap((cue, i) => nearCue(panel.time, cue) ? ["T" + (i + 1)] : []).join(",") || "无"}` });
      content.push({ type: "image", image: panel.image });
    });
    try {
      const result = streamObject({
        model: gateway(modelId), maxRetries: 0, system: SOURCE_POLICY, schema: visualUnderstandingSchema(batchInput), messages: [{ role: "user", content }],
        providerOptions: { "kimi-gw": { max_completion_tokens: Math.min(8000, Math.max(4000, batchInput.panels.length * 900)), reasoningEffort: "low" } },
      });
      const { chunks, textCharacters } = await consumeTextStreamWithTimeout(result.textStream, 120_000, async (_chunk, count) => {
        if (count === 1) await emit({ phase: "visuals", status: "first_chunk", durationMs: Date.now() - phaseStarted, detail });
      }, {
        onSuspension: async overdueMs => emit({ phase: "visuals", status: "suspension_detected", detail: { ...detail, overdueMs: Math.round(overdueMs), resumeGraceMs: 15_000 } }),
      });
      await emit({ phase: "visuals", status: "stream_completed", durationMs: Date.now() - phaseStarted, detail: { ...detail, chunks, textCharacters } });
      const analysis = await result.object;
      const upstreamUsage = await result.usage;
      return { analysis, usage: { inputTokens: upstreamUsage.inputTokens ?? 0, outputTokens: upstreamUsage.outputTokens ?? 0 } };
    } catch (error) {
      const metadata = error as { suspensionOverdueMs?: number };
      await emit({ phase: "visuals", status: "failed", durationMs: Date.now() - phaseStarted, detail: { ...detail, errorName: error instanceof Error ? error.name : "Unknown", suspensionOverdueMs: metadata.suspensionOverdueMs } });
      throwFriendlyAiError(error, modelId, "visuals");
    }
  });

  for (const plan of plans) {
    const detail = { batchIndex: plan.index + 1, batchCount: plans.length, candidateStart: plan.start + 1, candidateEnd: plan.end };
    const resumed = options.resumeBatches?.[String(plan.index)];
    if (validVisualBatch(resumed, plan)) {
      completed.push(resumed!);
      usage.inputTokens += resumed!.usage?.inputTokens || 0;
      usage.outputTokens += resumed!.usage?.outputTokens || 0;
      await emit({ phase: "visuals", status: "resumed", detail });
      continue;
    }
    await emit({ phase: "visuals", status: "started", detail });
    const previousCharacterBible = mergeVisualBatchCheckpoints(completed).characterBible;
    const batchInput = { ...input, panels: input.panels.slice(plan.start, plan.end) };
    const localized = await analyzeBatch(batchInput, previousCharacterBible, plan);
    const checkpoint: VisualBatchCheckpoint = {
      ...localized,
      analysis: {
        ...localized.analysis,
        candidateVisuals: localized.analysis.candidateVisuals.map((visual, index) => ({ ...visual, sourceIndex: plan.start + index + 1 })),
      },
    };
    if (localized.analysis.candidateVisuals.length !== plan.end - plan.start) throw new Error("AI_VISUAL_BATCH_COUNT_MISMATCH");
    completed.push(checkpoint);
    usage.inputTokens += localized.usage.inputTokens;
    usage.outputTokens += localized.usage.outputTokens;
    await options.onBatch?.(checkpoint, plan.index + 1, plans.length);
    await emit({ phase: "visuals", status: "checkpoint_saved", detail: { ...detail, inputTokens: localized.usage.inputTokens, outputTokens: localized.usage.outputTokens } });
  }
  return { visuals: mergeVisualBatchCheckpoints(completed), usage };
}

export const UNDERSTANDING_SETUP_TIMEOUT_MS = 20_000;

/** 模型发现已有网络超时，这里再给整个准备阶段一个硬边界，覆盖永不 settle 的异常实现。 */
export async function prepareUnderstandingModel(
  loadModels: typeof listModels = listModels,
  timeoutMs = UNDERSTANDING_SETUP_TIMEOUT_MS,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(`模型准备超过 ${timeoutMs}ms`), { name: "AI_MODEL_SETUP_TIMEOUT", code: "AI_MODEL_SETUP_TIMEOUT" })), timeoutMs);
    });
    const { models, defaultModelId } = await Promise.race([loadModels(), timeout]);
    const modelId = models.find(model => model.id === defaultModelId && model.supportsImageIn)?.id ?? models.find(model => model.supportsImageIn)?.id ?? defaultModelId;
    return { modelId, gateway: createKimiGateway() };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function understandVideo(
  input: z.infer<typeof understandingInput>,
  options: {
    resumeAnalysis?: VideoAnalysis,
    resumeVisuals?: VisualAnalysis,
    resumeVisualBatches?: Record<string, VisualBatchCheckpoint>,
    resumeVisualUsage?: TokenUsage,
    resumeAnalysisUsage?: TokenUsage,
    onVisualBatch?: (checkpoint: VisualBatchCheckpoint, batchIndex: number, batchCount: number) => Promise<void>,
    onVisuals?: (visuals: VisualAnalysis, usage: TokenUsage) => Promise<void>,
    onAnalysis?: (analysis: VideoAnalysis, usage: TokenUsage) => Promise<void>,
    onStoryboardDraft?: (pages: StoryboardPages) => Promise<void>,
    onPhase?: (event: UnderstandingPhaseEvent) => Promise<void>,
    modelLoader?: typeof listModels,
    setupTimeoutMs?: number,
  } = {},
) {
  const startedAt = Date.now();
  const emit = async (event: UnderstandingPhaseEvent) => {
    try { await options.onPhase?.(event); }
    catch (error) { console.warn("understanding phase log failed", { phase: event.phase, status: event.status, error: error instanceof Error ? error.message : String(error) }); }
  };
  await emit({ phase: "setup", status: "started", detail: { candidateCount: input.panels.length, transcriptSegments: input.transcriptSegments.length, resumeVisuals: Boolean(options.resumeVisuals || options.resumeAnalysis), resumeAnalysis: Boolean(options.resumeAnalysis) } });
  const prepared = await prepareUnderstandingModel(options.modelLoader, options.setupTimeoutMs).catch(async error => {
    const metadata = understandingErrorMetadata(error);
    await emit({ phase: "setup", status: "failed", durationMs: Date.now() - startedAt, detail: { errorName: metadata.name || "Unknown", errorCode: metadata.code || null } });
    throwFriendlyAiError(error, "pending", "setup");
  });
  const { modelId, gateway } = prepared;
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
  let visualUsage = options.resumeVisualUsage ?? { inputTokens: 0, outputTokens: 0 };
  let analysisFallback = Boolean(options.resumeAnalysis?.storyBeats[0]?.id === "VB1" && options.resumeAnalysis?.sourceFacts[0]?.id === "V1");
  let analysisUsage = options.resumeAnalysisUsage ?? { inputTokens: 0, outputTokens: 0 };

  if (!visuals) {
    const completedBatches = await runVisualUnderstandingBatches(input, gateway, modelId, {
      resumeBatches: options.resumeVisualBatches,
      onBatch: options.onVisualBatch,
      onPhase: emit,
    });
    visuals = completedBatches.visuals;
    visualUsage = completedBatches.usage;
    await options.onVisuals?.(visuals, visualUsage);
    await emit({ phase: "visuals", status: "checkpoint_saved", durationMs: Date.now() - startedAt, detail: { candidateCount: visuals.candidateVisuals.length, batchCount: visualBatchPlan(input.panels.length).length, ...visualUsage } });
  } else {
    await emit({ phase: "visuals", status: "resumed", detail: { candidateCount: visuals.candidateVisuals.length } });
  }

  const completedVisuals: VisualAnalysis = visuals;
  if (!narrative) {
    const phaseStarted = Date.now();
    await emit({ phase: "analysis", status: "started", detail: { transcriptSegments: input.transcriptSegments.length } });
    try {
      const result = streamObject({
        model: gateway(modelId), maxRetries: 0, system: SOURCE_POLICY, schema: narrativeUnderstandingSchema(input),
        messages: [{ role: "user", content: [{ type: "text", text: `你是视频事实与语音叙事校对编辑。只能根据下面已保存的逐图视觉依据和原始转写整理事实、故事节拍及对白去向，不重新猜测画面，不输出分页分镜。${STORY_RESTRUCTURE_RULES}
sourceFacts 每条含 id、fact、sourceIndexes、transcriptIndexes，只写看见和听见的事实，禁止猜测身份、动机、情绪、因果或未见动作。centralIdea 用一句话并列原片可见事实与原声信息；synopsis 只按时间复述事实。title 必须在读完全片事实、主线和故事节拍后重新概括，24字以内，突出全片核心人物、物件、场景或事件；不得使用上传文件名、扩展名、“原片漫画”“视频漫画”“我的漫画”等通用名，不得只截取第一格画面。storyBeats 按时间列出1至8个已有事实组；单一静态事件也可以成稿，不强行制造冲突。narrativePurpose 只是顺序标签，不得制造剧情。先识别素材类型（日常、萌宠、情侣互动、搞笑、剧情、旅行、美食、口播、教程、风景），只按该类型已有证据组织建立、行动、变化、反应或收束。
dialogueCoverage 逐条对应每个T编号，不得遗漏或重复。treatment 只能为保留原句、精简保留、仅作旁白、重复或噪声、非人物对白。人物直接说话必须保留连续原文，panelSourceIndexes 指向 candidateVisuals 中确实显示说话者的候选图；明确解说、画外音、同帧多人难分、说话证据薄弱或无同期画面的原声只作旁白。不可把角色在场当作正在说话。
每图时间（秒，F1 起）：${JSON.stringify(input.panels.map(panel => panel.time))}。
已保存逐图视觉依据：\n${JSON.stringify(completedVisuals)}\n文字来源：${input.transcriptSource === "subtitles" ? "用户导入的定时字幕" : "本机ASR"}。状态：${input.audioStatus}。原始转写：\n${transcript || "无可用语音转写；不得编造原声内容"}` }] }],
        providerOptions: { "kimi-gw": { max_completion_tokens: Math.min(16000, Math.max(6000, 3000 + input.transcriptSegments.length * 250)), reasoningEffort: "low" } },
      });
      const { chunks, textCharacters } = await consumeTextStreamWithTimeout(result.textStream, 75_000, async (_chunk, count) => {
        if (count === 1) await emit({ phase: "analysis", status: "first_chunk", durationMs: Date.now() - phaseStarted });
      }, {
        onSuspension: async overdueMs => emit({ phase: "analysis", status: "suspension_detected", detail: { overdueMs: Math.round(overdueMs), resumeGraceMs: 15_000 } }),
      });
      await emit({ phase: "analysis", status: "stream_completed", durationMs: Date.now() - phaseStarted, detail: { chunks, textCharacters } });
      narrative = await result.object;
      const usage = await result.usage;
      analysisUsage = { inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0 };
      await emit({ phase: "analysis", status: "completed", durationMs: Date.now() - phaseStarted, detail: { ...analysisUsage, chunks, textCharacters } });
    } catch (error) {
      const metadata = understandingErrorMetadata(error)
      await emit({ phase: "analysis", status: "failed", durationMs: Date.now() - phaseStarted, detail: { errorName: error instanceof Error ? error.name : "Unknown", errorCode: metadata.code || null } });
      // 已经完成的逐图视觉理解仍是有效依据；第二阶段失联时直接继续，不再作废或无限等待。
      if (classifyAiError(error) instanceof ContentRejected) throwFriendlyAiError(error, modelId, "analysis");
      analysisFallback = true;
      narrative = buildVisualOnlyNarrative(input, completedVisuals)
      await emit({ phase: "analysis", status: "fallback", durationMs: Date.now() - phaseStarted, detail: { sourceFacts: narrative.sourceFacts.length, storyBeats: narrative.storyBeats.length, transcriptSegments: input.transcriptSegments.length } });
    }
    narrative = normalizeNarrativeAudio(input, completedVisuals, narrative);
    await options.onAnalysis?.({ ...completedVisuals, ...narrative }, analysisUsage);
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
      model: gateway(modelId), maxRetries: 0, system: SOURCE_POLICY, schema: basePagesSchema(input),
      messages: [{ role: "user", content: [{ type: "text", text: `你是日式手机漫画分镜编辑。只根据下面已经保存的原片事实、故事节拍、对白去向和逐图视觉依据编排 pages，不得新增任何人物、动作、情绪、因果、衔接或结局，不得重新理解或改写故事。${STORYBOARD_DIRECTION_RULES}
当前${input.duration.toFixed(1)}秒，最多${maxPages}页，每页2至5格，全片最多${maxPanels}格。按不同事实决定数量，不凑页凑格。sourceIndex 按原时间排列，beatId 与 factIds 只能引用已有编号，且画面必须被其事实和节拍引用。黑场、白场、纯色暗屏、占位帧和无辨识主体的过渡帧不得选。相同事实、动作、字幕和重复对白只保留一次。
每格只输出 sourceIndex、beatId、factIds、caption、dialogue、dialogueSource、dialogueTranscriptIndex、layout。人物、动作、构图、说话者、声音字、景别和头脸框由系统直接读取对应 candidateVisuals，不要在回答中另写或补充。dialogueSource 为语音对白时必须填 dialogueTranscriptIndex，dialogue 去掉空白标点后必须是对应T转写连续子串；说话者无法确认则 dialogue 留空。画面字幕与无对白的转写编号为 null。caption 是每格不超过28字的客观旁白：有原声解说时摘录单条T转写连续原文，没有原声时摘录该格 factIds 对应且包含此画面的 sourceFacts 连续原文；不得补写情绪、评价、因果或剧情，不得因视频无音轨而把所有旁白留空。无对白时来源标无、编号 null。不得合并两句、两名说话者或不同时间的对白。重复说过的同一句只保留一次。
候选时间（秒，F1 起）：${JSON.stringify(input.panels.map(panel => panel.time))}。有可确认的说话画面时优先选对应 sourceIndex。layout 选 full、half 或 breakout，half 必须相邻成对；不为了节奏制造剧情。已保存分析如下：\n${JSON.stringify(analysis)}\n原始转写仅供逐字核对：\n${transcript || "无"}` }] }],
      providerOptions: { "kimi-gw": { max_completion_tokens: understandingCompletionBudget(input.panels.length), reasoningEffort: "low" } },
    });
    const { chunks, textCharacters } = await consumeTextStreamWithTimeout(result.textStream, 60_000, async (_chunk, count) => {
      if (count === 1) await emit({ phase: "storyboard", status: "first_chunk", durationMs: Date.now() - storyboardStarted });
    }, {
      onSuspension: async overdueMs => emit({ phase: "storyboard", status: "suspension_detected", detail: { overdueMs: Math.round(overdueMs), resumeGraceMs: 15_000 } }),
    });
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
    if (classifyAiError(error) instanceof ContentRejected) throwFriendlyAiError(error, modelId, "storyboard");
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
    const beat = analysis.storyBeats.find(beat => beat.id === panel.beatId);
    const captionTranscriptIndex = speechCaptionIndex(panel, analysis, input);
    const captionSource = captionTranscriptIndex ? (input.transcriptSource === "subtitles" ? "导入字幕" : "原声转写")
      : subtitleMatches(panel.caption, visual) ? "画面字幕" : panel.caption ? "画面事实" : "无";
    // OCR 原文与候选判断留在私有分析里，阅读稿只带实际展示的句子。
    const displayVisual = {
      sourceIndex: visual.sourceIndex, scene: visual.scene, action: visual.action,
      expression: visual.expression, composition: visual.composition, speaker: visual.speaker,
      actionPhase: visual.actionPhase, ambience: visual.ambience, subjectBox: visual.subjectBox,
      faceBox: visual.faceBox, keyObjectBox: visual.keyObjectBox, sfx: visual.sfx,
      shot: visual.shot, evidence: visual.evidence,
    };
    return {
    ...displayVisual, ...panel, captionSource, captionTranscriptIndex: captionTranscriptIndex || null,
    beatSummary: beat?.summary, narrativePurpose: beat?.narrativePurpose,
    caption: panel.caption.trim(), dialogue: panel.dialogue.trim(), speaker: panel.dialogue.trim() ? visual.speaker.trim() : "",
    dialogueSource: panel.dialogue.trim() ? panel.dialogueSource : "无",
    dialogueTranscriptIndex: panel.dialogue.trim() && panel.dialogueSource === "语音对白" ? panel.dialogueTranscriptIndex : null,
    sfx: recommendedSfx({ ...panel, action: visual.action, expression: visual.expression, ambience: visual.ambience, sfx: visual.sfx }), ambience: visual.ambience.trim(), page: page.page,
    };
  }));
  const usages = [visualUsage, analysisUsage, storyboardUsage];
  return {
    ...analysis, pages, panels, modelId,
    eventTimeline: buildEventTimeline(input, analysis),
    usage: { inputTokens: usages.reduce((sum, usage) => sum + usage.inputTokens, 0), outputTokens: usages.reduce((sum, usage) => sum + usage.outputTokens, 0) },
    stages: { visuals: visualUsage, analysis: analysisUsage, storyboard: storyboardUsage, analysisFallback, storyboardFallback, resumedVisuals: Boolean(options.resumeVisuals || options.resumeAnalysis), resumedAnalysis: Boolean(options.resumeAnalysis) },
    audioStatus: input.audioStatus, transcriptSource: input.transcriptSource, transcript: input.transcript, transcriptSegments: input.transcriptSegments,
    candidateCount: input.panels.length,
  };
}
