async page => {
  const consoleErrors = []
  const pageErrors = []
  const failedResponses = []
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('response', response => { if (response.status() >= 400) failedResponses.push({ status: response.status(), path: new URL(response.url()).pathname }) })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('http://localhost:3000/')
  await page.getByRole('heading', { name: /自己长成漫画/ }).waitFor({ timeout: 20000 })
  await page.getByRole('tab', { name: /AI 整格重绘/ }).first().click()
  await page.getByRole('button', { name: '打开全部风格' }).click()
  const dialog = page.getByRole('dialog', { name: '选择画面处理方式与风格' })
  await dialog.waitFor()
  await dialog.getByRole('button', { name: /桂正和 · 清透日漫/ }).click()
  const cardLocator = dialog.locator('button[data-preview-label="AI 效果示意"]')
  const cards = await cardLocator.count()
  for (let index = 0; index < cards; index += 1) {
    const card = cardLocator.nth(index)
    await card.scrollIntoViewIfNeeded()
    await card.click()
    await card.locator('img').evaluate(async image => {
      for (let attempt = 0; attempt < 30 && !(image.complete && image.naturalWidth > 0); attempt += 1) await new Promise(resolve => setTimeout(resolve, 100))
    })
  }
  const katsuraCard = dialog.getByRole('button', { name: /桂正和 · 清透日漫/ })
  await katsuraCard.click()
  const selectedKatsura = await katsuraCard.getAttribute('aria-pressed')
  const images = await dialog.locator('img').evaluateAll(items => items.map(image => ({ loaded: image.complete && image.naturalWidth > 0, width: image.naturalWidth, height: image.naturalHeight })))
  const layout = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }))
  await page.waitForTimeout(200)
  await page.screenshot({ path: 'verifier/v1/desktop-ai-styles.png', type: 'png', scale: 'css' })
  const result = { cards, images, layout, selectedKatsura, consoleErrors, pageErrors, failedResponses, pass: cards === 6 && selectedKatsura === 'true' && images.every(image => image.loaded) && layout.document <= layout.viewport && layout.body <= layout.viewport && !consoleErrors.length && !pageErrors.length && !failedResponses.length }
  if (!result.pass) throw new Error(JSON.stringify(result))
  return result
}
