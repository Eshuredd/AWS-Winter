# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary, right now: hackathon judges** (Bharat Builds Winter Hacks, WeMakeDevs × AWS). They first see the page inside a 2 min 55 s screen recording, sped up ×8, and may then open the live link on a laptop. The page has to read at a glance on camera: what stopped, where the queue tail is, where the warning zone is, who was warned and with how many seconds to spare.
- **Product users the page stands in for** (from `docs/SPEC.md`): fleet operators (first target: bus and logistics fleets with working GPS trackers), highway control rooms and patrols (NHAI, state police), and bus or truck drivers, who receive a Hindi voice warning on their phone (Telegram, or `web/driver.html`).

## Product Purpose

Kohra Chain-Stop warns vehicles driving toward a fog crash before they reach the back of the stopped queue. It spots the crash from traffic data alone (nobody presses "report"), tracks the queue tail, and keeps a warning zone moving backwards ahead of the growing queue, so approaching vehicles get about a minute of warning. Success for this build: a judge watching the video believes, from things shown happening, that the right vehicles were warned in time and that a moving zone beats a fixed one by a measured margin.

## Positioning

A fixed warning zone is overtaken by its own queue within minutes. Kohra's zone moves with the queue, and the fixed-vs-moving replay over the same logged run measures the difference. Fleet vehicles are warned without navigation, by a Hindi voice alert sized for about a minute of lead time, using only vehicles that share their position. Every decision happens inside AWS and can be followed by one incident ID through each service.

## Operating Context

- One static page, two panels: **Simulator** (left) and **Control centre** (right), with maps (Amazon Location via MapLibre) and canvas lane views by km. Narrow screens switch panels with tabs.
- The page polls the API every 2 s; simulator runs are recorded in real time and sped up ×8 for the video.
- Filmed alongside a real phone receiving bus 027's Telegram voice note, and real AWS consoles (Step Functions, CloudWatch, DynamoDB) for one incident ID.
- Laptop first. Phones must not break, but the main page needn't shine there. The driver page is phone-first.

## Capabilities and Constraints

- Simulated traffic on the real Yamuna Expressway route (km 124–140), both carriageways (Noida→Agra, Agra→Noida), about 1,200 vehicles/h per carriageway; inputs are "Start traffic", "Stop a vehicle at km 127", "Bus 027 enters at km 140", flow, and an ingest key.
- Control centre shows: incident (ID, km, carriageway, suspected/confirmed/clearing/closed), queue tail and length, warning zone, warned vehicles with seconds of warning, and the fixed-vs-moving replay chart.
- Stack is fixed (see `CLAUDE.md`): plain HTML/CSS/JS, MapLibre GL JS, no framework, no build step, no new dependencies without asking. Served from S3 + CloudFront with a strict CSP.
- Terminology: incident, suspected / confirmed / clearing / closed, queue tail, warning zone, carriageway, connected vehicle, bus 027, time-to-queue, seconds of warning, fixed vs moving zone.
- Deadline: submission Sun 20 Dec 2026, 8 PM IST.

## Brand Commitments

- Name: **Kohra Chain-Stop**. Voice: plain, factual, sober; this is about real deaths, so no hype or alarmism.
- Traffic is always labelled **simulated** (on video: "simulated, ×8").
- Credit "© OpenStreetMap contributors, ODbL" for the route, on the page and in the README.
- The Amazon Location map uses the **India political view (IND)**.
- Hindi voice: Amazon Polly, Kajal, neural, hi-IN. The page must render **Devanagari** correctly with a font that includes it (e.g. Noto Sans Devanagari).
- No news photos or footage, and no images we lack a licence for.
- **Every timer and number on screen comes from real run data**, never placeholder values. Claims in README and video use only measured numbers.

## Evidence on Hand

- `README.md` → "Measured results" (18 Dec 2026, simulated traffic): crash → voice note to bus 027 in 5.1–6.4 s, median 5.2 s over 10 runs; Lambda timings. `scripts/measure.py` prints these per incident.
- Sourced problem facts in `docs/SPEC.md` and `README.md` (PIB, Business Standard, Millennium Post, LiveLaw).
- Hindi voice clips: `web/clips/km0–km8.mp3`; OG image `web/og.png`.
- No testimonials, users, pilots or real-highway results exist. Do not invent any.

## Product Principles

1. Show it happening. Every claim on screen is driven by live or logged run data.
2. Readable at ×8 on a compressed video: the state of the incident is obvious in one glance.
3. Honest framing: simulated traffic, real route, real phone, measured numbers only; no claim of preventing real crashes.
4. AWS decides; the simulator only reports. The UI never shows a warning the simulator decided itself.

## Accessibility & Inclusion

- WCAG 2.2 AA as the baseline.
- Readable in compressed YouTube video: no body text under 14 px, labels at least 12 px.
- Status colours (warned, queue, zone, uncertain) are colour-blind-safe, and colour is never the only signal: each pairs with a label or icon.
- Visible focus states; respect `prefers-reduced-motion`.
- Hindi (Devanagari) text renders correctly and is marked `lang="hi"`.
