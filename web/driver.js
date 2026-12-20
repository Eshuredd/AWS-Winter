// Driver screen for bus 027: polls GET /state and plays its warning out loud (clips made by scripts/make_clips.py).
// Also maps the trip: bus 027 and the stopped vehicle as AWS last saw them, and a timeline of what happened.
import { loadRoad } from "./road.js";
import { createMap } from "./views.js";
import { Traffic } from "./sim.js";
import { idleGuard } from "./idle.js";
import { telegramLink } from "./telegram.js";

const VID = "027";
const POLL_MS = 2000, FRESH_MS = 180_000;  // only play a warning sent in the last 3 min; older ones are shown, not played
const $ = (s) => document.querySelector(s);
const time = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const fmtKm = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const hm = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });

let CONFIG, texts, timer, lock, current;
try { ({ CONFIG } = await import("./config.js")); texts = await (await fetch("clips/clips.json")).json(); }
catch {
  $("#start").disabled = true;
  $("#setup-error").textContent = "Voice warnings couldn’t load. Reload the page to try again.";
  $("#setup-error").hidden = false;
}

let road;
try { road = await loadRoad("route.json"); } catch {}  // no route: the trip card keeps its timeline, without a map

const audio = new Audio();
const played = new Set(JSON.parse(sessionStorage.getItem("kohra-played") || "[]"));
let gen = 0;  // each Start/End trip bumps it; a poll from an earlier trip then does nothing

$("#start").addEventListener("click", () => {
  audio.muted = true; audio.src = "clips/km1.mp3";  // a muted play inside the tap unlocks later plays on iOS
  audio.play().then(() => {
    if (audio.muted) audio.pause();
    audio.muted = false;
  }, () => { audio.muted = false; });
  gen++;
  $("#idle").hidden = true; $("#listen").hidden = $("#trip").hidden = $("#map-card").hidden = false;
  tripStart = Date.now(); reached = null; simEvents = []; lastTripState = null;
  showTripMode(road ? "" : "Following AWS feed");
  startSim();
  put("#trip-now", "Waiting for the first trip update…");
  $("#trip-log").replaceChildren();
  logHtml = null;
  if (road) {
    view ??= createMap($("#trip-map"), CONFIG, road, span, {
      onLoad: addLayers, fallbackHint: "Updates are still available in Trip so far.",
    });
    view.map?.resize();
  } else {
    const unavailable = document.createElement("p");
    unavailable.className = "map-msg";
    unavailable.textContent = "Route data couldn’t load. Voice warnings are still available.";
    $("#trip-map").replaceChildren(unavailable);
  }
  put("#status", "Checking for warnings…");
  put("#checked", "Connecting to AWS");
  $("#err").hidden = true;
  $("#status").focus({ preventScroll: true });
  keepAwake(); poll(gen);
});
$("#stop").addEventListener("click", () => {
  gen++; clearTimeout(timer); lock?.release(); lock = null; audio.pause(); stopSim();
  current = null; lastTripState = null;
  showTripMode("");
  put("#driver-announcement", "");
  $("#play-err").hidden = true;
  $("#listen").hidden = $("#alert").hidden = $("#trip").hidden = $("#map-card").hidden = true; $("#idle").hidden = false;
  view?.setVehicles([]);
  view?.map?.getSource("queue")?.setData(empty);
  view?.map?.getSource("incident")?.setData(empty);
  $("#start").focus({ preventScroll: true });
});
$("#replay").addEventListener("click", () => current && play(current.clip_km));
document.addEventListener("visibilitychange", () => { if (!document.hidden && !$("#listen").hidden) keepAwake(); });

async function keepAwake() {
  const trip = gen;
  try {
    const requested = await navigator.wakeLock?.request("screen");
    if (trip !== gen) await requested?.release();
    else lock = requested;
  } catch {}
}

// resolves true once the phone is actually playing; false if it refused (backgrounded, interrupted, no clip)
function play(km) {
  audio.muted = false;
  audio.src = `clips/km${km}.mp3`; audio.currentTime = 0;
  return audio.play().then(() => { $("#play-err").hidden = true; return true; },
                           () => { $("#play-err").hidden = false; return false; });
}

async function poll(g) {
  clearTimeout(timer);
  try {
    const res = await fetch(`${CONFIG.api}/state`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`AWS answered ${res.status}`);
    const d = await res.json();
    if (g !== gen) return;
    show(d);
    $("#err").hidden = true;
  } catch (e) {
    if (g !== gen) return;
    put("#status", current ? "Last received warning" : "Warning feed unavailable");
    $("#err").textContent = `Can’t reach AWS (${e.message}). Trying again every 2 s.`; $("#err").hidden = false;
  }
  timer = setTimeout(() => poll(g), POLL_MS);
}

// write only on change: the alert is a live region, and rewriting it every 2 s would re-announce it
const put = (sel, text) => { if ($(sel).textContent !== text) $(sel).textContent = text; };

function showTripMode(following) {
  put("#header-trip-mode", following ? ` · ${following}` : "");
  $("#trip-mode").hidden = Boolean(following);
}

function show(d) {
  put("#checked", `Last checked ${time.format(d.now)} IST`);
  drawTrip(d);
  const hit = d.incidents.filter((i) => i.status !== "closed")
    .map((inc) => ({ inc, w: inc.warnings.find((w) => w.vid === VID) })).find((x) => x.w);
  if (!hit) {
    if (!$("#alert").hidden && $("#alert").contains(document.activeElement)) $("#status").focus({ preventScroll: true });
    current = null; $("#alert").hidden = true;
    put("#status", "No warning for bus 027");
    put("#driver-announcement", "");
    return;
  }
  const { inc, w } = hit;
  const k = w.clip_km ?? (w.distance_m < 500 ? 0 : Math.min(8, Math.round(w.distance_m / 1000)));
  const km = texts[k] ? k : 1;  // a distance this page has no clip for plays the 1 km one
  const isNew = current?.incidentId !== inc.id;
  current = { ...w, clip_km: km, incidentId: inc.id };
  put("#alert-hi", texts[km].hi);
  put("#alert-en", texts[km].en);
  put("#alert-meta", `Warned ${fmtKm.format(w.distance_m / 1000)} km before the queue, at ${hm.format(w.t)}`);  // incident id lives in the control centre
  put("#status", "Warning received");
  $("#alert").hidden = false;
  if (isNew) put("#driver-announcement", texts[km].en);
  if (!played.has(inc.id) && d.now - w.t < FRESH_MS) {
    played.add(inc.id);  // held while this play is tried, so the next poll doesn’t start a second one
    play(km).then((ok) => {
      if (!ok) played.delete(inc.id);  // refused: try again on the next poll while the warning is fresh
      sessionStorage.setItem("kohra-played", JSON.stringify([...played]));
    });
  }
}

// ---- trip map and timeline -----------------------------------------------------------------
let view, span = { kmFrom: 124, kmTo: 140 }, tripStart, reached, logHtml, lastTripState;
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const empty = { type: "FeatureCollection", features: [] };

function addLayers(m) {
  m.addSource("queue", { type: "geojson", data: empty });
  m.addSource("incident", { type: "geojson", data: empty });
  m.addLayer({ id: "queue", type: "line", source: "queue", paint: { "line-color": css("--danger"), "line-width": 6, "line-opacity": 0.8 } }, "vehicles");
  m.addLayer({ id: "incident", type: "circle", source: "incident", paint: { "circle-radius": 7, "circle-color": css("--danger"), "circle-stroke-width": 2, "circle-stroke-color": css("--n-950") } });
  if (lastTripState) drawTrip(lastTripState);
}

function drawTrip(d) {
  lastTripState = d;
  const inc = d.incidents.find((i) => i.status !== "closed");
  const cw = inc && road?.cws[inc.cw];
  const w = inc?.warnings.find((x) => x.vid === VID);
  // positions older than 30 s are not where the bus is now: hide it rather than show it parked
  const fresh = d.tick_t && d.now - d.tick_t < 30_000;
  const vehicles = (fresh && road ? d.connected : []).map((v) => {
    const c = road.cws[v.cw], p = c.at(c.sAt(v.km));
    return { cw: v.cw, km: v.km, kmh: v.speed_kmh, connected: true, bus: v.vid === VID, warned: v.vid === VID && !!w, lon: p.lon, lat: p.lat };
  });
  const bus = vehicles.find((v) => v.bus);
  const gap = bus && inc && bus.cw === inc.cw ? Math.abs(bus.km - inc.km) : null;  // along the road, to the stopped vehicle
  if (reached && reached.id !== inc?.id) reached = null;
  if (!reached && gap != null && inc.tail_km != null && gap <= Math.abs(inc.tail_km - inc.km) + 0.2) reached = { id: inc.id, t: d.tick_t };

  put("#trip-now", !bus ? (sim ? "Bus 027 joins in a few seconds." : "Bus 027 isn’t on the road yet.")
    : gap != null ? `Bus 027 at km\u00a0${fmtKm.format(bus.km)}, ${fmtKm.format(gap)} km from the stopped vehicle`
    : `Bus 027 at km\u00a0${fmtKm.format(bus.km)}, ${Math.round(bus.kmh)} km/h · no stopped vehicle ahead`);

  const rows = [[tripStart, "Trip started"]];
  rows.push(...simEvents);
  if (inc) rows.push([inc.opened_t, `AWS spotted the stopped vehicle at km\u00a0${fmtKm.format(inc.km)}${cw ? `, ${cw.label}` : ""}`]);
  if (w) rows.push([w.sent_t ?? w.t, `Warning sent, ${fmtKm.format(w.distance_m / 1000)} km before the queue`]);
  if (reached) rows.push([reached.t, "Bus 027 reached the queue"]);
  const html = rows.sort((a, b) => a[0] - b[0])
    .map(([t, text]) => `<li><time datetime="${new Date(t).toISOString()}">${time.format(t)}</time><span>${text}</span></li>`).join("");
  if (html !== logHtml) $("#trip-log").innerHTML = logHtml = html;

  const m = view?.map;
  if (!m) return;
  view.setVehicles(vehicles);
  // frame the bus and the stopped vehicle together; refits as the gap closes
  const kms = [inc?.km, inc?.tail_km, bus?.km].filter((k) => k != null);
  if (kms.length) {
    const s = { kmFrom: Math.floor(Math.min(...kms)) - 1, kmTo: Math.ceil(Math.max(...kms)) + 1 };
    if (s.kmFrom !== span.kmFrom || s.kmTo !== span.kmTo) view.setStretch(span = s);
  }
  const line = (a, b) => { const s0 = cw.sAt(a), s1 = cw.sAt(b); return { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: cw.line(Math.min(s0, s1), Math.max(s0, s1)) } }; };
  const p = cw?.at(cw.sAt(inc.km));
  m.getSource("queue")?.setData(cw && inc.tail_km != null && Math.abs(inc.km - inc.tail_km) > 0.005 ? line(inc.tail_km, inc.km) : empty);
  m.getSource("incident")?.setData(p ? { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [p.lon, p.lat] } } : empty);
}

// ---- the simulated trip: same run as the README (stop at 15 s, bus 027 at km 131.5 at 25 s) -----------
const RUN = { kmFrom: 124, kmTo: 140, stopKm: 127, stopCw: "A2N", busKm: 131.5, stopAtS: 15, busAtS: 25 };
let sim = null, simEvents = [];
// Speed-up: traffic moves k times faster and reports k times its speed, so AWS (which runs on the real clock)
// sees a consistent road and sizes the zone for it. Max 2×: ingest rejects any speed over 250 km/h (cars reach ~110).
// Timeline times stay real; 1× is the run measured for the README.
const speed = () => Number($("#speed").value);
const showSpeed = () => {
  const k = speed();
  put("#speed-out", `${k}×`);
  put("#speed-hint", k === 1 ? "Real time." : `One minute here is ${k} minutes on the road. Vehicles report ${k}× their speed so AWS keeps up.`);
};
$("#speed").addEventListener("input", showSpeed);
showSpeed();

function startSim() {
  if (!road || !CONFIG) {
    $("#speed-row").hidden = true;
    return put("#sim-note", "Following positions from the AWS feed.");
  }
  const traffic = new Traffic(road, RUN);
  for (let i = 0; i < 600; i++) traffic.step(0.2);  // 2 min warm-up, as scripts/run_sim.mjs does
  const me = sim = { traffic, session: crypto.randomUUID(), simT: 0, last: Date.now(), stopped: null, bus: false };
  $("#speed-row").hidden = false;
  telegramLink(CONFIG.bot, me.session).then((url) => { if (url && sim === me) { $("#tg-link").href = url; $("#tg-row").hidden = false; } });
  put("#sim-note", `Simulated traffic on km\u00a0${RUN.kmFrom}–${RUN.kmTo}, sent to AWS every 4 s.`);
  const tick = async () => {
    if (sim !== me) return;
    const now = Date.now(), k = speed(), simDt = Math.min(60, (now - me.last) / 1000) * k;
    for (let dt = simDt; dt > 0; dt -= 0.2) traffic.step(Math.min(0.2, dt));
    me.last = now;
    const sec = me.simT += simDt;  // scenario times are road seconds
    if (!me.stopped && sec >= RUN.stopAtS && (me.stopped = traffic.stopAt(RUN.stopCw, RUN.stopKm))) {
      simEvents.push([now, `Simulated crash: a vehicle stopped at km\u00a0${fmtKm.format(me.stopped.km)}`]);
    }
    if (!me.bus && sec >= RUN.busAtS && (me.bus = traffic.addBus(RUN.busKm))) simEvents.push([now, `Bus 027 joined at km\u00a0${RUN.busKm}`]);
    try {
      const res = await fetch(`${CONFIG.api}/positions`, {
        method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ session: me.session, positions: traffic.reports(now).map((p) => ({ ...p, speed_kmh: +(p.speed_kmh * k).toFixed(1) })) }),
      });
      if (sim !== me) return;
      if (res.status === 409) {  // someone else holds the one-sender lock: follow their bus instead
        stopSim();
        $("#speed-row").hidden = $("#tg-row").hidden = true;  // their run, their speed and their chat
        showTripMode("Following another run");
        return put("#sim-note", "");
      }
      if (!res.ok) throw new Error(`AWS answered ${res.status}`);
      put("#sim-note", `Simulated traffic on km\u00a0${RUN.kmFrom}–${RUN.kmTo}, sent to AWS every 4 s.`);
    } catch (e) {
      if (sim !== me) return;
      put("#sim-note", `Couldn’t send traffic to AWS (${e.message}). Trying again in 4 s.`);
    }
    me.timer = setTimeout(tick, Math.max(0, now + 4000 - Date.now()));
  };
  tick();
}

idleGuard($("#idle-toast"), {
  active: () => !!sim,
  pause: () => {
    stopSim();
    put("#sim-note", "Traffic paused after 90 s with no activity, so someone else can use the simulator. End the trip and start again to continue.");
  },
});

function stopSim() {
  $("#tg-row").hidden = true;
  clearTimeout(sim?.timer);
  sim = null;
}
