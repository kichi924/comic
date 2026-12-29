async page => {
  const consoleErrors = []
  const pageErrors = []
  const failedResponses = []
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('response', response => { if (response.status() >= 400) failedResponses.push({ status: response.status(), path: new URL(response.url()).pathname }) })

  await page.goto('http://localhost:3000/')
  await page.getByRole('heading', { name: /自己长成漫画/ }).waitFor({ timeout: 20000 })
  await page.getByRole('tab', { name: /AI 整格重绘/ }).first().click()
  await page.getByRole('button', { name: '打开全部风格' }).click()
  const dialog = page.getByRole('dialog', { name: '选择画面处理方式与风格' })
  await dialog.waitFor()
  const cards = dialog.locator('button[data-preview-label="AI 效果示意"]')
  const count = await cards.count()
  const selections = []
  for (let index = 0; index < count; index += 1) {
    const card = cards.nth(index)
    await card.scrollIntoViewIfNeeded()
    await card.click()
    const pressed = await card.getAttribute('aria-pressed')
    const text = (await card.innerText()).replace(/\s+/g, ' ').trim()
    selections.push({ index: index + 1, pressed, text: text.slice(0, 100) })
  }
  await dialog.getByRole('button', { name: /桂正和 · 清透日漫/ }).click()
  const imageState = await dialog.locator('img').evaluateAll(images => images.map(image => ({ alt: image.alt, loaded: image.complete && image.naturalWidth > 0, width: image.naturalWidth, height: image.naturalHeight })))
  const layout = await page.evaluate(() => {
    const dialogElement = document.querySelector('[role="dialog"]')
    const box = dialogElement?.getBoundingClientRect()
    return {
      viewportWidth: innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      dialog: box ? { left: box.left, right: box.right, top: box.top, bottom: box.bottom } : null,
    }
  })
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  const committedStyle = await page.evaluate(() => JSON.parse(localStorage.getItem('shengman_style_choice_v1') || 'null')?.aiStyle || null)
  const result = {
    count,
    selections,
    imageState,
    layout,
    committedStyle,
    consoleErrors,
    pageErrors,
    failedResponses,
    pass: count === 6 && committedStyle === 'katsura' && selections.every(item => item.pressed === 'true') && imageState.length === 6 && imageState.every(item => item.loaded) && layout.documentWidth <= layout.viewportWidth && layout.bodyWidth <= layout.viewportWidth && !consoleErrors.length && !pageErrors.length && !failedResponses.length,
  }
  if (!result.pass) throw new Error(JSON.stringify(result))
  return result
}
