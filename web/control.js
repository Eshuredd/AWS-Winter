// Control centre: shows only what AWS decided, read from GET /state every 2 s.
// Nothing here is computed from the simulator: the incident, queue, zone, warnings and replay all come from AWS.
const POLL_MS = 2000;
const HOLD_MS = 8000;  // a change stays highlighted this long: about 1 s of video at ×8
const fmtTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const fmtDay = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const fmtInt = new Intl.NumberFormat("en-IN");
const fmt1 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
const fmtKm = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const at = (ms) => (ms ? fmtTime.format(ms) : "–");
const secs = (ms) => `${fmt1.format(ms / 1000)} s`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const CW = { A2N: "Agra→Noida", N2A: "Noida→Agra" };
const BUS = "027";
const STATUS = {
  suspected: ["Suspected", "warn", "One vehicle stopped from highway speed. Warnings already go out; a second stop within 300 m, or 60 s without movement, confirms it.", "Suspected crash"],
  confirmed: ["Confirmed", "danger", "Traffic is stopped here. The warning zone is recomputed every 10 s and moves back as the queue grows.", "Crash confirmed"],
  clearing: ["Clearing", "ok", "Vehicles have passed the incident point above 30 km/h for 2 minutes. It closes after 5 more minutes of flow.", "Traffic clearing"],
  closed: ["Closed", "muted", "", "Incident closed"],
};
const TRIGGER = { geofence: "Geofence ENTER", "time-to-queue": "Time to queue" };

export function startControlCentre({ top, mid, body, replay, replayLink }, cfg, { road, map, lanes, startTraffic }) {
  top.innerHTML = `<div id="cc-main"></div><p class="fresh feed-status" id="cc-fresh" aria-live="off">Connecting to AWS…</p><p class="sr-only" id="cc-announce" aria-live="polite"></p>`;
  replayLink.addEventListener("click", () => replay.focus({ preventScroll: true }));
  body.innerHTML = `<div id="cc-voice"></div><div id="cc-facts"></div><div id="cc-decisions"></div><div id="cc-warned"></div>`;
  const parts = { fresh: top.querySelector("#cc-fresh"), main: top.querySelector("#cc-main"), mid, facts: body.querySelector("#cc-facts"),
    decisions: body.querySelector("#cc-decisions"), voice: body.querySelector("#cc-voice"), warned: body.querySelector("#cc-warned"), replay };
  let last = null, lastOk = null, error = null, replayMsg = "";
  // the spoken texts (same as the warn Lambda’s, made by scripts/make_clips.py), to show what bus 027 heard
  let clips = null;
  fetch("clips/clips.json").then((r) => r.json()).then((j) => { clips = j; if (last) render(); }).catch(() => {});

  // only touch the DOM when a section’s content changed: keeps focus, scroll and open <details> stable
  const set = (el, html, after) => {
    if (el.dataset.html === html) return;
    const open = [...el.querySelectorAll("details[data-key][open]")].map((d) => d.dataset.key);
    el.dataset.html = html;
    el.innerHTML = html;
    for (const k of open) el.querySelector(`details[data-key="${k}"]`)?.setAttribute("open", "");
    after?.(el);
  };

  set(parts.main, `<div class="inc" aria-busy="true"><div class="skeleton" style="width:45%"></div><div class="skeleton" style="width:62%"></div></div>`);
  if (map.map) addMapLayers(map.map);

  // one request at a time: the next poll is scheduled when this one ends, and an answer that a newer poll
  // (Retry, Run replay) has overtaken is dropped, so the view never jumps back to older data
  let seq = 0, timer;
  async function poll() {
    clearTimeout(timer);
    const mine = ++seq;
    let data = null, err = null;
    try {
      const res = await fetch(`${cfg.api}/state`, { signal: AbortSignal.timeout(5000), cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
    } catch (e) {
      err = e.name === "TimeoutError" ? "no reply in 5 s" : e.message.startsWith("HTTP") ? e.message : "network error";
    }
    if (mine !== seq) return;
    if (data) { last = data; lastOk = Date.now(); error = null; } else error = err;
    render();
    timer = setTimeout(poll, POLL_MS);
  }

  function render() {
    if (!last) {  // never loaded: full error state with a retry
      if (!error) return;
      parts.fresh.hidden = true;
      set(parts.main, `<div class="state" data-tone="error"><p>Can’t load incidents from AWS (${esc(error)}). Retrying every 2 s.</p>
        <button class="btn" type="button" data-retry>Retry now</button></div>`,
        (el) => el.querySelector("[data-retry]").addEventListener("click", poll));
      return;
    }
    const age = last.tick_t ? Math.max(0, last.now - last.tick_t) : null;
    const inc = last.incidents[0];
    // no traffic is a normal state for a visitor, not a warning: say what is on screen instead
    parts.fresh.hidden = false;
    parts.fresh.dataset.tone = error ? "error" : age != null && age <= 30_000 ? "ok" : "";
    parts.fresh.textContent = error
      ? `Can’t reach AWS (${error}). Showing what AWS reported at ${at(lastOk)} IST; retrying every 2 s.`
      : age === null || age > 30_000
        ? inc ? `Last recorded run · ${fmtDay.format(inc.opened_t)} IST`
          : `AWS has received no positions ${age === null ? "yet" : `since ${at(last.tick_t)} IST`}.`
        : `AWS update ${at(last.tick_t)} IST · ${fmtInt.format(last.vehicles_seen)} vehicles · ${last.connected.length} connected`;
    replayLink.hidden = !inc;

    drawOverlays(inc);
    set(parts.mid, midHtml(inc));
    if (!inc) {
      // an empty state offers the next step as a button; while traffic is already flowing, the next step is in the simulator
      const idle = age === null || age > 30_000;
      set(parts.main, `<div class="inc state-empty"><p class="inc-where">No incident yet</p>
        <p class="hint">${idle ? "Start traffic, then simulate a crash at km 127 to see what AWS detects." : "Traffic is flowing. Simulate a crash at km 127 in the simulator to see what AWS detects."}</p>
        ${idle && startTraffic ? `<button class="btn" type="button" data-start>Start traffic</button>` : ""}</div>`,
        (el) => el.querySelector("[data-start]")?.addEventListener("click", startTraffic));
      set(parts.voice, ""); set(parts.facts, ""); set(parts.decisions, ""); set(parts.warned, ""); set(parts.replay, "");
      chartObserver?.disconnect();
      return;
    }
    set(parts.main, headHtml(inc));
    markChanges(inc);
    set(parts.voice, voiceHtml(inc));  // its own slot: facts redraw every 10 s and would cut off a playing clip
    set(parts.facts, factsHtml(inc, last.incidents.slice(1)));
    set(parts.decisions, inc.status === "closed" ? "" : decisionsHtml(inc));
    set(parts.warned, warnedHtml(inc));
    // rows warned in the last 8 s by AWS’s own clock: nothing old lights up when the page loads
    parts.warned.querySelectorAll("tr[data-t]").forEach((tr) => tr.toggleAttribute("data-fresh", last.now - Number(tr.dataset.t) < HOLD_MS));
    renderReplay(inc);
  }

  // held highlight on a status change, and one polite announcement per change or new warning; the first render only records
  let statusKey = null, statusTimer = null;
  const seenWarnings = new Set();
  const announce = (text) => { top.querySelector("#cc-announce").textContent = text; };
  function markChanges(inc) {
    const key = `${inc.id}:${inc.status}`, first = statusKey === null;
    if (!first && key !== statusKey) {
      parts.main.dataset.fresh = "";
      clearTimeout(statusTimer);
      statusTimer = setTimeout(() => delete parts.main.dataset.fresh, HOLD_MS);
      announce(`${whatHappened(inc)}: ${(STATUS[inc.status]?.[0] ?? inc.status).toLowerCase()}.`);
    }
    statusKey = key;
    for (const w of inc.warnings) {
      const k = `${inc.id}:${w.vid}`;
      if (seenWarnings.has(k)) continue;
      seenWarnings.add(k);
      if (!first) announce(`Vehicle ${w.vid} warned, ${fmtInt.format(w.distance_m)} m before the queue.`);
    }
  }

  function headHtml(inc) {
    const [label, tone, , badge = label] = STATUS[inc.status] ?? [inc.status, "muted"];
    return `<article class="inc" data-tone="${tone}">
      <div class="inc-head">
        <span class="pill" data-tone="${tone}">${inc.status === "closed" ? "" : `<span class="pill-dot" aria-hidden="true"></span>`}${esc(badge)}</span>
      </div>
      <p class="inc-where"><strong>${whatHappened(inc)}</strong> <span>${CW[inc.cw]}</span></p>
      <p class="inc-when num">${whenHappened(inc)}</p>
    </article>`;
  }

  // the card says in words what happened where; "km 127.0" is the kilometre marker, a place, not a distance
  function whatHappened(inc) {
    const where = `km\u00a0${fmtKm.format(inc.km)}`;
    return inc.status === "suspected" ? `Possible crash at ${where}` : inc.status === "closed" ? `Earlier crash at ${where}` : `Crash at ${where}`;
  }
  function whenHappened(inc) {
    const found = `Detected ${at(inc.opened_t)} IST`;
    if (inc.status === "clearing") return `${found} · traffic moving again since ${at(inc.clearing_t)}`;
    if (inc.status !== "closed") return found;
    const why = { "traffic flowing": "traffic flowing again", "no positions for 2 min": "the simulator stopped sending", "2 h cap": "the 2-hour limit" }[inc.closed_reason];
    return `${found} · closed ${at(inc.closed_t)}${why ? `, ${why}` : ""}`;
  }

  function midHtml(inc) {
    const open = !inc || inc.status !== "closed";
    const zoneLen = inc?.zone_km0 != null ? Math.abs(inc.zone_km0 - inc.zone_km1) : null;
    const n = inc?.warnings.length;
    const bus = inc?.warnings.find((w) => w.vid === BUS);
    const lead = bus ? (bus.lead_s != null ? `${fmt1.format(bus.lead_s)} <small>s</small>` : open ? "<small>on the way</small>" : "<small>run ended first</small>") : "–";
    return `<dl class="stats metric-strip">
        <div><dt>Queue length</dt><dd>${inc?.queue_m != null ? `${fmtInt.format(inc.queue_m)} <small>m</small>` : "–"}</dd></div>
        <div><dt>Warning zone${open ? "" : " (last)"}</dt><dd>${zoneLen != null ? `${fmt1.format(zoneLen)} <small>km</small>` : "–"}</dd></div>
        <div><dt>Vehicles warned</dt><dd>${n ?? "–"}</dd></div>
        <div><dt>Bus 027 warned before the queue</dt><dd>${lead}</dd></div>
      </dl>`;
  }

  function factsHtml(inc, others) {
    const about = (STATUS[inc.status] ?? [])[2];
    const bus = inc.warnings.find((w) => w.vid === BUS && w.sent_t);
    const firstReport = Number.isFinite(inc.first_report_t);
    const key = [
      firstReport
        ? `First stopped report reached AWS at ${at(inc.first_report_t)}. Incident opened at ${at(inc.opened_t)}, ${secs(inc.opened_t - inc.first_report_t)} later.`
        : `Incident opened at ${at(inc.opened_t)}.`,
      bus && `Bus 027: voice warning sent at ${at(bus.sent_t)}${firstReport ? `, ${secs(bus.sent_t - inc.first_report_t)} after the first stopped report` : ""}, ${fmtInt.format(bus.distance_m)} m before the queue.`,
      inc.status === "closed" && `Closed at ${at(inc.closed_t)}: ${esc(inc.closed_reason ?? "")}.`,
    ].filter(Boolean);
    const more = [
      inc.confirmed_t && `Confirmed at ${at(inc.confirmed_t)}.`,
      inc.approach_kmh != null && `Zone length = (approach speed ${fmt1.format(inc.approach_kmh)} km/h + queue growth ${fmt1.format(inc.growth_mps)} m/s) × 60 s + 50 m, kept within 1–8 km. Geofence moved ${inc.geofence_updates ?? 0} ${inc.geofence_updates === 1 ? "time" : "times"}.`,
    ].filter(Boolean);
    const para = (fs) => `<p class="facts">${fs.join(" ")}</p>`;
    return `<section class="sect">
      <details data-key="facts"><summary>Timeline and zone size</summary>
        ${para(key)}${about ? `<p class="hint">${about}</p>` : ""}${more.length ? para(more) : ""}
        <p class="hint">Incident ID <span class="id" translate="no">${esc(inc.id)}</span>: date, time opened, carriageway and km. Every AWS log line for this incident carries it.</p>
        ${others.length ? `<p class="hint">Also shown: ${others.map((o) => `<span class="id" translate="no">${esc(o.id)}</span> (${esc(o.status)})`).join(", ")}.</p>` : ""}
      </details>
    </section>`;
  }

  // what bus 027’s driver heard: the same words in the same voice as the warning AWS sent (the page never names the channel)
  function voiceHtml(inc) {
    const bus = inc.warnings.find((w) => w.vid === BUS && w.sent_t);
    const k = bus && (bus.clip_km ?? (bus.distance_m < 500 ? 0 : Math.min(8, Math.round(bus.distance_m / 1000))));
    if (!bus || !clips?.[k]) return "";
    return `<figure class="voice"><blockquote lang="hi">${esc(clips[k].hi)}</blockquote>
      <figcaption>“${esc(clips[k].en)}” What bus 027’s driver heard, in Amazon Polly’s Hindi voice (Kajal).</figcaption>
      <audio controls preload="none" src="clips/km${k}.mp3">Your browser can’t play this clip.</audio></figure>`;
  }

  function decisionsHtml(inc) {
    const ORDER = ["warned", "in the zone", "outside the zone", "in the queue", "past the incident", "other carriageway", "wrong way"];
    const TEXT = {
      warned: "Warned", "in the zone": "In the zone: warning on its next position", "outside the zone": "Not yet: outside the zone",
      "in the queue": "Not warned: already in the queue", "past the incident": "Not warned: past the incident",
      "other carriageway": "Not warned: other carriageway", "wrong way": "Not warned: driving the wrong way",
    };
    const vs = [...(inc.connected_view ?? [])].sort((a, b) => ORDER.indexOf(a.decision) - ORDER.indexOf(b.decision) || (a.secs ?? 1e9) - (b.secs ?? 1e9));
    if (!vs.length) return "";
    const rows = vs.map((v) => `<tr data-decision="${v.decision === "warned" ? "warned" : ""}"><td class="id" translate="no">${esc(v.vid)}</td><td>${CW[v.cw]}</td>
      <td class="r">${fmtKm.format(v.km)}</td><td class="r">${Math.round(v.speed_kmh)}</td>
      <td>${TEXT[v.decision] ?? esc(v.decision)}${v.secs != null && v.decision !== "warned" ? `<span class="sub-muted">${fmtInt.format(v.secs)} s from the queue tail</span>` : ""}</td></tr>`).join("");
    return `<details class="sect" data-key="decisions"><summary>Every connected vehicle, and what AWS decided</summary>
      <p class="hint">Updated every 10 s by the incident’s Step Functions run. Only vehicles on ${CW[inc.cw]} heading into the queue are warned.</p>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Connected vehicles and AWS decisions"><table class="tbl">
        <thead><tr><th scope="col">Vehicle</th><th scope="col">Carriageway</th><th scope="col" class="r">km</th><th scope="col" class="r">km/h</th><th scope="col">Decision</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
    </details>`;
  }

  function warnedHtml(inc) {
    const ws = inc.warnings;
    const rows = ws.map((w) => {
      const lead = w.lead_s != null ? `${fmt1.format(w.lead_s)}` : inc.status === "closed"
        ? `<span class="muted">run ended first</span>` : `<span class="muted">on the way · ETA ${fmt1.format(w.eta_s)}</span>`;
      const who = w.vid === BUS ? `<span class="id" translate="no">027</span><span class="sub">${w.sent_t ? "voice warning sent" : "sending"}</span>` : `<span class="id" translate="no">${esc(w.vid)}</span>`;
      return `<tr data-t="${w.sent_t ?? w.t}"><td>${who}</td><td>${TRIGGER[w.source] ?? esc(w.source)}</td><td class="r">${Math.round(w.speed_kmh)}</td>
        <td class="r">${fmtInt.format(w.distance_m)}</td><td class="r">${at(w.t)}</td><td class="r">${lead}</td></tr>`;
    }).join("");
    return `<details class="sect" data-key="warned"><summary>Warned vehicles${ws.length ? ` (${ws.length})` : ""}</summary>
      <p class="hint">Connected vehicles on ${CW[inc.cw]} heading into the queue, once each. Warning time is measured: from the warning to the moment the vehicle reached the queue.</p>
      ${ws.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Warned vehicles"><table class="tbl">
        <thead><tr><th scope="col">Vehicle</th><th scope="col">Trigger</th><th scope="col" class="r">km/h</th>
          <th scope="col" class="r">Metres to queue</th><th scope="col" class="r">Warned at</th><th scope="col" class="r">Warning, s</th></tr></thead>
        <tbody>${rows}</tbody></table></div>`
        : inc.status === "closed" ? `<div class="state"><p>No connected vehicle reached the zone during this incident.</p></div>`
        : `<div class="state"><p>No vehicle warned yet.</p><p class="hint">A connected vehicle is warned when it enters the zone or is within about 60 s of the queue tail.</p></div>`}
    </details>`;
  }

  let replayFor = null, pendingReplay = null, chartObserver;
  function renderReplay(inc) {
    if (replayFor !== inc.id) { replayFor = inc.id; replayMsg = ""; }
    const r = last.replay && last.replay.incident_id === inc.id ? last.replay : null;
    const running = pendingReplay === inc.id;
    const button = `<button class="btn" type="button" data-run ${running ? "disabled" : ""}>${running ? "Running replay…" : r ? "Run replay again" : "Run replay now"}</button>`;
    const msg = replayMsg ? `<p class="status" data-tone="${replayMsg.startsWith("Replay") ? "" : "error"}">${esc(replayMsg)}</p>` : "";
    if (!r) {
      chartObserver?.disconnect();
      set(parts.replay, `<section class="sect"><h2>Fixed vs moving zone</h2>
        <div class="state"><p>${inc.status === "closed" ? "The replay is running on this run’s logged positions." : "The replay runs on this run’s logged positions when the incident closes."}</p>
        <p class="hint">You can also run it now on what has been logged so far.</p>${button}${msg}</div></section>`, bindRun);
      return;
    }
    const s = r.summary, all = s.all ?? {}, before = s.before_1km ?? {}, after = s.after_1km ?? {};
    const busLead = inc.warnings.find((w) => w.vid === BUS)?.lead_s;
    const hasBusLead = Number.isFinite(busLead) && busLead >= 0;
    const avg = (g, k) => (g.n ? `${fmt1.format(g[k])} s` : "–");
    const group = after.n ? after : all;
    const comparison = after.n ? "After the queue passed 1 km" : "Across all vehicles that reached the queue";
    const maxAvg = Math.max(group.fixed_avg_s || 0, group.moving_avg_s || 0, 1);
    const bar = (name, key, variant) => `<div class="compare-row" data-series="${variant}">
      <dt>${name}</dt><dd>${avg(group, key)}
        <span class="compare-track" aria-hidden="true"><span style="width:${Math.max(0, group[key]) * 100 / maxAvg}%"></span></span>
      </dd>
    </div>`;
    const row = (name, g) => g.n ? `<tr><th scope="row">${name}</th><td class="r">${g.n}</td><td class="r">${avg(g, "fixed_avg_s")}</td><td class="r">${g.fixed_zero}</td><td class="r">${avg(g, "moving_avg_s")}</td><td class="r">${g.moving_zero}</td></tr>` : "";
    const html = `<section class="sect replay">
      <div class="replay-head">
        <div><h2>Fixed vs moving zone</h2><p class="hint">Same recorded traffic, two warning rules.</p></div>
        ${button}
      </div>
      ${msg}
      <dl class="zone-defs">
        <div><dt><span class="key key-fixed" aria-hidden="true"></span>Fixed 1 km zone</dt>
          <dd>The usual approach: a warning zone drawn once over the 1 km before the crash. It never moves, so once the queue grows longer than 1 km, vehicles get little or no warning before they reach it.</dd></div>
        <div><dt><span class="key key-moving" aria-hidden="true"></span>Moving zone (Kohra)</dt>
          <dd>AWS redraws the zone every 10 s from the back of the queue, long enough to give about 60 s of warning at the speed traffic is arriving (1–8 km). As the queue grows, the zone moves back with it.</dd></div>
      </dl>
      <p class="hint">Each mark on the chart is one vehicle that reached the queue: how many seconds of warning each rule would have given it.</p>
      <div class="replay-layout">
        <section class="comparison" aria-label="Average warning time">
          <h3>Average warning time</h3>
          ${group.n ? `<p class="hint">${comparison} · ${fmtInt.format(group.n)} vehicles</p>
            <dl>${bar("Moving zone", "moving_avg_s", "moving")}${bar("Fixed 1 km zone", "fixed_avg_s", "fixed")}</dl>
            ${after.n ? "" : `<p class="hint">No arrivals at a queue longer than 1 km.</p>`}`
            : `<p class="hint">No vehicle reached the queue in this run.</p>`}
          <p class="hint">Recorded ${at(inc.opened_t)}–${at(r.until_t)} IST · ${fmtInt.format(r.ticks)} position batches</p>
          ${hasBusLead ? `<p class="replay-warning-log"><strong>Bus 027</strong> · Warning logged ${fmt1.format(busLead)} s before reaching the queue.</p>` : ""}
        </section>
        ${r.vehicles?.length ? `<figure class="chart">
        <figcaption class="legend"><span><span class="key key-moving" aria-hidden="true"></span>Moving zone</span><span><span class="key key-fixed" aria-hidden="true"></span>Fixed 1 km zone</span></figcaption>
        <div class="chart-plot" role="img" aria-label="Seconds of warning by queue arrival time. Exact values are in the vehicle results table below."></div>
        <div class="tooltip" hidden></div>
      </figure>` : ""}
      </div>
      ${all.n ? `<details><summary>Replay summary by queue length</summary>
        <div class="table-wrap" tabindex="0" role="region" aria-label="Replay summary"><table class="tbl">
          <thead><tr><th scope="col">Reached the queue</th><th scope="col" class="r">Vehicles</th><th scope="col" class="r">Fixed, avg</th><th scope="col" class="r">Fixed: no warning</th><th scope="col" class="r">Moving, avg</th><th scope="col" class="r">Moving: no warning</th></tr></thead>
          <tbody>${after.n ? row("Before the queue passed 1 km", before) : ""}${row("After it passed 1 km", after)}${row("All", all)}</tbody></table></div>
      </details>` : ""}
      ${r.vehicles?.length ? `<details><summary>Warning time for all ${r.vehicles.length} vehicles</summary>
        <div class="table-wrap tall" tabindex="0" role="region" aria-label="Seconds of warning for each vehicle"><table class="tbl"><thead><tr><th scope="col">Vehicle</th><th scope="col" class="r">Reached queue, min after the stop</th><th scope="col" class="r">Queue then, m</th><th scope="col" class="r">Fixed zone, s</th><th scope="col" class="r">Moving zone, s</th></tr></thead>
        <tbody>${r.vehicles.map((v) => `<tr><td class="id" translate="no">${esc(v.vid)}</td><td class="r">${fmt1.format(v.arrived_s / 60)}</td><td class="r">${fmtInt.format(v.queue_m)}</td><td class="r">${fmt1.format(v.fixed_s)}</td><td class="r">${fmt1.format(v.moving_s)}</td></tr>`).join("")}</tbody></table></div>
      </details>` : ""}
    </section>`;
    set(parts.replay, html, (el) => {
      chartObserver?.disconnect();
      bindRun(el);
      const fig = el.querySelector(".chart");
      if (fig) {
        const draw = () => drawChart(fig, r);
        draw();
        let w = fig.clientWidth;
        chartObserver = new ResizeObserver(() => { if (fig.clientWidth !== w) { w = fig.clientWidth; draw(); } });
        chartObserver.observe(fig);
      }
    });
  }

  function bindRun(el) {
    el.querySelector("[data-run]")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget, inc = last.incidents[0];
      pendingReplay = inc.id;
      btn.disabled = true; btn.textContent = "Running replay…";
      try {
        const res = await fetch(`${cfg.api}/replay`, { method: "POST", signal: AbortSignal.timeout(30000),
          headers: { "content-type": "application/json" }, body: JSON.stringify({ incident_id: inc.id }) });
        replayMsg = res.ok ? `Replay updated at ${at(Date.now())} IST.` : `The replay failed (HTTP ${res.status}). Try again.`;
      } catch {
        replayMsg = "The replay took longer than 30 s to answer; its result appears here when it finishes.";
      }
      pendingReplay = null;
      delete parts.replay.dataset.html;  // force a redraw with the message
      await poll();
      (parts.replay.querySelector("[data-run]") ?? parts.replay.querySelector("h3"))?.focus();  // the old button was replaced
    });
  }

  // ---- map and lane view: zone, queue, incident point, connected vehicles as AWS last saw them ----
  function drawOverlays(inc) {
    // a closed incident keeps its last zone and queue, drawn muted and labelled, so a visitor sees what happened
    const live = inc ?? null, closed = inc?.status === "closed";
    const cw = live && road.cws[live.cw];
    const warned = new Set(inc ? inc.warnings.map((w) => w.vid) : []);
    // positions older than 30 s are not "as AWS last saw it" any more: hide them rather than show a bus that left
    const stale = !last?.tick_t || last.now - last.tick_t > 30_000;
    const vehicles = (stale ? [] : last.connected).map((v) => {
      const c = road.cws[v.cw], p = c.at(c.sAt(v.km));
      return { id: v.vid, cw: v.cw, km: v.km, kmh: v.speed_kmh, connected: true, bus: v.vid === BUS, warned: warned.has(v.vid), lon: p.lon, lat: p.lat };
    });
    if (live?.zone_km0 != null && !closed) {  // remember the zone’s previous far edge, per incident
      if (zoneStep.id !== live.id) Object.assign(zoneStep, { id: live.id, km0: live.zone_km0, prev: null });
      else if (zoneStep.km0 !== live.zone_km0) Object.assign(zoneStep, { km0: live.zone_km0, prev: zoneStep.km0 });
    }
    // the legend lists only what is drawn
    const showPrev = !!live && !closed && zoneStep.id === live.id && zoneStep.prev != null;
    for (const [id, on] of [["lg-prev", showPrev], ["lg-conn", vehicles.length > 0], ["lg-warned", vehicles.some((v) => v.warned)], ["lg-bus", vehicles.some((v) => v.bus)]]) {
      const li = document.getElementById(id);
      if (li && li.hidden === on) li.hidden = !on;
    }
    lanes.draw(vehicles, live && live.zone_km0 != null ? {
      cw: live.cw, zoneKm: [live.zone_km0, live.zone_km1], queueKm: [live.tail_km, live.km], incidentKm: live.km,
      prevZoneKm0: closed || zoneStep.id !== live.id ? null : zoneStep.prev, muted: closed,
    } : live ? { cw: live.cw, incidentKm: live.km, muted: closed } : null);
    if (!map.map) return;
    map.setVehicles(vehicles);
    const m = map.map, line = (km0, km1) => {
      const s0 = cw.sAt(km0), s1 = cw.sAt(km1);
      return { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: cw.line(Math.min(s0, s1), Math.max(s0, s1)) } };
    };
    const empty = { type: "FeatureCollection", features: [] };
    if (m.getLayer("zone")) {
      m.setPaintProperty("zone", "line-opacity", closed ? 0.7 : 0.95);
      m.setPaintProperty("queue", "line-opacity", closed ? 0.75 : 0.95);
    }
    m.getSource("zone")?.setData(live && live.zone_km0 != null ? line(live.zone_km0, live.zone_km1) : empty);
    m.getSource("queue")?.setData(live && live.tail_km != null && Math.abs(live.km - live.tail_km) > 0.005 ? line(live.tail_km, live.km) : empty);
    const p = live && cw.at(cw.sAt(live.km));
    m.getSource("incident")?.setData(p ? { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [p.lon, p.lat] } } : empty);
    tag(tags.zone, live && live.zone_km0 != null && cw.at(cw.sAt(live.zone_km0)), closed ? "Last zone" : "Warning zone");
    tag(tags.queue, live && live.tail_km != null && live.queue_m && cw.at(cw.sAt(live.tail_km)), `${closed ? "Last queue" : "Queue"} ${fmtInt.format(live?.queue_m ?? 0)} m`);
    if (live && live.zone_km0 != null && !(closed && fittedFor === live.id)) follow(live, line(live.zone_km0, live.km).geometry.coordinates);  // a closed zone is fitted once
  }

  // text on the map itself, so zone and queue never rely on colour alone
  const zoneStep = { id: null, km0: null, prev: null };
  const mkTag = (kind) => {
    const el = Object.assign(document.createElement("div"), { className: "map-tag" });
    el.dataset.kind = kind;
    el.setAttribute("aria-hidden", "true");  // the same queue and zone values appear in the incident summary
    el.innerHTML = `<span class="sw sw-${kind}" aria-hidden="true"></span><span></span>`;
    return new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, -10] });
  };
  const tags = map.map ? { zone: mkTag("zone"), queue: mkTag("queue") } : null;
  function tag(marker, p, text) {
    if (!p) { marker.remove(); return; }
    const t = marker.getElement().lastChild;
    if (t.textContent !== text) t.textContent = text;
    marker.setLngLat([p.lon, p.lat]).addTo(map.map);
  }

  // keep the zone and the incident in view: fit once per incident, and again whenever the zone grows out of view
  let fittedFor = null, userMovedAt = 0;
  map.map?.on("dragstart", () => { userMovedAt = Date.now(); });
  map.map?.on("zoomstart", (e) => { if (e.originalEvent) userMovedAt = Date.now(); });
  function follow(live, coords) {
    const m = map.map;
    if (!m.getContainer().clientWidth || !coords.length) return;
    if (fittedFor === live.id && Date.now() - userMovedAt < 30_000) return;  // leave a map the user just moved alone for 30 s
    const b = coords.reduce((bb, c) => bb.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
    const view = m.getBounds();
    if (fittedFor === live.id && view.contains(b.getNorthEast()) && view.contains(b.getSouthWest())) return;
    fittedFor = live.id;
    m.fitBounds(b, { padding: 40, maxZoom: 14, duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600 });
  }

  function addMapLayers(m) {
    const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const empty = { type: "FeatureCollection", features: [] };
    m.on("style.load", () => {
      m.addSource("zone", { type: "geojson", data: empty });
      m.addSource("queue", { type: "geojson", data: empty });
      m.addSource("incident", { type: "geojson", data: empty });
      m.addLayer({ id: "zone", type: "line", source: "zone", paint: { "line-color": css("--warning-edge"), "line-width": 10, "line-opacity": 0.95, "line-dasharray": [1.5, 0.75] } }, "vehicles");
      m.addLayer({ id: "queue", type: "line", source: "queue", paint: { "line-color": css("--danger"), "line-width": 6, "line-opacity": 0.8 } }, "vehicles");
      m.addLayer({ id: "incident", type: "circle", source: "incident", paint: { "circle-radius": 6, "circle-color": css("--danger"), "circle-stroke-width": 2, "circle-stroke-color": css("--n-950") } });
      if (last) drawOverlays(last.incidents[0]);
    });
  }

  poll();
  return { refresh: poll };
}

// ---- replay chart: seconds of warning per vehicle, by when it reached the queue ---------------------
function drawChart(fig, r) {
  const plot = fig.querySelector(".chart-plot"), tip = fig.querySelector(".tooltip");
  const W = plot.clientWidth, H = 300, M = { l: 44, r: 12, t: 24, b: 38 };
  if (!W) return;
  const vs = r.vehicles, maxX = Math.max(1, ...vs.map((v) => v.arrived_s)) / 60;
  const maxY = Math.max(70, Math.ceil(Math.max(...vs.map((v) => Math.max(v.fixed_s, v.moving_s))) / 10) * 10);
  const x = (min) => M.l + (min / maxX) * (W - M.l - M.r), y = (s) => H - M.b - (s / maxY) * (H - M.t - M.b);
  const yTicks = [0, 20, 40, 60, 80, 100, 120].filter((t) => t <= maxY);
  const step = [1, 2, 5, 10, 15, 30].find((k) => (maxX / k) <= Math.max(2, Math.floor((W - M.l - M.r) / 64))) ?? 30;
  const xTicks = []; for (let m = 0; m <= maxX + 1e-9; m += step) xTicks.push(m);
  const passed = r.summary.queue_passed_1km_at_s;
  const dots = (k, cls, shape) => vs.map((v, i) => shape === "sq"
    ? `<rect class="${cls}" data-i="${i}" x="${(x(v.arrived_s / 60) - 5).toFixed(1)}" y="${(y(v[k]) - 5).toFixed(1)}" width="10" height="10" rx="1.5"/>`
    : `<circle class="${cls}" data-i="${i}" cx="${x(v.arrived_s / 60).toFixed(1)}" cy="${y(v[k]).toFixed(1)}" r="5"/>`).join("");
  plot.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">
    ${yTicks.map((t) => `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${y(t)}" y2="${y(t)}"/><text class="tick" x="${M.l - 8}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join("")}
    ${xTicks.map((m) => `<text class="tick" x="${x(m)}" y="${H - M.b + 16}" text-anchor="middle">${m}</text>`).join("")}
    <text class="axis" x="${M.l}" y="12">Seconds of warning</text>
    <text class="axis" x="${W - M.r}" y="${H - 4}" text-anchor="end">${W < 520 ? "Minutes after the first stop" : "Minutes after the first stop, when the vehicle reached the queue"}</text>
    <line class="ref" x1="${M.l}" x2="${W - M.r}" y1="${y(60)}" y2="${y(60)}"/>
    <text class="ref-label" x="${M.l + 6}" y="${y(60) - 6}">Target 60 s</text>
    ${passed != null ? `<line class="ref" x1="${x(passed / 60)}" x2="${x(passed / 60)}" y1="${M.t}" y2="${H - M.b}"/>
      <text class="ref-label" x="${x(passed / 60) + (x(passed / 60) > W * 0.6 ? -6 : 6)}" y="${M.t + 10}" text-anchor="${x(passed / 60) > W * 0.6 ? "end" : "start"}">Queue passes 1 km</text>` : ""}
    <g class="series moving">${dots("moving_s", "dot-moving", "circle")}</g>
    <g class="series fixed">${dots("fixed_s", "dot-fixed", "sq")}</g>
    <line class="cross" y1="${M.t}" y2="${H - M.b}" visibility="hidden"/>
    <rect class="hit" x="${M.l}" y="0" width="${W - M.l - M.r}" height="${H}"/>
  </svg>`;
  const svg = plot.querySelector("svg"), cross = svg.querySelector(".cross");
  let on = null;
  const show = (i) => {
    if (on !== null) svg.querySelectorAll(`[data-i="${on}"]`).forEach((n) => n.classList.remove("on"));
    on = i;
    if (i === null) { tip.hidden = true; cross.setAttribute("visibility", "hidden"); return; }
    const v = vs[i], cx = x(v.arrived_s / 60);
    svg.querySelectorAll(`[data-i="${i}"]`).forEach((n) => n.classList.add("on"));
    cross.setAttribute("x1", cx); cross.setAttribute("x2", cx); cross.setAttribute("visibility", "visible");
    tip.innerHTML = `<strong class="id" translate="no">${esc(v.vid)}</strong><span>Reached the queue ${fmt1.format(v.arrived_s / 60)} min after the stop, queue ${fmtInt.format(v.queue_m)} m</span>
      <span><span class="key key-moving"></span>Moving zone ${fmt1.format(v.moving_s)} s</span><span><span class="key key-fixed"></span>Fixed zone ${fmt1.format(v.fixed_s)} s</span>`;
    tip.hidden = false;
    const left = Math.min(Math.max(0, cx + 12), W - tip.offsetWidth);
    tip.style.left = `${cx + 12 + tip.offsetWidth > W ? Math.max(0, cx - 12 - tip.offsetWidth) : left}px`;
    tip.style.top = `${M.t}px`;
  };
  svg.querySelector(".hit").addEventListener("pointermove", (e) => {
    const box = svg.getBoundingClientRect(), px = e.clientX - box.left;
    let best = null, bd = Infinity;
    vs.forEach((v, i) => { const d = Math.abs(x(v.arrived_s / 60) - px); if (d < bd) { bd = d; best = i; } });
    show(bd <= 24 ? best : null);
  });
  svg.querySelector(".hit").addEventListener("pointerleave", () => show(null));
}
