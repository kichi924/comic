const { apiBaseUrl } = require('./config')

function chooseFrames() {
  return new Promise((resolve, reject) => {
    wx.chooseMedia({
      count: 20,
      mediaType: ['image'],
      sourceType: ['album'],
      sizeType: ['compressed'],
      success(res) {
        const files = (res.tempFiles || []).filter(file => file.fileType === 'image')
        if (files.length < 5) return reject(new Error('请一次选择 5–20 张按故事顺序排列的预处理图片'))
        resolve(files)
      },
      fail(err) {
        reject(new Error(err.errMsg && err.errMsg.includes('cancel') ? '已取消选择' : '无法读取图片，请检查相册权限'))
      }
    })
  })
}

function readFrame(file, index) {
  return new Promise((resolve, reject) => {
    const finish = path => {
      wx.getFileSystemManager().readFile({
        filePath: path,
        encoding: 'base64',
        success(result) {
          const image = `data:image/jpeg;base64,${result.data}`
          if (image.length > 900 * 1024) return reject(new Error(`第 ${index + 1} 张图片过大，请用本地助手导出 512px JPEG 后重试`))
          resolve({ time: index, image })
        },
        fail() { reject(new Error(`第 ${index + 1} 张图片读取失败，请重新选择`)) }
      })
    }
    wx.compressImage({
      src: file.tempFilePath,
      quality: 70,
      compressedWidth: 512,
      success(result) { finish(result.tempFilePath) },
      fail() { finish(file.tempFilePath) }
    })
  })
}

async function analyzeFrames(video, onProgress) {
  if (!apiBaseUrl) throw new Error('尚未配置线上 AI 服务域名；可先体验内置示例。原视频和预处理图片都不会被上传。')
  let cancelled = false
  let requestTask = null
  video.cancel = () => { cancelled = true; if (requestTask) requestTask.abort() }
  onProgress && onProgress(12, '正在本机压缩你确认的预处理图片')
  const panels = []
  for (let i = 0; i < video.frames.length; i += 1) {
    if (cancelled) throw new Error('已取消本次理解，可返回重新选择')
    const frame = await readFrame(video.frames[i], i)
    panels.push({ ...frame, time: video.duration * (i + 1) / (video.frames.length + 1) })
    onProgress && onProgress(12 + Math.round((i + 1) / video.frames.length * 20), `本机准备图片 ${i + 1} / ${video.frames.length}`)
  }
  const payloadSize = panels.reduce((sum, panel) => sum + panel.image.length, 0)
  if (payloadSize > 4.8 * 1024 * 1024) throw new Error('图片总大小超过上传限制，请减少一张或改用更低质量的本地导出预设')
  onProgress && onProgress(38, '仅上传已确认的图片，AI 正在理解故事')
  return new Promise((resolve, reject) => {
    if (cancelled) return reject(new Error('已取消本次理解，可返回重新选择'))
    requestTask = wx.request({
      url: `${apiBaseUrl}/api/understand-video`,
      method: 'POST',
      timeout: 120000,
      header: { 'content-type': 'application/json', 'x-task-id': `mini-${Date.now()}-${Math.random().toString(16).slice(2)}` },
      data: { duration: video.duration, hint: video.hint || '', panels },
      success(res) {
        const body = res.data || {}
        if (res.statusCode === 413) return reject(new Error('图片数据超过服务端限制，请减少图片或降低导出质量'))
        if (res.statusCode < 200 || res.statusCode >= 300) return reject(new Error(body.error || `理解服务请求失败（${res.statusCode}）`))
        if (!Array.isArray(body.panels) || body.panels.length < 2 || body.panels.length > 75) return reject(new Error('理解服务未返回有效的分页分镜'))
        const maxPanels = Math.min(75, Math.max(1, Math.ceil(video.duration / 60)) * 25)
        if (body.panels.length > maxPanels) return reject(new Error(`当前时长最多 ${maxPanels} 格，请缩短时长或重试`))
        resolve(body)
      },
      fail(error) { reject(new Error(cancelled ? '已取消本次理解，可返回重新选择' : `网络连接失败，请检查合法域名与网络（${error.errMsg || '请求未送达'}）`)) }
    })
  })
}

module.exports = { chooseFrames, analyzeFrames }
