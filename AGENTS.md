# SIRIUS CAPITAL project map

Use the inner SiriusBase folder containing `package.json` and `START.cmd`. Start with the relevant route below. Search for the named symbols and read their callers as needed. Check the current source if this map is stale.

## Where to look

- Windows launch. `START.cmd` runs Practice. `PRIVATE.cmd` enables Upstox. Both enter `server/launch.mjs`. Only private mode uses `server/credentials.mjs`; launch prepares weights via `server/models.mjs` and imports `server/start.mjs` for the local server, API routes and browser URL.
- App. `en/app/index.html` and `app/index.html` load `src/main.ts`. Find switchProfile, onChange, loadData and wireActions for market switches. `src/settings.ts` loads saved settings and shared links. Crypto and CSV live in `src/data/sources.ts` and `src/data/csv.ts`.
- Quotes. `server/ticks.mjs` handles the Upstox WebSocket in ticker and decodeTick. The server forwards updates through /api/ticks to NiftyPanel.connect in `src/nifty/panel.ts`. It maintains one shared socket and a 51-instrument LTPC roster, and updates displayed prices independently of inference. `/api/status` exposes sanitized authentication, stream, coverage and confirmed candle state. Static access rules are in `server/access.mjs`.
- Completed candles. NiftyPanel.refresh requests /api/candles. In `server/market.mjs`, snapshot calls clean and sessions. In `src/nifty/core.ts`, validTarget checks timing. The panel's auto hook reaches requestAuto, predict and runForecast in `src/main.ts`.
- Breadth. /api/breadth uses membersFor, parseMembers and breadth in `server/market.mjs`. See measure, agreement and byBreadth in `src/nifty/core.ts`, then showBreadth, accept and history in `src/nifty/panel.ts`. The StockTable in `src/nifty/stocks.ts` merges live quotes with matching closed pairs. Styles are in `src/nifty/panel.css`.
- Inference. runForecast uses `src/engine/client.ts` to message `src/engine/worker.ts`. Base runs in `src/engine/kronos.ts` with `src/engine/sampling.ts`. `src/forecast.ts` summarizes and scores results. `src/chart.ts` draws them. runBacktest uses its own worker.
- Model availability. Base-only enforcement is in settings, runForecast and renderModels in `src/main.ts`, the worker, `src/engine/store.ts`, `models/manifest.json`, installer and served model routes.

## Preserve forecast behavior

- Use completed NIFTY inputs and exactly one next five-minute target in IST. Keep quote updates and breadth independent of prediction. Missing stock data must not block or alter a forecast.
- Before and after feed or model-selection changes, compare Base on the same synthetic bars, target, seed, paths, batch, sampling settings and CPU backend. Check OHLC, median, direction and upward path share. Report mismatches or an unrun check.
- Keep secrets server-side. Never print tokens or read private files for navigation. Skip generated dist, node_modules, public/ort, .onnx files and lockfiles during general searches.
- Node 24 on Windows. Use `npm.cmd test` and `npm.cmd run build` for app changes. Check `tests/nifty.test.mjs` and `tests/upstox.test.mjs` for feed tests and `tests/engine.test.ts` plus `tests/base-regression.ts` for real Base regression. Distinguish mocked checks from live verification. Update this map when routes move.
