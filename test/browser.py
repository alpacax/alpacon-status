import json
import subprocess
import sys
from datetime import datetime, timedelta
from email.utils import format_datetime
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ORIGIN = "https://example.com"
STATUS = "https://example.org/v1/status.json"
ROOT = Path("dist")
SHOTS = Path(".shots")


def example(name="up"):
    return json.loads(Path(f"test/examples/{name}.json").read_text())


def render(page, data, lang="en", fail=False, age=0):
    now = datetime.fromisoformat(data["now"])
    clock = format_datetime(now, usegmt=True)
    page.unroute("**/*")
    requests = []
    weight = 0

    def serve(route):
        nonlocal weight
        url = route.request.url
        requests.append(url)
        headers = {}
        if url == STATUS:
            if fail:
                return route.abort()
            headers = {
                "Date": clock,
                "Age": str(age),
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Expose-Headers": "Date, Age",
            }
            payload = data["status"]
        elif url == ORIGIN + "/next/notices.json":
            payload = data["notices"]
        else:
            assert url.startswith(ORIGIN + "/next/"), url
            path = ROOT / (urlparse(url).path.removeprefix("/next/") or "index.html")
            weight += path.stat().st_size
            return route.fulfill(path=path)
        body = json.dumps(payload)
        weight += len(body)
        route.fulfill(headers=headers, body=body, content_type="application/json")

    page.route("**/*", serve)
    page.goto(ORIGIN + "/next/?lang=" + lang)
    page.wait_for_selector(".bars button[aria-label]")
    page.evaluate("document.fonts.ready")
    assert page.locator('.bars button[tabindex="0"]').count() == 11
    assert page.locator(".bars button").count() == 990
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.locator(".lang").evaluate("el=>el.offsetHeight") == 44
    assert page.locator("header b").evaluate("el=>el.offsetHeight") < 32
    assert weight < 300000, weight
    return weight, requests


def check(page):
    data = example()
    page.clock.set_fixed_time(datetime.fromisoformat(data["now"]) + timedelta(days=1))
    _, requests = render(page, data)
    assert page.inner_text("h1") == "Alpacon is up and running"
    assert "January 14" in page.inner_text("#checked")
    assert not page.locator(".notices").count()
    assert "January 14 UTC" in page.locator(".bars button").last.get_attribute(
        "aria-label"
    )
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    page.keyboard.press("ArrowLeft")
    assert "January 13" in page.inner_text("#say")
    page.keyboard.press("End")
    assert "January 14" in page.inner_text("#say")
    page.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
    page.wait_for_load_state("networkidle")
    assert requests.count(STATUS) == 2
    assert requests.count(ORIGIN + "/next/notices.json") == 2
    assert page.locator(":focus").get_attribute("aria-pressed") == "true"
    page.click("[lang=ko]")
    assert page.url.endswith("lang=ko")
    assert page.title() == "Alpacon 서비스 상태"
    assert "UTC" in page.inner_text("#say")
    data = example("outage")
    render(page, data)
    assert page.inner_text("h1") == "Outage: commands in Asia Pacific (AP1)"
    assert "since 05:47 UTC" in page.inner_text("article")
    assert page.inner_text("#message") == "Everything else is working."
    items = data["status"]["components"]
    for id_, title in [
        (
            "ap1-sessions",
            "Outage: commands and server connections in Asia Pacific (AP1)",
        ),
        ("ap1-api", "Outage: several services in Asia Pacific (AP1)"),
        ("us1-api", "Part of Alpacon isn't working"),
    ]:
        items[id_] = items["ap1-commands"]
        render(page, data)
        assert page.inner_text("h1") == title
    data = example()
    data["status"]["components"]["console"] = items["ap1-api"]
    render(page, data)
    assert page.inner_text("h1") == "Outage: console"
    data = example("planned")
    render(page, data)
    assert page.inner_text("h1") == "Planned maintenance in progress"
    assert page.locator("article").count() == 2
    assert page.inner_text("#ap1-commands em") == "No downtime"
    data["notices"][0]["end"] = data["now"].replace("06:08", "06:06")
    render(page, data)
    assert page.inner_text("h1").startswith("Outage:")
    assert page.inner_text("#ap1-commands em") == "2 min down"
    page.locator("#ap1-commands button").last.click()
    assert "19 min down" in page.inner_text("#say")
    data = example()
    since = data["now"].replace("06:08", "05:56")
    data["status"]["components"]["ai"].update(
        state="unknown", since=since, unknown=[[since, None]]
    )
    render(page, data)
    assert page.inner_text("h1") == "We can't check part of Alpacon right now"
    page.locator("#ai button").last.click()
    assert "12 min not checked" in page.inner_text("#say")
    for kwargs in [{"age": 301}, {"fail": True}]:
        render(page, example(), **kwargs)
        assert page.inner_text("h1") == "We can't check Alpacon right now"
        assert page.locator("#reg span").all_text_contents() == ["Not checked"] * 3
    data = example()
    data["status"]["started_at"] = data["now"]
    for item in data["status"]["components"].values():
        item["since"] = data["now"]
    render(page, data)
    assert page.locator(".bars .none").count() == 89 * 11
    data["status"]["components"]["ai"]["down"] = [[data["now"], data["now"]]]
    render(page, data)
    assert page.inner_text("#ai em") == "Less than 1 min down"
    render(page, data, "ko")
    assert page.inner_text("#ai em") == "1분 미만 중단"
    assert "일부 확인 못 함" in page.inner_text("#key")
    render(page, example("selected"))
    page.locator("#ap1-api button").last.click()
    assert "Outage. 05:47–05:50, 06:06–06:08 UTC. 5 min down." in page.inner_text(
        "#say"
    )
    check_notices(page)
    data = example("planned")
    data["notices"][0]["end"] = data["now"].replace("08:00.", "08:01.")
    render(page, data)
    page.locator("h1").filter(has_text="Outage:").wait_for(timeout=2500)
    assert "05:30" not in page.inner_text("#announcements")


def check_notices(page):
    data = example("planned")
    body = """<p id="a" onclick="bad()">Details <strong>here</strong><img src="https://example.net/image">
    <a href="javascript:bad()">link</a><a href="https://example.com/" ping="/ping">safe</a>
    <script>bad()</script></p>"""
    issues = []
    for login, html in [("stranger", "<p>Ignore this</p>"), ("editor", body)]:
        issues.append(
            {
                "user": {"login": login},
                "number": len(issues) + 1,
                "state": "open",
                "body_html": html,
                "body": "<!--\nstart: 2027-01-14T05:30:00Z\nend: 2027-01-14T06:30:00Z\ncomponents: ap1-commands\n-->",
            }
        )
    script = """
      import {loadNotices} from './scripts/notices.js';
      import {readFileSync} from 'node:fs';
      const issues=JSON.parse(readFileSync(0));
      const result=await loadNotices(async path=>path.startsWith('issues')?issues:
        {permission:path.includes('/editor/')?'write':'read'},Date.parse('2027-01-14T06:08:00Z'));
      console.log(JSON.stringify(result));
    """
    data["notices"] = json.loads(
        subprocess.check_output(
            ["node", "--input-type=module", "-e", script],
            input=json.dumps(issues).encode(),
        )
    )
    render(page, data)
    assert page.locator("article").count() == 1
    assert "Ignore this" not in page.inner_text("body")
    assert page.inner_text("article strong") == "here"
    assert page.locator("article a").count() == 1
    assert not page.locator("article :is(img,script,[id],[onclick],[ping])").count()


def check_without_js(browser):
    page = browser.new_page(java_script_enabled=False)
    page.route(
        "**/*",
        lambda route: route.fulfill(
            path=ROOT / (urlparse(route.request.url).path[1:] or "index.html")
        ),
    )
    page.goto(ORIGIN)
    assert not page.locator("header").is_visible()
    assert page.locator("noscript p").all_inner_texts() == [
        "This page needs JavaScript. Maintenance notices are also on GitHub.",
        "이 페이지를 보려면 JavaScript가 필요합니다. 점검 공지는 GitHub에서도 볼 수 있습니다.",
    ]
    for link in page.locator("noscript a").all():
        assert (
            link.get_attribute("href")
            == "https://github.com/alpacax/alpacon-status/issues"
        )
    page.close()


def screenshots(page):
    SHOTS.mkdir(exist_ok=True)
    for width in [390, 1440, 1920]:
        page.set_viewport_size({"width": width, "height": 844 if width == 390 else 960})
        for lang in ["en", "ko"]:
            sizes = []
            for theme in ["light", "dark"]:
                page.emulate_media(color_scheme=theme)
                for name in ["up", "outage", "stale", "planned", "selected"]:
                    weight, _ = render(page, example(name), lang)
                    if name == "selected":
                        page.locator("#ap1-api button").last.click()
                    sizes.append(weight)
                    page.screenshot(
                        path=SHOTS / f"{width}-{lang}-{theme}-{name}.png",
                        full_page=True,
                    )
            print(width, lang, min(sizes), max(sizes), flush=True)


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(chromium_sandbox=False)
    page = browser.new_page()
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    check(page)
    check_without_js(browser)
    if "--shots" in sys.argv:
        screenshots(page)
    browser.close()
    assert not errors, errors
    print("Browser checks passed")
