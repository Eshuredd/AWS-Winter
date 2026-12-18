# Kohra Chain-Stop — project rules

Solo entry for Bharat Builds Winter Hacks (WeMakeDevs × AWS). Event: Thu 17 Dec 2026 8 AM → Sun 20 Dec midnight IST. **Submit by Sun 8 PM.**

**Source of truth:** `docs/SPEC.md` (scope, rules, architecture, tests, video). If code and spec disagree, the spec wins, or we change the spec on purpose and say so. Every number in the spec is a starting value to tune, not a result.

## Stack (do not add to it without asking)

- AWS SAM, one `template.yaml`. Region **ap-south-1** only.
- Lambdas: **Python 3.12**. Use the boto3 that ships with the runtime. No other runtime deps unless unavoidable.
- API Gateway **HTTP API**. Ingest checks a shared-secret header (HTTP APIs have no API keys).
- DynamoDB (positions with TTL, incidents, warnings, replay results).
- Step Functions **Standard**: one run per incident, 10 s loop, 2 h hard cap.
- Amazon Location: tracker (connected vehicles only), geofence collection (one strip per incident), maps (Standard style, India political view `IND`, API key restricted to our site).
- EventBridge: Location geofence events, rule filtered to **ENTER only** → warn Lambda.
- Polly: voice **Kajal**, engine **neural**, language **hi-IN**, format **`ogg_opus`** (not ogg_vorbis), sent with Telegram **sendVoice**.
- S3 + CloudFront: the static page.
- Frontend: **one static page, two panels** (left: simulator, right: control centre), MapLibre GL JS. No framework, no build step.
- Credit OpenStreetMap for the route: "© OpenStreetMap contributors, ODbL" in the page and README.

## Code layout

```
docs/SPEC.md
template.yaml
src/rules/        pure Python: detection, queue, zone, carriageway, warning eligibility, close. NO boto3, NO env, NO I/O.
src/handlers/     thin Lambda handlers: parse event → call rules → talk to AWS
tests/            pytest, tests the rules package only (no AWS, no mocks of AWS)
web/              index.html + sim.js (simulator), control.js (control centre), views.js (map, lane view), app.js (wiring)
scripts/          route prep, run_sim.mjs (headless simulator), deploy_web.sh, measure.py (numbers for README), dev_server.py
data/             route GeoJSON derived from OSM
```

- **Rules are pure functions** with pytest tests, kept apart from AWS code. Handlers stay thin; logic in a handler that could be a rule moves into `src/rules/`.
- Tunable constants live in one place (`src/rules/config.py`), named as in the spec.
- Every log line carries the incident ID once one exists (the video follows one ID through every service).

## Secrets

- **No secrets in the repo**, in `template.yaml`, in env vars, in logs, or in chat.
- SSM Parameter Store (Lambdas read at cold start with decryption):
  - `/kohra/telegram/bot_token` — SecureString
  - `/kohra/ingest/shared_secret` — SecureString
  - `/kohra/telegram/chat_id` — String
- SecureStrings are created from the CLI, not by CloudFormation. The user types the bot token themselves.
- Maps API key is public by design; restrict it to the site's referrer.

## How we work

- AWS CLI/SAM: `AWS_PROFILE=sreekar AWS_REGION=ap-south-1`, stack name `kohra` (IAM role names start with it). Local Python: `.venv` (3.12, boto3 + pytest).

- **Small steps.** After every step, show proof before moving on: pytest output, a `curl` to the deployed API, a log line, a DynamoDB item, or the phone buzzing. No "should work".
- Run `pytest -q` before every deploy.
- Cost: only connected vehicles go to the tracker; stop the simulator when not testing; budget alert must exist before the first tracker update.
- Commit only when the user asks. No commits dated before 17 Dec 8 AM IST.
- Claims in README and video: only numbers we measured; traffic is labelled "simulated"; no news photos or footage.
- Cut order if behind: Stretch items (driver web page, LED sign) → dispatcher confirm + Cognito → (see plan). Must-haves 1–9 are never cut silently.

## AI tools used (append as we go, for the README)

- Claude Code (Claude Opus 5.5): project rules, build plan, code, tests, infrastructure templates.
