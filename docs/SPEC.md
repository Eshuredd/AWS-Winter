# Kohra Chain-Stop — Full Scope

Dec 16, 2026 · @sreekar

## The idea

Kohra Chain-Stop warns vehicles driving toward a fog crash before they reach the back of the stopped queue. Its warning zone moves backwards as the queue grows, so it stays ahead of traffic. A fixed zone gets overtaken by its own queue.

In dense fog the first crash is rarely the worst one. Drivers who can see 20–50 m keep arriving at speed and hit the stopped vehicles. That second wave turns one crash into a pile-up.

## The problem

- **Fog crashes are common.** India recorded 34,262 road accidents in foggy or misty weather in 2022 ([PIB, MoRTH, 11 Dec 2024](https://pib.gov.in/PressReleasePage.aspx?PRID=2083424)).
- **India’s fog alerts are fixed-location, not live.** As of Dec 2024, IMD had no plans for an advance fog warning system on roads (same PIB reply). NHAI relies on fixed message signs, PA systems and patrols ([PIB, 15 Dec 2025](https://pib.gov.in/PressReleasePage.aspx?PRID=2204143)).
- **Pile-ups kill.** On 16 Dec 2025, in dense fog, seven buses and three smaller vehicles collided at Milestone 127 on the Agra-to-Noida side of the Yamuna Expressway near Mathura and caught fire. Police confirmed 13 dead that day ([Business Standard](https://www.business-standard.com/india-news/several-buses-catch-fire-on-delhi-agra-expressway-casualties-feared-125121600068_1.html)); district officials later put the toll at 19, with about 90 injured ([Millennium Post](https://www.millenniumpost.in/nation/yamuna-expressway-pile-up-toll-rises-to-19-640368)).
- **Authorities already accept location-based alerts.** In Jan 2026 NHAI piloted alerts about 10 km before stretches where sudden cattle movement causes crashes, particularly in fog, on the Jaipur–Agra and Jaipur–Rewari corridors ([News on AIR](https://www.newsonair.gov.in/nhai-launches-a-pilot-initiative-to-provide-real-time-safety-alerts-for-highway-users)).
- **Trackers are mandatory but rarely fitted.** Public service vehicles must carry a location tracker and emergency button (Rule 125H, CMVR; devices built to AIS-140). On 13 May 2026 the Supreme Court noted fewer than 1% of transport vehicles had one installed ([LiveLaw](https://www.livelaw.in/top-stories/no-fitness-certificate-or-permit-for-public-service-vehicles-without-tracking-devices-emergency-panic-buttons-supreme-court-534056)). Kohra is built for the feed these trackers are meant to provide, as more vehicles get them.

**Prior art, stated plainly.** Queue warning is a known idea. The US DOT reference architecture has a Queue Warning service: connected vehicles in a queue report it, and vehicles upstream are warned ([ARC-IT](https://www.arc-it.us/html/servicepackages/sp52.html)). Drivewyze Smart Roadways, using live INRIX data, puts slowdown alerts in US truck cabs, typically 2–3 miles before the slowdown ([INRIX](https://inrix.com/blog/building-safer-roads-with-inrix-safety-analytics/)). In India, NHAI’s agreement with Jio (Dec 2025) sends advance alerts as travellers approach pre-identified risk locations, including fog-affected areas, not live queues ([PIB](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2197466)). Google Maps warns drivers who are navigating about traffic ahead. What Kohra adds, for Indian expressways in fog: the warning zone follows the queue tail backwards as the queue grows and is sized for about a minute of warning, so it is not overtaken by its own queue (see Measured results: a fixed 1 km zone gave 0 s once the queue passed 1 km). It needs only the position feed that AIS-140 trackers on public service vehicles are meant to send, and the warning is spoken in Hindi. We found no public description of an Indian system whose warning follows a moving queue tail.

## Who it's for

| User | Their moment | What Kohra gives them |
| --- | --- | --- |
| Bus or truck driver | 4:30 AM on an expressway, 30 m visibility, traffic ahead has stopped | A spoken Hindi warning about a minute before the queue, and no warning if they're not heading toward it |
| Fleet operator (bus company, logistics firm) | Dozens of vehicles on the road overnight in fog season | Warnings delivered to every vehicle they track, plus a log of who was warned and who slowed |
| Highway control room or patrol (NHAI, state police) | Responding to a crash they heard about late | The crash spotted automatically from traffic data, the queue length live on a map, and a suggested message for the electronic sign boards |

The first target is the **fleet operator**: specifically fleets whose buses carry working GPS trackers. Many trackers don't work yet, so this is a market to grow into, not an existing integration.

## Scope

The 4-day build is a working warning system fed by a highway simulator, with your real phone receiving the warnings for one simulated bus. Nothing under "Stretch" starts until every must-have works end to end.

### Must have (Day 1–3)

1. **Realistic traffic simulator**: the real Yamuna Expressway route with both carriageways (Noida→Agra and Agra→Noida). Vehicles enter at a steady flow of about 1,200 per hour per carriageway and follow the vehicle ahead, so a stopped vehicle produces a queue that keeps growing. A "Stop vehicle" button is the only input; nothing is told to AWS about it.
2. **Connected fleet**: all simulated positions go to AWS every 4 seconds and are stored in DynamoDB. About 5% of vehicles, up to 20 "connected" ones including bus 027, are also sent to the Amazon Location tracker. *(Changed on purpose from about 40: half the tracker cost, and 20 was enough to measure warnings on both carriageways.)* This keeps costs down and matches reality, since few vehicles carry trackers today.
3. **Incident detection on the first stop**: a single vehicle dropping from highway speed to a halt opens a suspected incident; a second stop or 60 s without movement confirms it.
4. **Queue tracking and a moving warning zone** that stays ahead of the queue tail.
5. **Carriageway and direction**: each vehicle is placed on the nearer one-way carriageway; only vehicles heading toward the queue are warned.
6. **Warnings**: a Telegram voice note in Hindi (Polly) plus a text line, once per vehicle per incident, for vehicles about to reach the queue. *(Changed on purpose on 20 Dec: a visitor can link their own Telegram chat from the page with a Start link, so judges receive bus 027's warning themselves; unlinked runs still go to the owner's chat.)*
7. **One page with two panels**: the simulator, and a control centre showing the incident, queue, zone and warned vehicles.
8. **Fixed vs moving comparison**: a replay Lambda runs both zone rules over the same logged run and reports the seconds of warning each vehicle got.
9. **Incident close**: automatic once traffic flows past the incident point again, with a hard stop after 2 hours.

### Stretch (Day 3–4, only if time allows)

- **Driver web page**: one "Start trip" tap unlocks audio, so later warnings play by themselves.
- **Roadside sign on your desk**: an ESP32 with an LED matrix driven by an AWS IoT device shadow.
- **Dispatcher confirm** for closing incidents, and a dispatcher login (Cognito).

### Out of scope

- Measuring fog or visibility with sensors.
- Black ice.
- A native mobile app.
- SMS. AWS can send to a verified Indian number over costlier international routes without DLT registration, but a branded sender needs TRAI DLT registration. Telegram is free and carries voice notes.
- Real highway deployment, or any claim that it prevents real crashes.

## How it works

All decisions are made in AWS by plain, testable code. The simulator only reports what each vehicle is doing. All numbers below are starting values to tune during the build, not measured results.

1. **Place each vehicle on the road.** Each position is snapped to the nearer of the two one-way carriageways (from OpenStreetMap) and turned into a distance along it, for example km 127.4. Above 10 km/h, the vehicle's heading is checked against the local road bearing and a mismatch is flagged; below 10 km/h, heading is unreliable, so the vehicle keeps its last confident carriageway.
2. **Suspect an incident on the first stop.** A vehicle that drops from above 50 km/h to below 5 km/h for 2 reports in a row, outside toll-plaza exclusion zones, opens a *suspected* incident, and warnings start at once. A second stopped vehicle within 300 m, or 60 s with no movement, *confirms* it. A new stop within the incident's span plus 500 m on the same carriageway joins that incident rather than opening a new one.
3. **Find the back of the queue.** Walk back from the incident through vehicles moving under 15 km/h, as long as each gap is under 150 m. The last one is the queue tail. This uses every simulated vehicle stored in DynamoDB, not only the connected ones.
4. **Size the warning zone.** The zone runs from x\_start (formula below) to 50 m past the tail, on that carriageway only, so vehicles already queued aren't warned pointlessly. It is kept between 1 km and 8 km long.
5. **Update the zone on AWS.** Every 10 seconds the zone is recalculated. The geofence (a road-shaped strip, outer ring counter-clockwise, simplified to well under 1,000 points) is updated only if its start moved more than 200 m.
6. **Warn by time-to-queue as well.** Each loop also checks every connected vehicle's latest position in DynamoDB: if it would reach the tail within 60 s at its closing speed (its own speed plus g, the rate the tail moves back toward it), it is warned. *(Changed on purpose on 18 Dec: with its own speed alone, the measured warnings were 51–56 s, short of T, because the tail grows toward the vehicle.)* This catches fast vehicles, and vehicles a growing zone swallows. AWS docs don't say whether a swallowed vehicle gets an ENTER event on its next update (the documented state suggests it does); Kohra doesn't rely on either, and a 10-minute test on Day 1 settles it.
7. **Warn once.** Both paths (geofence ENTER events and the time-to-queue check) call the same warn Lambda. It skips vehicles under 15 km/h, which are already in the queue, and allows one warning per vehicle per incident with a DynamoDB conditional write. EventBridge can deliver an event twice, so this matters.
8. **Close the incident.** When vehicles pass the incident point above 30 km/h for 2 minutes, the incident goes to "clearing" and closes 5 minutes later. Any incident still open after 2 hours is closed automatically.

### Warning zone formula

```latex
x_{\text{start}} = x_{\text{tail}} - \left(\bar{v}\,T + g\,T\right)
```

Here x is the distance along the road in the direction of travel, v̄ is the median speed of vehicles 1–3 km behind the tail (80 km/h if there are none), T is the target warning time (60 s), and g is how fast the tail has moved back over the last minute. At 60 km/h with the queue growing at 3 m/s, the zone starts about 1.2 km behind the tail. The time-to-queue rule covers vehicles much faster than the median.

### Why a fixed zone fails

A fixed zone is drawn once, say 1 km behind the crash. At about 1,200 vehicles per hour, a queue grows backwards at roughly 3 m/s, so it passes a 1 km zone in about 5–6 minutes. After that, drivers reach stopped traffic before entering the zone and are warned late or not at all. This only shows up with realistic traffic flow: 25 vehicles on a carriageway make a queue of about 200 m, which never leaves a 1 km zone, so the simulator must keep vehicles arriving. The replay Lambda runs both rules over the same logged run and reports, for each approaching vehicle, the seconds of warning it got.

## AWS architecture

Every decision (incident, queue, zone, who gets warned) happens inside AWS, and the video follows one incident ID through each service.

*Diagram: Every warning decision is made inside AWS (Kohra Chain-Stop architecture · simulator to phone)*

Positions flow in along the top row; Step Functions keeps the zone moving in the middle row; either a geofence ENTER event or the time-to-queue check triggers the warn Lambda, which sends the warning to your phone.

| Service | Job in Kohra | Why this one |
| --- | --- | --- |
| API Gateway (HTTP API) | Receives position batches from the simulator | Managed HTTPS endpoint. *(Changed on purpose on 20 Dec: the shared-secret header was removed so judges can run the demo live; ingest instead lets one sender at a time hold a lock (30 s lease, 20 min per run), because detection keeps a single stream of traffic.)* |
| Lambda: ingest | Places vehicles on the road, stores every position in DynamoDB, forwards connected vehicles to the tracker in groups of 10, opens suspected incidents | The tracker accepts at most 10 devices per update call; detection rules are plain, unit-tested code |
| Amazon Location: tracker | Holds connected vehicles' positions and checks them against geofences | Built-in geofence checking with ENTER events to EventBridge; default time-based filtering still evaluates every update. Heading, speed, carriageway and km go in the 4 allowed position properties |
| Amazon Location: geofence collection | One warning-zone strip per active incident | Updated in place as the queue grows |
| Amazon Location: maps | The map on the page, drawn with MapLibre | Standard style with the India political view (IND); OSM credited for the route line |
| EventBridge | Sends geofence ENTER events (rule filtered to ENTER only) to the warn Lambda | Connects Location to Lambda; may deliver an event twice, hence the dedupe |
| Step Functions (Standard) | One run per incident: suspected → confirmed → active (recompute every 10 s) → clearing → closed, capped at 2 hours | Express runs stop at 5 minutes; a Standard run also has a 25,000-event history limit, which the 2-hour cap keeps well clear of |
| Lambda: zone | Finds the queue tail, sizes and updates the geofence, runs the time-to-queue check | Called by Step Functions on each loop |
| Lambda: warn | Called by EventBridge and by the zone Lambda; skips queued vehicles, blocks duplicates, sends Telegram | One place for all warning rules |
| Lambda: replay | Runs the fixed and moving zone rules over a logged run and stores seconds of warning per vehicle | Makes the comparison deterministic and repeatable |
| DynamoDB | All positions (with TTL), incidents, warnings sent, replay results | Conditional writes stop duplicate warnings; the re-check reads latest positions here, not from the tracker, which stores only one update per 30 s |
| Polly | Hindi warning in the Kajal neural voice, as OGG/Opus | Telegram's sendVoice accepts OGG/Opus directly; distances are rounded (1 km, 2 km) so each clip is made once and reused by its Telegram file ID. *(Changed on purpose on 18 Dec: under 500 m it says "just ahead" instead of rounding up to "about 1 km".)* |
| S3 + CloudFront | Hosts the page | Cheap static hosting with a public link for judges |
| Systems Manager Parameter Store | Keeps the Telegram bot token and chat ID | Keeps secrets out of the code and repo |
| CloudWatch | Logs, each line tagged with the incident ID | Lets the video follow one incident through every service |

The page checks the API every 2 seconds for new data, which is simpler than WebSockets and fast enough for a demo. Crash-to-phone times are worked out from timestamps stored in DynamoDB, not a custom metric.

**Cost and region (checked):** Amazon Location tracking and geofencing are available in ap-south-1 (Mumbai). The free tier gives 200,000 positions written and 200,000 positions evaluated per month for the first 3 months. Each tracker update counts once as written and once as evaluated. Unit prices beyond the free tier weren't confirmed; check the AWS pricing calculator on Day 1 morning. As a rough guide, 50 vehicles updating every 4 s for 20 hours of testing is about 900,000 of each, which could use a large share of your $200 credits. So send only connected vehicles to the tracker, stop the simulator when you're not testing, and set a budget alert.

## Screens

| Screen | Where it runs | What's on it |
| --- | --- | --- |
| Simulator panel | Laptop browser, left half of one page | The expressway map, vehicles on both carriageways (Noida→Agra, Agra→Noida), connected vehicles marked, the flow setting, "Stop vehicle". It shows only what it sends, never warnings it decided itself. |
| Control centre panel | Same page, right half | The incident (ID, km, carriageway, suspected or confirmed), queue tail and length, the warning zone on the map, warned vehicles with the seconds of warning each got, and the fixed-vs-moving chart from the replay |
| Driver | Your phone, in Telegram | A message from the Kohra bot ("Stopped traffic about 1 km ahead, Agra→Noida, km 127. Slow down now.") with a Hindi voice note. The driver taps to play; Telegram doesn't auto-play an incoming voice note. |
| Driver web page (stretch) | Your phone's browser | One "Start trip" tap unlocks audio; later warnings then play by themselves |
| Roadside sign (stretch) | ESP32 + LED matrix on your desk | Normally "80"; "FOG – STOP AHEAD – 40" when the zone covers its position |

**Your phone receives bus 027's warnings.** Bus 027 is a connected vehicle on the Agra→Noida carriageway, the side of the real crash, linked to your Telegram chat (send the bot /start first; bots can only message users who did). When 027 is about to reach the queue, your phone buzzes on camera.

**Map:** Amazon Location Standard map style with the India political view, drawn with MapLibre, using an API key restricted to your site. The route line comes from OpenStreetMap; credit it (© OpenStreetMap contributors, ODbL) in the app and README.

## Video script (2 min 55 s)

The judges see only this video, so every claim in it is shown happening, and the traffic is labelled "simulated" on screen.

| Time | On screen | Voice-over (summary) |
| --- | --- | --- |
| 0:00–0:12 | Your own title card: "One year ago this week: 16 Dec 2025, Milestone 127" and "34,262 fog and mist crashes (2022)", with sources | Fog crashes become pile-ups because drivers behind can't see the first one. |
| 0:12–0:22 | You holding the phone; "Receiving warnings for bus 027" | Meet the driver we'll try to protect. |
| 0:22–0:37 | Simulator panel: steady traffic, labelled "simulated, ×8 speed" | Connected vehicles report their position to AWS, as trackers are meant to. |
| 0:37–0:55 | Click "Stop vehicle"; the control centre shows a suspected incident on its own | AWS spots the crash from the traffic itself. Nobody pressed "report". |
| 0:55–1:15 | Queue grows; the zone slides back on the map | The queue grows, and the warning zone moves with it. |
| 1:15–1:35 | Phone and laptop in one shot: phone buzzes, you tap, the Hindi warning plays; 027 still short of the queue | Bus 027 is warned before it reaches the stopped traffic. |
| 1:35–2:00 | The four-vehicle check: warned, opposite carriageway, outside the zone, about to reach the queue | Only the right vehicles are warned. |
| 2:00–2:30 | Replay chart: seconds of warning per vehicle, fixed vs moving zone, with the measured averages | Once the queue passes a fixed zone, its warnings come late. Here's the measured difference. |
| 2:30–2:45 | Real AWS consoles for one incident ID: Step Functions graph, log line, DynamoDB warning item | Here's AWS making each decision. |
| 2:45–2:55 | Who would use it | Built for bus and truck fleets first, then highway control rooms. |

Record each run in real time and speed up the footage, labelled "×8". Don't use news photos or footage: the rules require a credit and a licence for anything you didn't make. Keep a backup recording of every section from Day 3.

## Tests and targets

These are targets to test during the build, not results. Report in the video and README only the numbers you actually measure.

| Test | How it's checked | Target |
| --- | --- | --- |
| First-stop detection | Stop one vehicle; time from its first stopped report to the Telegram send to 027 (when 027 is within 60 s of the queue) | Under 20 s; report the measured value over 10 runs, even if it misses |
| No false incident | 10 minutes of normal traffic, including slowing near a toll plaza | 0 incidents |
| Right vehicles warned | Scripted run with known positions; compare the warned list with the expected one | Every connected vehicle about to reach the queue warned; 0 on the opposite carriageway; 0 already in the queue |
| Carriageway placement | Vehicles stopped and moving on both sides, with heading noise added | Each vehicle on the right carriageway |
| Swallowed vehicles | Grow the zone over a vehicle that never crosses its edge | Warned within one 10 s loop, by ENTER or by the time-to-queue check |
| Fast vehicle | One vehicle at 110 km/h behind the zone | Warned at least 60 s before reaching the tail |
| No duplicate warnings | Send the same ENTER event twice, and trigger both warning paths at once | 1 message per vehicle per incident |
| Fixed vs moving | Replay Lambda on one logged run | Moving zone gives more warning to vehicles arriving after the queue passes 1 km |
| Incident closes | Restart the stopped vehicle | "Clearing", then "closed"; never open longer than 2 hours |
| Cost | Check the AWS bill after Day 1 testing | Within the free tier, or under your budget alert |

Write the zone and detection rules as small functions with unit tests (pytest) on Day 1. They're the core of the project, and tests let you change them safely later.

## Risks and limits

| Risk | What could go wrong | What you do about it |
| --- | --- | --- |
| Too little traffic | The queue never outgrows a fixed zone, so the comparison shows nothing | Flow-based spawning at about 1,200 vehicles per hour; check on Day 2 that the queue passes 1 km |
| Simulated traffic | Judges may doubt a demo with no real vehicles | Label it "simulated, ×8", use the real route, film your real phone, show the AWS consoles |
| Amazon Location cost | Position updates use up credits | Only connected vehicles go to the tracker; check the calculator Day 1 morning; fallback: zone checks in Lambda, tracker for 027 only |
| Telegram audio | Voice note fails to send, or needs a tap to play | Test Polly OGG/Opus to sendVoice tonight from your laptop; say "tap to play" honestly, or build the driver page as a stretch |
| GPS on divided roads | Real GPS can't always place a vehicle on the right carriageway | Snap to the nearer one-way carriageway, cross-check heading when moving; say in the README that real use needs tuning |
| Driver distraction | A phone alert while driving could itself be a risk | Short audio, no reading needed; a real deployment would use the vehicle's own speaker |
| Day 1 overload | The simulator alone can take a day | Keep it simple: straight-line car-following on the route, one page, no extras |
| Repo history | Commits before 8 AM on 17 Dec disqualify the team | Create the repo after 8 AM; tonight, only read docs and test accounts |

**What the project claims:** a working warning system that finds a stopped queue in vehicle data, keeps the warning zone ahead of it, and warns only the vehicles heading into it, with measured timings from simulation. **What it does not claim:** that it was tested on a real highway, or that it prevents crashes.

## 4-day build plan

The event runs from Thu 17 Dec, 8 AM, to Sun 20 Dec, midnight IST. Each day ends with a check that must pass before the next day's work starts.

### Tonight (16 Dec): preparation only, no project code

- [ ] AWS Builder Center student verification done, and checked in to Winter Hacks
- [ ] AWS account works; budget alert set
- [ ] Telegram bot created with BotFather; send it /start from your phone (token kept out of any repo)
- [ ] From your laptop, test Polly (Kajal, neural, hi-IN, ogg\_opus) to Telegram sendVoice
- [ ] Read the Amazon Location tracker, geofence, maps and EventBridge docs
- [ ] Download the Yamuna Expressway route from OpenStreetMap (data only, no project code)

### Day 1 (Thu 17): the warning path works end to end

- [ ] 8 AM: create the repo and SAM project; README with the problem
- [ ] 8:30 AM: 10-minute Amazon Location test (does a vehicle swallowed by an updated geofence get ENTER?) plus a pricing calculator check; decide tracker-for-all-connected or tracker-for-027-only by 11 AM
- [ ] Rules as tested functions: place on road, first-stop detection, queue tail, zone, time-to-queue, carriageway
- [ ] Simulator: flow-based spawning with simple car-following on the real route
- [ ] Ingest Lambda → DynamoDB, connected vehicles → tracker in groups of 10
- [ ] One hard-coded geofence → EventBridge (ENTER only) → warn Lambda → Telegram voice note

* **Day 1 check:** a connected vehicle driving into a zone makes your phone buzz with the Hindi voice note.

### Day 2 (Fri 18): the moving zone

- [ ] Suspected and confirmed incidents in the ingest Lambda, with toll-plaza exclusions
- [ ] Step Functions (Standard) incident run with the 10-second loop and the 2-hour cap
- [ ] Zone Lambda: queue tail, zone, geofence update, time-to-queue check calling the warn Lambda
- [ ] Warn Lambda: skip queued vehicles, conditional write, rounded-distance voice clips reused by Telegram file ID
- [ ] Check the queue really grows past 1 km at the chosen flow

* **Day 2 check:** stop a vehicle, the queue grows past 1 km, the zone moves back, and the right connected vehicles (and only those) are warned.

### Day 3 (Sat 19): control centre, comparison, polish

- [ ] Control centre panel: incident, queue, zone on an Amazon Location map, warned list
- [ ] Replay Lambda and the fixed-vs-moving chart
- [ ] Incident clearing and auto-close
- [ ] Run every test 10 times; note the real numbers
- [ ] Stretch, only if all checks pass, in this order: driver web page, then the LED sign
- [ ] Evening: rough recording of every video section as a backup

* **Day 3 check:** the full video scenario runs three times in a row without errors, and the replay shows a measured difference.

### Day 4 (Sun 20): video and submission

- [ ] Morning: record the final video (under 3 minutes, own graphics only) and upload to YouTube, unlisted
- [ ] README: problem, architecture, how to run, measured results, pytest results, limits, OSM credit, AI tools used
- [ ] Writeup for the submission form
- [ ] Check the repo is public and the video opens in a signed-out browser
- [ ] **Submit by 8 PM**, leaving 4 hours spare before midnight

## Sources

**The problem**

- [Fog warning system at highway, PIB / MoRTH, 11 Dec 2024](https://pib.gov.in/PressReleasePage.aspx?PRID=2083424): fog and mist accidents 2019–2022; IMD has no plans for an advance road fog warning system
- [NHAI fog measures, PIB, 15 Dec 2025](https://pib.gov.in/PressReleasePage.aspx?PRID=2204143)
- [NHAI location-based alert pilot, News on AIR, 14 Jan 2026](https://www.newsonair.gov.in/nhai-launches-a-pilot-initiative-to-provide-real-time-safety-alerts-for-highway-users)
- [Yamuna Expressway pile-up, Business Standard, 16 Dec 2025](https://www.business-standard.com/india-news/several-buses-catch-fire-on-delhi-agra-expressway-casualties-feared-125121600068_1.html)
- [Toll rises to 19, Millennium Post, 19 Dec 2025](https://www.millenniumpost.in/nation/yamuna-expressway-pile-up-toll-rises-to-19-640368)
- [Supreme Court on trackers and panic buttons, LiveLaw](https://www.livelaw.in/top-stories/no-fitness-certificate-or-permit-for-public-service-vehicles-without-tracking-devices-emergency-panic-buttons-supreme-court-534056) · [SCC Online, 16 May 2026](https://www.scconline.com/blog/post/2026/05/16/the-road-to-safety-supreme-courts-strong-push-for-installation-of-vehicle-tracking-devices-and-emergency-panic-buttons-in-public-transits/)

**AWS and Telegram**

- [Amazon Location events with EventBridge](https://docs.aws.amazon.com/location/latest/developerguide/location-events.html) · [Trackers and position filtering](https://docs.aws.amazon.com/location/latest/developerguide/trackers.html) · [Geofences](https://docs.aws.amazon.com/location/latest/developerguide/geofences.html) · [Geofence geometry limits](https://docs.aws.amazon.com/location/latest/APIReference/API_WaypointGeofencing_GeofenceGeometry.html) · [Pricing and free tier](https://aws.amazon.com/location/pricing/) · [Regions](https://docs.aws.amazon.com/general/latest/gr/location.html)
- [Step Functions workflow types](https://docs.aws.amazon.com/step-functions/latest/dg/choosing-workflow-type.html) · [Quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html)
- [Polly SynthesizeSpeech output formats](https://docs.aws.amazon.com/polly/latest/dg/API_SynthesizeSpeech.html) · [Polly voices](https://docs.aws.amazon.com/polly/latest/dg/available-voices.html) · [Telegram sendVoice](https://core.telegram.org/bots/api#sendvoice)
- [SMS routes to India](https://docs.aws.amazon.com/sms-voice/latest/userguide/registrations-sms-senderid-india-routes.html)
- [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/)

**Event**

- [Winter Hacks event page and judging](https://www.wemakedevs.org/aws/winter) · [Tour rules](https://www.wemakedevs.org/aws/rules)
