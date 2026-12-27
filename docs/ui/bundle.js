
const STATE_ORDER = {
  claimed: 0, verifying: 1, blocked: 2, deferred: 3, queued: 4,
  dropped: 5, resolved: 6, aborted: 7, radioactive: 8,
};
const STATE_LABEL = { claimed: 'Running', verifying: 'Checking result', blocked: 'Blocked', deferred: 'Waiting', queued: 'Queued', resolved: 'Finished', dropped: 'Dropped', aborted: 'Aborted', radioactive: 'Stopped' };
const preview = (text) => {
  const compact = String(text || '').trim().replace(/\s+/g, ' ');
  return compact.length > 280 ? compact.slice(0, 280).replace(/\s+\S*$/, '') + '…' : compact;
};
const WAIT_LABEL = {
  person: 'a person', device: 'a shared device', exclusive_lock: 'an exclusive run by another job', ram: 'free memory',
  admission: 'a worker slot or disk space', event: 'an event',
};
const HEARTBEAT_FRESH = 45, HEARTBEAT_LOST = 300, GPU_NOTICE_REPEATS = 360;
const GPU_NOTICE = /^(?:\[[\w-]+\] |📨 [\w-]+ → [^:]*: )job \d+(?:'s pid \d+)? (is kept off|waits to open|admitted to) the GPU/;
const secondsSince = (epoch) => Math.max(0, Date.now() / 1000 - epoch);
const STATE_COLOR = {
  queued: '#9a9a9a', blocked: '#b07cc6', deferred: '#c9a227', claimed: '#4a90d9',
  verifying: '#c9a227', resolved: '#5ec27a', dropped: '#e0584e',
};

const fmtAge = (epoch) => {
  if (!epoch) return '';
  const age = secondsSince(epoch);
  if (age < 60) return `${Math.floor(age)}s ago`;
  if (age < 3600) return `${Math.floor(age / 60)}m ago`;
  if (age < 86400) return `${Math.floor(age / 3600)}h ago`;
  return `${Math.floor(age / 86400)}d ago`;
};
const fmtAbs = (epoch) =>
  epoch ? new Date(epoch * 1000).toISOString().replace('T', ' ').slice(0, 19) + 'Z' : '';

export const captureScroll = (els) => new Map(els.map((e) => [e.dataset.scroll, e.scrollTop]));
export const restoreScroll = (els, saved) => {
  for (const e of els) e.scrollTop = saved.get(e.dataset.scroll) ?? 0;
};
const scrollers = (root) => [root, ...root.querySelectorAll('[data-scroll]')];

const el = (tag, props = {}, children = []) => {
  const n = document.createElement(tag);
  Object.assign(n, props);
  for (const c of [].concat(children)) if (c != null) n.append(c);
  return n;
};

const STYLE = `
  #jobs-bar { display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin:2px 0 10px; }
  #jobs-search { flex:1 1 160px; min-width:120px; background:#141416; color:#e6e6e6;
    border:1px solid #2a2a2e; border-radius:6px; padding:9px 9px; font:inherit; min-height:38px; }
  #jobs-type { background:#141416; color:#e6e6e6; border:1px solid #2a2a2e;
    border-radius:6px; padding:9px; font:inherit; min-height:38px; max-width:46vw; }
  .jobs-chip { cursor:pointer; user-select:none; border:1px solid #2a2a2e; border-radius:999px;
    display:inline-flex; align-items:center; gap:3px; min-height:34px;
    padding:6px 12px; font-size:12px; color:#cfcfcf; background:#141416; white-space:nowrap; }
  .jobs-chip.active { border-color:#5a5; color:#fff; background:#18241a; }
  .jobs-chip .ct { color:#8a8a8a; margin-left:4px; }
  #jobs-count { color:#8a8a8a; font-size:12px; margin-left:auto; }
  .jobs-list { display:flex; flex-direction:column; gap:6px; }
  .jobs-empty { color:#8a8a8a; padding:24px 4px; text-align:center; }
  .jobs-card { display:flex; gap:10px; align-items:flex-start; cursor:pointer; background:#141416;
    border:1px solid #1f1f23; border-radius:8px; padding:11px 12px; }
  .jobs-card:hover { background:#1a1a1e; }
  .jobs-card:active { background:#202026; }
  .jobs-card .main { flex:1 1 auto; min-width:0; }
  .jobs-card .head { display:flex; flex-wrap:wrap; gap:8px; align-items:baseline; }
  .jobs-card .jid { font-weight:600; }
  .jobs-card .ty { color:#9a9a9a; }
  .jobs-card .completion { color:#b9b9b9; margin-top:3px; overflow:hidden; text-overflow:ellipsis;
    display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
  .jobs-card .side { text-align:right; white-space:nowrap; font-size:12px; color:#8a8a8a; flex:0 0 auto; }
  .st { font-weight:600; }
  .mono-dim { color:#8a8a8a; }
  .verdict-rejected { color:#e0584e; } .verdict-accepted { color:#5ec27a; }

  .jobs-detail { position:fixed; inset:0; background:#0b0b0c; overflow:auto;
    padding:max(env(safe-area-inset-top),12px) 14px calc(env(safe-area-inset-bottom) + 28px); z-index:10; }
  .jobs-detail .bar { display:flex; gap:10px; align-items:center; margin:0 0 14px;
    position:sticky; top:0; background:#0b0b0c; padding:8px 0; }
  .jobs-detail h2 { font-size:15px; margin:0; }
  .jobs-detail dl { display:grid; grid-template-columns:max-content 1fr; gap:7px 14px; margin:0; max-width:820px; }
  .jobs-detail dt { color:#8a8a8a; }
  .jobs-detail dd { margin:0; color:#e6e6e6; word-break:break-word; white-space:pre-wrap; }
  .need .links { display:flex; flex-wrap:wrap; gap:6px; }
  .dep-link { cursor:pointer; border:1px solid #2a2a2e; border-radius:6px; padding:7px 11px;
    display:inline-flex; align-items:center; min-height:36px;
    color:#7db3e6; background:#141416; font-size:13px; }
  .dep-link:hover { background:#1a1a1e; }
  .jobs-detail button.primary { min-height:40px; }

  .log-list { display:flex; flex-direction:column; gap:8px; max-width:820px; }
  .log-entry { background:#141416; border:1px solid #1f1f23; border-radius:6px; padding:8px 10px; }
  .log-meta { display:flex; gap:8px; align-items:center; color:#8a8a8a; font-size:11px; margin-bottom:4px; }
  .log-kind { color:#7db3e6; }
  .log-text { white-space:pre-wrap; word-break:break-word; color:#cfcfcf; margin:0; }
  .log-img { max-width:100%; height:auto; border-radius:4px; background:#fff; }

  .inbox-undrained { color:#e0584e; font-weight:600; }

  .ctl-box { display:flex; flex-direction:column; gap:7px; max-width:820px; margin-bottom:14px; }
  .ctl-box .label { color:#9a9a9a; font-size:12px; }
  .ctl-box textarea { width:100%; min-height:56px; resize:vertical; background:#141416; color:#e6e6e6;
    border:1px solid #2a2a2e; border-radius:6px; padding:9px; font:inherit; }
  .ctl-box .actions { display:flex; gap:8px; align-items:center; }
  .ctl-box button { background:#1d1d20; color:#e6e6e6; border:1px solid #34343a; border-radius:6px;
    padding:9px 13px; font:inherit; cursor:pointer; min-height:38px; }
  .ctl-box button:hover { background:#26262b; }
  .ctl-box button:disabled { opacity:.5; cursor:default; }
  .ctl-status { font-size:12px; color:#8a8a8a; }
  .ctl-status.ok { color:#5ec27a; } .ctl-status.err { color:#e0584e; }

  .jobs-panels { display:flex; flex-direction:column; gap:8px; margin:0 0 12px; }
  .panel-box { border:1px solid #1f1f23; border-radius:8px; background:#0e0e10; overflow:hidden; }
  .panel-head { display:flex; flex-wrap:wrap; gap:8px; align-items:baseline; padding:8px 10px;
    background:#141416; border-bottom:1px solid #1f1f23; }
  .panel-frame { width:100%; border:0; height:160px; background:#0b0b0c; display:block; }
  .panel-err { color:#e0584e; padding:10px; white-space:pre-wrap; word-break:break-word; }
  a.jobs-card { color:inherit; text-decoration:none; }
  a.dep-link { text-decoration:none; }
  :is(a,button,input,select,summary,textarea):focus-visible { outline:2px solid #7db3e6; outline-offset:3px; }
  .job-overview { max-width:820px; display:grid; gap:10px; margin-bottom:16px; }
  .job-overview p { margin:0; overflow-wrap:anywhere; }
  .job-overview .state { font-size:18px; font-weight:650; }
  .job-overview .label, .job-time { color:#aaa; font-size:12px; }
  .job-neighbours { display:grid; gap:6px; max-height:34vh; overflow:auto; }
  .job-neighbours .links { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
  .job-section { max-width:820px; margin:10px 0; border-top:1px solid #34343a; padding-top:8px; }
  summary { cursor:pointer; padding:8px 0; }
  .jobs-group { font-size:14px; margin:12px 0 0; }
  .needs-groups { padding:0 10px 8px; }
  .needs-groups summary { min-height:44px; }
  .need { border-top:1px solid #34343a; }
  .need summary { display:flex; gap:10px; align-items:baseline; }
  .need-ask { flex:1; min-width:0; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
  .need-age { white-space:nowrap; color:#e5c16a; font-size:12px; }
  .need p { white-space:pre-wrap; overflow-wrap:anywhere; }
  .panel-box > summary { padding:8px 10px; }
  .connection-note { color:#e5c16a; }
  @media (max-width:540px) {
    .jobs-detail dl { grid-template-columns:1fr; gap:1px 0; }
    .jobs-detail dt { margin-top:9px; }
  }
`;

async function mountOperations(conn, root) {
  root.append(el('style', { textContent: STYLE }));
  const jobs = new Map();
  const detailsLoaded = new Set();
  const panels = new Map();
  let text = '';
  const stateSel = new Set();
  let typeSel = '';
  const hashJobId = () => {
    const m = /^#\/job\/(\d+)$/.exec(location.hash);
    return m ? Number(m[1]) : null;
  };
  let openId = hashJobId();
  let subscribed = false;
  let connectionError = '';
  let watchError = '';
  let needs = [];
  let lastDetailSig = null;
  let shownJob = null;
  const ctlDraft = { send_triage: '', instruct: '' };
  let ctlBusy = false;
  const search = el('input', {
    id: 'jobs-search', type: 'search', placeholder: 'Search job ID / goal / type…', ariaLabel: 'Search jobs',
    autocomplete: 'off', spellcheck: false,
  });
  search.addEventListener('input', () => { text = search.value.trim().toLowerCase(); render(); });

  const typeFx = el('select', { id: 'jobs-type', ariaLabel: 'Job type' });
  typeFx.addEventListener('change', () => { typeSel = typeFx.value; render(); });

  const chips = el('div', { className: 'jobs-chip-row', style: 'display:flex;flex-wrap:wrap;gap:6px;' });
  const count = el('span', { id: 'jobs-count' });
  const bar = el('div', { id: 'jobs-bar' }, [search, typeFx, chips, count]);
  const needsRegion = el('div', { className: 'jobs-panels' });
  const panelsRegion = el('div', { className: 'jobs-panels', style: 'display:none' });

  const list = el('div', { className: 'jobs-list' });
  const detail = el('div', { className: 'jobs-detail', style: 'display:none' });
  detail.dataset.scroll = 'detail';
  root.append(bar, needsRegion, list, panelsRegion, detail);
  const matches = (j) => {
    if (stateSel.size && !stateSel.has(j.status)) return false;
    if (typeSel && j.type !== typeSel) return false;
    if (text) {
      const hay = `${j.id} ${j.type || ''} ${j.status || ''} ${j.priority || ''} ${j.model || ''} ${j.remediation || ''} ${j.completion || ''}`.toLowerCase();
      if (!hay.includes(text)) return false;
    }
    return true;
  };
  const lastTouch = (j) => j.resolved_at || j.last_heartbeat || j.claimed_at || j.created_at || 0;
  const depsOf = (j) => (j.depends_on ?? []).map((d) => d.id);
  const dependentsOf = (id) =>
    [...jobs.values()].filter((j) => depsOf(j).includes(id)).map((j) => j.id);
  const stateDot = (s) => el('span', { textContent: '●', style: `color:${STATE_COLOR[s] || '#9a9a9a'}` });
  let watching = null;
  const watch = (id) => {
    if (id === watching) return;
    watching = id;
    conn.send({ op: 'watch', job_id: id }).catch(() => { watchError = 'Could not load job details. Reconnect to retry.'; render(); });
  };
  const close = () => { location.hash = '#/queue'; };
  window.addEventListener('hashchange', () => {
    const next = hashJobId();
    if (next !== openId) detailsLoaded.delete(next);
    openId = next;
    watchError = '';
    watch(openId);
    render();
  });
  const depLink = (id) => el('a', {
    className: 'dep-link', href: `#/job/${id}`,
    textContent: `#${id} ${jobs.get(id)?.type || ''}`.trim(),
  });
  const renderChips = () => {
    const counts = {};
    for (const j of jobs.values()) if (!j.terminal) counts[j.status] = (counts[j.status] || 0) + 1;
    chips.replaceChildren();
    for (const s of Object.keys(STATE_ORDER)) {
      if (!counts[s]) continue;
      const c = el('button', { type: 'button', ariaPressed: String(stateSel.has(s)), className: 'jobs-chip' + (stateSel.has(s) ? ' active' : '') }, [
        stateDot(s), ` ${STATE_LABEL[s] || s}`, el('span', { className: 'ct', textContent: String(counts[s]) }),
      ]);
      c.addEventListener('click', () => {
        if (stateSel.has(s)) stateSel.delete(s); else stateSel.add(s);
        render();
      });
      chips.append(c);
    }
  };

  const renderTypeOptions = () => {
    const types = [...new Set([...jobs.values()].map((j) => j.type).filter(Boolean))].sort();
    if (!types.includes(typeSel)) typeSel = '';
    typeFx.replaceChildren(el('option', { value: '', textContent: 'all types' }));
    for (const t of types) typeFx.append(el('option', { value: t, textContent: t, selected: t === typeSel }));
    typeFx.value = typeSel;
  };

  const renderList = () => {
    const rows = [...jobs.values()].filter(j => !j.terminal).filter(matches).sort((a, b) => {
      const sa = STATE_ORDER[a.status] ?? 9, sb = STATE_ORDER[b.status] ?? 9;
      return sa !== sb ? sa - sb : b.id - a.id;
    });
    count.textContent = `${rows.length} active jobs`;
    list.replaceChildren();
    if (!rows.length) { list.append(el('div', { className: 'jobs-empty', textContent: subscribed ? (text || typeSel || stateSel.size ? 'No jobs match. Clear the filters to see all work.' : 'No active jobs. Open History for finished work.') : 'Loading jobs…' })); return; }
    let group = null;
    for (const j of rows) {
      if (j.status !== group) {
        group = j.status;
        list.append(el('h2', { className: 'jobs-group', textContent: STATE_LABEL[group] || group }));
      }
      const verdictCls = typeof j.verdict === 'string' && j.verdict.startsWith('rejected') ? 'verdict-rejected'
        : j.verdict === 'accepted' ? 'verdict-accepted' : 'mono-dim';
      const card = el('a', { className: 'jobs-card', href: `#/job/${j.id}` }, [
        el('div', { className: 'main' }, [
          el('div', { className: 'head' }, [
            el('span', { className: 'jid', textContent: `#${j.id}` }),
            el('span', { className: 'ty', textContent: j.type || '' }),
            el('span', { className: 'st', style: `color:${STATE_COLOR[j.status] || '#e6e6e6'}`, textContent: STATE_LABEL[j.status] || j.status || '' }),
            j.remediation === 'unremediated'
              ? el('span', { style: 'color:#e0584e;font-weight:600;font-size:11px', textContent: '⚠ unremediated' })
              : null,
          ]),
          j.completion ? el('div', { className: 'completion', textContent: `Goal: ${j.completion}` }) : null,
        ]),
        el('div', { className: 'side' }, [
          el('div', { textContent: j.resolved_at ? 'Finished' : j.last_heartbeat ? 'Contact' : j.claimed_at ? 'Claimed' : 'Created' }),
          el('div', { textContent: fmtAge(lastTouch(j)) }),
          typeof j.verdict === 'string' ? el('div', { className: verdictCls, textContent: j.verdict.length > 22 ? j.verdict.slice(0, 21) + '…' : j.verdict }) : null,
        ]),
      ]);
      list.append(card);
    }
  };
  const row = (dl, label, value) => {
    if (value == null || value === '') return;
    dl.append(el('dt', { textContent: label }), el('dd', { textContent: String(value) }));
  };
  const statusOf = (id, edges) => edges?.find((e) => e.id === id)?.status || jobs.get(id)?.status;
  const statusLabel = (id, edges) => {
    const status = statusOf(id, edges);
    return status ? STATE_LABEL[status] || status : 'Ended';
  };
  const workerText = (j) => {
    if (j.status === 'verifying') return 'The worker has exited; its result is being checked.';
    if (j.status !== 'claimed') return null;
    if (!j.last_heartbeat) return 'No heartbeat recorded yet.';
    const seen = fmtAge(j.last_heartbeat);
    if (connectionError) return `Worker process last seen ${seen}.`;
    const age = secondsSince(j.last_heartbeat);
    if (age <= HEARTBEAT_FRESH) return `Worker process seen running ${seen}. This shows a process, not progress.`;
    if (age <= HEARTBEAT_LOST) return `Worker process not seen recently (last ${seen}); the dispatcher may be slow or restarting.`;
    return `Worker process not verified: last seen ${seen}. The dispatcher is probably not working normally.`;
  };
  const dispatcherSeen = () => [...jobs.values()].some((o) => o.status === 'claimed' && o.last_heartbeat && secondsSince(o.last_heartbeat) <= HEARTBEAT_FRESH);
  const sentence = (text) => `${text[0].toUpperCase()}${text.slice(1)}.`;
  const waitText = (j, edges) => {
    if (j.terminal) return 'Nothing: this job has ended.';
    const held = (j.depends_on || []).filter((d) => {
      const status = statusOf(d.id, edges);
      return status && !(d.kind === 'hard' ? ['resolved'] : ['resolved', 'dropped', 'aborted', 'radioactive']).includes(status);
    }).map((d) => `#${d.id} (${statusLabel(d.id, edges)})`);
    const dependency = held.length > 3 ? `${held.length} jobs it depends on` : held.length ? `job ${held.join(', ')}` : 'a job it depends on';
    if (!detailsLoaded.has(j.id)) return connectionError ? null : 'Loading…';
    if (!j.wait) {
      if (j.status === 'blocked') return sentence(dependency);
      return j.status === 'deferred' ? 'The exact waiting reason is not available in this view.' : null;
    }
    if (j.wait.state === 'none') return 'No wait recorded in the queue. GPU waits are not covered.';
    if (j.wait.state !== 'waiting') return 'Unknown: a wait record could not be read.';
    const others = j.wait.kinds.filter((k) => k !== 'timer');
    const what = others.map((k) => k === 'dependency' ? dependency : WAIT_LABEL[k] || 'something this page cannot name').join(', ') || 'a timer';
    return [
      sentence(what),
      j.wait.since ? `Waiting since ${fmtAge(j.wait.since)}.` : null,
      others.length && j.wait.kinds.includes('timer') ? 'A timer also wakes it.' : null,
      !connectionError && !dispatcherSeen() && others.some((k) => k === 'ram' || k === 'admission') ? 'This is as last recorded; the dispatcher was not seen recently.' : null,
    ].filter(Boolean).join(' ');
  };
  const gpuText = (j) => {
    if (j.status !== 'claimed' || !detailsLoaded.has(j.id)) return null;
    const newest = [
      ...(j.instructs || []).map((i) => ({ text: i.preview, at: i.created_at })),
      ...(j.log || []).filter((e) => e.kind === 'message').map((e) => ({ text: e.content, at: e.created_at })),
    ].map((n) => ({ at: n.at, said: GPU_NOTICE.exec(n.text || '')?.[1] }))
      .filter((n) => n.said && n.at >= (j.claimed_at || 0)).sort((a, b) => a.at - b.at).pop();
    if (!newest) return null;
    const age = fmtAge(newest.at);
    if (newest.said === 'admitted to') return `The last reported GPU wait ended ${age}.`;
    return connectionError || secondsSince(newest.at) < GPU_NOTICE_REPEATS
      ? `A GPU wait was reported ${age}. Whether it continues is unknown.`
      : `The last GPU wait notice was ${age} and is no longer repeated: the wait is over, or its reporter is down.`;
  };
  const neighbours = (j, edges) => {
    const related = (relation) => edges.filter((e) => e.relation === relation).map((e) => e.id);
    const loaded = [...jobs.values()];
    const groups = [
      ['Parent', j.enqueued_by?.kind === 'worker' ? [j.enqueued_by.job] : []],
      ['Depends on', depsOf(j)],
      [edges ? 'Dependents' : 'Dependents in this view', edges ? related('dependent') : dependentsOf(j.id)],
      [edges ? 'Children' : 'Children in this view', edges ? related('child')
        : loaded.filter((c) => c.enqueued_by?.kind === 'worker' && c.enqueued_by.job === j.id).map((c) => c.id)],
    ].filter(([, ids]) => ids.length);
    if (!groups.length) return null;
    const box = el('div', { className: 'job-neighbours' }, groups.map(([label, ids]) => el('div', { className: 'links' }, [
      el('span', { className: 'label', textContent: label }),
      ...ids.map((id) => {
        const link = depLink(id);
        link.append(` · ${statusLabel(id, edges)}`);
        return link;
      }),
    ])));
    if (edges && j.edges_truncated) box.append(el('p', { className: 'label', textContent: `Only ${edges.length} related jobs are listed.` }));
    box.dataset.scroll = 'neighbours';
    return box;
  };
  const renderLogContent = (e) => {
    if (e.kind === 'image' && /^data:image\//i.test(e.content || '')) {
      return el('img', { className: 'log-img', src: e.content, loading: 'lazy', alt: 'log image' });
    }
    if (e.kind === 'svg' && typeof e.content === 'string' && e.content) {
      const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(e.content);
      return el('img', { className: 'log-img', src, loading: 'lazy', alt: 'log svg' });
    }
    return el('p', { className: 'log-text', textContent: e.content || '' });
  };
  const renderLogEntry = (e) => el('div', { className: 'log-entry' }, [
    el('div', { className: 'log-meta' }, [
      el('span', { textContent: fmtAge(e.created_at), title: fmtAbs(e.created_at) }),
      e.kind && e.kind !== 'text' ? el('span', { className: 'log-kind', textContent: e.kind }) : null,
    ]),
    renderLogContent(e),
  ]);
  const renderInstruct = (i) => el('div', { className: 'log-entry' }, [
    el('div', { className: 'log-meta' }, [
      el('span', { textContent: i.marker }),
      el('span', { className: i.state === 'UNDRAINED' ? 'inbox-undrained' : 'log-kind', textContent: i.state }),
      el('span', { textContent: `sent ${fmtAge(i.created_at)}`, title: fmtAbs(i.created_at) }),
      i.delivered_at ? el('span', { textContent: `delivered ${fmtAge(i.delivered_at)}`, title: fmtAbs(i.delivered_at) }) : null,
    ]),
    el('p', { className: 'log-text', textContent: i.preview || '' }),
  ]);
  const controlBox = (j, op, label, placeholder, buttonText) => {
    const status = el('span', { className: 'ctl-status' });
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const ta = el('textarea', { placeholder, ariaLabel: label, value: ctlDraft[op] || '', spellcheck: true });
    ta.addEventListener('input', () => { ctlDraft[op] = ta.value; });
    const btn = el('button', { textContent: buttonText });
    const submit = async () => {
      const text = ta.value.trim();
      if (!text) { status.textContent = 'nothing to send'; status.className = 'ctl-status err'; return; }
      btn.disabled = true; ctlBusy = true; status.textContent = 'sending…'; status.className = 'ctl-status';
      try {
        await conn.send({ op, job_id: j.id, text });
        status.textContent = 'sent ✓'; status.className = 'ctl-status ok';
        ta.value = ''; ctlDraft[op] = '';
      } catch (e) {
        status.textContent = `error: ${e && e.message ? e.message : e}`; status.className = 'ctl-status err';
      } finally { btn.disabled = false; ctlBusy = false; }
    };
    btn.addEventListener('click', submit);
    return el('div', { className: 'ctl-box' }, [
      el('div', { className: 'label', textContent: label }),
      ta,
      el('div', { className: 'actions' }, [btn, status]),
    ]);
  };

  const renderDetail = (j) => {
    const expanded = shownJob === j.id
      ? new Set([...detail.querySelectorAll('details[open]')].map(e => e.dataset.section)) : new Set();
    if (shownJob !== j.id) { ctlDraft.send_triage = ''; ctlDraft.instruct = ''; shownJob = j.id; }
    const section = (title, content, id = title) => {
      const d = el('details', { className: 'job-section', open: expanded.has(id) }, [el('summary', { textContent: title }), content]);
      d.dataset.section = id;
      return d;
    };
    const back = el('button', { className: 'primary', textContent: '‹ Queue', onclick: close });
    const pending = connectionError ? 'Full details were not loaded before the connection ended.' : 'Loading full details…';
    const logs = Array.isArray(j.log) ? j.log : [];
    const latest = [...logs].reverse().find(e => !['message', 'image', 'svg'].includes(e.kind) && e.content);
    const request = needs.find(n => n.ids.includes(j.id));
    const overview = el('section', { className: 'job-overview', ariaLabel: 'Job summary' });
    overview.append(el('p', { className: 'state', style: `color:${STATE_COLOR[j.status] || '#e6e6e6'}`, textContent: STATE_LABEL[j.status] || j.status }));
    overview.append(el('p', { className: 'job-time', textContent: [
      j.claimed_at && `Latest run ${fmtAge(j.claimed_at)}`,
      j.resolved_at && `Finished ${fmtAge(j.resolved_at)}`,
    ].filter(Boolean).join(' · ') }));
    const note = (text) => { if (text) overview.append(el('p', { textContent: text })); };
    note(workerText(j));
    const brief = (label, text) => overview.append(el('div', {}, [
      el('div', { className: 'label', textContent: label }),
      el('p', { className: 'brief', textContent: preview(text) }),
    ]));
    brief('Task', j.prompt?.trim().split(/\r?\n/)[0].replace(/^#+\s*/, '') || j.completion || j.type || 'No task recorded');
    const edges = detailsLoaded.has(j.id) && Array.isArray(j.edges) ? j.edges : null;
    const waiting = waitText(j, edges);
    if (waiting) brief(connectionError ? 'Waiting on, before the connection ended' : 'Waiting on', waiting);
    note(gpuText(j));
    const related = neighbours(j, edges);
    if (related) overview.append(related);
    if (request) brief(`Needs you · ${request.age}`, request.ask);
    if (j.verdict) brief('Acceptance check', j.verdict);
    brief(j.terminal ? 'Outcome' : 'Last report', j.result || (!detailsLoaded.has(j.id) ? pending : j.terminal ? 'No result recorded.' : 'No result reported yet.'));
    if (latest) brief(`Latest update · ${fmtAge(latest.created_at)}`, latest.content);
    else if (!j.terminal && detailsLoaded.has(j.id)) brief('Latest update', 'No progress update recorded.');
    const dl = el('dl');
    for (const [label, value] of [['Type', j.type], ['Priority', j.priority], ['Model', j.model], ['Goal', j.completion], ['Remediation', j.remediation], ['Fix', j.remediation_fix], ['Requeue', j.remediation_requeue], ['Remediated by', j.remediated_by], ['Origin', j.fork_source || 'fresh'], ['Enqueued by', j.enqueued_by?.kind || 'unknown'], ['Tokens', j.tokens_spent?.toLocaleString()], ['Claimed by', j.claimed_by], ['Session', j.session_id]]) row(dl, label, value);
    for (const [label, key] of [['Created', 'created_at'], ['Claimed', 'claimed_at'], ['Heartbeat', 'last_heartbeat'], ['Resolved', 'resolved_at']]) {
      if (j[key]) row(dl, label, `${fmtAbs(j[key])} (${fmtAge(j[key])})`);
    }
    const sections = [el('div', { className: 'bar' }, [back, el('h2', { textContent: `Job #${j.id}` })]), overview];
    if (connectionError || watchError) sections.push(el('p', { className: 'connection-note', textContent: connectionError || watchError }));
    if (!detailsLoaded.has(j.id)) sections.push(el('p', { role: 'status', textContent: pending }));
    if (j.result) sections.push(section('Full result', el('p', { className: 'log-text', textContent: j.result })));
    if (latest || logs.length) sections.push(section(`Activity (${logs.length})`, el('div', { className: 'log-list' }, [...logs].reverse().map(renderLogEntry)), 'activity'));
    if ('prompt' in j) sections.push(section('Task details', el('p', { className: 'log-text', textContent: j.prompt || 'No task text recorded.' })));
    sections.push(section('Metadata', dl));
    const inbox = Array.isArray(j.instructs) ? j.instructs : [];
    if (inbox.length) sections.push(section(`Worker inbox (${inbox.length})`, el('div', { className: 'log-list' }, inbox.map(renderInstruct)), 'inbox'));
    const controls = el('div', {}, controlBox(j, 'send_triage', 'Send a message to the triage queue', 'A note about this job…', 'Send to triage'));
    if (j.status === 'claimed') controls.append(controlBox(j, 'instruct', 'Instruct the running worker', 'An instruction for the worker…', 'Instruct worker'));
    sections.push(section('Send a message', controls));
    detail.replaceChildren(...sections);
  };
  const renderPanelBody = (p) => {
    if (p.error && !p.html) return el('div', { className: 'panel-err', textContent: p.error });
    const frame = el('iframe', { className: 'panel-frame', loading: 'lazy', title: p.name });
    frame.setAttribute('sandbox', 'allow-same-origin');
    const shell = getComputedStyle(document.body);
    frame.srcdoc = `<style>:root{color-scheme:dark}body{margin:0;padding:2px;font-family:${shell.fontFamily};`
      + `font-size:${shell.fontSize};line-height:${shell.lineHeight};color:${shell.color};background:${shell.backgroundColor}}</style>`
      + (p.html || '');
    const fit = () => {
      try {
        const h = frame.contentWindow.document.body.scrollHeight;
        if (h) frame.style.height = Math.min(h + 4, 640) + 'px';
      } catch {}
    };
    frame.addEventListener('load', () => {
      fit();
      try { frame.contentWindow.document.addEventListener('toggle', fit, true); } catch {}
    });
    return frame;
  };
  const readNeeds = (p) => {
    const doc = new DOMParser().parseFromString(p.html || '', 'text/html');
    const list = doc.body.firstElementChild;
    if (doc.body.children.length !== 1 || list?.tagName !== 'OL' || [...doc.body.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return null;
    if ([...list.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return null;
    const entries = [];
    for (const li of list.children) {
      const paragraphs = [...li.children].filter(p => p.tagName === 'P');
      if (li.tagName !== 'LI' || li.children.length !== paragraphs.length + 1 || li.lastElementChild.tagName !== 'SMALL') return null;
      if ([...li.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return null;
      const ids = paragraphs.flatMap(p => [...p.textContent.matchAll(/\(job (\d+)\)/g)].map(m => Number(m[1])));
      const metadata = li.lastElementChild.textContent;
      const ask = paragraphs.length ? paragraphs.map(p => p.textContent.replace(/\(job \d+\)/g, '').trim()).join(' ') : metadata;
      const age = metadata.match(/\b\d+[smhd] ago\b/)?.[0] || 'Age unavailable';
      if (!ask || (paragraphs.length && !ids.length)) return null;
      entries.push({ ask, age, ids, headset: /headset|controller|\bworn\b/i.test(li.textContent) });
    }
    return entries;
  };
  const renderNeeds = (p) => {
    const body = el('div', { className: 'needs-groups' });
    const groups = [
      ['Headset checks', needs.filter(n => n.headset)],
      ['Other requests', needs.filter(n => !n.headset)],
    ];
    for (const [name, entries] of groups) {
      if (!entries.length) continue;
      const group = el('details', {}, el('summary', { textContent: `${name} (${entries.length})` }));
      group.dataset.panelSection = name;
      for (const n of entries) {
        const request = el('details', { className: 'need' }, [
          el('summary', {}, [el('span', { className: 'need-ask', textContent: n.ask }), el('span', { className: 'need-age', textContent: n.age })]),
          el('p', { textContent: n.ask }),
          el('div', { className: 'links' }, n.ids.map(depLink)),
        ]);
        request.dataset.panelSection = n.ids.join(',') || n.ask;
        group.append(request);
      }
      body.append(group);
    }
    if (!needs.length) body.append(renderPanelBody(p));
    if (p.error && needs.length) body.prepend(el('p', { className: 'panel-err', textContent: `Requests may be stale: ${p.error}` }));
    return el('section', { className: 'panel-box' }, [el('div', { className: 'panel-head', textContent: `Needs you · ${needs.length} items` }), body]);
  };
  const renderPanel = (p) => {
    const panel = el('details', { className: 'panel-box' }, [
      el('summary', { textContent: `${p.name} · ${p.ran_at ? fmtAge(p.ran_at) : 'pending'}${p.error ? ' · error' : ''}` }),
      renderPanelBody(p),
    ]);
    panel.dataset.panelSection = p.name;
    return panel;
  };
  const applyPanelVisibility = () => {
    panelsRegion.style.display = needsRegion.style.display = openId == null ? '' : 'none';
  };
  const renderPanels = () => {
    const expanded = new Set([...root.querySelectorAll('[data-panel-section][open]')].map(e => e.dataset.panelSection));
    const requestPanel = [...panels.values()].find(p => p.name.toLowerCase() === 'needs you');
    const parsed = requestPanel ? readNeeds(requestPanel) : null;
    needs = parsed || [];
    needsRegion.replaceChildren(...(requestPanel ? [parsed ? renderNeeds(requestPanel) : renderPanel(requestPanel)] : []));
    panelsRegion.replaceChildren(...[...panels.values()].filter(p => p !== requestPanel).map(renderPanel));
    for (const d of root.querySelectorAll('[data-panel-section]')) d.open = expanded.has(d.dataset.panelSection);
    lastDetailSig = null;
    render();
  };
  const render = () => {
    renderChips();
    renderTypeOptions();
    if (openId != null && jobs.has(openId)) {
      bar.style.display = list.style.display = 'none';
      detail.style.display = '';
      const j = jobs.get(openId);
      const sig = JSON.stringify([j, detailsLoaded.has(j.id), needs, connectionError, watchError, Math.floor(Date.now() / 30000), dispatcherSeen(), [...jobs.values()].map(c => [c.id, c.status, c.depends_on, c.enqueued_by])]);
      const typing = detail.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA';
      if (sig !== lastDetailSig && !typing && !ctlBusy) {
        const showing = lastDetailSig != null && shownJob === j.id;
        const saved = showing ? captureScroll(scrollers(detail)) : new Map();
        renderDetail(j);
        restoreScroll(scrollers(detail), saved);
        lastDetailSig = sig;
      }
    } else if (openId != null) {
      lastDetailSig = null;
      bar.style.display = list.style.display = 'none';
      detail.style.display = '';
      detail.replaceChildren(el('div', { className: 'bar' }, [el('button', { textContent: '‹ Queue', onclick: close }), el('h2', { textContent: `Job #${openId}` })]),
        el('p', { role: 'status', textContent: connectionError || watchError || 'Waiting for job details. If this persists, check the job ID or reconnect.' }));
    } else {
      lastDetailSig = null;
      detail.style.display = 'none';
      bar.style.display = ''; list.style.display = '';
      renderList();
    }
    applyPanelVisibility();
  };
  render();
  const ticker = setInterval(render, 30000);

  try {
    await conn.subscribe('jobs', (msg) => {
      if (msg.jobs) { subscribed = true; jobs.clear(); for (const j of msg.jobs) jobs.set(j.id, j); render(); watch(openId); }
      else if (msg.job_delta) { jobs.set(msg.job_delta.id, { ...jobs.get(msg.job_delta.id), ...msg.job_delta }); render(); watch(openId); }
      else if (msg.job_detail) { detailsLoaded.add(msg.job_detail.id); watchError = ''; jobs.set(msg.job_detail.id, msg.job_detail); render(); watch(openId); }
      else if (msg.panels) { panels.clear(); for (const p of msg.panels) panels.set(p.name, p); renderPanels(); }
      else if (msg.panel_delta) { panels.set(msg.panel_delta.name, msg.panel_delta); renderPanels(); }
      else if (msg.panel_removed) { panels.delete(msg.panel_removed); renderPanels(); }
    });
  } catch (e) {
    clearInterval(ticker);
    connectionError = 'Connection ended. Reload to reconnect; displayed data may be stale.';
    render();
    root.append(el('p', { role: 'alert', className: 'connection-note', textContent: connectionError }));
  }
}

export const VERDICTS = {
  accepted: ['✓', 'Accepted', '--good'],
  failed: ['×', 'Failed', '--critical'],
  dropped: ['◆', 'Dropped', '--serious'],
  cancelled: ['⊘', 'Cancelled', '--warning'],
  running: ['▶', 'Running', '--neutral'],
  unknown: ['?', 'Unknown', '--neutral'],
};

export function packLanes(rows, start, end, now) {
  const running = rows.filter(j => j.claimed != null && j.claimed < end && (j.ended ?? now) > j.claimed && (j.ended ?? now) > start)
    .map(j => ({ ...j, finish: Math.max(j.claimed, j.ended ?? now) }))
    .sort((a, b) => a.claimed - b.claimed || a.id - b.id);
  const lanes = [];
  for (const j of running) {
    let lane = lanes.findIndex(until => until <= j.claimed);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = j.finish;
    j.lane = lane;
  }
  return { jobs: running, count: lanes.length };
}

export function barGeometry(j, start, end, width) {
  const x = time => Math.max(0, Math.min(width, (time - start) / (end - start) * width));
  return { x: x(j.claimed), width: x(j.finish) - x(j.claimed), waitX: x(j.enqueued), waitWidth: x(j.claimed) - x(j.enqueued) };
}

const TIMELINE_STYLE = `
.tl { --surface:#1a1a19; --ink:#ffffff; --secondary:#c3c2b7; --grid:#2c2c2a;
  --good:#0ca30c; --critical:#d03b3b; --serious:#ec835a; --warning:#fab219; --neutral:#898781;
  background:var(--surface); color:var(--ink);
  border-radius:12px; padding:24px; position:relative; min-width:0; }
.tl .controls,.tl .legend { display:flex; flex-wrap:wrap; align-items:center; gap:10px; margin:18px 0; }
.tl button,.tl input,.tl select { background:var(--surface); color:var(--ink); border:1px solid var(--grid);
  border-radius:6px; padding:7px 10px; font:inherit; min-height:36px; }
.tl button { cursor:pointer; }
.tl button:focus-visible,.tl input:focus-visible,.tl select:focus-visible { outline:2px solid var(--ink); outline-offset:2px; }
.tl .legend span { display:inline-flex; align-items:center; gap:7px; color:var(--secondary); }
.tl .swatch { display:inline-block; width:20px; height:10px; border-radius:0 4px 4px 0; }
.tl .plot { width:100%; display:block; touch-action:pan-y; user-select:none; }
.tl svg text { fill:var(--secondary); font-size:12px; font-variant-numeric:tabular-nums; }
.tl .run { stroke:var(--surface); stroke-width:2; }
.tl .job:focus { outline:none; }
.tl .job:focus .run,.tl .job:hover .run { stroke:var(--ink); }
.tl .tip { position:fixed; z-index:20; pointer-events:none; background:var(--surface); color:var(--ink);
 border:1px solid var(--grid); border-radius:8px; padding:12px 16px; box-shadow:0 6px 24px #0003;
 max-width:min(370px,90vw); white-space:pre-line; }
.tl .metric { font-size:44px; line-height:1.1; font-weight:600; letter-spacing:-1px; }
.tl .headline { display:flex; gap:30px; align-items:baseline; margin:26px 0 8px; }
.tl .headline span { color:var(--secondary); }
.tl .summary { margin-bottom:12px; color:var(--secondary); }
.tl .table-scroll { overflow:auto; max-height:420px; margin-top:12px; }
.tl table { border-collapse:collapse; width:100%; font-size:12px; font-variant-numeric:tabular-nums; }
.tl th,.tl td { padding:8px; text-align:left; border-bottom:1px solid var(--grid); white-space:nowrap; }
.tl th { position:sticky; top:0; background:var(--surface); }
.tl summary { cursor:pointer; }
.tl .loading { opacity:.5; }
.tl .texture { display:none; }
.tl[data-texture=true] .texture { display:block; }
.tl .notice { color:var(--secondary); min-height:22px; }
@media print, (forced-colors:active) { .tl .texture { display:block; } .tl .run { fill:Canvas; stroke:CanvasText; } }
@media(max-width:650px) { .tl { padding:14px; } .tl .controls { gap:6px; } }
`;

const svgEl = (tag, attrs = {}, text) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text != null) node.textContent = text;
  return node;
};
const stamp = t => t == null ? 'Not recorded' : new Date(t * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
const mb = n => n == null ? 'Not recorded' : `${n.toLocaleString()} MB`;
const verdict = j => VERDICTS[j.verdict] ?? VERDICTS.unknown;
const rowDetails = j => {
  const [icon, label] = verdict(j);
  return `#${j.id} · ${j.issue || 'No issue'}\n${j.class} · ${icon} ${label}\nEnqueued ${stamp(j.enqueued)}\nClaimed ${stamp(j.claimed)}\nEnd ${j.end_kind === 'live' ? 'Still running' : stamp(j.ended)}${j.end_kind === 'estimated' ? ' (estimated)' : ''}\nRAM cap: ${mb(j.ram_cap_mb)}\nRAM peak: ${mb(j.ram_peak_mb)}\nReservation: ${mb(j.ram_reserved_mb)}`;
};

export function createTimeline(conn, root) {
  const now = () => Math.floor(Date.now() / 1000);
  let range = { start: now() - 86400, end: now() };
  let snapshot = null;
  let live = true;
  let drag = null;
  let width = 1000;
  const section = el('section', { className: 'tl' });
  section.dataset.texture = 'false';
  const from = el('input', { type: 'datetime-local', ariaLabel: 'Start (UTC)' });
  const to = el('input', { type: 'datetime-local', ariaLabel: 'End (UTC)' });
  const dateValue = t => new Date(t * 1000).toISOString().slice(0, 16);
  const preset = el('select', { ariaLabel: 'Time range' }, [
    el('option', { value: '86400', textContent: 'Last 24 hours' }),
    el('option', { value: '604800', textContent: 'Last 7 days' }),
    el('option', { value: 'custom', textContent: 'Custom range' }),
  ]);
  const notice = el('div', { className: 'notice', role: 'status' });
  const button = (text, fn) => el('button', { type: 'button', textContent: text, onclick: fn });
  const request = async next => {
    if (!Number.isFinite(next.start) || !Number.isFinite(next.end) || next.start < 0 || next.end <= next.start || next.end - next.start > 31 * 86400) {
      notice.textContent = 'Choose a range from 1 minute to 31 days.';
      return;
    }
    range = { start: Math.floor(next.start), end: Math.floor(next.end) };
    from.value = dateValue(range.start); to.value = dateValue(range.end);
    preset.value = live && [86400, 604800].includes(range.end - range.start) ? String(range.end - range.start) : 'custom';
    plot.classList.add('loading');
    notice.textContent = 'Loading history…';
    try { await conn.send({ op: 'history_range', ...range }); }
    catch { notice.textContent = 'History could not load. Reconnect to retry.'; }
  };
  const pan = amount => { live = false; request({ start: range.start + amount, end: range.end + amount }); };
  const zoom = factor => {
    live = false;
    const span = Math.max(60, Math.min(31 * 86400, (range.end - range.start) * factor));
    const middle = (range.start + range.end) / 2;
    request({ start: Math.max(0, middle - span / 2), end: middle + span / 2 });
  };
  preset.onchange = () => {
    if (preset.value === 'custom') { live = false; from.focus(); return; }
    live = true; request({ start: now() - Number(preset.value), end: now() });
  };
  const apply = () => { live = false; request({ start: Date.parse(from.value + 'Z') / 1000, end: Date.parse(to.value + 'Z') / 1000 }); };
  const texture = button('Texture', () => {
    section.dataset.texture = section.dataset.texture !== 'true' ? 'true' : 'false';
    texture.setAttribute('aria-pressed', section.dataset.texture);
  });
  texture.setAttribute('aria-pressed', 'false');
  const controls = el('div', { className: 'controls' }, [preset,
    el('label', {}, ['From (UTC) ', from]), el('label', {}, ['to ', to]), button('Apply', apply),
    button('← Earlier', () => pan(-(range.end - range.start) / 2)),
    button('Later →', () => pan((range.end - range.start) / 2)),
    button('Zoom in', () => zoom(.5)), button('Zoom out', () => zoom(2)), texture,
  ]);
  const count = el('strong', { className: 'metric', textContent: '—' });
  const metrics = el('div', { className: 'headline' }, [count, el('span', { textContent: 'peak concurrent jobs' })]);
  const summary = el('div', { className: 'summary' });
  const legend = el('div', { className: 'legend', ariaLabel: 'Verdicts' });
  for (const [icon, label, color] of Object.values(VERDICTS)) {
    legend.append(el('span', {}, [el('i', { className: 'swatch', style: `background:var(${color})` }), `${icon} ${label}`]));
  }
  legend.append(el('span', { textContent: '─ Queue wait (faint) · ◇ Estimated endpoint' }));
  const plot = svgEl('svg', { class: 'plot', role: 'group', 'aria-label': 'Job execution lanes. Drag to pan; use the zoom buttons to change scale.' });
  const tip = el('div', { className: 'tip', role: 'tooltip', hidden: true });
  const table = el('table');
  const tableSummary = el('summary', { textContent: 'Data table' });
  const tableDetails = el('details', {}, [tableSummary, el('div', { className: 'table-scroll' }, table)]);
  section.append(el('style', { textContent: TIMELINE_STYLE }), controls, metrics, summary, legend, notice, plot, tableDetails, tip);
  root.append(section);
  from.value = dateValue(range.start); to.value = dateValue(range.end);
  const hideTip = () => { tip.hidden = true; };
  const showTip = (j, event, mark) => {
    tip.textContent = rowDetails(j); tip.hidden = false;
    const rect = mark.getBoundingClientRect();
    const x = event.clientX ?? rect.x;
    const y = event.clientY ?? rect.y;
    tip.style.left = Math.max(4, Math.min(x + 12, window.innerWidth - tip.offsetWidth - 8)) + 'px';
    tip.style.top = Math.max(4, Math.min(y + 16, window.innerHeight - tip.offsetHeight - 8)) + 'px';
  };
  const renderTable = rows => {
    const head = el('tr');
    for (const label of ['Job', 'Issue', 'Class', 'Verdict', 'Enqueued (UTC)', 'Claimed (UTC)', 'End (UTC)', 'RAM cap', 'RAM peak', 'Reservation']) head.append(el('th', { textContent: label, scope: 'col' }));
    const body = el('tbody');
    for (const j of rows) {
      const [icon, label] = verdict(j);
      body.append(el('tr', {}, [el('a', { href: `#/job/${j.id}`, textContent: `#${j.id}`, style: 'color:inherit' }), j.issue || '—', j.class, `${icon} ${label}`, stamp(j.enqueued), stamp(j.claimed),
        j.end_kind === 'live' ? 'Still running' : stamp(j.ended) + (j.end_kind === 'estimated' ? ' ◇ estimated' : ''), mb(j.ram_cap_mb), mb(j.ram_peak_mb), mb(j.ram_reserved_mb)]
        .map(content => el('td', {}, content))));
    }
    table.replaceChildren(el('thead', {}, head), body);
  };
  const render = () => {
    if (!snapshot) return;
    const focused = document.activeElement?.getAttribute('data-job');
    hideTip();
    const view = snapshot.range;
    const packed = packLanes(snapshot.rows, view.start, view.end, now());
    const gutter = 58, right = 18, inner = Math.max(100, width - gutter - right);
    const height = Math.max(1, packed.count) * 38 + 74;
    plot.setAttribute('viewBox', `0 0 ${width} ${height}`);
    plot.replaceChildren();
    const defs = svgEl('defs');
    for (const [i, key] of Object.keys(VERDICTS).entries()) {
      const pattern = svgEl('pattern', { id: `tl-${key}`, width: 6 + i * 2, height: 6 + i * 2, patternUnits: 'userSpaceOnUse', patternTransform: `rotate(${i % 2 ? 135 : 45})` });
      pattern.append(svgEl('line', { x1: 0, y1: 0, x2: 0, y2: 30, stroke: 'var(--ink)', 'stroke-width': 1, opacity: .6 }));
      defs.append(pattern);
    }
    plot.append(defs);
    const minStep = (view.end - view.start) / Math.max(2, Math.floor(inner / 130));
    const step = [60, 300, 900, 1800, 3600, 10800, 21600, 43200, 86400, 172800, 604800].find(n => n >= minStep) ?? 604800;
    for (let time = Math.ceil(view.start / step) * step; time <= view.end; time += step) {
      const x = gutter + (time - view.start) / (view.end - view.start) * inner;
      plot.append(svgEl('line', { x1: x, x2: x, y1: 28, y2: height - 30, stroke: 'var(--grid)' }));
      const label = new Date(time * 1000).toISOString();
      const anchor = x < gutter + 65 ? 'start' : x > gutter + inner - 65 ? 'end' : 'middle';
      plot.append(svgEl('text', { x, y: 16, 'text-anchor': anchor }, label.slice(5, 10) + ' ' + label.slice(11, 16)));
    }
    for (let lane = 0; lane < packed.count; lane++) {
      plot.append(svgEl('text', { x: 4, y: 49 + lane * 38 }, `${lane + 1}`));
    }
    const tails = svgEl('g');
    const marks = svgEl('g');
    for (const j of packed.jobs) {
      const g = barGeometry(j, view.start, view.end, inner);
      const x = gutter + g.x, y = 32 + j.lane * 38;
      const [icon, label, color] = verdict(j);
      if (g.waitWidth > 0) tails.append(svgEl('rect', { x: gutter + g.waitX, y: y + 26, width: g.waitWidth, height: 3, fill: 'var(--secondary)', opacity: .22 }));
      const mark = svgEl('g', { class: 'job', tabindex: 0, role: 'img', 'data-job': j.id, 'aria-label': rowDetails(j) });
      mark.append(svgEl('rect', { x: x - 3, y: y - 3, width: Math.max(12, g.width + 6), height: 32, fill: 'transparent' }));
      const w = Math.max(2, g.width);
      mark.append(svgEl('rect', { class: 'run', x, y, width: w, height: 22, rx: 4, fill: `var(${color})` }));
      mark.append(svgEl('rect', { class: 'texture', x, y, width: w, height: 22, rx: 4, fill: `url(#tl-${VERDICTS[j.verdict] ? j.verdict : 'unknown'})` }));
      const text = `${icon} #${j.id}`;
      if (w > text.length * 8 + 18) {
        const t = svgEl('text', { x: x + 8, y: y + 15 }, text);
        t.style.fill = j.verdict === 'failed' ? '#ffffff' : '#0b0b0b';
        mark.append(t);
      }
      if (j.end_kind === 'estimated' && j.finish <= view.end) mark.append(svgEl('text', { x: x + w, y: y + 18, 'text-anchor': 'middle' }, '◇'));
      mark.addEventListener('pointermove', event => { if (!drag) showTip(j, event, mark); });
      mark.addEventListener('pointerleave', hideTip);
      mark.addEventListener('focus', event => showTip(j, event, mark));
      mark.addEventListener('blur', hideTip);
      mark.addEventListener('click', event => showTip(j, event, mark));
      marks.append(mark);
    }
    plot.append(tails, marks);
    plot.append(svgEl('text', { x: gutter, y: height - 7 }, 'Execution lanes · wall-clock time (UTC)'));
    count.textContent = String(packed.count);
    const unclaimed = snapshot.rows.filter(j => j.claimed == null).length;
    summary.textContent = `${snapshot.rows.length.toLocaleString()} jobs · ${unclaimed} without a recorded claim`;
    tableSummary.textContent = `Data table · ${snapshot.rows.length.toLocaleString()} jobs`;
    if (tableDetails.open) renderTable(snapshot.rows);
    if (focused) plot.querySelector(`[data-job="${Number(focused)}"]`)?.focus();
  };
  tableDetails.ontoggle = () => { if (tableDetails.open && snapshot) renderTable(snapshot.rows); };
  plot.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    drag = { x: event.clientX, span: range.end - range.start, pointer: event.pointerId };
    hideTip();
  });
  plot.addEventListener('pointermove', event => {
    if (drag && Math.abs(event.clientX - drag.x) > 5) plot.setPointerCapture(drag.pointer);
  });
  plot.addEventListener('pointerup', event => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const span = drag.span;
    drag = null;
    if (Math.abs(dx) > 5) pan(-dx / Math.max(100, section.clientWidth - 124) * span);
  });
  plot.addEventListener('pointercancel', () => { drag = null; });
  section.addEventListener('keydown', event => { if (event.key === 'Escape') hideTip(); });
  const resize = new ResizeObserver(entries => {
    width = Math.max(260, entries[0].contentRect.width);
    render();
  });
  resize.observe(section);
  const tick = setInterval(() => {
    if (live) { const end = now(); request({ start: end - (range.end - range.start), end }); }
    else if (snapshot?.rows.some(j => j.end_kind === 'live')) render();
  }, 30000);
  const update = message => {
    if (message.error) { notice.textContent = message.error; plot.classList.remove('loading'); return; }
    if (!message.history) return;
    if (message.history.range.start !== range.start || message.history.range.end !== range.end) {
      if (snapshot) return;
      request(range); return;
    }
    snapshot = message.history;
    notice.textContent = snapshot.truncated ? 'First 10,000 jobs shown. Narrow the date range for complete history.' : snapshot.rows.length ? '' : 'No jobs in this window.';
    plot.classList.remove('loading'); render();
  };
  return { update, destroy: () => { clearInterval(tick); resize.disconnect(); hideTip(); }, request };
}

export default async function mount(conn, root) {
  const isOperations = () => location.hash !== '#/history';
  const operations = isOperations();
  window.addEventListener('hashchange', () => { if (isOperations() !== operations) location.reload(); });
  const nav = el('nav', { style: 'display:flex;gap:12px;margin:10px 0' });
  for (const [label, hash] of [['Queue', '#/queue'], ['History / finished', '#/history']]) {
    const link = el('a', { textContent: label, href: hash, style: 'color:inherit;padding:8px 12px' });
    nav.append(link);
  }
  root.append(nav);
  if (operations) return mountOperations(conn, root);
  const timeline = createTimeline(conn, root);
  try { await conn.subscribe('history', timeline.update); }
  catch { root.append(el('p', { textContent: 'Connection ended. Reload to reconnect.' })); }
  finally { timeline.destroy(); }
}
