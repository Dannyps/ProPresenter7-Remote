# PP Remote

An operator dashboard and stage confidence monitor for ProPresenter, built on
ProPresenter's official network API (version 7.9 and later).

- **Operator view:** it shows everything ProPresenter is doing, but it only
  *controls* messages, timers and which stage layout each stage screen shows.
  - Read-only: live and next slide with notes, the slide list (filter,
    thumbnails), which layers are on screen, the current look, and the playlist
    with the live item highlighted. Slides, layers, playlist items, macros and
    looks cannot be triggered from here, by design.
  - Messages: every audience message with its text fields, a live preview,
    Show/Hide, **Hide all**, and an indicator for whether a message is on screen.
    The stage message too, with recently sent ones for reuse.
  - Timers: start/pause/reset, and ✎ to edit one: its name, its type, the
    countdown length (with ±1 min), the target time, the elapsed start/end, and
    whether it overruns. The featured timer is large and turns amber, then red,
    then pulses on overrun.
  - A **lock** button blocks every command, so nothing changes by accident
    mid-service.
- **Stage view** (`?mode=stage`): fullscreen, large type. Shows current and next
  text, the featured timer, the clock and the stage message. Double-click or
  `F` for fullscreen; keeps the screen awake.
- **Settings:** where ProPresenter is, which timer to feature (the old app's
  “Pregação” clock is the default), colour thresholds and theme. It also gives
  shareable links that set up another screen the same way.
- **Demo** (`?demo=1`): a simulated ProPresenter running inside the page, for
  trying it out without one.
- **English and European Portuguese.** By default it follows the browser's
  language; change it in Settings, with the EN/PT button in the top bar, or
  with `?lang=pt` / `?lang=en`. Times use the language's conventions (24-hour
  in Portuguese). Slide text, group and timer names come from ProPresenter and
  are shown as they are.

## Running it

Needs Node 18.18 or later.

```sh
npm install
```

| What | Command | Then open |
| --- | --- | --- |
| App + mock ProPresenter (development) | `npm run dev:mock` | http://localhost:5173 |
| App against a real ProPresenter (development) | `PP_TARGET=http://192.168.1.20:50001 npm run dev` | http://localhost:5173 |
| App only (configure the host in Settings, or add `?demo=1`) | `npm run dev` | http://localhost:5173 |
| Mock ProPresenter on its own | `npm run mock -- --port 50001 [--host 0.0.0.0] [--autoplay 8] [--no-cors] [--api 22.1\|7.9]` | point the app at it |
| Tests | `npm test` | |
| Typecheck, lint, tests | `npm run check` | |
| Production build | `npm run build` (output in `dist/`) then `npm run preview` to try it | http://localhost:4173 |

The dev servers listen on the network too, so phones and tablets on the same
Wi-Fi can open the address Vite prints.

The mock speaks the format recorded from a real ProPresenter 22.1 (`--api 7.9`
switches to the older published one). It has five presentations, one of them
with an arrangement that repeats the chorus, two playlists, five timers (one
about to overrun, one counting down, one counting to a time of day, an elapsed
one and a stopped one), messages, props, macros and looks. With autoplay on it advances a slide
every 8 seconds and moves through the playlist; reaching the sermon starts the
sermon timer.

## Setting up ProPresenter

In ProPresenter, open **Settings › Network**, turn on **Network**, and note the
IP address and port. In PP Remote open **Settings**, enter them, and press
**Test connection**.

### If the browser can't reach ProPresenter

The app runs in a browser and calls ProPresenter directly. Browsers only allow
that if ProPresenter's API permits cross-origin requests (CORS), and that hasn't
been confirmed on a real machine yet. If Test connection reports a network
error while ProPresenter is clearly running, serve the app from a web server
that also forwards `/v1/` and `/version` to ProPresenter, and tick **Use this
page's own server as a proxy** in Settings. For example, with Caddy:

```
:8080 {
  root * /path/to/dist
  file_server
  reverse_proxy /v1/* 192.168.1.20:50001
  reverse_proxy /version 192.168.1.20:50001
}
```

Serve the app over **http**, not https. ProPresenter's API is plain http, and
browsers block http requests from an https page unless they go through the
proxy.

### URL parameters

Every setting can come from the URL, so a bookmark configures a screen:
`host`, `port`, `proxy=1`, `mode=stage|settings`, `timer=<name>`, `warn=<seconds>`,
`danger=<seconds>`, `theme=dark|light|auto`, `lang=en|pt|auto`, `locked=1`, `demo=1`,
`layout=auto|generic|<stage layout name>` (stage view), `center=video|<timer name>` (overrides the
Louvor layout's centre clock, which shows the "Check Sound" timer).

### Stage layouts

ProPresenter's API offers neither a render of the stage screen nor the geometry of its layouts,
so the stage view rebuilds chosen layouts by hand (`src/ui/stage-layouts/`), measured from each
layout's thumbnail. With `layout=auto` (the default) the stage view follows the layout
ProPresenter's stage screen is showing, and falls back to a generic view for layouts that haven't
been rebuilt. Rebuilt so far: **Louvor**.

## Architecture

```
src/domain/          app-owned models + the ProPresenterService contract (no transport code)
src/services/        implementations of that contract
  pro7-http/         official HTTP API: client, chunked-stream reader, DTOs, mappers, service
src/state/           store; service events -> AppState; selectors
src/ui/              plain TypeScript DOM components and views (no framework)
src/i18n/            UI text: en.ts (reference) and pt-PT.ts
src/config.ts        settings from localStorage + URL
src/main.ts          composition root: picks the service, mounts the view
mock/                simulated ProPresenter (engine, HTTP handler, Node server, in-page demo)
tests/               unit tests + integration tests of the real service against the mock
docs/openapi/        the ProPresenter 7.9 OpenAPI spec this is built from
```

**Swapping the transport.** UI and state code only know the
`ProPresenterService` interface in `src/domain/service.ts`. To talk to
ProPresenter some other way (a newer API version, the legacy websocket
protocol, a relay server), add `src/services/<name>/` implementing that
interface and choose it in `src/main.ts`. A lint rule (`npm run lint`) stops
`ui/`, `state/` and `domain/` from importing any concrete service.

**How live updates work.** After connecting, the service fetches each slice
once, then holds a single `POST /v1/status/updates` stream that multiplexes
every endpoint the app watches. Each update replaces one slice of state. If the
stream drops, or goes silent while the clock should be ticking, the service
reconnects with backoff and resyncs everything. Timers are displayed from
ProPresenter's own values and only interpolated locally between updates, so
they can't drift.

**Translations.** All UI text lives in `src/i18n/`. `en.ts` is the reference.
`pt-PT.ts` is typed against it, so a missing or extra string fails the build,
and a test checks that parameters match and that the Portuguese uses current
(AO90) spelling. ProPresenter's technical terms (Slide, Playlist, Media, Props,
Announcements, Looks, Macros, Host…) stay in English in the Portuguese UI, as
the team uses them; a test enforces that too. To add a language, copy `pt-PT.ts`, translate it, and register
it in `src/i18n/index.ts`. Errors reported by ProPresenter or the network are
shown as they come, untranslated.

## Connection log

Whenever the app talks to a ProPresenter on the network, it keeps everything
sent and received, with times: requests, commands, answers, errors and the live
update stream as it arrived. The built-in demo isn't logged, and neither are
slide thumbnails, which the browser loads by itself.

The log stays in that browser (up to 200 MB, then the oldest entries go). Use
**Settings › Connection log** to download or delete it. The file has one JSON
object per line; `src/lib/traffic-log.ts` describes them. It contains real names
and lyrics, so don't commit it.

## Still to verify against a real ProPresenter

The mock is checked against a recording of ProPresenter 22.1:
`tests/fixtures/pp22.1-shapes.json` lists the fields and types it sent, without
any content. To refresh it from a new recording, run
`npx tsx mock/extract-shapes.ts <recording>... tests/fixtures/pp22.1-shapes.json`.
A recording is a capture folder or a connection log from the app.
Recordings contain real names and lyrics, so `docs/api-capture/` is ignored by git.

The recording was read-only, so these are still educated guesses:

- How 22.1 answers commands: messages, timer start/stop/edit, stage layouts. The
  app sends 24-hour times as `is_24_hour`, the name 22.1 itself uses, and falls
  back to the 7.9 spec's `24_hour` if that is refused.
- A timer past zero: the app expects the state `overrunning` and a negative time.
- Whether thumbnail numbers follow the arrangement, as the live slide's number
  does, or the presentation's plain slide order.
- What `status/slide` says on the last slide or with the slide layer cleared.
- Whether browsers can call the API directly (CORS); see above.

22.1 has no `playlist/current`; the app follows `playlist/active`. If a host
refuses any other streamed topic, the app drops that topic and keeps the rest.
