const store = require('../../store/project')
const { chooseFrames } = require('../../services/video')
Page({
  data: { busy: false, error: '', durations: [60, 120, 180], durationIndex: 0, styleOpen: false, themeOpen: false, uiTheme: wx.getStorageSync('shengman_ui_theme') || 'blossom', styles: store.STYLES, style: store.state.style, styleName: '黑白少年漫' },
  changeDuration(e) { this.setData({ durationIndex: Number(e.detail.value) }) },
  openStyle() { this.setData({ styleOpen: true }) },
  openTheme() { this.setData({ themeOpen: true }) },
  closeTheme() { this.setData({ themeOpen: false }) },
  changeTheme(e) { const uiTheme = e.currentTarget.dataset.id; wx.setStorageSync('shengman_ui_theme', uiTheme); this.setData({ uiTheme }) },
  closeStyle() { this.setData({ styleOpen: false }) },
  noop() {},
  changeStyle(e) {
    const style = e.currentTarget.dataset.id
    store.state.style = style
    const selected = store.STYLES.find(item => item.id === style)
    this.setData({ style, styleName: selected ? selected.name : '' })
  },
  choose() {
    this.setData({ busy: true, error: '' })
    chooseFrames().then(frames => {
      store.setFrames(frames, this.data.durations[this.data.durationIndex])
      wx.navigateTo({ url: '/pages/analysis/analysis' })
    }).catch(e => {
      if (e.message !== '已取消选择') this.setData({ error: e.message })
    }).finally(() => this.setData({ busy: false }))
  },
  demo() { wx.navigateTo({ url: '/pages/analysis/analysis?demo=1' }) }
})
