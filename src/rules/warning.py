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
    """0 ("just ahead", under 500 m), else whole km rounded half up, at most 8: each spoken clip is made once."""
    return 0 if distance_m < 500 else min(8, int(distance_m / 1000 + 0.5))


def hindi_text(km):
    # spelled out: Polly reads digits inside Hindi text unevenly
    where = "ठीक आगे" if km == 0 else f"लगभग {_HINDI_NUM[km]} किलोमीटर आगे"
    return f"सावधान! {where} ट्रैफ़िक रुका हुआ है। अभी गाड़ी धीमी करें।"


def caption(km, carriageway=None, chainage_km=None):
    where = "".join(f", {x}" for x in (carriageway, chainage_km and f"km {chainage_km:.0f}") if x)
    ahead = "just ahead" if km == 0 else f"about {km} km ahead"
    return f"Stopped traffic {ahead}{where}. Slow down now."
