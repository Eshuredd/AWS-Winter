"""Validate a position batch from the simulator (trust boundary)."""
import re

from rules.config import MAX_BATCH, MAX_CLOCK_SKEW_MS, MAX_CONNECTED

_VID = re.compile(r"^[A-Za-z0-9-]{1,32}$")


def parse_session(body):
    """The sender's random session id (one browser tab or script run): 8-64 letters, digits or dashes."""
    s = body.get("session") if isinstance(body, dict) else None
    if not isinstance(s, str) or not re.fullmatch(r"[A-Za-z0-9-]{8,64}", s):
        raise ValueError("session must be 8-64 letters, digits or dashes")
    return s


def parse_positions(body, now_ms=None):
    """body: decoded JSON. now_ms: server clock, to reject positions far from it. Returns clean dicts or raises
    ValueError/TypeError/KeyError."""
    items = body["positions"]
    if not isinstance(items, list) or not 0 < len(items) <= MAX_BATCH:
        raise ValueError(f"positions must be a list of 1..{MAX_BATCH}")
    out = []
    for p in items:
        vid = p["vid"]
        if not isinstance(vid, str) or not _VID.match(vid):
            raise ValueError("vid must be 1-32 letters, digits or '-'")
        lat, lon, spd, hdg, t = (float(p[k]) for k in ("lat", "lon", "speed_kmh", "heading", "t"))
        # NaN fails every comparison, so it is rejected too
        if not (-90 <= lat <= 90 and -180 <= lon <= 180 and 0 <= spd <= 250 and 0 <= hdg <= 360 and 1e12 < t < 1e13):
            raise ValueError(f"{vid}: value out of range")
        if now_ms is not None and abs(t - now_ms) > MAX_CLOCK_SKEW_MS:
            raise ValueError(f"{vid}: time is more than {MAX_CLOCK_SKEW_MS // 60_000} min from the server clock")
        out.append({"vid": vid, "lat": lat, "lon": lon, "speed_kmh": spd, "heading": hdg,
                    "t": int(t), "connected": p.get("connected") is True})
    if len({p["vid"] for p in out}) != len(out):  # one tracker call refuses a repeated device
        raise ValueError("each vid may appear once per call")
    if sum(p["connected"] for p in out) > MAX_CONNECTED:
        raise ValueError(f"at most {MAX_CONNECTED} connected vehicles per call")
    return out
