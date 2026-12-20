// Shared views: the Amazon Location map and the lane view canvas. Used by both panels.
import { sRange } from "./road.js";

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
// a rem type token in px, for canvas text
const remPx = (name) => parseFloat(css(name)) * parseFloat(getComputedStyle(document.documentElement).fontSize);
const mapScheme = () => document.documentElement.dataset.theme === "light" ? "Light" : "Dark";

function stretchFeatures(road, stretch, padKm = 1) {
  return {
    type: "FeatureCollection",
    features: Object.values(road.cws).map((cw) => {
      const [s0, s1] = sRange(cw, stretch.kmFrom - padKm, stretch.kmTo + padKm);
      return { type: "Feature", properties: { cw: cw.name }, geometry: { type: "LineString", coordinates: cw.line(s0, s1) } };
    }),
  };
}

function bounds(road, stretch) {
  const pts = stretchFeatures(road, stretch, 0).features.flatMap((f) => f.geometry.coordinates);
  const lons = pts.map((p) => p[0]), lats = pts.map((p) => p[1]);
  return [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]];
}

/** Map with the route and a vehicle layer. Shows a skeleton while loading and a message if tiles fail. */
export function createMap(el, cfg, road, stretch, {
  onLoad, fallbackHint = "Use the carriageway view above to follow traffic.",
} = {}) {
  const unavailable = () => {
    const msg = document.createElement("div");
    msg.className = "map-msg";
    msg.textContent = `The map is unavailable. ${fallbackHint}`;
    el.classList.remove("is-loading");
    el.replaceChildren();
    el.append(msg);
    return { map: null, setStretch() {}, setVehicles() {} };
  };
  if (!globalThis.maplibregl) return unavailable();
  let colorScheme = mapScheme();
  const styleUrl = () => `https://maps.geo.${cfg.region}.amazonaws.com/v2/styles/Standard/descriptor`
    + `?key=${encodeURIComponent(cfg.mapsKey)}&color-scheme=${colorScheme}&political-view=IND`;
  el.classList.add("is-loading");
  let map;
  try {
    map = new maplibregl.Map({
      container: el, style: styleUrl(), center: [77.7, 27.5], zoom: 11,
      cooperativeGestures: true, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxPitch: 0,
      attributionControl: { compact: true },
    });
  } catch {
    return unavailable();
  }
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  map.touchZoomRotate.disableRotation();
  // Fit the stretch, but never below zoom 11: the dark style draws almost nothing out here below that.
  // The lane view always shows the whole stretch.
  let fitted = false;
  const fit = (s) => {
    const cam = el.clientWidth ? map.cameraForBounds(bounds(road, s), { padding: 24 }) : null;
    if (!cam) return;  // hidden (mobile tab): fit once it gets a size
    fitted = true;
    map.jumpTo({ center: cam.center, zoom: Math.max(11, cam.zoom) });
  };
  fit(stretch);
  map.on("resize", () => { if (!fitted) fit(current); });
  // Keep the attribution collapsed to its button unless the visitor opens it (MapLibre re-expands it on
  // every resize of a narrow map, covering it). The page footer repeats the credits.
  map.once("load", () => {
    const a = el.querySelector(".maplibregl-ctrl-attrib");
    if (!a) return;
    let userOpen = false;
    a.querySelector(".maplibregl-ctrl-attrib-button")?.addEventListener("click", () => { userOpen = !userOpen; });
    // only write when something is open: every write re-fires the observer
    const close = () => {
      if (userOpen) return;
      if (a.classList.contains("maplibregl-compact-show")) a.classList.remove("maplibregl-compact-show");
      if (a.hasAttribute("open")) a.removeAttribute("open");
    };
    new MutationObserver(close).observe(a, { attributes: true, attributeFilter: ["class", "open"] });
    close();
  });

  let current = stretch, vehicles = { type: "FeatureCollection", features: [] }, msg = null;
  const reloadStyle = () => {
    msg?.remove();
    msg = null;
    el.classList.add("is-loading");
    map.setStyle(styleUrl(), { diff: false });
  };
  document.addEventListener("kohra-theme-change", () => {
    colorScheme = mapScheme();
    reloadStyle();
  });
  const busMarker = new maplibregl.Marker({ element: Object.assign(document.createElement("div"), { className: "bus-marker", textContent: "Bus 027" }), anchor: "bottom", offset: [0, -6] });
  busMarker.getElement().setAttribute("aria-hidden", "true");  // the bus status is also available in the panel

  map.on("style.load", () => {
    // fog: the base map’s own layers sit back, so only Kohra’s layers (added below, full strength) are bright.
    // shortcut: layers whose opacity is an expression keep it unchanged; fine for the Standard dark style
    const FOG = { line: ["line-opacity", 0.5], fill: ["fill-opacity", 0.6], symbol: ["text-opacity", 0.6], raster: ["raster-opacity", 0.6] };
    for (const l of map.getStyle().layers) {
      const [prop, f] = FOG[l.type] ?? [];
      const v = prop && map.getPaintProperty(l.id, prop);
      if (prop && (v === undefined || typeof v === "number")) map.setPaintProperty(l.id, prop, (v ?? 1) * f);
    }
    map.addSource("route", { type: "geojson", data: stretchFeatures(road, current), attribution: "Route © OpenStreetMap contributors, ODbL" });
    map.addLayer({ id: "route", type: "line", source: "route", paint: { "line-color": css("--route-ink"), "line-width": 2, "line-opacity": 0.85 } });
    map.addSource("vehicles", { type: "geojson", data: vehicles });
    map.addLayer({
      id: "vehicles", type: "circle", source: "vehicles",
      // states differ by size and shape, not only colour: warned = large with a white ring, stopped = hollow red ring
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"],
          9, ["match", ["get", "kind"], "warned", 4, "connected", 2.5, "stopped", 2.5, 1.5],
          15, ["match", ["get", "kind"], "warned", 10, "connected", 7, "stopped", 7, 5]],
        "circle-color": ["match", ["get", "kind"],
          "connected", css("--tracking"), "stopped", css("--surface-canvas"), "warned", css("--success"), css("--text-secondary")],
        "circle-stroke-width": ["match", ["get", "kind"], "warned", 2, "stopped", 2, 0],
        "circle-stroke-color": ["match", ["get", "kind"], "warned", css("--n-50"), css("--danger")],
      },
    });
    onLoad?.(map);
    el.classList.remove("is-loading");
    msg?.remove(); msg = null;
  });

  map.on("error", (e) => {
    const status = e.error?.status;
    // a single tile or glyph failing on a working map is not "the map didn’t load"
    if (msg || (map.getSource("route") && status !== 401 && status !== 403)) return;
    el.classList.remove("is-loading");
    msg = document.createElement("div");
    msg.className = "map-msg";
    const description = document.createElement("p");
    description.textContent = `The map didn’t load${status ? ` (AWS returned ${status})` : ""}. ${fallbackHint}`;
    const retry = Object.assign(document.createElement("button"), { className: "btn", type: "button", textContent: "Load map again" });
    retry.onclick = reloadStyle;
    msg.append(description, retry);
    el.append(msg);
  });

  return {
    map,
    setStretch(s) {
      current = s;
      map.getSource("route")?.setData(stretchFeatures(road, s));
      fit(s);
    },
    setVehicles(list) {
      let bus = null;
      vehicles = {
        type: "FeatureCollection",
        features: list.filter((v) => (v.bus ? ((bus = v), false) : true)).map((v) => ({
          type: "Feature",
          properties: { kind: v.warned ? "warned" : v.kmh < 5 ? "stopped" : v.connected ? "connected" : "car" },
          geometry: { type: "Point", coordinates: [v.lon, v.lat] },
        })),
      };
      map.getSource("vehicles")?.setData(vehicles);
      if (bus) busMarker.setLngLat([bus.lon, bus.lat]).addTo(map); else busMarker.remove();
    },
  };
}

/** Lane view: both carriageways as horizontal strips, km increasing left to right (Noida left, Agra right). */
export class LaneView {
  constructor(canvas, road, stretch) {
    this.c = canvas;
    this.ctx = canvas.getContext("2d");
    this.road = road;
    this.applyTheme();
    this.font = css("--font");
    this.text = remPx("--t-12");
    this.setStretch(stretch);
    new ResizeObserver(() => this.resize()).observe(canvas);
    document.addEventListener("kohra-theme-change", () => {
      this.applyTheme();
      this.draw(...(this.lastArgs ?? []));
    });
    this.resize();
  }

  applyTheme() {
    this.col = {
      car: css("--text-secondary"), conn: css("--tracking"), bus: css("--bus"), stop: css("--danger"), warned: css("--success"),
      zone: css("--warning-subtle"), zoneEdge: css("--warning-edge"), queue: css("--danger-subtle"),
      strip: css("--surface-control"), toll: css("--route-ink"), tick: css("--border-control"),
      label: css("--text-secondary"), bg: css("--surface-panel"), text: css("--bus-text"),
    };
  }

  setStretch(s) {
    this.stretch = s;
    this.tolls = this.road.tolls.filter((z) => z.km >= s.kmFrom && z.km <= s.kmTo);
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    this.w = this.c.clientWidth;
    this.h = this.c.clientHeight;
    this.c.width = Math.round(this.w * dpr);
    this.c.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.lastArgs) this.draw(...this.lastArgs);  // resizing clears a canvas
  }

  x(km) {
    const { kmFrom, kmTo } = this.stretch;
    return 8 + (km - kmFrom) / (kmTo - kmFrom) * (this.w - 16);
  }

  /** overlay (control centre): {cw, zoneKm: [a, b], queueKm: [tail, incident]} drawn under the vehicles. */
  draw(vehicles = [], overlay = null) {
    this.lastArgs = [vehicles, overlay];
    const { ctx, w, col } = this;
    if (!w) return;
    const rows = { N2A: 28, A2N: 88 };  // strip centres; room above A2N for the bus label
    ctx.clearRect(0, 0, w, this.h);
    ctx.font = `${this.text}px ${this.font}`;
    ctx.textBaseline = "alphabetic";

    ctx.fillStyle = col.label;
    ctx.textAlign = "left";
    ctx.fillText("Noida to Agra: traffic moves left to right", 0, 10);
    ctx.fillText("Agra to Noida: traffic moves right to left", 0, 116);

    for (const y of Object.values(rows)) {
      ctx.fillStyle = col.strip;
      ctx.beginPath(); ctx.roundRect(0, y - 12, w, 24, 4); ctx.fill();
    }
    ctx.fillStyle = col.toll;
    for (const z of this.tolls) {
      const cw = this.road.cws[z.cw], a = this.x(cw.km(z.s0)), b = this.x(cw.km(z.s1));
      ctx.fillRect(Math.min(a, b), rows[z.cw] - 12, Math.max(2, Math.abs(b - a)), 24);
    }

    if (overlay) {
      ctx.globalAlpha = overlay.muted ? 0.5 : 1;  // a closed incident: last zone and queue, muted
      const y = rows[overlay.cw] - 12, band = ([a, b], fill) => {
        const x0 = this.x(Math.min(a, b)), x1 = this.x(Math.max(a, b));
        ctx.fillStyle = fill; ctx.fillRect(x0, y, Math.max(2, x1 - x0), 24);
        return [x0, x1];
      };
      if (overlay.zoneKm) {
        const [x0, x1] = band(overlay.zoneKm, col.zone);
        ctx.fillStyle = col.zoneEdge; ctx.fillRect(x0, y, 2, 24); ctx.fillRect(x1 - 2, y, 2, 24);
      }
      if (overlay.prevZoneKm0 != null) {  // where the zone’s far edge was one step (10 s) earlier: shows it moving back, without a tween
        const px = Math.round(this.x(overlay.prevZoneKm0)) + 0.5;
        ctx.save(); ctx.strokeStyle = col.zoneEdge; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(px, y - 4); ctx.lineTo(px, y + 28); ctx.stroke(); ctx.restore();
      }
      if (overlay.queueKm) {  // hatched with solid edges: differs from the zone by pattern, not only hue
        const [x0, x1] = band(overlay.queueKm, col.queue), wq = Math.max(2, x1 - x0);
        ctx.save();
        ctx.beginPath(); ctx.rect(x0, y, wq, 24); ctx.clip();
        ctx.strokeStyle = col.stop; ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let hx = x0 - 24; hx < x0 + wq; hx += 5) { ctx.moveTo(hx, y + 24); ctx.lineTo(hx + 24, y); }
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = col.stop; ctx.fillRect(x0, y, 2, 24); ctx.fillRect(x0 + wq - 2, y, 2, 24);
      }
      if (overlay.incidentKm != null) { ctx.fillStyle = col.stop; ctx.fillRect(Math.round(this.x(overlay.incidentKm)) - 1, y - 4, 3, 32); }
      ctx.globalAlpha = 1;
    }

    // Keep the endpoints visible and skip any intermediate label that collides with them.
    const { kmFrom, kmTo } = this.stretch, pxPerKm = (w - 16) / (kmTo - kmFrom);
    const every = [1, 2, 5, 10].find((k) => k * pxPerKm >= 48) ?? 10;
    const first = Math.ceil(kmFrom), last = Math.floor(kmTo);
    const rightLabel = this.x(last) - ctx.measureText(String(last)).width;
    let lastRight = -Infinity;
    for (let km = first; km <= last; km++) {
      const x = this.x(km);
      const endpoint = km === first || km === last;
      ctx.fillStyle = col.tick;
      ctx.fillRect(Math.round(x), 42, 1, endpoint || km % every === 0 ? 5 : 3);
      if (endpoint || km % every === 0) {
        ctx.fillStyle = col.label;
        ctx.textAlign = km === first ? "left" : km === last ? "right" : "center";
        const text = km === first ? `km ${km}` : String(km), tw = ctx.measureText(text).width;
        const tx = ctx.textAlign === "left" ? Math.max(0, x - 1) : x;
        const left = ctx.textAlign === "left" ? tx : ctx.textAlign === "right" ? tx - tw : tx - tw / 2;
        if (!endpoint && (left < lastRight + 8 || left + tw > rightLabel - 8)) continue;
        ctx.fillText(text, tx, 60);
        lastRight = left + tw;
      }
    }

    // vehicles: ordinary first, then connected, stopped and the bus on top
    const layers = [[], [], [], [], []];
    for (const v of vehicles) layers[v.bus ? 4 : v.warned ? 3 : v.kmh < 5 ? 2 : v.connected ? 1 : 0].push(v);
    const style = [[col.car, 10, 2], [col.conn, 16, 2], [col.stop, 12, 3], [col.warned, 18, 5], [col.conn, 20, 4]];
    layers.forEach((list, i) => {
      const [color, hgt, wid] = style[i];
      for (const v of list) {
        const x = Math.round(this.x(v.km) - wid / 2), y = rows[v.cw] - hgt / 2;
        if (i >= 3) { ctx.fillStyle = col.bg; ctx.fillRect(x - 1, y - 1, wid + 2, hgt + 2); }  // warned and bus stay readable on the bands
        ctx.fillStyle = color; ctx.fillRect(x, y, wid, hgt);
      }
    });
    for (const v of layers[4]) {  // label bus 027 just above its strip
      const x = Math.min(Math.max(this.x(v.km), 24), w - 24), y = rows[v.cw] - 12;
      ctx.font = `600 ${this.text}px ${this.font}`;
      ctx.textAlign = "center";
      ctx.fillStyle = col.bus;
      ctx.beginPath(); ctx.roundRect(x - 18, y - 14, 36, 15, 3); ctx.fill();
      ctx.fillStyle = col.text;
      ctx.fillText("027", x, y - 3);
    }
  }
}
