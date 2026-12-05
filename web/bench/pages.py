"""Measure a built Ramjet SPA on local fixtures using Playwright Chromium."""
import argparse
import gzip
import json
import mimetypes
import statistics
import threading
import time
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


TASKS = {
    "arweave": "Arweave",
    "auditlog": "Audit Log",
    "crawler": "Crawler",
    "cv": "CV",
    "elasticsearch": "Elasticsearch",
    "gitlab": "GitLab",
    "gptchat": "GPT Chat",
    "heartbeat": "Heartbeat",
    "jav": "JAV",
}


@lru_cache(maxsize=200)
def compressed(path, fixture_fonts):
    """compressed returns a deterministic gzip representation of an asset."""
    data = path.read_bytes()
    if fixture_fonts:
        # The baseline imports fonts synchronously. Give both builds an
        # equivalent local font response rather than depending on Google.
        font_url = (
            b"https://fonts.googleapis.com/css2?family=Inter:wght@400;450;500;600;700"
            b"&family=Newsreader:opsz,wght@6..72,400;6..72,600&display=swap"
        )
        data = data.replace(font_url, b"/fixture-fonts.css")
    return gzip.compress(data, mtime=0)


def serve(dist, site, fixture_fonts=True):
    """serve starts a private loopback-only server with representative GET fixtures."""
    class Fixture(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.0"

        def log_message(self, *_):
            """log_message suppresses individual request logs."""

        def do_GET(self):
            """do_GET serves an allowlisted fixture or a file contained in the built distribution."""
            path = urlsplit(self.path).path
            asset = (dist / path.lstrip("/")).resolve()
            if path == "/fixture-fonts.css":
                body = b"/* Fixture: use local fallback fonts. */"
                content_type = "text/css"
            elif path in {"/cv/content", "/cv/meta", "/version", "/ramjet/version"}:
                payload = {"content": "# Fixture CV\n\n## Experience\n\nFixture role"} if path == "/cv/content" else {}
                body = json.dumps(payload).encode()
                content_type = "application/json"
            elif asset.is_relative_to(dist) and asset.is_file() and path != "/index.html":
                body = asset.read_bytes()
                content_type = mimetypes.guess_type(asset)[0] or "application/octet-stream"
            elif path in {"/", "/cv", "/gptchat", "/not-found"} or path.startswith("/tasks/"):
                html = (dist / "index.html").read_text()
                html = html.replace('name="ramjet-site" content="default"', f'name="ramjet-site" content="{site}"')
                html = html.replace('name="ramjet-theme" content="default"', f'name="ramjet-theme" content="{site}"')
                body = html.encode()
                content_type = "text/html; charset=utf-8"
            else:
                body = b"{}"
                content_type = "application/json"
            zip_body = (path.startswith("/assets/") and asset.is_relative_to(dist)
                        and asset.is_file() and asset.suffix in {".js", ".css"})
            if zip_body:
                body = compressed(asset, fixture_fonts)
            self.send_response(200 if body != b"{}" or path in {"/cv/meta", "/version", "/ramjet/version"} else 404)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            if zip_body:
                self.send_header("Content-Encoding", "gzip")
                self.send_header("Last-Modified", "Wed, 02 Dec 2026 10:00:00 GMT")
                self.send_header("Vary", "Accept-Encoding")
            else:
                self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def ready(page, kind):
    """ready waits for destination content rather than network idle."""
    if kind == "chat":
        page.locator("main textarea").first.wait_for()
    elif kind == "cv":
        page.get_by_role("heading", name="Fixture CV", exact=True).wait_for()
    else:
        page.get_by_role("heading", name=kind, exact=True,
                         level=2 if urlsplit(page.url).path.startswith("/tasks/") else None).wait_for()


def load_sample(browser, origin, path, kind, hover=False, follow=None):
    """load_sample measures a cold document or click through a real browser."""
    context = browser.new_context(viewport={"width": 1365, "height": 900})
    page = context.new_page()
    page.set_default_timeout(12000)
    network = context.new_cdp_session(page)
    network.send("Network.enable")
    network.send(
        "Network.emulateNetworkConditions",
        {"offline": False, "latency": 120, "downloadThroughput": 250000, "uploadThroughput": 125000},
    )
    started = []
    page.on("request", lambda req: started.append(req.url.removeprefix(origin)) if req.url.startswith(origin) else None)
    try:
        begin = time.monotonic()
        page.goto(origin + (follow or path), wait_until="domcontentloaded")
        warmed = 0
        if follow:
            ready(page, "go-ramjet" if follow == "/" else "CV")
            link = page.locator(f'main a[href="{path}"]')
            page.wait_for_load_state("load")
            started.clear()
            if hover:
                link.hover()
            page.wait_for_timeout(1300)
            if hover:
                assert all(s.startswith("/assets/") and s.endswith(".js") for s in started), started
                warmed = len(started)
            begin = time.monotonic()
            link.click(no_wait_after=True)
            page.wait_for_url(origin + path)
        ready(page, kind)
        elapsed_ms = (time.monotonic() - begin) * 1000
        stats = page.evaluate(r"""() => performance.getEntriesByType('resource').filter(
            e => new URL(e.name).origin === location.origin && /\.(js|css)$/.test(new URL(e.name).pathname)
          ).map(e => [new URL(e.name).pathname, e.encodedBodySize])""")
        return round(elapsed_ms), sum(size for _, size in stats), warmed
    finally:
        context.close()


def run(browser, dist, repeat, short):
    """run records each SPA document and deliberate task, CV and Chat navigations."""
    servers = {site: serve(dist, site) for site in ("default", "cv", "chat")}
    cases = [
        ("default", "/", "go-ramjet", False, None),
        ("default", "/cv", "cv", False, None),
        ("default", "/gptchat", "chat", False, None),
        ("cv", "/", "cv", False, None),
        ("chat", "/", "chat", False, None),
        ("default", "/not-found", "404", False, None),
        ("default", "/tasks/unknown", "Unknown task", False, None),
        *[
            ("default", "/tasks/" + name, title, False, None)
            for name, title in TASKS.items()
        ],
        ("default", "/tasks/heartbeat", "Heartbeat", False, "/"),
        ("default", "/tasks/heartbeat", "Heartbeat", True, "/"),
        ("default", "/gptchat", "chat", False, "/"),
        ("default", "/gptchat", "chat", True, "/"),
        ("default", "/cv", "cv", False, "/tasks/cv"),
        ("default", "/cv", "cv", True, "/tasks/cv"),
    ]
    if short:
        cases = [cases[i] for i in (0, 1, 2, -6, -5, -4, -3, -2, -1)]
    result = {}
    try:
        for site, path, kind, hover, follow in cases:
            origin = f"http://127.0.0.1:{servers[site].server_port}"
            samples = [load_sample(browser, origin, path, kind, hover, follow) for _ in range(repeat)]
            label = f"{site}:{(follow + ' → ') if follow else ''}{path}"
            if follow:
                label += " (hover)" if hover else " (click only)"
            result[label] = {
                "median_ms": statistics.median(ms for ms, _, _ in samples),
                **({"warm_requests": [warmed for _, _, warmed in samples]} if follow else
                   {"asset_bytes": statistics.median(size for _, size, _ in samples)}),
            }
            print(label, result[label], flush=True)
        return result
    finally:
        for server in servers.values():
            server.shutdown()
            server.server_close()


def main():
    """main compares baseline and candidate output without contacting a live service."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("--chromium", required=True)
    parser.add_argument("--repeat", type=int, default=3)
    parser.add_argument("--short", action="store_true")
    parser.add_argument("--check-offline-fonts", action="store_true",
                        help="exercise unmodified candidate assets with external fonts blocked")
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.chromium,
            args=["--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
        )
        print("Chromium", browser.version)
        if args.check_offline_fonts:
            server = serve(args.candidate.resolve(), "default", fixture_fonts=False)
            try:
                origin = f"http://127.0.0.1:{server.server_port}"
                print("External fonts blocked: landing and CV rendered",
                      load_sample(browser, origin, "/", "go-ramjet"),
                      load_sample(browser, origin, "/cv", "cv"))
            finally:
                server.shutdown()
                server.server_close()
            return
        for label, directory in (("baseline", args.baseline), ("candidate", args.candidate)):
            print(label, directory, flush=True)
            run(browser, directory.resolve(), args.repeat, args.short)


if __name__ == "__main__":
    main()
