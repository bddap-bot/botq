import base64
import functools
import http.server
import json
import threading
from pathlib import Path
from typing import Callable

from playwright.sync_api import Page, sync_playwright

DOCS = Path(__file__).resolve().parent.parent / "docs"
STORAGE_KEY = "botq.token"

STUB_UI = """
export default (_, root) => {
  globalThis.mountedUi = 'shipped';
  for (const route of ['history', 'queue', 'job/42']) {
    const link = document.createElement('a');
    link.textContent = route;
    link.href = '#/' + route;
    link.onclick = event => {
      event.preventDefault();
      location.hash = '#/' + route;
      location.reload();
    };
    root.append(link);
  }
};
"""
DIALLED_UI = base64.urlsafe_b64encode(b"globalThis.mountedUi = 'dialled'; export default () => {};").decode().rstrip("=")
STUB_WASM_JS = """
const dec = new TextDecoder();
const enc = new TextEncoder();
export default async function () {}
export function init() {}
export async function connect(target) { globalThis.dialled = target; }
export async function send(bytes) {
  const req = JSON.parse(dec.decode(bytes));
  globalThis.ops = [...(globalThis.ops || []), req.op || 'auth'];
  if ('auth' in req) globalThis.auths = (globalThis.auths || 0) + 1;
  if ('auth' in req) return enc.encode(JSON.stringify({ ok: req.auth === 'stub-secret' }));
  if (req.op === 'get_ui') return enc.encode(JSON.stringify({ ui_b64: '%s' }));
  if (req.op === 'sub_jobs') return enc.encode(JSON.stringify({ jobs: [{ id: 1, status: 'queued' }, { id: 2, status: 'blocked', depends_on: [{ id: 1, kind: 'hard' }] }] }));
  if (req.op === 'sub_history') return enc.encode(JSON.stringify({ history: { range: { start: 0, end: 3600 }, rows: [], truncated: false } }));
  throw new Error('unexpected request');
}
export function recv() { return new Promise(() => {}); }
export async function send_only() {}
""" % DIALLED_UI



def make_token(secret: str, endpoint_id: str = "stub") -> str:
    body = json.dumps({"endpoint_id": endpoint_id, "secret": secret}).encode()
    return base64.urlsafe_b64encode(body).decode().rstrip("=")


TOKEN = make_token("stub-secret")
WRONG_TOKEN = make_token("wrong-secret")
FOREIGN_TOKEN = make_token("stub-secret", "foreign")


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        pass


def serve_docs() -> tuple[http.server.ThreadingHTTPServer, str]:
    handler = functools.partial(QuietHandler, directory=str(DOCS))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}/"


def stored(page: Page) -> dict[str, object]:
    return page.evaluate(
        """async () => ({
            local: Object.keys(localStorage),
            session: Object.keys(sessionStorage),
            cookie: document.cookie,
            indexedDB: (await indexedDB.databases()).map(d => d.name),
            caches: await caches.keys(),
        })"""
    )


NOTHING_STORED = {"local": [], "session": [], "cookie": "", "indexedDB": [], "caches": []}


def assert_saved_token_is_not_exposed(page: Page) -> None:
    assert stored(page) == {**NOTHING_STORED, "local": [STORAGE_KEY]}, stored(page)
    assert page.evaluate("localStorage.getItem('botq.token')") == TOKEN
    assert TOKEN not in page.content(), "the token is in the DOM"
    assert TOKEN not in page.url, "the token is in the address bar"
    assert page.input_value("#token") == ""


def wait_connected(page: Page) -> None:
    page.wait_for_function("document.getElementById('status').textContent === 'connected'")


def test_saved_token_reconnects(page: Page, base: str) -> None:
    page.goto(base)
    page.evaluate(f"localStorage.setItem({json.dumps(STORAGE_KEY)}, {json.dumps(TOKEN)})")
    page.reload()
    page.wait_for_load_state("networkidle")
    wait_connected(page)
    assert_saved_token_is_not_exposed(page)


def test_pasted_token_is_saved(page: Page, base: str) -> None:
    page.goto(base)
    page.fill("#token", TOKEN)
    page.click("#connect")
    wait_connected(page)
    page.wait_for_timeout(500)
    assert_saved_token_is_not_exposed(page)


def test_pasted_token_survives_reload(page: Page, base: str) -> None:
    page.goto(base)
    page.fill("#token", TOKEN)
    page.click("#connect")
    wait_connected(page)
    page.reload()
    page.wait_for_function("document.getElementById('status').textContent === 'connected'", timeout=5000)
    assert_saved_token_is_not_exposed(page)


def test_rejected_token_is_not_kept(page: Page, base: str) -> None:
    page.goto(base)
    page.fill("#token", WRONG_TOKEN)
    page.click("#connect")
    page.wait_for_function("document.getElementById('status').textContent.startsWith('auth rejected')")
    assert stored(page) == NOTHING_STORED
    assert WRONG_TOKEN not in page.content()
    assert page.input_value("#token") == ""




def save_token(page: Page, base: str) -> None:
    page.goto(base)
    page.evaluate(f"localStorage.setItem({json.dumps(STORAGE_KEY)}, {json.dumps(TOKEN)})")


def test_non_route_hash_neither_dials_nor_replaces_the_token(page: Page, base: str) -> None:
    save_token(page, base)
    page.goto(base + "?link#" + FOREIGN_TOKEN)
    wait_connected(page)
    page.wait_for_timeout(300)
    assert page.evaluate("globalThis.dialled") == "stub"
    assert page.evaluate("globalThis.auths") == 1
    assert page.evaluate(f"localStorage.getItem({json.dumps(STORAGE_KEY)})") == TOKEN


def test_non_route_hash_without_a_saved_token_shows_the_gate(page: Page, base: str) -> None:
    page.goto(base + "#" + FOREIGN_TOKEN)
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(300)
    assert page.evaluate("globalThis.dialled") is None
    assert page.locator("#gate").is_visible()
    assert stored(page) == NOTHING_STORED


def test_ui_is_the_shipped_module_not_the_endpoints(page: Page, base: str) -> None:
    save_token(page, base)
    page.reload()
    wait_connected(page)
    assert page.evaluate("globalThis.mountedUi") == "shipped"
    assert "get_ui" not in page.evaluate("globalThis.ops"), page.evaluate("globalThis.ops")


def test_hash_set_on_an_open_page_is_ignored(page: Page, base: str) -> None:
    save_token(page, base)
    page.reload()
    wait_connected(page)
    page.evaluate(f"location.hash = {json.dumps(FOREIGN_TOKEN)}")
    page.wait_for_timeout(300)
    assert page.evaluate("globalThis.dialled") == "stub"
    assert page.evaluate("globalThis.auths") == 1
    assert page.evaluate(f"localStorage.getItem({json.dumps(STORAGE_KEY)})") == TOKEN



def test_shipped_bundle_mounts(page: Page, base: str) -> None:
    errors: list[str] = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    save_token(page, base)
    page.reload()
    wait_connected(page)
    page.locator('a[href="#/queue"]').wait_for()
    page.wait_for_timeout(300)
    assert page.evaluate("globalThis.mountedUi") is None
    assert errors == [], errors


def test_dependencies_link_both_ways(page: Page, base: str) -> None:
    save_token(page, base)
    for job, other in ((2, 1), (1, 2)):
        page.goto(base + f"?{job}#/job/{job}")
        page.locator(".dep-link", has_text=f"#{other}").wait_for(timeout=5000)
        assert page.locator(".dep-link").all_text_contents() == [f"#{other}"]


def test_navigation_keeps_token_and_route(page: Page, base: str) -> None:
    save_token(page, base)
    page.reload()
    wait_connected(page)
    for route in ("history", "queue", "job/42"):
        page.locator(f'a[href="#/{route}"]').click()
        page.wait_for_load_state("networkidle")
        wait_connected(page)
        assert page.url == base + "#/" + route, page.url
        assert_saved_token_is_not_exposed(page)
        page.reload()
        wait_connected(page)
        assert page.url == base + "#/" + route, page.url
        assert_saved_token_is_not_exposed(page)


def test_forget_token_stops_reconnecting(page: Page, base: str) -> None:
    save_token(page, base)
    page.reload()
    wait_connected(page)
    page.click("#forget")
    page.wait_for_load_state("networkidle")
    assert stored(page) == NOTHING_STORED
    assert page.locator("#gate").is_visible()
    assert page.locator("#forget").is_hidden()
    page.reload()
    page.wait_for_load_state("networkidle")
    assert page.locator("#gate").is_visible()
    assert page.evaluate("globalThis.auths || 0") == 0



def test_old_shell_cache_is_erased(page: Page, base: str) -> None:
    page.goto(base + "manifest.webmanifest")
    page.evaluate(
        "async () => (await caches.open('botq-shell-v1')).put('index.html', new Response('old page'))"
    )
    page.goto(base)
    page.wait_for_load_state("networkidle")
    assert page.evaluate("caches.keys()") == []


TESTS: list[tuple[Callable[[Page, str], None], bool]] = [
    (test_pasted_token_survives_reload, False),
    (test_saved_token_reconnects, False),
    (test_pasted_token_is_saved, False),
    (test_rejected_token_is_not_kept, False),
    (test_non_route_hash_neither_dials_nor_replaces_the_token, False),
    (test_non_route_hash_without_a_saved_token_shows_the_gate, False),
    (test_ui_is_the_shipped_module_not_the_endpoints, False),
    (test_hash_set_on_an_open_page_is_ignored, False),
    (test_shipped_bundle_mounts, False),
    (test_dependencies_link_both_ways, False),
    (test_navigation_keeps_token_and_route, False),
    (test_forget_token_stops_reconnecting, False),
    (test_old_shell_cache_is_erased, True),
]


def main() -> None:
    server, base = serve_docs()
    failed = 0
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for test, service_worker in TESTS:
            context = browser.new_context(service_workers="allow" if service_worker else "block")
            context.route(
                "**/botq_dash_wasm.js",
                lambda route: route.fulfill(content_type="text/javascript", body=STUB_WASM_JS),
            )
            if test not in (test_shipped_bundle_mounts, test_dependencies_link_both_ways):
                context.route(
                    "**/ui/bundle.js",
                    lambda route: route.fulfill(content_type="text/javascript", body=STUB_UI),
                )
            page = context.new_page()
            try:
                test(page, base)
                print(f"ok   {test.__name__}")
            except Exception as e:
                failed += 1
                print(f"FAIL {test.__name__}: {e}")
            context.close()
        browser.close()
    server.shutdown()
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
