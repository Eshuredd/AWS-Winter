from rules.replay import replay

S_INC, T0 = 10_000, 1_797_000_000_000
V = 22.0          # m/s (79 km/h) arrival speed
SPACING = 8.0     # m per stopped vehicle
HEADWAY = 3.0     # s between arrivals -> queue grows 8/3 = 2.7 m/s, like the simulator


def synthetic_run(seconds=900):
    """Vehicle i enters at s=0 at 3i s, drives at 22 m/s, stops at the back of the queue (10 km - 8i m)."""
    ticks = []
    for k in range(0, seconds // 4 + 1):
        t = 4 * k
        vs = [{"vid": "crash", "cw": "A2N", "s": S_INC, "speed_kmh": 0}]
        for i in range(1, t // 3 + 1):
            stop_at, started = S_INC - SPACING * i, HEADWAY * i
            s = V * (t - started)
            vs.append({"vid": f"v{i}", "cw": "A2N", "s": min(s, stop_at), "speed_kmh": 0 if s >= stop_at else V * 3.6})
        vs.append({"vid": "opp", "cw": "N2A", "s": 9_500, "speed_kmh": 80})
        ticks.append((T0 + t * 1000, vs))
    return ticks


def test_fixed_zone_fails_once_the_queue_passes_1km_moving_zone_keeps_warning():
    out = replay(synthetic_run(), "A2N", S_INC, T0)
    s = out["summary"]
    assert s["before_1km"]["n"] > 10 and s["after_1km"]["n"] > 10
    assert s["before_1km"]["fixed_avg_s"] > 10            # fixed works while the queue is short
    assert s["after_1km"]["fixed_avg_s"] == 0             # ... then warns nobody
    assert s["after_1km"]["fixed_zero"] == s["after_1km"]["n"]
    assert s["after_1km"]["moving_avg_s"] >= 55           # moving zone still gives about a minute
    # vehicle 125 closes the first km: enters at 375 s, drives 9 km at 22 m/s -> arrives at 784 s
    assert abs(s["queue_passed_1km_at_s"] - (3 * 125 + (S_INC - 1000) / V)) <= 8


def test_vehicles_never_moving_and_other_carriageway_are_not_counted():
    vids = {r["vid"] for r in replay(synthetic_run(300), "A2N", S_INC, T0)["vehicles"]}
    assert "crash" not in vids and "opp" not in vids


def test_ticks_before_the_incident_are_ignored():
    ticks = synthetic_run(200)
    out = replay(ticks, "A2N", S_INC, ticks[10][0])
    assert all(r["arrived_s"] >= 0 for r in out["vehicles"])


def test_empty_run():
    assert replay([], "A2N", S_INC, T0) == {"vehicles": [], "summary": {
        "all": {"n": 0}, "before_1km": {"n": 0}, "after_1km": {"n": 0}, "queue_passed_1km_at_s": None}}
