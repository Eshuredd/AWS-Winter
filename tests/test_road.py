import pytest

from rules.road import Carriageway, place

LON_N2A, LON_A2N = 77.6000, 77.6003  # ~30 m apart, like a divided expressway
LATS = [27.70 - i * 0.001 for i in range(201)]  # 27.70 -> 27.50, ~22 km, a vertex every ~111 m
N2A = Carriageway("N2A", [(LON_N2A, lat) for lat in LATS], km_start=100)             # southbound
A2N = Carriageway("A2N", [(LON_A2N, lat) for lat in reversed(LATS)], km_start=122.2, km_sign=-1)  # northbound
ROAD = {"N2A": N2A, "A2N": A2N}


def inside(pt, ring):  # ray casting
    x, y, c = pt[0], pt[1], False
    for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
        if (y0 > y) != (y1 > y) and x < x0 + (y - y0) * (x1 - x0) / (y1 - y0):
            c = not c
    return c


def test_length_and_snap():
    assert N2A.length == pytest.approx(22_239, rel=0.002)
    sn = N2A.snap(LON_N2A, 27.65)
    assert sn.offset < 0.5 and sn.s == pytest.approx(5_560, rel=0.002) and sn.bearing == pytest.approx(180)
    assert A2N.snap(LON_A2N, 27.65).bearing == pytest.approx(0)
    assert N2A.snap(77.70, 27.65) is None  # ~10 km away


def test_km_runs_the_same_way_on_both_sides():
    assert N2A.km(N2A.snap(LON_N2A, 27.65).s) == pytest.approx(A2N.km(A2N.snap(LON_A2N, 27.65).s), abs=0.05)


def test_point_at_round_trip():
    lon, lat, b = N2A.point_at(5_000)
    assert N2A.snap(lon, lat).s == pytest.approx(5_000, abs=0.5) and b == pytest.approx(180)


def test_place_moving_vehicles_by_side_and_heading():
    assert place(ROAD, LON_A2N, 27.6, 80, 2)["cw"] == "A2N"
    assert place(ROAD, LON_N2A, 27.6, 80, 178)["cw"] == "N2A"
    # GPS noise puts a northbound vehicle nearer the southbound line: heading decides
    p = place(ROAD, LON_N2A + 0.00005, 27.6, 80, 10)
    assert p["cw"] == "A2N" and not p["wrong_way"]


def test_place_slow_vehicle_keeps_last_confident_carriageway():
    assert place(ROAD, LON_N2A + 0.00005, 27.6, 3, 270, last_cw="A2N")["cw"] == "A2N"
    assert place(ROAD, LON_N2A + 0.00005, 27.6, 3, 270)["cw"] == "N2A"  # no history: nearer one


def test_place_flags_wrong_way_and_rejects_off_road():
    p = place(ROAD, LON_N2A - 0.0005, 27.6, 80, 0)  # ~50 m west of N2A only, driving north on a southbound road
    assert p["cw"] == "N2A" and p["wrong_way"]
    assert place(ROAD, 77.61, 27.6, 80, 0) is None


def test_zone_strip_is_valid_geofence_on_one_carriageway_only():
    ring = A2N.strip(3_000, 11_000)
    assert ring[0] == ring[-1] and len(ring) < 1000
    area2 = sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(ring, ring[1:]))
    assert area2 > 0  # counter-clockwise outer ring
    lon, lat, _ = A2N.point_at(7_000)
    assert inside((lon, lat), ring)
    assert not inside((LON_N2A, lat), ring)          # opposite carriageway, 30 m away
    assert not inside(A2N.point_at(2_000)[:2], ring)  # behind the zone
