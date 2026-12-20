import pytest

from rules.config import MAX_BATCH, MAX_CONNECTED
from rules.ingest import parse_positions
from rules.warning import caption, hindi_text, rounded_km, should_warn

GOOD = {"vid": "027", "lat": 27.6, "lon": 77.6, "speed_kmh": 80, "heading": 320, "t": 1_797_000_000_000, "connected": True}


def test_parse_good_batch():
    [p] = parse_positions({"positions": [GOOD]})
    assert p["vid"] == "027" and p["connected"] is True and p["t"] == 1_797_000_000_000


def test_connected_must_be_true_not_truthy():
    assert parse_positions({"positions": [{**GOOD, "connected": "yes"}]})[0]["connected"] is False


@pytest.mark.parametrize("bad", [
    {"positions": []},
    {"positions": "x"},
    {"nope": []},
    {"positions": [{**GOOD, "vid": "a b"}]},
    {"positions": [{**GOOD, "vid": 27}]},
    {"positions": [{**GOOD, "lat": 91}]},
    {"positions": [{**GOOD, "speed_kmh": "nan"}]},
    {"positions": [{**GOOD, "t": "inf"}]},
    {"positions": [{**GOOD, "t": 5}]},
    {"positions": [{k: v for k, v in GOOD.items() if k != "lon"}]},
    {"positions": [GOOD] * (MAX_BATCH + 1)},
])
def test_parse_rejects(bad):
    with pytest.raises((ValueError, TypeError, KeyError)):
        parse_positions(bad)


@pytest.mark.parametrize("speed,expected", [(80, True), (15, True), (14.9, False), (0, False), (None, False)])
def test_should_warn_skips_queued_and_unknown(speed, expected):
    assert should_warn(speed) is expected


@pytest.mark.parametrize("m,km", [(0, 0), (100, 0), (499, 0), (500, 1), (1400, 1), (1500, 2), (2500, 3), (7900, 8),
                                  (20000, 8)])
def test_rounded_km(m, km):
    assert rounded_km(m) == km


def test_texts():
    assert "दो किलोमीटर" in hindi_text(2)
    assert caption(1, "Agra→Noida", 127.4) == "Stopped traffic about 1 km ahead, Agra→Noida, km 127. Slow down now."
    assert caption(3) == "Stopped traffic about 3 km ahead. Slow down now."
    assert caption(0) == "Stopped traffic just ahead. Slow down now." and "ठीक आगे" in hindi_text(0)


NOW = GOOD["t"]


def test_parse_rejects_times_far_from_the_server_clock():
    assert parse_positions({"positions": [GOOD]}, NOW + 60_000)
    with pytest.raises(ValueError):
        parse_positions({"positions": [GOOD]}, NOW + 11 * 60_000)


def test_parse_caps_connected_vehicles_per_call():
    many = [{**GOOD, "vid": f"c-{i}"} for i in range(MAX_CONNECTED)]
    assert len(parse_positions({"positions": many})) == MAX_CONNECTED
    with pytest.raises(ValueError):
        parse_positions({"positions": many + [{**GOOD, "vid": "one-more"}]})


def test_parse_rejects_a_vid_sent_twice():
    with pytest.raises(ValueError):
        parse_positions({"positions": [GOOD, GOOD]})


def test_session_id_is_checked():
    from rules.ingest import parse_session
    assert parse_session({"session": "a1b2c3d4-e5f6"}) == "a1b2c3d4-e5f6"
    for bad in ({}, {"session": "short"}, {"session": "x" * 65}, {"session": "has space 123"}, {"session": 12345678}, []):
        with pytest.raises(ValueError):
            parse_session(bad)
