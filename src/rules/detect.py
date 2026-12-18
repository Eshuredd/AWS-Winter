"""Incident detection from vehicle reports. Vehicles are dicts: {vid, cw, s, speed_kmh, connected, wrong_way}.
Incidents are dicts: {id, vid, cw, s, tail_s, opened_t, status}."""
from datetime import datetime, timedelta, timezone

from rules.config import (CONFIRM_AFTER_MS, CONFIRM_RADIUS_M, HIGHWAY_KMH, JOIN_M, STOP_KMH,
                          STOP_LOOKBACK_MS)

IST = timezone(timedelta(hours=5, minutes=30))


def track(state, t, speed_kmh):
    """One report for one vehicle. Returns (state, first_stop).
    first_stop: above 50 km/h within the last 60 s, then below 5 km/h for 2 reports in a row. Fires once per stop.
    state is small on purpose (it is stored for every vehicle every 4 s): f = last time above 50 km/h,
    p1 = previous speed, p2 = the one before."""
    st = state or {}
    f, p1, p2 = st.get("f") or 0, st.get("p1"), st.get("p2")
    first_stop = (speed_kmh < STOP_KMH and p1 is not None and p1 < STOP_KMH and p2 is not None and p2 >= STOP_KMH
                  and f > 0 and t - f <= STOP_LOOKBACK_MS)
    return {"f": t if speed_kmh > HIGHWAY_KMH else f, "p1": round(speed_kmh, 1), "p2": p1}, first_stop


def new_incident(vid, cw, s, km, t):
    """A suspected incident at a first stop. The ID is readable on camera: IST time, carriageway, milestone."""
    when = datetime.fromtimestamp(t / 1000, IST)
    return {"id": f"INC-{when:%m%d-%H%M%S}-{cw}-km{km:.0f}", "vid": vid, "cw": cw, "s": s, "km": km,
            "tail_s": s, "opened_t": t, "status": "suspected"}


def in_toll_zone(cw, s, tolls):
    """tolls: [{cw, s0, s1}] exclusion zones where stopping is normal."""
    return any(z["cw"] == cw and z["s0"] <= s <= z["s1"] for z in tolls)


def find_incident(incidents, cw, s):
    """The open incident a stop at (cw, s) belongs to: within its span (tail..incident point) plus 500 m."""
    for inc in incidents:
        if inc["status"] != "closed" and inc["cw"] == cw and \
                inc.get("tail_s", inc["s"]) - JOIN_M <= s <= inc["s"] + JOIN_M:
            return inc
    return None


def should_confirm(inc, vehicles, now_ms):
    """Suspected -> confirmed: a second stopped vehicle within 300 m, or the first one still for 60 s."""
    if inc["status"] != "suspected":
        return False
    near = [v for v in vehicles if v["cw"] == inc["cw"] and abs(v["s"] - inc["s"]) <= CONFIRM_RADIUS_M]
    if any(v["vid"] != inc["vid"] and v["speed_kmh"] < STOP_KMH for v in near):
        return True
    first = next((v for v in near if v["vid"] == inc["vid"]), None)
    return first is not None and first["speed_kmh"] < STOP_KMH and now_ms - inc["opened_t"] >= CONFIRM_AFTER_MS
