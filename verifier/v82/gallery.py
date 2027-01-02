"""Regenerate every free before/after pair with the site's actual browser renderer.
Run from the repo root with SITE set to the local Vite development server.
"""
import base64
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

site=os.environ['SITE'].rstrip('/')
if urlsplit(site).hostname not in ('127.0.0.1','localhost') or urlsplit(site).port==3001:
    raise SystemExit('Use a local dev server')
out=Path('public/styles')
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox','--enable-unsafe-swiftshader'])
    page=browser.new_page()
    page.goto(site+'/api/capabilities')
    gallery=page.evaluate("""async()=>{
      const { STYLES }=await import('/src/lib/styles.ts')
      const { stylizeFrame }=await import('/src/lib/comic.ts')
      const results=[]
      let hasFace=false
      for(const {id,sample} of STYLES) {
        const image=await stylizeFrame('/styles/scene-'+sample+'.webp',id,undefined,()=>{hasFace=true})
        results.push([id,image])
      }
      if(!hasFace)throw Error('Face component not available, gallery was not changed')
      return results
    }""")
    assert len(gallery)==12 and len({name for name,_ in gallery})==12
    for name,image in gallery:
        assert name.isalnum() and image.startswith('data:image/jpeg;base64,')
        (out/f'local-{name}.jpg').write_bytes(base64.b64decode(image.split(',')[1]))
    print('Rendered all 12 cards with their matching sources')
    browser.close()
