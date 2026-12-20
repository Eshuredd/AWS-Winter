import { loadRoad } from "./road.js";
import { Traffic, BUS_ID } from "./sim.js";
import { createMap, LaneView } from "./views.js";
import { startControlCentre } from "./control.js";
import { idleGuard } from "./idle.js";
import { telegramLink } from "./telegram.js";

const STRETCHES = {
  crash: { kmFrom: 124, kmTo: 140, stopKm: 127, stopCw: "A2N", busKm: 131.5 },  // bus 4.5 km behind the crash: warned ~2-3 min after it enters
  toll: { kmFrom: 88, kmTo: 104, stopKm: 100, stopCw: "A2N", busKm: 104 },
};
const SESSION = crypto.randomUUID();  // this tab’s id for the one-sender lock: only one visitor sends to AWS at a time
const SEND_EVERY_MS = 4000;
// shortcut: ingest keeps detection state per send, so the whole stretch must fit in one call (it accepts 2,500)
const MAX_PER_CALL = 2500;

const $ = (s) => document.querySelector(s);
const fmtTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const fmtInt = new Intl.NumberFormat("en-IN");
const fmtKm = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const now = () => fmtTime.format(new Date());

// ---- shell: clock and tabs (work even if the rest fails) -----------------------------------
const tick = () => { $("#clock").textContent = `${now()} IST`; };
tick();
setInterval(tick, 1000);
{
  const tabs = [...document.querySelectorAll('[role="tab"]')], main = $(".panels");
  const wide = matchMedia("(min-width: 900px)");
  const syncPanels = () => {
    for (const tab of tabs) {
      const panel = document.getElementById(tab.dataset.panel);
      if (wide.matches) {
        panel.removeAttribute("role");
        panel.removeAttribute("tabindex");
        panel.setAttribute("aria-labelledby", `${tab.dataset.panel}-title`);
      } else {
        panel.setAttribute("role", "tabpanel");
        panel.setAttribute("tabindex", "0");
        panel.setAttribute("aria-labelledby", tab.id);
      }
    }
  };
  const select = (tab) => {
    if (main.dataset.active === tab.dataset.panel) return;
    for (const t of tabs) { t.setAttribute("aria-selected", t === tab); t.tabIndex = t === tab ? 0 : -1; }
    main.dataset.active = tab.dataset.panel;
    window.scrollTo(0, 0);
    // the open tab lives in the URL, so a reload or a shared link opens the same one
    const url = new URL(location.href);
    if (tab.dataset.panel === "cc") url.searchParams.set("tab", "cc"); else url.searchParams.delete("tab");
    history.replaceState(null, "", url);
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
  syncPanels();
  wide.addEventListener("change", syncPanels);
  if (new URLSearchParams(location.search).get("tab") === "cc") select($("#tab-cc"));
}

function fatal(text) {
  const el = $("#fatal");
  el.textContent = text;
  el.hidden = false;
  throw new Error(text);
}

let CONFIG, road;
try { ({ CONFIG } = await import("./config.js")); } catch { fatal("This page is missing config.js. Run scripts/web_config.py to create it, then reload."); }
try { road = await loadRoad("route.json"); } catch { fatal("The route data didn’t load. Reload the page to try again."); }

// ---- simulator ------------------------------------------------------------------------------
let stretch = STRETCHES.crash;
let traffic = new Traffic(road, stretch);
let running = false, stopped = null, inFlight = false;

const lanes = new LaneView($("#sim-lanes"), road, stretch);
telegramLink(CONFIG.bot, SESSION).then((url) => { if (url) { $("#tg-link").href = url; $("#tg-row").hidden = false; } });
const simMap = createMap($("#sim-map"), CONFIG, road, stretch);
const ccLanes = new LaneView($("#cc-lanes"), road, stretch);
const ccMap = createMap($("#cc-map"), CONFIG, road, stretch);
startControlCentre({
  top: $("#cc-top"), mid: $("#cc-mid"), body: $("#cc-body"),
  replay: $("#cc-replay-panel"), replayLink: $("#replay-link"),
}, CONFIG, { road, map: ccMap, lanes: ccLanes, startTraffic: () => {
  $("#tab-sim").click();  // on phones the simulator is the other tab
  if (!running) runBtn.click();
  runBtn.focus();
} });

const runBtn = $("#run"), stopBtn = $("#stop"), busBtn = $("#bus"), stretchSel = $("#stretch");

// why the stretch starts where it does: most of it is the road leading up to the stop, in the direction of travel
function renderStretchWhy() {
  $("#stretch-range").textContent = `km\u00a0${stretch.kmFrom}–${stretch.kmTo}`;
  $("#stretch-why").textContent = `Agra to Noida traffic drives from km\u00a0${stretch.kmTo} toward km\u00a0${stretch.kmFrom}. `
    + `The vehicle stops at km\u00a0${stretch.stopKm}, so this view shows the ${stretch.kmTo - stretch.stopKm} km leading up to it and ${stretch.stopKm - stretch.kmFrom} km past it.`;
}

function renderControls() {
  runBtn.textContent = running ? "Pause traffic" : "Start traffic";
  runBtn.toggleAttribute("data-primary", !running);
  stopBtn.textContent = stopped ? "Clear the crash" : `Simulate a crash at km\u00a0${stretch.stopKm}`;
  stopBtn.toggleAttribute("data-primary", running && !stopped);
  stopBtn.disabled = !running;
  const bus = traffic.hasBus();
  // the bus goes in after the crash: added first, it could pass km 127 before there is anything to warn it about
  busBtn.textContent = bus ? "Bus 027 on route" : stopped ? `Add bus 027 at km\u00a0${stretch.busKm}` : "Add bus 027 after the crash";
  busBtn.disabled = !running || bus || !stopped;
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
  $("#st-bus").innerHTML = bus ? `km\u00a0${fmtKm.format(bus.km)} <small>${Math.round(bus.kmh)} km/h</small>` : "Not added";
}

const note = (text) => {
  const el = $("#sim-note");
  el.hidden = !text;
  el.textContent = text;
};
const status = (text, tone = "") => { const el = $("#send-status"); el.textContent = text; el.dataset.tone = tone; };

runBtn.addEventListener("click", () => {
  if (!running && !checkFlow()) {
    flow.focus();
    return;
  }
  running = !running;
  if (!running) status("Traffic paused");
  else status("Traffic running · first send within 4 s", "ok");
  renderControls();
});

stopBtn.addEventListener("click", () => {
  if (stopped) {
    traffic.restart(stopped.id);
    note(`Crash cleared: vehicle ${stopped.id} is moving again. AWS closes the incident after traffic flows for about 7 minutes.`);
    stopped = null;
  } else {
    stopped = traffic.stopAt(stretch.stopCw, stretch.stopKm);
    note(stopped
      ? `Crash simulated: vehicle ${stopped.id} stopped dead at km\u00a0${fmtKm.format(stopped.km)}, Agra→Noida. AWS isn’t told about the crash: it only sees this vehicle’s speed drop to 0.`
      : `No vehicle near km\u00a0${stretch.stopKm} to crash yet. Let traffic run a little longer.`);
  }
  renderControls();
});

busBtn.addEventListener("click", () => {
  if (traffic.addBus(stretch.busKm)) note(`Bus 027 entered Agra→Noida at km\u00a0${stretch.busKm}. When AWS warns it, the Hindi voice warning plays on the bus driver’s screen.`);
  renderControls();
});

stretchSel.addEventListener("change", () => {
  stretch = STRETCHES[stretchSel.value];
  traffic = new Traffic(road, stretch, { flow: traffic.flow });
  stopped = null;
  for (const v of [lanes, ccLanes]) v.setStretch(stretch);
  simMap.setStretch(stretch);
  ccMap.setStretch(stretch);
  lanes.draw(traffic.snapshot());
  simMap.setVehicles(traffic.snapshot(true));
  renderStats();
  note(`New traffic on km\u00a0${stretch.kmFrom}–${stretch.kmTo}.`);
  renderStretchWhy();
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

// ---- sending: every 4 s, all vehicles, exactly what they would report -----------------------
async function send() {
  if (!running) return;
  if (document.hidden) return status("Paused while this tab is in the background. Keep it visible while filming.", "warn");
  if (inFlight) return;
  inFlight = true;
  const positions = traffic.reports(Date.now()), t0 = performance.now();
  let stored = 0, tracked = 0, trackerErrors = 0;
  try {
    for (let i = 0; i < positions.length; i += MAX_PER_CALL) {
      const res = await fetch(`${CONFIG.api}/positions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session: SESSION, positions: positions.slice(i, i + MAX_PER_CALL) }),
        signal: AbortSignal.timeout(8000),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409) {  // another visitor holds the live run: stop here, their run shows on the right
        running = false;
        renderControls();
        return status(body.message ?? "Someone else is running the live demo. Try again when it ends.", "warn");
      }
      if (!res.ok) return status(`AWS replied ${res.status} at ${now()}: ${body.error ?? body.message ?? "no details"}. Retrying on the next send.`, "error");
      stored += body.stored; tracked += body.tracked; trackerErrors += body.tracker_errors;
    }
    const ms = Math.round(performance.now() - t0);
    status(`Sent ${fmtInt.format(stored)} positions (${tracked} connected) at ${now()} · reply in ${ms} ms`
      + (trackerErrors ? ` · ${trackerErrors} tracker errors` : ""), trackerErrors ? "warn" : "ok");
  } catch {
    status(`Couldn’t reach AWS at ${now()}. Traffic keeps running; the next send is in 4 s.`, "error");
  } finally {
    inFlight = false;
  }
}
setInterval(send, SEND_EVERY_MS);
idleGuard($("#idle-toast"), {
  active: () => running,
  pause: () => {
    runBtn.click();
    status("Paused after 90 s with no activity, so someone else can run the demo. Start traffic to continue.", "warn");
  },
});

// ---- frame loop -----------------------------------------------------------------------------
let last = performance.now(), lastSlow = 0, hadBus = false;
function frame(t) {
  const dt = Math.min(1, (t - last) / 1000);  // a throttled background tab simply pauses the simulation
  last = t;
  if (running) {
    for (let done = 0; done < dt; done += 0.2) traffic.step(Math.min(0.2, dt - done));
    lanes.draw(traffic.snapshot());
  }
  if (running && t - lastSlow > 500) {
    lastSlow = t;
    simMap.setVehicles(traffic.snapshot(true));
    renderStats();
    if (stopped && !traffic.snapshot().some((v) => v.id === stopped.id)) { stopped = null; renderControls(); }
    if (traffic.hasBus() !== hadBus) { hadBus = !hadBus; renderControls(); }  // the bus left the stretch: it can be added again
  }
  requestAnimationFrame(frame);
}

renderControls();
renderStretchWhy();
renderStats();
lanes.draw(traffic.snapshot());
simMap.setVehicles(traffic.snapshot(true));
requestAnimationFrame(frame);
window.kohra = { get traffic() { return traffic; }, simMap, ccMap, BUS_ID };  // for console checks while testing
