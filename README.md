# botq dashboard

A live, mobile-friendly view of a botq job queue (botq runs coding agents as
queued jobs) — served not from a server but straight off the machine running the
queue, over an end-to-end-encrypted [iroh](https://iroh.computer) tunnel.

This repo (GitHub Pages, served from `docs/`) is the dashboard: a static page and
UI module, plus a small wasm iroh client that dials the dashboard endpoint by its
public key and authenticates with a shared secret. Every line of code the page runs
is served from here; the endpoint supplies only data. Everything past the page
load is encrypted to the exact node in your token:
no server, no CA, no DNS to trust (the GitHub Pages TLS is the only
classical trust root, and only for this one static page).

## Use it

1. On the machine running botq: `botq dash` (the long-lived endpoint) and
   `botq dash-token` (prints your token — it embeds the node's public key, its
   relay, and the auth secret; treat it like a password).
2. Open the Pages URL, paste the token, **Connect**. Successful connections save the token
   on this device and reconnect on reload. **Forget token** removes it.
3. On a phone: open the URL, paste, then **Add to Home Screen** for an app-like
   launcher (PWA).

The dashboard opens on the operational queue (`#/queue`), with running jobs first
and grouped requests for attention. Job links (`#/job/<id>`) show status, the task,
what the job waits on, its related jobs, the latest report and activity before
expandable details. History (`#/history`)
provides the timeline and a data table linking to individual jobs.

The page speaks the protocol in [`PROTOCOL.md`](PROTOCOL.md).
