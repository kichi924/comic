"""Exercise the real mobile editor against an isolated QA server.

SITE=http://127.0.0.1:3080 python verifier/v80/reframe.py
Creates an ordinary account and a single private work. Never changes roles or publishes.
"""
import os
import secrets
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

site = os.environ["SITE"].rstrip("/")
url = urlsplit(site)
if url.hostname not in ("127.0.0.1", "localhost") or url.port == 3001:
    raise SystemExit("Use a local disposable QA site, never the owner preview.")
out = Path(os.getenv("QA_DIR", ".qa/reframe"))
out.mkdir(exist_ok=True, parents=True)
video = Path("public/demo/rain-letter.mp4").resolve()
expect.set_options(timeout=30000)


def run(page):
    def button(name):
        return page.get_by_role("button", name=name, exact=True).first

    def saved_panels():
        jobs = page.request.get(site + "/api/jobs").json()["jobs"]
        assert len(jobs) == 1 and jobs[0]["status"] == "complete"
        result = page.request.get(site + "/api/jobs/" + jobs[0]["id"]).json()["result"]
        return result["panels"]

    def open_frame(n):
        direct = button(f"第 {n} 格重选画面")
        if direct.is_visible():
            direct.click()
        else:
            button(f"第 {n} 格设置").click()
            button("重选画面与裁剪").click()
        expect(dialog).to_be_visible()
        expect(dialog.locator("header")).to_contain_text(f"第 {n} 格")
        expect(dialog.locator(".fs-film img")).to_have_count(9)

    page.set_default_timeout(30000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(site + "/login?mode=register")
    username, pwd = "frame" + secrets.token_hex(6), secrets.token_urlsafe(20)
    for i, value in enumerate([username, pwd, pwd]):
        page.locator("#local-auth-form input").nth(i).fill(value)
    button("注册并进入").click()
    expect(page.locator(".sm-account")).to_contain_text(username)
    button("AI 日漫").click()
    button("AI 日漫人物").click()
    page.locator(".aux-file-input").set_input_files(video)
    page.locator(".sm-file input").set_input_files("docs/示例字幕.srt")
    button("免费生成漫画").click()
    page.wait_for_selector(".reading-actions", timeout=240000)
    expect(button("编辑漫画")).to_be_enabled()
    before = saved_panels()
    assert len(before) >= 2
    print("Private creation OK", len(before))
    button("编辑漫画").click()
    dialog = page.locator("dialog.frame-studio")
    open_frame(2)
    # Cancel must preserve the existing frame and its original image.
    button("向后微调 0.05 秒").click()
    button("关闭取景").click()
    expect(dialog).to_have_count(0)
    if button("完成本格，继续看长漫").is_visible():
        button("完成本格，继续看长漫").click()
    open_frame(1)
    old = dialog.locator(".fs-controls output").inner_text()
    button("向后微调 0.05 秒").click()
    expect(dialog.locator(".fs-controls output")).not_to_have_text(old)
    button("重置").click()
    expect(dialog.locator(".fs-controls output")).to_have_text(old)
    strip = dialog.locator(".fs-film input")
    strip.click(position={"x":round(strip.bounding_box()["width"] * .58), "y":20})
    button("预览附近原片").click()
    page.wait_for_function("document.querySelector('.fs-stage video')?.currentTime > 6.45")
    button("暂停附近原片").click()
    button("1:1").click()
    button("镜像").click()
    dialog.get_by_label("截图缩放").press("PageUp")
    dialog.get_by_label("截图曝光").press("ArrowRight")
    canvas = dialog.locator("canvas")
    bounds = canvas.bounding_box()
    x, y = bounds["x"] + bounds["width"] / 2, bounds["y"] + bounds["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 22, y - 12, steps=5)
    page.mouse.up()
    button("预览漫画").click()
    expect(dialog.get_by_alt_text("本格漫画预览")).to_be_visible()
    assert dialog.evaluate("d=>d.scrollWidth <= d.clientWidth")
    dialog.screenshot(path=out / "mobile-crop.png")
    dialog.locator("footer button").last.click()
    expect(dialog).to_have_count(0)
    if button("完成本格，继续看长漫").is_visible():
        button("完成本格，继续看长漫").click()
    print("Seek, reset, mirror, crop, exposure, live preview OK")
    button("完成，阅读长漫").click()
    expect(button("编辑漫画")).to_be_enabled()
    after = saved_panels()
    a, b = before[0], after[0]
    assert a["id"] == b["id"] and 6.6 < b["time"] < 7.5
    assert b["clipStart"] <= b["time"] <= b["clipEnd"]
    assert b["metrics"]["width"] == b["metrics"]["height"]
    assert not b.get("motionSrc") and not b.get("liveFrames")
    assert b["image"] != a["image"] and b["styledImage"] != a["styledImage"]
    assert before[1]["image"] == after[1]["image"]
    assert b["dialogue"] == a["dialogue"] and b["caption"] == a["caption"]
    print("Saved new assets, other frame and original text intact")
    page.goto(site)
    button("我的作品").click()
    page.locator(".job-row").first.click()
    expect(page.locator(".reading-actions")).to_be_visible()
    image = page.locator('.sm-cell[aria-label="第 1 格"] .sm-frame > img').first
    expect(image).to_have_attribute("src", b["styledImage"])
    expect(button("关联原视频，恢复 Live")).to_be_visible()
    original = page.locator('input[aria-label="关联原视频"]')
    original.set_input_files({"name":"wrong.mp4","mimeType":"video/mp4","buffer":video.read_bytes()})
    expect(page.get_by_text("请选择与此漫画对应的原视频",exact=True).first).to_be_visible()
    expect(button("关联原视频，恢复 Live")).to_be_visible()
    original.set_input_files(video)
    expect(button("关联原视频，恢复 Live")).to_have_count(0)
    first = page.locator('.sm-cell[aria-label="第 1 格"]')
    if not first.locator(".sm-frame video").is_visible():
        button("第 1 格播放原片节选").click()
    page.wait_for_function("""([start,end])=>{
      const v = document.querySelector('.sm-cell[aria-label="第 1 格"] .sm-frame video')
      return !!v && v.currentTime>start+.02 && v.currentTime<=end+.2
    }""", arg=[b["clipStart"],b["clipEnd"]])
    assert not errors, errors
    print("Reopened saved work and restored Live at the edited time. PASS")


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM", "/usr/bin/chromium"), args=["--no-sandbox"])
    p = browser.new_page(viewport={"width":390,"height":844},locale="zh-CN")
    try:
        run(p)
    except Exception:
        p.screenshot(path=out / "failure.png")
        raise
    finally:
        browser.close()
