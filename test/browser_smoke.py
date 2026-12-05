"""Optional browser verification against a running local stub-mode Worker.

Install Playwright and its Chromium browser in a Python environment first.
This test uses a fictional release, never a live Workers AI call.
"""
import argparse
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("--url", default="http://localhost:8787")
parser.add_argument("--capture", action="store_true")
args = parser.parse_args()
docs = Path(__file__).resolve().parents[1] / "docs"

with sync_playwright() as playwright:
    options = {"headless": True}
    if os.environ.get("BROWSER_EXECUTABLE"):
        options["executable_path"] = os.environ["BROWSER_EXECUTABLE"]
    browser = playwright.chromium.launch(**options)
    context = browser.new_context(viewport={"width": 1440, "height": 1120})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(args.url, wait_until="networkidle")
    expect(page.locator("#mode-label")).to_contain_text("Local test mode")
    expect(page.locator("#count")).to_have_text("0 / 5")
    page.get_by_role("button", name="Load example").click()
    expect(page.locator("#count")).to_have_text("3 / 5")

    # Deliver a real API request to the local Worker, then discard the response
    # before it reaches the browser. This models a lost successful response.
    sent_ids = []
    def drop_successful_response(route):
        sent_ids.append(route.request.post_data_json["requestId"])
        result = route.fetch()
        assert result.status == 200
        assert len(result.json()["ledger"]["messages"]) == 2
        route.abort("failed")

    page.route("**/api/chat", drop_successful_response)
    page.get_by_role("button", name="What’s missing?").click()
    page.get_by_role("button", name="Send").click()
    expect(page.locator("#page-error")).to_be_visible()
    assert len(sent_ids) == 1
    page.unroute("**/api/chat")
    page.reload(wait_until="networkidle")
    expect(page.locator(".msg")).to_have_count(2)
    expect(page.locator("#message")).to_have_value("Which evidence gates are still missing?")

    with page.expect_request(lambda request: request.url.endswith("/api/chat") and request.method == "POST") as retried:
        page.get_by_role("button", name="Send").click()
    assert retried.value.post_data_json["requestId"] == sent_ids[0]
    expect(page.locator("#message")).to_have_value("")
    expect(page.locator(".msg")).to_have_count(2)
    expect(page.locator(".msg.assistant")).to_contain_text("Staging verification, Rollback readiness")
    expect(page.locator(".msg-context")).to_contain_text("Evidence revision 0")
    if args.capture:
        page.screenshot(path=str(docs / "demo.png"), full_page=True)

    page.locator("#note-staging").fill("Synthetic staging screenshot confirmed by the fictional reviewer.")
    page.locator("#note-staging").locator("..").get_by_role("button", name="Save note").click()
    expect(page.locator("#count")).to_have_text("4 / 5")
    expect(page.locator(".msg-context.stale")).to_contain_text("Evidence has changed")
    if args.capture:
        page.screenshot(path=str(docs / "stale-context.png"), full_page=True)

    # Both tabs use the same browser session. An old tab cannot modify a newly reset release.
    second = context.new_page()
    second.goto(args.url, wait_until="networkidle")
    expect(second.locator("#count")).to_have_text("4 / 5")
    page.on("dialog", lambda dialog: dialog.accept())
    page.get_by_role("button", name="Reset ledger").click()
    expect(page.locator("#count")).to_have_text("0 / 5")
    second.locator("#note-review").fill("A note from the stale tab.")
    second.locator("#note-review").locator("..").get_by_role("button", name="Save note").click()
    expect(second.locator("#page-error")).to_contain_text("This release has changed")
    expect(second.locator("#count")).to_have_text("0 / 5")
    expect(second.locator("#note-review")).to_have_value("")

    mobile = browser.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=1, is_mobile=True, has_touch=True)
    mobile.goto(args.url, wait_until="networkidle")
    expect(mobile.locator("#count")).to_have_text("0 / 5")
    assert mobile.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors
    browser.close()

print("PASS: lost response, same request ID after reload, no duplicate chat, stale evidence label, cross-tab reset, mobile layout; no page exceptions.")
