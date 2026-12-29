const { apiBaseUrl } = require('./config')
function generateStory(store) {
  if (!apiBaseUrl) return Promise.reject(new Error('尚未配置 AI 服务域名；本地分镜仍可手动编辑并导出。'))
  const s = store.state
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${apiBaseUrl}/api/miniprogram/story`, method: 'POST',
      data: { hint: s.hint, title: s.title, tone: s.tone, style: s.style, duration: s.duration, panels: s.panels.map(p => ({ time: p.time, ...p.metrics })) },
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data.panels) resolve(res.data)
        else reject(new Error((res.data && res.data.error) || 'AI 叙事暂时不可用'))
      },
      fail() { reject(new Error('AI 服务连接失败，请稍后重试')) }
    })
  })
}
module.exports = { generateStory }
