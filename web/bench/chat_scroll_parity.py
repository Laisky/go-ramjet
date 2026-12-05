"""Exercise production GPTChat with a delayed Markdown chunk on local fixtures."""
import argparse
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from pages import serve


def long_markdown():
    """Create a response whose Markdown layout is taller than plain text."""
    return "\n\n".join(
        f"## Fixture heading {i}\n\nA fixture paragraph with **bold** text.\n\n"
        f"```text\nline {i}\nline two\n```\n\n"
        "| first | second |\n| --- | --- |\n| alpha | beta |\n\n$$x^2 + y^2 = z^2$$"
        for i in range(16)
    )


def stored_history(page, trailing):
    """Seed saved messages through the app's IndexedDB format."""
    page.route("**/scroll-fixture", lambda route: route.fulfill(body="fixture"))
    page.goto("/scroll-fixture")
    page.evaluate(
        """async ({content, trailing}) => {
          const db = await new Promise((resolve, reject) => {
            const req = indexedDB.open('ramjet_kv_v2', 1)
            req.onupgradeneeded = () => {
              req.result.createObjectStore('kv')
              req.result.createObjectStore('meta')
            }
            req.onsuccess = () => resolve(req.result)
            req.onerror = () => reject(req.error)
          })
          const tx = db.transaction(['kv', 'meta'], 'readwrite')
          const done = new Promise((resolve, reject) => {
            tx.oncomplete = resolve
            tx.onerror = () => reject(tx.error)
          })
          tx.objectStore('meta').put('done', 'migration_status')
          const kv = tx.objectStore('kv')
          const messages = [
            ...Array.from({length: 8}, (_, i) => ({
              chatID: 'earlier-' + i, role: 'user', content: 'Earlier fixture ' + i,
            })),
            {chatID: 'fixture-1', role: 'user', content: 'Fixture question'},
            {chatID: 'fixture-1', role: 'assistant', content},
            ...Array.from({length: trailing}, (_, i) => ({
              chatID: 'later-' + i, role: 'user', content: 'Unchanged trailing fixture ' + i,
            })),
          ]
          kv.put(messages, 'chat_user_session_1')
          for (const msg of messages) kv.put(msg, 'chat_data_' + msg.role + '_' + msg.chatID)
          await done
          db.close()
        }""",
        {"content": long_markdown(), "trailing": trailing},
    )


def geometry(page, active=False):
    """Return the current anchor, footer, and message geometry from Chromium."""
    return page.evaluate(
        """(active) => {
          const message = Array.from(document.querySelectorAll('[id$="-assistant"]')).at(-1)
          const space = message.parentElement
          const round = Math.round
          const footer = document.querySelector('footer').getBoundingClientRect()
          const tail = space.lastElementChild.getBoundingClientRect().top
          const anchor = active ? message.getBoundingClientRect().bottom : tail
          const target = Math.min(document.scrollingElement.scrollHeight - innerHeight,
            Math.max(scrollY + anchor - innerHeight + footer.height + 8, 0))
          return {
            target: round(target),
            tailGap: round(footer.top - tail),
            messageHeight: round(message.getBoundingClientRect().height),
            gap: round(footer.top - anchor),
            top: round(scrollY),
          }
        }""",
        active,
    )


def exercise(browser, origin, mode):
    """Release a real production chunk after the viewport has settled."""
    with browser.new_context(base_url=origin, viewport={"width": 1280, "height": 800}) as context:
        page = context.new_page()
        page.set_default_timeout(10000)
        transitions = []
        page.on("console", lambda msg: transitions.append(msg.text)
                if "[useChatScroll]" in msg.text else None)
        if mode != "completed":
            stored_history(page, 12 if mode == "regenerate" else 0)
        pending = []
        page.route(re.compile(r"/assets/markdown-[^/]+\.js$"), lambda route: pending.append(route))
        page.route("**/gptchat/user/me", lambda route: route.fulfill(status=401, json={}))
        if mode == "completed":
            record = []
            def inference(route):
                record.append(route.request.method)
                body = json.dumps({"choices": [{"delta": {"content": long_markdown()}}]})
                route.fulfill(status=200, content_type="text/event-stream",
                              body=f"data: {body}\n\ndata: [DONE]\n\n")
            page.route("**/gptchat/api", inference)
        if mode == "regenerate":
            # Hold a real ReadableStream open after one SSE delta so
            # React renders a streaming message with an unchanged tail.
            page.add_init_script(script=rf"""(() => {{
              const fetchOriginal = window.fetch
              const data = {json.dumps(long_markdown())}
              window.fetch = function(input, options) {{
                if (new URL(typeof input === 'string' ? input : input.url, location.href).pathname !== '/gptchat/api') {{
                  return fetchOriginal.apply(this, arguments)
                }}
                const encoder = new TextEncoder()
                return Promise.resolve(new Response(new ReadableStream({{
                  start(controller) {{
                    const payload = {{choices: [{{delta: {{content: data}}}}]}}
                    controller.enqueue(encoder.encode('data: ' + JSON.stringify(payload) + '\n\n'))
                    window.finishFixtureStream = () => {{
                      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
                      controller.close()
                    }}
                  }},
                }}), {{headers: {{'Content-Type': 'text/event-stream'}}}}))
              }}
            }})();""")
        page.goto("/gptchat", wait_until="domcontentloaded")
        if mode == "completed":
            page.locator("main textarea").fill("Fixture request")
            with page.expect_request(lambda req: req.method == "POST" and urlsplit(req.url).path == "/gptchat/api"):
                page.get_by_role("button", name="Send message").click()
            expect(page.get_by_role("button", name="Send message")).to_be_visible()
            assert record == ["POST"], record
        msg = page.locator('[id$="-assistant"]').last
        if mode == "regenerate":
            msg.get_by_role("button", name="Regenerate response").evaluate("(button) => button.click()")
            expect(page.get_by_role("button", name="Stop generation")).to_be_visible()
            page.wait_for_function("() => typeof window.finishFixtureStream === 'function'")
        expect(msg.locator("p.whitespace-pre-wrap")).to_contain_text("## Fixture heading 15")
        expand = msg.get_by_role("button", name="Expand full message")
        if mode != "regenerate" and expand.count():
            expand.click()
        page.get_by_role("button", name="Scroll to bottom").evaluate("(button) => button.click()")
        page.wait_for_function("""(active) => {
          const m = Array.from(document.querySelectorAll('[id$="-assistant"]')).at(-1)
          const footer = document.querySelector('footer').getBoundingClientRect()
          const anchor = active ? m.getBoundingClientRect().bottom : m.parentElement.lastElementChild.getBoundingClientRect().top
          const target = Math.min(document.scrollingElement.scrollHeight - innerHeight,
            Math.max(scrollY + anchor - innerHeight + footer.height + 8, 0))
          return Math.abs(scrollY - target) <= 3
        }""", arg=mode == "regenerate")
        if mode == "wheel":
            start = geometry(page)["top"]
            page.mouse.move(1260, 240)
            with page.expect_console_message(lambda msg: "user-scrolled (from auto-follow)" in msg.text):
                page.mouse.wheel(0, -start + 160)
            # Wheel is a real browser input and must select user-scrolled.
            # Move the scrollbar to a deterministic earlier message, outside
            # the Markdown subtree, to compare a stable viewport position.
            page.evaluate("() => scrollTo({top: 160, behavior: 'instant'})")
            page.wait_for_function("() => scrollY === 160")
        elif mode == "locked":
            page.evaluate("() => scrollTo(0, 0)")
            page.wait_for_function("() => scrollY === 0")
            with page.expect_console_message(lambda msg: "viewport locked" in msg.text):
                page.get_by_role("button", name="Scroll up by message").click()
            expect(page.locator('#chat-message-earlier-0-user .ring-2')).to_be_attached()
        before = geometry(page, mode == "regenerate")
        mark = len(transitions)
        assert len(pending) == 1, pending
        pending[0].continue_()
        expect(msg.get_by_role("heading", name="Fixture heading 15")).to_be_attached()
        page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))")
        after = geometry(page, mode == "regenerate")
        if mode == "regenerate":
            assert after["tailGap"] < -500, after
            page.evaluate("() => window.finishFixtureStream()")
        assert abs(after["messageHeight"] - before["messageHeight"]) > 100, (before, after)
        return {"mode": mode, "before": before, "after": after, "transitions": transitions[mark:]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path)
    parser.add_argument("--chromium")
    parser.add_argument("--observe", action="store_true", help="Record the baseline without enforcing acceptance.")
    parser.add_argument("--mode", action="append", choices=("follow", "completed", "regenerate", "wheel", "locked"))
    args = parser.parse_args()
    origin = serve(args.dist.resolve(), "default")
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path=args.chromium,
                args=["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
            )
            rows = [exercise(browser, f"http://127.0.0.1:{origin.server_port}", mode)
                    for mode in (args.mode or ("follow", "completed", "regenerate", "wheel", "locked"))]
            print(json.dumps(rows, indent=2))
            if not args.observe:
                for row in rows:
                    if row["mode"] in {"follow", "completed", "regenerate"}:
                        assert abs(row["after"]["top"] - row["after"]["target"]) <= 3, row
                    else:
                        assert abs(row["before"]["top"] - row["after"]["top"]) <= 3, row
                    assert not any("user-scrolled" in t or "auto-follow enabled" in t
                                   for t in row["transitions"]), row
    finally:
        origin.shutdown()
        origin.server_close()


if __name__ == "__main__":
    main()
