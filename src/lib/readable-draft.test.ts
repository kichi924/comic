import { parseSubtitles } from './subtitles'
import { describe, expect, it } from 'vitest'
import { applyAudioToReadableDraft, buildReadableDraft, frameToReadablePanel } from './readable-draft'
import type { ExtractedFrame } from './video'

const frame = (index: number): ExtractedFrame => ({ id: `F${index * 1000}`, time: index, image: `data:image/jpeg;base64,${index}`, metrics: { brightness: .5, warmth: 0, saturation: .5, motion: 0 } })

describe('基础稿与 AI 候选索引', () => {
  it('基础稿稀疏选格后仍能按原候选序号还原任意 AI 分镜', () => {
    const frames = [frame(0), frame(1), frame(2), frame(3), frame(4)]
    const draft = buildReadableDraft(frames, 5, 'source-v1')
    expect(draft.panels.length).toBeLessThan(frames.length)
    const fifth = frameToReadablePanel(frames[4])
    expect(fifth.id).toBe('F4000')
    expect(fifth.time).toBe(4)
    expect(fifth.dialogue).toBe('')
  })

  it('AI 失败时基础稿仍保留真实原声旁白，不虚构人物对白', () => {
    const draft = buildReadableDraft([frame(0), frame(1), frame(2)], 3, 'audio-v1')
    const result = applyAudioToReadableDraft(draft.panels, {
      status: 'recognized', transcript: '我们到了', segments: [{ start: 0, end: 1, text: '我们到了' }],
    })
    expect(result.some(panel => panel.caption === '我们到了')).toBe(true)
    expect(result.every(panel => panel.dialogue === '' && panel.dialogueSource === '无')).toBe(true)
    expect(draft.panels.every(panel => panel.caption === '')).toBe(true)
  })
})


describe('字幕与本机分镜的时间对应', () => {
  it('同一帧内有旁白和带角色标签的对白，保留两条不同的证据', () => {
    const audio = parseSubtitles('1\r\n00:00:00,000 --> 00:00:02,000\r\n旁白：雨还没停。\r\n\r\n2\r\n00:00:00,200 --> 00:00:01,800\r\n小雨：你来啦！')
    const [panel] = applyAudioToReadableDraft([frameToReadablePanel(frame(1))], audio)
    expect(panel).toMatchObject({
      caption: '雨还没停。', captionSource: '导入字幕', captionTranscriptIndex: 1,
      dialogue: '你来啦！', speaker: '小雨', dialogueSource: '导入字幕', dialogueTranscriptIndex: 2,
    })
  })

  it('VTT 角色标签保留姓名和可见文本，多人同条不归给单个人物', () => {
    const audio = parseSubtitles('WEBVTT\n\n00:00.000 --> 00:01.000\n<v 小海><i>快看！</i></v>\n\n00:02.000 --> 00:03.000\n<v 小海>慢一点</v>\n<v 小鱼>来啦</v>')
    const [first,second] = applyAudioToReadableDraft([.5,2.5].map(i => frameToReadablePanel(frame(i))), audio)
    expect(first).toMatchObject({ dialogue: '快看！', speaker: '小海' })
    expect(second).toMatchObject({ dialogue: '', speaker: '' })
    expect(second.caption).toContain('小鱼')
  })

  it('无角色、说明性标签、画外音、ASR 交给旁白，噪声和重复字幕不占格', () => {
    const lines = ['[音乐]', '画外音：别回头。', '解说：下雨了', '地点：杭州', '回家了', '小海：回家了']
    const segments = lines.map((text, i) => ({start:i, end:i+.4, text}))
    const panels = lines.map((_, i) => frameToReadablePanel(frame(i)))
    const result = applyAudioToReadableDraft(panels, {status:'recognized',source:'subtitles',segments,transcript:lines.join('\n')})
    expect(result.map(p => p.caption)).toEqual(['','别回头。','下雨了','地点：杭州','回家了',''])
    expect(result.every(p => !p.dialogue)).toBe(true)
    const asr = applyAudioToReadableDraft(panels, {status:'recognized',source:'asr',segments:segments.slice(-1),transcript:lines[5]})
    expect(asr.at(-1)).toMatchObject({caption:lines[5], dialogue:'',speaker:''})
  })

  it('选帧缺口可以补入同期原图，但不能把没有同期候选的台词错贴到其他镜头', () => {
    const frames = [frame(0),frame(2),frame(8)]
    const draft = [frames[0], frames[2]].map(frameToReadablePanel)
    const audio = parseSubtitles('00:01.800 --> 00:02.100\n小猫：出发！\n\n00:04.300 --> 00:04.900\n小狗：等等我')
    const result = applyAudioToReadableDraft(draft, audio, frames, 9)
    expect(result.map(p=>p.time)).toEqual([0,2,8])
    expect(result.map(p=>p.dialogue)).toEqual(['','出发！',''])
    expect(() => applyAudioToReadableDraft(draft,audio,frames,3)).toThrow(/字幕时间/)
  })

  it('拒绝反向、重复时间块格式错误，合并完全重复的字幕并按时间排序', () => {
    expect(() => parseSubtitles('00:02.000 --> 00:01.000\n声音')).toThrow(/时间/)
    expect(() => parseSubtitles('00:01.000 --> 00:02.000\n声音\n00:02.000 --> 00:03.000\n字幕')).toThrow(/格式/)
    const cue = '00:02.000 --> 00:03.000\n第二句'
    const data = parseSubtitles(cue+'\n\n00:01.000 --> 00:01.800\n第一句\n\n'+cue)
    expect(data.segments.map(s=>s.text)).toEqual(['第一句','第二句'])
  })
})

describe('本机选格覆盖', () => {
  it('保留首尾，删除近似中间静止帧，遇重要事件保留证据帧', () => {
    const frames = Array.from({length:10},(_,index)=>frame(index))
    frames[4].metrics.motion=.004
    expect(buildReadableDraft(frames,10,'v').panels.map(p=>p.time)).toEqual([0,9])
    const draft = buildReadableDraft(frames,10,'v',[{id:'event', start:4, end:5, frames:['F4000'], actor:'人', before:'',action:'抬头',after:'',importance:5}])
    expect(draft.panels.map(p=>p.time)).toEqual([0,4,9])
  })

  it('优先补入未覆盖的短镜头，再挑动作峰值，不用同一段连续静止画面挤掉结尾', () => {
    const frames = Array.from({length:12},(_,index)=>frame(index))
    for (const i of [2,4,6,8,10]) frames[i].metrics.sceneChange=.23
    frames[3].metrics.sharpness=10
    const result = buildReadableDraft(frames,12,'v')
    expect(result.panels.map(p=>Math.floor(p.time/2))).toEqual([0,1,2,3,4,5])
    expect(result.panels[1].time).toEqual(3)
  })

  it('长静态镜头仍留有时间锚点，分格与翻页保持时序', () => {
    const frames = Array.from({length:30},(_,index)=>frame(index*6))
    const draft = buildReadableDraft(frames,180,'v')
    const times = draft.panels.map(p=>p.time)
    expect(Math.max(...times.slice(1).map((time,i)=>time-times[i]))).toBeLessThanOrEqual(30)
    expect(times).toEqual([...times].sort((a,b)=>a-b))
    expect(times.at(-1)).toEqual(174)
  })
})

it('相同静止镜头插入带对白的精确帧后，不重复保留空镜头，也不挤进半栏', () => {
  const frames = [0, 1, 1.8, 3, 4].map(t => frame(t))
  frames.forEach(f => { Object.assign(f.metrics,{width:360,height:460,sceneChange:.35}) })
  frames[2].metrics.sceneChange = .001
  const initial = frames.filter(f => f.time!==1.8).map(frameToReadablePanel)
  const audio = parseSubtitles('00:01.700 --> 00:01.900\n小夏：你拍到了吗？')
  const panels = applyAudioToReadableDraft(initial,audio,frames,5)
  expect(panels.map(p=>p.time)).toEqual([0,1.8,3,4])
  expect(panels[1]).toMatchObject({layout:'full',dialogue:'你拍到了吗？'})
  frames[2].metrics.motion=.2
  expect(applyAudioToReadableDraft(initial,audio,frames,5)).toHaveLength(5)
})
