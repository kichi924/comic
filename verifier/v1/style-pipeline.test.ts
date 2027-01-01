import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AI_STYLE_IDS, REDRAW_RECIPE_VERSION } from '../../contracts/comic-rules'
import { AI_STYLES, STYLES } from '../../src/lib/styles'
import { STYLE_SHOWCASE, styleShowcaseImage } from '../../src/lib/style-showcase'
import { hasDisplayableComicImage, shouldUseOriginalVideo } from '../../src/lib/comic'
import { degradePanelToOriginal, hasCompleteRedrawAsset, resetPanelForRedraw } from '../../src/lib/redraw-state'
import { buildRedrawDescription, redrawInput, redrawPanel } from '../../api/redraw'
import { failedRedrawsNeedingSettlement, matchesRedrawBatch } from '../../api/job-store'
import { netCreditDelta } from '../../api/credits'

const review = vi.hoisted(() => vi.fn())
vi.mock('../../api/manga-review', () => ({ reviewGeneratedPanel: review }))
vi.mock('../../api/lib/storage', () => ({
  storage: {
    getPresignedUrl: vi.fn(async () => ({ url: 'https://reference.test/frame.jpg' })),
    uploadFile: vi.fn(async () => ({ key: 'unused', size: 0 })),
  },
}))

const directionMarkers = {
  ghibli: '深棕手绘线',
  hojo: '纯黑白漫画灰阶',
  toriyama: '动感少年漫画方向',
  katsura: '90年代都会恋曲漫画方向',
  american: '受控半色调网点',
  vermilion: '朱红#D92D25',
} as const

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('v1 全风格定义与提示词冲突', () => {
  it('界面六种 AI 风格与服务端白名单一一对应，本地十一种风格不混入', () => {
    expect(AI_STYLES.map(item => item.id).sort()).toEqual([...AI_STYLE_IDS].sort())
    expect(STYLES).toHaveLength(11)
    expect(STYLE_SHOWCASE.filter(item => item.creationMode === 'redraw')).toHaveLength(6)
    expect(STYLE_SHOWCASE.filter(item => item.creationMode === 'faithful')).toHaveLength(11)
    const aiPreviews = STYLE_SHOWCASE.filter(item => item.creationMode === 'redraw').map(styleShowcaseImage)
    expect(new Set(aiPreviews).size).toBe(6)
    expect(aiPreviews.every(path => !path.includes('/local-'))).toBe(true)
  })

  it('脸部和关键道具坐标进入真实生成描述', () => {
    const input = redrawInput.parse({ style: 'katsura', scene: '咖啡店', action: '人物把信放到桌上', image: 'data:image/jpeg;base64,AA==', faceBox: { x: 20, y: 10, width: 16, height: 20 }, keyObjectBox: { x: 58, y: 62, width: 24, height: 18 } })
    const prompt = buildRedrawDescription(input, 0)
    expect(prompt).toContain('说话人物脸部约位于画面 x=20%、y=10%、宽=16%、高=20%')
    expect(prompt).toContain('关键道具约位于画面 x=58%、y=62%、宽=24%、高=18%')
    expect(prompt).toContain('远离脸部与关键道具的位置保留低细节安全区')
  })

  it('六种风格都有独立视觉锚点，且没有桂正和旧版写实冲突词', () => {
    for (const style of AI_STYLE_IDS) {
      const input = redrawInput.parse({ style, scene: '雨夜街道', action: '人物骑车前行', visualMood: '写实摄影电影光', image: 'data:image/jpeg;base64,AA==' })
      const prompt = buildRedrawDescription(input, 0)
      expect(prompt).toContain(directionMarkers[style])
      expect(prompt).toContain('非写实二维漫画重绘')
      expect(prompt).toContain('不能覆盖首要目标和所选漫画母版')
      expect(prompt).not.toContain('柔和都市电影光')
      expect(prompt).not.toContain('真实而略微美型')
      expect(prompt).not.toContain('写实成年人体')
    }
  })
})

describe('v1 六种 AI 风格的合成图像模型链路', () => {
  it('每个风格都实际构造并发送 generate_image 请求，且通过图片内容校验', async () => {
    vi.stubEnv('KIMI_AGENTGW_BASE_URL', 'https://gateway.test')
    vi.stubEnv('KIMI_AGENTGW_API_KEY', 'synthetic-test-only')
    const generatedBytes = readFileSync(new URL('../../public/styles/style-3.jpg', import.meta.url))
    const requests: Array<ReturnType<typeof import('../../api/redraw').buildGenerateImagePayload>> = []
    const fetchMock = vi.fn(async (resource: unknown, init?: RequestInit) => {
      const url = String(resource)
      if (url === 'https://reference.test/frame.jpg') return new Response(null, { status: 200 })
      if (url === 'https://gateway.test/tools') {
        requests.push(JSON.parse(String(init?.body)))
        return new Response(JSON.stringify({ is_success: true, media: { url: 'https://cdn.test/generated.jpg' } }), { status: 200 })
      }
      if (url === 'https://cdn.test/generated.jpg') return new Response(generatedBytes, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': String(generatedBytes.length) } })
      throw new Error(`Unexpected synthetic URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    for (const style of AI_STYLE_IDS) {
      const events: string[] = []
      const output = await redrawPanel(
        redrawInput.parse({ style, scene: '雨夜街道', action: '人物骑车前行', imageKey: 'owned/source.jpg' }),
        async event => { events.push(`${event.stage}:${event.status}`) },
      )
      expect(output.startsWith('data:image/jpeg;base64,')).toBe(true)
      expect(events).toContain('upstream:started')
      expect(events).toContain('upstream:completed')
      expect(events).toContain('validated:completed')
    }

    expect(review).toHaveBeenCalledTimes(6)
    expect(requests).toHaveLength(6)
    requests.forEach((request, index) => {
      const style = AI_STYLE_IDS[index]
      expect(request.method).toBe('generate_image')
      expect(request.params.description).toContain(directionMarkers[style])
      expect(request.params.reference_image_urls).toEqual(['https://reference.test/frame.jpg'])
    })
    review.mockRejectedValueOnce(new Error('未通过漫画质检'))
    await expect(redrawPanel(redrawInput.parse({style:'katsura',scene:'人物',action:'回头', imageKey:'owned/source.jpg'}))).rejects.toThrow('未通过漫画质检')
    expect(requests).toHaveLength(7)
  }, 30000)
})

describe('v1 图像模型超时可定位', () => {
  const baseInput = () => redrawInput.parse({ style: 'katsura', scene: '雨夜街道', action: '人物骑车前行', imageKey: 'owned/source.jpg' })
  const timeout = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
  const setup = () => {
    vi.stubEnv('KIMI_AGENTGW_BASE_URL', 'https://gateway.test')
    vi.stubEnv('KIMI_AGENTGW_API_KEY', 'synthetic-test-only')
  }

  it('模型请求超时明确记录 upstream.failed，不伪装成完成', async () => {
    setup()
    vi.stubGlobal('fetch', vi.fn(async (resource: unknown) => {
      if (String(resource) === 'https://reference.test/frame.jpg') return new Response(null, { status: 200 })
      throw timeout()
    }))
    const events: string[] = []
    await expect(redrawPanel(baseInput(), async event => { events.push(`${event.stage}:${event.status}`) })).rejects.toThrow('180 秒')
    expect(events).toContain('upstream:failed')
    expect(events).not.toContain('validated:completed')
  })

  it('生成图下载超时明确记录 download.failed，不保存为漫画', async () => {
    setup()
    vi.stubGlobal('fetch', vi.fn(async (resource: unknown) => {
      const url = String(resource)
      if (url === 'https://reference.test/frame.jpg') return new Response(null, { status: 200 })
      if (url === 'https://gateway.test/tools') return new Response(JSON.stringify({ is_success: true, media: { url: 'https://cdn.test/generated.jpg' } }), { status: 200 })
      throw timeout()
    }))
    const events: string[] = []
    await expect(redrawPanel(baseInput(), async event => { events.push(`${event.stage}:${event.status}`) })).rejects.toThrow('下载超过 60 秒')
    expect(events).toContain('upstream:completed')
    expect(events).toContain('download:failed')
    expect(events).not.toContain('validated:completed')
  })
})

describe('v1 原片、漫画资产与显示状态隔离', () => {
  const original = { image: '/original.jpg', imageKey: 'original', styledImage: '/original.jpg', styledImageKey: 'original', redrawStatus: 'pending' as const, redrawError: '旧错误' }

  it('AI 等待格和降级格没有 styled 资产，不保留旧风格图', () => {
    const pending = resetPanelForRedraw({ ...original, styledImage: '/old-ai.jpg', styledImageKey: 'old-ai', redrawStatus: 'complete' as const, redrawStyle: 'hojo', redrawRecipeVersion: 'manga-v2' })
    expect(pending).toMatchObject({ styledImage: '', styledImageKey: undefined, redrawStatus: 'pending', redrawError: undefined, redrawStyle: undefined, redrawRecipeVersion: undefined })
    const degraded = degradePanelToOriginal(pending, '模型超时')
    expect(degraded).toMatchObject({ styledImage: '', styledImageKey: undefined, redrawStatus: 'degraded', redrawError: '模型超时' })
    expect(hasCompleteRedrawAsset(degraded)).toBe(false)
  })

  it('只有完成状态且实际有独立可读图时才显示 AI 漫画', () => {
    expect(hasCompleteRedrawAsset({ ...original, redrawStatus: 'complete', styledImage: '/original.jpg' })).toBe(false)
    expect(hasCompleteRedrawAsset({ ...original, redrawStatus: 'complete', styledImage: '/manga.jpg', styledImageKey: 'manga' })).toBe(true)
    const provenance = { ...original, redrawStatus: 'complete' as const, styledImage: '/manga.jpg', styledImageKey: 'manga', redrawStyle: 'katsura', redrawRecipeVersion: 'manga-v3' }
    expect(hasCompleteRedrawAsset(provenance, { style: 'katsura', recipeVersion: 'manga-v3' })).toBe(true)
    expect(hasCompleteRedrawAsset({ ...provenance, redrawStyle: 'hojo' }, { style: 'katsura', recipeVersion: 'manga-v3' })).toBe(false)
    expect(hasCompleteRedrawAsset({ ...provenance, redrawRecipeVersion: 'manga-v2' }, { style: 'katsura', recipeVersion: 'manga-v3' })).toBe(false)
    expect(hasDisplayableComicImage({ ...original, styledImage: '/stale.jpg', styledImageKey: 'stale', redrawStatus: 'pending' })).toBe(false)
    expect(hasDisplayableComicImage({ ...original, styledImage: '/manga.jpg', styledImageKey: 'manga', redrawStatus: 'complete' })).toBe(true)
  })

  it('等待格即使残留旧资产也允许明确显示原片，不用旧漫画盖住', () => {
    const moving = { ...original, styledImage: '/stale.jpg', styledImageKey: 'stale', motionEnabled: true, motionType: 'video' as const, motionSrc: 'blob:original', redrawStatus: 'processing' as const }
    expect(shouldUseOriginalVideo(moving)).toBe(true)
    expect(shouldUseOriginalVideo({ ...moving, redrawStatus: 'complete' as const })).toBe(false)
  })

  it('晚到的旧风格或旧规则结果不能写入当前批次', () => {
    const current = { creationMode: 'redraw', aiStyle: 'katsura', redrawRecipeVersion: 'manga-v3' }
    expect(matchesRedrawBatch(current, { style: 'katsura', recipeVersion: 'manga-v3' })).toBe(true)
    expect(matchesRedrawBatch({ ...current, aiStyle: 'hojo' }, { style: 'katsura', recipeVersion: 'manga-v3' })).toBe(false)
    expect(matchesRedrawBatch({ ...current, redrawRecipeVersion: 'manga-v2' }, { style: 'katsura', recipeVersion: 'manga-v3' })).toBe(false)
    expect(matchesRedrawBatch({ ...current, creationMode: 'faithful' }, { style: 'katsura', recipeVersion: 'manga-v3' })).toBe(false)
  })

  it('新版重试只挑选未确认退款的旧失败账，并保证新旧合计只净扣一次', () => {
    const failed = { taskId: 'old-failed', status: 'failed', refunded: false }
    const tasks = {
      a: failed,
      duplicate: failed,
      refunded: { taskId: 'old-refunded', status: 'failed', refunded: true },
      processing: { taskId: 'processing', status: 'processing', refunded: false },
    }
    expect(failedRedrawsNeedingSettlement(tasks)).toEqual([failed])
    const oldSettled = 80
    const refundDelta = netCreditDelta(0, oldSettled)
    expect(refundDelta).toBe(-80)
    const oldAfterReview = oldSettled + refundDelta
    expect(oldAfterReview).toBe(0)
    expect(netCreditDelta(80, oldAfterReview)).toBe(80)
    expect(oldAfterReview + netCreditDelta(80, oldAfterReview)).toBe(80)
  })

  it('本轮规则版本已升级为 manga-v6，隔离旧提示词缓存', () => {
    expect(REDRAW_RECIPE_VERSION).toBe('manga-v6')
  })
})
