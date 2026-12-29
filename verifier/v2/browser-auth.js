async page => {
  const username = 'shengman_auth_probe'
  const password = 'Shengman-Test-42!'
  const consoleErrors = []
  const pageErrors = []
  const thirdPartyAuthRequests = []
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.hostname === 'auth.kimi.com' || url.hostname === 'open.kimi.com') thirdPartyAuthRequests.push(request.url())
  })

  await page.context().clearCookies()
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('http://localhost:3000/login')
  await page.locator('#boot-screen').waitFor({ state: 'detached', timeout: 20000 })
  await page.getByRole('tab', { name: '注册新账号', exact: true }).click()
  await page.getByLabel('账号', { exact: true }).fill(username)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByLabel('再次输入密码', { exact: true }).fill(password)
  const registerLayout = await page.evaluate(() => {
    const button = document.querySelector('.login-form .primary-action')?.getBoundingClientRect()
    return { viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth, submitBottom: button?.bottom || 0 }
  })
  await page.screenshot({ path: 'verifier/v2/mobile-local-register.png', scale: 'css', fullPage: true })
  const noKimiButton = await page.getByRole('button', { name: /Kimi/ }).count() === 0
  await page.getByRole('button', { name: '注册并进入', exact: true }).click()
  await page.getByRole('heading', { name: /让故事，长成漫画/ }).waitFor({ timeout: 20000 })
  await page.getByRole('button', { name: username, exact: true }).waitFor({ timeout: 20000 })
  const registerWorked = await page.getByRole('button', { name: username, exact: true }).isVisible()
  const project = await page.evaluate(async () => {
    const created = await fetch('/api/jobs', {
      method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '独立账号验收作品', payload: { probe: true } }),
    })
    const createdBody = await created.json()
    const id = createdBody.id || ''
    const read = id ? await fetch(`/api/jobs/${id}`, { credentials: 'include' }) : null
    const readBody = read ? await read.json() : null
    return { id, createStatus: created.status, readStatus: read?.status || 0, title: readBody?.title || '' }
  })
  const projectSaved = Boolean(project.id) && project.createStatus === 200 && project.readStatus === 200 && project.title === '独立账号验收作品'

  const me = await page.evaluate(async () => {
    const response = await fetch('/api/trpc/auth.me', { credentials: 'include' })
    const body = await response.json()
    const data = (Array.isArray(body) ? body[0] : body)?.result?.data?.json
    return { status: response.status, data }
  })
  const passwordHashVisible = !me.data || Object.prototype.hasOwnProperty.call(me.data, 'passwordHash') || JSON.stringify(me.data).includes('scrypt-v1')

  await page.getByRole('button', { name: '作品', exact: true }).click()
  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  await page.getByRole('button', { name: '登录生漫', exact: true }).waitFor({ timeout: 20000 })
  const logoutWorked = page.url().includes('/login')
  const anonymousProjectStatus = await page.evaluate(async id => (await fetch(`/api/jobs/${id}`, { credentials: 'include' })).status, project.id)
  const anonymousProjectBlocked = anonymousProjectStatus === 401

  await page.getByLabel('账号', { exact: true }).fill(username)
  await page.getByLabel('密码', { exact: true }).fill('Wrong-Test-42!')
  await page.getByRole('button', { name: '登录生漫', exact: true }).click()
  const wrongPasswordMessage = page.getByRole('alert').filter({ hasText: '账号或密码不正确' })
  await wrongPasswordMessage.waitFor({ timeout: 20000 })
  const wrongPasswordRejected = await wrongPasswordMessage.isVisible()

  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登录生漫', exact: true }).click()
  await page.getByRole('button', { name: username, exact: true }).waitFor({ timeout: 20000 })
  const loginWorked = await page.getByRole('button', { name: username, exact: true }).isVisible()
  await page.reload()
  await page.getByRole('button', { name: username, exact: true }).waitFor({ timeout: 20000 })
  const reloadWorked = await page.getByRole('button', { name: username, exact: true }).isVisible()
  const restoredProject = await page.evaluate(async id => {
    const response = await fetch(`/api/jobs/${id}`, { credentials: 'include' })
    const body = await response.json()
    return { status: response.status, title: body.title || '' }
  }, project.id)
  const projectRestored = restoredProject.status === 200 && restoredProject.title === '独立账号验收作品'

  await page.goto('http://localhost:3000/api/oauth/callback?code=invalid&state=invalid')
  await page.getByRole('status').filter({ hasText: '旧版第三方登录已停用' }).waitFor({ timeout: 20000 })
  const legacyCallbackRedirected = page.url().includes('/login?reason=oauth-removed')
  const rawOAuthError = await page.getByText('{"error":"OAuth callback failed"}', { exact: true }).count()
  await page.setViewportSize({ width: 1280, height: 800 })
  const desktopLayout = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }))
  const bootPlaceholderRemaining = await page.locator('#boot-screen').count()
  await page.screenshot({ path: 'verifier/v2/desktop-local-login.png', scale: 'css', fullPage: true })

  const unexpectedConsoleErrors = consoleErrors.filter(text => !/Failed to load resource:.*401/.test(text))
  const result = {
    registerWorked,
    projectSaved,
    projectRestored,
    anonymousProjectBlocked,
    logoutWorked,
    wrongPasswordRejected,
    loginWorked,
    reloadWorked,
    noKimiButton,
    passwordHashVisible,
    meStatus: me.status,
    legacyCallbackRedirected,
    rawOAuthError,
    bootPlaceholderRemaining,
    registerLayout,
    desktopLayout,
    thirdPartyAuthRequests,
    consoleErrors,
    unexpectedConsoleErrors,
    pageErrors,
  }
  result.pass = registerWorked && projectSaved && projectRestored && anonymousProjectBlocked && logoutWorked && wrongPasswordRejected && loginWorked && reloadWorked && noKimiButton && !passwordHashVisible && me.status === 200 && legacyCallbackRedirected && rawOAuthError === 0 && bootPlaceholderRemaining === 0 && registerLayout.document <= 360 && registerLayout.body <= 360 && desktopLayout.document <= 1280 && desktopLayout.body <= 1280 && !thirdPartyAuthRequests.length && !unexpectedConsoleErrors.length && !pageErrors.length
  if (!result.pass) throw new Error(JSON.stringify(result))
  return result
}
