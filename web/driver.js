// Driver screen for bus 027: polls GET /state and plays its warning out loud (clips made by scripts/make_clips.py).
const VID = "027";
const POLL_MS = 2000, FRESH_MS = 180_000;  // only play a warning sent in the last 3 min; older ones are shown, not played
const $ = (s) => document.querySelector(s);
const time = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
setInterval(() => { $("#clock").textContent = `${time.format(Date.now())} IST`; }, 1000);

let CONFIG, texts, timer, lock, current;
try { ({ CONFIG } = await import("./config.js")); texts = await (await fetch("clips/clips.json")).json(); }
catch { $("#start").disabled = true; $("#start").textContent = "This page is missing its config"; }

const audio = new Audio();
const played = new Set(JSON.parse(sessionStorage.getItem("kohra-played") || "[]"));
let gen = 0;  // each Start/End trip bumps it; a poll from an earlier trip then does nothing

$("#start").addEventListener("click", () => {
  audio.muted = true; audio.src = "clips/km1.mp3";  // a muted play inside the tap unlocks later plays on iOS
  audio.play().then(() => { audio.pause(); audio.muted = false; }, () => { audio.muted = false; });
  gen++;
  $("#idle").hidden = true; $("#listen").hidden = false;
  $("#status").focus();
  keepAwake(); poll(gen);
});
$("#stop").addEventListener("click", () => {
  gen++; clearTimeout(timer); lock?.release(); lock = null; audio.pause();
  $("#listen").hidden = $("#alert").hidden = true; $("#idle").hidden = false;
  $("#start").focus();
});
$("#replay").addEventListener("click", () => current && play(current.clip_km));
document.addEventListener("visibilitychange", () => { if (!document.hidden && !$("#listen").hidden) keepAwake(); });

async function keepAwake() { try { lock = await navigator.wakeLock?.request("screen"); } catch {} }

// resolves true once the phone is actually playing; false if it refused (backgrounded, interrupted, no clip)
function play(km) {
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
    $("#err").textContent = `Can't reach AWS (${e.message}). Trying again every 2 s.`; $("#err").hidden = false;
  }
  timer = setTimeout(() => poll(g), POLL_MS);
}

// write only on change: the alert is a live region, and rewriting it every 2 s would re-announce it
const put = (sel, text) => { if ($(sel).textContent !== text) $(sel).textContent = text; };

function show(d) {
  $("#checked").textContent = `checked ${time.format(d.now)} IST`;
  const hit = d.incidents.filter((i) => i.status !== "closed")
    .map((inc) => ({ inc, w: inc.warnings.find((w) => w.vid === VID) })).find((x) => x.w);
  if (!hit) {
    current = null; $("#alert").hidden = true;
    put("#status", "No stopped traffic reported ahead of bus 027.");
    return;
  }
  const { inc, w } = hit;
  const k = w.clip_km ?? (w.distance_m < 500 ? 0 : Math.min(8, Math.round(w.distance_m / 1000)));
  const km = texts[k] ? k : 1;  // a distance this page has no clip for plays the 1 km one
  current = { ...w, clip_km: km };
  put("#alert-hi", texts[km].hi);
  put("#alert-en", texts[km].en);
  put("#alert-meta", `Warned at ${time.format(w.t)} IST, ${(w.distance_m / 1000).toFixed(1)} km before the queue · ${inc.id}`);
  put("#status", "Stopped traffic ahead. Slow down and keep your distance.");
  $("#alert").hidden = false;
  if (!played.has(inc.id) && d.now - w.t < FRESH_MS) {
    played.add(inc.id);  // held while this play is tried, so the next poll doesn't start a second one
    play(km).then((ok) => {
      if (!ok) played.delete(inc.id);  // refused: try again on the next poll while the warning is fresh
      sessionStorage.setItem("kohra-played", JSON.stringify([...played]));
    });
  }
}
