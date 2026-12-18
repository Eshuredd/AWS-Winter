"""One tick = every position from one simulator send, placed on the road, plus each vehicle's detection state.
Stored as a single DynamoDB item (cheaper than one write per vehicle). Pure: no I/O."""
import json

from rules.detect import in_toll_zone, track
from rules.road import place

# compact row layout in DynamoDB
FIELDS = ("vid", "cw", "s", "km", "speed_kmh", "connected", "wrong_way", "f", "p1", "p2")


def process(road, tolls, positions, prev, t):
    """positions: parse_positions() output. prev: {vid: row} from the previous tick, or {}.
    Returns (rows, first_stops, off_road). first_stops excludes toll-plaza zones."""
    rows, stops, off = [], [], 0
    for p in positions:
        last = prev.get(p["vid"])
        at = place(road, p["lon"], p["lat"], p["speed_kmh"], p["heading"], last and last["cw"])
        if at is None:
            off += 1
            continue
        state, first = track(last, t, p["speed_kmh"])
        row = {"vid": p["vid"], "cw": at["cw"], "s": round(at["s"]), "km": round(at["km"], 3),
               "speed_kmh": round(p["speed_kmh"], 1), "connected": p["connected"], "wrong_way": at["wrong_way"],
               **state}
        rows.append(row)
        if first and not in_toll_zone(row["cw"], row["s"], tolls):
            stops.append(row)
    return rows, stops, off


def encode(rows):
    return json.dumps([[r[k] if not isinstance(r[k], bool) else int(r[k]) for k in FIELDS] for r in rows],
                      separators=(",", ":"))


def decode(text):
    out = []
    for a in json.loads(text):
        r = dict(zip(FIELDS, a))
        r["connected"], r["wrong_way"] = bool(r["connected"]), bool(r["wrong_way"])
        out.append(r)
    return out
