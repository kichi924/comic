import { describe, expect, it } from 'vitest'
import { buildFallbackStoryboard, normalizeNarrativeAudio, reconcileStoryboardAudio, understandingCompletionBudget, understandingErrorMetadata } from './video-understanding'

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
  const input: any = { duration: 60, panels: transcriptSegments.map((_, index) => ({ time: index, image: 'data:image/jpeg;base64,AA==' })), transcriptSegments }
  const visuals: any = { characterBible: '', visualMood: '', candidateVisuals: transcriptSegments.map(() => ({ speaker: '' })) }

  it('没有可见说话者时把人物气泡改为原声旁白，不再制造不可能通过的分镜', () => {
    const narrative: any = {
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
    const oneInput: any = { ...input, transcriptSegments: [{ start: 0, end: 1, text: '走吧' }] }
    const oneVisuals: any = { ...visuals, candidateVisuals: [{ speaker: '男孩' }] }
    const analysis: any = { candidateVisuals: oneVisuals.candidateVisuals, dialogueCoverage: [{ segmentIndex: 1, treatment: '保留原句', panelSourceIndexes: [1], reason: '可见说话者' }] }
    const pages: any = [{ page: 1, panels: [
      { sourceIndex: 1, caption: '', dialogue: '', dialogueSource: '无', dialogueTranscriptIndex: null },
      { sourceIndex: 1, caption: '', dialogue: '', dialogueSource: '无', dialogueTranscriptIndex: null },
    ] }]
    const result = reconcileStoryboardAudio(pages, oneInput, analysis)
    expect(result.pages[0].panels[0]).toMatchObject({ dialogue: '走吧', dialogueSource: '语音对白', dialogueTranscriptIndex: 1 })
  })

  it('说话画面未入选时保留原声旁白，而不是整次失败', () => {
    const oneInput: any = { ...input, transcriptSegments: [{ start: 0, end: 1, text: '走吧' }] }
    const analysis: any = { candidateVisuals: [{ speaker: '男孩' }, { speaker: '' }], dialogueCoverage: [{ segmentIndex: 1, treatment: '保留原句', panelSourceIndexes: [1], reason: '可见说话者' }] }
    const pages: any = [{ page: 1, panels: [
      { sourceIndex: 2, caption: '', dialogue: '', dialogueSource: '无', dialogueTranscriptIndex: null },
      { sourceIndex: 2, caption: '', dialogue: '', dialogueSource: '无', dialogueTranscriptIndex: null },
    ] }]
    const result = reconcileStoryboardAudio(pages, oneInput, analysis)
    expect(result.dialogueCoverage[0].treatment).toBe('仅作旁白')
    expect(result.pages[0].panels[0].caption).toBe('走吧')
  })

  it('最终模型分镜异常时可用已保存事实构造两格兜底，不再整次作废', () => {
    const analysis: any = {
      candidateVisuals: [
        { scene: '厨房', action: '站立', composition: '', subjectBox: { x: 1, y: 1, width: 20, height: 40 }, faceBox: null },
        { scene: '餐桌', action: '坐下', composition: '', subjectBox: { x: 2, y: 1, width: 20, height: 40 }, faceBox: null },
      ],
      storyBeats: [{ id: 'b1', sourceIndexes: [1, 2], factIds: ['f1', 'f2'] }],
      sourceFacts: [{ id: 'f1', sourceIndexes: [1] }, { id: 'f2', sourceIndexes: [2] }],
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
