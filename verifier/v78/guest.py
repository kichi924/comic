"""QA guest regression for free AI manga and film, without a paid gateway or an account."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
site = os.getenv('SITE','http://127.0.0.1:3000')
out = Path(os.getenv('QA_DIR','.qa'))
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox'])
    p = browser.new_page(viewport={'width':390,'height':850},locale='zh-CN')
    errors = []
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.set_default_timeout(15000)
    def click(label):
        p.get_by_role('button',name=label,exact=True).first.click()
    try:
        p.goto(site)
        p.wait_for_selector('.sm-hero')
        caps = p.request.get(site+'/api/capabilities').json()
        assert caps['redraw']==False
        expect(p.get_by_role('button',name='AI 日漫',exact=True)).to_have_attribute('aria-pressed','true')
        expect(p.get_by_role('button',name='电影胶片',exact=True)).to_be_visible()
        expect(p.get_by_role('button',name='选择云端整格重绘',exact=False)).to_have_count(0)
        for path in ['/api/jobs','/api/wallet','/api/jobs/published/mine']:
            assert p.request.get(site+path).status==401
        for path in ['/api/wallet/test-credit','/api/projects','/api/understand-video','/api/redraw-panel','/api/miniprogram/story']:
            assert p.request.post(site+path).status==410
        click('使用帮助与隐私')
        p.get_by_text('素材隐私',exact=True).wait_for()
        click('关闭')
        click('切换主题')
        p.get_by_role('radio').last.click()
        p.reload()
        click('切换主题')
        expect(p.get_by_role('radio').last).to_have_attribute('aria-checked','true')
        click('关闭页面主题')
        print('Guest access, disabled endpoints, help and theme persistence OK')
        p.locator('.aux-file-input').set_input_files({'name':'a.txt','mimeType':'text/plain','buffer':b'abc'})
        p.locator('.upload-error').wait_for()
        p.locator('.aux-file-input').set_input_files('public/demo/rain-letter.mp4')
        expect(p.get_by_role('button',name='免费生成漫画')).to_be_enabled()
        if not caps['asr']:
            expect(p.get_by_label('视频语音')).to_have_count(0)
            expect(p.get_by_role('dialog')).to_contain_text('本站暂未启用语音识别')
        else:
            expect(p.get_by_label('视频语音')).to_be_visible()
        picker = p.get_by_label('选择生成画风')
        expect(picker.locator('optgroup')).to_have_count(2)
        expect(picker.locator('optgroup').first.locator('option')).to_have_count(4)
        expect(picker.locator('optgroup').last.locator('option')).to_have_count(8)
        expect(picker.locator('option[value=ghibli]')).to_have_count(0)
        expect(p.get_by_role('button',name='确认计费并生成')).to_have_count(0)
        engine = p.get_by_label('日漫线稿',exact=True)
        expect(engine).to_have_value('local')
        if caps.get('ink'):
            engine.select_option('server')
            expect(p.get_by_role('dialog')).to_contain_text('320 × 320')
            engine.select_option('local')
        else:
            expect(engine.locator('option[value=server]')).to_have_count(0)
        picker.select_option('filmSilver')
        expect(picker).to_have_value('filmSilver')
        expect(engine).to_have_count(0)
        expect(p.get_by_role('button',name='免费生成电影条漫')).to_be_enabled()
        picker.select_option('manga')
        expect(p.get_by_role('button',name='免费生成漫画')).to_be_enabled()
        p.locator('.sm-file input').set_input_files({'name':'cues.vtt','mimeType':'text/vtt','buffer':'WEBVTT\n\n00:00:00.000 --> 00:00:02.300\n小雨：我到了！\n'.encode()})
        p.get_by_text('已导入 1 条字幕',exact=False).wait_for()
        click('免费生成漫画')
        p.wait_for_selector('.reading-actions',timeout=240000)
        expect(p.locator('.sm-comic')).to_contain_text('我到了！')
        click('换风格')
        choices = p.locator('.style-modal-rail button')
        expect(choices).to_have_count(4)
        p.get_by_role('tab',name='电影胶片').click()
        expect(choices).to_have_count(8)
        expect(p.get_by_role('slider',name='滑动对比原帧与胶片')).to_be_visible()
        p.get_by_role('tab',name='AI 日漫').click()
        expect(choices).to_have_count(4)
        expect(choices.nth(1)).to_contain_text('AI 黑白日漫')
        choices.nth(1).click()
        expect(p.get_by_role('slider',name='滑动对比原帧与日漫')).to_be_visible()
        click('应用并重新漫画化')
        p.wait_for_selector('.reading-actions',timeout=240000)
        expect(p.locator('.sm-comic')).to_contain_text('我到了！')
        print('Invalid media rejected, hidden paid controls, WebVTT and local style change OK')
        with p.expect_download(timeout=30000) as jpg:
            click('导出 JPG')
        jpg.value.save_as(out/'guest.jpg')
        assert (out/'guest.jpg').read_bytes().startswith(b'\xff\xd8')
        assert not errors,errors
        print('PASS')
    except Exception:
        p.screenshot(path=out/'guest-failure.png')
        raise
    finally:
        browser.close()
