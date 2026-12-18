"""Carriageway geometry: snap a position to the road, distance along it (s, metres in travel direction), zone strips."""
import bisect
import math
from collections import defaultdict, namedtuple

from rules.config import HEADING_MIN_KMH, MAX_OFFSET_M, ZONE_HALF_WIDTH_M

R = 6_371_000.0
CELL = 250.0
Snap = namedtuple("Snap", "s offset bearing")


def angle_diff(a, b):
    return abs((a - b + 180) % 360 - 180)


class Carriageway:
    """One one-way carriageway. coords: [(lon, lat)] in travel direction. km(s) gives the milestone."""

    def __init__(self, name, coords, km_start=0.0, km_sign=1):
        self.name, self.km_start, self.km_sign = name, km_start, km_sign
        # shortcut: one equirectangular projection per carriageway (<1% error over the 165 km route); fine for warnings
        self.lat0 = sum(c[1] for c in coords) / len(coords)
        self.kx = math.radians(1) * R * math.cos(math.radians(self.lat0))
        self.ky = math.radians(1) * R
        self.xy = [(lon * self.kx, lat * self.ky) for lon, lat in coords]
        self.s, self.bearing = [0.0], []
        for (x0, y0), (x1, y1) in zip(self.xy, self.xy[1:]):
            self.s.append(self.s[-1] + math.hypot(x1 - x0, y1 - y0))
            self.bearing.append(math.degrees(math.atan2(x1 - x0, y1 - y0)) % 360)
        self.length = self.s[-1]
        self.grid = defaultdict(list)  # cell -> segment indices, so snapping checks only nearby segments
        for i, ((x0, y0), (x1, y1)) in enumerate(zip(self.xy, self.xy[1:])):
            for cx in range(int(min(x0, x1) // CELL), int(max(x0, x1) // CELL) + 1):
                for cy in range(int(min(y0, y1) // CELL), int(max(y0, y1) // CELL) + 1):
                    self.grid[cx, cy].append(i)

    def km(self, s):
        return self.km_start + self.km_sign * s / 1000

    def s_at(self, km):
        return (km - self.km_start) * 1000 / self.km_sign

    def snap(self, lon, lat):
        """Nearest point on this carriageway, or None if more than ~250 m away."""
        x, y = lon * self.kx, lat * self.ky
        cx, cy = int(x // CELL), int(y // CELL)
        best = None
        for i in {i for dx in (-1, 0, 1) for dy in (-1, 0, 1) for i in self.grid.get((cx + dx, cy + dy), ())}:
            (x0, y0), (x1, y1) = self.xy[i], self.xy[i + 1]
            seg = self.s[i + 1] - self.s[i]
            t = 0.0 if seg == 0 else max(0.0, min(1.0, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / seg ** 2))
            d = math.hypot(x - (x0 + t * (x1 - x0)), y - (y0 + t * (y1 - y0)))
            if best is None or d < best.offset:
                best = Snap(self.s[i] + t * seg, d, self.bearing[i])
        return best

    def _at(self, s):
        i = min(max(bisect.bisect_right(self.s, s) - 1, 0), len(self.bearing) - 1)
        seg = self.s[i + 1] - self.s[i]
        t = 0.0 if seg == 0 else (s - self.s[i]) / seg
        (x0, y0), (x1, y1) = self.xy[i], self.xy[i + 1]
        return x0 + t * (x1 - x0), y0 + t * (y1 - y0), self.bearing[i]

    def point_at(self, s):
        x, y, b = self._at(s)
        return x / self.kx, y / self.ky, b

    def strip(self, s0, s1, half_width=ZONE_HALF_WIDTH_M, step=50.0):
        """Road-shaped polygon from s0 to s1: one closed ring, counter-clockwise, [[lon, lat], ...]."""
        s0, s1 = max(0.0, s0), min(self.length, s1)
        n = max(1, math.ceil((s1 - s0) / step))
        right, left = [], []
        for k in range(n + 1):
            x, y, b = self._at(s0 + (s1 - s0) * k / n)
            nx, ny = math.cos(math.radians(b)) * half_width, -math.sin(math.radians(b)) * half_width  # right normal
            right.append([(x + nx) / self.kx, (y + ny) / self.ky])
            left.append([(x - nx) / self.kx, (y - ny) / self.ky])
        ring = right + left[::-1]
        return ring + [ring[0]]


def road_from_json(d):
    """route.json (from scripts/prep_route.py) -> ({name: Carriageway}, tolls)."""
    road = {n: Carriageway(n, [tuple(p) for p in c["coords"]], c["km_start"], c["km_sign"])
            for n, c in d["carriageways"].items()}
    return road, d["tolls"]


def place(road, lon, lat, speed_kmh, heading, last_cw=None):
    """road: {name: Carriageway}. Picks the nearer carriageway; when moving, the one the heading agrees with.
    Returns {cw, s, km, offset, wrong_way} or None when off the expressway."""
    snaps = {n: sn for n, c in road.items() if (sn := c.snap(lon, lat)) and sn.offset <= MAX_OFFSET_M}
    if not snaps:
        return None
    nearest = min(snaps, key=lambda n: snaps[n].offset)
    wrong_way = False
    if speed_kmh < HEADING_MIN_KMH:
        cw = last_cw if last_cw in snaps else nearest
    else:
        agree = [n for n in snaps if angle_diff(heading, snaps[n].bearing) <= 90]
        cw = min(agree, key=lambda n: snaps[n].offset) if agree else nearest
        wrong_way = not agree
    sn = snaps[cw]
    return {"cw": cw, "s": sn.s, "km": road[cw].km(sn.s), "offset": sn.offset, "wrong_way": wrong_way}
