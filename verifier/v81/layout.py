"""Mobile reader and drag regression, using just the included video and a guest session.

From the repository root run SITE=http://127.0.0.1:3064 python verifier/v81/layout.py
"""
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

site = os.environ["SITE"].rstrip("/")
if urlsplit(site).hostname not in {"localhost", "127.0.0.1"}:
    raise SystemExit("Use a local QA instance.")


def check(page):
    page.set_default_timeout(30000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def click(label):
        page.get_by_role("button", name=label, exact=True).first.click()

    page.goto(site)
    page.wait_for_selector(".sm-hero")
    page.locator(".aux-file-input").set_input_files("public/demo/rain-letter.mp4")
    expect(page.get_by_role("button", name="免费生成漫画")).to_be_enabled()
    if page.get_by_label("视频语音").count():
        page.get_by_label("视频语音").select_option("off")
    click("免费生成漫画")
    page.wait_for_selector(".reading-actions", timeout=240000)
    for kind in ("caption", "dialogue", "sfx"):
        assert page.locator(".sm-frame .sm-letter--" + kind).count(), kind
    for frame in page.locator(".sm-frame").all():
        frame.scroll_into_view_if_needed()
        assert frame.evaluate("""el => {
          const image = el.querySelector('img').getBoundingClientRect()
          return image.width > 0 && image.height > 0 &&
            [...el.querySelectorAll('.sm-letter')].every(text => {
              const r = text.getBoundingClientRect()
              return r.x >= image.x && r.right <= image.right &&
                r.y >= image.y && r.bottom <= image.bottom
            })
        }""")
    click("编辑漫画")
    bubble = page.locator(".manga-page--editing .sm-frame .sm-letter--dialogue").first
    page.wait_for_function("() => window.scrollY === 0")
    bubble.evaluate("el => el.scrollIntoView({block:'center', behavior:'instant'})")
    expect(bubble).to_be_in_viewport()
    container = bubble.locator("..").bounding_box()
    start = bubble.bounding_box()
    x = start["x"] + start["width"] / 2
    y = start["y"] + start["height"] / 2
    side = .15 if x > container["x"] + container["width"] / 2 else .85
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(container["x"] + container["width"] * side,
                    container["y"] + container["height"] * .75, steps=6)
    page.mouse.up()
    page.wait_for_function("""x => {
      const node = document.querySelector('.manga-page--editing .sm-letter--dialogue')
      return Math.abs(node.getBoundingClientRect().x - x) > 80
    }""", arg=start["x"])
    dialog = page.get_by_role("dialog", name="修改对白")
    expect(dialog).to_have_count(0)
    bubble.click()
    dialog.locator("input").fill("你也在等雨停吗？")
    dialog.get_by_role("button", name="完成").click()
    expect(bubble).to_have_attribute("aria-label", "对白，你也在等雨停吗？")
    click("完成，阅读长漫")
    expect(page.locator(".reading-page .sm-letter--dialogue").first).to_have_attribute("aria-label", "对白，你也在等雨停吗？")
    assert not errors, errors
    print("PASS mobile in-picture lettering, balloon drag, edit and return to reader")


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM", "/usr/bin/chromium"), args=["--no-sandbox"])
    try:
        check(browser.new_page(viewport={"width": 390, "height": 850}, locale="zh-CN"))
    finally:
        browser.close()
