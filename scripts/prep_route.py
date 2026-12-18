"""Turn the raw OSM download into two one-way carriageway lines + toll-plaza exclusion zones -> src/route.json.
Each carriageway is the shortest directed path along oneway ways from one end of the expressway to the other,
so toll-plaza lane splits collapse into one line. km is measured from the Greater Noida end on both sides.
Run: .venv/bin/python -I scripts/prep_route.py data/osm/yamuna.json"""
import heapq
import json
import math
import os
import statistics
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "src"))
from rules.road import Carriageway  # noqa: E402

els = json.load(open(sys.argv[1]))["elements"]
ways = [e for e in els if e["type"] == "way" and e.get("tags", {}).get("oneway") == "yes"]
booths = [e for e in els if e["type"] == "node"]
pos, graph = {}, {}
for w in ways:
    for nid, g in zip(w["nodes"], w["geometry"]):
        pos[nid] = (g["lon"], g["lat"])
    for a, b in zip(w["nodes"], w["nodes"][1:]):
        graph.setdefault(a, set()).add(b)


def dist(a, b):
    (lon1, lat1), (lon2, lat2) = pos[a], pos[b]
    return math.hypot((lon2 - lon1) * 111_320 * math.cos(math.radians((lat1 + lat2) / 2)), (lat2 - lat1) * 110_540)


def furthest(sources, sign):
    """Shortest directed path from one of `sources` to the reachable node furthest along lat*sign.
    OSM's Agra-end junctions break the directed chain, so we take the longest stretch the data allows."""
    best_path = None
    for src in sources:
        best, prev, heap = {src: 0.0}, {}, [(0.0, src)]
        while heap:
            d, n = heapq.heappop(heap)
            if d > best[n]:
                continue
            for m in graph.get(n, ()):
                nd = d + dist(n, m)
                if nd < best.get(m, math.inf):
                    best[m], prev[m] = nd, n
                    heapq.heappush(heap, (nd, m))
        end = max(best, key=lambda n: pos[n][1] * sign)
        path = [end]
        while path[-1] in prev:
            path.append(prev[path[-1]])
        path.reverse()
        if best_path is None or (pos[path[-1]][1] - pos[path[0]][1]) * sign > (pos[best_path[-1]][1] - pos[best_path[0]][1]) * sign:
            best_path = path
    return best_path


by_lat = sorted(pos, key=lambda n: pos[n][1])
lines = {"N2A": [pos[n] for n in furthest(by_lat[-40:], -1)],    # Noida -> Agra, southbound
         "A2N": [pos[n] for n in furthest(by_lat[:300], +1)]}    # Agra -> Noida, northbound
for k, l in lines.items():
    print(f"{k}: lat {l[0][1]:.4f} -> {l[-1][1]:.4f}")
a2n_len = Carriageway("A2N", lines["A2N"]).length
road = {"N2A": Carriageway("N2A", lines["N2A"]),
        "A2N": Carriageway("A2N", lines["A2N"], km_start=a2n_len / 1000, km_sign=-1)}

tolls = []
for b in booths:
    for name, cw in road.items():
        sn = cw.snap(b["lon"], b["lat"])
        if sn and sn.offset < 200:
            s0, s1 = sn.s - 600, sn.s + 300  # slowing before the booth, speeding up after
            z = next((z for z in tolls if z["cw"] == name and z["s0"] - 300 < s0 < z["s1"] + 300), None)
            if z:
                z["s0"], z["s1"] = min(z["s0"], s0), max(z["s1"], s1)
            else:
                tolls.append({"cw": name, "s0": s0, "s1": s1})
for z in tolls:
    z["km"] = round(road[z["cw"]].km((z["s0"] + z["s1"]) / 2), 1)
tolls.sort(key=lambda z: (z["cw"], z["km"]))

n2a = road["N2A"]
sep = [s.offset for s in (n2a.snap(*p) for p in lines["A2N"][::5]) if s]
print(f"N2A {n2a.length / 1000:.1f} km, {len(lines['N2A'])} pts | A2N {a2n_len / 1000:.1f} km, {len(lines['A2N'])} pts")
print(f"carriageway separation: min {min(sep):.0f} m, median {statistics.median(sep):.0f} m, "
      f"10th pct {statistics.quantiles(sep, n=10)[0]:.0f} m")
for z in tolls:
    print(f"toll zone {z['cw']} km {z['km']}  ({z['s1'] - z['s0']:.0f} m)")
out = {"credit": "© OpenStreetMap contributors, ODbL", "source": "OSM ways named 'Yamuna Expressway', oneway=yes",
       "carriageways": {"N2A": {"label": "Noida→Agra", "coords": [[round(x, 6), round(y, 6)] for x, y in lines["N2A"]],
                                "km_start": 0, "km_sign": 1},
                        "A2N": {"label": "Agra→Noida", "coords": [[round(x, 6), round(y, 6)] for x, y in lines["A2N"]],
                                "km_start": round(a2n_len / 1000, 3), "km_sign": -1}},
       "tolls": [{k: round(v, 1) if isinstance(v, float) else v for k, v in z.items()} for z in tolls]}
json.dump(out, open(os.path.join(ROOT, "src", "route.json"), "w"), ensure_ascii=False, separators=(",", ":"))
print("wrote src/route.json", os.path.getsize(os.path.join(ROOT, "src", "route.json")) // 1024, "KB")
