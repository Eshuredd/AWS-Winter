// Highway traffic simulator: one lane per carriageway, Intelligent Driver Model car-following,
// vehicles entering at a steady flow, so a stopped vehicle makes a queue that keeps growing.
// It only produces what vehicles would report. It never decides anything about incidents or warnings.
import { sRange } from "./road.js";

export const BUS_ID = "027";
const KMH = 1 / 3.6;
const IDM = { a: 1.0, b: 2.0, T: 1.5, s0: 2.0, maxBrake: 9 };  // m/s², m/s², s, m, m/s²
const TOLL = { slow: 25 * KMH, before: 150, after: 50, ramp: 450 }; // slow to 25 km/h for the last 150 m to a booth
const CONNECTED_SHARE = 0.05;

function gauss() {
  return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
}

export class Traffic {
  constructor(road, stretch, { flow = 1200, maxConnected = 20 } = {}) {
    Object.assign(this, { road, stretch, flow, maxConnected });
    this.t = 0;
    this.seq = 0;
    this.fleetSeq = 0;
    this.lanes = {};
    for (const [name, cw] of Object.entries(road.cws)) {
      const [sIn, sOut] = sRange(cw, stretch.kmFrom, stretch.kmTo);
      // booth = the zone's start + 600 m (see scripts/prep_route.py)
      const booths = road.tolls.filter((z) => z.cw === name).map((z) => z.s0 + 600);
      this.lanes[name] = { name, cw, sIn, sOut, booths, vehicles: [], nextSpawn: 0 };
    }
    this.prefill();
  }

  connectedCount() {
    let n = 0;
    for (const L of Object.values(this.lanes)) for (const v of L.vehicles) n += v.connected;
    return n;
  }

  make(s, v) {
    const heavy = Math.random() < 0.3;
    // one connected slot is kept free for bus 027
    const connected = Math.random() < CONNECTED_SHARE && this.connectedCount() < this.maxConnected - 1;
    return {
      id: connected ? `c-${String(++this.fleetSeq).padStart(3, "0")}` : `v-${(++this.seq).toString(36)}`,
      s, v, connected, stopped: false,
      len: heavy ? 12 : 4.5,
      v0: (heavy ? 70 + gauss() * 5 : 88 + gauss() * 7) * KMH,
      side: gauss() * 1.5,  // where in the carriageway it drives, metres right of centre
    };
  }

  prefill() {
    for (const L of Object.values(this.lanes)) {
      const spacing = 23.5 / (this.flow / 3600);  // mean speed / flow
      for (let s = L.sOut - 10; s > L.sIn; s -= spacing * (0.6 + 0.8 * Math.random())) {
        const veh = this.make(s, 0);
        veh.v = Math.min(veh.v0, this.tollLimit(L, s));
        L.vehicles.push(veh);
      }
      L.vehicles.sort((a, b) => a.s - b.s);
    }
  }

  tollLimit(L, s) {
    let lim = Infinity;
    for (const booth of L.booths) {
      const d = booth - s;
      if (d >= -TOLL.after && d <= TOLL.before) lim = Math.min(lim, TOLL.slow);
      else if (d > TOLL.before && d < TOLL.before + TOLL.ramp) {
        lim = Math.min(lim, TOLL.slow + (d - TOLL.before) / TOLL.ramp * (120 * KMH - TOLL.slow));
      }
    }
    return lim;
  }

  accel(veh, lead, L) {
    const v0 = Math.min(veh.v0, this.tollLimit(L, veh.s));
    let free = 1 - (veh.v / v0) ** 4, inter = 0;
    if (lead) {
      const gap = Math.max(0.1, lead.s - lead.len - veh.s);
      const sStar = IDM.s0 + Math.max(0, veh.v * IDM.T + veh.v * (veh.v - lead.v) / (2 * Math.sqrt(IDM.a * IDM.b)));
      inter = (sStar / gap) ** 2;
    }
    return Math.max(-IDM.maxBrake, IDM.a * (free - inter));
  }

  step(dt) {
    this.t += dt;
    for (const L of Object.values(this.lanes)) {
      const vs = L.vehicles;  // ascending s; the leader of i is i + 1
      const acc = vs.map((veh, i) => (veh.stopped ? 0 : this.accel(veh, vs[i + 1], L)));
      for (let i = vs.length - 1; i >= 0; i--) {  // front first, so each leader has already moved
        const veh = vs[i], lead = vs[i + 1];
        if (veh.stopped) { veh.v = 0; continue; }
        const v1 = Math.max(0, veh.v + acc[i] * dt);
        let s1 = veh.s + (veh.v + v1) / 2 * dt;
        // shortcut: no collision physics; a vehicle that would overlap waits right behind its leader
        if (lead && s1 > lead.s - lead.len - 0.5) {
          s1 = Math.max(veh.s, lead.s - lead.len - 0.5);
          veh.v = Math.min(v1, lead.v);
        } else veh.v = v1;
        veh.s = s1;
      }
      while (vs.length && vs.at(-1).s > L.sOut) vs.pop();
      this.spawn(L);
    }
  }

  spawn(L) {
    if (this.t < L.nextSpawn) return;
    const last = L.vehicles[0];
    const gap = last ? last.s - last.len - L.sIn : Infinity;
    if (gap < IDM.s0 + 3) return;  // entry blocked by the queue: try again next step
    const veh = this.make(L.sIn, 0);
    veh.v = Math.min(veh.v0, last ? Math.max(0, (gap - IDM.s0) / IDM.T) : veh.v0);
    L.vehicles.unshift(veh);
    const headway = 3600 / this.flow;
    L.nextSpawn = this.t + headway * (0.5 + Math.random());
  }

  /** "Crash": the moving vehicle nearest km on that carriageway stops dead. Nothing else changes. */
  stopAt(cwName, km) {
    const L = this.lanes[cwName], target = L.cw.sAt(km);
    const ok = L.vehicles.filter((v) => !v.stopped && v.id !== BUS_ID && Math.abs(v.s - target) < 1500);
    const fast = ok.filter((v) => v.v > 50 * KMH);
    const pool = fast.length ? fast : ok;
    let best = null;
    for (const v of pool) if (!best || Math.abs(v.s - target) < Math.abs(best.s - target)) best = v;
    if (best) { best.stopped = true; best.v = 0; }
    return best && { id: best.id, km: L.cw.km(best.s) };
  }

  restart(id) {
    for (const L of Object.values(this.lanes)) for (const v of L.vehicles) if (v.id === id) v.stopped = false;
  }

  hasBus() {
    return this.lanes.A2N.vehicles.some((v) => v.id === BUS_ID);
  }

  /** Bus 027 joins Agra→Noida at the stretch's upstream end, or at `km` (a shorter test run). */
  addBus(km) {
    if (this.hasBus()) return false;
    const L = this.lanes.A2N, vs = L.vehicles;
    const veh = { id: BUS_ID, connected: true, stopped: false, len: 12, v0: 75 * KMH, side: 0, s: L.sIn, v: 75 * KMH };
    if (km === undefined) {
      const last = vs[0];
      if (last) { veh.s = Math.min(L.sIn, last.s - last.len - 20); veh.v = Math.min(veh.v0, last.v); }
      vs.unshift(veh);
      return true;
    }
    // slot in behind the first vehicle at or past km, keeping a safe gap
    const target = L.cw.sAt(km), i = vs.findIndex((v) => v.s >= target);
    const lead = vs[i] ?? null;
    if (lead) { veh.s = Math.min(target, lead.s - lead.len - 25); veh.v = Math.min(veh.v0, lead.v); } else veh.s = target;
    vs.push(veh);
    vs.sort((a, b) => a.s - b.s);
    return true;
  }

  snapshot(withPos = false) {
    const out = [];
    for (const L of Object.values(this.lanes)) {
      for (const v of L.vehicles) {
        const item = { id: v.id, cw: L.name, km: L.cw.km(v.s), kmh: v.v * 3.6, connected: v.connected, bus: v.id === BUS_ID };
        if (withPos) Object.assign(item, L.cw.at(v.s, v.side));
        out.push(item);
      }
    }
    return out;
  }

  /** What each vehicle would send: a GPS fix with a little noise, speed, heading (random when stopped, like real GPS). */
  reports(now) {
    const out = [];
    for (const L of Object.values(this.lanes)) {
      for (const v of L.vehicles) {
        const p = L.cw.at(v.s, v.side + gauss() * 1.5);
        const heading = v.v >= 1 ? (p.bearing + gauss() * 3 + 360) % 360 : Math.random() * 360;
        out.push({ vid: v.id, lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), speed_kmh: +(v.v * 3.6).toFixed(1),
                   heading: Math.round(heading), t: now, connected: v.connected });
      }
    }
    return out;
  }
}
