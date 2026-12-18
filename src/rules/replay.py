"""Fixed vs moving warning zone over the same logged run (spec: "Why a fixed zone fails").
Both rules see the same ticks. For every vehicle that reaches the queue, the seconds of warning each rule gave it =
arrival time - first time it was inside that rule's zone while still moving. Never warned before arrival = 0 s."""
import statistics

from rules.config import LOOP_S, QUEUED_KMH
from rules.queue import approach_speed, queue_tail, tail_growth, zone

FIXED_ZONE_M = 1000  # a fixed zone drawn once, 1 km behind the crash


def replay(ticks, cw, s_inc, opened_t):
    """ticks: [(t_ms, [{vid, cw, s, speed_kmh}, ...]), ...] ascending, every vehicle (connected or not).
    Returns {"vehicles": [{vid, arrived_s, queue_m, fixed_s, moving_s}], "summary": {...}}."""
    fixed = (s_inc - FIXED_ZONE_M, s_inc)
    moving, next_zone_t, tail_hist, tail = None, opened_t, [], None
    warned = {"fixed": {}, "moving": {}}
    seen_moving, arrived = set(), {}

    for t, vehicles in ticks:
        if t < opened_t:
            continue
        on_cw = [v for v in vehicles if v["cw"] == cw]
        tail = queue_tail(on_cw, cw, s_inc, tail)
        if t >= next_zone_t:  # the live system recomputes every LOOP_S
            g = tail_growth(tail_hist, t, tail)
            moving = zone(tail, approach_speed(on_cw, cw, tail), g)
            tail_hist = [h for h in tail_hist if t - h[0] <= 120_000] + [[t, tail]]
            next_zone_t = t + LOOP_S * 1000
        for v in on_cw:
            vid = v["vid"]
            if vid in arrived or v["s"] > s_inc:
                continue
            if v["speed_kmh"] >= QUEUED_KMH and v["s"] < tail:
                seen_moving.add(vid)
                for name, (z0, z1) in (("fixed", fixed), ("moving", moving)):
                    if z0 <= v["s"] <= z1:
                        warned[name].setdefault(vid, t)
            elif vid in seen_moving and v["speed_kmh"] < QUEUED_KMH and v["s"] >= tail:
                arrived[vid] = (t, s_inc - tail)

    rows = []
    for vid, (t_arr, queue_m) in sorted(arrived.items(), key=lambda kv: kv[1][0]):
        lead = {name: round(max(0, t_arr - w[vid]) / 1000, 1) if vid in w else 0.0 for name, w in warned.items()}
        rows.append({"vid": vid, "arrived_s": round((t_arr - opened_t) / 1000), "queue_m": round(queue_m),
                     "fixed_s": lead["fixed"], "moving_s": lead["moving"]})

    def summary(rs):
        if not rs:
            return {"n": 0}
        return {"n": len(rs),
                "fixed_avg_s": round(statistics.mean(r["fixed_s"] for r in rs), 1),
                "moving_avg_s": round(statistics.mean(r["moving_s"] for r in rs), 1),
                "fixed_zero": sum(r["fixed_s"] == 0 for r in rs),
                "moving_zero": sum(r["moving_s"] == 0 for r in rs)}

    passed_1km = next((r["arrived_s"] for r in rows if r["queue_m"] >= FIXED_ZONE_M), None)
    return {"vehicles": rows,
            "summary": {"all": summary(rows),
                        "before_1km": summary([r for r in rows if r["queue_m"] < FIXED_ZONE_M]),
                        "after_1km": summary([r for r in rows if r["queue_m"] >= FIXED_ZONE_M]),
                        "queue_passed_1km_at_s": passed_1km}}
