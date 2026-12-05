"""Exercise both explicit GPTChat reload actions with real IndexedDB on loopback."""

import argparse
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from chat_markdown_recovery import ANSWER, RENDERER
from pages import ready, serve

# Delay the application's notification of an actual, committed transaction.
# This leaves its continuation (history indexing or replacement generation)
# paused between durable writes, without mocking the storage layer.
BARRIER = """
(() => {
  const keys = new WeakMap();
  const store = IDBObjectStore.prototype;
  for (const method of ['put', 'delete']) {
    const original = store[method];
    store[method] = function(...args) {
      keys.set(this.transaction, [method, args[method === 'put' ? 1 : 0]]);
      return original.apply(this, args);
    };
  }
  window.fixtureWrites = { waiting: [], rules: [] };
  const add = IDBTransaction.prototype.addEventListener;
  IDBTransaction.prototype.addEventListener = function(type, callback, options) {
    if (type !== 'complete') return add.call(this, type, callback, options);
    return add.call(this, type, event => {
      const [method, key] = keys.get(this) || [];
      const fixture = window.fixtureWrites;
      const index = fixture.rules.findIndex(([m, prefix]) =>
        m === method && typeof key === 'string' && key.startsWith(prefix));
      if (index < 0) return callback.call(this, event);
      fixture.rules.splice(index, 1);
      fixture.waiting.push(() => callback.call(this, event));
    }, options);
  };
  const interval = window.setInterval;
  window.setInterval = (callback, delay, ...args) => {
    if (delay === 3600000) window.fixtureCheckVersion = callback;
    return interval(callback, delay, ...args);
  };
})();
"""


def run(browser, origin, operation, baseline, action):
    context = browser.new_context(viewport={"width": 820, "height": 1000}, has_touch=True)
    context.add_init_script(BARRIER)
    page = context.new_page()
    page.set_default_timeout(8000)
    replies, navigations = [], []
    state = {"break_chunk": True, "version": "old"}

    def intercept(route):
        url = route.request.url
        path = urlsplit(url).path
        if not url.startswith(origin + "/"):
            route.abort()
        elif path.endswith("/version"):
            route.fulfill(json={"Settings": [{"Key": "vcs.time", "Value": state["version"]}]})
        elif route.request.method == "POST" and path == "/gptchat/api":
            replies.append(route.request.post_data_json)
            chunk = {"choices": [{"delta": {"content": ANSWER.format(number=len(replies))}}]}
            route.fulfill(content_type="text/event-stream", body=f"data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n")
        elif state["break_chunk"] and RENDERER.search(path) and path.endswith(".js"):
            route.abort()
        else:
            route.continue_()

    page.route("**/*", intercept)
    page.on("framenavigated", lambda frame: navigations.append(frame.url) if frame == page.main_frame else None)
    send = page.get_by_role("button", name="Send message")
    composer = page.locator("main textarea")
    restore = page.get_by_role("button", name="Reload to restore formatting")
    upgrade = page.get_by_role("button", name="Reload now")
    try:
        with page.expect_response(lambda resp: urlsplit(resp.url).path.endswith("/version")):
            page.goto(origin + "/gptchat")
        ready(page, "chat")
        composer.fill("Original question")
        send.click()
        expect(restore).to_be_enabled()
        if operation == "insert":
            composer.fill("Following question")
            send.click()
            expect(page.get_by_text("**Fixture answer 2**", exact=False)).to_be_visible()
            expect(restore).to_be_enabled()
        seed_count = len(replies)
        state["break_chunk"] = False
        state["version"] = "new"
        page.evaluate("fixtureCheckVersion()")
        expect(upgrade).to_be_enabled()

        rule = {
            "send": ["put", "chat_data_user_"],
            "overlap": ["put", "chat_data_user_"],
            "regenerate": ["delete", "chat_data_assistant_"],
            "edit": ["delete", "chat_data_assistant_"],
            "insert": ["put", "chat_data_user_"],
            "stop": ["put", "chat_data_assistant_"],
        }[operation]
        page.evaluate("rule => fixtureWrites.rules.push(rule)", rule)
        if operation == "overlap":
            page.evaluate("fixtureWrites.rules.push(['put', 'chat_session_drafts'])")
        if operation in {"send", "stop", "overlap"}:
            composer.fill("Another question")
            send.click()
        elif operation == "regenerate":
            page.get_by_role("button", name="Regenerate response").first.evaluate("el => el.click()")
        elif operation == "edit":
            page.get_by_role("button", name="Edit & resend").first.evaluate("el => el.click()")
            page.get_by_role("heading", name="Edit Message").locator("..").locator("textarea").fill("Edited question")
            page.get_by_role("button", name="Retry with Edited Message").click()
        elif operation == "insert":
            page.get_by_role("button", name="Insert message here").first.evaluate("el => el.click()")
            page.get_by_role("heading", name="Insert into conversation").locator("..").locator("textarea").fill("Inserted question")
            page.get_by_role("button", name="Send from here").click()
        page.wait_for_function("fixtureWrites.waiting.length === 1")
        if operation == "stop":
            page.get_by_role("button", name="Stop generation").click()
        expect(composer).to_have_value("")
        expect(send).to_be_visible()
        chosen = restore if action == "format" else upgrade
        if baseline:
            expect(restore).to_be_enabled()
            expect(upgrade).to_be_enabled()
        else:
            expect(restore).to_be_disabled()
            expect(upgrade).to_be_disabled()
            nav_count = len(navigations)
            for button in (restore, upgrade):
                # Dispatch directly as well as verifying the disabled affordance.
                button.dispatch_event("click")
            assert len(navigations) == nav_count, navigations
            if operation == "overlap":
                page.wait_for_function("fixtureWrites.waiting.length === 2")
                page.evaluate("fixtureWrites.waiting.shift()()")
                expect(page.get_by_text("**Fixture answer 2**", exact=False)).to_be_visible()
                expect(send).to_be_visible()
                expect(restore).to_be_disabled()
                expect(upgrade).to_be_disabled()
            page.evaluate("fixtureWrites.waiting.shift()()")
            expect(restore).to_be_enabled()
            expect(upgrade).to_be_enabled()
        sent_count = len(replies)
        with page.expect_navigation(wait_until="load"):
            chosen.click()
        ready(page, "chat")
        expected = {
            "send": "Another question",
            "overlap": "Another question",
            "regenerate": "Original question",
            "edit": "Edited question",
            "insert": "Inserted question",
            "stop": "Another question",
        }[operation]
        answer = page.locator("strong").get_by_text(f"Fixture answer {seed_count + 1}", exact=True)
        if baseline and operation != "stop":
            if operation in {"send", "insert"}:
                expect(page.get_by_text(expected, exact=True)).to_have_count(0)
            else:
                expect(page.get_by_text(expected, exact=True)).to_be_visible()
                expect(page.locator("strong").get_by_text("Fixture answer 1", exact=True)).to_have_count(0)
            assert sent_count == seed_count, replies
        else:
            expect(page.get_by_text(expected, exact=True)).to_be_visible()
            if not baseline:
                expect(answer).to_be_visible()
                assert sent_count == seed_count + 1, replies
                expected_order = {
                    "send": ["Original question", "Another question"],
                    "insert": ["Original question", "Inserted question", "Following question"],
                    "overlap": ["Original question", "Another question"],
                    "stop": ["Original question", "Another question"],
                    "regenerate": ["Original question"],
                    "edit": ["Edited question"],
                }[operation]
                assert composer.count() == 1
                turns = page.get_by_text(re.compile(r"^(Original|Another|Inserted|Edited|Following) question$"))
                assert turns.all_text_contents() == expected_order, turns.all_text_contents()
        assert len(replies) == sent_count, replies
        return {"operation": operation, "reload_action": action, "mock_requests": sent_count,
                "baseline": baseline, "navigations": len(navigations)}
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path)
    parser.add_argument("--chromium", required=True)
    parser.add_argument("--baseline", action="store_true")
    parser.add_argument("--operation", action="append")
    args = parser.parse_args()
    server = serve(args.dist.resolve(), "default")
    try:
        origin = f"http://127.0.0.1:{server.server_port}"
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=args.chromium, args=["--no-sandbox"])
            operations = ("send", "regenerate", "edit", "insert", "stop")
            if not args.baseline:
                operations += ("overlap",)
            for operation in args.operation or operations:
                for action in ("format", "upgrade"):
                    print(json.dumps(run(browser, origin, operation, args.baseline, action)), flush=True)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
