// Headless simulator: the same web/sim.js traffic, sent to the deployed ingest API every 4 s in real time.
// For end-to-end tests and rehearsals without a browser. It only reports positions, like the page does.
// Run (the secret goes from SSM straight into the environment, never printed):
//   KOHRA_SECRET=$(aws ssm get-parameter --name /kohra/ingest/shared_secret --with-decryption --query Parameter.Value --output text) \
//   node scripts/run_sim.mjs --minutes 12 --stop 60 --bus 90 --connected 8
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { roadFromJson } from "../web/road.js";
import { Traffic } from "../web/sim.js";

const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean)
  .map((a) => a.trim().split(/\s+/)).map(([k, v]) => [k, v === undefined ? true : Number.isNaN(+v) ? v : +v]));
const opt = { stretch: "crash", flow: 1200, minutes: 10, connected: 8, stop: 60, bus: -1, restart: -1, ...args };
const STRETCHES = { crash: { kmFrom: 124, kmTo: 140, stopKm: 127, stopCw: "A2N" },
                    toll: { kmFrom: 88, kmTo: 104, stopKm: 100, stopCw: "A2N" } };
const stretch = STRETCHES[opt.stretch];
const secret = process.env.KOHRA_SECRET;
if (!secret) { console.error("set KOHRA_SECRET"); process.exit(1); }
const api = opt.api || JSON.parse(execFileSync("aws", ["cloudformation", "describe-stacks", "--stack-name", "kohra",
  "--query", "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue", "--output", "json"])).at(0);

const road = roadFromJson(JSON.parse(readFileSync(new URL("../src/route.json", import.meta.url))));
const traffic = new Traffic(road, stretch, { flow: opt.flow, maxConnected: opt.connected });
for (let i = 0; i < 600; i++) traffic.step(0.2);  // 2 min warm-up so the stretch is in steady flow

const t0 = Date.now(), log = (m) => console.log(`${new Date().toISOString().slice(11, 19)} +${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s ${m}`);
let stopped = null, opened = [];
log(`api ${api} · stretch km ${stretch.kmFrom}-${stretch.kmTo} · flow ${opt.flow}/h · ${traffic.connectedCount()} connected`);

for (let k = 0; Date.now() - t0 < opt.minutes * 60_000; k++) {
  const tick = Date.now(), sec = (tick - t0) / 1000;
  if (opt.stop >= 0 && !stopped && sec >= opt.stop) {
    stopped = traffic.stopAt(stretch.stopCw, stretch.stopKm);
    log(stopped ? `STOP ${stopped.id} at km ${stopped.km.toFixed(2)}` : `no vehicle near km ${stretch.stopKm} yet; trying again next send`);
  }
  if (opt.bus >= 0 && sec >= opt.bus && !traffic.hasBus() && !opt.busAdded) {
    traffic.addBus(opt.buskm); opt.busAdded = true; log(`bus 027 enters at km ${opt.buskm ?? stretch.kmTo}`);
  }
  if (opt.restart >= 0 && stopped && sec >= opt.restart && !opt.restarted) { traffic.restart(stopped.id); opt.restarted = true; log(`RESTART ${stopped.id}`); }

  const positions = traffic.reports(tick);
  try {
    const res = await fetch(`${api}/positions`, { method: "POST", signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json", "x-kohra-secret": secret }, body: JSON.stringify({ positions }) });
    const body = await res.json();
    if (!res.ok) log(`HTTP ${res.status} ${JSON.stringify(body)}`);
    else {
      if (body.opened?.length) { opened.push(...body.opened); log(`AWS opened ${body.opened.join(", ")}`); }
      if (k % 15 === 0) {
        const bus = traffic.snapshot().find((v) => v.bus);
        log(`sent ${body.stored} (${body.tracked} tracked, ${body.off_road} off road, ${body.tracker_errors} tracker errors) in ${Date.now() - tick} ms`
          + (bus ? ` · bus at km ${bus.km.toFixed(2)} ${Math.round(bus.kmh)} km/h` : ""));
      }
    }
  } catch (e) { log(`send failed: ${e.message}`); }
  // advance the simulation 4 s, then wait for the next 4 s boundary
  for (let i = 0; i < 20; i++) traffic.step(0.2);
  await new Promise((r) => setTimeout(r, Math.max(0, tick + 4000 - Date.now())));
}
log(`done; incidents opened: ${opened.join(", ") || "none"}`);
