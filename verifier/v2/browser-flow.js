async page => {
  const consoleErrors = []
  const pageErrors = []
  const unexpectedApi = []
  let understandingSubmissions = 0
  const jobId = '11111111-1111-4111-8111-111111111111'
  const job = { id: jobId, title: '交互验收', status: 'idle', progress: 0, stage: '', error: null, result: null, payload: {} }
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('dialog', dialog => dialog.accept())
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    if (path === '/api/log' || path === '/api/diagnostics') return json(route, { ok: true }, 202)
    if (path === '/api/wallet') return json(route, { balance: 100000, creditsPerYuan: 1000 })
    if (path === '/api/trpc/auth.me') return json(route, [{ result: { data: { json: { id: 1, unionId: 'local:acceptance', ownerKey: '11111111-1111-4111-8111-111111111111', name: '验收账号', role: 'user' } } } }])
    if (path === '/api/jobs' && method === 'POST') {
      job.title = request.postDataJSON()?.title || job.title
      job.payload = request.postDataJSON()?.payload || {}
      job.status = 'processing'
      return json(route, { id: jobId })
    }
    if (path === `/api/jobs/${jobId}` && method === 'PATCH') {
      const data = request.postDataJSON() || {}
      if (data.status !== undefined) job.status = data.status
      if (data.progress !== undefined) job.progress = data.progress
      if (data.stage !== undefined) job.stage = data.stage
      if (data.error !== undefined) job.error = data.error
      if (data.payload) job.payload = data.payload
      if (data.checkpoint) job.payload.checkpoints = { ...(job.payload.checkpoints || {}), ...data.checkpoint }
      return json(route, { ok: true, job })
    }
    if (path === `/api/jobs/${jobId}` && method === 'GET') return json(route, job)
    if (path === `/api/jobs/${jobId}/understand` && method === 'POST') {
      understandingSubmissions += 1
      job.status = 'processing'
      job.progress = 74
      job.stage = '模拟服务端理解中'
      return json(route, { status: 'processing', taskId: '22222222-2222-4222-8222-222222222222' }, 202)
    }
    if (path === `/api/jobs/${jobId}/understanding`) return json(route, { status: 'processing', progress: 78, stage: '模拟服务端理解中' })
    unexpectedApi.push(`${method} ${path}`)
    return json(route, { error: 'Unexpected synthetic API' }, 404)
  })

  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('http://localhost:3000/')
  await page.evaluate(async () => {
    localStorage.clear()
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase('shengman-local-drafts')
      request.onsuccess = () => resolve(true)
      request.onerror = () => reject(request.error)
      request.onblocked = () => reject(new Error('Draft database deletion blocked'))
    })
  })
  await page.reload()
  await page.getByRole('heading', { name: /让故事，长成漫画/ }).waitFor({ timeout: 20000 })
  await page.getByRole('tab', { name: /AI 整格重绘/ }).first().click()
  await page.locator('input.video-file-input').setInputFiles('/mnt/agents/output/app/verifier/v2/no-audio.mp4')
  await page.getByRole('button', { name: '退出等待，稍后再看' }).waitFor({ timeout: 90000 })
  await page.waitForFunction(() => document.querySelector('.processing-current')?.textContent?.includes('模拟服务端理解中'), undefined, { timeout: 90000 })
  const processingText = await page.locator('.processing-gate').innerText()
  const waitingBadges = await page.getByText('等待 AI 漫画', { exact: true }).count()
  const editingHints = await page.getByText(/点格子编辑/).count()
  await page.screenshot({ path: 'verifier/v2/mobile-processing.png', scale: 'css' })
  await page.getByRole('button', { name: '退出等待，稍后再看' }).click()
  const backgroundStrip = page.locator('.background-task-strip')
  await backgroundStrip.waitFor()
  const exitText = await backgroundStrip.innerText()
  await backgroundStrip.click()
  await page.locator('.processing-gate').waitFor()

  job.status = 'complete'
  job.progress = 100
  job.stage = '漫画已完成'
  job.result = {
    title: '整页阅读验收', hint: '', centralIdea: '', storyBeats: [], duration: 3,
    creationMode: 'redraw', understandingStatus: 'failed', redrawRecipeVersion: 'manga-v3', style: 'noir', aiStyle: 'katsura',
    panels: [{
      id: 'P1', time: 0, image: '/styles/style-0.jpg', styledImage: '', redrawStatus: 'degraded', redrawError: '合成降级',
      caption: '', dialogue: '', speaker: '', ambience: '', subjectBox: null, sfx: '', shot: '中景', scene: '', action: '', expression: '', composition: '', evidence: '', metrics: {}, page: 1,
      layout: 'full', motionEnabled: false, motionType: 'effect',
    }],
  }
  await page.evaluate(id => localStorage.setItem('shengman_active_job', id), jobId)
  await page.reload()
  await page.locator('.reading-page').waitFor({ timeout: 20000 })
  const returnToEditor = await page.getByRole('button', { name: /返回改分镜/ }).count()
  const retry = page.getByRole('button', { name: /重试未完成部分/ })
  const retryEnabled = await retry.isEnabled()
  await page.screenshot({ path: 'verifier/v2/mobile-reader.png', scale: 'css', fullPage: true })
  await page.getByRole('button', { name: '换风格', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '选择画面处理方式与风格' })
  await dialog.waitFor()
  await dialog.getByRole('button', { name: /七龙珠 · 活力少年漫/ }).click()
  const apply = dialog.getByRole('button', { name: '确认并按格重绘' })
  const applyEnabled = await apply.isEnabled()
  await dialog.getByRole('button', { name: '关闭画风选择' }).click()

  const result = {
    understandingSubmissions,
    processingHasOverallStatus: processingText.includes('漫画处理中') || processingText.includes('整理故事'),
    processingHasExit: processingText.includes('退出等待'),
    waitingBadges,
    editingHints,
    exitText,
    returnToEditor,
    retryEnabled,
    applyEnabled,
    unexpectedApi,
    consoleErrors,
    pageErrors,
  }
  result.pass = understandingSubmissions === 1 && result.processingHasOverallStatus && result.processingHasExit && waitingBadges === 0 && editingHints === 0 && exitText.includes('正在处理') && returnToEditor === 0 && retryEnabled && applyEnabled && !unexpectedApi.length && !consoleErrors.length && !pageErrors.length
  if (!result.pass) throw new Error(JSON.stringify(result))
  return result
}
