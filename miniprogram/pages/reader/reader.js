const store = require('../../store/project')
const W = 1080, M = 40, GAP = 18, COVER = 960, TOP = COVER + 48, BOTTOM = 100
function panelLayout(count) {
  const boxes = []
  let y = TOP, row = 0
  while (boxes.length < count) {
    const remaining = count - boxes.length
    const wide = remaining === 1 || (remaining >= 3 && row % 3 === 0)
    const h = wide ? 540 : (row % 3 === 1 ? 450 : 500)
    if (wide) {
      boxes.push({ x: M, y, w: W - M * 2, h })
    } else {
      const w = (W - M * 2 - GAP) / 2
      boxes.push({ x: M, y, w, h }, { x: M + w + GAP, y, w, h })
    }
    y += h + GAP
    row += 1
  }
  return { boxes, height: y - GAP + BOTTOM }
}
function loadImage(canvas, src) {
  return new Promise((resolve, reject) => {
    const create = path => { const img = canvas.createImage(); img.onload = () => resolve(img); img.onerror = reject; img.src = path }
    if (/^https?:/.test(src)) wx.getImageInfo({ src, success: r => create(r.path), fail: reject })
    else create(src)
  })
}
function wrap(ctx, text, maxWidth) {
  const lines = []; let line = ''
  for (const char of text) { if (ctx.measureText(line + char).width > maxWidth && line) { lines.push(line); line = char } else line += char }
  if (line) lines.push(line)
  return lines
}
function traceSpeechBubble(ctx, x, y, w, h, side) {
  const sx = w / 320, sy = h / 240
  const M = (a, b) => ctx.moveTo(x + a * sx, y + b * sy)
  const C = (a, b, c, d, e, f) => ctx.bezierCurveTo(x + a * sx, y + b * sy, x + c * sx, y + d * sy, x + e * sx, y + f * sy)
  const Q = (a, b, c, d) => ctx.quadraticCurveTo(x + a * sx, y + b * sy, x + c * sx, y + d * sy)
  ctx.beginPath()
  if (side === 'left') {
    M(300, 108); C(300, 161, 237, 204, 160, 204); C(126, 204, 95, 197, 69, 183)
    C(55, 175, 44, 164, 35, 151); Q(22, 154, 6, 160); Q(24, 137, 31, 121)
    C(22, 104, 20, 90, 23, 73); C(34, 30, 90, 12, 160, 12); C(237, 12, 300, 55, 300, 108)
  } else {
    M(20, 108); C(20, 161, 83, 204, 160, 204); C(194, 204, 225, 197, 251, 183)
    C(265, 175, 276, 164, 285, 151); Q(298, 154, 314, 160); Q(296, 137, 289, 121)
    C(298, 104, 300, 90, 297, 73); C(286, 30, 230, 12, 160, 12); C(83, 12, 20, 55, 20, 108)
  }
  ctx.closePath()
}
function drawText(ctx, p, b, index) {
  if (p.caption) {
    const w = Math.min(b.w * .68, 430), h = p.caption.length > 18 ? 90 : 66
    ctx.fillStyle = '#f7f7f3'; ctx.strokeStyle = '#111'; ctx.lineWidth = 4
    ctx.fillRect(b.x + 16, b.y + 16, w, h); ctx.strokeRect(b.x + 16, b.y + 16, w, h)
    ctx.fillStyle = '#111'; ctx.font = '25px sans-serif'
    wrap(ctx, p.caption, w - 28).slice(0, 2).forEach((line, i) => ctx.fillText(line, b.x + 30, b.y + 51 + i * 32))
  }
  if (p.dialogue) {
    const w = Math.min(b.w * .62, 360), h = p.dialogue.length > 12 ? 140 : 116, x = index % 2 ? b.x + 18 : b.x + b.w - w - 18, y = b.y + b.h - h - 26
    ctx.fillStyle = '#f7f7f3'; ctx.strokeStyle = '#111'; ctx.lineWidth = 5
    traceSpeechBubble(ctx, x, y, w, h, index % 2 ? 'left' : 'right'); ctx.fill(); ctx.stroke()
    ctx.fillStyle = '#111'; ctx.font = 'bold 28px sans-serif'; ctx.textAlign = 'center'
    wrap(ctx, p.dialogue, w - 92).slice(0, 3).forEach((line, i, all) => ctx.fillText(line, x + w / 2, y + h * .45 + (i - (all.length - 1) / 2) * 34 + 9))
    ctx.textAlign = 'left'
  }
  if (p.sfx) {
    ctx.save(); ctx.translate(b.x + b.w - 38, b.y + b.h * .42); ctx.rotate(-.13)
    ctx.font = `900 ${b.w < 500 ? 54 : 84}px sans-serif`; ctx.lineWidth = 10; ctx.strokeStyle = '#f7f7f3'; ctx.fillStyle = '#111'
    ctx.strokeText(p.sfx, -ctx.measureText(p.sfx).width, 0); ctx.fillText(p.sfx, -ctx.measureText(p.sfx).width, 0); ctx.restore()
  }
}
Page({
  data: { title: '', panels: [], style: 'noir', exporting: false },
  onLoad() {
    if (!store.state.panels.length) return wx.redirectTo({ url: '/pages/upload/upload' })
    this.setData({
      title: store.state.title,
      panels: store.state.panels.map((panel, index) => ({ ...panel, bubbleSide: index % 2 ? 'left' : 'right' })),
      style: store.state.style,
    })
  },
  edit() { wx.navigateBack({ delta: 1 }) },
  restart() { store.reset(); wx.reLaunch({ url: '/pages/upload/upload' }) },
  export() {
    if (this.data.exporting) return
    this.setData({ exporting: true }); wx.showLoading({ title: '绘制长图', mask: true })
    wx.createSelectorQuery().select('#exportCanvas').fields({ node: true, size: true }).exec(async res => {
      try {
        if (!res[0] || !res[0].node) throw new Error('当前微信版本无法创建导出画布')
        const panels = this.data.panels
        if (panels.length < 2 || panels.length > 75) throw new Error('长图导出支持每页 2–5 格、全片最多 75 格')
        const { boxes, height } = panelLayout(panels.length)
        const canvas = res[0].node, ctx = canvas.getContext('2d')
        canvas.width = W; canvas.height = height; ctx.fillStyle = '#f7f7f3'; ctx.fillRect(0, 0, W, height)
        const coverImage = await loadImage(canvas, panels[0].styledImage || panels[0].image)
        const coverScale = Math.max(W / coverImage.width, COVER / coverImage.height), coverW = W / coverScale, coverH = COVER / coverScale
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, COVER); ctx.clip()
        ctx.drawImage(coverImage, (coverImage.width - coverW) / 2, (coverImage.height - coverH) * .32, coverW, coverH, 0, 0, W, COVER); ctx.restore()
        const shade = ctx.createLinearGradient(0, COVER * .28, 0, COVER)
        shade.addColorStop(0, 'rgba(10,10,12,0)'); shade.addColorStop(1, 'rgba(10,10,12,.9)')
        ctx.fillStyle = shade; ctx.fillRect(0, 0, W, COVER)
        ctx.fillStyle = '#fff'; ctx.font = '600 25px monospace'; ctx.fillText('SHENGMAN · ORIGINAL COMIC', M + 26, COVER - 330)
        ctx.font = '900 102px sans-serif'
        const coverLines = wrap(ctx, this.data.title || '我的漫画', W - M * 2 - 52).slice(0, 3)
        ctx.strokeStyle = '#191418'; ctx.lineWidth = 7
        coverLines.forEach((line, index) => {
          const y = COVER - 205 + (index - coverLines.length + 1) * 112
          ctx.strokeText(line, M + 26, y); ctx.fillStyle = '#fff8f3'; ctx.fillText(line, M + 26, y)
        })
        ctx.fillStyle = '#fff'; ctx.font = '24px sans-serif'; ctx.fillText('生活入镜，故事成漫', M + 26, COVER - 34)
        ctx.strokeStyle = '#111'; ctx.lineWidth = 8; ctx.strokeRect(0, 0, W, COVER)
        for (let i = 0; i < this.data.panels.length; i++) {
          const p = this.data.panels[i], b = boxes[i], img = await loadImage(canvas, p.styledImage || p.image)
          const scale = Math.max(b.w / img.width, b.h / img.height), sw = b.w / scale, sh = b.h / scale
          ctx.save(); ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip()
          ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, b.x, b.y, b.w, b.h); ctx.restore()
          ctx.strokeStyle = '#111'; ctx.lineWidth = 7; ctx.strokeRect(b.x, b.y, b.w, b.h); drawText(ctx, p, b, i)
        }
        ctx.fillStyle = '#111'; ctx.font = 'bold 26px sans-serif'; ctx.fillText('完 · 生漫', M, height - 48)
        wx.canvasToTempFilePath({
          canvas, width: W, height, destWidth: W, destHeight: height, fileType: 'png',
          success: r => wx.saveImageToPhotosAlbum({
            filePath: r.tempFilePath,
            success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
            fail: e => { if (!e.errMsg.includes('cancel')) wx.showModal({ title: '尚未保存', content: '请允许写入相册后重试。', showCancel: false }) }
          }),
          fail: () => wx.showToast({ title: '导出失败，请重试', icon: 'none' })
        })
      } catch (e) {
        wx.showModal({ title: '导出未完成', content: e.message || '请重试', showCancel: false })
      } finally { wx.hideLoading(); this.setData({ exporting: false }) }
    })
  }
})
