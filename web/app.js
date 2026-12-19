import { loadRoad } from "./road.js";
import { Traffic, BUS_ID } from "./sim.js";
import { createMap, LaneView } from "./views.js";
import { startControlCentre } from "./control.js";

const STRETCHES = {
  crash: { kmFrom: 124, kmTo: 140, stopKm: 127, stopCw: "A2N" },
  toll: { kmFrom: 88, kmTo: 104, stopKm: 100, stopCw: "A2N" },
};
const KEY_STORE = "kohra.ingestKey";
const SEND_EVERY_MS = 4000;
// shortcut: ingest keeps detection state per send, so the whole stretch must fit in one call (it accepts 2,500)
const MAX_PER_CALL = 2500;

const $ = (s) => document.querySelector(s);
const fmtTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const fmtInt = new Intl.NumberFormat("en-IN");
const now = () => fmtTime.format(new Date());

// ---- shell: clock and tabs (work even if the rest fails) -----------------------------------
const tick = () => { $("#clock").textContent = `${now()} IST`; };
tick();
setInterval(tick, 1000);
{
  const tabs = [...document.querySelectorAll('[role="tab"]')], main = $(".panels");
  const select = (tab) => {
    for (const t of tabs) { t.setAttribute("aria-selected", t === tab); t.tabIndex = t === tab ? 0 : -1; }
    main.dataset.active = tab.dataset.panel;
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => select(t));
    t.addEventListener("keydown", (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1, Home: -i, End: tabs.length - 1 - i }[e.key];
      if (d === undefined) return;
      e.preventDefault();
      const next = tabs[(i + d + tabs.length) % tabs.length];
      select(next); next.focus();
    });
  });
}

function fatal(text) {
  const el = $("#fatal");
  el.textContent = text;
  el.hidden = false;
  throw new Error(text);
}

let CONFIG, road;
try { ({ CONFIG } = await import("./config.js")); } catch { fatal("This page is missing config.js. Run scripts/web_config.py to create it, then reload."); }
try { road = await loadRoad("route.json"); } catch { fatal("The route data didn't load. Reload the page to try again."); }

// ---- simulator ------------------------------------------------------------------------------
let stretch = STRETCHES.crash;
let traffic = new Traffic(road, stretch);
let running = false, stopped = null, inFlight = false;

const lanes = new LaneView($("#sim-lanes"), road, stretch);
const simMap = createMap($("#sim-map"), CONFIG, road, stretch);
const ccLanes = new LaneView($("#cc-lanes"), road, stretch);
const ccMap = createMap($("#cc-map"), CONFIG, road, stretch);
startControlCentre({ top: $("#cc-top"), mid: $("#cc-mid"), body: $("#cc-body"), replay: $("#cc-replay-panel") }, CONFIG, { road, map: ccMap, lanes: ccLanes, getKey: () => sessionStorage.getItem(KEY_STORE) });

const runBtn = $("#run"), stopBtn = $("#stop"), busBtn = $("#bus"), stretchSel = $("#stretch");

function renderControls() {
  runBtn.textContent = running ? "Pause traffic" : sessionStorage.getItem(KEY_STORE) ? "Start traffic" : "Start traffic (not sent)";
  runBtn.toggleAttribute("data-primary", !running);
  stopBtn.textContent = stopped ? "Restart stopped vehicle" : `Stop a vehicle at km ${stretch.stopKm}`;
  stopBtn.toggleAttribute("data-primary", running && !stopped);
  stopBtn.disabled = !running;
  const bus = traffic.hasBus();
  busBtn.textContent = bus ? "Bus 027 is on the stretch" : `Bus 027 enters at km ${stretch.kmTo}`;
  busBtn.disabled = !running || bus;
  stretchSel.disabled = running;
  $("#stretch-hint").hidden = !running;
  $("#legend-toll").hidden = !lanes.tolls.length;
}

function renderStats() {
  const snap = traffic.snapshot();
  const bus = snap.find((v) => v.bus);
  $("#st-total").textContent = fmtInt.format(snap.length);
  $("#st-conn").textContent = fmtInt.format(snap.filter((v) => v.connected).length);
  $("#st-stop").textContent = fmtInt.format(snap.filter((v) => v.kmh < 5).length);
  $("#st-bus").innerHTML = bus ? `km ${bus.km.toFixed(1)} <small>${Math.round(bus.kmh)} km/h</small>` : "Not on stretch";
}

const note = (text) => { $("#sim-note").textContent = text; };
const status = (text, tone = "") => { const el = $("#send-status"); el.textContent = text; el.dataset.tone = tone; };

runBtn.addEventListener("click", () => {
  running = !running;
  if (!running) status("Paused. Nothing is sent while traffic is paused.");
  else if (!sessionStorage.getItem(KEY_STORE)) { status("Traffic is running here but not sent: save the ingest key below.", "warn"); $("#owner").open = true; }
  else status("Running. First send within 4 s.");
  renderControls();
});

stopBtn.addEventListener("click", () => {
  if (stopped) {
    traffic.restart(stopped.id);
    note(`Vehicle ${stopped.id} is moving again. Only its position and speed go to AWS.`);
    stopped = null;
  } else {
    stopped = traffic.stopAt(stretch.stopCw, stretch.stopKm);
    note(stopped
      ? `Vehicle ${stopped.id} stopped at km ${stopped.km.toFixed(1)}, Agra→Noida. AWS is not told: it only sees this vehicle's speed drop to 0.`
      : `No vehicle near km ${stretch.stopKm} to stop yet. Let traffic run a little longer.`);
  }
  renderControls();
});

busBtn.addEventListener("click", () => {
  if (traffic.addBus()) note(`Bus 027 entered Agra→Noida at km ${stretch.kmTo}. Its warnings go to the linked Telegram chat.`);
  renderControls();
});

stretchSel.addEventListener("change", () => {
  stretch = STRETCHES[stretchSel.value];
  traffic = new Traffic(road, stretch, { flow: traffic.flow });
  stopped = null;
  for (const v of [lanes, ccLanes]) v.setStretch(stretch);
  simMap.setStretch(stretch);
  ccMap.setStretch(stretch);
  note(`New traffic on km ${stretch.kmFrom}–${stretch.kmTo}.`);
  renderControls();
});

// flow: validate on change (blur/Enter); once wrong, re-check while typing
const flow = $("#flow"), flowErr = $("#flow-error");
function checkFlow() {
  const n = Number(flow.value.replace(/[\s,]/g, ""));
  const ok = Number.isFinite(n) && n >= 300 && n <= 2400;
  flow.setAttribute("aria-invalid", !ok);
  flowErr.hidden = ok;
  flowErr.textContent = ok ? "" : "Use a number from 300 to 2,400 vehicles per hour.";
  if (ok) { traffic.flow = n; flow.value = n; }
  return ok;
}
flow.addEventListener("change", checkFlow);
flow.addEventListener("input", () => { if (flow.getAttribute("aria-invalid") === "true") checkFlow(); });

// ingest key: a real form so Enter works; kept in sessionStorage, so it is gone when the tab closes
const keyForm = $("#key-form"), keyInput = $("#key"), keyErr = $("#key-error");
function renderKey(error = "") {
  const has = !!sessionStorage.getItem(KEY_STORE);
  keyForm.hidden = has && !error;
  $("#key-saved").hidden = !keyForm.hidden;
  keyErr.hidden = !error;
  keyErr.textContent = error;
  keyInput.setAttribute("aria-invalid", !!error);
  renderControls();  // the Start button says whether traffic is sent
  if (error) {
    $("#owner").open = true;
    keyInput.classList.remove("shake"); void keyInput.offsetWidth; keyInput.classList.add("shake");
  }
}
function keyProblem(v) {
  if (!v) return "Paste the ingest key to save it.";
  if (/\s/.test(v)) return "The key has a space in it. Paste it again without spaces.";
  return "";
}
keyForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const v = keyInput.value.trim(), problem = keyProblem(v);
  if (problem) { renderKey(problem); keyInput.focus(); return; }
  sessionStorage.setItem(KEY_STORE, v);
  keyInput.value = "";
  renderKey();
  status(running ? "Key saved. Next send within 4 s." : "Key saved. Start traffic to send positions.");
});
keyInput.addEventListener("input", () => { if (keyInput.getAttribute("aria-invalid") === "true") renderKey(keyProblem(keyInput.value.trim())); });
$("#key-change").addEventListener("click", () => { keyForm.hidden = false; $("#key-saved").hidden = true; keyInput.focus(); });

// ---- sending: every 4 s, all vehicles, exactly what they would report -----------------------
async function send() {
  if (!running) return;
  if (document.hidden) return status("Paused while this tab is in the background. Keep it visible while filming.", "warn");
  const key = sessionStorage.getItem(KEY_STORE);
  if (!key) return status("Traffic is running but not sent: save the ingest key below.", "warn");
  if (inFlight) return;
  inFlight = true;
  const positions = traffic.reports(Date.now()), t0 = performance.now();
  let stored = 0, tracked = 0, trackerErrors = 0;
  try {
    for (let i = 0; i < positions.length; i += MAX_PER_CALL) {
      const res = await fetch(`${CONFIG.api}/positions`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-kohra-secret": key },
        body: JSON.stringify({ positions: positions.slice(i, i + MAX_PER_CALL) }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401) {
        sessionStorage.removeItem(KEY_STORE);
        renderKey("AWS rejected this key. Paste the value of /kohra/ingest/shared_secret again.");
        return status("AWS rejected the ingest key, so nothing was stored.", "error");
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return status(`AWS replied ${res.status} at ${now()}: ${body.error ?? body.message ?? "no details"}. Retrying on the next send.`, "error");
      stored += body.stored; tracked += body.tracked; trackerErrors += body.tracker_errors;
    }
    const ms = Math.round(performance.now() - t0);
    status(`Sent ${fmtInt.format(stored)} positions (${tracked} connected) at ${now()} · reply in ${ms} ms`
      + (trackerErrors ? ` · ${trackerErrors} tracker errors` : ""), trackerErrors ? "warn" : "");
  } catch {
    status(`Couldn't reach AWS at ${now()}. Traffic keeps running; the next send is in 4 s.`, "error");
  } finally {
    inFlight = false;
  }
}
setInterval(send, SEND_EVERY_MS);

// ---- frame loop -----------------------------------------------------------------------------
let last = performance.now(), lastSlow = 0, hadBus = false;
function frame(t) {
  const dt = Math.min(1, (t - last) / 1000);  // a throttled background tab simply pauses the simulation
  last = t;
  if (running) for (let done = 0; done < dt; done += 0.2) traffic.step(Math.min(0.2, dt - done));
  lanes.draw(traffic.snapshot());
  if (t - lastSlow > 500) {
    lastSlow = t;
    simMap.setVehicles(traffic.snapshot(true));
    renderStats();
    if (stopped && !traffic.snapshot().some((v) => v.id === stopped.id)) { stopped = null; renderControls(); }
    if (traffic.hasBus() !== hadBus) { hadBus = !hadBus; renderControls(); }  // the bus left the stretch: it can be added again
  }
  requestAnimationFrame(frame);
}

renderControls();
renderKey();
renderStats();
requestAnimationFrame(frame);
window.kohra = { get traffic() { return traffic; }, simMap, ccMap, BUS_ID };  // for console checks while testing
