
# SIRIUS CAPITAL

SIRIUS CAPITAL is an AI-powered financial market analysis and candlestick forecasting platform designed to predict short-term market movements using historical price patterns, real-time market data and market breadth analysis.

The platform integrates live NIFTY 50 market data through Upstox, monitors all 50 constituent companies, and generates next-candle forecasts with statistical confidence indicators and directional confirmation.

## Key Features

- AI-powered next-candle forecasting
- Real-time NIFTY 50 market monitoring
- Live analysis of NIFTY 50 constituent companies
- Market breadth and volume analysis
- Bullish and bearish directional confirmation
- Interactive financial charts
- Historical backtesting and prediction accuracy evaluation
- Cryptocurrency market forecasting
- Secure API integration
- CPU and GPU-accelerated inference

## Start on Windows

Use the ZIP or the alternative setup file. Only one is needed. The ZIP contains the source and browser runtime. The model downloads separately. If setup was interrupted, relaunch START.cmd inside the extracted folder. The setup file creates a new folder each time it runs and leaves existing folders untouched.

1. Extract the entire ZIP to a writable folder. If ZIP extraction fails, use the separate setup file in a writable directory with the command `node .\SiriusBaseSetup.cjs`. That creates the same folder and opens Practice. Use Node.js 24 LTS and a current Chrome or Edge browser. Check with `node -v` in the VS Code terminal.
2. Double-click `START.cmd`, or open the extracted folder in VS Code and run `.\START.cmd`. The launcher downloads about 429 MB of Base weights and tokenizer files on first run, shows the progress and checks each file against the model manifest. Leave the window open. After successful setup the compiled app can run Practice offline with Base. No npm install, account or Python is needed for Practice.
3. Keep the terminal open. If Windows does not open a browser, use [the local practice page](http://127.0.0.1:5173/en/app/?nifty=demo). Press Ctrl+C in the terminal to stop it. Run only one server at a time.
4. Under **Data → Source**, choose **NIFTY 50**. **BTC / USDT** and **NIFTY 50** at the top are also shortcuts. The NIFTY shortcut and Source selector return to the NIFTY mode selected in the current browser session.

## Two-minute demonstration

- Use **Practice** for your presentation. All index prices and all 50 stocks in this mode are fictional. The browser runs the real forecasting model. The generated data cannot demonstrate actual investment performance.
- Find **Last input** and **Target**. Initially the last candle ran from 10:10 to 10:15 IST. The forecast covers 10:15 to 10:20. Click **Forecast** once and wait for **Reveal actual**. Check **Median close**, **Upward paths** and **View stocks**. The small outlined candle is the mean of sampled OHLC values. The blue line marks the median close.
- **Reveal actual** admits the hidden bar and scores the original prediction. **Next candle** advances by five minutes. **History** records each first forecast and shows the number correct in the groups where stock breadth agreed and disagreed. **Restart** clears that replay after confirmation. Practice, private replay and live have separate histories.
- In **Backtest**, start with 5 windows, spacing 1 and 8 paths per window for a quick check. Use the same settings, model, seed, dates and rolling cutoffs when comparing runs, changing just the variable under study. Small samples are for checking the implementation. Click any test row to see it on the chart. Use **Return to target** to leave the past window.
- Select **BTC / USDT** or another data provider to return to the original crypto controls. Public crypto feeds require network access and can be blocked by a network or region.

## Connect your private Upstox account

1. On a personal computer, open the [official Analytics Token guide](https://upstox.com/developer/api-documentation/analytics-token/). In Developer Apps, generate or copy your read-only **Analytics Token**. This is the bearer token itself. An app API key alone will not authorize the queries.
2. Close the practice server with Ctrl+C. Open the project-root `.env` privately with `notepad .env` and fill the blank `UPSTOX_ACCESS_TOKEN=` setting with your raw token. Save and close the editor. Never paste credentials into chat, the browser console or a shared archive. `.env.example` is safe to share.
3. Run `.\PRIVATE.cmd` or double-click PRIVATE.cmd. The launcher prefers a nonblank process setting, then the root .env token, then the masked session-only prompt. Do not add a Bearer prefix. It opens [Upstox live](http://127.0.0.1:5173/en/app/?nifty=live) at the local server. During regular market hours, check broker authentication, the index status and IST age, all 50 stock freshness counts, the last confirmed candle, and the next five-minute target. An authenticated connection can still have delayed data. The application labels quotes older than 30 seconds as stale and uses completed candles independently for forecasts. Use Retry for connection errors.
4. Outside market hours choose **Upstox replay**. This uses a previous full trading session before today and starts at 10:15 IST. It holds out later bars until you reveal each result. Hiding bars is implemented in the application, so this is a study aid and not a tamper-proof test.
5. Keep Upstox prices, screenshots, reports containing quotes, private CSVs and real-data exports private. Use synthetic Practice for demonstrations. Review [Upstox API usage policy](https://upstox.com/developer/api-documentation/api-usage-policy/). Use a dedicated browser profile on a trusted computer. The app stores history and the last forecast locally, which can include private prices. Stop the server, close tabs and clear site data for 127.0.0.1 after a private session on a shared device. Do not deploy the server to the internet.

### Timing and availability

- The broker key is `NSE_INDEX|Nifty 50`. The server combines V3 five-minute historical data with intraday data. It checks OHLC ranges, timestamps, duplicates and gaps. It ignores partial prior trading days. A gap in today's candles pauses issuance. The display is always IST for NIFTY. The model retains the original implementation's UTC time features.
- The normal weekday grid runs 09:15–15:30 IST. The first same-session target begins at 09:20 and the last starts at 15:25. No overnight targets are created. The app needs an actual completed bar from today, and uses exchange market status when available. A closed market or missing current bar prevents a new target. Special sessions outside the regular grid are excluded.
- Enable **Live updates** and **Forecast on every candle close** for automatic forecasts. Existing preferences are preserved. A new target is checked soon after the boundary. The app retries delayed data. Opening mid-candle can generate a late forecast anchored to the last completed candle. History labels forecasts issued more than 60 seconds into their target as late and excludes them from summary scores. This is a project evaluation rule.
- Keep the active tab and server awake, with the system clock synchronized. There is no unattended server-side inference. History tracks missed target bars observed during an open live session, not periods when the app was closed. Backtesting uses a separate CPU worker and can still slow a busy system. Use **Stop backtest** if needed.

### Market breadth and constituent volume

The spot index has no directly traded share count. The app passes zero placeholders for index volume and amount. It separately compares each constituent's last completed five-minute close against its preceding close in the same session. Each stock counts once, irrespective of index weight. The first possible breadth signal is at 09:25 IST. **Higher 5m volume** counts stocks with a larger volume than on the preceding bar, among those with two valid volumes. The searchable, sortable stock table displays Day %, the last closed 5m change, completed volume and change versus the prior completed volume. Live day counts use fresh LTP and previous-day close, and remain distinct from completed breadth. A missing or zero prior volume makes the percentage unavailable.

**Agree** means the sign of advances minus declines matches the forecast direction. **Conflict** means they differ. **Mixed** means a tie or flat forecast. With fewer than 50 valid stocks the label is **Unavailable**. The stock results never change Kronos's sampled percentages. History compares hit counts separately for both groups. The live comparison also requires breadth to arrive within 60 seconds. This is an observational comparison that needs enough independent real-market sessions to interpret.

The live roster comes from the [NSE list](https://archives.nseindia.com/content/indices/ind_nifty50list.csv) when available. To supply a verified list for a specific day, create a folder named `private` alongside `server`. Save an NSE-format file named `members-YYYY-MM-DD.csv` for the target date there. Include headers `Company Name`, `Symbol` and `ISIN Code` and exactly 50 unique rows. Historical breadth needs a verified list for that day to avoid using today's members in the past. Without it private replay still forecasts the index and shows unavailable breadth. Today's list is not automatically copied to past dates.

### Reading the report

| Display | Meaning |
|---|---|
| Direction | Sign of median predicted close minus last input close, compared to the sign of actual close minus that same input close. Unchanged values are excluded from direction counts. A candle's colour compares its own open and close, so it can disagree. |
| Upward paths | Fraction of the model's sampled closes above the last input close. For example 13 of 20 is 65%. This is not a validated success probability. |
| Points of error | Absolute difference between median prediction and actual close. Lower is better. MAE is the average of these errors. |
| Last close baseline | Predict that the next close equals the latest completed close. Its error is the absolute move in points. |
| Skill | 100 × (1 − model MAE / baseline MAE). Positive values mean a smaller error than the baseline. A zero baseline error makes skill undefined. |
| p10–p90 | The middle 80% of simulated closes. Coverage counts actual closes inside this range. Actual coverage can differ from 80%. |
| Windows, spacing and paths | Number of past forecasts, number of bars between forecast starts and samples per forecast. Zero spacing uses the horizon. Each NIFTY test sees only bars earlier than its target. |
| History vs Backtest | History contains saved first forecasts, up to 500 per mode across the models used in this browser. The separate backtest reconstructs forecasts from earlier completed data. Backtest rows never enter History. |

The NIFTY defaults are Kronos Base with 150 completed bars, a single five-minute target, 20 paths and seed 42. Market controls lock the horizon, open candle and offset in NIFTY mode. Existing saved model selections migrate to Base while historical records retain their original labels. Run `INSTALL-BASE.cmd` to verify the files again. No alternative models are offered.

## Develop in VS Code

Open this folder, stop the launcher and use the following in PowerShell with Node 24. The prebuilt version stays unchanged until you rebuild it.

```powershell
npm.cmd ci
npm.cmd run dev
```

After editing, stop development with Ctrl+C. Run tests and rebuild.

```powershell
npm.cmd test
npm.cmd run build
.\START.cmd
```

If you clone a source-only copy, install the Base weights with `node server/models.mjs base`. This checks file sizes and SHA-256 against the original manifest. The reproducible Base test uses the shipped CPU WASM runtime and the fixture in `tests/fixtures/base-baseline.json`. Run `node tests/base-regression.ts` to compare the current source against that baseline. A source-only copy must build the app first, or set `SIRIUS_REGRESSION_RUNTIME` to a preserved matching dist directory.

If npm dependencies are unavailable but a working dist is present, `node scripts/rebuild-offline.mjs` stages an offline app build in `.sirius-build-candidate`, reusing the shipped ONNX Runtime and CSS assets. It does not type-check TypeScript or replace dist automatically. Use the normal npm build when dependencies are available. The delivered dist has been tested through the Windows launcher.

With Playwright installed, the browser smoke checks can be rerun against START.cmd using `node tests/smoke-practice.mjs` and `node tests/smoke-live.mjs`. The latter intercepts broker and crypto data and runs real Base forecasts plus backtesting in a fresh browser context.

Keep .env, .env variants, private/, local reports, imported market data, node_modules and model files out of shared source archives. Share .env.example instead of .env.

| Files | Responsibility |
|---|---|
| en/app/index.html, src/main.ts | Existing app layout, market choice, chart and background backtesting |
| src/nifty/core.ts | Time validation, breadth, synthetic data, scoring and history |
| src/nifty/panel.ts, panel.css | NIFTY workflow and display |
| server/start.mjs | Local server on 127.0.0.1 port 5173 and optional Vite development |
| server/market.mjs, ticks.mjs | Upstox V3 candle requests, roster, paced stock requests, LTPC WebSocket and local event stream |
| tests/nifty.test.mjs | Synthetic checks for scheduling, scoring, API formats, missing data and feed parsing |

### Troubleshooting

- If port 5173 is occupied, stop the running instance with Ctrl+C. Do not open the HTML file directly.
- If a token fails, check the connection and account access, close the server and restart PRIVATE.cmd with a valid token. No credentials are bundled.
- If the browser reports a model download error, run INSTALL-BASE.cmd to retry. The downloader can resume partially received files if the host supports it. Automatic engine selection can fall back to CPU. Lower **Paths** for faster local experiments.
- On a weak connection, quotes or individual stock requests can fail. Missing rows are not counted as unchanged stocks. Check History separately from the live quote.

## Attribution and scope

The original application and its history belong to [Amin Tahtah Toumi](https://github.com/amintikk/kronos-webgpu). This local fork preserves the original MIT license in LICENSE. Original documentation is retained in UPSTREAM-README.md. Original deployment scripts and static information pages refer to the upstream site. Do not use them to publish this private app. The launchers start only the local version.

The pretrained [Kronos](https://github.com/shiyu-coder/Kronos) model and tokenizer are used unchanged through the upstream browser exports. See [Kronos Base](https://huggingface.co/NeoQuasar/Kronos-base), [Kronos Small](https://huggingface.co/NeoQuasar/Kronos-small), [tokenizer](https://huggingface.co/NeoQuasar/Kronos-Tokenizer-base) and notices/. Upstream references include [Chronos-Bolt](https://github.com/amazon-science/chronos-forecasting); this edition uses Base exclusively. Include upstream credit in your report and identify the NIFTY data adapter, closed-candle handling and breadth evaluation as the extensions. No live-market accuracy or profitability is asserted.

Relevant broker documentation includes [historical candles](https://upstox.com/developer/api-documentation/v3/get-historical-candle-data/), [intraday candles](https://upstox.com/developer/api-documentation/v3/get-intra-day-candle-data/), [stream authorization](https://upstox.com/developer/api-documentation/get-market-data-feed-authorize-v3/) and [V3 feed schema](https://assets.upstox.com/feed/market-data-feed/v3/MarketDataFeed.proto).
