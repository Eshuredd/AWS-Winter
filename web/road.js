// Carriageway geometry, same projection as src/rules/road.py so browser and Lambda agree on s and km.
const R = 6371000, RAD = Math.PI / 180;

export class Carriageway {
  constructor(name, { coords, km_start, km_sign, label }) {
    Object.assign(this, { name, label, kmStart: km_start, kmSign: km_sign });
    const lat0 = coords.reduce((a, c) => a + c[1], 0) / coords.length;
    this.kx = RAD * R * Math.cos(lat0 * RAD);
    this.ky = RAD * R;
    this.xy = coords.map(([lon, lat]) => [lon * this.kx, lat * this.ky]);
    this.s = [0];
    this.bearing = [];
    for (let i = 1; i < this.xy.length; i++) {
      const [x0, y0] = this.xy[i - 1], [x1, y1] = this.xy[i];
      this.s.push(this.s[i - 1] + Math.hypot(x1 - x0, y1 - y0));
      this.bearing.push((Math.atan2(x1 - x0, y1 - y0) / RAD + 360) % 360);
    }
    this.length = this.s.at(-1);
  }

  km(s) { return this.kmStart + this.kmSign * s / 1000; }
  sAt(km) { return (km - this.kmStart) * 1000 / this.kmSign; }

  /** Point at distance s; `side` metres to the right of the centre line. */
  at(s, side = 0) {
    let lo = 0, hi = this.bearing.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.s[mid] <= s) lo = mid; else hi = mid - 1;
    }
    const seg = this.s[lo + 1] - this.s[lo];
    const t = seg ? Math.min(1, Math.max(0, (s - this.s[lo]) / seg)) : 0;
    const [x0, y0] = this.xy[lo], [x1, y1] = this.xy[lo + 1], b = this.bearing[lo] * RAD;
    const x = x0 + t * (x1 - x0) + Math.cos(b) * side;
    const y = y0 + t * (y1 - y0) - Math.sin(b) * side;
    return { lon: x / this.kx, lat: y / this.ky, bearing: this.bearing[lo] };
  }

  /** [[lon, lat], ...] from s0 to s1, following the original vertices. */
  line(s0, s1) {
    const a = this.at(s0), b = this.at(s1), mid = [];
    for (let i = 0; i < this.s.length; i++) {
      if (this.s[i] > s0 && this.s[i] < s1) mid.push([this.xy[i][0] / this.kx, this.xy[i][1] / this.ky]);
    }
    return [[a.lon, a.lat], ...mid, [b.lon, b.lat]];
  }
}

export function roadFromJson(d) {
  const cws = Object.fromEntries(Object.entries(d.carriageways).map(([n, c]) => [n, new Carriageway(n, c)]));
  return { cws, tolls: d.tolls, credit: d.credit };
}

export async function loadRoad(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`route data: HTTP ${res.status}`);
  return roadFromJson(await res.json());
}

/** s range of a km window on one carriageway, in travel direction: [sIn, sOut]. */
export function sRange(cw, kmFrom, kmTo) {
  const a = cw.sAt(kmFrom), b = cw.sAt(kmTo);
  return [Math.min(a, b), Math.max(a, b)];
}
