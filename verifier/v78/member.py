"""Disposable local DB only. Requires SIGNUP_CREDITS=2000, empty merchant drafts."""
import os
import secrets
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

site = os.environ.get('SITE', 'http://127.0.0.1:3000')
if urlsplit(site).hostname not in {'127.0.0.1', 'localhost'}:
    raise SystemExit('Use the local QA instance only')
out = Path(os.getenv('QA_DIR', '.qa'))
out.mkdir(exist_ok=True, parents=True)

def sql(query):
    return subprocess.check_output([
        os.environ.get('MYSQL_BIN', 'mariadb'), '--no-defaults',
        '-S', os.environ['QA_SOCKET'], os.environ['QA_DATABASE'],
        '--batch', '--skip-column-names', '-e', query], text=True).strip()

def click(p, name):
    p.get_by_role('button', name=name, exact=True).click()

def check(p, label):
    p.locator('.mc-body').evaluate('el => el.scrollTo(0,0)')
    assert p.locator('.mc-body').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    p.locator('.mc').screenshot(path=out/(label+'.png'))
    print(label, flush=True)

def register(b, width):
    p = b.new_page(viewport={'width':width, 'height':850}, locale='zh-CN')
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.set_default_timeout(15000)
    username = 'smqa'+secrets.token_hex(7)
    password = secrets.token_urlsafe(20)
    p.goto(site+'/login?mode=register')
    for i,v in enumerate([username, password, password]):
        p.locator('#local-auth-form input').nth(i).fill(v)
    click(p, '注册并进入')
    expect(p.locator('.sm-account')).to_contain_text(username)
    return p,username,password

def wallet(p, balance, price):
    data = p.request.get(site+'/api/wallet').json()
    assert data['balance'] == balance and data['pricing']['redrawPerPanel'] == price
    assert not data['paymentAvailable']

with sync_playwright() as pw:
    errors = []
    b = pw.chromium.launch(executable_path=os.getenv('CHROMIUM', '/usr/bin/chromium'), args=['--no-sandbox'])
    role_where = ''
    try:
        p,user,pwd = register(b,390)
        wallet(p,2000,80)
        p.locator('.sm-account').click()
        p.locator('.mc-avatars button').nth(2).click()
        p.locator('input[name=name]').fill('一朵雨云')
        p.locator('textarea[name=bio]').fill('记录生活里的奇遇')
        p.locator('input[name=email]').fill('test@example.com')
        click(p,'保存档案')
        p.get_by_text('档案已更新').wait_for()
        assert not p.get_by_role('button',name='管理后台').count()
        p.reload()
        expect(p.locator('.sm-account')).to_contain_text('一朵雨云')
        p.locator('.sm-account').click()
        expect(p.locator('textarea[name=bio]')).to_have_value('记录生活里的奇遇')
        expect(p.locator('input[name=email]')).to_have_value('test@example.com')
        expect(p.locator('.mc-icon')).to_have_text('🐼')
        check(p,'profile')
        p.get_by_text('登录与安全').click()
        p.locator('input[name=current]').fill(pwd)
        pwd_new=secrets.token_urlsafe(20)
        p.locator('input[name=next]').fill(pwd_new)
        click(p,'更新密码')
        p.get_by_text('密码已更新').wait_for()
        click(p,'积分与会员')
        for channel in ['支付宝','微信支付']:
            expect(p.get_by_role('button', name=channel+' · 未开通')).to_be_disabled()
        click(p,'1000 积分开通 · 30 天')
        click(p,'取消')
        wallet(p,2000,80)
        for i,action in enumerate(['开通','续期']):
            click(p,'1000 积分'+action+' · 30 天')
            click(p,'确认支付积分')
            p.get_by_text('兑换成功，会员权益已生效').wait_for()
            wallet(p,1000*(1-i),64)
            expect(p.locator('.mc-entry')).to_have_count(2+i)
            check(p,'wallet-'+action)
        expect(p.get_by_role('button',name='1000 积分续期 · 30 天')).to_be_disabled()
        click(p,'我的档案')
        click(p,'退出登录')
        p.locator('#local-auth-form input').nth(0).fill(user)
        p.locator('#local-auth-form input').nth(1).fill(pwd_new)
        click(p,'登录生漫')
        expect(p.locator('.sm-account')).to_contain_text('一朵雨云')
        wallet(p,0,64)
        reader = p
        p,staff,_ = register(b,1250)
        role_where = f"unionId='local:{staff}' AND name='{staff}'"
        assert sql(f"SELECT role FROM users WHERE {role_where}")=='user'
        sql(f"UPDATE users SET role='admin' WHERE {role_where}")
        p.reload()
        expect(p.locator('.sm-account')).to_contain_text(staff)
        click(p,'会员中心')
        click(p,'管理后台')
        p.get_by_label('搜索用户').fill(user)
        click(p,'搜索')
        expect(p.locator('.mc-entry')).to_have_count(1)
        expect(p.locator('.mc-entry')).to_contain_text(user)
        click(p,'查看')
        p.locator('input[name=amount]').fill('300')
        p.locator('input[name=reason]').fill('会员测试赠分')
        p.once('dialog',lambda d:d.accept())
        click(p,'提交操作')
        p.get_by_text('操作已记录').wait_for()
        expect(p.locator('.mc-entry').first).to_contain_text('会员测试赠分')
        check(p,'admin-user')
        wallet(reader,300,64)
        for action in ('grantPlus', 'suspend', 'restore'):
            p.locator('select').select_option(action)
            p.locator('input[name=reason]').fill('测试管理操作 '+action)
            p.once('dialog',lambda d:d.accept())
            click(p,'提交操作')
            p.get_by_text('操作已记录').wait_for()
            if action=='suspend':
                assert reader.request.get(site+'/api/wallet').status==401
        click(p,'分享')
        p.get_by_text('下架后原分享链接', exact=False).wait_for()
        click(p,'支付')
        p.locator('input[name=merchantId]').first.wait_for()
        check(p,'admin-pay')
        for i,channel in enumerate(['wechat','alipay']):
            field = p.locator('input[name=merchantId]').nth(i)
            assert field.input_value()=='', 'Expected an empty draft in the QA DB'
            for value in ['QA1234','']:
                field.fill(value)
                p.get_by_role('button',name='保存草稿').nth(i).click()
                p.get_by_text('草稿已保存，支付仍关闭').wait_for()
                assert sql("SELECT merchant_id FROM comic_payment_drafts WHERE channel='"+channel+"'") == value
                wallet(p,2000,80)
                assert p.request.post(site+'/api/payments/'+channel+'/notify').status==501
        click(p,'操作记录')
        p.get_by_text('会员测试赠分', exact=False).first.wait_for()
        check(p,'admin-audit')
        assert not errors,errors
        print('PASS')
    except Exception:
        p.screenshot(path=out/'member-failed.png')
        print(errors)
        raise
    finally:
        if role_where:
            sql(f"UPDATE users SET role='user' WHERE {role_where}")
            assert sql(f"SELECT role FROM users WHERE {role_where}")=='user'
        b.close()
