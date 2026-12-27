# SIRIUS CAPITAL implementation report

Market Momentum Prediction and Quantitative Analysis System Using Machine Learning and Deep Learning

## Architecture at the start

The Windows launchers prepare verified resources and start one Node server. It serves English and Spanish app shells, model assets, REST data and server-sent events. The app uses TypeScript, canvas, Web Workers and ONNX Runtime Web. One pretrained Base engine produces sampled paths. The existing settings profiles, NIFTY modes, drawings, stocks, breadth, immutable issuance checks, history filters, partial IndexedDB snapshot archive, offline rebuild script and browser tests were already present. The working tree included prior changes in source, server, tests and the shipped dist. These changes were retained. Attribution, licensing, research, original weights, manifest, checksums, sampling and tokenizer identifiers remain in their technical locations.

## Implementation

| Area | Changes and files |
| --- | --- |
| Identity | src/brand.ts, src/main.ts, landing pages, both app shells, site partials, engine messages, localization, history, README and package metadata. Legacy identifiers stay internal. |
| Connection | src/connection.ts, src/nifty/panel.css, server/launch.mjs, credentials.mjs, sessions.mjs, start.mjs, market.mjs, ticks.mjs. Added modal login, masked input, show/hide, retry, change, clear, disconnect and token recovery. Validates market quote access before switching. Existing snapshot, stream and members start through the normal live panel. |
| Hosting | package.json and Node server. Loopback desktop, credential-free Practice and hosted private access. The latter uses an operator password plus each browser's own broker authorization. Broker quotes and ticker streams are scoped to an opaque cookie. |
| Forecast | src/settings.ts, src/main.ts and src/nifty/panel.ts. Defaults are five-minute candles, 150 bars, one target, 20 samples, temperature 1, top-p 0.9 and top-k 0. Open candles are excluded. Existing saved settings can override defaults. Live NIFTY requires the previous confirmed adjacent candle. Original published forecasts stay fixed. Late forecasts can be evaluated through the last instant before close. |
| Data | server/market.mjs, server/ticks.mjs and src/nifty/core.ts, panel.ts and live.ts. Distinct equal-time updates, envelope reconciliation, stale checks and resumed REST refresh. Calendar lookup uses the broker's dated NSE market timings and stream status. Calendar failures fall back to regular weekday hours. Gaps block or skip incomplete sessions. Results can retain previous OHLCV values and revision times. |
| History | src/nifty/live.ts, panel.ts, metrics.ts and history.ts. Version 2 of the existing IndexedDB database pairs immutable issued records with mutable results, under mode and target keys. Web Locks coordinate live issuance. IndexedDB transactions arbitrate competing inserts. Browser storage provides a compact compatibility mirror and charts. CSV, JSON, backup, restore, review and quota display are available in History. SQLite was evaluated and deferred because the browser owns the existing archives and can transact without sending private history to the host. |
| Analytics | Configurable 10 and 60 second thresholds. Eligible automatic on-time forecasts form the live benchmark. Source, latency, backtest and combined views include sample counts, error, baseline, coverage, rolling windows and delay. Direction relative to prior close is separate from remaining movement and original direction vs subsequent movement at publication. Fresh issue quotes are required for the latter two. |
| Workspace | src/drawings.ts adds selectable font families to existing timestamp and price-based tools. Tests cover drawing coordinates, persistence and the existing navigation workflow. History rendering coalesces updates; a recovering feed requests confirmed bars before resuming analysis. Engine worker session reuse, local-first cache, hashes and CPU fallback are retained. |
| Validation | tests/session.test.mjs, nifty.test.mjs, upstox.test.mjs, workspace.test.ts, resolutions.mjs and the browser scripts. Browser origin and runtime can be set independently for isolated validation. |

## Run locally

From the folder containing package.json use Node 24 or newer. Run npm ci and npm run build on a networked development machine for the standard production build. START.cmd launches Practice. PRIVATE.cmd opens the private app. Select Connect Upstox and enter your own read-only Analytics Token. The launcher checks local model resources and downloads missing ones. Use Ctrl+C in the server console to stop.

Local connections use server memory unless the user selects Remember. That option writes UPSTOX_ACCESS_TOKEN in a local plaintext .env using a separate file, restrictive creation mode and rename after validation. The app sends login data by same-origin POST. A login cookie represents the session. Disconnect revokes a session. Clear saved credentials updates the file. Cookies, tokens, credentials and personal backups must be kept private.

## Hosted service

Use npm run start:demo with no broker secrets for a demonstration. The practice feed is explicitly fictional. For personal hosted access, set HOST, PORT, PUBLIC_ORIGIN and SIRIUS_PASSWORD through the deployment platform and use npm run start:hosted. Bind the internal HTTP endpoint to a trusted proxy network, terminate TLS, preserve the public Host and Origin, keep the route same-origin and turn off proxy buffering for /api/ticks. Check /healthz. Hosted credentials live in per-session memory, with secure HTTP-only cookies, strict SameSite, expiration, logout and per-stream shutdown. The dialog disables local saving in hosted mode. The password is an operator gate for private use. The service has no multi-tenant account directory or distributed session database. Use one instance. Stored forecasts and preferences are per browser profile, including after logout.

## References

The read-only token is described in the [Upstox Analytics Token guide](https://upstox.com/developer/api-documentation/analytics-token/). The provider publishes [LTP quotes](https://upstox.com/developer/api-documentation/ltp-v3/), [exchange timings](https://upstox.com/developer/api-documentation/get-market-timings/) and the [market stream](https://upstox.com/developer/api-documentation/v3/get-market-data-feed/). Original third-party ownership and technical references are retained in the licenses and upstream documentation. The app uses pretrained resources.


## Verification results

| Check | Result |
| --- | --- |
| Model fixture | Passed before and after the changes. The real Base regression used the supplied practice fixture and CPU/WASM runtime. The model and tokenizer assets were verified against the existing hashes. The comparison passed against the original saved baseline. |
| Automated suite | Final npm test passed 43 of 43 in 75.8 seconds with file concurrency limited to one. A prior concurrent run reported memory exhaustion and two test files failed to start. The serial run completed all tests. |
| Session tests | Simulated LTP validation, invalid or expired credentials, 429, upstream outage, private login, origin checks, response redaction, cookie separation, session expiry, logout, separate streams and temporary file updates passed. The tests use synthetic input and temporary files. |
| Hosted startup | node tests/hosted.mjs passed with a temporary local process, randomly generated test password and simulated HTTPS proxy Host. Health returned 200, unauthorized quote, candle and breadth APIs returned 401 and wrong Host or Origin and incomplete session requests were refused. |
| Windows / Node | Local loopback server and bundled app loaded in Practice. PRIVATE.cmd was retained. Personal credentials and real saved configuration were outside the test inputs. |
| Build | npm run build stopped at the ONNX web runtime copy because the package was absent. The attempted dependency install failed with EACCES on registry access. A standalone TypeScript pass lacked the installed Vite, Node, WebGPU and ORT declarations. The project offline builder completed using existing vendor assets and Node TypeScript transformation. The app entry pages and generated application modules were refreshed in dist. Prior generated resources were backed up in the parent workspace before updating dist. This fallback does not validate a clean Vite build from a clone. |
| Source scan | Scanned 161 text files across tracked and nonignored untracked project files and the compiled candidate for token, authorization, JWT and key patterns. No matches found. Private env files were excluded. The tracked template is retained. Verified ignored .env variants, local backups, logs and private data. No private credentials were read for the scan. Pattern matching cannot establish that every arbitrary string or binary is safe. |
| Branding | The browser identity check and the scanned app and welcome HTML passed in both languages. Attribution, original citations and internal compatibility identifiers remain. Text in every legacy screenshot, legal page and broker-generated state has not been exhaustively reviewed. |
| Packaging | No commit, upload, deployment or publication. The working tree contains earlier changes. Review git status and the diff before selecting individual files. |

## Browser checks and timings

Headless Chrome, loopback, Practice mode, CPU backend. tests/resolutions.mjs checks title, visible text, header overlap, viewport width, offscreen controls and history scrolling. The auth scenario uses intercepted status and session routes and a random mock token. Show, hide, rejection, input clearing, URL checks, absence from browser key-value storage, and continuing to Practice passed. The layout checks reported zero page overflow, zero flagged controls, no header overlap and no unexpected console or page exceptions.

| Window | Chart width × height (CSS px, rounded) | Time to observed canvas and fonts (ms) |
| --- | ---: | ---: |
| 1366 × 768 | 598 × 427 | 3672 |
| 1536 × 864 | 768 × 490 | 2274 |
| 1920 × 1080 | 1179 × 706 | 3100 |
| 2560 × 1440 | 1819 × 965 | 2707 |

Samples include new-page navigation and waiting for the chart and fonts. Run-to-run timing depends on cache warmth and competing work. Inference speed, WebGPU and the requested hardware profile need separate benchmarks.

- tests/workspace-browser.mjs passed chart navigation, timestamp-based drawing edits, persistence after reload, resizing, fullscreen and CSV/JSON download. Automated interaction coverage is partial for the full list of drawing tools.
- tests/smoke-practice.mjs passed the 50-row list, search, sorting, mobile table overflow, CPU startup, previous settings migration, rejecting alternate models, header and access guards.
- tests/automatic-browser.mjs passed delayed confirmation, single issuance, immutable reload, next-target generation, settlement, chart review and return. A prior failure after reload was traced to first clock synchronization crossing the local five-minute boundary. The confirmed-data refresh now synchronizes that boundary. The test uses synthetic quotes and real CPU inference.
- tests/smoke-live.mjs verified a forecast with 49 of 50 confirmed stock pairs and identical issued forecast when pair 50 arrived. Its separate CPU backtest timed out after 180 seconds. The full end-to-end scenario remains incomplete.
- Historical CSV and JSON cell formatting, interval coverage, reference-price scoring, expiry and correction handling have unit coverage. Long-term durability, all possible browser storage evictions and general backup restore across browser versions remain unverified.

## Limits and release status

- A live broker session, market-day corrections, live special-session announcements, and exchange outage recovery require an authorized personal environment. Mock tests exercise provider handling only. A successful read-only quote validates market access. It cannot distinguish every possible broker token scope or prove a live subscription is available.
- A missing interval never generates synthetic live bars. Regular session fallback can miss exceptional exchange schedules if timings and exchange metadata are unavailable. Historical snapshots use the existing lookback window. Very long outages can leave pending rows until earlier data is supplied.
- Prediction history is per profile and mode. Separate server sessions isolate credentials and streams. A shared browser profile can expose previously saved local forecasts. A logout leaves local history in place. Restore accepts user-controlled data and is not a cryptographically signed provenance check.
- Drawings, replay and analysis have automated coverage as described above. GPU execution, visual review of every drawing operation, five-minute session continuity under real network conditions and hardware-specific performance remain unverified.
- A clean dependency install, standard production build, full private live trial, TLS proxy and controlled load testing remain outstanding before a public release. Practice and the tested browser workflows ran with the local offline distribution. Preserve current dist and model files until the standard build is verified. GitHub upload and deployment were intentionally deferred.
