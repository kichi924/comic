import { reviewWindows, timeline, type StoryEvent, type StoryFrame } from "../contracts/story";
import type { VideoAnalysis } from "./video-understanding";

/** 从已经通过 Zod 与画面证据校验的事实生成时间线，不再让模型自由补事件。 */
export function buildEventTimeline(
  input: { duration: number, panels: Array<{ time: number }> },
  analysis: VideoAnalysis,
) {
  const frames: StoryFrame[] = input.panels.map((panel, index) => ({ id: `F${index + 1}`, time: panel.time, usable: true }));
  const rows: StoryEvent[] = analysis.sourceFacts.map(fact => {
    const indexes = fact.sourceIndexes.filter(index => index >= 1 && index <= input.panels.length);
    const times = indexes.map(index => input.panels[index - 1].time);
    const beat = analysis.storyBeats.find(item => item.factIds.includes(fact.id));
    const speakers = [...new Set(indexes.map(index => analysis.candidateVisuals[index - 1]?.speaker.trim()).filter(Boolean))];
    return {
      id: fact.id,
      start: times.length ? Math.min(...times) : 0,
      end: times.length ? Math.min(input.duration, Math.max(...times) + 0.1) : 0,
      frames: indexes.map(index => `F${index}`),
      actor: speakers.length === 1 ? speakers[0] : "",
      before: "",
      action: fact.fact,
      after: "",
      importance: beat?.narrativePurpose === "收束" ? 5 : beat?.narrativePurpose === "揭示" ? 4 : 3,
    };
  });
  const built = timeline(frames, rows, input.duration);
  return {
    schemaVersion: "event-timeline-v1",
    events: built.events,
    rejected: built.rejected,
    reviewWindows: reviewWindows(built.events, 6),
  };
}
