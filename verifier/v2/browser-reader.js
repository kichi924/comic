async page => {
  const consoleErrors = []
  const pageErrors = []
  const unexpectedApi = []
  const jobId = '11111111-1111-4111-8111-111111111111'
  const job = {
    id: jobId, title: 'uploaded-video.mp4', status: 'complete', progress: 100, stage: '漫画已完成', error: null,
    payload: { understanding: { characterBible: '', visualMood: '' }, checkpoints: { understandingCompleteAt: '2026-12-28T08:00:00.000Z' } },
    result: {
      title: '雨夜车票', hint: '', centralIdea: '', storyBeats: [], duration: 3,
      creationMode: 'redraw', redrawRecipeVersion: 'manga-v5', style: 'noir', aiStyle: 'katsura',
      panels: [
        { id: 'P1', time: 0, image: '/styles/style-0.jpg', imageKey: 'original-1', styledImage: '/styles/katsura-preview.png', styledImageKey: 'manga-1', redrawStatus: 'complete', redrawStyle: 'katsura', redrawRecipeVersion: 'manga-v5', caption: '那封信，还留在原处。', dialogue: '你还记得吗？', speaker: '旅人', ambience: '沙沙', subjectBox: { x: 18, y: 15, width: 44, height: 70 }, faceBox: { x: 28, y: 17, width: 15, height: 20 }, keyObjectBox: { x: 65, y: 62, width: 20, height: 15 }, sfx: '沙', shot: '中景', scene: '雨夜街道', action: '旅人回头', expression: '轻声询问', composition: '人物在左，信件在右', evidence: '合成验收', metrics: {}, page: 1, layout: 'full', motionEnabled: true, motionType: 'video' },
        { id: 'P2', time: 1, image: '/styles/style-0.jpg', styledImage: '', redrawStatus: 'degraded', redrawError: '合成降级', caption: '雨还没有停。', dialogue: '', speaker: '', ambience: '', subjectBox: { x: 20, y: 18, width: 45, height: 65 }, sfx: '', shot: '中景', scene: '', action: '', expression: '', composition: '', evidence: '', metrics: {}, page: 1, layout: 'full', motionEnabled: false, motionType: 'effect' },
      ],
    },
  }
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    if (path === '/api/log' || path === '/api/diagnostics') return json(route, { ok: true }, 202)
    if (path === '/api/wallet') return json(route, { balance: 100000, creditsPerYuan: 1000 })
    if (path === '/api/trpc/auth.me') return json(route, [{ result: { data: { json: { id: 1, unionId: 'local:acceptance', ownerKey: '11111111-1111-4111-8111-111111111111', name: '验收账号', role: 'user' } } } }])
    if (path === `/api/jobs/${jobId}` && method === 'GET') return json(route, job)
    unexpectedApi.push(`${method} ${path}`)
    return json(route, { error: 'Unexpected synthetic API' }, 404)
  })
  await page.addInitScript(id => localStorage.setItem('shengman_active_job', id), jobId)
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('http://localhost:3000/')
  await page.locator('.reading-page').waitFor({ timeout: 20000 })
  await page.waitForFunction(() => {
    const images = Array.from(document.querySelectorAll('.reading-page img'))
    return images.length > 0 && images.every(image => image.complete && image.naturalWidth > 0)
  }, undefined, { timeout: 15000 })
  const loadedImages = await page.locator('.reading-page img').evaluateAll(images => images.map(image => ({ width: image.naturalWidth, height: image.naturalHeight })))
  const renderedArtTitle = await page.locator('.reading-page .manga-art-title').first().innerText()
  const storyTitleRendered = renderedArtTitle === '雨夜车票' && !renderedArtTitle.includes('uploaded-video')
  const mobileTitleLayout = await page.evaluate(() => {
    const volume = document.querySelector('.reading-page .manga-title>span')?.getBoundingClientRect()
    const title = document.querySelector('.reading-page .manga-art-title')?.getBoundingClientRect()
    return { volumeBottom: volume?.bottom || 0, titleTop: title?.top || 0, clearOfVolume: Boolean(volume && title && title.top >= volume.bottom - 1) }
  })
  const firstPanel = page.locator('[data-panel-id="P1"]')
  const restoredMotion = await firstPanel.getAttribute('data-motion')
  await firstPanel.locator('.manga-bubble').click()
  const inlineDialog = page.getByRole('dialog', { name: '修改对白' })
  await inlineDialog.waitFor()
  await inlineDialog.locator('#overlay-inline-input').fill('雨停以后，我就回来。')
  await inlineDialog.getByRole('button', { name: '完成' }).click()
  const inlineEdited = (await firstPanel.locator('.manga-bubble span').innerText()) === '雨停以后，我就回来。'
  await page.getByRole('button', { name: '第 1 格切换为静态' }).click()
  const switchedToStatic = await firstPanel.getAttribute('data-motion') === 'off'
  await page.getByRole('button', { name: '第 1 格切换为Live' }).click()
  const switchedToLive = await firstPanel.getAttribute('data-motion') === 'effect'
  await page.getByRole('button', { name: '第 1 格关闭拟声词' }).click()
  const sfxHidden = await firstPanel.locator('.manga-sfx').count() === 0
  await page.getByRole('button', { name: '第 1 格添加拟声词' }).click()
  const sfxRestored = await firstPanel.locator('.manga-sfx').count() === 1
  const returnToEditor = await page.getByRole('button', { name: /返回改分镜/ }).count()
  const waitingBadges = await page.getByText('等待 AI 漫画', { exact: true }).count()
  const retry = page.getByRole('button', { name: /重试未完成部分/ })
  const retryEnabled = await retry.isEnabled()
  const editorStepDisabled = await page.locator('.stepper button').nth(2).isDisabled()
  const mobileLayout = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }))
  await page.screenshot({ path: 'verifier/v2/mobile-reader.png', scale: 'css', fullPage: true })
  await page.getByRole('button', { name: '换风格', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '选择画面处理方式与风格' })
  await dialog.waitFor()
  await dialog.getByRole('button', { name: /七龙珠 · 活力少年漫/ }).click()
  const apply = dialog.getByRole('button', { name: '确认并按格重绘' })
  const applyEnabled = await apply.isEnabled()
  await dialog.getByRole('button', { name: '关闭画风选择' }).click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.evaluate(() => window.scrollTo(0, 0))
  const desktopLayout = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }))
  await page.screenshot({ path: 'verifier/v2/desktop-reader.png', scale: 'css' })
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: '返回上一步' }).click()
  await page.locator('.upload-page').waitFor()
  const backToHome = await page.locator('.upload-page').isVisible()
  const result = { returnToEditor, waitingBadges, retryEnabled, applyEnabled, editorStepDisabled, backToHome, restoredMotion, storyTitleRendered, renderedArtTitle, mobileTitleLayout, inlineEdited, switchedToStatic, switchedToLive, sfxHidden, sfxRestored, loadedImages, mobileLayout, desktopLayout, unexpectedApi, consoleErrors, pageErrors }
  result.pass = returnToEditor === 0 && waitingBadges === 0 && restoredMotion === 'effect' && storyTitleRendered && mobileTitleLayout.clearOfVolume && inlineEdited && switchedToStatic && switchedToLive && sfxHidden && sfxRestored && loadedImages.length > 0 && loadedImages.every(image => image.width > 0 && image.height > 0) && retryEnabled && applyEnabled && editorStepDisabled && backToHome && mobileLayout.document <= 360 && mobileLayout.body <= 360 && desktopLayout.document <= 1280 && desktopLayout.body <= 1280 && !unexpectedApi.length && !consoleErrors.length && !pageErrors.length
  if (!result.pass) throw new Error(JSON.stringify(result))
  return result
}
