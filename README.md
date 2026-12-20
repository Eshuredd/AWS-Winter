# Kohra Chain-Stop

**Warns vehicles driving toward a fog crash before they reach the back of the stopped queue.** The warning zone moves backwards as the queue grows, so it stays ahead of traffic. A fixed zone gets overtaken by its own queue.

Built solo for Bharat Builds Winter Hacks (WeMakeDevs × AWS), 17–20 Dec 2026. **All traffic in this project is simulated.** The route is the real Yamuna Expressway, and the warnings reach a real phone.

- Live page: https://d2r5ub5ixuzpvg.cloudfront.net (left: simulator, right: control centre)
- Driver screen for bus 027: https://d2r5ub5ixuzpvg.cloudfront.net/driver.html
- Video: (added at submission)

## How to try it

A few minutes, nothing to install or sign up for. All traffic is simulated.

1. **Open the live page:** https://d2r5ub5ixuzpvg.cloudfront.net. The right panel (control centre) shows what AWS decided: the incident, the queue, the moving warning zone, who was warned and how many seconds before they reached the queue. With no run in progress it shows the last recorded one, and further down the replay: the same logged traffic under a fixed 1 km zone and under Kohra's moving zone.
2. **Run it live** (left panel): click **Start traffic**. Every 4 s the page sends every vehicle's position to AWS, as trackers would. Click **Simulate a crash at km 127** (one vehicle stops dead; AWS is not told, it only sees the speed drop): within a few seconds the control centre shows AWS opening the incident on its own, then the queue growing and the warning zone moving back. Click **Add bus 027 at km 131.5**: about 2–3 minutes later, when it is a minute from the queue, AWS warns it with a Hindi voice note.
3. **Hear the warning:** open https://d2r5ub5ixuzpvg.cloudfront.net/driver.html and tap **Start trip**. It speaks bus 027's warning by itself during a live run.
4. **Or watch a full run in the video** (link above).

**One live run at a time.** AWS keeps a single stream of traffic, so the first visitor to start traffic holds the live run, for up to 20 minutes. It is released 30 s after they pause or close the tab. Anyone else who starts traffic meanwhile sees "Someone else is running the live demo" and can watch that run in the control centre.

## The problem

- India recorded 34,262 road accidents in foggy or misty weather in 2022 ([PIB, MoRTH, 11 Dec 2024](https://pib.gov.in/PressReleasePage.aspx?PRID=2083424)). As of Dec 2024, IMD had no plans for an advance fog warning system on roads (same reply).
- On 16 Dec 2025, in dense fog, buses and cars piled up at Milestone 127 on the Agra→Noida side of the Yamuna Expressway near Mathura and caught fire ([Business Standard](https://www.business-standard.com/india-news/several-buses-catch-fire-on-delhi-agra-expressway-casualties-feared-125121600068_1.html); toll later put at 19, [Millennium Post](https://www.millenniumpost.in/nation/yamuna-expressway-pile-up-toll-rises-to-19-640368)).
- In fog, the first crash is rarely the worst one. Drivers who can see 20–50 m keep arriving at speed and hit the stopped vehicles.
- Public service vehicles must carry location trackers (Rule 125H, CMVR; AIS-140), but on 13 May 2026 the Supreme Court noted fewer than 1% of transport vehicles had one installed ([LiveLaw](https://www.livelaw.in/top-stories/no-fitness-certificate-or-permit-for-public-service-vehicles-without-tracking-devices-emergency-panic-buttons-supreme-court-534056)). Kohra is built for the feed those trackers are meant to provide.

**Prior art.** Queue warning is a known idea. The US DOT reference architecture has a Queue Warning service: connected vehicles in a queue report it, and vehicles upstream are warned ([ARC-IT](https://www.arc-it.us/html/servicepackages/sp52.html)). Drivewyze Smart Roadways, using live INRIX data, puts slowdown alerts in US truck cabs, typically 2–3 miles before the slowdown ([INRIX](https://inrix.com/blog/building-safer-roads-with-inrix-safety-analytics/)). In India, NHAI's agreement with Jio (Dec 2025) sends alerts near pre-identified risk locations, including fog-prone areas, not live queues ([PIB](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2197466)). Google Maps warns drivers who are navigating. What Kohra adds, for Indian expressways in fog: the warning zone follows the queue tail backwards as the queue grows and is sized for about a minute of warning, so it is not overtaken by its own queue (see Measured results: a fixed 1 km zone gave 0 s once the queue passed 1 km). It needs only the position feed that AIS-140 trackers on public service vehicles are meant to send, and the warning is spoken in Hindi. We found no public description of an Indian system whose warning follows a moving queue tail.

## Who it's for

- **Bus and truck drivers:** a spoken Hindi warning about a minute before the queue, and no warning if they aren't heading toward it.
- **Fleet operators:** warnings for every vehicle they track, plus a log of who was warned and when they reached the queue.
- **Highway control rooms and patrols:** the crash spotted from traffic data, and the queue length and warning zone live on a map.

## What happens, step by step

1. Every simulated vehicle reports position, speed and heading every 4 s (`POST /positions`). Connected vehicles (about 5% of vehicles, up to 20 including bus 027) also go to the Amazon Location tracker.
2. **Ingest Lambda** places each vehicle on the nearer one-way carriageway (from OpenStreetMap), using heading when it moves faster than 10 km/h. It stores the whole send as one DynamoDB item. When a vehicle drops from above 50 km/h to below 5 km/h for 2 reports outside a toll plaza, it opens a **suspected incident** and starts a Step Functions run. Nobody presses "report crash".
3. **Step Functions (Standard)** runs the **zone Lambda** every 10 s for that incident:
   - Queue tail: walk back from the incident through vehicles under 15 km/h while each gap is under 150 m. This uses all vehicles, not only connected ones.
   - Warning zone from `tail − (v̄·T + g·T)` to 50 m past the tail. v̄ is the median speed 1–3 km behind the tail, g is how fast the tail moved back over the last minute, and T = 60 s. The zone is kept between 1 and 8 km.
   - The geofence is a road-shaped strip on one carriageway. It is moved when its start shifts by more than 200 m.
   - Time-to-queue check: any connected vehicle that would reach the tail within 70 s (T plus one loop) at its closing speed, meaning its own speed plus g, is warned too. This catches fast vehicles, and vehicles a growing zone swallows.
   - Confirm (a second stop within 300 m, or 60 s still); clear (traffic passing above 30 km/h for 2 min); close 5 min later. Hard cap 2 h.
4. **Geofence ENTER** events go through EventBridge, with a rule filtered to ENTER only, to the **warn Lambda**. The time-to-queue check calls the same Lambda. It skips the other carriageway and vehicles already queued, and it allows one warning per vehicle per incident with a DynamoDB conditional write.
5. Bus 027's warning goes to Telegram as a **Hindi voice note**: Polly, voice Kajal, neural, hi-IN, OGG/Opus, sent with `sendVoice`. Distances are rounded to whole km (under 500 m it says "just ahead"), so each clip is synthesised once and then reused by its Telegram file ID. The driver screen (`driver.html`) plays the same warning out loud without a tap, after one "Start trip" tap.
   **Get it on your own Telegram:** both pages show "Get bus 027's warning on your Telegram". It opens the bot with `/start <tag>`, where the tag is a SHA-256 hash of the page's session (the session itself never leaves the page). Telegram's webhook (`POST /telegram`, checked with a secret header) stores your chat against that tag for 24 hours, and the warn Lambda sends bus 027's voice note to the chat linked to the run that is sending. Unlinked runs go to the owner's chat.
6. When the incident closes, the **replay Lambda** runs a fixed 1 km zone and the moving zone over the same logged positions. It reports the seconds of warning each arriving vehicle would have got from each.

```mermaid
flowchart LR
  sim[Simulator page] -- "POST /positions every 4 s" --> api[API Gateway HTTP API]
  api --> ingest[Lambda: ingest]
  ingest -- "one item per send" --> ticks[(DynamoDB ticks)]
  ingest -- "connected only, 10 per call" --> tracker[Location tracker]
  ingest -- "first stop" --> sfn[Step Functions: one run per incident]
  sfn -- "every 10 s" --> zone[Lambda: zone]
  zone --> geofence[Location geofence strip]
  tracker --> geofence
  geofence -- "ENTER" --> eb[EventBridge]
  eb --> warn[Lambda: warn]
  zone -- "time to queue" --> warn
  warn --> polly[Polly Kajal hi-IN] --> tg[Telegram sendVoice]
  zone -- "on close" --> replay[Lambda: replay]
  page[Control centre] -- "GET /state every 2 s" --> api
```

| Service | Job |
| --- | --- |
| API Gateway (HTTP API) | `POST /positions` (one sender at a time), `GET /state`, `POST /replay` |
| Lambda × 5 | ingest, zone, warn, state, replay (Python 3.12, arm64, boto3 only) |
| DynamoDB × 4 | ticks (TTL 2 days), incidents (sparse index of open ones), warnings (conditional write = once per vehicle), replays |
| Step Functions Standard | one run per incident, 10 s loop, 2 h cap |
| Amazon Location | tracker (connected vehicles only), geofence collection (one strip per incident), Standard dark map with the India political view |
| EventBridge | geofence ENTER → warn |
| Polly | Hindi warning, Kajal neural, OGG/Opus |
| SSM Parameter Store | Telegram bot token and chat ID (never in the repo) |
| S3 + CloudFront | the page |
| CloudWatch Logs | every line carries the incident ID |

## Measured results

All numbers are from simulated traffic on the real route (km 124–140, about 1,200 vehicles/h per carriageway), measured from DynamoDB timestamps and CloudWatch logs on 18 Dec 2026. `scripts/measure.py` prints them for every incident. The number of runs is given for each; none is a target.

**The fixed zone stops working once the queue passes 1 km; the moving zone keeps giving about a minute.** The replay runs both rules over the same logged positions. Each row is one incident (one stopped vehicle at km 127, Agra→Noida).

| Run (18 Dec, IST) | Queue passed 1 km after | Reached the queue before that: fixed / moving zone, avg | Reached the queue after that: fixed / moving zone, avg |
| --- | --- | --- | --- |
| 01:43, 9 min | 8 min 8 s | 26.9 s / 55.6 s (111 vehicles) | **0 s / 64.4 s** (10 vehicles) |
| 01:55, 18 min | 6 min 0 s | 26.4 s / 56.5 s (105) | **0 s / 59.9 s** (210) |
| 02:32, 15 min | 6 min 44 s | 27.7 s / 56.5 s (110) | **0 s / 60.8 s** (171) |
| 02:47, 15 min | 6 min 20 s | 31.8 s / 60.7 s (102) | **0.1 s / 62.7 s** (73) |
| 03:02, 15 min | 6 min 20 s | 25.5 s / 56.7 s (113) | **0 s / 59.9 s** (140) |
| 03:29, 15 min | 6 min 24 s | 28.6 s / 58.9 s (107) | **0 s / 59.5 s** (118) |

After the queue passed 1 km, the fixed zone gave 0 s to 720 of the 722 vehicles that arrived (the zone was already inside the queue). The moving zone gave every one of them some warning.

| What | Measured | Runs |
| --- | --- | --- |
| Crash spotted: first stopped report → incident opened | **4.0 s** in 16 of 17 incidents, 3.3 s once. Detection needs two stopped reports, and reports come every 4 s. | 17 incidents |
| Crash → voice note sent to bus 027 (027 driving 1.2 km behind the crash) | **5.1–6.4 s**, median 5.2 s: 5.3, 5.2, 5.2, 6.4, 5.1, 5.4, 5.2, 5.2, 5.1, 5.1 s (Telegram API answered) | 10 |
| Bus 027's warning before it reached the queue, by geofence ENTER (027 joins at km 131.5) | **68.9, 67.4 s** | 2 |
| Bus 027's warning before it reached the queue, by the time-to-queue check | Before the change: 56.2, 50.7 s, under the 60 s target, because the rule used the vehicle's own speed while the tail grew toward it at 2–4 m/s. After switching to the closing speed: **61.7 s**. (In the 10 timing runs above, 027 starts only 1.2 km from the crash, so it is warned at once and can't get 60 s: 43.5–55.6 s there.) | 2 + 1 |
| Other connected vehicles warned (Agra→Noida only) | 62.9, 57.1, 55.4, 54.7 s; one got 31.6 s because it was already 585 m from the crash when the crash was detected | 3 |
| Connected vehicles on the other carriageway warned | **0** | every run |
| No false incident: 10 min of normal traffic over km 88–104, through the km 95 toll plaza where vehicles slow to 25 km/h | **0 incidents** | 1 |
| Same warning sent twice at the same moment | 1 stored and sent, 1 skipped as "already warned" | 1 |
| Queue growth at 1,200 vehicles/h | 1.8–4.5 m/s (the zone Lambda's g) | every run |
| Incident close after the stopped vehicle restarts | "clearing" 2 min 40 s – 2 min 50 s after the restart, then "closed: traffic flowing" 5 min later (7 min 45 s – 7 min 55 s after the restart) | 5 |
| Incident close when positions stop arriving | "closed: no positions for 2 min" | 5 |
| Lambda time (one hour, 460–720 vehicles per send) | ingest median 132 ms (p95 186 ms, 851 calls); zone 35 ms (p95 108 ms, 458 calls); warn 325 ms (2.2 s when it makes a new Polly clip and uploads it to Telegram) | – |

**What testing found and fixed.** The 01:55 run's stopped vehicle restarted and the front of the queue drained, but the back of the queue was still stopped. The queue-tail rule stopped at the first gap, so the tail jumped back to the incident point, and new stops behind it opened a second incident at km 128. The tail rule now keeps walking through gaps inside the span the queue already covered (`queue_tail(..., prev_tail)`, two new tests). The four 15-minute runs after the fix each opened exactly one incident.

**Second finding.** The time-to-queue check gave bus 027 only 51–56 s, because it divided the distance by the bus's own speed while the queue tail was moving toward the bus. It now divides by the closing speed (speed + g), as the zone formula already did. The next run gave 61.7 s. That is one run, so more are needed.

## Tests

`pytest -q` → **89 passed**: the rules (placement on the real route, first-stop detection, toll exclusion, queue tail, zone formula, time-to-queue, close, warn checks, the replay) are pure functions in `src/rules/`, tested without AWS.

## Run it yourself

Needs an AWS account, AWS SAM CLI, Python 3.12, Node 20+ and a Telegram bot.

```bash
# secrets go to SSM, typed by you (never in the repo)
aws ssm put-parameter --name /kohra/telegram/bot_token --type SecureString --value "<token from BotFather>"
python scripts/voice_test.py        # send /start to your bot first; stores your chat ID and sends a test voice note
sam build && sam deploy             # stack "kohra" in ap-south-1
python scripts/set_webhook.py       # lets visitors link their own Telegram chat from the page
scripts/deploy_web.sh               # writes web/config.js, uploads the page, prints its URL
```

Open the page, start traffic, simulate a crash at km 127, and add bus 027. Or run it headless:

```bash
node scripts/run_sim.mjs --minutes 18 --stop 15 --bus 25 --buskm 131.5 --restart 540
```

## Where things are

```
docs/SPEC.md          scope, rules and plan (source of truth)
template.yaml         every AWS resource
src/rules/            pure rules: road placement, detection, queue/zone, warnings, replay (no AWS)
src/handlers/         thin Lambdas: ingest, zone, warn, state, replay, tglink (Telegram webhook), telegram
src/route.json        both carriageways and toll zones, derived from OpenStreetMap
tests/                pytest for src/rules
web/                  the page: simulator (sim.js), control centre (control.js), map and lane views (views.js);
                      driver.html (bus 027's driver screen) and clips/ (its Hindi MP3s, made by scripts/make_clips.py)
scripts/              route prep, run_sim.mjs (headless simulator), deploy_web.sh, measure.py, the Day 1 tests
```

## Limits (stated plainly)

- **Open for judging.** Anyone can send positions while the demo is up (rate-limited to 10 requests/s, one sender at a time, up to 20 minutes each). A real deployment would authenticate each fleet or tracker.
- **Simulated traffic.** The simulator is a single-lane car-following model (IDM) per carriageway. Real traffic has lanes, overtaking and gaps that this does not model.
- **GPS on divided roads.** The two carriageways' centre lines are 17–24 m apart between km 124 and 140. Real GPS error can be larger than that, so real use needs tuning: snapping uses heading when moving and keeps the last confident carriageway when stopped.
- **Few trackers today.** The queue tail uses every vehicle's position. With only a few connected vehicles, the tail would be found later and less exactly.
- **Telegram needs a tap.** An incoming voice note does not play by itself. The driver screen (`driver.html`) plays it without a tap after one "Start trip" tap, but only while the page stays open. A real deployment would use the vehicle's own speaker.
- **No claims about real crashes.** This has not been tested on a real highway, and it does not claim to prevent crashes.
- No fog or visibility sensing, no SMS, no native app.

## Credits

- Route: © OpenStreetMap contributors, ODbL. Map tiles: Amazon Location Service (© AWS, HERE).
- News sources are linked above; no news photos or footage are used anywhere.

## AI tools used

- Claude Code (Claude Opus 5.5): project rules, build plan, code, tests, infrastructure templates, README draft.
