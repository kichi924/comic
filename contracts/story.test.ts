import { describe, expect, it } from 'vitest'
import { backfillResultNarrative, backfillVisualNarrative, enhancementDecision, normalizeGeneratedStoryTitle, plan, reviewWindows, storyTitleFromEvidence, timeline, type StoryEvent, type StoryFrame } from './story'

const frames: StoryFrame[] = Array.from({ length: 10 }, (_, index) => ({ id: `F${index + 1}`, time: index, usable: index !== 3 }))
const event = (patch: Partial<StoryEvent> = {}): StoryEvent => ({ id: 'E1', start: 0, end: 2, frames: ['F1', 'F2'], actor: 'P1', before: '手中', action: '移动物品', after: '桌面', importance: 4, ...patch })

describe('事件时间线与确定性基础稿', () => {
  it('过滤无有效画面、重复事件与越界证据', () => {
    const result = timeline(frames, [event(), event(), event({ id: 'E2', frames: ['F4'] }), event({ id: 'E3', start: 8, end: 30 })], 9)
    expect(result.events.map(item => item.id)).toEqual(['E1'])
    expect(result.rejected).toEqual(['E1', 'E2', 'E3'])
  })

  it('只建议同一角色状态变化的补看窗口', () => {
    const rows = [event({ end: 2 }), event({ id: 'E2', start: 6, end: 7, before: '地面', frames: ['F7'] })]
    expect(reviewWindows(rows, 2)).toEqual([3, 4])
    expect(reviewWindows(rows, 0)).toEqual([])
  })

  it('保持时间顺序、页格约束与稳定格号', () => {
    const first = plan(frames, [event()], 9, 'video-v1')
    const second = plan(frames, [event()], 9, 'video-v1')
    expect(first).toEqual(second)
    expect(first.pages.flatMap(page => page.panels).map(panel => panel.time)).toEqual([0, 4, 9])
    expect(first.pages.every(page => page.panels.length >= 2 && page.panels.length <= 5)).toBe(true)
    expect(first.pages[0].panels[0].panelId).toBe(JSON.stringify(['video-v1', 'F1']))
  })

  it('单格失败可继续，未知费用必须先对账且不自动重发', () => {
    expect(enhancementDecision('isolated', true)).toEqual({ keepBase: true, continueQueue: true, reconcile: false, retryAutomatically: false })
    expect(enhancementDecision('unknown', true)).toEqual({ keepBase: true, continueQueue: false, reconcile: true, retryAutomatically: false })
  })

  it('旧空白理解和成稿按原事实回填，保留已有文案与对白', () => {
    const old = {
      sourceFacts: [{ id: 'f1', fact: '旅人握着车票', sourceIndexes: [1] }, { id: 'f2', fact: '旅人望向窗外', sourceIndexes: [2] }],
      candidateVisuals: [{ action: '握车票' }, { action: '望窗外' }],
      pages: [{ panels: [{ sourceIndex: 1, factIds: ['f1'], caption: '' }, { sourceIndex: 2, factIds: ['f2'], caption: '' }] }],
      panels: [{ sourceIndex: 1, factIds: ['f1'], caption: '', dialogue: '走吧' }, { sourceIndex: 2, factIds: ['f2'], caption: '', dialogue: '' }],
    }
    const narrative = backfillVisualNarrative(old)
    expect(narrative.panels.map(panel => panel.caption)).toEqual(['旅人握着车票', '旅人望向窗外'])
    expect(narrative.panels[0].dialogue).toBe('走吧')
    const result = backfillResultNarrative({ panels: [{ caption: '', dialogue: '走吧' }, { caption: '手动修改', dialogue: '' }] }, old)
    expect(result.panels.map(panel => panel.caption)).toEqual(['旅人握着车票', '手动修改'])
    expect(old.panels[0].caption).toBe('')
  })
})


describe('整片故事标题', () => {
  it('保留模型给出的故事标题，拒绝文件名和通用名', () => {
    expect(normalizeGeneratedStoryTitle('雨夜车票', ['旅人带着车票乘车'])).toBe('雨夜车票')
    expect(normalizeGeneratedStoryTitle('story.mp4', ['旅人带着车票乘车'])).toBe('旅人带着车票乘车')
    expect(normalizeGeneratedStoryTitle('原片漫画', ['末班车驶过雨夜'])).toBe('末班车驶过雨夜')
  })

  it('降级时也从全片证据概括，不使用文件名', () => {
    expect(storyTitleFromEvidence(['旅人带着车票乘车；末班车驶向雨夜'])).toBe('旅人带着车票乘车')
    expect(storyTitleFromEvidence(['clip-01.mp4'], '未命名故事')).toBe('未命名故事')
    expect(storyTitleFromEvidence([], '未命名故事')).toBe('未命名故事')
  })
})

it('重新打开 AI 漫画时不恢复作者主动删掉的旁白',async()=>{
  const { backfillResultNarrative }=await import('./story')
  const result=backfillResultNarrative({panels:[{caption:'',captionEdited:true}]},{panels:[{sourceIndex:1,caption:'旧旁白'}]})
  expect(result.panels[0].caption).toBe('')
})
