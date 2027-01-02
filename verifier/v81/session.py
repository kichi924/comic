"""Use a local instance connected to a disposable QA database only."""
import asyncio
import os
import re
import secrets
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect

site = os.environ['SITE'].rstrip('/')
if urlsplit(site).hostname not in {'localhost', '127.0.0.1'} or not os.environ.get('QA_DATABASE', '').endswith('_qa'):
    raise SystemExit('Use only a local QA instance and QA_DATABASE ending in _qa')


async def check(browser):
    context = await browser.new_context(viewport={'width': 390, 'height': 844}, locale='zh-CN')
    page = await context.new_page()
    page.set_default_timeout(15000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    username, password = 'qa' + secrets.token_hex(6), secrets.token_urlsafe(20)
    account = page.locator('.sm-account')

    def button(text):
        return page.get_by_role('button', name=text, exact=True)

    async def sign_in(register=False):
        values = [username, password, password] if register else [username, password]
        for i, value in enumerate(values):
            await page.locator('#local-auth-form input').nth(i).fill(value)
        await button('注册并进入' if register else '登录生漫').click()

    await page.goto(site + '/login?mode=register')
    await sign_in(register=True)
    await expect(account).to_contain_text(username, timeout=20000)
    me = re.compile(r'/api/trpc/[^?]*auth\.me')
    failures = 0
    retried = asyncio.Event()

    async def disconnected(route):
        nonlocal failures
        failures += 1
        await route.abort()
        if failures >= 3:
            retried.set()

    await page.route(me, disconnected)
    await page.reload()
    await expect(account).to_contain_text('核对账号中')
    await expect(account).to_contain_text('重试连接', timeout=10000)
    assert failures >= 2
    await page.unroute(me, disconnected)
    await account.click()
    await expect(account).to_contain_text(username)
    print('PASS: transient failure and reconnect')

    # Hold job creation while the processing view, background view and session refresh are checked.
    ready = asyncio.Event()
    release = asyncio.Event()

    async def pause_job(route):
        if route.request.method == 'POST':
            ready.set()
            await release.wait()
        await route.continue_()

    await page.route(site + '/api/jobs', pause_job)
    await page.locator('.aux-file-input').set_input_files('public/demo/rain-letter.mp4')
    await expect(button('免费生成漫画')).to_be_enabled()
    if await page.get_by_label('视频语音').count():
        await page.get_by_label('视频语音').select_option('off')
    await button('免费生成漫画').click()
    await asyncio.wait_for(ready.wait(), timeout=15)
    await expect(page.locator('.processing-account')).to_contain_text(username)
    await button('回创作台等待').click()
    await expect(account).to_contain_text(username)
    failures = 0
    retried.clear()
    await page.route(me, disconnected)
    await page.evaluate("document.dispatchEvent(new Event('visibilitychange', {bubbles: true}))")
    await asyncio.wait_for(retried.wait(), timeout=15)
    await expect(account).to_contain_text(username)
    await page.unroute(me, disconnected)
    async with page.expect_response(me) as refreshed:
        await page.evaluate("document.dispatchEvent(new Event('visibilitychange', {bubbles: true}))")
    assert 'no-store' in (await refreshed.value).headers['cache-control']
    await page.locator('.background-task-strip').click()
    await expect(page.locator('.processing-account')).to_contain_text(username)
    release.set()
    await page.wait_for_selector('.reading-actions', timeout=240000)
    await expect(account).to_contain_text(username)
    await expect(page.locator('.render-note')).not_to_contain_text('登录后')
    print('PASS: upload, background, failed refocus, successful refocus, resume, read')

    await context.clear_cookies()
    await button('保存作品').click()
    await expect(account).to_contain_text('登录 / 注册')
    await expect(page.locator('.reading-actions')).to_be_visible()
    await account.click()
    # Simulate a browser that did not send back its session cookie.
    async def anonymous(route):
        await route.fulfill(json=[{'result': {'data': {'json': None}}}])

    await page.route(me, anonymous)
    await sign_in()
    await expect(page.locator('.login-entry [role=alert]')).to_contain_text('Cookie')
    await page.unroute(me, anonymous)
    await sign_in()
    await expect(account).to_contain_text(username)
    await button('保存作品').click()
    await expect(page.locator('.render-note')).to_contain_text('作品已保存', timeout=30000)
    assert not errors, errors
    print('PASS: actual expiry, blocked cookie, login and save without losing the comic')
    await context.close()


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=os.getenv('CHROMIUM', '/usr/bin/chromium'), args=['--no-sandbox'])
        try:
            await check(browser)
        finally:
            await browser.close()


asyncio.run(main())
