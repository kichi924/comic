import { describe, expect, it } from 'vitest'
import { applyAudioToReadableDraft, applyComicVoice, frameToReadablePanel } from './readable-draft'
import { parseSubtitles } from './subtitles'

function strip(count = 6) {
  return Array.from({ length: count }, (_, index) => frameToReadablePanel({
    id: 'F' + index, time: index * 2 + 1, image: 'frame' + index,
    metrics: { brightness: .5, saturation: .24, warmth: .02, motion: .03 },
  }))
}

describe('无台词时的漫画配文', () => {
  it('保持素材与证据不变，开场与结尾用旁白，气泡落在动作附近，拟声字不连发', () => {
    const draft = strip(9)
    draft[4].metrics.motion = .39
    const result = applyComicVoice(draft, { mode: 'story' })
    expect(draft[0].caption).toBe('')
    expect(result[0].captionSource).toBe('创作配文')
    expect(result.at(-1)?.captionSource).toBe('创作配文')
    const conversation = result.filter(p => p.dialogue)
    expect(conversation).toHaveLength(2)
    expect(conversation[1]).toBe(result[4])
    for (const p of conversation) {
      expect(p).toMatchObject({ dialogueSource: '创作配文', speaker: '', dialogueTranscriptIndex: null })
    }
    expect(result[4].sfx).toBe('唰——')
    expect(result.some((p, i) => p.sfx && result[i + 1]?.sfx)).toBe(false)
    expect(result.map(p => p.time)).toEqual(draft.map(p => p.time))
    expect(applyComicVoice(result, { mode: 'story' })).toEqual(result)
  })
  it('明暗方向改变文案，保留仅旁白、无声音字和原文三个选择', () => {
    const draft = strip()
    draft[0].metrics.brightness = .1
    const light = applyComicVoice(draft, { mode: 'caption', sfx: false })
    expect(light.some(p => p.caption)).toBe(true)
    expect(light.every(p => !p.dialogue && !p.sfx)).toBe(true)
    expect(applyComicVoice([...draft].reverse(), { mode: 'caption' })[0].caption).not.toBe(light[0].caption)
    expect(applyComicVoice(draft, { mode: 'source' })).toEqual(draft)
    expect(applyComicVoice(draft, { mode: 'source', sfx: true }).some(p => p.sfx)).toBe(true)
  })
  it('无格、两格及较长竖漫有界，已关闭的声音字不再出现', () => {
    expect(applyComicVoice([], { mode: 'story' })).toEqual([])
    for (const n of [2, 3, 6, 14, 25]) {
      const input = strip(n)
      input[1].sfxDisabled = true
      const result = applyComicVoice(input, { mode: 'story' })
      expect(result[1].sfx).toBe('')
      expect(result.some(p => p.caption)).toBe(true)
      expect(result.filter(p => p.dialogue)).toHaveLength(2)
      expect(result.filter(p => p.sfx).length).toBeLessThanOrEqual(3)
      expect(result.every(p => p.caption.length <= 28 && p.dialogue.length <= 48 && p.sfx.length <= 8)).toBe(true)
    }
  })
  it('示例按时间而非数组序号配词，漏选中间一幕不影响后面的镜头', () => {
    const sample = strip().filter(p => p.time !== 5)
    const result = applyComicVoice(sample, { mode: 'story', demo: true })
    expect(result[2].caption).toContain('信')
    expect(result[3].sfx).toBe('叩叩')
    expect(result[4].dialogue).toContain('伞')
    expect(applyComicVoice(sample, { mode: 'story' }).some(p => p.dialogue.includes('伞'))).toBe(false)
  })
  it('不在字幕、语音或已编辑作品上补写台词，未能分配的原句也不能用虚构台词代替', () => {
    const draft = strip()
    expect(applyComicVoice(draft, { mode: 'story', hasTranscript: true, sfx: false })).toEqual(draft)
    draft[1].caption = '我的原句'
    expect(applyComicVoice(draft, { mode: 'story', sfx: false })).toEqual(draft)
  })
})

describe('原声与导入的声音字', () => {
  function transcribe(...lines: string[]) {
    return applyAudioToReadableDraft(strip(lines.length), {
      status: 'recognized', source: 'asr', transcript: lines.join(' '),
      segments: lines.map((text, i) => ({ text, start: 2 * i + .5, end: 2 * i + 1.5 })),
    })
  }
  it('短问句、近邻回答和直接招呼保留原句且不编造说话人', () => {
    const lines = ['还有多久到？', '马上就到了。', '你在这里等我吗', '我在等你呀！', '谢谢', 'Can you hear me?']
    const result = transcribe(...lines)
    result.forEach((panel, i) => {
      expect(panel).toMatchObject({
        dialogue: lines[i], speaker: '', caption: '', dialogueSource: '语音对白', dialogueTranscriptIndex: i + 1,
      })
    })
  })
  it('无标点的第一人称和问句可入气泡，短答只跟随相邻问句', () => {
    const lines = ['我好想吃冰淇淋', '你要什么口味', '草莓味', '香草味']
    const result = transcribe(...lines)
    expect(result.map(p => p.dialogue)).toEqual([...lines.slice(0, 3), ''])
    expect(result.at(-1)?.caption).toBe('香草味')
  })
  it('明确的旁白、引述、多轮混合和普通描述不归给人物', () => {
    const result = transcribe('旁白：他走哪儿去了？', '她问我是否愿意？', '有人吗？在。', '我们来到了西湖。')
    expect(result.map(p => p.caption)).toEqual(['他走哪儿去了？', '她问我是否愿意？', '有人吗？在。', '我们来到了西湖。'])
    expect(result.every(p => !p.dialogue && p.captionSource === '原声转写')).toBe(true)
  })
  it('导入明确的短拟声语不占用字幕和对白栏，三条均有出处', () => {
    const cues = ['旁白：天快亮了。', '阿琪：你回来啦！', '音效：咚咚']
    const text = cues.map(line => '00:00.000 --> 00:02.000\n' + line).join('\n\n')
    const result = applyAudioToReadableDraft(strip(2), parseSubtitles(text))
    expect(result[0]).toMatchObject({
      caption: '天快亮了。', captionTranscriptIndex: 1, dialogue: '你回来啦！', speaker: '阿琪',
      dialogueTranscriptIndex: 2, sfx: '咚咚', sfxTranscriptIndex: 3,
    })
    expect(applyComicVoice(result, { mode: 'source', sfx: false })).toEqual(result)
  })
  it('音效标签过长时保留原文，不将标签当作人名或截断声音字', () => {
    const audio = parseSubtitles('00:00.000 --> 00:02.000\n拟声词：汽车开过大桥的声音。')
    expect(applyAudioToReadableDraft(strip(2), audio)[0]).toMatchObject({
      caption: '拟声词：汽车开过大桥的声音。', speaker: '', sfx: '', dialogue: '',
    })
  })
})
