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
    for job, other, state in ((2, 1, "Queued"), (1, 2, "Blocked")):
        page.goto(base + f"?{job}#/job/{job}")
        page.locator(".dep-link", has_text=f"#{other}").wait_for(timeout=5000)
        assert page.locator(".dep-link").all_text_contents() == [f"#{other} · {state}"]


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


OPERATIONS_WASM_JS = r"""
const enc = new TextEncoder(), dec = new TextDecoder();
let frames = [], waiter, reject;
const rows = [
  {id: 1, status: 'claimed', type: 'build', completion: 'The bundle builds.', created_at: 100, claimed_at: 200},
  {id: 2, status: 'blocked', type: 'check', depends_on: [{id: 1, kind: 'hard'}]},
  {id: 3, status: 'deferred', type: 'check'},
];
const panel = {name: 'needs you', html: '<ol><li><p>In a headset, check alignment. <small>(job 3)</small></p><small>check · 5d ago</small></li><li><p>Choose a color. <small>(job 4)</small></p><small>choice · 2d ago</small></li><li><small>equipment reserved, 3d ago</small></li></ol>'};
const bytes = obj => enc.encode(JSON.stringify(obj));
globalThis.emit = obj => { if (waiter) { const resolve = waiter; waiter = null; resolve(bytes(obj)); } else frames.push(bytes(obj)); };
export default async function() {}
export function init() {}
export async function connect() {}
export async function send(bytesIn) {
  const req = JSON.parse(dec.decode(bytesIn));
  if ('auth' in req) return bytes({ok:true});
  if (req.op === 'sub_history') return bytes({history:{range:{start:0,end:3600},rows:[{id:1,claimed:200,ended:300,enqueued:100,class:'build',verdict:'accepted',end_kind:'resolved'}],truncated:false}});
  globalThis.emit({panels:[panel]});
  return bytes({jobs:rows});
}
export function recv() { return frames.length ? Promise.resolve(frames.shift()) : new Promise((resolve, no) => {waiter = resolve; reject = no;}); }
globalThis.fail = () => reject(new Error('closed'));
export async function send_only(input) {
  const req = JSON.parse(dec.decode(input));
  if (req.op === 'history_range') {
    globalThis.emit({history:{range:{start:req.start,end:req.end},rows:[{id:1,claimed:req.end-60,ended:req.end-30,enqueued:req.end-90,class:'build',verdict:'accepted',end_kind:'resolved'}],truncated:false}});
    return;
  }
  if (req.op === 'watch' && req.job_id && !globalThis.silent) {
    const row = rows.find(j => j.id === req.job_id);
    if (row) globalThis.emit({job_detail:{...row,prompt:'Prepare sample bundle',result:null,log:[{kind:'text',content:'Build passes; packaging next.',created_at:300}]}});
  }
}
"""


def test_operations_routes_and_summary(page: Page, base: str) -> None:
    page.add_init_script('Date.now = () => 600000')
    page.route('**/botq_dash_wasm.js', lambda r: r.fulfill(content_type='text/javascript', body=OPERATIONS_WASM_JS))
    save_token(page, base)
    page.reload()
    page.locator('a.jobs-card[href="#/job/1"]').click()
    page.locator('.job-overview', has_text='Prepare sample bundle').wait_for()
    assert page.url.endswith('#/job/1')
    assert 'Build passes; packaging next.' in page.locator('.job-overview').inner_text()
    assert 'The bundle builds.' not in page.locator('.job-overview').inner_text()
    page.reload()
    page.locator('.job-overview', has_text='Prepare sample bundle').wait_for()
    page.get_by_role('button', name='‹ Queue').click()
    assert page.url.endswith('#/queue')
    page.go_back()
    page.locator('.jobs-detail h2', has_text='Job #1').wait_for()
    page.get_by_role('button', name='‹ Queue').click()
    page.locator('a.jobs-card[href="#/job/2"]').click()
    page.locator('.jobs-detail a[href="#/job/1"]').click()
    page.go_back()
    page.locator('.jobs-detail h2', has_text='Job #2').wait_for()
    page.evaluate("location.hash = '#/job/9'")
    page.locator('.jobs-detail h2', has_text='Job #9').wait_for()
    assert 'Waiting for job details' in page.locator('.jobs-detail').inner_text()
    page.go_back()
    page.locator('.jobs-detail h2', has_text='Job #2').wait_for(timeout=1000)


def test_wait_and_neighbours(page: Page, base: str) -> None:
    now = 1_000_000
    page.add_init_script(f'Date.now = () => {now * 1000}')
    page.route('**/botq_dash_wasm.js', lambda r: r.fulfill(content_type='text/javascript', body=OPERATIONS_WASM_JS))
    save_token(page, base)
    page.goto(base + '?wait#/job/2')
    overview = page.locator('.job-overview')
    overview.wait_for()

    def shows(detail: dict[str, object], *texts: str) -> str:
        page.evaluate('d => emit({job_detail: d})', {'id': 2, 'prompt': 'Check it', 'log': [], **detail})
        for text in texts:
            overview.get_by_text(text).first.wait_for(timeout=3000)
        return overview.inner_text()

    def waiting(*kinds: str, since: int | None = now - 7200) -> dict[str, object]:
        return {'status': 'deferred', 'edges': [], 'edges_truncated': False, 'wait': {'state': 'waiting', 'kinds': list(kinds), 'since': since}}

    unavailable = 'The exact waiting reason is not available in this view.'
    shows({'status': 'deferred'}, unavailable)
    shows({'status': 'blocked', 'depends_on': [{'id': 1, 'kind': 'hard'}, {'id': 7, 'kind': 'hard'}]}, 'Job #1 (Running).')
    assert page.locator('.job-neighbours a').all_text_contents() == ['#1 build · Running', '#7 · Ended']
    shows({'status': 'blocked', 'depends_on': [{'id': 7, 'kind': 'hard'}]}, 'A job it depends on.')
    edges = [{'id': n, 'relation': 'depends_on_hard', 'status': 'dropped'} for n in (5, 6, 7, 8)]
    for count, text in ((3, 'Job #5 (Dropped), #6 (Dropped), #7 (Dropped).'), (4, '4 jobs it depends on.')):
        depends = [{'id': e['id'], 'kind': 'hard'} for e in edges[:count]] + [{'id': 9, 'kind': 'soft'}]
        shows({**waiting('dependency', since=None), 'status': 'blocked', 'depends_on': depends, 'edges': edges[:count]}, text)
        assert page.locator('.brief').nth(1).inner_text() == text

    shows(waiting('person', 'timer'), 'A person. Waiting since 2h ago. A timer also wakes it.')
    assert page.locator('.brief').nth(1).inner_text() == 'A person. Waiting since 2h ago. A timer also wakes it.'
    shows(waiting('timer'), 'A timer. Waiting since 2h ago.')
    shows(waiting('device', 'event', since=None), 'A shared device, an event.')
    shows(waiting('exclusive_lock'), 'An exclusive run by another job. Waiting since 2h ago.')
    shows(waiting('later_kind'), 'Something this page cannot name. Waiting since 2h ago.')
    lagging = 'This is as last recorded; the dispatcher was not seen recently.'
    shows(waiting('ram', 'admission'), 'Free memory, a worker slot or disk space. Waiting since 2h ago. ' + lagging)
    page.evaluate('at => emit({job_delta: {id: 1, status: "claimed", last_heartbeat: at}})', now - 10)
    overview.get_by_text(lagging).wait_for(state='detached', timeout=3000)
    shows({'status': 'queued', 'wait': {'state': 'none'}}, 'No wait recorded in the queue. GPU waits are not covered.')
    shows({'status': 'queued', 'wait': {'state': 'unknown'}}, 'Unknown: a wait record could not be read.')
    shows({'status': 'resolved', 'terminal': True, 'wait': {'state': 'none'}}, 'Nothing: this job has ended.')

    shows({
        'status': 'blocked', 'enqueued_by': {'kind': 'worker', 'job': 9},
        'depends_on': [{'id': 1, 'kind': 'hard'}, {'id': 7, 'kind': 'hard'}, {'id': 8, 'kind': 'soft'}],
        'wait': {'state': 'waiting', 'kinds': ['dependency'], 'since': now - 60},
        'edges': [
            {'id': 5, 'relation': 'dependent', 'status': 'blocked'}, {'id': 5, 'relation': 'child', 'status': 'blocked'},
            {'id': 1, 'relation': 'depends_on_hard', 'status': 'claimed'}, {'id': 7, 'relation': 'depends_on_hard', 'status': 'resolved'},
            {'id': 8, 'relation': 'depends_on_soft', 'status': 'dropped'}, {'id': 4, 'relation': 'child', 'status': 'resolved'},
        ],
        'edges_truncated': True,
    }, 'Job #1 (Running). Waiting since 1m ago.', 'Only 6 related jobs are listed.')
    assert [g.split('\n') for g in page.locator('.job-neighbours .links').all_inner_texts()] == [
        ['Parent', '#9 · Ended'],
        ['Depends on', '#1 build · Running', '#7 · Finished', '#8 · Dropped'],
        ['Dependents', '#5 · Blocked'],
        ['Children', '#5 · Blocked', '#4 · Finished'],
    ]
    page.locator('.job-neighbours a[href="#/job/1"]').click()
    page.locator('.jobs-detail h2', has_text='Job #1').wait_for()

    page.evaluate("location.hash = '#/job/2'")
    page.locator('.jobs-detail h2', has_text='Job #2').wait_for()

    def running(heartbeat: int, *notices: tuple[str, int], claimed_at: int = now - 7200) -> dict[str, object]:
        return {
            'status': 'claimed', 'claimed_at': claimed_at, 'last_heartbeat': now - heartbeat, 'wait': {'state': 'none'},
            'instructs': [{'marker': 'Inbox', 'state': 'DELIVERED', 'preview': f'[gate] job 2 {said}', 'created_at': now - age} for said, age in notices],
        }

    shows(running(45), 'Worker process seen running 45s ago. This shows a process, not progress.')
    shows(running(46), 'Worker process not seen recently (last 46s ago); the dispatcher may be slow or restarting.')
    shows(running(300), 'Worker process not seen recently (last 5m ago)')
    shows(running(301), 'Worker process not verified: last seen 5m ago. The dispatcher is probably not working normally.')
    shows({'status': 'verifying', 'last_heartbeat': now - 900}, 'The worker has exited; its result is being checked.')

    kept, ended = 'is kept off the GPU: busy', 'admitted to the GPU after waiting 9 s'
    no_wait = 'No wait recorded in the queue. GPU waits are not covered.'
    shows(running(1, (kept, 120)), no_wait, 'A GPU wait was reported 2m ago. Whether it continues is unknown.')
    shows(running(1, (kept, 400)), no_wait, 'The last GPU wait notice was 6m ago and is no longer repeated: the wait is over, or its reporter is down.')
    shows(running(1, (kept, 120), (ended, 60)), no_wait, 'The last reported GPU wait ended 1m ago.')
    shows(running(1, (kept, 359)), 'A GPU wait was reported 5m ago.')
    shows(running(1, (kept, 360)), 'The last GPU wait notice was 6m ago')
    earlier = {'kind': 'message', 'content': f'📨 gate → worker (pull-only): job 2 {ended}', 'created_at': now - 90}
    shows({**running(1, (kept, 60)), 'log': [earlier]}, 'A GPU wait was reported 1m ago.')
    logged = {**running(1), 'log': [{'kind': 'message', 'content': "📨 gate → worker (pull-only): job 2's pid 31 waits to open the GPU driver: busy", 'created_at': now - 60}]}
    shows(logged, 'A GPU wait was reported 1m ago. Whether it continues is unknown.')
    text = shows({**running(2, (kept, 120), claimed_at=now - 60), 'log': [{'kind': 'text', 'content': '[gate] job 2 is kept off the GPU: busy', 'created_at': now - 30}]}, 'seen running 2s ago')
    assert 'GPU wait' not in text.replace(no_wait, ''), text


def test_a_reopened_job_hides_its_old_wait(page: Page, base: str) -> None:
    page.route('**/botq_dash_wasm.js', lambda r: r.fulfill(content_type='text/javascript', body=OPERATIONS_WASM_JS))
    save_token(page, base)
    page.goto(base + '?reopened#/job/3')
    page.locator('.job-overview').wait_for()
    page.evaluate("emit({job_detail: {id: 3, status: 'deferred', wait: {state: 'waiting', kinds: ['person'], since: null}}})")
    page.get_by_text('A person.', exact=True).wait_for()
    page.evaluate("location.hash = '#/queue'")
    page.locator('.jobs-card').first.wait_for()
    text = page.evaluate("""async () => {
        globalThis.silent = true;
        location.hash = '#/job/3';
        return new Promise(r => addEventListener('hashchange',
            () => r(document.querySelector('.job-overview').innerText), { once: true }));
    }""")
    assert 'A person.' not in text and 'Loading…' in text, text


def test_an_ended_connection_claims_nothing_new(page: Page, base: str) -> None:
    page.add_init_script('globalThis.clock = 1000000; Date.now = () => clock * 1000')
    page.route('**/botq_dash_wasm.js', lambda r: r.fulfill(content_type='text/javascript', body=OPERATIONS_WASM_JS))
    save_token(page, base)
    page.goto(base + '?ended#/job/3')
    page.locator('.job-overview').wait_for()
    page.evaluate("""emit({job_detail: {id: 3, status: 'claimed', claimed_at: 999000, last_heartbeat: 999990,
        wait: {state: 'waiting', kinds: ['ram'], since: null}, edges: [{id: 7, relation: 'child', status: 'resolved'}],
        instructs: [{preview: '[gate] job 3 is kept off the GPU: busy', created_at: 999940}]}})""")
    page.get_by_text('Free memory.').wait_for()
    page.evaluate('fail()')
    page.get_by_text('Waiting on, before the connection ended').wait_for()
    page.evaluate("clock += 900; dispatchEvent(new HashChangeEvent('hashchange'))")
    page.get_by_text('Worker process last seen 15m ago.').wait_for()
    text = page.locator('.job-overview').inner_text()
    assert '#7 · Finished' in text and 'A GPU wait was reported 16m ago. Whether it continues is unknown.' in text, text
    for claim in ('Loading', 'dispatcher', 'no longer repeated'):
        assert claim not in text, text
    page.evaluate("location.hash = '#/queue'")
    page.locator('.jobs-card').first.wait_for()
    page.evaluate("location.hash = '#/job/3'")
    page.locator('.job-overview').wait_for()
    text = page.locator('.job-overview').inner_text()
    assert 'Full details were not loaded before the connection ended.' in text, text
    for claim in ('Loading', 'Waiting on', 'GPU wait'):
        assert claim not in text, text


def test_needs_and_stream_updates(page: Page, base: str) -> None:
    page.route('**/botq_dash_wasm.js', lambda r: r.fulfill(content_type='text/javascript', body=OPERATIONS_WASM_JS))
    save_token(page, base)
    page.reload()
    page.get_by_text('Other requests (2)', exact=True).click()
    assert page.locator('.need-age', has_text='3d ago').is_visible()
    page.get_by_text('Headset checks (1)', exact=True).click()
    assert page.locator('.need-age', has_text='5d ago').is_visible()
    page.locator('.need summary').first.click()
    page.evaluate("emit({panel_delta:{name:'needs you',html:'<ol><li><p>In a headset, check alignment. <small>(job 3)</small></p><small>check · 6d ago</small></li></ol>'}})")
    page.locator('.need-age', has_text='6d ago').wait_for()
    assert page.locator('.need[open]').count() == 1
    page.locator('.need a[href="#/job/3"]').click()
    page.locator('.job-overview', has_text='Needs you · 6d ago').wait_for()
    assert 'In a headset, check alignment.' in page.locator('.job-overview').inner_text()
    page.evaluate("location.hash = '#/job/1'")
    page.locator('.job-overview', has_text='Prepare sample bundle').wait_for()
    page.get_by_text('Send a message', exact=True).click()
    draft = page.get_by_role('textbox', name='Instruct the running worker')
    draft.fill('Keep this draft')
    page.evaluate("emit({job_delta:{id:1,status:'claimed',last_heartbeat:500}})")
    page.wait_for_timeout(50)
    assert draft.input_value() == 'Keep this draft'
    page.get_by_text('Activity (1)', exact=True).click()
    page.evaluate("emit({job_detail:{id:1,status:'claimed',log:[{kind:'text',content:'One'},{kind:'text',content:'Two'}]}})")
    page.get_by_text('Activity (2)', exact=True).wait_for()
    assert page.locator('details[data-section="activity"][open]').count() == 1
    assert 'Loading full details' not in page.locator('.jobs-detail').inner_text()
    assert page.get_by_role('textbox', name='Instruct the running worker').input_value() == 'Keep this draft'
    page.get_by_role('button', name='‹ Queue').click()
    search = page.get_by_role('searchbox', name='Search jobs')
    search.fill('absent')
    assert 'No jobs match' in page.locator('.jobs-list').inner_text()
    search.fill('')
    page.get_by_role('button', name='Running').click()
    assert page.locator('.jobs-card').count() == 1
    assert page.get_by_role('button', name='Running').get_attribute('aria-pressed') == 'true'
    page.evaluate("emit({panel_delta:{name:'needs you',html:'<ol><li><p>Recognized <small>(job 3)</small></p><small>5d ago</small></li><li>Unrecognized request</li></ol>'}})")
    page.locator('details.panel-box > summary', has_text='needs you').click()
    frame = page.frame_locator('details.panel-box iframe').first
    assert 'Unrecognized request' in frame.locator('body').inner_text()


def test_history_job_links(page: Page, base: str) -> None:
    page.route('**/botq_dash_wasm.js', lambda r: r.fulfill(content_type='text/javascript', body=OPERATIONS_WASM_JS))
    save_token(page, base)
    page.goto(base + '?history#/history')
    page.get_by_text('Data table · 1 jobs', exact=True).click()
    page.locator('td a[href="#/job/1"]').click()
    page.locator('.job-overview', has_text='Prepare sample bundle').wait_for()
    page.go_back()
    page.locator('.tl').wait_for()


TESTS: list[tuple[Callable[[Page, str], None], bool]] = [
    (test_operations_routes_and_summary, False),
    (test_wait_and_neighbours, False),
    (test_a_reopened_job_hides_its_old_wait, False),
    (test_an_ended_connection_claims_nothing_new, False),
    (test_needs_and_stream_updates, False),
    (test_history_job_links, False),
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
            if test not in (test_shipped_bundle_mounts, test_dependencies_link_both_ways, test_operations_routes_and_summary, test_wait_and_neighbours, test_a_reopened_job_hides_its_old_wait, test_an_ended_connection_claims_nothing_new, test_needs_and_stream_updates, test_history_job_links):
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
                print(f"FAIL {test.__name__}: {e!r}")
            context.close()
        browser.close()
    server.shutdown()
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
