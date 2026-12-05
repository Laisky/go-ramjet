"""Pair cold measurements and check user-visible SPA behavior on local fixtures."""
import argparse
from collections import Counter
import json
import re
from pathlib import Path
import statistics
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from pages import TASKS, load_sample, ready, serve

CASES = [
    ("default", "/", "go-ramjet"),
    ("default", "/cv", "cv"),
    ("default", "/gptchat", "chat"),
    ("cv", "/", "cv"),
    ("chat", "/", "chat"),
    ("default", "/not-found", "404"),
    ("default", "/tasks/unknown", "Unknown task"),
    *(("default", f"/tasks/{key}", label) for key, label in TASKS.items()),
]
PDF = b"%PDF-1.4\n% Ramjet fixture\n%%EOF\n"
VIEWPORTS = {
    "desktop": {"viewport": {"width": 1365, "height": 900}},
    "touch": {"viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True},
}


def settled_snapshot(page):
    """Capture stable visible text, metadata, links, form affordances, and readable images."""
    return page.evaluate(r"""() => {
      const main = document.querySelector('main') || document.body;
      const visible = node => !!node.getClientRects().length;
      const norm = value => (value || '').replace(/\s+/g, ' ').trim();
      const attrs = (node, names) => names.map(name => node.getAttribute(name) || '');
      return {
        title: document.title,
        description: document.querySelector('meta[name=description]')?.content ?? '',
        text: norm(main.innerText),
        links: [...main.querySelectorAll('a[href]')].filter(visible)
          .map(a => [...attrs(a, ['href','target','rel']), norm(a.innerText)]),
        controls: [...main.querySelectorAll('button,input,textarea,select')].filter(visible)
          .map(a => [a.tagName, ...attrs(a, ['type','aria-label','placeholder','title']),
                     norm(a.innerText), a.disabled]),
        images: [...main.querySelectorAll('img[alt]')].filter(visible).map(a => a.alt),
      };
    }""")


def check_page(browser, origin, path, kind, viewport):
    """Exercise deep links, action controls, and intentional navigation without real accounts."""
    context = browser.new_context(accept_downloads=True, **VIEWPORTS[viewport])
    page = context.new_page()
    page.set_default_timeout(10000)
    traffic, errors = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def observe(request):
        """Record non-static app requests without collecting headers or private data."""
        uri = urlsplit(request.url)
        if (
            uri.netloc == urlsplit(origin).netloc
            and request.resource_type in {"fetch", "xhr"}
            # Route warming uses fetch for immutable built JS; it is not an API read.
            and not (request.method == "GET" and uri.path.startswith("/assets/") and uri.path.endswith(".js"))
        ):
            traffic.append((request.method, uri.path))

    page.on("request", observe)
    try:
        if kind in {"chat", "go-ramjet"}:
            for prefix in ("", "/gptchat"):
                page.route(f"{origin}{prefix}/user/me*", lambda route: route.fulfill(
                    status=200,
                    json={"user_name": "fixture", "is_free": True, "allowed_models": []},
                ))
        if kind == "cv":
            page.route(f"{origin}/cv/pdf*", lambda route: route.fulfill(
                status=200, content_type="application/pdf", body=PDF
            ))
        if kind == "chat":
            user_endpoint = "/gptchat/user/me" if path == "/gptchat" else "/user/me"
            with page.expect_response(lambda response: urlsplit(response.url).path == user_endpoint):
                page.goto(origin + path, wait_until="load")
        else:
            page.goto(origin + path, wait_until="load")
        ready(page, kind)
        if kind == "chat":
            page.wait_for_function(
                """() => !document.querySelector('[aria-label="Loading chat session"]')"""
            )
        # Inspect the actual mounted content, not unrelated long-lived network traffic.
        original = settled_snapshot(page)
        checks = []

        if kind == "go-ramjet":
            for key, label in TASKS.items():
                destination = "/gptchat" if key == "gptchat" else f"/tasks/{key}"
                link = page.locator(f'main a[href="{destination}"]')
                assert link.count() == 1, (key, path)
                if key == "gptchat":
                    # Do not leave while its initial session read is still being scheduled.
                    with page.expect_response(lambda response: urlsplit(response.url).path == "/gptchat/user/me"):
                        link.click()
                else:
                    link.click()
                ready(page, "chat" if key == "gptchat" else label)
                assert urlsplit(page.url).path == destination
                if key == "gptchat":
                    page.go_back()
                else:
                    page.get_by_role("link", name="Back to home", exact=True).click()
                ready(page, kind)
                assert urlsplit(page.url).path == "/"
            checks.append("eight task cards, featured Chat, and return navigation")
        elif path.startswith("/tasks/") or kind == "404":
            page.get_by_role("link", name="Back to home", exact=True).click()
            ready(page, "go-ramjet")
            assert urlsplit(page.url).path == "/"
            checks.append("direct entry and back link")
        elif kind == "chat":
            page.get_by_role("button", name="Settings", exact=True).click()
            page.get_by_role("dialog").first.wait_for()
            settings = page.get_by_role("dialog").first
            settings_text = " ".join(settings.inner_text().split())
            # Fresh contexts intentionally generate different masked fixture key hints.
            settings_text = re.sub(r"(FREETIER-|sync-)…[a-zA-Z0-9]{4}\b",
                                   r"\1…<generated>", settings_text)
            checks.append("settings " + settings_text)
            page.get_by_role("button", name="Close settings", exact=True).click()
            settings.wait_for(state="hidden")
            composer = page.locator("main textarea").first
            composer.fill("Synthetic draft, never submitted")
            assert composer.input_value() == "Synthetic draft, never submitted"
            composer.clear()
            checks.append("composer input without sending a message")
        elif kind == "cv":
            page.get_by_role("heading", name="Experience", exact=True).wait_for()
            assert not page.get_by_role("button", name="Tailor PDF", exact=True).is_visible()
            with page.expect_download() as download:
                page.get_by_role("button", name="Download PDF", exact=True).click()
            pdf = download.value
            assert pdf.suggested_filename == "Fixture-CV-CV.pdf"
            assert pdf.path().read_bytes() == PDF
            checks.append("public markdown and identical PDF download; owner controls absent")
            page.route(f"{origin}/cv/auth/session", lambda route: route.fulfill(status=200, json={}))
            page.evaluate("localStorage.setItem('cv_sso_token', 'synthetic-cv-review')")
            page.reload(wait_until="load")
            ready(page, kind)
            page.get_by_title("Edit CV content").wait_for()
            page.get_by_role("button", name="Tailor PDF", exact=True).click()
            page.get_by_role("dialog", name="Tailor PDF").wait_for()
            page.keyboard.press("Escape")
            page.get_by_role("dialog", name="Tailor PDF").wait_for(state="hidden")
            page.unroute(f"{origin}/cv/auth/session")
            page.route(f"{origin}/cv/auth/session", lambda route: route.fulfill(status=403, json={}))
            page.reload(wait_until="load")
            ready(page, kind)
            page.get_by_text("This account is not allowed to edit the CV.", exact=False).first.wait_for()
            assert not page.get_by_title("Edit CV content").is_visible()
            checks.append("owner editor and PDF controls; non-owner denied")

        assert not errors, (path, viewport, errors)
        assert all(method == "GET" for method, _ in traffic), traffic
        return {"ui": original, "checks": checks, "reads": sorted(Counter(traffic).items())}
    finally:
        context.close()


def audit(browser, baseline, candidate, samples, parity_only=False, timing_only=False, only=None):
    """Alternate timings and compare behavior on the original and changed builds."""
    dists = [baseline, candidate]
    servers = [{site: serve(dist, site) for site in ("default", "cv", "chat")} for dist in dists]
    results = []
    try:
        for site, path, kind in CASES:
            origins = [f"http://127.0.0.1:{side[site].server_port}" for side in servers]
            row = {"route": f"{site}:{path}"}
            if only and row["route"] not in only:
                continue
            if not parity_only:
                timing = [[], []]
                for sample in range(samples):
                    order = (0, 1) if sample % 2 == 0 else (1, 0)
                    for index in order:
                        timing[index].append(load_sample(browser, origins[index], path, kind))
                row.update(
                    ready_ms=[[sample[0] for sample in side] for side in timing],
                    median_ms=[statistics.median(sample[0] for sample in side) for side in timing],
                    gzip_bytes=[statistics.median(sample[1] for sample in side) for side in timing],
                )
            if not timing_only:
                parity = {}
                for viewport in VIEWPORTS:
                    before, after = [check_page(browser, origin, path, kind, viewport) for origin in origins]
                    if before != after:
                        changes = [key for key in before if before[key] != after[key]]
                        raise AssertionError((
                            row["route"], viewport, {key: (before[key], after[key]) for key in changes},
                        ))
                    parity[viewport] = len(after["checks"])
                row["parity"] = parity
            results.append(row)
            print(json.dumps(row, ensure_ascii=False), flush=True)
        return results
    finally:
        for side in servers:
            for server in side.values():
                server.shutdown()
                server.server_close()


def main():
    """Run the audit without contacting live services or credentials."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("--chromium", required=True)
    parser.add_argument("--repeat", type=int, default=3)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--parity-only", action="store_true")
    modes.add_argument("--timing-only", action="store_true")
    parser.add_argument("--only", nargs="+", choices=[f"{site}:{path}" for site, path, _ in CASES])
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    assert args.repeat > 0, "--repeat must be positive"
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.chromium,
            args=["--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
        )
        try:
            rows = audit(browser, args.baseline.resolve(), args.candidate.resolve(),
                         args.repeat, args.parity_only, args.timing_only, args.only)
            args.output.write_text(json.dumps({
                "chromium": browser.version, "pairs": args.repeat, "routes": rows,
            }, indent=2) + "\n")
        finally:
            browser.close()


if __name__ == "__main__":
    main()
