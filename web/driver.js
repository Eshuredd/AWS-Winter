// Driver screen for bus 027: polls GET /state and plays its warning out loud (clips made by scripts/make_clips.py).
const VID = "027";
const POLL_MS = 2000, FRESH_MS = 180_000;  // only play a warning sent in the last 3 min; older ones are shown, not played
const $ = (s) => document.querySelector(s);
const time = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

let CONFIG, texts, timer, lock, current;
try { ({ CONFIG } = await import("./config.js")); texts = await (await fetch("clips/clips.json")).json(); }
catch {
  $("#start").disabled = true;
  $("#setup-error").textContent = "Voice warnings couldn’t load. Reload the page to try again.";
  $("#setup-error").hidden = false;
}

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
  $("#idle").hidden = true; $("#listen").hidden = false;
  put("#status", "Checking for warnings…");
  put("#checked", "Connecting to AWS");
  $("#err").hidden = true;
  $("#status").focus();
  keepAwake(); poll(gen);
});
$("#stop").addEventListener("click", () => {
  gen++; clearTimeout(timer); lock?.release(); lock = null; audio.pause();
  current = null;
  put("#driver-announcement", "");
  $("#play-err").hidden = true;
  $("#listen").hidden = $("#alert").hidden = true; $("#idle").hidden = false;
  $("#start").focus();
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
    $("#err").textContent = `Can't reach AWS (${e.message}). Trying again every 2 s.`; $("#err").hidden = false;
  }
  timer = setTimeout(() => poll(g), POLL_MS);
}

// write only on change: the alert is a live region, and rewriting it every 2 s would re-announce it
const put = (sel, text) => { if ($(sel).textContent !== text) $(sel).textContent = text; };

function show(d) {
  put("#checked", `Last checked ${time.format(d.now)} IST`);
  const hit = d.incidents.filter((i) => i.status !== "closed")
    .map((inc) => ({ inc, w: inc.warnings.find((w) => w.vid === VID) })).find((x) => x.w);
  if (!hit) {
    if (!$("#alert").hidden && $("#alert").contains(document.activeElement)) $("#status").focus();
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
  put("#alert-meta", `Warned at ${time.format(w.t)} IST, ${(w.distance_m / 1000).toFixed(1)} km before the queue · ${inc.id}`);
  put("#status", "Warning received");
  $("#alert").hidden = false;
  if (isNew) put("#driver-announcement", texts[km].en);
  if (!played.has(inc.id) && d.now - w.t < FRESH_MS) {
    played.add(inc.id);  // held while this play is tried, so the next poll doesn't start a second one
    play(km).then((ok) => {
      if (!ok) played.delete(inc.id);  // refused: try again on the next poll while the warning is fresh
      sessionStorage.setItem("kohra-played", JSON.stringify([...played]));
    });
  }
}
