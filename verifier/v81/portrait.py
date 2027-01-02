"""Mobile before/after gallery and on-device WebAssembly inference on a silent six-shot fixture."""
import os
from urllib.parse import urlsplit
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
site = os.environ['SITE'].rstrip('/')
if urlsplit(site).hostname not in ('127.0.0.1', 'localhost') or urlsplit(site).port == 3001:
 raise SystemExit('Use a local QA site, never the owner preview')
out = Path(os.getenv('QA_DIR', '.qa/portrait'))
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 p=b.new_page(viewport={'width':390,'height':844},locale='zh-CN')
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.on('console',lambda m:print(m.text[:160]) if m.type=='error' else None)
 p.on('requestfailed',lambda r: print('failed',r.url[:100]))
 p.set_default_timeout(60000)
 requests=[]
 p.context.on('request',lambda r: requests.append(r.url))
 p.goto(site)
 button=lambda t:p.get_by_role('button',name=t,exact=True).first
 # Verify both images load and the clip follows the slider on all 12 gallery cards.
 samples=set()
 for tab,count,kind in [('电影胶片',8,'胶片'),('AI 日漫',4,'日漫')]:
  button(tab).click()
  tiles=p.locator('.sm-rail .sm-tile')
  expect(tiles).to_have_count(count)
  for i in range(count):
   tile=tiles.nth(i)
   current=tile.locator('img').get_attribute('src')
   assert current not in samples
   samples.add(current)
   tile.locator('.sm-zoom').click()
   preview=p.get_by_role('dialog',name='画风预览')
   images=preview.locator('img')
   expect(images).to_have_count(2)
   expect(images.first).to_have_attribute('src',current)
   assert images.last.get_attribute('src')!=current
   p.wait_for_function("Array.from(document.querySelectorAll('.sm-preview img')).every(img=>img.complete && img.naturalWidth > 0)")
   before,after=images.last.bounding_box(),images.first.bounding_box()
   assert after==before and after['width']>200
   slider=preview.get_by_role('slider',name='滑动对比原帧与'+kind)
   slider.press('Home')
   assert slider.input_value()=='0' and '100%' in images.last.evaluate('e=>e.style.clipPath')
   slider.press('End')
   assert slider.input_value()=='100' and '100%' not in images.last.evaluate('e=>e.style.clipPath')
   if not i:
    slider.press('Home')
    for _ in range(5): slider.press('PageUp')
    p.wait_for_timeout(400)
    p.screenshot(path=out/('film-slider.png' if kind=='胶片' else 'slider.png'))
   button('关闭').click()
 print('PASS mobile comparisons across 12 distinct cards')
 button('AI 日漫人物').click()
 p.wait_for_timeout(500)
 p.screenshot(path=out/'home.png')
 p.locator('.aux-file-input').set_input_files(Path(__file__).with_name('portrait.mp4'))
 expect(p.get_by_label('日漫线稿',exact=True)).to_have_value('local')
 button('下载日漫组件').click()
 expect(button('已下载并校验')).to_be_disabled(timeout=90000)
 p.locator('.sm-file input').set_input_files({'name':'scene.srt','mimeType':'text/plain','buffer':'''1
00:00:00,100 --> 00:00:01,900
旁白：雨停前的十分钟。

2
00:00:02,100 --> 00:00:03,900
小夏：你拍到了吗？

3
00:00:04,100 --> 00:00:05,900
阿照：再等一下！

4
00:00:06,100 --> 00:00:07,900
小夏：好啦，笑一个！

5
00:00:08,100 --> 00:00:09,900
旁白：最后抢镜的居然是……

6
00:00:10,100 --> 00:00:11,900
音效：喵！
'''.encode()})
 p.get_by_text('已导入 6 条字幕',exact=False).wait_for()
 button('免费生成漫画').click()
 p.wait_for_selector('.reading-actions',timeout=240000)
 print('alert',p.locator('.inline-error').all_text_contents())
 p.evaluate('document.querySelectorAll("img").forEach(i=>i.loading="eager")')
 p.evaluate('document.fonts.ready')
 p.wait_for_timeout(800)
 p.screenshot(path=out/'mobile.png',full_page=True)
 assert any('/ink-v1/anime.onnx' in url for url in requests)
 assert not any('/api/ink' in url for url in requests)
 assert p.locator('.sm-speech-outline').count()==3
 assert p.locator('.inline-error').count()==0
 assert p.locator('[data-outside=true]').count()==0
 assert p.locator('.sm-frame').count()==6
 assert p.evaluate('performance.getEntriesByName("shengman-frame-styled").length')==6
 assert p.locator('.sm-letter--sfx').count()>=1
 assert p.locator('.sm-letter--caption').count()==2
 expect(p.locator('.sm-letter--dialogue').first).to_have_attribute('aria-label','对白，小夏，你拍到了吗？')
 for i, frame in enumerate(p.locator('.sm-frame').all()):
  frame.scroll_into_view_if_needed()
  frame.screenshot(path=out/f'panel-{i}.jpg')
 with p.expect_download(timeout=60000) as d:button('导出 JPG').click()
 d.value.save_as(out/'reader.jpg')
 assert not errors, errors
 print('PASS portrait upload, six unique shots, in-frame captions, SFX, speech and JPG')
 b.close()
