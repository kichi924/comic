import { describe, expect, it } from "vitest";
import { captionIsContiguousSource, dialogueAssignmentIssues, dialogueIsContiguousSource, normalizeDialogue, repeatedDialogue } from "./dialogue-fidelity";

const segments = [
  { text: "饭都饱了，饭都饱了。" },
  { text: "我们食物来了，这是小黄鱼面，感觉还不错哦。" },
];

describe("原声对白保真", () => {
  it("允许连续原文并忽略空白标点差异", () => {
    expect(dialogueIsContiguousSource("这是小黄鱼面", segments, "")).toBe(true);
    expect(dialogueIsContiguousSource("饭都饱了", segments, "")).toBe(true);
    expect(normalizeDialogue(" 饭都，饱了！ ")).toBe("饭都饱了");
  });

  it("拒绝润色、翻译、纠错和跨句拼接", () => {
    expect(dialogueIsContiguousSource("我们的食物来了", segments, "")).toBe(false);
    expect(dialogueIsContiguousSource("Our food is here", segments, "")).toBe(false);
    expect(dialogueIsContiguousSource("食物来了感觉还不错", segments, "")).toBe(false);
  });

  it("同一句在不同格也只允许出现一次", () => {
    expect(repeatedDialogue([{ dialogue: "饭都饱了" }, { dialogue: "我们食物来了" }, { dialogue: "饭，都饱了！" }])).toEqual(["饭，都饱了！"]);
    expect(repeatedDialogue([{ dialogue: "饭都饱了" }, { dialogue: "" }, { dialogue: "我们食物来了" }])).toEqual([]);
  });

  it("旁白只能来自单条转写，拒绝等菜间和跨条拼接", () => {
    expect(captionIsContiguousSource("食物来了", segments)).toBe(true);
    expect(captionIsContiguousSource("等菜间", segments)).toBe(false);
    expect(captionIsContiguousSource("饭都饱了，感觉还不错", segments)).toBe(false);
    expect(captionIsContiguousSource("今天又来", [])).toBe(false);
  });

  it("对白必须绑定正确T编号、可见说话者和同一条去向记录", () => {
    const panel = { sourceIndex: 2, caption: "", dialogue: "这是小黄鱼面", speaker: "红衣人物", dialogueSource: "语音对白", dialogueTranscriptIndex: 2 };
    const coverage = [{ segmentIndex: 2, treatment: "精简保留", panelSourceIndexes: [2] }];
    expect(dialogueAssignmentIssues([panel], segments, coverage)).toEqual([]);
    expect(dialogueAssignmentIssues([{ ...panel, dialogueTranscriptIndex: 1 }], segments, coverage).join(" ")).toContain("对应T编号");
    expect(dialogueAssignmentIssues([{ ...panel, speaker: "" }], segments, coverage).join(" ")).toContain("无法确认可见说话者");
    expect(dialogueAssignmentIssues([panel], segments, [{ ...coverage[0], panelSourceIndexes: [1] }]).join(" ")).toContain("没有以该条连续原文");
  });
});
