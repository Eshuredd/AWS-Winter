"""Queue tail, moving warning zone, time-to-queue, and incident close. s is metres along the carriageway in travel direction."""
import statistics

from rules.config import (APPROACH_FROM_M, APPROACH_TO_M, CLEAR_AFTER_MS, CLEAR_KMH, CLOSE_AFTER_MS,
                          DEFAULT_APPROACH_KMH, FLOW_WINDOW_M, GEOFENCE_MOVE_M, MAX_OPEN_MS, QUEUE_GAP_M,
                          QUEUED_KMH, STALE_CLOSE_MS, STOP_KMH, TTQ_LOOKAHEAD_S, WARN_LEAD_S, ZONE_MAX_M,
                          ZONE_MIN_M, ZONE_PAST_TAIL_M)


def queue_tail(vehicles, cw, s_inc, prev_tail=None):
    """Walk back from the incident through vehicles under 15 km/h while each gap is under 150 m.
    Faster vehicles inside a gap are skipped (they are arriving, not queued). Uses all vehicles, connected or not.
    prev_tail (last loop's tail): inside the span the queue already covered, gaps don't end the walk, because a
    queue that is draining from the front opens gaps there while its back is still stopped."""
    tail = s_inc
    known = prev_tail if prev_tail is not None else s_inc
    for v in sorted((v for v in vehicles if v["cw"] == cw and v["s"] <= s_inc + 20), key=lambda v: -v["s"]):
        if tail - v["s"] >= QUEUE_GAP_M and v["s"] < known:
            break
        if v["speed_kmh"] < QUEUED_KMH:
            tail = min(tail, v["s"])
    return tail


def approach_speed(vehicles, cw, tail_s):
    """Median speed (km/h) of vehicles 1-3 km behind the tail; 80 if there are none."""
    speeds = [v["speed_kmh"] for v in vehicles if v["cw"] == cw and APPROACH_FROM_M <= tail_s - v["s"] <= APPROACH_TO_M]
    return statistics.median(speeds) if speeds else DEFAULT_APPROACH_KMH


def tail_growth(history, now_ms, tail_s):
    """g: how fast (m/s) the tail moved back over the last minute. history: [[t_ms, tail_s], ...] oldest first."""
    older = [h for h in history if now_ms - h[0] >= 60_000] or history[:1]
    if not older:
        return 0.0
    t0, s0 = older[-1]
    dt = (now_ms - t0) / 1000
    return max(0.0, (s0 - tail_s) / dt) if dt > 0 else 0.0


def zone(tail_s, approach_kmh, growth_mps):
    """(x_start, x_end): x_start = tail - (v*T + g*T), x_end = tail + 50 m, length kept within 1-8 km."""
    end = tail_s + ZONE_PAST_TAIL_M
    length = (approach_kmh / 3.6 + growth_mps) * WARN_LEAD_S + ZONE_PAST_TAIL_M
    return end - min(ZONE_MAX_M, max(ZONE_MIN_M, length)), end


def needs_geofence_update(prev_start, new_start):
    return prev_start is None or abs(new_start - prev_start) > GEOFENCE_MOVE_M


def time_to_queue_targets(vehicles, cw, tail_s, growth_mps=0.0):
    """Connected vehicles on this carriageway, behind the tail, moving, that reach it within T + one loop.
    Closing speed = the vehicle's speed + g, since a growing queue's tail moves back toward it (as in the zone formula).
    Returns [(vid, distance_m, seconds)]."""
    out = []
    for v in vehicles:
        if v.get("connected") and v["cw"] == cw and not v.get("wrong_way") and v["s"] < tail_s \
                and v["speed_kmh"] >= QUEUED_KMH:
            d = tail_s - v["s"]
            secs = d / (v["speed_kmh"] / 3.6 + growth_mps)
            if secs <= TTQ_LOOKAHEAD_S:
                out.append((v["vid"], d, secs))
    return out


def decision(v, inc, tail_s, zone_s, warned, growth_mps=0.0):
    """Why a connected vehicle was or wasn't warned, for the control centre. Returns (code, seconds_to_queue or None).
    Codes: warned, other carriageway, wrong way, past the incident, in the queue, in the zone, outside the zone."""
    if v["vid"] in warned:
        return "warned", None
    if v["cw"] != inc["cw"]:
        return "other carriageway", None
    if v.get("wrong_way"):
        return "wrong way", None
    if v["s"] > inc["s"] + 20:
        return "past the incident", None
    if v["speed_kmh"] < QUEUED_KMH:
        return "in the queue", None
    secs = round((tail_s - v["s"]) / (v["speed_kmh"] / 3.6 + growth_mps)) if v["s"] < tail_s else 0
    return ("in the zone" if zone_s[0] <= v["s"] <= zone_s[1] else "outside the zone"), secs


def has_arrived(v, cw, s_inc):
    """A warned vehicle has reached the queue: on that carriageway, at or behind the incident point, crawling."""
    return v["cw"] == cw and v["s"] <= s_inc + 20 and v["speed_kmh"] < QUEUED_KMH


def is_flowing(vehicles, inc):
    """Traffic passes the incident point above 30 km/h and nothing is stopped there."""
    near = [v for v in vehicles if v["cw"] == inc["cw"] and abs(v["s"] - inc["s"]) <= FLOW_WINDOW_M]
    return any(v["speed_kmh"] > CLEAR_KMH for v in near) and not any(v["speed_kmh"] < STOP_KMH for v in near)


def advance(inc, now_ms, flowing, data_t=None):
    """Close logic. Flowing 2 min -> clearing; clearing 5 min -> closed; flow stops while clearing -> confirmed.
    Anything open 2 h is closed. data_t: when the last positions arrived; none for 2 min also closes."""
    inc = dict(inc)
    if inc["status"] == "closed":
        return inc
    if now_ms - inc["opened_t"] >= MAX_OPEN_MS:
        return {**inc, "status": "closed", "closed_reason": "2 h cap", "closed_t": now_ms}
    if data_t is not None and now_ms - data_t >= STALE_CLOSE_MS:
        return {**inc, "status": "closed", "closed_reason": "no positions for 2 min", "closed_t": now_ms}
    if not flowing:
        inc["flowing_since"] = None
        if inc["status"] == "clearing":
            inc["status"] = "confirmed"
        return inc
    inc["flowing_since"] = inc.get("flowing_since") or now_ms
    if inc["status"] in ("suspected", "confirmed") and now_ms - inc["flowing_since"] >= CLEAR_AFTER_MS:
        inc.update(status="clearing", clearing_t=now_ms)
    elif inc["status"] == "clearing" and now_ms - inc["clearing_t"] >= CLOSE_AFTER_MS:
        inc.update(status="closed", closed_reason="traffic flowing", closed_t=now_ms)
    return inc
