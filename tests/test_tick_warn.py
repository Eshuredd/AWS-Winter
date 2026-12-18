"""The ingest pipeline on the real route (place -> track -> first stop), ENTER checks, arrival and stale close."""
import json
import os

from rules.detect import new_incident
from rules.queue import advance, decision, has_arrived
from rules.road import road_from_json
from rules.tick import decode, encode, process
from rules.warning import enter_check

ROAD, TOLLS = road_from_json(json.load(open(os.path.join(os.path.dirname(__file__), "..", "src", "route.json"))))
A2N = ROAD["A2N"]
T0 = 1_797_000_000_000


def report(vid, cw, km, kmh, connected=False, reverse=False):
    lon, lat, bearing = ROAD[cw].point_at(ROAD[cw].s_at(km))
    return {"vid": vid, "lon": lon, "lat": lat, "speed_kmh": kmh, "heading": (bearing + 180 * reverse) % 360,
            "t": T0, "connected": connected}


def run(ticks):
    """ticks: list of position lists, 4 s apart. Returns per-tick (rows, stops, off)."""
    prev, out = {}, []
    for i, positions in enumerate(ticks):
        rows, stops, off = process(ROAD, TOLLS, positions, prev, T0 + 4000 * i)
        prev = {r["vid"]: r for r in decode(encode(rows))}  # through the stored form, as in the Lambda
        out.append((rows, stops, off))
    return out


def test_crash_at_km127_is_a_first_stop_once():
    speeds = [88, 88, 0, 0, 0]
    out = run([[report("v-1", "A2N", 127, k)] for k in speeds])
    assert [len(s) for _, s, _ in out] == [0, 0, 0, 1, 0]
    row = out[3][1][0]
    assert row["cw"] == "A2N" and abs(row["km"] - 127) < 0.01


def test_stopped_vehicle_with_random_heading_keeps_its_carriageway():
    out = run([[report("v-1", "A2N", 127, 88)], [report("v-1", "A2N", 127, 0, reverse=True)],
               [report("v-1", "A2N", 127, 0, reverse=True)]])
    assert [r[0][0]["cw"] for r in out] == ["A2N", "A2N", "A2N"]


def test_stop_at_toll_plaza_is_not_an_incident():
    out = run([[report("v-1", "A2N", 95.1, k)] for k in (80, 80, 0, 0)])
    assert not any(stops for _, stops, _ in out)


def test_off_road_positions_are_counted_not_stored():
    p = {**report("v-1", "A2N", 127, 80), "lat": 28.9}
    rows, stops, off = process(ROAD, TOLLS, [p], {}, T0)
    assert rows == [] and off == 1


def test_encode_decode_round_trip():
    rows, _, _ = process(ROAD, TOLLS, [report("027", "A2N", 130, 75, connected=True)], {}, T0)
    assert decode(encode(rows)) == rows


def test_incident_id_is_readable():
    inc = new_incident("v-1", "A2N", 38_000, 127.1, 1_797_547_353_000)  # 2026-12-18 04:12:33 IST
    assert inc["id"] == "INC-1218-041233-A2N-km127" and inc["status"] == "suspected"


INC = {"id": "I", "cw": "A2N", "s": 38_000, "tail_s": 37_000, "status": "confirmed"}


def test_enter_check():
    assert enter_check(INC, "A2N", 36_000, 80) == (None, 1000)
    assert enter_check(INC, "N2A", 36_000, 80)[0] == "other carriageway"
    assert enter_check(INC, "A2N", 36_900, 8)[0] == "queued or speed unknown"
    assert enter_check(INC, "A2N", 36_000, 80, wrong_way=True)[0] == "wrong way"
    assert enter_check({**INC, "status": "closed"}, "A2N", 36_000, 80)[0] == "incident closed"
    assert enter_check(None, "A2N", 36_000, 80)[0] == "incident closed"
    assert enter_check(INC, "A2N", 37_030, 40) == (None, 0)  # entering at the tail itself: warn, distance 0


def test_has_arrived():
    assert has_arrived({"cw": "A2N", "s": 37_000, "speed_kmh": 3}, "A2N", 38_000)
    assert not has_arrived({"cw": "A2N", "s": 37_000, "speed_kmh": 40}, "A2N", 38_000)
    assert not has_arrived({"cw": "N2A", "s": 37_000, "speed_kmh": 3}, "A2N", 38_000)


def test_no_positions_for_2_min_closes():
    inc = {"status": "confirmed", "opened_t": T0}
    assert advance(inc, T0 + 300_000, False, data_t=T0 + 179_000)["status"] == "closed"
    assert advance(inc, T0 + 300_000, False, data_t=T0 + 181_000)["status"] == "confirmed"


def test_decision_explains_every_connected_vehicle():
    inc, tail, z = {"cw": "A2N", "s": 38_000}, 37_000, (35_600, 37_050)
    v = lambda vid, cw, s, kmh, **kw: {"vid": vid, "cw": cw, "s": s, "speed_kmh": kmh, **kw}
    assert decision(v("a", "A2N", 36_000, 72), inc, tail, z, {"a"}) == ("warned", None)
    assert decision(v("b", "N2A", 36_000, 80), inc, tail, z, set()) == ("other carriageway", None)
    assert decision(v("c", "A2N", 37_500, 0), inc, tail, z, set()) == ("in the queue", None)
    assert decision(v("d", "A2N", 33_000, 72), inc, tail, z, set()) == ("outside the zone", 200)
    assert decision(v("e", "A2N", 36_280, 72), inc, tail, z, set()) == ("in the zone", 36)
    assert decision(v("f", "A2N", 39_000, 80), inc, tail, z, set()) == ("past the incident", None)
    assert decision(v("g", "A2N", 36_000, 80, wrong_way=True), inc, tail, z, set()) == ("wrong way", None)
