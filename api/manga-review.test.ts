import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assertManga, reviewGeneratedPanel, type MangaReview } from './manga-review'

const generate = vi.hoisted(() => vi.fn())
vi.mock('ai', () => ({ generateObject: generate }))
vi.mock('./video-understanding', () => ({
  prepareUnderstandingModel: async () => ({ gateway: () => ({}), modelId: 'vision' }),
}))
const drawn: MangaReview = { scene: 'illustration', people: 'all_drawn', faces: 'all_drawn' }
const street: MangaReview = { scene: 'illustration', people: 'none', faces: 'none' }
describe('重绘交付质检', () => {
  beforeEach(() => generate.mockReset())
  it('空镜、背影允许无脸，确认过人脸的分镜不能丢脸', () => {
    assertManga(street, false)
    assertManga({ ...drawn, faces: 'none' }, false)
    assertManga(drawn, true)
    expect(() => assertManga(street, true)).toThrow('质检')
  })
  it.each([
    { ...drawn, faces: 'photographic' },
    { ...drawn, people: 'photographic' },
    { ...drawn, scene: 'photo_or_filter' },
    { ...drawn, faces: 'uncertain' },
  ])('拒收照片、贴脸、滤镜和不确定结果 %j', async object => {
    generate.mockResolvedValueOnce({ object })
    await expect(reviewGeneratedPanel(Buffer.from('fake'), 'image/jpeg', false)).rejects.toThrow('未通过')
    expect(generate).toHaveBeenCalledTimes(1)
  })
  it('审核断连或不符合结构时，不发放成功状态也不重试', async () => {
    generate.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ object: {} })
    for (let i = 0; i < 2; i++)
      await expect(reviewGeneratedPanel(Buffer.from('fake'), 'image/png', true)).rejects.toThrow('无法确认')
    expect(generate).toHaveBeenCalledTimes(2)
    expect(generate.mock.calls[0][0].maxRetries).toBe(0)
  })
})
