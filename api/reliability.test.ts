import { describe, expect, it } from 'vitest'
import { netCreditDelta } from './credits'
import { canFinalizeRecoveryResult, mergeComicResult, mergePayload, previousUnderstandingTaskToReconcile } from './job-store'
import { buildRedrawDescription, redrawInput } from './redraw'

 describe('净额账务与并发合并', () => {
  it('失败退款后同号成功会重新净扣一次单价', () => {
    expect(netCreditDelta(80, 0)).toBe(80)
    expect(netCreditDelta(0, 80)).toBe(-80)
    expect(netCreditDelta(80, 0)).toBe(80)
    expect(netCreditDelta(80, 80)).toBe(0)
  })

  it('理解补差和失败净额归零使用同一口径', () => {
    expect(netCreditDelta(100, 0)).toBe(100)
    expect(netCreditDelta(60, 100)).toBe(-40)
    expect(netCreditDelta(160, 100)).toBe(60)
    expect(netCreditDelta(0, 160)).toBe(-160)
  })

  it('不同来源的检查点深度合并且不丢键', () => {
    const first = mergePayload({ checkpoints: { video: 1 }, understandingVisuals: { a: 1 } }, { checkpoints: { audio: 2 } })
    const second = mergePayload(first, { checkpoints: { analysis: 3 } })
    expect(second).toEqual({ checkpoints: { video: 1, audio: 2, analysis: 3 }, understandingVisuals: { a: 1 } })
  })

  it('明确换风格时采用新图片，不被上一风格的资产覆盖', () => {
    const merged = mergeComicResult(
      { creationMode: 'faithful', style: 'noir', aiStyle: 'ghibli', panels: [{ id: 'P1', styledImageKey: 'owned/noir.png', styledImage: '' }] },
      { creationMode: 'faithful', style: 'retro', aiStyle: 'ghibli', panels: [{ id: 'P1', styledImageKey: undefined, styledImage: 'data:image/jpeg;base64,new', caption: '保留' }] },
    )
    expect(merged.panels[0].styledImageKey).toBeUndefined()
    expect(merged.panels[0].styledImage).toBe('data:image/jpeg;base64,new')
    expect(merged.panels[0].caption).toBe('保留')
  })

  it('同风格但规则升级或明确回到原片时，不保留旧漫画资产', () => {
    const current = { creationMode: 'redraw', aiStyle: 'katsura', redrawRecipeVersion: 'manga-v2', panels: [{ id: 'P1', styledImageKey: 'owned/old.png', styledImage: '' }] }
    const incoming = { creationMode: 'redraw', aiStyle: 'katsura', redrawRecipeVersion: 'manga-v3', panels: [{ id: 'P1', styledImageKey: undefined, styledImage: '', redrawStatus: 'pending' }] }
    const merged = mergeComicResult(current, incoming)
    expect(merged.panels[0].styledImageKey).toBeUndefined()
    expect(merged.panels[0].styledImage).toBe('')
  })

  it('旧页面结果不能清除服务端已经保存的成功格资产', () => {
    const merged = mergeComicResult(
      { title: '旧', panels: [{ id: 'P1', styledImageKey: 'owned/styled.png', styledImage: '' }] },
      { title: '新', panels: [{ id: 'P1', styledImageKey: undefined, styledImage: undefined, caption: '编辑' }] },
    )
    expect(merged.panels[0].styledImageKey).toBe('owned/styled.png')
    expect(merged.panels[0].caption).toBe('编辑')
  })
})


describe('AI 非写实二维漫画重绘约束', () => {
  it('六种风格都必须重建漫画视觉，不允许退回写实摄影', () => {
    for (const style of ['ghibli', 'hojo', 'toriyama', 'katsura', 'american', 'vermilion'] as const) {
      const input = redrawInput.parse({ style, scene: '雨夜街道', action: '人物骑车前行', image: 'data:image/jpeg;base64,AA==' })
      const prompt = buildRedrawDescription(input, 1)
      expect(prompt).toContain('非写实二维漫画重绘')
      expect(prompt).toContain('必须重建全部视觉像素')
      expect(prompt).toContain('绝不能把写实摄影材质带入结果')
      expect(prompt).toContain('人物数量、身份和关系不得改变')
      expect(prompt).not.toContain('写实成年人体')
    }
  })
})


describe('理解未完成时的最终保存与旧账核对', () => {
  const oldDegradedResult = {
    creationMode: 'redraw',
    panels: [
      { id: 'P1', redrawStatus: 'degraded', styledImageKey: undefined },
      { id: 'P2', redrawStatus: 'degraded', styledImageKey: undefined },
      { id: 'P3', redrawStatus: 'degraded', styledImageKey: undefined },
    ],
  }

  it('没有理解检查点时拒绝伪断点续作完成，但保留明确基础稿保存语义', () => {
    expect(canFinalizeRecoveryResult({ checkpoints: {} }, oldDegradedResult, '断点续作完成，漫画已保存')).toBe(false)
    expect(canFinalizeRecoveryResult({ checkpoints: {} }, oldDegradedResult, '原片基础稿已保存，AI 漫画格待重试')).toBe(true)
    expect(canFinalizeRecoveryResult({ checkpoints: {} }, oldDegradedResult, '新风格已处理')).toBe(true)
  })

  it('理解已完成时允许保存部分重绘失败的可读降级稿', () => {
    const payload = { understanding: { title: '雨夜车票' }, checkpoints: { understandingCompleteAt: '2026-12-28T08:00:00Z' } }
    expect(canFinalizeRecoveryResult(payload, oldDegradedResult, '断点续作完成，漫画已保存')).toBe(true)
  })

  it('换任务号前找出旧任务，旧净额100应退回100而不是再扣一次', () => {
    const payload = { understandingTaskId: 'old-task', submittedAt: '2026-12-28T06:25:53Z' }
    expect(previousUnderstandingTaskToReconcile(payload, 'next-task')).toBe('old-task')
    expect(previousUnderstandingTaskToReconcile(payload, 'old-task')).toBe('')
    expect(previousUnderstandingTaskToReconcile({ ...payload, understanding: {} }, 'next-task')).toBe('')
    expect(netCreditDelta(0, 100)).toBe(-100)
  })
})


describe('分批视觉检查点合并', () => {
  it('后续批次深度合并保留前批，最终完成才清理部分检查点和用量', () => {
    const first = mergePayload(
      { understandingVisualBatches: { 0: { analysis: { candidateVisuals: [{ sourceIndex: 1 }] }, usage: { inputTokens: 100, outputTokens: 10 } } } },
      { understandingVisualBatches: { 1: { analysis: { candidateVisuals: [{ sourceIndex: 7 }] }, usage: { inputTokens: 80, outputTokens: 8 } } } },
    )
    expect(Object.keys(first.understandingVisualBatches)).toEqual(['0', '1'])
    expect(first.understandingVisualBatches[0].usage.inputTokens).toBe(100)
    const completed = mergePayload(first, { understandingVisualBatches: undefined, understandingVisualUsage: undefined, understandingAnalysisUsage: undefined })
    expect(completed.understandingVisualBatches).toBeUndefined()
    expect(completed.understandingVisualUsage).toBeUndefined()
    expect(completed.understandingAnalysisUsage).toBeUndefined()
  })
})
