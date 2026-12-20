# Kohra Radar demo video (3:00)

Shot list and exact narration for the WeMakeDevs x AWS Winter Challenge submission.

> **Status: not recorded yet.** This script assumes the stack and web app have been
> deployed by following [DEPLOY.md](DEPLOY.md). The development workspace had no AWS
> credentials, so no deployed URL, no seeded SIM data and no real phone test existed when
> this script was written, and none of the shots below have been captured. Do not record the
> architecture segment or describe Kohra Radar as live until DEPLOY.md steps 2-7 have
> actually succeeded. If a fact changes when you deploy (for example an error you had to fix
> or a service you could not use), change the narration to match reality before recording.

## Timing and word budget

Total: 3:00. Narration is about 430 words, roughly 145 words per minute (segments 5-6 are the
densest at about 155). That is brisk but normal for a product demo. Read it aloud once with a
timer before recording and trim words (never the Simulated labels) if you run long.

| Time      | Beat                      | Must show                                                                                        |
| --------- | ------------------------- | ------------------------------------------------------------------------------------------------ |
| 0:00-0:20 | Problem                   | Fog is hyperlocal; forecasts are coarse                                                          |
| 0:20-0:50 | Who it is for             | Patna map, confidence legend, "Updated just now", English/Hindi                                  |
| 0:50-1:30 | Live report flow          | Phone: GPS -> landmark ladder -> one tap -> confirm -> thank-you interval -> map updates         |
| 1:30-2:10 | Fusion working            | Simulated view: prior-only grid sharpens as SIM reports arrive; drawer prior-vs-posterior chart  |
| 2:10-2:40 | Architecture on AWS       | Diagram naming Amplify Hosting, API Gateway, Lambda, DynamoDB, EventBridge, Amazon Location, SAM |
| 2:40-3:00 | Honest limitations + next | Six limitations, then what comes next                                                            |

## Updated 3:00 dual-part beat sheet (Fog Map + Convoy Guard)

| Time      | Beat                      | Must show                                                                                                              |
| --------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 0:00-0:20 | Problem                   | Hyperlocal fog + blind highway driving in Patna; forecasts are too coarse                                              |
| 0:20-0:50 | Part 1: Fog Map           | Live Patna map on Amazon Location tiles, confidence legend, EN/HI toggle, cell drawer prior-vs-posterior chart         |
| 0:50-1:15 | Part 1: One-tap report    | Phone: GPS -> landmark ladder -> tap -> confirm -> thank-you interval (clearly state LIVE vs test location)            |
| 1:15-1:45 | Part 2: Convoy Guard live | Switch to `[Convoy]` tab -> Safety notice -> **Join simulated highway** while `simulate-highway --scenario=brake` runs |
| 1:45-2:15 | Brake + Fog + Why panel   | Lead vehicle brakes hard -> red **Hard braking ahead!** alert + spoken warning -> open **Fog & risk details** chart    |
| 2:15-2:40 | Hazard + AWS architecture | Tap **Stopped vehicle** (show 5 s Undo) -> unified Mermaid architecture diagram (HTTP + WebSocket + 5 TTL tables)      |
| 2:40-3:00 | Honest limitations + next | Participating apps only, ~3-10 m GPS (no lane level), oncoming unalerted, simulated eval only, geohash sharding next   |

## Before you record

### Accounts and deployment

- [ ] You have completed [DEPLOY.md](DEPLOY.md) steps 1-7 and opened `$APP_URL` on a desktop
      browser. The map renders Amazon Location tiles (Network tab shows
      `maps.geo.ap-south-1.amazonaws.com`, no dev-basemap notice) and the Live map loads with
      no CORS errors.
- [ ] The forecast refresh has run at least once (invoke `kohra-radar-refresh-forecast` as in
      DEPLOY.md step 4). The Live and Simulated views should show a forecast prior, not the
      flat neutral prior.
- [ ] `aws sts get-caller-identity` works in the terminal you will use for seeding, and
      `TABLE_NAME`, `API_URL`, `APP_URL` are known.

### Prepare the Simulated view for a clean before/after

The SIM segment works best when the Simulated view starts with **zero** SIM reports (pure
forecast prior, faded and hatched) and reports arrive during the take. A freshly deployed
stack is already in that state. If you already ran `seed-sim` / `simulate-live`, remove the
old SIM reports first, or wait for them to age out (they are ignored after 3 hours):

```bash
# bash - OPTIONAL: deletes ONLY pk=REPORT#SIM items (never touches REPORT#LIVE)
for sk in $(aws dynamodb query --table-name "$TABLE_NAME" \
  --key-condition-expression "pk = :pk" \
  --expression-attribute-values '{":pk":{"S":"REPORT#SIM"}}' \
  --projection-expression "sk" \
  --region ap-south-1 --query "Items[].sk.S" --output text); do
  aws dynamodb delete-item --table-name "$TABLE_NAME" \
    --key "{\"pk\":{\"S\":\"REPORT#SIM\"},\"sk\":{\"S\":\"$sk\"}}" --region ap-south-1 > /dev/null
done
```

The DynamoDB console works too: open the table, find items with `pk = REPORT#SIM`, delete
them. If a query has more than one page (several hundred reports), repeat the loop.

Then check both views in the browser: Live is empty or has only your own reports; Simulated
shows the prior with no SIM reports.

### Recording kit

- [ ] Desktop browser at 1920x1080 (or 1440x900), browser zoom 100-125% so the map, legend
      and header are readable. Close personal tabs and bookmarks; use a clean browser profile
      with no extensions.
- [ ] Phone with screen recording enabled (Android: built-in screen recorder or `adb
shell screenrecord`; iPhone: Screen Recording in Control Center, then crop/mirror in the
      edit). A physical second camera pointed at the phone screen works too, but make sure
      the screen is legible and the "Simulated demo data" label is never shown on the phone
      during segment 3; that segment is LIVE data only.
- [ ] Preferred for segment 3: a phone physically inside Patna with location allowed, so the
      report is a genuine on-location LIVE report. If you cannot be in Patna, use an Android
      device with a mock location set to central Patna (for example 25.6150, 85.1400, which
      has a five-landmark ladder) and say "with a test location in Patna" or add the caption
      "Screen recording with test location in Patna". Do not present a mocked location as a
      real field test.
- [ ] A second terminal ready to run `simulate-live` during segment 4, and network access
      for the browser (phone hotspot or Wi-Fi).
- [ ] Architecture visual: render the Mermaid diagram from [README.md](README.md#architecture)
      to a 1920x1080 image (GitHub preview, mermaid.live, or the VS Code Mermaid preview) and
      open it full-screen, or build one clean slide with the same boxes.
- [ ] Microphone test and a 5-second test recording. Check that the "Simulated demo data"
      badge and banner are legible at the resolution you will export.

### Data commands to keep handy

```bash
export TABLE_NAME="$(aws cloudformation describe-stacks --stack-name kohra-radar --region ap-south-1 \
  --query "Stacks[0].Outputs[?OutputKey=='TableName'].OutputValue" --output text)"

# Start this when segment 4 begins (3 min max; Ctrl+C stops after the current batch).
npm run simulate-live -- --write --scenario=river_fog --batch-size=5 \
  --interval-seconds=5 --duration-minutes=3 --table="$TABLE_NAME" --region=ap-south-1
```

`batch-size=5` every 5 seconds puts about 40 fresh SIM reports into `REPORT#SIM` during the
40-second segment. The app does not cache fog responses (`cache: "no-store"` and
`Cache-Control: no-store`), so each press of the refresh button shows the newest batch. The
app also auto-refreshes every 60 seconds while the tab is visible; do not rely on that alone
for the 40-second take, press refresh yourself.

After the take, leave `simulate-live` running if you want more motion for B-roll, then stop it
with Ctrl+C. If you re-record, reset the SIM partition as above so the before/after is clean.

## Shot list and script

### Segment 1 - 0:00-0:20 - The problem

**Shot list**

| Time      | Shot                                                                                                                                                                                                                 |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00-0:04 | Title card over blurred/dimmed fog footage or a photo of a foggy Patna road at dawn: **Kohra Radar** - "Live fog visibility for Patna, from one-tap crowd reports".                                                  |
| 0:04-0:13 | Footage (or a still photo) of a road in dense morning fog; lower-third text: "One road: blind at 50 m". Cut/crossfade to a clearer street or an open map with a single flat forecast colour: "3 km away: just hazy". |
| 0:13-0:20 | Simple full-screen graphic: one flat forecast blob over Patna labelled "Forecast: one coarse number" against an outline of the city grid.                                                                            |

Use your own fog footage/photo or a properly licensed Creative Commons image with credit in
the description. If you have none, use the flat-forecast graphic for the whole 20 seconds;
do not use unlicensed news footage.

**Exact narration**

> Fog doesn't cover a city evenly. One road can be blind at fifty metres while three
> kilometres away it's just hazy. Weather forecasts give one coarse number for the whole
> area. So drivers, commuters and school buses leave home without knowing what's actually
> outside their street.

**Recording notes**

- Read slowly and evenly; this is the only calm beat of the video.
- The word "fifty metres" should land with the "One road" text on screen.

### Segment 2 - 0:20-0:50 - Who it is for

**Shot list**

| Time      | Shot                                                                                                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:20-0:28 | Screen recording of the desktop map, Live view, fully loaded (no browser chrome). Slow zoom on the header and the coloured grid with the legend open. Overlay text: "Highway drivers · Early-morning commuters · School bus operators". |
| 0:28-0:38 | Highlight the legend: six fog categories (Very dense fog -> Clear) and the confidence key ("Faded and hatched cells are less certain"). Circle one high-confidence and one low-confidence cell.                                         |
| 0:38-0:45 | Click the Hindi toggle in the header for two seconds (UI switches to Hindi), then toggle back to English. Keep the clicks audible or add a soft click.                                                                                  |
| 0:45-0:50 | Point/highlight the status bar: "Updated just now" (or "Updated X min ago") and the Live banner "No live reports yet - the map shows the Open-Meteo forecast prior."                                                                    |

**Exact narration**

> Kohra Radar is for anyone travelling through a Patna winter morning: highway drivers,
> early-morning commuters, and school bus operators deciding whether it's safe to leave. It's
> a mobile-first map in English and Hindi. Each grid cell shows estimated visibility with an
> honest confidence level. Faded, hatched cells are less certain. And the top says how fresh
> the data is. With no reports, you're only seeing the weather forecast, and the map tells you
> that.

**Recording notes**

- If your Live map already has reports from step 9 of DEPLOY.md, the banner will not show
  the "No live reports yet" message. Either reset `REPORT#LIVE` the same way as `REPORT#SIM`
  (optional; never delete LIVE items on a real deployment), or skip showing the banner and
  keep the "Updated just now" highlight. Do not fake the banner.
- The sentence "With no reports, you're only seeing the weather forecast" must match what is
  on screen: show the banner while saying it if you can.

### Segment 3 - 0:50-1:30 - Live report flow on a phone

**Shot list**

| Time      | Shot                                                                                                                                                                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0:50-0:54 | Phone screen recording, portrait. Live map. Finger taps the **Report visibility** button.                                                                                                                                                              |
| 0:54-1:00 | "Getting your location..." state, then the landmark ladder: up to seven landmarks (one per distance band, nearest first) with icon, name and distance, plus **None visible** and **All visible** at the bottom. Overlay text: "One tap = an interval". |
| 1:00-1:08 | Finger pauses, then taps the **farthest landmark clearly visible** (not "All visible" unless every landmark really is visible). Hold on the confirm card: "Recorded as visibility: X m to Y" (or the unbounded wording), with **Confirm & submit**.    |
| 1:08-1:14 | Tap **Confirm & submit**; "Sending..."; the thank-you screen with "Visibility recorded" and the interval the server returned. Hold long enough to read the numbers.                                                                                    |
| 1:14-1:22 | Close the sheet. The Live map refreshes ("Updated just now"); pan/zoom toward the report location and tap the cell near it. The drawer shows the report count and the prior-vs-posterior chart. Do not switch to Simulated in this segment.            |
| 1:22-1:30 | Back to the Live map overview, finger tapping refresh once. Overlay text: "No account · No photos · Server recomputes the interval".                                                                                                                   |

**Exact narration**

> Here's the whole report flow on a phone. I tap Report visibility. It asks for one GPS fix,
> then shows nearby landmarks - towers, flyovers, temples - sorted by distance. I tap the
> farthest landmark I can clearly see. Or None visible, or All visible. That one tap becomes
> an interval: between the last landmark I can see and the next one I can't. I confirm, and
> the server recalculates the interval and records it. The thank-you screen shows exactly what
> was stored. No typing, no photos, no account.

**Recording notes**

- The tap must be real: choose the landmark a person could plausibly see from the recording
  position (or from the test location). If you pick "All visible" the interval is unbounded
  above; if you pick "None visible" it is 0 to the nearest landmark. Any of the three is a
  valid demo; the farthest-visible landmark shows the landmark-mode interval best.
- If the location is outside Patna the app shows "You seem to be outside Patna" and no
  report is sent; see "Before you record" for the test-location option.
- If your phone has fewer than three ladder landmarks within 2 km it falls back to the seven
  generic bands ("Roughly how far can you see?"). That is still a valid one-tap flow; narrate the same
  words and do not claim landmarks are on screen.
- Do not show the Simulated badge in this segment. If you previously switched to Simulated,
  switch back to Live, which clears the simulated cells.
- A short pre-roll before tapping Report visibility (1-2 seconds) helps the editor cut cleanly.

### Segment 4 - 1:30-2:10 - Map sharpening as simulated reports arrive, and the fusion chart

This is the "show the fusion working" moment. Every frame of this segment must keep the
**"Simulated demo data"** badge in the status bar and the banner on screen. If you punch in or
crop, keep or recreate the label as a caption; never present these cells as real reports.

**Shot list**

| Time      | Shot                                                                                                                                                                                                                                                                                                                                                                              |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1:30-1:36 | Desktop screen recording, **Simulated** selected. The map shows the prior only: uniform-ish faded, hatched cells. The "Simulated demo data" badge and full-width banner are clearly visible (do not crop them). Overlay text: "Simulated demo data: synthetic reports from a known fog field". Start `simulate-live` in the terminal.                                             |
| 1:36-1:46 | Press refresh once there are fresh batches. The map re-renders: cells near the new reports turn saturated, hatching disappears, confidence rises (scenario `river_fog`: a dense fog bank along the Ganga, clearer to the south). Press refresh again around 1:46.                                                                                                                 |
| 1:46-1:52 | A third refresh around 1:52; the fog bank shape is now clear. Overlay text: "More reports -> sharper posterior".                                                                                                                                                                                                                                                                  |
| 1:52-2:06 | Tap a cell inside the sharpened fog bank. The drawer opens: plain-language range ("About X, probably between Y and Z"), confidence chip, report count/freshness, and the inline SVG chart. Zoom/highlight the chart: grey dashed line = Forecast prior, teal area = After crowd reports. Hold at least 4 seconds on the chart. Mention the "Simulated" tag on the listed reports. |
| 2:06-2:10 | Hold on the chart, then cut to the architecture diagram.                                                                                                                                                                                                                                                                                                                          |

**Exact narration**

> Now watch the map learn. These are simulated demo reports - the badge and banner say so -
> generated from a known synthetic fog field. At first, cells carry only the forecast prior:
> faded, hatched, low confidence. As new reports arrive and I refresh, the posterior sharpens
> around them. Tap a cell to see why. This chart overlays the forecast prior, the grey dashed
> line, with the posterior after reports, the teal area. The prior is wide; the posterior
> narrows. That's Bayesian fusion at work, and the drawer lists the reports that moved it.

**Recording notes**

- If SIM is not empty when you start, the "At first, cells carry only the forecast prior"
  line will be inaccurate. Reset the SIM partition (see "Before you record") or change the
  line to "Cells far from any report still carry only the forecast prior."
- Make sure the choose-a-cell happens in a cell that actually has `reportCount > 0` so the
  posterior visibly differs from the prior. Zoom in if needed; the drawer lists reports with
  the "Simulated" tag.
- `simulate-live` writes to DynamoDB from your terminal; keep its window off-screen and let
  it run in the background. If batches are slow to appear, press refresh once more; a cell
  needs at least one report within range to change.
- Do not run `seed-sim` with 120 reports for this take unless you first explain the starting
  state; the prior-only -> sharpened comparison is clearer and matches the narration.

### Segment 5 - 2:10-2:40 - Architecture on AWS

**Shot list**

| Time      | Shot                                                                                                                                                                                                        |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2:10-2:14 | Full architecture diagram (from README, rendered). Browser/Amplify Hosting box highlighted.                                                                                                                 |
| 2:14-2:22 | Highlight API Gateway, then each of the three request-path Lambdas in turn as they are named: `submit-report`, `list-landmarks`, `get-fog`. Draw attention to "Bayesian fusion on 24x24 grid" on `get-fog`. |
| 2:22-2:27 | Highlight the DynamoDB box: `REPORT#LIVE`, `REPORT#SIM`, `FORECAST`, on-demand, TTL.                                                                                                                        |
| 2:27-2:33 | Highlight EventBridge -> `refresh-forecast` -> Open-Meteo -> DynamoDB (and add on-screen "every 30 min").                                                                                                   |
| 2:33-2:40 | Highlight Amazon Location Service (map + restricted API key) and add the on-screen caption "AWS SAM · ap-south-1 · all ARM64 Lambdas".                                                                      |

Overlay labels as they are spoken: "Amplify Hosting - serves the web app", "API Gateway HTTP
API - CORS + throttling", "Lambda x4 - arm64, 512 MB", "DynamoDB - on-demand + TTL",
"EventBridge - every 30 min", "Amazon Location - map tiles", "AWS SAM - infrastructure as
code". Mention CloudWatch Logs in the edit notes or on the diagram only; it is already on the
diagram.

**Exact narration**

> Everything runs serverless on AWS, deployed with AWS SAM. AWS Amplify Hosting serves the
> React and MapLibre app. Amazon API Gateway gives one HTTPS endpoint with CORS and
> throttling, calling three AWS Lambda functions: submit a report, serve the landmark ladder,
> and run the Bayesian fusion. Amazon DynamoDB stores live and simulated reports separately,
> with TTL. Amazon EventBridge triggers a fourth Lambda every thirty minutes to refresh the
> Open-Meteo forecast. Amazon Location Service serves the map tiles.

**Recording notes**

- Say the full service names exactly as written; judges are listening for them.
- The diagram in README also shows CloudWatch Logs (14-day retention) and the seeding
  scripts writing `REPORT#SIM`; leave them on screen, no narration needed.
- Do not add services to the slide that `template.yaml` does not contain (no Cognito, no S3
  website, no CloudFront distribution of our own, no `/v1/health`).

### Segment 6 - 2:40-3:00 - Honest limitations and what comes next

**Shot list**

| Time      | Shot                                                                                                                                                                                                                                                                                                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2:40-2:52 | Return to the map screen (the Simulated badge/banner still visible if the Simulated view is on screen) or the architecture diagram; overlay a short list that appears line by line with the narration: "Crowd cold-start · One-tap line-of-sight errors · GPS accuracy · Simulated evaluation · Single city · Coarse forecast". |
| 2:52-3:00 | End card: **Kohra Radar** - "Live fog visibility for Patna" - `https://main.<appId>.amplifyapp.com` (your real deployed URL) - "Built with AWS SAM, Lambda, API Gateway, DynamoDB, EventBridge, Amazon Location Service, Amplify Hosting". Final fade.                                                                          |

**Exact narration**

> Kohra Radar is honest about what it isn't. It needs reporters to beat the forecast: the
> cold-start problem. A tap can be wrong: darkness or glare fools the eye. Phone GPS is
> approximate. Our evaluation is simulated, not real-world accuracy. And it covers one city.
> Next: a Patna pilot and real-world validation.

**Recording notes**

- If you cannot fit the last sentence comfortably, drop "Next: a Patna pilot and real-world
  validation" to the end card as text rather than speeding up.
- End card must use the real deployed URL (from DEPLOY.md step 6c), not a placeholder.
- Do not say "real-time" or "accurate to X metres"; those claims are not supported.

## Full narration (teleprompter copy)

Read this straight through; the brackets are not spoken. Target 3:00.

> **[0:00]** Fog doesn't cover a city evenly. One road can be blind at fifty metres while
> three kilometres away it's just hazy. Weather forecasts give one coarse number for the whole
> area. So drivers, commuters and school buses leave home without knowing what's actually
> outside their street.
>
> **[0:20]** Kohra Radar is for anyone travelling through a Patna winter morning: highway
> drivers, early-morning commuters, and school bus operators deciding whether it's safe to
> leave. It's a mobile-first map in English and Hindi. Each grid cell shows estimated
> visibility with an honest confidence level. Faded, hatched cells are less certain. And the
> top says how fresh the data is. With no reports, you're only seeing the weather forecast, and
> the map tells you that.
>
> **[0:50]** Here's the whole report flow on a phone. I tap Report visibility. It asks for one
> GPS fix, then shows nearby landmarks - towers, flyovers, temples - sorted by distance. I tap
> the farthest landmark I can clearly see. Or None visible, or All visible. That one tap
> becomes an interval: between the last landmark I can see and the next one I can't. I
> confirm, and the server recalculates the interval and records it. The thank-you screen
> shows exactly what was stored. No typing, no photos, no account.
>
> **[1:30]** Now watch the map learn. These are simulated demo reports - the badge and banner
> say so - generated from a known synthetic fog field. At first, cells carry only the forecast
> prior: faded, hatched, low confidence. As new reports arrive and I refresh, the posterior
> sharpens around them. Tap a cell to see why. This chart overlays the forecast prior, the
> grey dashed line, with the posterior after reports, the teal area. The prior is wide; the
> posterior narrows. That's Bayesian fusion at work, and the drawer lists the reports that
> moved it.
>
> **[2:10]** Everything runs serverless on AWS, deployed with AWS SAM. AWS Amplify Hosting
> serves the React and MapLibre app. Amazon API Gateway gives one HTTPS endpoint with CORS and
> throttling, calling three AWS Lambda functions: submit a report, serve the landmark ladder,
> and run the Bayesian fusion. Amazon DynamoDB stores live and simulated reports separately,
> with TTL. Amazon EventBridge triggers a fourth Lambda every thirty minutes to refresh the
> Open-Meteo forecast. Amazon Location Service serves the map tiles.
>
> **[2:40]** Kohra Radar is honest about what it isn't. It needs reporters to beat the
> forecast: the cold-start problem. A tap can be wrong: darkness or glare fools the eye. Phone
> GPS is approximate. Our evaluation is simulated, not real-world accuracy. And it covers one
> city. Next: a Patna pilot and real-world validation.

## Editing and honesty checklist

- [ ] Runtime is 3:00 or less (the brief is a 3-minute video; trim dead air, not the SIM
      labels).
- [ ] Every frame that shows Simulated data shows the **"Simulated demo data"** badge and/or
      banner, or a burned-in caption saying "Simulated demo data". Narration in segment 4
      explicitly says the reports are simulated.
- [ ] No LIVE frame shows the Simulated badge or banner, and no frame implies that SIM cells
      are real weather or real people.
- [ ] The phone report is a real submission to the deployed API (the thank-you interval comes
      from the server response). If a test location was used, that is disclosed in narration
      or a caption.
- [ ] Service names in segment 5 match what is actually deployed (check the CloudFormation
      stack resources).
- [ ] The end card URL is the real Amplify URL and was opened successfully on a phone.
- [ ] On-screen text and any captions are legible at 1080p and in the 360p preview.
- [ ] Audio is normalised (around -16 LUFS for web); voice is clear over any music (a quiet
      bed at most; no music is fine).
- [ ] Export as MP4 (H.264 + AAC), 1920x1080, 30 fps; upload and check the processed video
      plays with captions/labels readable.
- [ ] Description/credits list: Open-Meteo (weather data, CC BY 4.0), OpenStreetMap
      contributors (map data, ODbL 1.0), Amazon Location Service / Esri (basemap), and the
      source for any fog footage or photo used in segment 1.

## Contingencies

- **Phone cannot get a fix or is outside Patna:** the app shows a specific message for
  denied, timed-out, unavailable, unsupported or outside-Patna location. Fix the location /
  permission and re-record segment 3; do not stage a thank-you screen that the server did not
  produce.
- **SIM view does not sharpen:** check that `simulate-live --write` is still running, that it
  targets the right `TABLE_NAME` in `ap-south-1`, and that the forecast refresh ran. Refresh
  the page and check the drawer report count. If the forecast fetch failed (Open-Meteo
  outage), the prior is the flat neutral one and confidence stays low; wait for the next
  30-minute refresh or invoke `kohra-radar-refresh-forecast` manually, then re-record.
- **You cannot deploy before the deadline:** do not record segment 5 as if the backend were
  live. Deploying is the point of the submission; DEPLOY.md is the shortest verified path.
