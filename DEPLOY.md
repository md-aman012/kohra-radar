# Deploying Kohra Radar

Step-by-step commands to deploy the backend (AWS SAM), the web app (AWS Amplify Hosting),
simulated demo data and a budget alert, all in `ap-south-1` (Mumbai).

> **Verification status.** Every command in the local sections below was run in the
> development workspace: tests, typecheck, lint, Prettier, the Vite production build,
> `sam validate --lint`, `sam build` and the dry-run simulation scripts. **No AWS command in
> this file has been executed against a live account**: the workspace had no AWS credentials
> (`aws sts get-caller-identity` returned `NoCredentials`), so the stack, the Amplify app,
> the real Amazon Location tiles, the seeded SIM data and the phone test are all still
> pending. The AWS commands are written from the current official AWS CLI, SAM and
> CloudFormation documentation (checked December 2026) and from the AWS CLI 2.44.3 help
> text. If a step behaves differently in your account, the Troubleshooting section lists
> the likely cause first.

## What gets deployed

| Piece                   | Where                                | How                                         |
| ----------------------- | ------------------------------------ | ------------------------------------------- |
| API, Lambdas, table     | AWS account, `ap-south-1`            | `sam deploy` with `template.yaml`           |
| Forecast schedule       | EventBridge rule + Lambda            | in `template.yaml`                          |
| Amazon Location map/key | Amazon Location Service              | in `template.yaml`                          |
| Web app                 | AWS Amplify Hosting (manual deploy)  | `aws amplify` CLI, zip of `web/dist`        |
| SIM demo reports        | DynamoDB `REPORT#SIM` partition      | `seed-sim --write`, `simulate-live --write` |
| Budget alert            | AWS Budgets (account-level, not SAM) | console or `aws budgets create-budget`      |

Stack name `kohra-radar`, region `ap-south-1`. All backend resources are chosen to fit AWS
Free Tier allowances (DynamoDB on-demand, arm64 Lambda at 512 MB, 14-day log retention,
HTTP API with throttling burst 50 / rate 20 req/s, Amplify static hosting, Amazon Location
map). Free Tier terms and pricing change; check the current AWS pricing page for your
account and set the budget alert in step 8.

## Prerequisites

- Node.js >= 22 (developed on Node 24), npm 11
- AWS CLI v2 (developed with 2.44.3) and AWS SAM CLI
- `zip` and `curl` for the bash commands (Windows PowerShell commands are also given)
- AWS credentials for the target account with permissions for CloudFormation, S3 (SAM
  staging bucket), IAM (Lambda execution roles and the API Gateway CloudWatch role),
  Lambda, API Gateway, DynamoDB, EventBridge, CloudWatch Logs, Amazon Location Service and
  Amplify. AWS Budgets permission is only needed if you create the budget from the CLI.

Check credentials before starting:

```bash
aws sts get-caller-identity
aws configure get region   # optional; every command below passes --region explicitly
```

If `aws sts get-caller-identity` fails with `NoCredentials`, configure credentials first
(`aws configure`, `aws sso login` or environment variables). Never commit credentials or
put them in `web/.env`.

## 1. Local checks

Run from the repository root:

```bash
npm ci
npm test                      # 243 tests: core 92, API 49, web 102
npm run typecheck
npm run lint
npx prettier --check .
npm run eval                  # optional: prints the SIMULATED evaluation table
```

Validate and build the SAM application. The root `esbuild` devDependency must be on
`PATH` for SAM's esbuild bundling:

```bash
# bash
PATH="$PWD/node_modules/.bin:$PATH" sam validate --template-file template.yaml --region ap-south-1 --lint
PATH="$PWD/node_modules/.bin:$PATH" sam build --template-file template.yaml
```

```powershell
# PowerShell
$env:PATH = "$PWD\node_modules\.bin;$env:PATH"
sam validate --template-file template.yaml --region ap-south-1 --lint
sam build --template-file template.yaml
```

## 2. Deploy the backend (first pass)

The first deploy allows only the local dev origin. After Amplify Hosting exists you will
redeploy with the real Amplify origin added (step 6).

Generate a salt once and keep it in a password manager: every redeploy must pass the same
`DeviceHashSalt`. Losing it does not break stored reports, but devices are identified for
hashing/limiting purposes by `SHA-256(salt + deviceId)`, so a new salt changes every
device hash.

```bash
# bash
export AWS_REGION=ap-south-1
export STACK=kohra-radar
export DEVICE_HASH_SALT="$(openssl rand -hex 32)"   # save this value somewhere safe
# For later shells, restore the saved value instead: export DEVICE_HASH_SALT="<saved salt>"

PATH="$PWD/node_modules/.bin:$PATH" sam build
sam deploy --region "$AWS_REGION" \
  --parameter-overrides \
    DeviceHashSalt="$DEVICE_HASH_SALT" \
    AllowedOrigins="http://localhost:5173"
```

```powershell
# PowerShell
$env:AWS_REGION = "ap-south-1"
$env:STACK = "kohra-radar"
$env:DEVICE_HASH_SALT = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # save this value

$env:PATH = "$PWD\node_modules\.bin;$env:PATH"
sam build
sam deploy --region $env:AWS_REGION `
  --parameter-overrides `
    DeviceHashSalt=$env:DEVICE_HASH_SALT `
    AllowedOrigins="http://localhost:5173"
```

`samconfig.toml` supplies the stack name, `CAPABILITY_IAM`, `confirm_changeset = false`
and `resolve_s3 = true` (SAM creates a managed S3 staging bucket on the first deploy).

## 3. Read the stack outputs

```bash
# bash
export API_URL="$(aws cloudformation describe-stacks --stack-name "$STACK" --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)"
export TABLE_NAME="$(aws cloudformation describe-stacks --stack-name "$STACK" --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='TableName'].OutputValue" --output text)"
export MAP_NAME="$(aws cloudformation describe-stacks --stack-name "$STACK" --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='MapName'].OutputValue" --output text)"
export MAP_KEY_NAME="$(aws cloudformation describe-stacks --stack-name "$STACK" --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='MapApiKeyName'].OutputValue" --output text)"
export MAP_KEY="$(aws location describe-key --key-name "$MAP_KEY_NAME" --region "$AWS_REGION" \
  --query Key --output text)"

printf 'API_URL=%s\nTABLE_NAME=%s\nMAP_NAME=%s\nMAP_KEY_NAME=%s\n' "$API_URL" "$TABLE_NAME" "$MAP_NAME" "$MAP_KEY_NAME"
```

```powershell
# PowerShell
$env:AWS_REGION = "ap-south-1"
$env:STACK = "kohra-radar"

function Get-StackOutput([string]$Key) {
  aws cloudformation describe-stacks --stack-name $env:STACK --region $env:AWS_REGION `
    --query "Stacks[0].Outputs[?OutputKey=='$Key'].OutputValue" --output text
}

$API_URL = Get-StackOutput "ApiUrl"
$TABLE_NAME = Get-StackOutput "TableName"
$MAP_NAME = Get-StackOutput "MapName"
$MAP_KEY_NAME = Get-StackOutput "MapApiKeyName"
$MAP_KEY = aws location describe-key --key-name $MAP_KEY_NAME --region $env:AWS_REGION --query Key --output text

"API_URL=$API_URL"
"TABLE_NAME=$TABLE_NAME"
"MAP_NAME=$MAP_NAME"
"MAP_KEY_NAME=$MAP_KEY_NAME"
```

`aws location describe-key` prints the actual API key value; the CloudFormation output and
the `Ref` of the key resource only return the key name. The key is meant to be public in
the browser bundle and is restricted to `geo:GetMap*` on that one map.

## 4. Smoke-test the deployed API

```bash
# bash — all three checks print OK on success
curl -sS "$API_URL/v1/landmarks" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);if(j.count!==203||j.landmarks.length!==203)process.exit(1);console.log('landmarks OK:',j.count)})"

curl -sS -X POST "$API_URL/v1/reports" -H "content-type: application/json" \
  -d '{"deviceId":"deploy-smoke-001","lat":25.615,"lon":85.14,"accuracyM":12,"mode":"generic","genericBand":2}'

curl -sS "$API_URL/v1/fog?source=LIVE" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);if(j.cells.length!==576)process.exit(1);console.log('fog OK: source',j.source,'cells',j.cells.length,'forecast available:',j.forecast.available)})"
```

Expected:

- Landmarks: `count` 203.
- POST: HTTP `201` with `"source":"LIVE"`, an `interval` of `{"minM":100,"maxM":200}` for
  `genericBand: 2`, and never the submitted `deviceId` echoed back. Errors use
  `{"error":{"code":"...","message":"..."}}`.
- Fog: 576 cells. `forecast available` is `false` until the first forecast refresh runs.

Trigger the forecast refresh immediately instead of waiting up to 30 minutes for the
EventBridge rule:

```bash
# bash
aws lambda invoke --function-name "$STACK-refresh-forecast" --region "$AWS_REGION" \
  --cli-binary-format raw-in-base64-out --payload '{}' forecast-out.json
cat forecast-out.json    # expect {"ok":true,"fetchedAtMs":<ms>,"sampleCount":9}
rm -f forecast-out.json
```

```powershell
# PowerShell
aws lambda invoke --function-name "$env:STACK-refresh-forecast" --region $env:AWS_REGION `
  --cli-binary-format raw-in-base64-out --payload '{}' forecast-out.json
Get-Content forecast-out.json
Remove-Item forecast-out.json
```

Re-run the fog request: `forecast available` should now be `true` with `sampleCount` up to 9
(one Open-Meteo sample per point of the 3x3 grid). If the invoke reports a function error,
check `/aws/lambda/kohra-radar-refresh-forecast` in CloudWatch Logs; the previous stored
forecast is kept on failure.

CORS check from the API Gateway side (do this again after step 6 with the Amplify origin):

```bash
curl -sS -i -X OPTIONS "$API_URL/v1/reports" \
  -H "Origin: http://localhost:5173" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type" | head -n 20
```

Expect `access-control-allow-origin: http://localhost:5173`. A request with
`Origin: https://example.com` must **not** receive that header.

## 5. Build the web app for production

Both values are build-time Vite variables embedded in the bundle. `web/.env.example`
documents them. Process environment variables win over any `web/.env` / `web/.env.local`
file, so the commands below do not need a `.env` file; make sure no `.env.production*` file
in `web/` overrides anything else.

```bash
# bash
export VITE_API_URL="$API_URL"
export VITE_MAP_STYLE_URL="https://maps.geo.${AWS_REGION}.amazonaws.com/maps/v0/maps/${MAP_NAME}/style-descriptor?key=${MAP_KEY}"
npm run build -w @kohra/web
```

```powershell
# PowerShell
$env:VITE_API_URL = $API_URL
$env:VITE_MAP_STYLE_URL = "https://maps.geo.$($env:AWS_REGION).amazonaws.com/maps/v0/maps/$MAP_NAME/style-descriptor?key=$MAP_KEY"
npm run build -w @kohra/web
```

For the default stack this style URL is
`https://maps.geo.ap-south-1.amazonaws.com/maps/v0/maps/kohra-radar-map/style-descriptor?key=<API_KEY>`
(Maps V1, the API used by the `AWS::Location::Map` resource in `template.yaml`).

If `VITE_MAP_STYLE_URL` is missing in a production build, the app renders the fog grid on a
plain background with a visible "Basemap isn't configured" notice instead of using the
MapLibre demo style. The demo style is allowed only for local dev (`vite`), never for the
deployed build. Confirm the built bundle contains the Amazon Location host:

```bash
grep -l "maps.geo.ap-south-1.amazonaws.com" web/dist/assets/*.js
```

PowerShell: `Select-String -Path web/dist/assets/*.js -Pattern "maps.geo.ap-south-1.amazonaws.com" -List | Select-Object Path`.

## 6. Deploy the web app to AWS Amplify Hosting

This is a manual (no Git connection) prebuilt deployment: Amplify receives `web/dist` as a
zip and serves it; it does not run a build. The zip must contain the **contents** of
`web/dist` (`index.html` at the archive root), not the `dist` folder itself.

### 6a. Zip the build output

```bash
# bash
ZIP_FILE="${TMPDIR:-/tmp}/kohra-radar-web.zip"
rm -f "$ZIP_FILE"
(cd web/dist && zip -qr "$ZIP_FILE" .)
unzip -l "$ZIP_FILE" | head -n 10      # index.html must be at the top level
```

```powershell
# PowerShell
$ZIP_FILE = Join-Path $env:TEMP "kohra-radar-web.zip"
Compress-Archive -Path web/dist/* -DestinationPath $ZIP_FILE -Force
```

### 6b. Create the Amplify app and branch, upload, start the deployment

These are the classic Amplify Hosting CLI commands (`aws amplify ...`). They are still in
AWS CLI 2.44.3; the current AWS docs also present a newer `aws amplifygen3` flow and a
console drag-and-drop flow. If `aws amplify` is unavailable in your environment, the
console fallback is at the end of this section.

```bash
# bash
export APP_NAME=kohra-radar
export BRANCH=main

export APP_ID="$(aws amplify create-app --name "$APP_NAME" --platform WEB --region "$AWS_REGION" \
  --query 'app.appId' --output text)"
aws amplify create-branch --app-id "$APP_ID" --branch-name "$BRANCH" --stage PRODUCTION \
  --region "$AWS_REGION" --query 'branch.branchName' --output text

DEPLOYMENT_JSON="$(aws amplify create-deployment --app-id "$APP_ID" --branch-name "$BRANCH" --region "$AWS_REGION" --output json)"
export JOB_ID="$(node -p "JSON.parse(process.argv[1]).jobId" "$DEPLOYMENT_JSON")"
ZIP_UPLOAD_URL="$(node -p "JSON.parse(process.argv[1]).zipUploadUrl" "$DEPLOYMENT_JSON")"

# Upload to the pre-signed URL returned by create-deployment (no AWS auth header).
curl -sS -o /dev/null -w "zip upload HTTP %{http_code}\n" -X PUT -T "$ZIP_FILE" "$ZIP_UPLOAD_URL"

aws amplify start-deployment --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" \
  --region "$AWS_REGION" --query 'jobSummary.status' --output text
```

```powershell
# PowerShell
$env:APP_NAME = "kohra-radar"
$env:BRANCH = "main"

$createdApp = aws amplify create-app --name $env:APP_NAME --platform WEB --region $env:AWS_REGION --output json | ConvertFrom-Json
$APP_ID = $createdApp.app.appId
aws amplify create-branch --app-id $APP_ID --branch-name $env:BRANCH --stage PRODUCTION --region $env:AWS_REGION --query "branch.branchName" --output text

$deployment = aws amplify create-deployment --app-id $APP_ID --branch-name $env:BRANCH --region $env:AWS_REGION --output json | ConvertFrom-Json
$JOB_ID = $deployment.jobId
# curl.exe is the real curl on Windows; PowerShell's plain curl alias is not.
curl.exe -sS -o NUL -w "zip upload HTTP %{http_code}`n" -X PUT -T $ZIP_FILE $deployment.zipUploadUrl

aws amplify start-deployment --app-id $APP_ID --branch-name $env:BRANCH --job-id $JOB_ID --region $env:AWS_REGION --query "jobSummary.status" --output text
```

The upload should print `zip upload HTTP 200`. `create-deployment` and `start-deployment`
must happen within 8 hours of each other.

### 6c. Wait for the job and get the URL

```bash
# bash
aws amplify get-job --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" \
  --region "$AWS_REGION" --query 'job.summary.status' --output text
# repeat until it prints SUCCEED (FAILED / CANCELLED means check the Amplify console job log)

DEFAULT_DOMAIN="$(aws amplify get-app --app-id "$APP_ID" --region "$AWS_REGION" \
  --query 'app.defaultDomain' --output text)"
export APP_URL="https://${BRANCH}.${DEFAULT_DOMAIN}"      # https://main.<appId>.amplifyapp.com
printf 'APP_URL=%s\n' "$APP_URL"
```

```powershell
# PowerShell
aws amplify get-job --app-id $APP_ID --branch-name $env:BRANCH --job-id $JOB_ID --region $env:AWS_REGION --query "job.summary.status" --output text

$DEFAULT_DOMAIN = aws amplify get-app --app-id $APP_ID --region $env:AWS_REGION --query "app.defaultDomain" --output text
$APP_URL = "https://$($env:BRANCH).$DEFAULT_DOMAIN"
"APP_URL=$APP_URL"
```

Open `APP_URL` in a browser: the map should appear with the Amazon Location basemap, no dev
basemap notice, and no API errors (CORS still only allows `http://localhost:5173` in the
browser, so cross-origin API calls from the Amplify domain will fail until step 7).

**Console fallback:** AWS Amplify console -> **Create new app** -> **Deploy without Git**
-> **Drag and drop** -> app name `kohra-radar`, branch `main`, upload a zip of the contents
of `web/dist` -> **Save and deploy**. The URL has the form `https://main.<appId>.amplifyapp.com`.

## 7. Lock CORS to the Amplify origin

Redeploy the stack with the Amplify origin plus localhost, keeping the same salt. No
rebuild of the web app is needed.

```bash
# bash — pass the same DEVICE_HASH_SALT you saved in step 2
sam deploy --region "$AWS_REGION" \
  --parameter-overrides \
    DeviceHashSalt="$DEVICE_HASH_SALT" \
    AllowedOrigins="$APP_URL,http://localhost:5173"
```

```powershell
# PowerShell — restore $env:DEVICE_HASH_SALT from step 2 first
sam deploy --region $env:AWS_REGION `
  --parameter-overrides `
    DeviceHashSalt=$env:DEVICE_HASH_SALT `
    AllowedOrigins="$APP_URL,http://localhost:5173"
```

Origin values must have no trailing slash. Verify both the positive and the negative case:

```bash
# bash
curl -sS -i -X OPTIONS "$API_URL/v1/fog" \
  -H "Origin: $APP_URL" -H "Access-Control-Request-Method: GET" | grep -i "access-control-allow-origin"
# expect: access-control-allow-origin: https://main.<appId>.amplifyapp.com

curl -sS -i "$API_URL/v1/landmarks" -H "Origin: https://example.com" | grep -i "access-control-allow-origin"
# expect: no output (no allow-origin header for a foreign origin)
```

Reload the Amplify URL: the Live map should now load (empty-Live banner with the forecast
prior, or a neutral prior if the forecast refresh has not run yet).

## 8. Seed simulated demo data and check SIM mode

SIM reports live only in `pk=REPORT#SIM` with `source="SIM"` and never mix with LIVE data.
Dry-run first to see what would be written, then add `--write`:

```bash
# bash
npm run seed-sim -- --scenario=river_fog --count=120
npm run seed-sim -- --write --scenario=river_fog --count=120 --table="$TABLE_NAME" --region="$AWS_REGION"
```

```powershell
# PowerShell
npm run seed-sim -- --scenario=river_fog --count=120
npm run seed-sim -- --write --scenario=river_fog --count=120 --table=$TABLE_NAME --region=$env:AWS_REGION
```

Then confirm the API returns the SIM partition without touching LIVE:

```bash
# bash
for src in LIVE SIM; do
  curl -sS "$API_URL/v1/fog?source=$src" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);const withReports=j.cells.filter(c=>c.reportCount>0);console.log(j.source,'cells with reports:',withReports.length,'max reportCount:',Math.max(0,...j.cells.map(c=>c.reportCount)))})"
done
```

During the demo (or recording), drip fresh SIM reports so the map visibly updates:

```bash
# bash — 3 SIM reports every 15 s for 10 minutes (add --duration-minutes=0 to run until Ctrl+C)
npm run simulate-live -- --write --scenario=river_fog --batch-size=3 --interval-seconds=15 \
  --duration-minutes=10 --table="$TABLE_NAME" --region="$AWS_REGION"
```

If the SIM view looks flat, check that the forecast refresh ran (step 4) and that
`--scenario` matches what you seeded; SIM views use the same latest Open-Meteo forecast
prior as LIVE.

## 9. End-to-end test checklist

Run this on the deployed URL after steps 6-8.

1. **Desktop (or DevTools device mode):** open `APP_URL`.
   - Network requests for the map go to `maps.geo.ap-south-1.amazonaws.com` (not
     `demotiles.maplibre.org`), and no dev-basemap notice is shown.
   - Footer shows the Open-Meteo and OpenStreetMap attribution.
   - Header shows "Updated just now" / "Updated X min ago".
2. **Live view:** default source is Live. With no LIVE reports it shows the forecast prior
   and the "No live reports yet" banner. Tap a cell: the drawer opens with the plain-language
   median and 80% range, confidence chips, and the prior-vs-posterior chart.
3. **Report on a phone:** open `APP_URL` on a phone with location allowed **inside Patna**
   (the API rejects reports outside the city bbox with `OUTSIDE_SERVICE_AREA`). Tap
   **Report visibility** -> allow location -> tap the farthest visible landmark (or a
   generic band) -> **Confirm & submit** -> the thank-you screen shows the interval the
   server recorded. The Live map refreshes; the cell near the report should move toward the
   reported interval and gain confidence. A second report from the same phone inside 3
   minutes is accepted by the API (there is no per-device rate limit in this build; see the
   README limitations).
4. **Simulated view:** switch to **Simulated**. The "Simulated demo data" badge, the
   banner, and per-report "Simulated" tags in the drawer must be visible. Seeded cells show
   data; LIVE cells are not mixed in. With `simulate-live` running, tap refresh to see
   cells change.
5. **Language:** toggle to Hindi; the UI switches and stays Hindi after reload. Toggle back
   to English.
6. **Error handling:** turn on airplane mode after the map has loaded; the offline banner
   appears and reporting is blocked with an offline message. Deny location and confirm the
   clear denied message.
7. **No secrets/PII:** the POST response and DynamoDB items contain `deviceHash`, never the
   raw `deviceId`. Never commit `web/.env` or any exported key.

If any of these fails, use the Troubleshooting section. This checklist was **not** run in
the development workspace (no AWS credentials, no phone here); it is the test to perform
right after the first deployment.

## 10. AWS Budget alert

Budgets is account-level and is deliberately not part of `template.yaml` (deleting the
stack should not delete your billing guardrail).

**Console (recommended):** Billing and Cost Management -> **Budgets** -> **Create budget**
-> **Use a template (simplified)** or **Customize (advanced)** -> **Cost budget** -> set a
monthly amount you are comfortable with (for example USD 5) -> add an alert at 50% and
80% of actual spend and/or 100% of forecasted spend -> enter your email -> **Create
budget**. Confirm the subscription email AWS sends. A zero-spend budget (USD 1 with a 100%
alert) is a stricter alternative.

**CLI (optional):** create the two JSON files from the `aws budgets create-budget` CLI
reference in a temporary directory (not in this repository) and run:

```bash
aws budgets create-budget \
  --account-id "$(aws sts get-caller-identity --query Account --output text)" \
  --budget file://budget.json \
  --notifications-with-subscribers file://notifications-with-subscribers.json
```

`budget.json`:

```json
{
  "BudgetName": "kohra-radar-monthly",
  "BudgetLimit": { "Amount": "5", "Unit": "USD" },
  "TimeUnit": "MONTHLY",
  "BudgetType": "COST"
}
```

`notifications-with-subscribers.json` (replace the email address):

```json
[
  {
    "Notification": {
      "NotificationType": "ACTUAL",
      "ComparisonOperator": "GREATER_THAN",
      "Threshold": 80,
      "ThresholdType": "PERCENTAGE"
    },
    "Subscribers": [{ "SubscriptionType": "EMAIL", "Address": "you@example.com" }]
  }
]
```

Add a second notification object with `"Threshold": 50` for an earlier warning. Delete the
JSON files afterwards.

## 11. Redeploying later

**Web app only** (code or env change): repeat step 5, create a new zip (step 6a), then for
the existing app and branch:

```bash
# bash
DEPLOYMENT_JSON="$(aws amplify create-deployment --app-id "$APP_ID" --branch-name "$BRANCH" --region "$AWS_REGION" --output json)"
JOB_ID="$(node -p "JSON.parse(process.argv[1]).jobId" "$DEPLOYMENT_JSON")"
ZIP_UPLOAD_URL="$(node -p "JSON.parse(process.argv[1]).zipUploadUrl" "$DEPLOYMENT_JSON")"
curl -sS -o /dev/null -w "zip upload HTTP %{http_code}\n" -X PUT -T "$ZIP_FILE" "$ZIP_UPLOAD_URL"
aws amplify start-deployment --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" --region "$AWS_REGION" --query 'jobSummary.status' --output text
aws amplify get-job --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" --region "$AWS_REGION" --query 'job.summary.status' --output text
```

If you lost `APP_ID`, recover it with
`aws amplify list-apps --region ap-south-1 --query "apps[?name=='kohra-radar'].appId" --output text`.

**Backend only** (template or handler change): rebuild and redeploy with both overrides, the
same salt and the current allowed origins (`$APP_URL,http://localhost:5173`).

## 12. Cleanup

Only do this if you want to remove the deployment:

- Delete the Amplify app: `aws amplify delete-app --app-id "$APP_ID" --region ap-south-1`.
- Delete the SAM stack: `sam delete --stack-name kohra-radar --region ap-south-1` (or
  `aws cloudformation delete-stack --stack-name kohra-radar --region ap-south-1` and wait
  for it to finish). This removes the API, Lambdas, DynamoDB table, EventBridge rule, log
  groups, Amazon Location map and API key, and the IAM roles created by SAM.
- The SAM CLI's managed S3 staging bucket (`resolve_s3`) and any budget you created are not
  part of the stack; review and remove them separately if you no longer need them.

## 12. Part 2: Convoy Guard (WebSocket API, env & origin checks)

The same `template.yaml` stack now also deploys:

- **WebSocket API (`ConvoyWsUrl`):** `wss://<api-id>.execute-api.ap-south-1.amazonaws.com/prod`
  with routes `$connect`, `$disconnect`, `pos`, `hazard`, and `ping`.
- **DynamoDB TTL tables:** `ConvoyConnectionsTable` (2 h), `ConvoyVehiclesTable` (60 s),
  `ConvoyHazardsTable` (30 min), `ConvoyEventsTable` (2 h).
- **HTTP hazard routes on `KohraHttpApi`:** `GET /v1/hazards?lat&lon&radiusM`, `POST /v1/hazards`.

When building `web/` for Amplify Hosting, set all three Vite variables:

```powershell
$env:VITE_API_URL = "https://<http-api-id>.execute-api.ap-south-1.amazonaws.com"
$env:VITE_CONVOY_WS_URL = "wss://<ws-api-id>.execute-api.ap-south-1.amazonaws.com/prod"
$env:VITE_MAP_STYLE_URL = "https://maps.geo.ap-south-1.amazonaws.com/maps/v0/maps/kohra-radar-map/style-descriptor?key=<API_KEY>"
npm run build -w @kohra/web
```

**CORS & WebSocket origin note:** API Gateway HTTP API enforces `AllowedOrigins` on all HTTP routes (`/v1/fog`, `/v1/reports`, `/v1/landmarks`, `/v1/hazards`). API Gateway WebSocket APIs do not enforce CORS automatically; if you tighten access beyond the prototype, validate the `Origin` header inside the `$connect` Lambda against your Amplify domain and `http://localhost:5173`.

**Budget guardrail:** Keep the monthly AWS Budget alert (step 10, e.g. USD 5 at 50%/80% actual) enabled. Convoy Guard stays within Free Tier for short demos, and TTL automatically removes position items after 60 s, hazards after 30 min, and connections/events after 2 h.

**Live highway simulation against the deployed stack:**

```powershell
# Re-authenticate if your aws login session expired:
aws login --profile kohra --region ap-south-1

$env:AWS_PROFILE = "kohra"
$env:AWS_REGION = "ap-south-1"
npx tsx scripts/simulate-highway.ts `
  --ws-url="wss://<ws-api-id>.execute-api.ap-south-1.amazonaws.com/prod" `
  --scenario=brake --fog=thick --table="<KohraTable>" --duration-seconds=20
```

## Troubleshooting

| Symptom                                                             | Likely cause and fix                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sam build` fails with esbuild not found                            | `node_modules/.bin` is not on `PATH`. Use the `PATH` prefix from step 1 (or `$env:PATH` line on Windows).                                                                                                                                            |
| `sam deploy` asks for confirmation or parameters                    | Run from the repository root so `samconfig.toml` is read, and pass both `--parameter-overrides` shown above.                                                                                                                                         |
| `create-deployment` / `start-deployment` error                      | The two calls must be within 8 hours. Quote the zip upload URL in bash; on Windows use `curl.exe`, not the `curl` alias. An upload other than HTTP 200 means the URL expired: create a new deployment.                                               |
| Amplify URL shows `Access Denied` or a blank page                   | The zip contains the `dist` folder instead of its contents. `index.html` must be at the archive root (check `unzip -l "$ZIP_FILE"` / `tar -tf`).                                                                                                     |
| App shows "Map API isn't configured"                                | `VITE_API_URL` was not set during the production build. Rebuild with step 5 and redeploy.                                                                                                                                                            |
| App shows "Basemap isn't configured" in production                  | `VITE_MAP_STYLE_URL` was missing during the build. Set the full Amazon Location style descriptor URL including the key and rebuild.                                                                                                                  |
| App shows "Development basemap" notice                              | You are running the dev server (`npm run dev`), which falls back to MapLibre demo tiles. Deployed builds do not.                                                                                                                                     |
| Browser console CORS error                                          | `AllowedOrigins` does not include the exact Amplify origin (no trailing slash). Redeploy with `AllowedOrigins="$APP_URL,http://localhost:5173"` and hard-refresh the page.                                                                           |
| Map area is blank/plain but fog colours show                        | Amazon Location tiles failed to load (wrong key, wrong map name or region). Check `MAP_NAME`, the style URL host `maps.geo.ap-south-1.amazonaws.com`, and the key value from `aws location describe-key`. The app shows a basemap notice with retry. |
| `forecast available: false` for a long time                         | Invoke `kohra-radar-refresh-forecast` manually (step 4) and read CloudWatch Logs `/aws/lambda/kohra-radar-refresh-forecast`. A failed refresh keeps the old forecast and logs `forecast_refresh_failed`.                                             |
| Fog request returns 400 `INVALID_SOURCE`                            | Use `?source=LIVE` or `?source=SIM` (the value is case-sensitive).                                                                                                                                                                                   |
| Report returns 400 `OUTSIDE_SERVICE_AREA` / `LANDMARK_OUT_OF_RANGE` | The report must be inside the Patna bounding box and landmark IDs must be valid for that location; the web app maps these codes to readable messages.                                                                                                |
| SIM view shows no reports                                           | `seed-sim` wrote to a different table/region or the reports aged past 3 hours (eligibility window and TTL). Re-run with `--table` and `--region ap-south-1`.                                                                                         |
| Hindi text appears garbled in a Windows terminal                    | Windows PowerShell console encoding; the files and UI are UTF-8. Check the browser, not `Get-Content` output.                                                                                                                                        |
