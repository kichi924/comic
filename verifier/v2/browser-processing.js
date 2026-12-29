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
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    if (path === '/api/log' || path === '/api/diagnostics') return json(route, { ok: true }, 202)
    if (path === '/api/wallet') return json(route, { balance: 100000, creditsPerYuan: 1000 })
    if (path === '/api/trpc/auth.me') return json(route, [{ result: { data: { json: { id: 1, unionId: 'local:acceptance', ownerKey: '11111111-1111-4111-8111-111111111111', name: 'kikichichi', role: 'user' } } } }])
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
      job.status = 'processing'; job.progress = 74; job.stage = '模拟服务端理解中'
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
  const homeMetrics = await page.evaluate(() => {
    const picker = document.querySelector('.video-picker')?.getBoundingClientRect()
    const example = document.querySelector('.example-entry')?.getBoundingClientRect()
    return { pickerBottom: picker?.bottom || 0, exampleBottom: example?.bottom || 0, documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth }
  })
  await page.getByRole('button', { name: '购买积分' }).click()
  const walletText = await page.getByRole('dialog', { name: '积分与充值' }).innerText()
  await page.getByRole('button', { name: '关闭充值' }).click()
  await page.getByRole('tab', { name: /AI 整格重绘/ }).first().click()
  await page.locator('input.video-file-input').setInputFiles('/mnt/agents/output/app/verifier/v2/no-audio.mp4')
  const exit = page.getByRole('button', { name: '退出等待，稍后再看' })
  await exit.waitFor({ timeout: 90000 })
  await page.waitForFunction(() => document.querySelector('.processing-current')?.textContent?.includes('模拟服务端理解中'), undefined, { timeout: 90000 })
  const processingText = await page.locator('.processing-gate').innerText()
  const report = page.locator('.processing-report')
  const reportText = await report.innerText()
  const reportBox = await report.boundingBox()
  const reportInViewport = Boolean(reportBox && reportBox.y >= 0 && reportBox.y + reportBox.height <= 800)
  const progressValue = Number(await page.locator('.processing-meter progress').getAttribute('value'))
  const waitingBadges = await page.getByText('等待 AI 漫画', { exact: true }).count()
  const editingHints = await page.getByText(/点格子编辑/).count()
  const exitBox = await exit.boundingBox()
  const exitInViewport = Boolean(exitBox && exitBox.y >= 0 && exitBox.y + exitBox.height <= 800)
  const privacyNote = await page.evaluate(() => {
    const note = document.querySelector('.processing-lock span')
    const diagnostic = document.querySelector('.error-log-widget')
    if (!note || !diagnostic) return { text: '', overlap: true, clipped: true, outsideViewport: true }
    const noteBox = note.getBoundingClientRect()
    const diagnosticBox = diagnostic.getBoundingClientRect()
    return {
      text: note.textContent || '',
      overlap: !(noteBox.right <= diagnosticBox.left || noteBox.left >= diagnosticBox.right || noteBox.bottom <= diagnosticBox.top || noteBox.top >= diagnosticBox.bottom),
      clipped: note.scrollWidth > note.clientWidth + 1,
      outsideViewport: noteBox.left < 0 || noteBox.right > innerWidth,
      noteRight: noteBox.right,
      diagnosticLeft: diagnosticBox.left,
    }
  })
  await page.screenshot({ path: 'verifier/v2/mobile-processing.png', scale: 'css' })
  await exit.click()
  const backgroundStrip = page.locator('.background-task-strip')
  await backgroundStrip.waitFor()
  const exitText = await backgroundStrip.innerText()
  await backgroundStrip.click()
  await page.locator('.processing-gate').waitFor()
  const layout = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }))
  const result = { understandingSubmissions, homeMetrics, walletText, processingHasOverallStatus: processingText.includes('漫画处理中') || processingText.includes('整理故事'), processingHasExit: processingText.includes('退出等待'), reportText, reportInViewport, progressValue, exitInViewport, privacyNote, waitingBadges, editingHints, exitText, layout, unexpectedApi, consoleErrors, pageErrors }
  result.hasHonestTiming = ['已用时间', '阶段进度', '2 / 4 步', '预计剩余', '正在建立本次预估', '首批 1–2 格完成并保存后', '最近更新', '不是时间比例', '最终保存前最高 99%'].every(text => reportText.includes(text))
  result.homeFirstScreen = homeMetrics.pickerBottom > 0 && homeMetrics.pickerBottom <= 800 && homeMetrics.exampleBottom <= 800 && homeMetrics.documentWidth <= 360 && homeMetrics.bodyWidth <= 360
  result.walletHonest = ['1 积分＝¥0.001', '76.92 Token', '14.71 Token', '480 积分（¥0.48）', '当前不能付款', '这是测试额度，不是人民币充值'].every(text => walletText.includes(text))
  result.privacyNoteVisible = privacyNote.text === '原视频与音轨始终留在本机' && !privacyNote.overlap && !privacyNote.clipped && !privacyNote.outsideViewport
  result.pass = understandingSubmissions === 1 && result.homeFirstScreen && result.walletHonest && result.processingHasOverallStatus && result.processingHasExit && result.hasHonestTiming && reportInViewport && progressValue < 100 && exitInViewport && result.privacyNoteVisible && waitingBadges === 0 && editingHints === 0 && exitText.includes('可退出等待') && layout.document <= 360 && layout.body <= 360 && !unexpectedApi.length && !consoleErrors.length && !pageErrors.length
  if (!result.pass) throw new Error(JSON.stringify(result))
  return result
}
