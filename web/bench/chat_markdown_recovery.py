"""Check the production GPTChat rich-format fallback and explicit recovery on loopback."""

import argparse
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from pages import ready, serve


ANSWER = """**Fixture answer {number}**

```go
fmt.Println("fixture")
```

| Column | Value |
| --- | --- |
| Row | Cell |

$x^2$

<details>Plain-text safety fixture</details>"""
RENDERER = re.compile(r"/assets/markdown-[^/]+\.(js|css)$")


def run(browser, origin, failure, demonstrate):
    context = browser.new_context()
    page = context.new_page()
    page.set_default_timeout(8000)
    state = {"break_chunk": True, "hold_stream": False}
    requests, blocked, replies, pending = [], [], [], []
    held_chunks = []
    target = "css" if failure == "css-404" else "js"

    def fulfill_stream(route, number):
        chunk = {"choices": [{"delta": {"content": ANSWER.format(number=number)}}]}
        route.fulfill(status=200, content_type="text/event-stream",
                      body=f"data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n")

    def fail_chunk(route, path):
        blocked.append(path)
        if failure == "js-abort":
            route.abort("failed")
        else:
            route.fulfill(status=404, content_type="text/plain", body="Fixture missing")

    def intercept(route):
        url = route.request.url
        path = urlsplit(url).path
        if not url.startswith(origin + "/"):
            route.abort()
        elif route.request.method == "POST" and path == "/gptchat/api":
            replies.append(route.request.post_data_json)
            if state["hold_stream"]:
                pending.append(route)
                page.evaluate("window.fixtureStreamHeld = true")
            else:
                fulfill_stream(route, len(replies))
        elif RENDERER.search(path):
            requests.append(path)
            if state["break_chunk"] and path.endswith("." + target):
                if not blocked:
                    held_chunks.append((route, path))
                else:
                    fail_chunk(route, path)
            else:
                route.continue_()
        else:
            route.continue_()

    def send(prompt):
        page.locator("main textarea").fill(prompt)
        page.get_by_role("button", name="Send message").click()

    def plain(number):
        raw = page.get_by_text(f"**Fixture answer {number}**", exact=False)
        expect(raw).to_have_count(1)
        expect(raw).to_be_visible()
        expect(raw.locator("details")).to_have_count(0)
        return raw

    page.route("**/*", intercept)
    try:
        page.goto(origin + "/gptchat", wait_until="load")
        ready(page, "chat")
        notice = page.get_by_text("Rich formatting unavailable.", exact=True)
        recovery = page.get_by_role("button", name="Reload to restore formatting")
        expect(notice).to_have_count(0)
        assert not requests, requests
        with page.expect_request(lambda req: RENDERER.search(urlsplit(req.url).path)
                                 and urlsplit(req.url).path.endswith("." + target)):
            send("Fixture question one")
        plain(1)
        expect(notice).to_have_count(0)  # pending formatting is not an error
        assert len(held_chunks) == 1, requests
        fail_chunk(*held_chunks.pop())
        expect(page.get_by_role("button", name="Send message")).to_be_visible()
        assert len(blocked) == 1, blocked
        state["break_chunk"] = False
        sent_count = len(replies)

        if not demonstrate:
            expect(notice).to_be_visible()
            expect(recovery).to_be_enabled()
            composer = page.locator("main textarea")
            composer.fill("Unsent draft fixture")
            expect(recovery).to_be_disabled()
            expect(composer).to_have_value("Unsent draft fixture")
            composer.fill("")
            expect(recovery).to_be_enabled()
            state["hold_stream"] = True
        if demonstrate:
            send("Fixture question two")
        else:
            with page.expect_request(lambda req: req.method == "POST" and urlsplit(req.url).path == "/gptchat/api"):
                send("Fixture question two")
        if not demonstrate:
            expect(recovery).to_be_disabled()
            page.wait_for_function("window.fixtureStreamHeld === true")
            assert len(pending) == 1, pending
            fulfill_stream(pending.pop(), len(replies))
            state["hold_stream"] = False
        plain(2)
        assert len(replies) == sent_count + 1, len(replies)
        assert len([r for r in requests if r.endswith("." + target)]) == 1, requests

        original_session = page.get_by_role("button", name=re.compile("^Switch to session ")).first
        original_name = original_session.get_attribute("aria-label")
        assert original_name is not None
        page.get_by_role("button", name="New Session", exact=True).click()
        page.get_by_role("button", name="Switch to session Chat Session 2").click()
        expect(page.get_by_role("heading", name="Start a conversation")).to_be_visible()
        page.get_by_role("button", name=original_name, exact=True).click()
        plain(1)
        plain(2)
        assert len([r for r in requests if r.endswith("." + target)]) == 1, requests

        if demonstrate:
            expect(recovery).to_have_count(0)
            # Require browser evidence that a fresh document normally loads rich content.
            page.reload(wait_until="load")
        else:
            expect(recovery).to_be_enabled()
            with page.expect_navigation(wait_until="load"):
                recovery.click()
        expect(page.locator("strong").get_by_text("Fixture answer 1", exact=True)).to_be_visible()
        expect(page.locator("strong").get_by_text("Fixture answer 2", exact=True)).to_be_visible()
        expect(page.locator(".katex").first).to_be_visible()
        expect(notice).to_have_count(0)
        assert len(replies) == 2, len(replies)
        send("Fixture question three")
        expect(page.locator("strong").get_by_text("Fixture answer 3", exact=True)).to_be_visible()
        # Rendered streaming text can precede the final IndexedDB write.
        expect(page.get_by_role("button", name="Send message")).to_be_visible()
        assert len(replies) == 3, len(replies)

        # An unchanged deployment can still be broken after an explicit reload; it must
        # not loop or resend automatically. Reload once with a permanent fixture fault.
        if not demonstrate:
            state["break_chunk"] = True
            navigations = []
            page.on("framenavigated", lambda frame: navigations.append(frame.url)
                    if frame == page.main_frame else None)
            page.reload(wait_until="load")
            plain(3)
            expect(notice).to_be_visible()
            expect(recovery).to_be_enabled()
            assert len(navigations) == 1 and len(replies) == 3, (navigations, len(replies))
        return {"failed_assets": blocked, "renderer_requests": requests,
                "mock_inference_requests": len(replies), "recovered": True,
                "mode": "old-head demonstration" if demonstrate else "regression"}
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path)
    parser.add_argument("--chromium", required=True)
    parser.add_argument("--demonstrate", action="store_true",
                        help="verify the pre-fix failure and manual reload control")
    args = parser.parse_args()
    server = serve(args.dist.resolve(), "default")
    try:
        origin = f"http://127.0.0.1:{server.server_port}"
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=args.chromium,
                                                  args=["--no-sandbox"])
            for failure in ("js-abort", "js-404", "css-404"):
                print(failure, json.dumps(run(browser, origin, failure, args.demonstrate)), flush=True)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
