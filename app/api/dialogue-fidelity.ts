export function normalizeDialogue(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

export function dialogueIsContiguousSource(dialogue: string, transcriptSegments: Array<{ text: string }>, transcript: string) {
  const needle = normalizeDialogue(dialogue);
  if (!needle) return true;
  const sources = transcriptSegments.length ? transcriptSegments.map(item => item.text) : [transcript];
  return sources.some(source => normalizeDialogue(source).includes(needle));
}

/** 旁白也只能摘录同一条转写里的连续原文，禁止跨句拼接或补写衔接。 */
export function captionIsContiguousSource(caption: string, transcriptSegments: Array<{ text: string }>) {
  const needle = normalizeDialogue(caption);
  if (!needle) return true;
  return transcriptSegments.some(segment => normalizeDialogue(segment.text).includes(needle));
}

export function dialogueMatchesSegment(dialogue: string, segment?: { text: string }) {
  const needle = normalizeDialogue(dialogue);
  return Boolean(needle && segment && normalizeDialogue(segment.text).includes(needle));
}

/** 同一句原声只在首次最合适的一格保留；不同候选帧也不能复制同一气泡。 */
export function dialogueAssignmentIssues(
  panels: Array<{ sourceIndex: number, caption: string, dialogue: string, speaker: string, dialogueSource: string, dialogueTranscriptIndex: number | null }>,
  transcriptSegments: Array<{ text: string }>,
  coverage: Array<{ segmentIndex: number, treatment: string, panelSourceIndexes: number[] }>,
) {
  const issues: string[] = [];
  for (const panel of panels) {
    if (panel.dialogueSource === "语音对白") {
      const index = panel.dialogueTranscriptIndex;
      if (!index || !dialogueMatchesSegment(panel.dialogue, transcriptSegments[index - 1])) issues.push(`对白“${panel.dialogue}”必须绑定并摘录对应T编号的连续原文`);
      if (!panel.speaker.trim()) issues.push(`分镜 ${panel.sourceIndex} 无法确认可见说话者`);
      if (!coverage.some(item => item.segmentIndex === index && ["保留原句", "精简保留"].includes(item.treatment) && item.panelSourceIndexes.includes(panel.sourceIndex))) issues.push(`分镜 ${panel.sourceIndex} 的原声对白没有对应去向`);
    } else if (panel.dialogueTranscriptIndex !== null) issues.push("非原声对白不得绑定转写编号");
    if (!captionIsContiguousSource(panel.caption, transcriptSegments)) issues.push(`旁白“${panel.caption}”不是单条原声转写的连续原文`);
    if (!panel.dialogue.trim() && (panel.speaker.trim() || panel.dialogueSource !== "无" || panel.dialogueTranscriptIndex !== null)) issues.push("无对白时的说话者、来源和转写编号必须清空");
  }
  coverage.filter(item => ["保留原句", "精简保留"].includes(item.treatment)).forEach(item => item.panelSourceIndexes.forEach(source => {
    if (!panels.some(panel => panel.sourceIndex === source && dialogueMatchesSegment(panel.dialogue, transcriptSegments[item.segmentIndex - 1]))) issues.push(`对白 T${item.segmentIndex} 没有以该条连续原文进入所引画面的气泡`);
  }));
  return issues;
}

export function repeatedDialogue(panels: Array<{ dialogue: string }>) {
  const seen = new Set<string>();
  const repeated: string[] = [];
  for (const panel of panels) {
    const key = normalizeDialogue(panel.dialogue);
    if (!key) continue;
    if (seen.has(key)) repeated.push(panel.dialogue);
    seen.add(key);
  }
  return repeated;
}
