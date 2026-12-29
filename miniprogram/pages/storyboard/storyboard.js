const store = require('../../store/project')
const { generateStory } = require('../../services/story')
Page({
  data: { ...store.state, selected: 0, busy: false, error: '', styleOpen: false, themeOpen: false, uiTheme: wx.getStorageSync('shengman_ui_theme') || 'blossom', tones: ['电影感', '温柔治愈', '悬疑紧张', '轻松幽默'], toneIndex: 0, effects: ['镜头呼吸', '雨丝流动', '微光闪烁', '速度线'], effectIds: ['drift', 'rain', 'sparkle', 'speed'] },
  onLoad() {
    if (!store.state.panels.length) return wx.redirectTo({ url: '/pages/upload/upload' })
    this.sync()
  },
  sync(extra = {}) {
    const panels = store.state.panels.map(p => ({ ...p, effectIndex: Math.max(0, this.data.effectIds.indexOf(p.motionEffect || 'drift')) }))
    this.setData({ ...store.state, panels, maxPanels: Math.min(75, Math.max(1, Math.ceil(store.state.duration / 60)) * 25), maxPages: Math.min(15, Math.max(1, Math.ceil(store.state.duration / 60)) * 5), toneIndex: Math.max(0, this.data.tones.indexOf(store.state.tone)), ...extra })
  },
  editMeta(e) { store.state[e.currentTarget.dataset.key] = e.detail.value; this.setData({ [e.currentTarget.dataset.key]: e.detail.value }) },
  changeTone(e) { store.state.tone = this.data.tones[Number(e.detail.value)]; this.sync() },
  editPanel(e) {
    const { index, key } = e.currentTarget.dataset
    store.state.panels[index][key] = e.detail.value
    this.setData({ [`panels[${index}].${key}`]: e.detail.value })
  },
  toggleMotion(e) {
    const index = Number(e.currentTarget.dataset.index)
    store.state.panels[index].motionEnabled = e.detail.value
    store.state.panels[index].motionEffect = store.state.panels[index].motionEffect || 'drift'
    this.sync()
  },
  changeEffect(e) {
    const index = Number(e.currentTarget.dataset.index)
    store.state.panels[index].motionEffect = this.data.effectIds[Number(e.detail.value)]
    this.sync()
  },
  openStyle() { this.setData({ styleOpen: true }) },
  openTheme() { this.setData({ themeOpen: true }) },
  closeTheme() { this.setData({ themeOpen: false }) },
  changeTheme(e) { const uiTheme = e.currentTarget.dataset.id; wx.setStorageSync('shengman_ui_theme', uiTheme); this.setData({ uiTheme }) },
  closeStyle() { this.setData({ styleOpen: false }) },
  noop() {},
  changeStyle(e) { store.state.style = e.currentTarget.dataset.id; this.setData({ style: store.state.style }) },
  ai() {
    this.setData({ busy: true, error: '' })
    generateStory(store).then(story => {
      store.state.title = story.title
      store.state.panels = store.state.panels.map((p, i) => ({ ...p, ...story.panels[i] }))
      this.sync(); wx.showToast({ title: '分镜已补全', icon: 'success' })
    }).catch(e => this.setData({ error: e.message })).finally(() => this.setData({ busy: false }))
  },
  restart() { store.reset(); wx.reLaunch({ url: '/pages/upload/upload' }) },
  read() { wx.navigateTo({ url: '/pages/reader/reader' }) }
})
