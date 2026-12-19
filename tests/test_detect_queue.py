import pytest

from rules.detect import find_incident, in_toll_zone, should_confirm, track
from rules.queue import (advance, approach_speed, is_flowing, needs_geofence_update, queue_tail, tail_growth,
                         time_to_queue_targets, zone)

T0 = 1_797_000_000_000


def v(vid, s, kmh, cw="A2N", connected=False, **kw):
    return {"vid": vid, "cw": cw, "s": s, "speed_kmh": kmh, "connected": connected, **kw}


def feed(speeds, state=None):
    fired = []
    for i, kmh in enumerate(speeds):
        state, f = track(state, T0 + i * 4000, kmh)
        fired.append(f)
    return fired


# --- first stop ---------------------------------------------------------------
def test_crash_fires_on_second_stopped_report_only_once():
    assert feed([80, 80, 0, 0, 0, 0]) == [False, False, False, True, False, False]


def test_gradual_braking_from_highway_speed_fires():
    assert feed([80, 60, 30, 8, 3, 2]).count(True) == 1


def test_slow_traffic_never_above_50_does_not_fire():
    assert not any(feed([40, 30, 20, 3, 2, 1]))


def test_one_stopped_report_is_not_enough():
    assert not any(feed([80, 80, 0, 60, 80]))


def test_old_highway_speed_outside_lookback_does_not_count():
    state, _ = track(None, T0, 80)
    state, _ = track(state, T0 + 70_000, 4)  # 70 s later
    state, _ = track(state, T0 + 71_000, 3)
    state, fired = track(state, T0 + 75_000, 2)
    assert not fired


def test_toll_zone():
    tolls = [{"cw": "A2N", "s0": 9_000, "s1": 9_600}]
    assert in_toll_zone("A2N", 9_300, tolls) and not in_toll_zone("N2A", 9_300, tolls)
    assert not in_toll_zone("A2N", 8_000, tolls)


# --- joining and confirming -----------------------------------------------------
INC = {"id": "I1", "vid": "c1", "cw": "A2N", "s": 10_000, "tail_s": 8_800, "opened_t": T0, "status": "suspected"}


@pytest.mark.parametrize("cw,s,joins", [("A2N", 10_400, True), ("A2N", 8_400, True), ("A2N", 8_200, False),
                                        ("A2N", 10_600, False), ("N2A", 10_000, False)])
def test_find_incident_span_plus_500(cw, s, joins):
    assert (find_incident([INC], cw, s) is INC) is joins


def test_closed_incident_is_never_joined():
    assert find_incident([{**INC, "status": "closed"}], "A2N", 10_000) is None


def test_confirm_by_second_stop_within_300m():
    assert should_confirm(INC, [v("c1", 10_000, 0), v("c2", 9_750, 2)], T0 + 8_000)
    assert not should_confirm(INC, [v("c1", 10_000, 0), v("c2", 9_600, 2)], T0 + 8_000)
    assert not should_confirm(INC, [v("c1", 10_000, 0), v("c2", 9_900, 2, cw="N2A")], T0 + 8_000)


def test_confirm_by_60s_without_movement():
    assert should_confirm(INC, [v("c1", 10_000, 0)], T0 + 60_000)
    assert not should_confirm(INC, [v("c1", 10_000, 0)], T0 + 59_000)
    assert not should_confirm(INC, [v("c1", 10_150, 40)], T0 + 60_000)  # it drove off


# --- queue tail -------------------------------------------------------------------
def test_queue_tail_walks_back_through_slow_vehicles():
    cars = [v("c1", 10_000, 0), v("q1", 9_900, 3), v("q2", 9_780, 8), v("fast", 9_700, 70),
            v("q3", 9_650, 12), v("gap", 9_480, 2),   # 170 m behind q3: not part of this queue
            v("ahead", 10_400, 0), v("other", 9_000, 0, cw="N2A")]
    assert queue_tail(cars, "A2N", 10_000) == 9_650


def test_queue_tail_with_no_queue_is_the_incident_point():
    assert queue_tail([v("c1", 10_000, 0), v("x", 9_700, 80)], "A2N", 10_000) == 10_000


# --- zone -------------------------------------------------------------------------
def test_zone_spec_example_60kmh_growing_3mps():
    start, end = zone(8_000, 60, 3.0)
    assert end == 8_050 and 8_000 - start == pytest.approx(1_180, abs=1)


@pytest.mark.parametrize("kmh,g,length", [(10, 0, 1_000), (200, 100, 8_000)])
def test_zone_length_clamped(kmh, g, length):
    start, end = zone(8_000, kmh, g)
    assert end - start == length


def test_approach_speed_median_1_to_3_km_behind_tail():
    cars = [v("a", 6_500, 60), v("b", 7_000, 70), v("c", 5_500, 90), v("near", 7_500, 20), v("far", 4_000, 10)]
    assert approach_speed(cars, "A2N", 8_000) == 70
    assert approach_speed([], "A2N", 8_000) == 80


def test_tail_growth():
    hist = [[T0, 10_000], [T0 + 30_000, 9_900]]
    assert tail_growth(hist, T0 + 60_000, 9_820) == pytest.approx(3.0)
    assert tail_growth([], T0, 9_000) == 0.0
    assert tail_growth([[T0, 9_000]], T0 + 60_000, 9_100) == 0.0  # queue shrinking


def test_geofence_update_threshold():
    assert needs_geofence_update(None, 5_000)
    assert not needs_geofence_update(5_000, 4_850)
    assert needs_geofence_update(5_000, 4_790)


# --- time to queue ----------------------------------------------------------------
def test_time_to_queue_targets():
    tail = 10_000
    cars = [v("fast", tail - 2_000, 110, connected=True),    # 65 s away: warned (T + one loop)
            v("slow", tail - 2_000, 60, connected=True),     # 120 s away: not yet
            v("near", tail - 500, 60, connected=True),       # 30 s away
            v("queued", tail - 50, 5, connected=True),
            v("dark", tail - 500, 60),                       # not connected
            v("opp", tail - 500, 60, cw="N2A", connected=True),
            v("past", tail + 100, 40, connected=True),
            v("wrong", tail - 500, 60, connected=True, wrong_way=True)]
    got = {vid: round(secs) for vid, _, secs in time_to_queue_targets(cars, "A2N", tail)}
    assert got == {"fast": 65, "near": 30}


def test_time_to_queue_counts_the_tail_growing_toward_the_vehicle():
    tail, car = 10_000, [v("bus", 10_000 - 1_400, 63, connected=True)]   # 80 s away if the queue stood still
    assert time_to_queue_targets(car, "A2N", tail) == []
    (_, _, secs), = time_to_queue_targets(car, "A2N", tail, growth_mps=3.5)  # closing at 17.5 + 3.5 m/s
    assert round(secs, 1) == 66.7


def test_fast_vehicle_is_warned_at_least_60s_before_tail_with_10s_loop():
    tail, mps = 10_000, 110 / 3.6
    for phase in range(10):  # vehicle can be anywhere relative to the loop timing
        s = tail - 3_000 + phase * mps
        while not time_to_queue_targets([v("f", s, 110, connected=True)], "A2N", tail):
            s += 10 * mps
        assert (tail - s) / mps >= 60


# --- close ------------------------------------------------------------------------
def test_flowing():
    inc = {"cw": "A2N", "s": 10_000}
    assert is_flowing([v("a", 10_050, 60), v("b", 9_900, 45)], inc)
    assert not is_flowing([v("a", 10_050, 60), v("c1", 10_000, 0)], inc)
    assert not is_flowing([v("a", 9_000, 60)], inc)


def test_close_sequence():
    inc = {**INC, "status": "confirmed"}
    inc = advance(inc, T0 + 10_000, True)
    inc = advance(inc, T0 + 129_000, True)
    assert inc["status"] == "confirmed"
    inc = advance(inc, T0 + 130_000, True)
    assert inc["status"] == "clearing"
    inc = advance(inc, T0 + 200_000, False)
    assert inc["status"] == "confirmed" and inc["flowing_since"] is None  # queue came back
    for t in (300_000, 420_000):
        inc = advance(inc, T0 + t, True)
    assert inc["status"] == "clearing"
    inc = advance(inc, T0 + 720_000, True)
    assert inc["status"] == "closed" and inc["closed_reason"] == "traffic flowing"


def test_two_hour_cap():
    inc = advance({**INC, "status": "confirmed"}, T0 + 2 * 3600_000, False)
    assert inc["status"] == "closed" and inc["closed_reason"] == "2 h cap"
    assert advance(inc, T0 + 3 * 3600_000, True) == inc


def test_draining_queue_keeps_its_tail():
    """The crashed vehicle drove off and the front of the queue opened a 300 m gap; the back is still stopped."""
    vs = [v("front", 10_300, 40), v("leaving", 9_850, 25)] + [v(f"q{i}", 9_700 - 8 * i, 0) for i in range(90)]
    assert queue_tail(vs, "A2N", 10_000) == 10_000                      # without memory the queue looks gone
    assert queue_tail(vs, "A2N", 10_000, prev_tail=9_000) == 9_700 - 8 * 89  # with last loop's tail it is found
    assert queue_tail([v("gone", 9_500, 80)], "A2N", 10_000, prev_tail=9_000) == 10_000  # really cleared


def test_gap_rule_still_applies_beyond_the_previous_tail():
    vs = [v("q1", 9_990, 0), v("q2", 9_980, 0), v("far", 9_700, 0)]
    assert queue_tail(vs, "A2N", 10_000, prev_tail=9_980) == 9_980


def test_tail_growth_in_the_first_minute_uses_the_oldest_point():
    """Under 60 s of history there is no point a minute back: g is measured from the first one we have."""
    assert tail_growth([[T0, 10_000]], T0 + 20_000, 9_940) == pytest.approx(3.0)
    assert tail_growth([[T0, 10_000]], T0, 9_940) == 0.0  # no time has passed yet
