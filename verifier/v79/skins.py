"""Run against an isolated local *_qa database with the default journal skin.

Set SITE, QA_DATABASE, QA_SOCKET and, if needed, MYSQL_BIN and CHROMIUM.
This creates a test account, temporarily elevates it, then restores its role.
"""
import os
import re
import secrets
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

site = os.environ["SITE"].rstrip("/")
database = os.environ["QA_DATABASE"]
if urlsplit(site).hostname not in {"localhost", "127.0.0.1"} or not re.fullmatch(r"\w+_qa", database):
    raise SystemExit("Use an isolated localhost instance and *_qa database.")
out = Path(os.getenv("QA_DIR", ".qa/skins"))
out.mkdir(exist_ok=True, parents=True)
skins = {"journal": "晴日手记", "classic": "明黄漫画", "blossom": "樱花粉"}
endpoint = site + "/api/trpc/admin.saveSiteSkin"


def sql(query):
    return subprocess.check_output([
        os.getenv("MYSQL_BIN", "mariadb"), "--no-defaults", "-S", os.environ["QA_SOCKET"],
        database, "--batch", "--skip-column-names", "-e", query,
    ], text=True).strip()


def click(p, label):
    p.get_by_role("button", name=label, exact=True).click()


def get_default(p):
    response = p.request.get(site + "/api/site-skin")
    assert response.ok, response.status
    return response.json()["skin"]


def expect_skin(p, skin):
    expect(p.locator("html")).to_have_attribute("data-site-skin", skin)


def check_width(p, selector="html"):
    # The horizontal style carousel may scroll. The page and dialog must not.
    width, visible = p.locator(selector).evaluate("el => [el.scrollWidth, el.clientWidth]")
    assert width <= visible + 1, (selector, width, visible)


def studio(p, skin):
    p.goto(site)
    p.get_by_role("button", name="切换主题", exact=True).wait_for()
    expect_skin(p, skin)
    p.evaluate("document.fonts.ready")
    check_width(p)


def select_personal(p, name, skin):
    click(p, "切换主题")
    radio = p.get_by_role("radio", name=re.compile("^" + name))
    radio.click()
    expect_skin(p, skin)
    # Reopening also detects a missing preference after reload.
    studio(p, skin)
    click(p, "切换主题")
    expect(radio).to_be_checked()
    p.reload()


def set_default(admin, old, new):
    admin.get_by_role("radio", name=skins[new], exact=True).click()
    assert get_default(admin) == old, "Selecting a preview must not publish it"
    click(admin, "保存为全站默认")
    admin.get_by_role("status").filter(has_text="已保存").filter(has_text=skins[new]).wait_for()
    assert get_default(admin) == new
    expect_skin(admin, new)


def run(browser):
    errors = []

    def page(width):
        p = browser.new_page(viewport={"width": width, "height": 900}, locale="zh-CN")
        p.on("pageerror", lambda error: errors.append(str(error)))
        p.set_default_timeout(20000)
        return p

    mobile, visitor, admin = page(390), page(1440), page(1280)
    assert get_default(visitor) == "journal", "Start with a fresh QA database"
    for p in (mobile, visitor):
        studio(p, "journal")
        p.screenshot(path=out / f"journal-{p.viewport_size['width']}.png")
    select_personal(mobile, "樱花粉", "blossom")
    assert get_default(visitor) == "journal"
    print("Default layout and personal preference OK", flush=True)

    username = "skin" + secrets.token_hex(7)
    password = secrets.token_urlsafe(20)
    admin.goto(site + "/login?mode=register")
    for index, value in enumerate((username, password, password)):
        admin.locator("#local-auth-form input").nth(index).fill(value)
    click(admin, "注册并进入")
    expect(admin.locator(".sm-account")).to_contain_text(username)
    where = f"unionId='local:{username}' AND name='{username}'"
    if sql(f"SELECT role FROM users WHERE {where}") != "user":
        raise RuntimeError("The website and QA socket must refer to the same isolated database.")
    click(admin, "会员中心")
    admin.locator(".mc-ticket").wait_for()
    expect(admin.get_by_role("button", name="管理后台", exact=True)).to_have_count(0)
    denied = admin.request.post(endpoint, data={"json": {"skin": "classic"}})
    assert denied.status == 403, denied.status
    assert get_default(visitor) == "journal"
    print("Member role checks OK", flush=True)

    sql(f"UPDATE users SET role='admin' WHERE {where} AND role='user'")
    try:
        studio(admin, "journal")
        expect(admin.locator(".sm-account")).to_contain_text(username)
        click(admin, "会员中心")
        click(admin, "管理后台")
        click(admin, "网站外观")
        expect(admin.get_by_role("radio", name="晴日手记", exact=True)).to_be_checked()
        for width in (1280, 390):
            admin.set_viewport_size({"width": width, "height": 900})
            check_width(admin, ".mc-body")
            admin.locator(".mc").screenshot(path=out / f"admin-skins-{width}.png")
        set_default(admin, "journal", "classic")
        studio(visitor, "classic")
        studio(mobile, "blossom")
        select_personal(mobile, "跟随站点", "classic")
        set_default(admin, "classic", "blossom")
        studio(visitor, "blossom")
        studio(mobile, "blossom")
        set_default(admin, "blossom", "journal")
        studio(visitor, "journal")
        studio(mobile, "journal")
        assert not errors, errors
        print("Site changes, preference priority and restored default OK", flush=True)
    except Exception:
        admin.screenshot(path=out / "admin-failure.png")
        raise
    finally:
        try:
            if get_default(visitor) != "journal":
                restore = admin.request.post(endpoint, data={"json": {"skin": "journal"}})
                assert restore.ok and get_default(visitor) == "journal", "Skin restoration failed"
        finally:
            sql(f"UPDATE users SET role='user' WHERE {where}")
            assert sql(f"SELECT role FROM users WHERE {where}") == "user"


if __name__ == "__main__":
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(
            executable_path=os.getenv("CHROMIUM", "/usr/bin/chromium"), args=["--no-sandbox"]
        )
        try:
            run(chromium)
            print("PASS")
        finally:
            chromium.close()
