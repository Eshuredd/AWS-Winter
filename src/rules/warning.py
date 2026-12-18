"""Who gets warned, and what they hear."""
from rules.config import QUEUED_KMH

_HINDI_NUM = {1: "एक", 2: "दो", 3: "तीन", 4: "चार", 5: "पाँच", 6: "छह", 7: "सात", 8: "आठ"}


def should_warn(speed_kmh):
    """Unknown speed is not warned: we cannot tell it apart from a queued vehicle."""
    return speed_kmh is not None and speed_kmh >= QUEUED_KMH


def enter_check(inc, cw, s, speed_kmh, wrong_way=False):
    """A geofence ENTER for this incident. Returns (skip_reason or None, distance to the queue tail in m).
    The strip is drawn on one carriageway, but GPS can still put a vehicle on the other side inside it."""
    if inc is None or inc.get("status") == "closed":
        return "incident closed", None
    if cw != inc["cw"]:
        return "other carriageway", None
    if wrong_way:
        return "wrong way", None
    if not should_warn(speed_kmh):
        return "queued or speed unknown", None
    return None, max(0.0, inc.get("tail_s", inc["s"]) - s)


def rounded_km(distance_m):
    """1..8 km, so each spoken clip is made once and reused."""
    return min(8, max(1, round(distance_m / 1000)))


def hindi_text(km):
    # spelled out: Polly reads digits inside Hindi text unevenly
    return f"सावधान! लगभग {_HINDI_NUM[km]} किलोमीटर आगे ट्रैफ़िक रुका हुआ है। अभी गाड़ी धीमी करें।"


def caption(km, carriageway=None, chainage_km=None):
    where = "".join(f", {x}" for x in (carriageway, chainage_km and f"km {chainage_km:.0f}") if x)
    return f"Stopped traffic about {km} km ahead{where}. Slow down now."
