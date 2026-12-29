const store = require('../../store/project')
const { analyzeFrames } = require('../../services/video')
Page({
  data: { progress: 4, label: '检查本地预处理图片', error: '', failed: false },
  onLoad(options) {
    this.active = true
    if (options.demo === '1') {
      store.loadDemo()
      this.setData({ progress: 100, label: '示例分镜已准备好' })
      this.demoTimer = setTimeout(() => { if (this.active) wx.redirectTo({ url: '/pages/storyboard/storyboard' }) }, 250)
      return
    }
    if (!store.state.video || !store.state.video.frames) {
      this.setData({ failed: true, error: '没有待理解的预处理图片，请返回重新选择。' })
      return
    }
    analyzeFrames(store.state.video, (progress, label) => { if (this.active) this.setData({ progress, label }) })
      .then(result => {
        if (!this.active) return
        const frames = store.state.video.frames
        store.state.title = result.title
        store.state.hint = result.synopsis
        store.state.panels = result.panels.map((panel, index) => {
          const source = frames[Math.max(0, Math.min(frames.length - 1, panel.sourceIndex - 1))]
          return { ...panel, id: `panel-${Date.now()}-${index}`, image: source.tempFilePath, styledImage: source.tempFilePath, motionEnabled: false, motionEffect: 'drift' }
        })
        this.setData({ progress: 100, label: '故事与分镜已准备好' })
        wx.redirectTo({ url: '/pages/storyboard/storyboard' })
      })
      .catch(e => { if (this.active) this.setData({ failed: true, error: e.message, label: '图片仍保留在你的设备上，可以返回重新选择。' }) })
  },
  onUnload() {
    this.active = false
    if (this.demoTimer) clearTimeout(this.demoTimer)
    if (store.state.video && store.state.video.cancel) store.state.video.cancel()
  },
  back() { wx.navigateBack({ delta: 1 }) }
})
