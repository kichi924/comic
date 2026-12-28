import { describe, expect, it } from 'vitest'
import type { ComicPanel } from '@/types'
import { identityCandidates } from './identity-reference'

function panel(id: string, shot: string, subjectBox: ComicPanel['subjectBox']) {
  return { id, shot, subjectBox, faceBox: subjectBox, image: `data:image/jpeg;base64,${id}` } as ComicPanel
}

describe('角色颜色参考选帧', () => {
  it('优先选择能看清脸部与服饰的近景，而非远景或空镜', () => {
    const distant = panel('distant', '远景', { x: 10, y: 60, width: 15, height: 20 })
    const close = panel('close', '近景', { x: 25, y: 8, width: 45, height: 68 })
    const empty = { ...panel('empty', '特写', null), image: '' }
    const selected = identityCandidates([distant, empty, close])
    expect(selected.map(item => item.panel.id)).toEqual(['close', 'distant'])
  })

  it('没有确认人脸的空镜或遮挡画面不建立人物参考', () => {
    const umbrella = { ...panel('umbrella', '近景', { x: 20, y: 5, width: 60, height: 70 }), faceBox: null }
    expect(identityCandidates([umbrella])).toEqual([])
  })

  it('同一组候选始终得到稳定参考顺序，最多两张', () => {
    const panels = Array.from({ length: 5 }, (_, index) => panel(`p${index}`, '近景', { x: 20, y: 5, width: 50, height: 75 }))
    const first = identityCandidates(panels)
    const second = identityCandidates(panels)
    expect(first).toHaveLength(2)
    expect(first.map(item => item.panel.id)).toEqual(second.map(item => item.panel.id))
  })
})
