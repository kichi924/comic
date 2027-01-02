"""Playwright smoke test for a disposable DB. Creates two accounts and revokes its publication."""
import os, secrets
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
site=os.getenv("SITE","http://127.0.0.1:3000")
out=Path(os.getenv("QA_DIR",".qa"))
out.mkdir(exist_ok=True,parents=True)
def click(p,text):
    p.get_by_role('button',name=text,exact=True).first.click()
def shot(p,name,full=False):
    p.screenshot(path=out/(name+'.png'),full_page=full)
def register(p):
    p.get_by_role('tab',name='注册新账号').click()
    pwd='Demo_'+secrets.token_hex(8)
    for x,v in enumerate(['qa'+secrets.token_hex(6),pwd,pwd]):
        p.locator('#local-auth-form input').nth(x).fill(v)
    click(p,'注册并进入')
    p.locator('#local-auth-form').wait_for(state='hidden')
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox'])
    errors=[]
    def page(width):
        p=browser.new_page(viewport={'width':width,'height':910},locale="zh-CN")
        p.set_default_timeout(20000)
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.on('response',lambda r: print('HTTP',r.status,r.url[:70]) if r.status>=400 else None)
        return p
    a=page(1280)
    p=a
    try:
        a.goto(site)
        a.wait_for_selector('.sm-hero')
        click(a,'AI 日漫')
        click(a,'下一种画风')
        expect(a.get_by_role('button',name='AI 黑白日漫',exact=True)).to_have_attribute('aria-pressed','true')
        click(a,'体验示例')
        a.wait_for_selector('.reading-actions',timeout=240000)
        print('Guest demo',a.locator('.sm-cell').count(),flush=True)
        a.evaluate('document.querySelectorAll("img").forEach(i=>i.loading="eager")')
        a.wait_for_timeout(500)
        shot(a,'demo',True)
        click(a,'第 1 格播放原片节选')
        a.wait_for_selector('.sm-frame video')
        a.wait_for_function("document.querySelector('.sm-frame video').currentTime > 0")
        click(a,'第 1 格暂停原片节选')
        click(a,'编辑漫画')
        click(a,'第 1 格设置')
        a.locator('#panel-caption').fill("雨夜，我们又见面了。")
        a.locator('#panel-dialogue').fill("下雨啦！")
        click(a,'完成本格，继续看长漫')
        click(a,'完成，阅读长漫')
        a.wait_for_selector('.reading-actions')
        click(a,'分享网页')
        register(a)
        print('Creator signed up',flush=True)
        click(a,'分享网页')
        a.get_by_role('checkbox',name='公开 Live',exact=False).check()
        click(a,'保存并生成分享链接')
        link=a.locator('input[aria-label=分享链接]')
        link.wait_for(timeout=40000)
        url=link.input_value()
        token=url.split('share=')[1]
        assert len(token)==24
        print('Published',flush=True)
        with a.expect_download() as web:
            click(a,'下载 HTML 阅读页')
        web.value.save_as(out/'reader.html')
        check=page(390)
        check.set_content((out/'reader.html').read_text())
        check.wait_for_function('Array.from(document.images).length>1 && Array.from(document.images).every(i=>i.naturalWidth>0)')
        assert token in check.get_by_text('注册生漫，制作同款').get_attribute('href')
        assert '下雨啦' in check.locator('main').inner_text()
        assert check.locator('svg path').count()>0
        assert check.locator('svg rect').count()>0
        assert check.locator('body').evaluate('(e)=>e.scrollWidth')<=390
        shot(check,'html',True)
        check.get_by_text('注册生漫，制作同款').click()
        check.wait_for_selector('#local-auth-form')
        assert check.locator('#local-auth-form input').count()==3
        register(check)
        check.wait_for_selector('.sm-hero')
        check.close()
        print('Downloaded HTML with registration link OK',flush=True)
        with a.expect_download(timeout=30000) as download:
            click(a,'下载含作品二维码的 JPG')
        download.value.save_as(out/'comic.jpg')
        assert (out/'comic.jpg').read_bytes().startswith(b'\xff\xd8')
        p=r=page(390)
        r.goto(url)
        r.wait_for_selector('.sm-frame > img:not(.sm-live-media)')
        r.wait_for_function('Array.from(document.querySelectorAll(".sm-frame > img:not(.sm-live-media)")).every(i=>i.naturalWidth>0)')
        expect(r.get_by_text('下雨啦！',exact=True).first).to_be_visible()
        assert r.locator('body').evaluate('(e)=>e.scrollWidth')<=390
        r.locator('.sm-cell').last.scroll_into_view_if_needed()
        r.wait_for_function('document.querySelectorAll(".sm-frame > img:not(.sm-live-media)").length===6 && Array.from(document.querySelectorAll(".sm-frame > img:not(.sm-live-media)")).every(i=>i.complete && i.naturalWidth>0)')
        r.evaluate('window.scrollTo({top:0,behavior:"instant"})')
        r.wait_for_timeout(350)
        shot(r,'reader')
        shot(r,'reader-full',True)
        click(r,'第 1 格播放原片节选')
        r.wait_for_selector('.sm-live-media')
        assert r.locator('.sm-frame .sm-live-media').first.get_attribute('src').startswith('data:image/jpeg')
        assert not r.locator('video').count()
        print('Anonymous mobile Live and JPG OK',flush=True)
        click(r,'第 1 格暂停原片节选')
        click(r,'点赞 0')
        register(r)
        click(r,'点赞 0')
        expect(r.get_by_role('button',name='已赞 1')).to_be_visible()
        path='/api/jobs/share/'+token
        resp=r.request.post(site+path+'/like',data={'liked':True})
        assert resp.json()['likes']==1
        assert r.request.delete(site+path).status==404
        assert not r.request.get(site+'/api/jobs').json()['jobs']
        click(r,'已赞 1')
        expect(r.get_by_role('button',name='点赞 0')).to_be_visible()
        print('Referral, idempotent like, unlike and ownership OK',flush=True)
        p=a
        click(a,'关闭')
        click(a,'我的作品')
        expect(a.locator('.sm-published small').first).to_contain_text('2 注册')
        a.once('dialog',lambda d:d.accept())
        click(a,'撤销')
        a.locator('.sm-published').wait_for(state='hidden')
        assert r.request.get(site+path).status==404
        assert r.request.get(site+path+'/asset/0').status==404
        a.locator('.job-row').first.click()
        a.locator('.jobs-drawer').wait_for(state='hidden')
        expect(a.get_by_text('下雨啦！',exact=True).first).to_be_visible()
        expect(a.get_by_role('button',name='关联原视频，恢复 Live')).to_be_visible()
        print('Revoke and saved work reopen OK',flush=True)
        click(a,'新故事')
        click(a,'AI 日漫')
        click(a,'AI 日漫人物')
        a.locator('input.aux-file-input').set_input_files('public/demo/rain-letter.mp4')
        a.locator('.sm-file input').set_input_files({'name':'scene.srt','mimeType':'text/plain','buffer':'''1
00:00:00,000 --> 00:00:02,300
旁白：雨还没停。

2
00:00:07,000 --> 00:00:10,000
小雨：你来啦！
'''.encode()})
        a.get_by_text('已导入 2 条字幕',exact=False).wait_for()
        click(a,'免费生成漫画')
        a.wait_for_selector('.reading-actions',timeout=240000)
        shot(a,'subtitles',True)
        print('Authenticated upload',a.locator('.sm-comic').inner_text()[:280],flush=True)
        expect(a.locator('.story-evidence')).to_contain_text('1 句对白')
        assert '你来啦' in a.locator('.sm-comic').inner_text()
        assert '雨还没停' in a.locator('.sm-comic').inner_text()
        assert not errors,errors
        print('PASS',flush=True)
    except Exception:
        shot(p,'failure')
        print(p.locator('body').inner_text()[-1500:],errors,flush=True)
        raise
    finally:
        browser.close()
