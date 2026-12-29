const SHOTS = ['远景', '全景', '中景', '近景', '特写', '大特写']
const STYLES = [
  { id: 'noir', name: '黑白少年漫' }, { id: 'urban', name: '都市青年漫' },
  { id: 'romance', name: '少女漫画' }, { id: 'retro', name: '昭和剧画' },
  { id: 'watercolor', name: '水彩剧场' }, { id: 'paper', name: '清线日常' }
]
const state = {
  title: '未命名故事', hint: '', tone: '电影感', style: 'noir', duration: 0,
  fileName: '', video: null, panels: [], styles: STYLES
}
function reset() {
  Object.assign(state, { title: '未命名故事', hint: '', tone: '电影感', style: 'noir', duration: 0, fileName: '', video: null, panels: [] })
}
function setFrames(frames, duration) {
  state.video = { frames }
  state.duration = duration
  state.fileName = `本地预处理画面 · ${frames.length} 张`
  state.panels = []
}
function loadDemo() {
  reset()
  const captions = ['雨把城市的声音压得很低。', '', '末班车穿过熟悉的街灯。', '', '约定从来没有过期。', '']
  const dialogue = ['', '还在……', '下一站，旧港。', '', '你来了。', '走吧。']
  const sfx = ['哗——', '', '轰隆', '', '', '叮——']
  state.title = '雨夜来信'
  state.hint = '雨夜，一位旅人带着旧车票回到故乡，在末班车上重新想起一个重要约定。'
  state.duration = 12
  state.fileName = '内置原创示例 · 雨夜来信'
  state.panels = captions.map((caption, i) => ({ id: `demo-${i}`, time: i * 2 + 1, image: `/assets/demo-${i + 1}.jpg`, styledImage: `/assets/demo-${i + 1}.jpg`, caption, dialogue: dialogue[i], sfx: sfx[i], shot: SHOTS[i], motionEnabled: i === 0, motionEffect: 'rain', metrics: { brightness: .4, warmth: .2, saturation: .1, motion: i / 6 } }))
}
module.exports = { state, reset, setFrames, loadDemo, SHOTS, STYLES }
