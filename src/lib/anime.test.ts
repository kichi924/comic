import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isAnimeStyle, isFilmStyle } from './styles'
import { STYLE_SHOWCASE, styleShowcaseImage } from './style-showcase'
import { stylizeFramesDetailed } from './comic'

describe('AI 日漫与电影胶片', () => {
  it('每个免费样张都有原图和独立处理结果', () => {
    const items = STYLE_SHOWCASE.filter(s => s.creationMode === 'faithful')
    expect(items.filter(s => isAnimeStyle(s.id))).toHaveLength(4)
    expect(items.filter(s => isFilmStyle(s.id))).toHaveLength(8)
    const digests = new Set<string>()
    for (const item of items) {
      const source = readFileSync('public/styles/scene-' + item.sample + '.webp')
      const frame = readFileSync('public' + styleShowcaseImage(item))
      expect(source.subarray(8, 12).toString()).toBe('WEBP')
      expect(frame.readUInt16BE()).toBe(0xffd8)
      expect(frame.length).toBeGreaterThan(5000)
      digests.add(createHash('sha256').update(frame).digest('hex'))
    }
    expect(digests.size).toBe(items.length)
  })
  it('服务端与浏览器打包同一版线稿权重', () => {
    const hash = createHash('sha256').update(readFileSync('public/ink-v1/anime.onnx')).digest('hex')
    expect(hash).toBe('3f2bd78a0531373fe2d35e35b6eb53ff1cbb425dfda156c156aff86bbd5bd385')
  })
  it('模型流程缺失原帧时停止，不缓存错误结果', async () => {
    const cache = new Map<string, string>()
    await expect(
      stylizeFramesDetailed(
        [
          { id: '1', image: '' },
          { id: '2', image: '' },
        ],
        'mangaSketch',
        cache,
        2,
        'local'
      )
    ).rejects.toThrow('缺少原帧')
    expect(cache.size).toBe(0)
  })
})
