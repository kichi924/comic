import { describe, expect, it } from 'vitest'
import { buildFallbackStoryboard, buildVisualOnlyNarrative, consumeTextStreamWithTimeout, normalizeNarrativeAudio, reconcileAndValidateStoryboard, reconcileStoryboardAudio, runVisualUnderstandingBatches, understandVideo, understandingCompletionBudget, understandingErrorMetadata, visualBatchPlan } from './video-understanding'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { NarrativeAnalysis, VideoAnalysis, VisualAnalysis, VisualBatchCheckpoint } from './video-understanding'

type Input = Parameters<typeof understandVideo>[0]
type Pages = Parameters<typeof reconcileStoryboardAudio>[0]
type Visual = VisualAnalysis['candidateVisuals'][number]

const emptyNarrative: NarrativeAnalysis = {
  title: '', centralIdea: '', synopsis: '', storyBeats: [], sourceFacts: [], dialogueCoverage: [],
}

function visual(sourceIndex: number, fields: Partial<Visual> = {}): Visual {
  return {
    sourceIndex, scene: '', action: '', expression: '', composition: '', speaker: '',
    subtitle: '', speechEvidence: '不确定', speakerSegmentIndex: null, actionPhase: '静态',
    ambience: '', subjectBox: null, faceBox: null, sfx: '', shot: '中景', evidence: '', ...fields,
  }
}

// 旧版视觉记录没有口型依据与转写编号。保留字段缺失，覆盖旧作品恢复分支。
function legacySpeaker(sourceIndex: number, speaker: string): Visual {
  const row: Partial<Visual> = visual(sourceIndex, {speaker})
  delete row.speechEvidence
  delete row.speakerSegmentIndex
  return row as Visual
}


describe('画面理解输出预算', () => {
  it('短视频不再固定使用长视频输出上限', () => {
    expect(understandingCompletionBudget(10)).toBe(10000)
    expect(understandingCompletionBudget(5)).toBe(8000)
  })
  it('长视频保留完整分镜所需空间且不超过上限', () => {
    expect(understandingCompletionBudget(30)).toBe(24000)
    expect(understandingCompletionBudget(100)).toBe(24000)
  })
  it('保留上游分类与校验路径，但不持久化模型生成的正文', () => {
    const error = new Error('friendly')
    error.name = 'AI_NoObjectGeneratedError'
    const cause = new Error('Type validation failed: Value: {"dialogue":"不应写入日志的正文"}')
    cause.name = 'AI_TypeValidationError'
    Object.assign(cause, { cause: { issues: [{ path: ['pages', 0, 'panels'], message: '格式不符' }] } })
    Object.assign(error, { cause, finishReason: 'length', text: '{"pages":', usage: { inputTokens: 100, outputTokens: 9000 } })
    const metadata = understandingErrorMetadata(error)
    expect(metadata.name).toBe('AI_NoObjectGeneratedError')
    expect(metadata.causeName).toBe('AI_TypeValidationError')
    expect(metadata.validationIssues).toEqual([{ path: 'pages.0.panels', message: '格式不符' }])
    expect(metadata.finishReason).toBe('length')
    expect(metadata.textCharacters).toBe(9)
    expect(metadata.usage).toEqual({ inputTokens: 100, outputTokens: 9000 })
    expect(JSON.stringify(metadata)).not.toContain('不应写入日志的正文')
  })
})

describe('原声去向自动修复', () => {
  const transcriptSegments = Array.from({ length: 15 }, (_, index) => ({ start: index, end: index + 0.8, text: index === 10 ? '走吧' : `原声${index + 1}` }))
  const input: Input = { hint: '', audioStatus: 'recognized', transcript: '', duration: 60, panels: transcriptSegments.map((_, index) => ({ time: index, image: 'data:image/jpeg;base64,AA==' })), transcriptSegments }
  const visuals: VisualAnalysis = { characterBible: '', visualMood: '', candidateVisuals: transcriptSegments.map((_, index) => visual(index + 1)) }

  it('没有可见说话者时把人物气泡改为原声旁白，不再制造不可能通过的分镜', () => {
    const narrative: NarrativeAnalysis = { ...emptyNarrative,
      dialogueCoverage: transcriptSegments.map((_, index) => ({
        segmentIndex: index + 1,
        treatment: index === 11 ? '重复或噪声' : '保留原句',
        panelSourceIndexes: [],
        reason: '没有候选图显示可确认的说话者',
      })),
    }
    const result = normalizeNarrativeAudio(input, visuals, narrative)
    expect(result.dialogueCoverage.filter(item => item.treatment === '仅作旁白')).toHaveLength(14)
    expect(result.dialogueCoverage.filter(item => item.treatment === '保留原句')).toHaveLength(0)
    expect(result.dialogueCoverage[11].treatment).toBe('重复或噪声')
  })

  it('有可见说话者但模型漏填气泡时，直接补入对应原声', () => {
    const oneInput = { ...input, transcriptSegments: [{ start: 0, end: 1, text: '走吧' }] }
    const oneVisuals: VisualAnalysis = { ...visuals, candidateVisuals: [legacySpeaker(1, '男孩')] }
    const analysis: VideoAnalysis = { ...emptyNarrative, ...oneVisuals, dialogueCoverage: [{ segmentIndex: 1, treatment: '保留原句', panelSourceIndexes: [1], reason: '可见说话者' }] }
    const pages: Pages = [{ page: 1, panels: [
      { beatId: 'b1', factIds: [], layout: 'full', sourceIndex: 1, caption: '', dialogue: '', dialogueSource: '无', dialogueTranscriptIndex: null },
      { beatId: 'b1', factIds: [], layout: 'full', sourceIndex: 1, caption: '', dialogue: '', dialogueSource: '无', dialogueTranscriptIndex: null },
    ] }]
    const result = reconcileStoryboardAudio(pages, oneInput, analysis)
    expect(result.pages[0].panels[0]).toMatchObject({ dialogue: '走吧', dialogueSource: '语音对白', dialogueTranscriptIndex: 1 })
  })

  it('说话画面未入选时保留原声旁白，而不是整次失败', () => {
    const oneInput = { ...input, transcriptSegments: [{ start: 0, end: 1, text: '走吧' }] }
    const analysis: VideoAnalysis = { ...emptyNarrative, ...visuals, candidateVisuals: [legacySpeaker(1, '男孩'), visual(2)], dialogueCoverage: [{ segmentIndex: 1, treatment: '保留原句', panelSourceIndexes: [1], reason: '可见说话者' }] }
    const pages: Pages = [{ page: 1, panels: [
      { beatId: 'b1', factIds: [], layout: 'full', sourceIndex: 2, caption: '人物坐下', dialogue: '', dialogueSource: '无', dialogueTranscriptIndex: null },
      { beatId: 'b1', factIds: [], layout: 'full', sourceIndex: 2, caption: '', dialogue: '', dialogueSource: '无', dialogueTranscriptIndex: null },
    ] }]
    const result = reconcileStoryboardAudio(pages, oneInput, analysis)
    expect(result.dialogueCoverage[0].treatment).toBe('仅作旁白')
    expect(result.pages[0].panels[0].caption).toBe('人物坐下')
    expect(result.pages[0].panels[1].caption).toBe('走吧')
  })

  it('最终模型分镜异常时可用已保存事实构造两格兜底，不再整次作废', () => {
    const analysis: VideoAnalysis = { ...emptyNarrative, ...visuals,
      candidateVisuals: [
        { ...visual(1), scene: '厨房', action: '站立', composition: '', subjectBox: { x: 1, y: 1, width: 20, height: 40 }, faceBox: null },
        { ...visual(2), scene: '餐桌', action: '坐下', composition: '', subjectBox: { x: 2, y: 1, width: 20, height: 40 }, faceBox: null },
      ],
      storyBeats: [{ id: 'b1', summary: '厨房到餐桌', narrativePurpose: '建立', sourceIndexes: [1, 2], factIds: ['f1', 'f2'] }],
      sourceFacts: [{ id: 'f1', fact: '站立', transcriptIndexes: [], sourceIndexes: [1] }, { id: 'f2', fact: '坐下', transcriptIndexes: [], sourceIndexes: [2] }],
    }
    const pages = buildFallbackStoryboard(input, analysis)
    expect(pages).toHaveLength(1)
    expect(pages[0].panels.map(panel => panel.sourceIndex)).toEqual([1, 2])
    expect(pages[0].panels.every(panel => panel.layout === 'full')).toBe(true)
  })

  it('最终Zod校验记录具体字段，不再误报成上游超时', () => {
    const error = new Error('invalid')
    error.name = 'ZodError'
    Object.assign(error, { issues: [{ path: ['pages', 0, 'panels', 0, 'factIds'], message: '缺少事实依据' }] })
    expect(understandingErrorMetadata(error).validationIssues).toEqual([{ path: 'pages.0.panels.0.factIds', message: '缺少事实依据' }])
  })
})

describe('无声视频旁白', () => {
  const silentInput: Input = {
    duration: 12,
    hint: '',
    panels: [0, 2].map(time => ({ time, image: 'data:image/jpeg;base64,AA==' })),
    transcript: '', transcriptSegments: [], audioStatus: 'no_audio',
  }
  const silentAnalysis: VideoAnalysis = { characterBible: '', visualMood: '',
    candidateVisuals: [
      { ...visual(1), sourceIndex: 1, scene: '雨夜站台', action: '旅人握着旧车票', expression: '', composition: '人物居中', speaker: '', ambience: '沙沙', subjectBox: null, faceBox: null, sfx: '', shot: '中景', evidence: '车票在手中' },
      { ...visual(2), sourceIndex: 2, scene: '末班车', action: '旅人望向窗外', expression: '', composition: '人物靠窗', speaker: '', ambience: '', subjectBox: null, faceBox: null, sfx: '', shot: '中景', evidence: '车窗与人物' },
    ],
    sourceFacts: [
      { id: 'f1', fact: '旅人握着一张旧车票', sourceIndexes: [1], transcriptIndexes: [] },
      { id: 'f2', fact: '旅人坐在车窗旁望向窗外', sourceIndexes: [2], transcriptIndexes: [] },
    ],
    centralIdea: '旅人带着车票乘车', title: '雨夜车票', synopsis: '旅人握着车票，随后望向窗外。',
    storyBeats: [{ id: 'b1', summary: '旅人乘车', narrativePurpose: '建立', factIds: ['f1', 'f2'], sourceIndexes: [1, 2] }],
    dialogueCoverage: [],
  }
  const silentPages: Pages = [{ page: 1, panels: [1, 2].map(sourceIndex => ({
    sourceIndex, beatId: 'b1', factIds: [`f${sourceIndex}`], caption: '', dialogue: '', dialogueSource: '无', dialogueTranscriptIndex: null, layout: 'full',
  })) }]

  it('逐格填入对应画面事实，不编造对白', () => {
    const result = reconcileAndValidateStoryboard(silentPages, silentInput, silentAnalysis)
    expect(result.pages[0].panels.map(panel => panel.caption)).toEqual(['旅人握着一张旧车票', '旅人坐在车窗旁望向窗外'])
    expect(result.pages[0].panels.every(panel => panel.dialogue === '' && panel.dialogueSource === '无')).toBe(true)
  })

  it('拒绝没有原声或画面事实依据的旁白', () => {
    const invented = structuredClone(silentPages)
    invented[0].panels[0].caption = '他终于放下了过去'
    expect(() => reconcileAndValidateStoryboard(invented, silentInput, silentAnalysis)).toThrow(/不是单条原声或对应画面事实/)
  })
})


describe('事实与原声阶段失联后的可继续降级', () => {
  it('只使用已保存画面事实也能生成通过校验的基础分镜', () => {
    const input: Input = { hint: '', transcript: '我们走吧', audioStatus: 'recognized',
      duration: 10,
      panels: [{ time: 1, image: 'data:image/jpeg;base64,AA==' }, { time: 6, image: 'data:image/jpeg;base64,AA==' }],
      transcriptSegments: [{ start: 0, end: 2, text: '我们走吧' }],
    }
    const visuals: VisualAnalysis = {
      characterBible: '', visualMood: '白天', candidateVisuals: [
        { ...legacySpeaker(1, '人物'), scene: '车站', action: '人物走到车门前', expression: '', composition: '', speaker: '人物', ambience: '', subjectBox: null, faceBox: null, sfx: '', shot: '中景', evidence: '可见' },
        { ...visual(2), scene: '车内', action: '人物坐下', expression: '', composition: '', speaker: '', ambience: '', subjectBox: null, faceBox: null, sfx: '', shot: '中景', evidence: '可见' },
      ],
    }
    const narrative = buildVisualOnlyNarrative(input, visuals)
    expect(narrative.sourceFacts).toHaveLength(2)
    expect(narrative.title).toBe('人物走到车门前')
    expect(narrative.title).not.toBe('原片漫画')
    expect(narrative.dialogueCoverage[0].panelSourceIndexes).toEqual([1])
    const analysis = { ...visuals, ...narrative }
    const fallback = buildFallbackStoryboard(input, analysis)
    const validated = reconcileAndValidateStoryboard(fallback, input, analysis)
    expect(validated.pages.flatMap(page => page.panels)).toHaveLength(2)
    expect(validated.pages[0].panels[0].dialogue).toBe('我们走吧')
  })
})


describe('AI 文本流真实读取超时', () => {
  it('首段后失联也会按期限退出并调用流关闭，不等待上游总超时', async () => {
    let nextCalls = 0
    let closed = false
    const stream: AsyncIterable<string> = {
      [Symbol.asyncIterator]() {
        return {
          next: () => ++nextCalls === 1 ? Promise.resolve({ done: false, value: '{' }) : new Promise(() => undefined),
          return: () => { closed = true; return Promise.resolve({ done: true, value: undefined }) },
        }
      },
    }
    const started = Date.now()
    await expect(consumeTextStreamWithTimeout(stream, 20)).rejects.toMatchObject({ name: 'AI_STREAM_IDLE_TIMEOUT' })
    expect(Date.now() - started).toBeLessThan(500)
    expect(closed).toBe(true)
  })

  it('正常文本流仍完整统计所有片段', async () => {
    async function* chunks() { yield 'ab'; yield 'cd' }
    await expect(consumeTextStreamWithTimeout(chunks(), 100)).resolves.toEqual({ chunks: 2, textCharacters: 4 })
  })
})


describe('模型准备硬超时', () => {
  it('模型清单永不返回时也有限失败并发出setup.failed，让后台统一退款和释放租约', async () => {
    const events: Array<{ phase: string, status: string }> = []
    const input: Input = {
      duration: 10, hint: '',
      panels: [{ time: 1, image: 'data:image/jpeg;base64,AA==' }, { time: 6, image: 'data:image/jpeg;base64,AA==' }],
      transcript: '', transcriptSegments: [], audioStatus: 'no_audio',
    }
    const started = Date.now()
    await expect(understandVideo(input, {
      modelLoader: () => new Promise(() => undefined),
      setupTimeoutMs: 20,
      onPhase: async event => { events.push({ phase: event.phase, status: event.status }) },
    })).rejects.toThrow('响应超时')
    expect(Date.now() - started).toBeLessThan(500)
    expect(events).toEqual([{ phase: 'setup', status: 'started' }, { phase: 'setup', status: 'failed' }])
  })
})


describe('逐批视觉理解与检查点续作', () => {
  // analyzeBatch 由用例注入，网关不接触实际模型。
  const testGateway = createOpenAICompatible({ name: 'test', baseURL: 'https://fixture.invalid' })
  const input = (count: number): Input => ({
    duration: 60, hint: '', transcript: '', transcriptSegments: [], audioStatus: 'no_audio',
    panels: Array.from({ length: count }, (_, index) => ({ time: index, image: 'data:image/jpeg;base64,AA==' })),
  })
  const localCheckpoint = (count: number, inputTokens = 100): VisualBatchCheckpoint => ({
    analysis: {
      characterBible: '累计角色外观', visualMood: '雨夜',
      candidateVisuals: Array.from({ length: count }, (_, index) => visual(index + 1, {scene: '车站', action: '行走'})),
    },
    usage: { inputTokens, outputTokens: 10 },
  })

  it('14张图按6＋6＋2完成，全局序号连续且三批Token全部入账', async () => {
    expect(visualBatchPlan(14).map(plan => plan.end - plan.start)).toEqual([6, 6, 2])
    const saved: number[] = []
    const result = await runVisualUnderstandingBatches(input(14), testGateway, 'test-model', {
      analyzeBatch: async batch => localCheckpoint(batch.panels.length),
      onBatch: async (_checkpoint, batchIndex) => { saved.push(batchIndex) },
    })
    expect(saved).toEqual([1, 2, 3])
    expect(result.visuals.candidateVisuals.map(visual => visual.sourceIndex)).toEqual(Array.from({ length: 14 }, (_, index) => index + 1))
    expect(result.usage).toEqual({ inputTokens: 300, outputTokens: 30 })
  })

  it('已有第1批检查点时只调用第2批，已保存Token仍计入最终用量', async () => {
    const resumed = localCheckpoint(6, 120)
    resumed.analysis.candidateVisuals = resumed.analysis.candidateVisuals.map((visual, index) => ({ ...visual, sourceIndex: index + 1 }))
    const calls: number[] = []
    const saved: number[] = []
    const result = await runVisualUnderstandingBatches(input(8), testGateway, 'test-model', {
      resumeBatches: { 0: resumed },
      analyzeBatch: async (batch, _previous, plan) => { calls.push(plan.index); return localCheckpoint(batch.panels.length, 80) },
      onBatch: async (_checkpoint, batchIndex) => { saved.push(batchIndex) },
    })
    expect(calls).toEqual([1])
    expect(saved).toEqual([2])
    expect(result.visuals.candidateVisuals.map(visual => visual.sourceIndex)).toEqual(Array.from({ length: 8 }, (_, index) => index + 1))
    expect(result.usage).toEqual({ inputTokens: 200, outputTokens: 20 })
  })

  it('第2批失败时只持久化第1批，不把未完成批标成已保存', async () => {
    const saved: number[] = []
    await expect(runVisualUnderstandingBatches(input(14), testGateway, 'test-model', {
      analyzeBatch: async (batch, _previous, plan) => {
        if (plan.index === 1) throw new Error('synthetic batch failure')
        return localCheckpoint(batch.panels.length)
      },
      onBatch: async (_checkpoint, batchIndex) => { saved.push(batchIndex) },
    })).rejects.toThrow('synthetic batch failure')
    expect(saved).toEqual([1])
  })
})


describe('服务休眠后的同流恢复窗口', () => {
  it('计时器被休眠推迟时不另起模型流，给同一迭代器恢复窗口后再有界失败', async () => {
    let nextCalls = 0
    let suspensions = 0
    let closed = false
    const stream: AsyncIterable<string> = {
      [Symbol.asyncIterator]() {
        return {
          next: () => { nextCalls += 1; return new Promise(() => undefined) },
          return: () => { closed = true; return Promise.resolve({ done: true, value: undefined }) },
        }
      },
    }
    const pending = consumeTextStreamWithTimeout(stream, 20, undefined, {
      suspensionThresholdMs: 5, resumeGraceMs: 20,
      onSuspension: async () => { suspensions += 1 },
    })
    const until = Date.now() + 45
    while (Date.now() < until) { /* 模拟事件循环被运行环境暂停 */ }
    await expect(pending).rejects.toMatchObject({ name: 'AI_STREAM_IDLE_TIMEOUT', code: 'AI_STREAM_IDLE_AFTER_SUSPENSION' })
    expect(nextCalls).toBe(1)
    expect(suspensions).toBe(1)
    expect(closed).toBe(true)
  })
})
