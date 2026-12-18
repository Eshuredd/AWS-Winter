"""Checks on the real route data (src/route.json, from OpenStreetMap)."""
import json
import os
import time

import pytest

from rules.detect import in_toll_zone
from rules.road import place, road_from_json

ROAD, TOLLS = road_from_json(json.load(open(os.path.join(os.path.dirname(__file__), "..", "src", "route.json"))))
A2N, N2A = ROAD["A2N"], ROAD["N2A"]


def s_at_km(cw, km):
    return (km - cw.km_start) * 1000 / cw.km_sign


def test_full_length_both_ways():
    assert A2N.length == pytest.approx(165_000, rel=0.01) and N2A.length == pytest.approx(165_000, rel=0.01)


def test_milestone_127_agra_to_noida_is_placed_there():
    lon, lat, bearing = A2N.point_at(s_at_km(A2N, 127))
    p = place(ROAD, lon, lat, 80, bearing)
    assert p["cw"] == "A2N" and p["km"] == pytest.approx(127, abs=0.01) and not p["wrong_way"]
    q = place(ROAD, lon, lat, 80, (bearing + 180) % 360)  # same spot, other direction -> other carriageway
    assert q["cw"] == "N2A" and q["km"] == pytest.approx(127, abs=0.3)


def test_zone_strip_never_covers_the_other_carriageway():
    ring = A2N.strip(s_at_km(A2N, 135), s_at_km(A2N, 127))
    assert len(ring) < 1000
    for km in range(127, 136):
        p = N2A.snap(*A2N.point_at(s_at_km(A2N, km + 0.5))[:2])
        assert p.offset > 15  # other carriageway's centre line stays well outside the 10 m half-width


def test_toll_plazas_are_excluded_on_both_sides():
    for cw in ("A2N", "N2A"):
        zone = next(z for z in TOLLS if z["cw"] == cw and abs(z["km"] - 95) < 1)
        assert in_toll_zone(cw, (zone["s0"] + zone["s1"]) / 2, TOLLS)
    assert not in_toll_zone("A2N", s_at_km(A2N, 127), TOLLS)


def test_snapping_450_vehicles_is_fast_enough_for_a_4s_tick():
    pts = [A2N.point_at(s_at_km(A2N, 120 + i * 0.05)) for i in range(450)]
    t = time.perf_counter()
    for lon, lat, b in pts:
        place(ROAD, lon + 0.00003, lat, 80, b)
    assert time.perf_counter() - t < 0.5
