"""Generate a six-shot silent fixture in the QA folder, try both film and free hosted ink."""
import os, subprocess, time
from urllib.parse import urlsplit
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
site=os.environ['SITE'].rstrip('/')
if urlsplit(site).hostname not in ('127.0.0.1','localhost') or urlsplit(site).port==3001:
    raise SystemExit('Use an isolated local QA server')
out=Path(os.environ.get('QA_DIR','.qa/movie'))
out.mkdir(exist_ok=True,parents=True)
clip=out/'夏日来信.mp4'
subprocess.run(['ffmpeg','-loglevel','error','-y','-framerate','1/2','-i','public/styles/scene-%d.webp','-r','12','-t','12','-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-crf','15',str(clip)],check=True)
lines=['小夏：快点，车要开了！','阿远：等等，你的信。','旁白：那天的雨，下了整整一夜。','小夏：我们还会再见吗？','阿远：约好了，明年夏天。','音效：叮铃！']
cues='\n\n'.join(f'{i+1}\n00:00:{i*2:02},100 --> 00:00:{i*2+1:02},900\n{text}' for i,text in enumerate(lines))
(out/'夏日来信.srt').write_text(cues)
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox','--enable-unsafe-swiftshader'])
    p=b.new_page(viewport={'width':390,'height':844},locale='zh-CN')
    p.set_default_timeout(40000)
    errors=[]
    p.on('pageerror',lambda e: errors.append(str(e)))
    calls=[]
    p.on('response',lambda r:calls.append((r.status,r.request.method)) if r.url.endswith('/api/ink') else None)
    p.on('console',lambda m:print(m.text[:120]) if m.type=='error' else None)
    btn=lambda t:p.get_by_role('button',name=t,exact=True).first
    def shot(name):
        p.evaluate('document.fonts.ready')
        p.wait_for_timeout(320)
        p.screenshot(path=out/(name+'.jpg'),quality=92)
    def export(name):
        p.evaluate('document.querySelectorAll("img").forEach(i=>i.loading="eager")')
        p.evaluate('document.fonts.ready')
        p.wait_for_timeout(500)
        with p.expect_download(timeout=60000) as download: btn('导出 JPG').click()
        download.value.save_as(out/(name+'.jpg'))
        assert (out/(name+'.jpg')).read_bytes().startswith(b'\xff\xd8')
    try:
        p.goto(site)
        btn('电影胶片').click()
        btn('镰仓初夏').click()
        shot('gallery')
        btn('预览镰仓初夏').click()
        shot('compare')
        btn('关闭').click()
        p.locator('.aux-file-input').set_input_files(clip)
        p.locator('.sm-file input').set_input_files(out/'夏日来信.srt')
        p.get_by_text('已导入 6 条字幕',exact=False).wait_for()
        btn('免费生成电影条漫').click()
        p.wait_for_selector('.reading-actions',timeout=120000)
        cells=p.locator('.sm-cinema .sm-frame')
        expect(cells).to_have_count(6)
        expect(p.locator('.sm-comic')).to_contain_text('快点，车要开了！')
        assert not calls
        assert cells.evaluate_all("""frames=>frames.every(frame=>{
          const outer=frame.getBoundingClientRect(),inner=frame.querySelector('.sm-screen').getBoundingClientRect()
          return Math.abs(outer.width/outer.height-16/9)<0.02 && inner.top>outer.top+5 && inner.bottom<outer.bottom-5 &&
           [...frame.querySelectorAll('.sm-letter--dialogue,.sm-letter--caption')].every(e=>e.getBoundingClientRect().top>=inner.bottom-1)
        })""")
        shot('cinema')
        export('movie')
        print('Movie and bottom subtitle rendering pass')
        btn('编辑漫画').click()
        btn('第 1 格设置').click()
        expect(p.get_by_label('气泡指向')).to_have_count(0)
        expect(p.get_by_label('漫画构图')).to_have_count(0)
        btn('完成本格，继续看长漫').click()
        p.locator('.sm-letter--dialogue').first.click()
        p.locator('#overlay-inline-input').fill('快点，末班车要开了！')
        btn('完成').click()
        btn('返回阅读').click()
        btn('换风格').click()
        p.get_by_role('tab',name='AI 日漫').click()
        p.get_by_label('日漫线稿').select_option('server')
        shot('server')
        start=time.monotonic()
        btn('应用并重新漫画化').click()
        p.wait_for_selector('.reading-actions',timeout=240000)
        print('Inference',calls,round(time.monotonic()-start,1),'s',p.locator('.inline-error').all_text_contents())
        assert calls==[(200,'POST')]*6
        expect(p.locator('.sm-cinema')).to_have_count(0)
        expect(p.locator('.sm-comic')).to_contain_text('末班车要开了！')
        assert not any('/ink-v1/anime.onnx' in u for u in p.evaluate('performance.getEntriesByType("resource").map(r=>r.name)'))
        export('manga')
        assert not errors,errors
        print('PASS film to server AI, original edits, JPG and no browser line model download')
    finally:
        p.screenshot(path=out/'last.jpg')
        b.close()
