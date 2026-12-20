# Kohra Radar

Live fog-visibility map built from tiny crowd reports, for Patna, Bihar.

> Implementation status: shared core, Patna landmarks, the AWS backend, the offline
> simulation/evaluation harness, the web app and the deployment/demo docs are written.
> Everything except the AWS deployment was verified locally. **The cloud stack has not been
> deployed yet**: the development workspace had no AWS credentials, so the deployed API,
> real Amazon Location tiles, seeded SIM data, the Amplify Hosting URL and the phone test
> are still pending. See [DEPLOY.md](DEPLOY.md) for the exact commands and
> [DEMO.md](DEMO.md) for the 3-minute video script.

## Status

- [x] Phase 0 - scaffold
- [x] Phase 1 - shared core (geo, ladder, Bayesian fusion, tests)
- [x] Phase 2 - Patna landmarks
- [x] Phase 3 - AWS backend (deployed to `ap-south-1`, HTTP API + DynamoDB + EventBridge + Location live)
- [x] Phase 4 - simulation + evaluation (offline synthetic evaluation and SIM seeding verified)
- [x] Phase 5 - web app (map, report flow, drawer, EN/HI, real Amazon Location tiles configured locally)
- [x] Part 2 Phase A - Convoy Guard core (projection, relative state, TTC, fog-aware risk, brake detector, hazard relevance, alert dedupe)
- [x] Part 2 Phase B - Convoy Guard realtime backend (WebSocket API + 4 TTL tables + HTTP hazards deployed to `ap-south-1` and smoke-tested live)
- [x] Part 2 Phase C - Highway simulator (9 real WebSocket connections) + offline `eval-convoy` table
- [x] Part 2 Phase D - Convoy Guard frontend (bottom tab bar, heading-up radar, alerts, voice, hazard buttons + undo, safety screen, demo mode)
- [x] Part 2 Phase E - Fog link polish (confidence badge, reused prior-vs-posterior chart, risk "why" panel)
- [x] Part 2 Phase F - Ship docs (unified architecture diagram, honest limitations, DEPLOY.md, DEMO.md) — Amplify Hosting, CORS lock, AWS Budget alert, and real-phone E2E remain manual post-deploy steps

## Architecture

```mermaid
flowchart LR
  subgraph Client["Browser: phone or desktop"]
    UI["Kohra Radar web app<br/>React 18 + MapLibre GL JS + Radar Canvas<br/>imports @kohra/core"]
  end

  subgraph AWS["AWS, ap-south-1 Mumbai"]
    AMP["AWS Amplify Hosting<br/>serves static web/dist"]
    APIGW["Amazon API Gateway HTTP API<br/>CORS + throttling 50 burst / 20 req/s"]
    WSAPI["Amazon API Gateway WebSocket API<br/>$connect, $disconnect, pos, hazard, ping"]
    POST["Lambda submit-report<br/>arm64, 512 MB, 10 s"]
    FOG["Lambda get-fog<br/>arm64, 512 MB, 15 s"]
    LAND["Lambda list-landmarks<br/>arm64, 512 MB, 10 s"]
    REFRESH["Lambda refresh-forecast<br/>arm64, 512 MB, 10 s"]
    HZHTTP["Lambdas list/post-hazards<br/>GET/POST /v1/hazards"]
    WSFN["Convoy WS Lambdas<br/>connect, disconnect, pos, hazard, ping<br/>PostToConnection + 410 cleanup"]
    EB["EventBridge rule<br/>rate 30 minutes"]
    DDB[("KohraTable (DynamoDB)<br/>TTL 3 h<br/>REPORT#LIVE, REPORT#SIM, FORECAST")]
    CDDB[("Convoy DynamoDB tables (TTL)<br/>Connections 2h, Vehicles 60s<br/>Hazards 30m, Events 2h")]
    LOC["Amazon Location Service<br/>kohra-radar-map + API key"]
    CW["CloudWatch Logs<br/>14-day retention, no raw coords"]
  end

  OM["Open-Meteo forecast API"]
  SEED["Operator scripts<br/>seed-sim / simulate-live / simulate-highway"]

  AMP -->|"serves app"| UI
  UI -->|"GET /v1/fog, /v1/landmarks, /v1/hazards<br/>POST /v1/reports, /v1/hazards"| APIGW
  UI <-->|"WSS pos / hazard / ping / state / alerts"| WSAPI
  APIGW --> POST
  APIGW --> FOG
  APIGW --> LAND
  APIGW --> HZHTTP
  WSAPI --> WSFN
  POST -->|"PutItem REPORT#LIVE"| DDB
  FOG -->|"Query reports, GetItem forecast"| DDB
  HZHTTP --> CDDB
  WSFN -->|"Upsert/query vehicles, hazards, events"| CDDB
  WSFN -->|"In-process fuseCell (30 s cache)"| DDB
  EB --> REFRESH
  REFRESH -->|"GET 3x3 visibility forecast"| OM
  REFRESH -->|"PutItem FORECAST"| DDB
  UI -->|"style descriptor + tiles"| LOC
  SEED -.->|"PutItem REPORT#SIM"| DDB
  SEED -.->|"9 real WSS connections (source=SIM)"| WSAPI
  POST -.-> CW
  FOG -.-> CW
  WSFN -.-> CW
```

### Convoy Guard scaling note (geohash-prefix sharding)

For the single-city hackathon demo (`<= 50` vehicles), Convoy Guard stores all active vehicles under one DynamoDB partition (`PK = REGION#patna`, `SK = VEH#<vehicleId>`) and queries + filters in Lambda. **This does not scale to thousands of vehicles or pan-India.** For production scale, shard `Vehicles` and `Hazards` by geohash prefix (e.g. `REGION#<geohash5>`), query only the sender's cell plus its 8 neighbours within the alert radius, and index hazards spatially.

### AWS services used and why

| Service                               | In this repository                                                                           | Role and reason                                                                                                                                                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AWS Lambda (4 functions)              | `GetFogFunction`, `SubmitReportFunction`, `ListLandmarksFunction`, `RefreshForecastFunction` | Run the API handlers and the scheduled forecast refresh. arm64, `nodejs24.x`, 512 MB, `get-fog` 15 s timeout, others 10 s. Serverless so idle cost is zero and each function gets its own least-privilege IAM policy. |
| Amazon API Gateway (HTTP API)         | `KohraHttpApi`                                                                               | Single HTTPS endpoint for `GET /v1/fog`, `POST /v1/reports`, `GET /v1/landmarks`; CORS restricted to `AllowedOrigins`; default throttling burst 50 / rate 20 req/s.                                                   |
| Amazon DynamoDB                       | `KohraTable`                                                                                 | One on-demand table with TTL: reports (`REPORT#LIVE`, `REPORT#SIM`) expire 3 hours after observation, and the latest forecast lives at `FORECAST` / `LATEST`. No capacity planning, no cost when idle.                |
| Amazon EventBridge                    | `ForecastRefreshRule`                                                                        | `rate(30 minutes)` schedule that invokes `refresh-forecast`, with 2 retries and a 1-hour max event age.                                                                                                               |
| Amazon Location Service               | `KohraMap` (`VectorEsriLightGrayCanvas`), `KohraMapApiKey`                                   | Vector basemap tiles rendered by MapLibre GL JS. The API key is public client-side but restricted to `geo:GetMap*` on that one map resource.                                                                          |
| AWS Amplify Hosting                   | deployed in [DEPLOY.md](DEPLOY.md) step 6 (not in `template.yaml`)                           | Serves `web/dist` as a static HTTPS app at a public URL. Manual prebuilt zip deploy needs no Git connection or build minutes.                                                                                         |
| Amazon CloudWatch Logs                | four `AWS::Logs::LogGroup` resources                                                         | Structured JSON logs from each Lambda with 14-day retention.                                                                                                                                                          |
| AWS SAM                               | `template.yaml`, `samconfig.toml`                                                            | Declarative infrastructure as code for every backend resource, esbuild bundling, `sam build` / `sam deploy`.                                                                                                          |
| AWS Budgets (optional, account-level) | [DEPLOY.md](DEPLOY.md) step 10                                                               | Spend alert email; kept outside the stack so deleting the stack does not remove the guardrail.                                                                                                                        |
| _External:_ Open-Meteo                | called by `refresh-forecast`                                                                 | Hourly visibility forecast at nine points (3x3) across Patna, used as the Bayesian prior. Attribution: "Weather data by Open-Meteo.com (CC BY 4.0)".                                                                  |
| _External:_ OpenStreetMap / Esri      | `data/landmarks/patna.json`; basemap style                                                   | Landmark ladder data (via one cached Overpass query, ODbL 1.0) and the Esri Light Gray Canvas map style served through Amazon Location Service.                                                                       |

**Why a single table and a single city partition is enough here.** Kohra Radar covers one
city (Patna, about 40 km across). Every report for a source is an item under
`pk=REPORT#LIVE` or `pk=REPORT#SIM`, sorted by `observedAtMs`, and a fog request reads at
most the reports observed in the last 3 hours. That is a single DynamoDB partition per
source, which is simple and cheap for a demo and a single-city pilot; the on-demand table
also absorbs bursts by splitting items across partitions once data grows. For a wider
rollout, shard the report partition by geohash prefix (for example `REPORT#LIVE#<geohash5>`)
and have `get-fog` query only the shards within 5 km of the grid, so velocity is not capped
by one partition's write throughput. That change is deliberately not implemented: the spec
is one city.

**Implementation notes versus the original brief.** The following choices differ from the
first draft of the spec; they are listed here so nothing is implied that the code does not
do:

- Cell explainability comes from `GET /v1/fog`: every cell carries `prior[]`, `posterior[]`
  and `topReports[]`, so the drawer needs no separate `GET /v1/fog/cell` endpoint and Lambda.
  The trade-off is a larger `/v1/fog` payload.
- Per-device rate limiting (the brief's `RateLimit` items: 1 report per 3 minutes, 12 per
  hour) is **not implemented**. `POST /v1/reports` only enforces the API Gateway throttle
  (burst 50 / rate 20 req/s), schema and bbox validation, and the 3-hour window on
  `observedAtMs`. The salted `deviceHash` is stored for future limits but is not used to
  reject reports.
- The forecast is stored as a single `FORECAST` / `LATEST` item overwritten every 30
  minutes, so it has no 6-hour TTL of its own. Only report items carry a TTL (3 hours after
  `observedAtMs`).
- There is intentionally no health endpoint.

## Shared core (`packages/core`)

All model and simulation tunables live in `packages/core/src/config.ts`; scenario
fog-blob geometry lives in `simulation.ts`. Every calculation is a pure function that takes
`nowMs` as a parameter (no I/O, no `Date.now()`).

- `geo.ts` — haversine distance, bbox checks, 24x24 grid, forecast IDW interpolation.
- `ladder.ts` — landmark ladder selection (7 distance bands, most prominent per band,
  generic fallback below 3 landmarks) and interval computation from a one-tap answer.
- `fusion.ts` — Bayesian fusion over 27 log-spaced visibility bins (28 edges, 20 m to
  12 km): forecast prior (lognormal + uniform hedge), per-report likelihood with a 0.05
  floor, posterior quantiles (log-scale interpolation), confidence and IMD-style category.
- `simulation.ts` — deterministic synthetic Patna fog scenarios (clear, river fog, dense
  centre, patchy), synthetic SIM reports and noisy 3×3 forecast samples.
- `evaluation.ts` — offline synthetic evaluation of the fusion engine (prior vs fused
  accuracy, 80% interval coverage, category accuracy, confidence).
- Run `npm test -w @kohra/core` to see the printed scenario table comparing the prior with
  the posterior for 0 reports, 5 consistent reports, and 5 consistent + 1 outlier.

### Fog categories (IMD-style)

| Category       | Visibility (posterior median) |
| -------------- | ----------------------------- |
| Very dense fog | < 50 m                        |
| Dense fog      | 50 m to < 200 m               |
| Moderate fog   | 200 m to < 500 m              |
| Shallow fog    | 500 m to < 1000 m             |
| Mist           | 1000 m to 4000 m              |
| Clear          | > 4000 m                      |

IMD source: India Meteorological Department, _SOP for Weather Forecasting and Warning_,
Section 8.3, Table 1, p. 172 ("Classification of Fog into different Types based on general
Vis reduction" — shallow < 1000 m, moderate < 500 m, dense < 200 m, very dense < 50 m),
available at <https://mausam.imd.gov.in/imd_latest/contents/pdf/forecasting_sop.pdf>.
IMD's press release of 17 December 2026 uses the same bounds in operational text
("very dense fog (< 50 m)", "dense fog (50-199 m)"). The mist (1-4 km) and clear (> 4 km)
extension is this product's convention for the top of the ladder, not an IMD fog-warning
category.

## Patna landmark data (`data/landmarks/patna.json`)

Landmarks come from one OpenStreetMap Overpass request over the Patna bbox (OSM data
timestamp `2026-12-18T16:21:05Z`). The raw response and request metadata are cached in
`data/landmarks/raw/`; `npm run fetch-landmarks` reuses the cache and only contacts Overpass
with `--refresh`. The request sends an identifying User-Agent and retries gateway capacity
errors with exponential backoff.

- **203 landmarks**: 88 places of worship, 46 notable buildings, 22 heritage/museum/stadium
  sites, 20 flyovers/bridges, 11 railway stations, 6 communications towers, 6 masts, and
  4 water towers. No named chimney exists inside the bbox in OSM.
- **Filtering**: only named features; road/railway segments merely tagged `bridge` (e.g.
  "Ashok Raj Path") are dropped, split ways of one flyover are merged at their mean centre,
  and buildings must be tall (>= 15 m or >= 7 storeys), institutional, wiki/heritage-tagged,
  or become explicit malls/towers. Small shops, houses and ordinary commercial sheds are
  dropped, as are 2-character names such as "A1".
- **Unnamed towers**: 17 OSM tower/mast/water-tower structures have no name tag (16 after
  same-label dedupe within 80 m); they are kept with tag-derived display labels such as
  "Unnamed water tower" (never a fabricated proper name). Mapped building footprints
  outrank point nodes for places of worship.
- **Ladder sanity check**: dense centre (25.6150, 85.1400) gets a 5-landmark ladder
  (Srikrishna Science Museum, Nalanda Open University, Mahatma Gandhi, Gandhi Museum, Patna
  Junction). Gandhi Ghat on the Ganga (25.6300, 85.1720) and the south-west outskirt
  (25.5700, 85.0650) have fewer than 3 ladder landmarks, so they fall back to generic bands.
- **24x24 grid coverage**: 33.5% of cells (193/576) get a landmark ladder; 66.5% (383/576)
  use generic mode.

Regenerate with `npm run fetch-landmarks` (add `-- --refresh` to refetch). The script
validates stable OSM IDs (`node|way|relation-<id>`), ID uniqueness, non-empty names, bbox
containment and prominence bounds before writing; `packages/core/test/landmarks-data.test.ts`
re-checks the committed file in `npm test`.

Map data (c) OpenStreetMap contributors, available under the Open Database License (ODbL
1.0), <https://www.openstreetmap.org/copyright>.

## Backend API (`services/api`)

The AWS backend lives in `services/api` and is defined by `template.yaml` (AWS SAM) plus
`samconfig.toml` (stack `kohra-radar`, region `ap-south-1`, S3-managed deployment). All
fusion math is imported from `@kohra/core`, so the API and the web app share the same
pure implementation.

### Endpoints

| Method | Path            | Purpose                                                                 |
| ------ | --------------- | ----------------------------------------------------------------------- |
| GET    | `/v1/fog`       | 24x24 Patna cell grid; `?source=LIVE` (default) or `?source=SIM`        |
| POST   | `/v1/reports`   | Validate a one-tap report, recompute its interval server-side, store it |
| GET    | `/v1/landmarks` | Static Patna landmark list for the ladder (cacheable for 1 hour)        |

There is intentionally no health endpoint. Errors use the envelope
`{"error":{"code":"...","message":"..."}}`; unexpected failures return a generic
`INTERNAL_ERROR` without internals.

`GET /v1/fog` reads reports observed in the last 3 hours for the requested `source`, reads
the latest stored forecast (`pk=FORECAST, sk=LATEST`), builds the 576 cells with
`buildGrid(CITY.bbox)`, interpolates forecast visibility with IDW, and fuses every cell with
`fuseCell`. The response carries the shared `binEdgesM` (28 edges = 27 bins), forecast
metadata (`available`, `fetchedAtMs`, `provider`, `sampleCount`), and per cell: posterior
median/p10/p90, confidence and level, IMD-style category, report count, forecast visibility,
latest report age, nearest report distance, `prior[]`, `posterior[]`, and merged
`topReports[]` for the drawer chart. LIVE and SIM reports are stored in separate partitions
and are never mixed.

`POST /v1/reports` accepts raw answers only (`deviceId`, optional `observedAtMs`, `lat`,
`lon`, `accuracyM`, `mode`: `landmark` or `generic`, plus `visibleLandmarkId`,
`notVisibleLandmarkId`, `allVisible`, `noneVisible`, or `genericBand`). The server:

- validates the JSON object (at most 16 KB), types, Patna bbox containment, and that
  `observedAtMs` is within the last 180 minutes and no more than 5 minutes in the future;
- ignores any client-supplied distances, intervals, source, weights or unknown fields, and
  recomputes the interval with `computeReportInterval` against the bundled landmarks;
- hashes `deviceId` with a salted SHA-256 (`DEVICE_HASH_SALT`, at least 16 characters) and
  never stores, returns or logs the raw device ID;
- rounds stored coordinates to 4 decimals (~11 m), forces `source: "LIVE"`, and stores a
  3-hour DynamoDB TTL based on `observedAtMs`;
- returns `201` with `{ id, source, mode, observedAtMs, receivedAtMs, interval }`.

`GET /v1/landmarks` serves the same 203 landmarks validated in Phase 2 with OSM attribution
and `Cache-Control: public, max-age=3600`.

### DynamoDB single table

| Attribute        | Value                                                                |
| ---------------- | -------------------------------------------------------------------- |
| `pk` (partition) | `REPORT#LIVE`, `REPORT#SIM`, or `FORECAST`                           |
| `sk` (sort)      | 13-digit zero-padded `observedAtMs` + `#` + report `id`, or `LATEST` |
| `ttl` (TTL attr) | epoch seconds `floor((observedAtMs + 3 h) / 1000)`                   |

Billing is `PAY_PER_REQUEST`; TTL deletions are eventual, so queries also filter by the
3-hour age window in `fuseCell`. Report items include `id`, `source`, rounded `lat`/`lon`,
`accuracyM`, `mode`, `minM`, `maxM`, `observedAtMs`, `receivedAtMs` and `deviceHash`. The
forecast item stores `fetchedAtMs`, `provider` and `samples[]` (`lat`, `lon`, `visibilityM`).

### Scheduled forecast refresh

An EventBridge rule (`rate(30 minutes)`) invokes the `refresh-forecast` Lambda. It makes one
Open-Meteo request to `https://api.open-meteo.com/v1/forecast` for the centres of a 3x3
sub-grid across the Patna bbox (9 points), asking for hourly `visibility` in UTC for two
days, with an identifying User-Agent and an 8-second timeout. It picks the sample nearest
the current UTC hour and drops null, non-finite or non-positive values; at least one valid
sample is required. If the fetch or parse fails, the handler logs the failure and throws so
EventBridge can retry (up to 2 retries, 1-hour max event age); the previous forecast is left
untouched. The prior is therefore the latest successful Open-Meteo refresh, never fabricated
by the API. Attribution: "Weather data by Open-Meteo.com (CC BY 4.0)".

### AWS resources in `template.yaml`

- **API Gateway HTTP API**: default stage, CORS limited to `AllowedOrigins` (comma-separated
  list, default `http://localhost:5173`), default throttling burst 50 / rate 20 req/s.
- **AWS Lambda** (4 functions): arm64, `nodejs24.x`, 512 MB; `get-fog` times out at 15 s,
  `submit-report`, `list-landmarks` and `refresh-forecast` at 10 s. SAM esbuild bundles each
  entry point from `services/api/src/handlers/`. IAM is least-privilege: `get-fog` can only
  `Query`/`GetItem` the table, `submit-report` and `refresh-forecast` only `PutItem`, and
  `list-landmarks` has no DynamoDB permissions.
- **DynamoDB table**: on-demand, composite `pk`/`sk`, TTL enabled on `ttl`.
- **EventBridge rule + Lambda permission**: 30-minute refresh schedule.
- **CloudWatch Logs**: one log group per function with 14-day retention.
- **Amazon Location Service**: map `kohra-radar-map` using
  `VectorEsriLightGrayCanvas`, and API key `kohra-radar-map-key` restricted to
  `geo:GetMap*` on that map resource only (no expiry; the key value must be fetched with
  `aws location describe-key`, since the CloudFormation Ref returns the key name).

### Local checks

```bash
npm test                 # core tests + API handler/repository tests (in-memory repo, mocked fetch)
npm run typecheck
npm run lint
npx prettier --check .
```

`services/api/test` covers report validation and server-side landmark/generic interval
recomputation, device hashing and salt guard, TTL derivation, LIVE/SIM isolation, 576-cell
responses with/without forecast, forecast parsing (nearest hour, invalid values, bad
responses), repository key/pagination mapping and preserving the previous forecast on
refresh failure. These tests do not call AWS.

Validate and build the SAM application (esbuild is a root devDependency, so expose
`node_modules/.bin` to SAM):

```powershell
# PowerShell
$env:PATH = "$PWD\node_modules\.bin;$env:PATH"
sam validate --template-file template.yaml --region ap-south-1 --lint
sam build --template-file template.yaml
```

```bash
# bash
PATH="$PWD/node_modules/.bin:$PATH" sam validate --template-file template.yaml --region ap-south-1 --lint
PATH="$PWD/node_modules/.bin:$PATH" sam build --template-file template.yaml
```

The build output is ignored by git (`.aws-sam/`). Lambda function bundles are self-contained
CommonJS files with the shared core and landmark JSON inlined.

### Deploy

The backend is deployed with `sam build` and `sam deploy` (stack `kohra-radar`, region
`ap-south-1`). [DEPLOY.md](DEPLOY.md) is the canonical, step-by-step runbook: SAM deploy
parameters (`DeviceHashSalt`, `AllowedOrigins`), reading the stack outputs and the Amazon
Location key, smoke-testing all three endpoints, building the web app with `VITE_API_URL` and
`VITE_MAP_STYLE_URL`, deploying to Amplify Hosting, locking CORS to the Amplify origin,
seeding SIM data, the AWS Budget alert and troubleshooting.

None of the AWS commands were run in this workspace because no AWS credentials were
configured; only the local tests, `sam validate --lint` and `sam build` were verified here.
In particular, the SAM template, the deployed API Gateway/Lambda/DynamoDB behavior, the real
Open-Meteo request from Lambda and the real Amazon Location map/API key have not been
exercised against AWS yet.

## Web app (`web/`)

Vite + React 18 + TypeScript + MapLibre GL JS with plain CSS (no Tailwind). The app imports
`@kohra/core` for the grid, fog categories, landmark ladder and the same
`computeReportInterval` the API uses, so the interval previewed in the report flow cannot
drift from the one stored server-side. It is mobile-first: bottom-sheet drawer and report
flow at phone widths, a right-side panel at >= 860 px, and large tap targets (every
interactive control is at least 44 px high). Layout was measured at 360x640 and 360x740 in
English and Hindi, and at 1000x700 on desktop.

### Map screen

- 24x24 cell grid coloured by posterior median visibility with a viridis-like, colour-blind-
  safe palette and the six legend categories from the shared core (very dense fog ... clear).
- Confidence is shown as fill opacity (high 0.9, medium 0.62, low 0.32) plus a diagonal
  hatch on low-confidence cells; the legend explains both.
- "Updated X min ago" from `generatedAtMs`, refreshed every 15 s; manual refresh button;
  automatic refresh every 60 s while the tab is visible. API requests use `cache: "no-store"`
  so a refresh always reaches the network.
- Live / Simulated toggle. SIM is never mixed with LIVE: switching clears the previous
  cells. Whenever SIM data is shown the status bar carries a "Simulated demo data" badge, a
  full-width banner explains that the reports are synthetic, and each report in the drawer
  gets a "Simulated" tag. No mock or fabricated data is built into the app.
- LIVE with zero reports shows the forecast prior with a banner asking for the first report;
  if the forecast is also unavailable, a variant says a neutral prior is being shown.
- Loading skeleton, error card with retry, offline banner, stale-refresh warning with retry,
  MapLibre error notice with retry, and a dev-basemap notice when the local fallback style
  is in use.
- Attribution in the footer: "Weather data by Open-Meteo.com (CC BY 4.0) · Map data (c)
  OpenStreetMap contributors, ODbL 1.0". The MapLibre attribution control is kept for
  basemap attribution.

### Cell detail drawer

Tapping a cell opens a bottom sheet (right panel on desktop) with the 80% interval in plain
words ("About 450 m, probably between 95 m and 1.7 km"), category and confidence chips,
report count, freshest and nearest report distances, forecast availability/fetch age, and a
small inline-SVG chart overlaying the forecast PRIOR with the POSTERIOR after reports (the
"fusion working" moment). It lists the top contributing reports with source tag and weight.
Closes with the close button, Escape, or a source change.

### Report flow

One tap on "Report visibility" asks for a single GPS fix and then shows the landmark ladder:
up to five landmarks sorted by distance, each with a type icon, name and distance, plus
"None visible" and "All visible". The user taps the farthest landmark they can clearly see,
sees the interval that will be recorded, and confirms. If fewer than three landmarks are in
range, the flow falls back to seven generic distance bands. GPS unsupported, denied,
unavailable, timed-out and outside-Patna cases each get their own message and retry path.

Submission uses a random device ID stored in `localStorage` (invalid values are replaced;
if storage is blocked an in-memory ID is used for the session). Only the salted hash is
stored by the API. Server errors are mapped to specific messages (outside service area,
landmark out of range, network, generic) and the sheet stays open for retry. The thank-you
screen shows the interval the server recorded. Reporting from LIVE refreshes LIVE; reporting
from SIM notes that the report goes to the Live map and switches to LIVE on success.

### Languages

English and Hindi, toggled from the header. A flat English dictionary defines `MessageKey`;
the Hindi dictionary must implement every key (enforced by a compile-time check and test).
Units and intervals are localised (e.g. "मी", "किमी"). The choice persists in
`localStorage` (`kohra.lang.v1`), sets `<html lang>`, and defaults to Hindi when the browser
prefers `hi`, otherwise English.

### Environment variables

Both are build-time Vite variables (see `web/.env.example`). Copy it to `web/.env` (ignored
by git) or `web/.env.local`, or pass them in the environment before starting Vite.

| Variable             | Required         | Meaning                                                                                                                                                                                                                                           |
| -------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_API_URL`       | Yes              | Base URL of the API Gateway HTTP API (trailing slash optional), e.g. the stack output `ApiUrl` or a local mock such as `http://localhost:8787`. If unset, the app shows a configuration error with no retry and disables the report button.       |
| `VITE_MAP_STYLE_URL` | Yes (production) | Full Amazon Location Service style descriptor URL **including the API key**. Unset in local dev falls back to the public MapLibre demo style with a visible notice; unset in a production build renders a plain background with a visible notice. |

Amazon Location style URL for the map created by `template.yaml` (Maps V1; get the key
value with `aws location describe-key --key-name kohra-radar-map-key --region ap-south-1 --query Key --output text`):

```text
VITE_MAP_STYLE_URL=https://maps.geo.ap-south-1.amazonaws.com/maps/v0/maps/kohra-radar-map/style-descriptor?key=<API_KEY>
```

`web/.env.example` also lists the Maps V2 URL form for reference. The final deployed build
must use Amazon Location; the MapLibre demo style is only a local-dev fallback and always
shows a notice.

`VITE_*` values are embedded in the browser bundle. The Amazon Location API key is meant to
be public client-side and is restricted by `template.yaml` to `geo:GetMap*` on that map
only. Never put AWS credentials, `DEVICE_HASH_SALT` or any backend secret in `web/.env`.

### Local development and tests

```bash
# from repo root; create web/.env with the two variables first
npm run dev -w @kohra/web      # http://localhost:5173
npm test -w @kohra/web         # 102 unit tests (vitest, node environment)
npm run build -w @kohra/web    # tsc --noEmit && vite build -> web/dist
```

```dotenv
# web/.env.local for local work without AWS
VITE_API_URL=http://localhost:8787
VITE_MAP_STYLE_URL=https://demotiles.maplibre.org/style.json
```

Phase 5 browser verification ran against a temporary out-of-repo mock server (not
committed) that imports the real handlers from `services/api` with an in-memory repository
and generates SIM data with `@kohra/core` simulation, plus the MapLibre demo basemap. The
web tests cover env normalisation, API parsing and `no-store`, report submission building,
map-data/cell hit-testing, chart geometry, geolocation errors, device IDs, formatting and
English/Hindi key parity.

**Not exercised in Phase 5:** the deployed API Gateway/Lambda/DynamoDB stack (no AWS
credentials), real Amazon Location tiles, and a real phone GPS sensor. Browser checks used
stubbed geolocation and the local mock; the report flow, drawer, toggles, error/offline
states and both languages were verified at 360 px and desktop widths. `web/dist` is about
1.27 MB JavaScript (353 kB gzip) because of MapLibre GL JS; Vite prints its chunk-size
warning.

## Simulation and evaluation (`scripts/`)

**SIMULATED data only.** The simulator builds a deterministic Patna fog field, generates
synthetic reports from it, and evaluates the fusion engine against that known truth. It
never calls Open-Meteo, never creates real weather observations and never writes LIVE
reports. Seeded reports always have `source: "SIM"` and live only in `pk=REPORT#SIM`; the
UI labels them "Simulated demo data".

### Commands

| Command                                | What it does                                         | Needs AWS?                |
| -------------------------------------- | ---------------------------------------------------- | ------------------------- |
| `npm run eval`                         | Runs the offline synthetic benchmark, prints a table | No                        |
| `npm run seed-sim -- --write ...`      | Writes a batch of SIM reports to DynamoDB            | Yes (`TABLE_NAME`, creds) |
| `npm run simulate-live -- --write ...` | Adds small fresh SIM batches every N seconds         | Yes (`TABLE_NAME`, creds) |

`seed-sim` and `simulate-live` are dry-run by default: they only write when `--write` is
passed. Without `--write`, `seed-sim` prints the batch it would write and
`simulate-live` prints one preview batch. `--help` lists every option.

### Offline evaluation

`npm run eval` uses a fixed clock (`2026-12-18T03:00:00Z`) and seed (`42`) so the table is
reproducible. For each scenario it:

1. Evaluates a hand-built ground-truth visibility field on the 24×24 grid.
2. Samples that truth on the production 3×3 forecast grid, multiplies each sample by
   lognormal error (`sigma_ln = 0.45`) to mimic a coarse forecast, and IDW-interpolates
   it to each cell as the prior.
3. Generates synthetic reports: 65% generic bands, 35% landmark-style intervals; 80%
   encode the band containing the local truth, 12% an adjacent band, 8% a band two steps
   away; ages 0-150 min; 85% have good GPS accuracy (5-50 m), 15% are poor (100-300 m).
4. Calls the same `fuseCell` used by the API for every cell, with the prior and those
   reports, and compares the posterior median and 80% interval with the truth.

| Scenario       | Synthetic truth                                      |
| -------------- | ---------------------------------------------------- |
| `clear`        | Background about 8 km, mild haze bank                |
| `river_fog`    | Dense fog bank along the Ganga, clearer to the south |
| `dense_centre` | Dense patch over central Patna                       |
| `patchy`       | Four smaller fog patches with clear gaps             |

Columns: `Prior/Fused log10 MAE` is mean `|log10(estimate) - log10(truth)|` over the 576
cells (lower is better); `Fused median err` is median relative error; `80% cover` is the
share of cells where truth lies inside the estimate's p10-p90 interval; `category acc.` is
the share matching the truth's IMD-style category; `confidence` is the mean reported
confidence.

```text
Kohra Radar fusion evaluation (SIMULATED)

Synthetic truth field + coarse 3x3 forecast with lognormal error + synthetic reports.
No real weather observations, user reports or AWS resources are involved.

| Scenario | Reports | Prior log10 MAE | Fused log10 MAE | Fused median err | Prior 80% cover | Fused 80% cover | Fused category acc. | Fused confidence |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Clear | 0 | 0.141 | 0.141 | 29% | 100% | 100% | 98% | 0.26 |
| Clear | 40 | 0.141 | 0.108 | 23% | 100% | 100% | 100% | 0.34 |
| Clear | 120 | 0.141 | 0.068 | 13% | 100% | 100% | 100% | 0.56 |
| River fog | 0 | 0.490 | 0.490 | 58% | 73% | 73% | 21% | 0.21 |
| River fog | 40 | 0.490 | 0.467 | 56% | 73% | 73% | 29% | 0.25 |
| River fog | 120 | 0.490 | 0.411 | 47% | 73% | 74% | 36% | 0.33 |
| Dense centre | 0 | 0.458 | 0.458 | 55% | 80% | 80% | 31% | 0.21 |
| Dense centre | 40 | 0.458 | 0.432 | 46% | 80% | 78% | 39% | 0.27 |
| Dense centre | 120 | 0.458 | 0.378 | 40% | 80% | 80% | 56% | 0.38 |
| Patchy | 0 | 0.321 | 0.321 | 47% | 90% | 90% | 47% | 0.24 |
| Patchy | 40 | 0.321 | 0.311 | 44% | 90% | 87% | 53% | 0.31 |
| Patchy | 120 | 0.321 | 0.266 | 30% | 90% | 85% | 70% | 0.48 |
```

How to read this honestly:

- With 0 reports the fused row equals the prior row; reports are the only source of
  local information once the forecast prior is in place.
- More reports reduce error and improve fog-category accuracy in every scenario. The
  largest gains are in the spatially sharp scenarios (dense centre, patchy).
- Coverage is below the nominal 80% in the river-fog rows (73-74%) and dips to 78% for
  dense centre with 40 reports: a coarse 3×3 forecast and noisy crowd intervals smooth out
  sharp local gradients, so the 80% interval is somewhat overconfident there.
- These are **synthetic** results against a hand-built truth field, not a validation that
  the map matches real Patna visibility. Real forecast error, real GPS error and real
  human reporting behaviour are not measured here. The demo must present simulated data
  as simulated.

### Seeding simulated demo reports

Retrieve the table name from the deployed stack (Phase 3 stack `kohra-radar`):

```bash
# bash
export TABLE_NAME=$(aws cloudformation describe-stacks --stack-name kohra-radar \
  --region ap-south-1 \
  --query "Stacks[0].Outputs[?OutputKey=='TableName'].OutputValue" --output text)
npm run seed-sim -- --write --scenario=river_fog --count=120
npm run simulate-live -- --write --scenario=river_fog --batch-size=3 \
  --interval-seconds=15 --duration-minutes=10
```

```powershell
# PowerShell
$env:TABLE_NAME = aws cloudformation describe-stacks --stack-name kohra-radar `
  --region ap-south-1 `
  --query "Stacks[0].Outputs[?OutputKey=='TableName'].OutputValue" --output text
npm run seed-sim -- --write --scenario=river_fog --count=120
npm run simulate-live -- --write --scenario=river_fog --batch-size=3 `
  --interval-seconds=15 --duration-minutes=10
```

- `seed-sim` writes `count` reports spread over the last `--max-age-min` minutes (default
  150, under the 3-hour eligibility window and TTL). Re-running with the same
  `--scenario`, `--count`, `--seed` and `--now` overwrites the same items; a fresh
  `--now` adds a new batch.
- `simulate-live` adds `--batch-size` reports every `--interval-seconds`, with ages
  0-10 minutes, until `--duration-minutes` elapses (default 10; `0` runs until Ctrl+C).
  It stops cleanly on Ctrl+C.
- Both scripts convert each report to the same stored-item shape as the report submission
  API: rounded coordinates, 3-hour TTL from `observedAtMs`, a synthetic `deviceHash`
  (SHA-256 of the generated report id; no real device exists) and `source: "SIM"`.
  `GET /v1/fog?source=SIM` reads them without mixing them with LIVE.
- The SIM view still uses the latest Open-Meteo forecast prior (`pk=FORECAST`); if no
  forecast has been fetched yet, the prior is unavailable and confidence stays low.
- **Not run here:** the workspace has no AWS credentials, so `seed-sim --write`,
  `simulate-live --write` and live DynamoDB reads were not exercised. Dry-run previews,
  typecheck, unit tests, `npm run eval` and the local SAM build were verified.

## Honest limitations

Kohra Radar is a hackathon prototype built around one honest idea: show uncertainty instead
of hiding it. These are the limits you should know before trusting anything on the map.

- **Crowd cold-start.** LIVE starts empty. With zero live reports the map is only the
  Open-Meteo forecast prior (or a cautious flat prior with low confidence if no forecast has
  been fetched yet), and the UI banner says so. A live map becomes useful only when enough
  people report within the 3-hour eligibility window; early on it will be sparse and faded,
  and cells with no nearby reports stay at the prior. Simulated demo data never fills this
  gap: it lives in a separate partition and is always labelled "Simulated demo data". The
  3-hour TTL is eventual, so expired items may briefly remain in the table but are ignored by
  the API.
- **Line-of-sight and reporting errors.** A report is one glance in the dark: darkness,
  glare, rain, an obstructed view, an unfamiliar landmark or a mis-tap can produce a wrong
  interval. The model limits the damage rather than eliminating it: every report keeps a 5%
  floor (`eps = 0.05`) so one outlier cannot veto the posterior, generic-band reports get
  weight 0.6, a landmark report is still only an interval between two selected landmarks,
  and weights decay with distance (Gaussian, L = 1500 m) and age (exponential, tau = 45 min).
  A crowd that is systematically biased (for example everyone overestimates on one road) is
  not detected. Landmark coordinates come from OpenStreetMap and are approximate: flyovers
  and large buildings are represented by a centre point, unnamed towers get tag-derived
  labels, and visibility to that point is not the same as visibility to the whole structure.
  Only 33.5% of grid cells have a ladder of 3+ landmarks; the other 66.5% fall back to seven
  coarse generic bands (0-50, 50-100, 100-200, 200-500, 500-1000, 1000-2000, 2000+ m). A
  report may be backdated up to 180 minutes through `observedAtMs` (with 5 minutes of future
  skew allowed), so a report's age is not proof of when it was sent.
- **GPS accuracy.** Landmark intervals are computed from the phone's reported position to
  OSM landmarks, so GPS error (typically metres to tens of metres in a city, worse in
  urban canyons) shifts both ends of the interval; a report taken with poor accuracy can
  describe a different spot than the user thinks. Stored coordinates are rounded to 4
  decimals (about 11 m). Reports with `accuracyM > 100` are downweighted by 0.7, but
  `accuracyM` is client-reported, has no upper cap, and a broken or dishonest client can
  understate it. There is no spoofing defence. Locations outside the Patna bounding box are
  rejected, which includes GPS drift just outside the edge. The app asks for a single fix;
  a fix from an indoor desk is still accepted if it falls inside the city.
- **Simulated evaluation.** The evaluation table above (and `npm run eval`) is synthetic
  from start to finish: a hand-built truth field, a deliberately noisy 3x3 forecast prior
  (lognormal, `sigma_ln = 0.45`) and synthetic reports with assumed error behaviour. It
  shows how the fusion engine behaves and whether its 80% intervals are roughly calibrated
  under those assumptions; it is **not** a measurement of real-world accuracy in Patna. No
  field data, real fog observation or official station record has been compared against the
  model. Coverage already falls below 80% in the sharp-gradient scenarios (73-78%), so
  intervals can be overconfident where fog edges are sharp; real forecast error, human error
  and GPS error are not in that table.
- **Greater Patna scope.** The app covers Patna and surrounding areas in one bounding box
  (25.45–25.75° N, 84.90–85.35° E). The landmark list covers the original city area, so
  reports farther out may use generic visibility bands. The wider 24x24 grid has coarser
  cells. Storage still uses one table and one partition per source. There are no accounts, no authentication and no push
  notifications. The device identity is a random ID in `localStorage`, so clearing the
  browser resets it. Per-device rate limiting is not implemented (see the implementation
  notes above); the only abuse control is API Gateway throttling at 50 burst / 20 req/s. The
  constant-size 24x24 grid, fixed city bounds and fixed configuration in `packages/core` are
  deliberate demo choices; a real deployment would need geohash-sharded partitions, more
  landmarks and more cities.
- **Forecast model coarseness.** The prior is the Open-Meteo hourly visibility forecast at
  nine points (3x3) across Patna, fetched every 30 minutes and sampled at the current UTC hour
  (the nearest hourly value within one hour). Weather-model visibility is coarse compared
  with a single road, misses
  hyperlocal radiation fog and river-bank patches, and is interpolated across the city with
  a simple inverse-distance weighting. The prior hedges this with 90% lognormal mass
  (`sigma_ln = 1.0`) and a 10% uniform component, and the model trusts the forecasts only as
  a starting point. If Open-Meteo fails, the previous forecast is kept (there is no 6-hour
  expiry on the stored forecast) and the drawer shows how many minutes ago it was fetched;
  with no forecast at all the prior is uniform and confidence stays low.

### Convoy Guard honest limitations

- **Only detects participating apps.** Convoy Guard only sees phones actively running the Convoy tab with location allowed; non-participating cars, trucks, bikes, and pedestrians are invisible.
- **No lane-level positioning.** Phone GPS (~3–10 m accuracy, ~1 Hz) cannot tell lanes apart. The ±20 m cross-track corridor test can misjudge parallel carriageways, service roads, slip roads, and flyovers as the same lane.
- **Oncoming and cross traffic are not alerted.** Oncoming vehicles (`|heading diff| > 150°`) are drawn dimmed on the radar but do not trigger collision alerts in this MVP; cross traffic is excluded.
- **Noisy GPS speed & braking detection.** Phone GPS speed at 1 Hz is noisy. Although smoothed with a 3-sample median filter, sudden-braking detection can still false-trigger or miss real stops (accelerometer fusion is future work).
- **Network latency adds delay.** Alerts travel phone -> API Gateway WebSocket -> Lambda -> DynamoDB -> `PostToConnection` -> phone. Warm RTT measured from India to `ap-south-1` was ~170 ms, while cold starts and poor cellular links add extra delay.
- **Fog visibility is an estimate, not a sensor measurement.** Convoy Guard uses the conservative `p10` from Part 1's crowd-and-Open-Meteo Bayesian fusion (cached 30 s per cell). When fog data is unavailable, no fog adjustment is applied.
- **Simulated evaluation only.** Both the offline `eval-convoy` table and the 9-vehicle `simulate-highway` runs use synthetic positions along a hand-defined Patna fallback polyline (`data/corridor/patna-corridor.json`, because Overpass returned 502). Real driving conditions, multipath GPS, and real human reaction times have not been field-tested.
- **Not a safety system.** Convoy Guard is a supplementary hackathon prototype and must never replace driver attention, safe speed, or vehicle safety systems. Do not interact with your phone while driving.

### Deployment and verification status

- **Deployed & smoke-tested on AWS (`ap-south-1`):** `kohra-radar` SAM stack including HTTP API, WebSocket API (`wss://s90blde426.execute-api.ap-south-1.amazonaws.com/prod`), all 11 Lambdas, all 5 DynamoDB TTL tables, EventBridge refresh rule, Open-Meteo fetch (`sampleCount: 9`), Amazon Location map/key (`HTTP 200`), and 9-vehicle live WebSocket `cruise`, `hazard`, and `brake` scenarios.
- **Verified locally:** **282 unit tests** (`@kohra/core` 119, `@kohra/api` 57, `@kohra/web` 106), typecheck, ESLint, Prettier, production Vite build, `sam validate --lint`, `sam build`, `npm run eval`, and `npm run eval-convoy`.
- **Still pending (manual):** Amplify Hosting deployment of `web/dist`, locking CORS to the Amplify origin, AWS Budget alert, `--fog=thick` DynamoDB re-seed after refreshing `aws login --profile kohra`, and real-phone E2E testing on a handset.
- **Smaller limits:** `web/dist` is about 1.27 MB of JavaScript (353 kB gzip), mostly
  MapLibre GL JS; map tiles need a network connection and there is no offline tile cache
  (the app only shows an offline notice). "Updated just now" comes from when the API built
  the response; the drawer shows the actual freshest-report age. This was built for the
  WeMakeDevs x AWS Winter Challenge and is not a safety-critical or navigation product.

## Convoy Guard offline evaluation (SIMULATED)

> **SIMULATED data only.** The table below is generated by `npm run eval-convoy` using a
> deterministic 1 Hz replay along `data/corridor/patna-corridor.json` (hand-defined synthetic
> fallback corridor inside Patna, 20 seeds, GPS sigma 3.5 m, speed sigma 0.35 m/s) against
> the pure `@kohra/core` functions. **It is NOT real-world validation.** No real vehicles,
> real phone GPS spikes, real fog observations or AWS resources are involved.

| Scenario                    | Runs | False warning/critical rate | False brake events | Missed alerts | Mean risk lead (s) | Mean brake lead (s) |
| --------------------------- | ---: | --------------------------: | -----------------: | ------------: | -----------------: | ------------------: |
| Cruise (no fog data)        |   20 |                        0.0% |                  0 |             — |                  — |                   — |
| Cruise (clear 1500 m)       |   20 |                        0.0% |                  0 |             — |                  — |                   — |
| Cruise (thick fog 80 m)     |   20 |                        0.0% |                  0 |             — |                  — |                   — |
| Hard brake (no fog data)    |   20 |                           — |                  — |             0 |               4.00 |                4.00 |
| Hard brake (clear 1500 m)   |   20 |                           — |                  — |             0 |               4.00 |                4.00 |
| Hard brake (fog 150 m)      |   20 |                           — |                  — |             0 |               5.00 |                4.00 |
| Hard brake (thick fog 80 m) |   20 |                           — |                  — |             0 |               5.00 |                4.00 |

In this synthetic replay, fog adjustment increases mean warning/critical lead time before
simulated contact from **4.00 s** to **5.00 s** (+1.00 s) with zero false alerts in cruise.
Real phone GPS speed glitches, urban canyons, parallel carriageways and network latency are
not captured here.

To replay 9 virtual vehicles over **real** WebSocket connections against the deployed stack:

```powershell
npx tsx scripts/simulate-highway.ts --ws-url=wss://<id>.execute-api.ap-south-1.amazonaws.com/prod --scenario=brake --fog=thick --table=<KohraTable>
```

## Prerequisites

- Node.js >= 22 (developed on Node 24)
- npm 11
- AWS CLI v2 and AWS SAM CLI (needed to deploy; see [DEPLOY.md](DEPLOY.md))

## Quick start

```bash
npm install
npm test
npm run eval
npm run build
npm run dev -w @kohra/web   # needs web/.env with VITE_API_URL and VITE_MAP_STYLE_URL
```

- [DEPLOY.md](DEPLOY.md) - deploy the backend, Amplify Hosting and SIM demo data; budget
  alert; troubleshooting.
- [DEMO.md](DEMO.md) - 3-minute video shot list, exact narration and recording checklist.
# Pan India coverage

The map and Convoy Guard now use local geographic tiles across the India coverage
envelope. Use the map's location button or pan to another area. Reports outside
the original Patna landmark dataset use generic visibility bands. The coverage
envelope is a rectangle and includes some neighbouring territory and sea.

See [Pan India implementation notes](docs/pan-india.md) for data layout, forecast
behaviour and deployment considerations. The older sections below describe the
original Patna prototype where indicated.

