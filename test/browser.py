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


def render(
    page, data, lang="en", fail=False, age=0, fail_notices=False, after_read=False
):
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
            now = datetime.fromisoformat(data["now"])
            headers = {
                "Date": format_datetime(now, usegmt=True),
                "Age": str(age),
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Expose-Headers": "Date, Age",
            }
            payload = data["status"]
        elif url == ORIGIN + "/next/notices.json":
            if fail_notices and (not after_read or requests.count(url) > 1):
                return route.abort()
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
    if fail:
        page.wait_for_selector("#history-error")
        assert page.locator(".bars button").count() == 0
        assert not page.locator("#key").is_visible()
        assert page.inner_text("#history-error") == (
            "지금은 기록을 불러올 수 없습니다."
            if lang == "ko"
            else "We can't load the history right now."
        )
    else:
        page.wait_for_selector(".bars button[aria-label]")
        assert page.locator('.bars button[tabindex="0"]').count() == 11
        assert page.locator(".bars button").count() == 990
    if after_read:
        if data["notices"]:
            assert page.inner_text("article h3") == data["notices"][0]["title"]
        page.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
        page.wait_for_selector(".notices > p")
    page.evaluate("document.fonts.ready")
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
    assert page.inner_text("#checked") == "Last checked January 14, 2027, 06:08 UTC"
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
    assert page.inner_text("#checked") == "마지막 확인 1월 14일 06:08 UTC"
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
    assert (
        page.inner_text("#ap1-commands em span")
        == "No downtime (measured since November 1)"
    )
    assert (
        page.inner_text("#ap1-commands em small") == "Planned maintenance · 21 min down"
    )
    data["notices"][0]["end"] = data["now"].replace("06:08", "06:06")
    render(page, data)
    assert page.inner_text("h1").startswith("Outage:")
    assert (
        page.inner_text("#ap1-commands em span")
        == "2 min down (measured since November 1)"
    )
    assert (
        page.inner_text("#ap1-commands em small") == "Planned maintenance · 19 min down"
    )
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
    assert page.inner_text("#ai em small") == "12 min not checked"
    for kwargs in [{"age": 301}, {"fail": True}]:
        render(page, example(), **kwargs)
        assert page.inner_text("h1") == "We can't check Alpacon right now"
        assert (
            page.inner_text("#message")
            == "We can't load our checks, so we don't know Alpacon's current state."
        )
        assert page.locator("#reg span").all_text_contents() == ["Not checked"] * 3
    data = example()
    data["status"]["started_at"] = data["now"]
    for item in data["status"]["components"].values():
        item["since"] = data["now"]
    render(page, data)
    assert page.locator(".bars .none").count() == 89 * 11
    assert page.inner_text("#ai em") == "No downtime (measured since January 14)"
    data["status"]["components"]["ai"]["down"] = [[data["now"], data["now"]]]
    render(page, data)
    assert (
        page.inner_text("#ai em") == "Less than 1 min down (measured since January 14)"
    )
    render(page, data, "ko")
    assert page.inner_text("#ai em") == "1분 미만 중단(1월 14일부터 측정)"
    assert "일부 확인 못 함" in page.inner_text("#key")
    render(page, example("selected"))
    page.locator("#ap1-api button").last.click()
    assert "Outage. 05:47–05:50, 06:06–06:08 UTC. 5 min down." in page.inner_text(
        "#say"
    )
    check_notices(page)
    check_incidents(page)
    check_notice_age(page)
    check_korean_outage_wrap(page)
    check_history_recovery(page)
    check_totals(page)
    check_measurement_dates(page)
    render(page, example("stale"), "ko")
    assert page.inner_text("#checked") == "마지막 확인 1월 14일 05:55 UTC"
    assert (
        page.inner_text("#message")
        == "확인 결과를 불러오지 못해 Alpacon의 지금 상태를 알 수 없습니다."
    )
    data = example("planned")
    data["notices"][0]["end"] = data["now"].replace("08:00.", "08:01.")
    render(page, data)
    page.locator("h1").filter(has_text="Outage:").wait_for(timeout=2500)
    assert "05:30" not in page.inner_text("#announcements")


def check_korean_outage_wrap(page):
    original = page.viewport_size
    page.set_viewport_size({"width": 390, "height": 844})
    render(page, example("outage"), "ko")
    lines = page.locator("h1").evaluate(
        """heading => {
            const text = heading.firstChild;
            const range = document.createRange();
            range.setStart(text, text.data.indexOf(')'));
            range.setEnd(text, text.data.indexOf('의') + 1);
            return range.getBoundingClientRect().height / parseFloat(getComputedStyle(heading).lineHeight);
        }"""
    )
    assert round(lines) == 1, lines
    page.set_viewport_size(original)


def check_incidents(page):
    for lang, heading, error in [
        (
            "en",
            "Part of Alpacon isn't working",
            "We can't load maintenance and outage notices right now.",
        ),
        (
            "ko",
            "일부 기능에 문제가 있습니다",
            "지금은 점검과 장애 공지를 불러올 수 없습니다.",
        ),
    ]:
        data = example("incident")
        notice = data["notices"][0]
        render(page, data, lang)
        assert page.inner_text("h1") == heading
        assert page.inner_text("#message") == ""
        assert page.inner_text("article h3") == notice["title"]
        assert page.inner_text("article time") == (
            "January 14, 2027, 05:47 UTC" if lang == "en" else "1월 14일 05:47 UTC"
        )
        assert "Your servers keep running" in page.inner_text("article p")
        assert page.locator(".bars .down").count() == 0
        render(page, data, lang, fail_notices=True)
        assert page.inner_text("#announcements") == error
        assert page.inner_text("h1") == (
            "일부 상태를 확인하지 못하고 있습니다"
            if lang == "ko"
            else "We can't check part of Alpacon right now"
        )
        assert page.inner_text("#message") == ""
        render(page, data, lang, fail_notices=True, after_read=True)
        assert page.inner_text("h1") == heading
        assert page.inner_text("#message") == ""
        assert page.inner_text("article h3") == notice["title"]
        assert error in page.inner_text("#announcements")
        page.route("**/notices.json", lambda route: route.fulfill(json=[]))
        page.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
        page.wait_for_selector(".notices", state="detached")
        assert page.inner_text("h1") == (
            "Alpacon은 정상입니다" if lang == "ko" else "Alpacon is up and running"
        )
        render(page, data, lang, fail=True)
        assert page.inner_text("h1") == heading
    data = example("outage")
    render(page, data, fail_notices=True)
    assert page.inner_text("h1") == "Outage: commands in Asia Pacific (AP1)"
    assert page.inner_text("#message") == ""
    notice.update(components=["ap1-commands"], title="<b>Test</b>")
    data["notices"] = [notice]
    render(page, data)
    assert page.inner_text("h1") == "Outage: commands in Asia Pacific (AP1)"
    assert page.inner_text("#message") == ""
    assert page.locator("article").count() == 1
    assert page.inner_text("article h3") == "<b>Test</b>"
    assert page.locator("article b").count() == 0
    assert (
        page.inner_text("#ap1-commands em") == "21 min down (measured since November 1)"
    )
    notice["components"] = ["ap1-api"]
    render(page, data)
    assert page.inner_text("h1") == "Outage: API and commands in Asia Pacific (AP1)"
    assert page.locator("article").count() == 2
    assert page.inner_text("#ap1-api em") == "No downtime (measured since November 1)"
    data["notices"] = [{}]
    render(page, data)
    assert "can't load maintenance" in page.inner_text("#announcements")
    assert "since 05:47 UTC" in page.inner_text("article")


def check_notice_age(page):
    data = example()
    data["now"] = data["status"]["checked_at"] = "2027-01-14T06:02:00Z"
    _, requests = render(page, data, fail_notices=True, after_read=True)
    data["now"] = data["status"]["checked_at"] = "2027-01-14T06:06:58Z"
    page.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
    page.locator("#checked").filter(has_text="06:06 UTC").wait_for()
    assert page.inner_text("h1") == "Alpacon is up and running"
    page.locator("h1").filter(
        has_text="We can't check part of Alpacon right now"
    ).wait_for()
    assert requests.count(ORIGIN + "/next/notices.json") == 3
    assert page.inner_text(".notices > p").endswith(
        "Last loaded January 14, 2027, 06:02 UTC."
    )
    page.route("**/notices.json", lambda route: route.fulfill(json=[]))
    page.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
    page.wait_for_selector(".notices", state="detached")
    assert page.inner_text("h1") == "Alpacon is up and running"

    for lang in ["en", "ko"]:
        stale_notice(page, lang)


def stale_notice(page, lang):
    data = example("incident")
    data["now"] = "2027-01-14T06:01:00Z"
    data["status"]["checked_at"] = "2027-01-14T06:02:00Z"
    weight, _ = render(page, data, lang, age=60, fail_notices=True, after_read=True)
    data["now"] = "2027-01-14T06:07:00Z"
    data["status"]["checked_at"] = "2027-01-14T06:08:00Z"
    page.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
    page.locator("#checked").filter(has_text="06:08 UTC").wait_for()
    assert page.inner_text("h1") == (
        "일부 상태를 확인하지 못하고 있습니다"
        if lang == "ko"
        else "We can't check part of Alpacon right now"
    )
    assert page.inner_text(".notices > p") == (
        "지금은 점검과 장애 공지를 불러올 수 없습니다. 마지막으로 불러온 시각은 1월 14일 06:02 UTC입니다."
        if lang == "ko"
        else "We can't load maintenance and outage notices right now. Last loaded January 14, 2027, 06:02 UTC."
    )
    assert page.inner_text("article h3") == data["notices"][0]["title"]
    assert page.inner_text("article time").endswith("05:47 UTC")
    page.evaluate("document.fonts.ready")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    return weight + len(json.dumps(data["status"]))


def check_history_recovery(page):
    data = example("selected")
    render(page, data, fail=True)
    page.route(
        STATUS,
        lambda route: route.fulfill(
            json=data["status"],
            headers={
                "Date": format_datetime(
                    datetime.fromisoformat(data["now"]), usegmt=True
                ),
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Expose-Headers": "Date",
            },
        ),
    )
    page.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
    page.wait_for_selector("#ap1-api .down")
    assert not page.locator("#history-error").is_visible()
    page.route(STATUS, lambda route: route.abort())
    page.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
    page.locator("h1").filter(has_text="We can't check Alpacon right now").wait_for()
    assert page.locator("#ap1-api .down").count() == 1
    assert not page.locator("#history-error").is_visible()


def check_measurement_dates(page):
    original = page.viewport_size
    page.set_viewport_size({"width": 390, "height": 844})
    for start, short in [("2027-01-04", True), ("2026-10-17", False)]:
        data = example("selected")
        status = data["status"]
        status["started_at"] = start + "T00:00:00Z"
        for item in status["components"].values():
            if not item["down"]:
                item["since"] = status["started_at"]
        status["components"]["ai"].update(
            since=data["now"], down=[[data["now"], data["now"]]]
        )
        for lang, suffix, labels in [
            (
                "en",
                " (measured since January 4)",
                ["No downtime", "5 min down", "Less than 1 min down"],
            ),
            ("ko", "(1월 4일부터 측정)", ["중단 없음", "5분 중단", "1분 미만 중단"]),
        ]:
            render(page, data, lang)
            for service, label in zip(["console", "ap1-api", "ai"], labels):
                total = page.locator(f"#{service} em")
                assert total.text_content() == label + (suffix if short else "")
            assert page.locator(".row b").evaluate_all(
                "nodes => nodes.every(n => n.offsetHeight <= 2 * parseFloat(getComputedStyle(n).lineHeight) + 1)"
            )
            assert page.locator(".measured").count() == (11 if short else 0)
            assert page.locator(".measured").evaluate_all(
                """nodes => nodes.every(n => {
                    const box = n.getBoundingClientRect();
                    const cell = n.closest('em').getBoundingClientRect();
                    return box.height <= parseFloat(getComputedStyle(n).lineHeight) + 1 &&
                           box.left >= cell.left - 1 && box.right <= cell.right + 1;
                })"""
            )
    page.set_viewport_size(original)


def check_totals(page):
    data = example()
    start = "2026-10-01T00:00:00Z"
    data["status"]["started_at"] = start
    for item in data["status"]["components"].values():
        item["since"] = start
    for lang, text in [("en", "No downtime"), ("ko", "중단 없음")]:
        render(page, data, lang)
        assert page.inner_text("#ai em") == text
    data = example("planned")
    data["notices"][0]["created_at"] = "2027-01-14T05:58:00Z"
    original = page.viewport_size
    page.set_viewport_size({"width": 390, "height": 844})
    for lang in ("en", "ko"):
        render(page, data, lang)
        assert page.locator("article h3").first.inner_text() == (
            "Planned maintenance: Asia Pacific (AP1), January 14, 05:30–06:30 UTC"
        )
        assert "11" in page.inner_text("#ap1-commands em span")
        assert "10" in page.inner_text("#ap1-commands em small")
        assert not page.locator(".day-controls").count()
        page.locator("#ap1-commands .bars button").last.click()
        prev, nxt = page.locator(".day-controls button").all()
        assert all(b.bounding_box()["height"] >= 44 for b in (prev, nxt))
        assert prev.inner_text() == ("Previous day" if lang == "en" else "이전 날짜")
        assert nxt.inner_text() == ("Next day" if lang == "en" else "다음 날짜")
        assert nxt.is_disabled()
        prev.click()
        assert "13" in page.inner_text("#say")
        nxt.click()
        assert "14" in page.inner_text("#say")
        page.locator("#ap1-commands .bars button").first.click()
        assert prev.is_disabled()
    page.set_viewport_size(original)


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
                "created_at": data["notices"][0]["created_at"],
                "body_html": html,
                "body": "<!--\nstart: 2027-01-14T05:30:00Z\nend: 2027-01-14T06:30:00Z\ncomponents: ap1-commands\n-->",
            }
        )
    script = """
      import {loadNotices} from './scripts/notices.js';
      import {readFileSync} from 'node:fs';
      const issues=JSON.parse(readFileSync(0));
      const result=await loadNotices(async path=>path.includes('labels=outage')?[]:path.startsWith('issues')?issues:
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
        "This page needs JavaScript.",
        "이 페이지를 보려면 JavaScript가 필요합니다.",
    ]
    assert page.locator("noscript a").count() == 0
    page.close()


def screenshots(page):
    SHOTS.mkdir(exist_ok=True)
    for width in [390, 1440, 1920]:
        page.set_viewport_size({"width": width, "height": 844 if width == 390 else 960})
        for lang in ["en", "ko"]:
            sizes = []
            for theme in ["light", "dark"]:
                page.emulate_media(color_scheme=theme)
                for name in [
                    "up",
                    "outage",
                    "incident",
                    "notices-cached",
                    "notices-stale",
                    "notices-unavailable",
                    "history-unavailable",
                    "stale",
                    "planned",
                    "selected",
                ]:
                    if name == "notices-cached":
                        weight, _ = render(
                            page,
                            example("incident"),
                            lang,
                            fail_notices=True,
                            after_read=True,
                        )
                    elif name == "notices-stale":
                        weight = stale_notice(page, lang)
                    elif name == "notices-unavailable":
                        weight, _ = render(page, example(), lang, fail_notices=True)
                    elif name == "history-unavailable":
                        weight, _ = render(page, example(), lang, fail=True)
                    else:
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
