import { describe, expect, it } from 'vitest'
import { captionOutside, dialogueBubbleGeometry, dialogueTailSide, dialogueTailTarget, exportCaptionBand, getOverlayLayout, layoutPanel, panelAspectRatio, panelHeight, sfxFontSize } from './overlay-layout'
import type { ComicPanel } from '@/types'
import { sampleBudget, sampleTimestamps } from './video'
import { LOCAL_STYLE_RECIPES, mapWithConcurrency, shouldUseOriginalVideo, stylizeFramesDetailed } from './comic'
import { styleConfirmationState } from './style-showcase'

describe('阅读与导出共用画幅', () => {
  it('通栏、半栏、跨页格保持固定长宽比', () => {
    expect(panelHeight('full', 1000)).toBe(800)
    expect(panelHeight('half', 491)).toBe(640)
    expect(panelHeight('breakout', 1000)).toBe(1040)
    expect(panelHeight('full', 350) / 350).toBeCloseTo(1 / panelAspectRatio('full'))
    expect(panelHeight('half', 175) / 175).toBeCloseTo(1 / panelAspectRatio('half'))
  })
})

describe('按视频长度控制本地抽帧', () => {
  it('十二秒视频不再固定抽三十帧', () => {
    expect(sampleBudget(12)).toBe(12)
  })
  it('长视频保留最多三十个候选采样', () => {
    expect(sampleBudget(60)).toBe(30)
    expect(sampleBudget(180)).toBe(30)
  })
  it('极短视频仍满足候选画面的最低预算', () => {
    expect(sampleBudget(1)).toBe(10)
  })
  it('解码取帧时间递增且不会越过片尾', () => {
    const times = sampleTimestamps(12, sampleBudget(12))
    expect(times).toHaveLength(12)
    expect(times.every((time, index) => time >= 0 && time < 12 && (!index || time > times[index - 1]))).toBe(true)
  })
})


describe('所有漫画文字统一避让', () => {
  const panel = {
    caption: '雨落下的时候，他想起约定', dialogue: '你还记得吗？', ambience: '沙沙', sfx: '哗啦',
    layout: 'full', subjectBox: { x: 35, y: 30, width: 30, height: 35 },
  } as ComicPanel
  it('旁白、对白、环境声与大字拟声词都使用主体避让位置', () => {
    const layout = getOverlayLayout(panel, 0)
    for (const kind of ['caption', 'dialogue', 'ambience', 'sfx'] as const) {
      const point = layout[kind]
      expect(point.x).toBeGreaterThanOrEqual(4)
      expect(point.x).toBeLessThanOrEqual(96)
      expect(point.x < 35 || point.x > 65 || point.y < 30 || point.y > 65).toBe(true)
    }
  })
  it('安全范围内用户拖动后的明确位置优先于自动布局', () => {
    const moved = { ...panel, overlayPositions: { sfx: { x: 84, y: 82 } } }
    expect(getOverlayLayout(moved, 0).sfx).toMatchObject({ x: 84, y: 82 })
  })
  it('对白尾巴自动朝向主体，并允许用户明确覆盖方向', () => {
    const bubble = { ...getOverlayLayout(panel, 0).dialogue, x: 10, y: 47.5 }
    expect(dialogueTailSide(panel, bubble)).toBe('right')
    expect(dialogueTailTarget(panel, 'right')).toEqual({ x: 33.5, y: 48.2 })
    expect(dialogueTailSide({ ...panel, dialogueTail: 'top' }, bubble)).toBe('top')
  })
  it('对白优先指向脸部边沿，尖尾几何与实际气泡共用坐标', () => {
    const withFace = { ...panel, faceBox: { x: 45, y: 35, width: 12, height: 16 } }
    const bubble = { ...getOverlayLayout(withFace, 0).dialogue, x: 10, y: 43 }
    expect(dialogueTailSide(withFace, bubble)).toBe('right')
    expect(dialogueTailTarget(withFace, 'right')).toEqual({ x: 43.5, y: 43.32 })
    const geometry = dialogueBubbleGeometry(withFace, bubble)
    expect(geometry.side).toBe('right')
    expect(Number.isFinite(geometry.tip.x) && Number.isFinite(geometry.tip.y)).toBe(true)
    expect(geometry.width).toBeLessThan(66)
    expect(geometry.width).toBeGreaterThan(dialogueBubbleGeometry({ ...withFace, dialogue: '好' }, bubble).width)
  })
  it('脸部和桌上关键道具参与同一避让评分', () => {
    const protectedPanel = {
      ...panel, subjectBox: null,
      faceBox: { x: 4, y: 4, width: 22, height: 24 },
      keyObjectBox: { x: 5, y: 65, width: 25, height: 20 },
    } as ComicPanel
    const { frame, lettering } = layoutPanel(protectedPanel)
    const cap = lettering.find(item => item.kind === 'caption')!.rect
    const captionRect = {
      x: cap.x / frame.width * 100, y: cap.y / frame.height * 100,
      width: cap.width / frame.width * 100, height: cap.height / frame.height * 100,
    }
    const overlapArea = (box: { x: number, y: number, width: number, height: number }) => Math.max(0, Math.min(captionRect.x + captionRect.width, box.x + box.width) - Math.max(captionRect.x, box.x)) * Math.max(0, Math.min(captionRect.y + captionRect.height, box.y + box.height) - Math.max(captionRect.y, box.y))
    expect(overlapArea(protectedPanel.faceBox!)).toBe(0)
    expect(overlapArea(protectedPanel.keyObjectBox!)).toBe(0)
  })
  it('近景仅在脸部和关键道具无可避让时使用格内延展，导出同步预留高度', () => {
    const large = { ...panel, faceBox: { x: 8, y: 8, width: 84, height: 83 } }
    expect(captionOutside(large)).toBe(true)
    expect(exportCaptionBand(large, 1000)).toBeGreaterThan(0)
    expect(captionOutside({ ...large, layout: 'half' })).toBe(true)
    expect(captionOutside({ ...large, caption: '' })).toBe(false)
    expect(captionOutside({ ...large, dialogue: '', faceBox: { x: 0, y: 34, width: 100, height: 55 } })).toBe(false)
  })

  it('拟声字在人物占比较大时自动收小，不再使用固定巨字', () => {
    const normal = { ...panel, subjectBox: { x: 5, y: 5, width: 20, height: 20 } }
    const crowded = { ...panel, subjectBox: { x: 5, y: 5, width: 70, height: 70 } }
    expect(sfxFontSize(crowded)).toBeLessThan(sfxFontSize(normal))
    expect(sfxFontSize(panel)).toBeLessThanOrEqual(96)
    expect(sfxFontSize({ ...panel, layout: 'half' })).toBeLessThanOrEqual(64)
    expect(sfxFontSize({ ...panel, layout: 'breakout' })).toBeLessThanOrEqual(120)
  })
})


describe('本地漫画化有界并发', () => {
  it('保持结果顺序，同时限制峰值并发', async () => {
    let active = 0
    let peak = 0
    const values = await mapWithConcurrency([30, 5, 15, 1], 2, async delay => {
      active++
      peak = Math.max(peak, active)
      await new Promise(resolve => setTimeout(resolve, delay))
      active--
      return delay * 2
    })
    expect(values).toEqual([60, 10, 30, 2])
    expect(peak).toBe(2)
  })
  it('单张图片不创建多余工作器，空列表可直接完成', async () => {
    expect(await mapWithConcurrency([], 2, async value => value)).toEqual([])
    expect(await mapWithConcurrency([3], 2, async value => value + 1)).toEqual([4])
  })
})


describe('本地漫画化必须真实生效', () => {
  it('十一种风格拥有独立渲染参数，不再共用近似滤镜', () => {
    const recipes = Object.values(LOCAL_STYLE_RECIPES)
    expect(recipes).toHaveLength(11)
    expect(new Set(recipes.map(recipe => `${recipe.filter}|${recipe.levels}|${recipe.mix}|${recipe.line}|${recipe.tone}`)).size).toBe(11)
    expect(Math.min(...recipes.map(recipe => recipe.mix))).toBeGreaterThanOrEqual(.78)
  })

  it('原帧全部不可读时明确失败，不静默退回影视原图', async () => {
    await expect(stylizeFramesDetailed([{ id: 'P1', image: '' }], 'noir', new Map())).rejects.toThrow('未把原影视帧伪装成新风格')
  })
})


describe('漫画画面不被原视频覆盖', () => {
  const moving = { motionEnabled: true, motionType: 'video' as const, motionSrc: 'blob:original', image: '/original.jpg', imageKey: 'original' }
  it('没有独立漫画图时才允许播放原视频节选', () => {
    expect(shouldUseOriginalVideo(moving)).toBe(true)
    expect(shouldUseOriginalVideo({ ...moving, styledImage: '/original.jpg', styledImageKey: 'original' })).toBe(true)
  })
  it('本地或 AI 漫画一旦生成，旧任务也不能再播放原视频盖住漫画', () => {
    expect(shouldUseOriginalVideo({ ...moving, styledImage: '/comic.jpg', styledImageKey: 'comic' })).toBe(false)
    expect(shouldUseOriginalVideo({ ...moving, image: '', styledImage: '', styledImageKey: 'comic' })).toBe(false)
  })
})

describe('完成后换风格按钮状态', () => {
  it('选中不同风格且空闲时必须可用', () => {
    expect(styleConfirmationState(2, false, true, 'redraw')).toMatchObject({ disabled: false, label: '确认并按格重绘' })
  })
  it('后台生成时说明置灰原因，完成后同一选择自动可用', () => {
    expect(styleConfirmationState(2, true, true, 'redraw')).toMatchObject({ disabled: true })
    expect(styleConfirmationState(2, true, true, 'redraw').reason).toContain('重复扣费')
    expect(styleConfirmationState(2, false, true, 'redraw').disabled).toBe(false)
  })
  it('阅读页也能直接换风格，不必进入逐格编辑页', () => {
    expect(styleConfirmationState(3, false, true, 'redraw')).toMatchObject({ disabled: false, label: '确认并按格重绘' })
    expect(styleConfirmationState(3, false, false, 'redraw').disabled).toBe(true)
  })

  it('未改变风格时才提示需要重新选择', () => {
    expect(styleConfirmationState(2, false, false, 'redraw')).toMatchObject({ disabled: true })
    expect(styleConfirmationState(2, false, false, 'redraw').reason).toContain('不同')
  })
})
