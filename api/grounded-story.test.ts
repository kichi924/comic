import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildFallbackStoryboard, buildVisualOnlyNarrative, reconcileAndValidateStoryboard, understandVideo,
  understandingInput, type VisualAnalysis,
} from './video-understanding'

const image = 'data:image/jpeg;base64,AA=='
const cue = { start: 0, end: 1, text: '小猫，等等我！' }
const input = understandingInput.parse({
  duration: 7, hint: '', panels: [{ image, time: .4 }, { image, time: 5 }],
  audioStatus: 'recognized', transcriptSource: 'subtitles', transcript: cue.text, transcriptSegments: [cue],
})
const visuals: VisualAnalysis = {
  characterBible: '黄衣人物', visualMood: '雨后蓝天',
  candidateVisuals: [1, 2].map((sourceIndex) => ({
    sourceIndex, scene: '河边', action: sourceIndex === 1 ? '黄衣人跑向河边' : '小猫停在河岸', expression: '张嘴',
    composition: '中间', speaker: sourceIndex === 1 ? '黄衣人' : '', ambience: '', subjectBox: { x: 25, y: 20, width: 45, height: 60 },
    faceBox: null, keyObjectBox: null, sfx: '', shot: '全景', evidence: '人物在岸边',
    subtitle: '', speechEvidence: sourceIndex === 1 ? '口型清晰' : '不确定', speakerSegmentIndex: sourceIndex === 1 ? 1 : null,
    actionPhase: sourceIndex === 1 ? '动作' : '结果',
  })),
}
function storyboard(data = input, evidence = visuals) {
  const analysis = { ...evidence, ...buildVisualOnlyNarrative(data, evidence) }
  const raw = buildFallbackStoryboard(data, analysis)
  return { analysis, raw }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('有时间和说话者依据的漫画分镜', () => {
  it('拒绝逆序候选、越界原声或无音轨时伪造的转写', () => {
    expect(understandingInput.safeParse({ ...input, panels: [...input.panels].reverse() }).success).toBe(false)
    expect(understandingInput.safeParse({ ...input, transcriptSegments: [{ ...cue, end: 15 }] }).success).toBe(false)
    expect(understandingInput.safeParse({ ...input, audioStatus: 'no_audio' }).success).toBe(false)
  })

  it('同期说话者进入气泡，模型串台、重复的原句和噪声不渲染', () => {
    const data = { ...input, transcriptSegments: [cue, { ...cue, start: 4, end: 6 }, { start: 5, end: 6, text: '[音乐]' }] }
    const { raw, analysis } = storyboard(data)
    Object.assign(raw[0].panels[1], { dialogue: '我编的', dialogueTranscriptIndex: 1, dialogueSource: '语音对白', caption: cue.text })
    const result = reconcileAndValidateStoryboard(raw, data, analysis)
    expect(result.pages[0].panels[0]).toMatchObject({ dialogue: cue.text, dialogueTranscriptIndex: 1 })
    expect(result.pages[0].panels[1]).toMatchObject({ dialogue: '', caption: '小猫停在河岸' })
    expect(result.analysis.dialogueCoverage.map(item => item.treatment)).toEqual(['保留原句', '重复或噪声', '重复或噪声'])
  })

  it('不把镜头外的台词交给几秒前出现过的人', () => {
    const data = { ...input, transcriptSegments: [{ ...cue, start: 4, end: 6 }] }
    const { raw, analysis } = storyboard(data)
    Object.assign(analysis.dialogueCoverage[0], { treatment: '保留原句', panelSourceIndexes: [1] })
    const result = reconcileAndValidateStoryboard(raw, data, analysis)
    expect(result.pages[0].panels.map(item => item.dialogue)).toEqual(['', ''])
    expect(result.pages[0].panels[1].caption).toBe(cue.text)
    expect(result.analysis.dialogueCoverage[0]).toMatchObject({ treatment: '仅作旁白', panelSourceIndexes: [2] })
  })

  it('没有同期画面时记录未采用，不挤掉另一格内容', () => {
    const data = { ...input, transcriptSegments: [{ ...cue, start: 2, end: 3 }] }
    const { raw, analysis } = storyboard(data)
    const result = reconcileAndValidateStoryboard(raw, data, analysis)
    expect(result.pages[0].panels.map(item => item.caption)).toEqual(['黄衣人跑向河边', '小猫停在河岸'])
    expect(result.analysis.dialogueCoverage[0].reason).toContain('未排入漫画')
  })

  it('两个说话者均有线索时只排旁白', () => {
    const visual = structuredClone(visuals)
    Object.assign(visual.candidateVisuals[1], { speaker: '蓝衣人', speakerSegmentIndex: 1, speechEvidence: '口型清晰' })
    const data = { ...input, transcriptSegments: [{ ...cue, end: 6 }] }
    const { raw, analysis } = storyboard(data, visual)
    const result = reconcileAndValidateStoryboard(raw, data, analysis)
    expect(result.pages[0].panels.every(item => !item.dialogue)).toBe(true)
    expect(result.pages[0].panels.filter(item => item.caption === cue.text)).toHaveLength(1)
  })

  it('画面字幕须逐字对应当前帧；无法确认说话者时转旁白', () => {
    const data = { ...input, transcriptSegments: [] }
    const visual = structuredClone(visuals)
    visual.candidateVisuals[1].subtitle = '慢一点'
    const { raw, analysis } = storyboard(data, visual)
    expect(reconcileAndValidateStoryboard(raw, data, analysis).pages[0].panels[1]).toMatchObject({ caption: '慢一点', dialogue: '' })
    Object.assign(raw[0].panels[0], { dialogue: '慢一点', dialogueSource: '画面字幕' })
    expect(() => reconcileAndValidateStoryboard(raw, data, analysis)).toThrow(/同帧原文/)
    Object.assign(raw[0].panels[0], { dialogueSource: '无' })
    expect(() => reconcileAndValidateStoryboard(raw, data, analysis)).toThrow(/缺少来源/)
  })

  it('每一个引用的事实都须属于该格和节拍', () => {
    const { raw, analysis } = storyboard()
    raw[0].panels[1].factIds.push('V1')
    expect(() => reconcileAndValidateStoryboard(raw, input, analysis)).toThrow(/画面事实依据/)
  })

  it('24 帧经 SDK 流式模拟网关走完 4 批视觉、事实和分镜，途中不重试', async () => {
    const data = { ...input, duration: 24, panels: Array.from({ length: 24 }, (_, i) => ({ time: i + .4, image })) }
    const candidates = data.panels.map((_, i) => ({ ...visuals.candidateVisuals[Number(i > 0)], sourceIndex: i + 1 }))
    const batch = (index: number) => ({
      ...visuals,
      candidateVisuals: candidates.slice(index * 6, index * 6 + 6).map((item, i) => ({ ...item, sourceIndex: i + 1 })),
    })
    const narrative = buildVisualOnlyNarrative(data, { ...visuals, candidateVisuals: candidates })
    const responses = [batch(0), batch(1), batch(2), batch(3), narrative,
      { pages: buildFallbackStoryboard(data, { ...visuals, candidateVisuals: candidates, ...narrative }) }]
    const sent: string[] = []
    vi.stubEnv('KIMI_AGENTGW_BASE_URL', 'https://synthetic-gateway.test')
    vi.stubEnv('KIMI_AGENTGW_API_KEY', 'synthetic-test-only')
    vi.stubGlobal('fetch', vi.fn(async (_resource, init: RequestInit) => {
      const content = JSON.stringify(responses[sent.length])
      sent.push(String(init.body))
      const body = { id: 'fake', model: 'fixture', created: 1,
        choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 } }
      return new Response('data: ' + JSON.stringify(body) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
    }))
    const result = await understandVideo(data, {
      modelLoader: async () => ({ models: [{ id: 'fixture', supportsImageIn: true }], defaultModelId: 'fixture' }),
    })
    expect(sent).toHaveLength(6)
    expect(sent[0]).toContain(cue.text)
    expect(sent[1]).not.toContain(cue.text)
    expect(sent[4]).not.toContain('data:image/jpeg')
    expect(result.stages).toMatchObject({ analysisFallback: false, storyboardFallback: false })
    expect(result.usage).toEqual({ inputTokens: 600, outputTokens: 240 })
    expect(result.candidateCount).toBe(24)
    expect(result.panels[0]).toMatchObject({ dialogue: cue.text, speaker: '黄衣人', narrativePurpose: '建立' })
  })
})
