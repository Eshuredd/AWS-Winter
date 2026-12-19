"""GET /state: what AWS has decided, for the control centre (polled every 2 s). Open incidents plus the latest one,
each with its warnings; connected vehicles as AWS last saw them; the replay of the latest incident."""
import os
import time

from boto3.dynamodb.conditions import Key

from handlers.common import ddb, from_ddb, latest_tick, open_incidents, resp

incidents = ddb.Table(os.environ["INCIDENTS_TABLE"])
ticks = ddb.Table(os.environ["TICKS_TABLE"])
warnings = ddb.Table(os.environ["WARNINGS_TABLE"])
replays = ddb.Table(os.environ["REPLAYS_TABLE"])
SHOW = ("id", "vid", "cw", "km", "s", "status", "opened_t", "first_report_t", "confirmed_t", "clearing_t", "closed_t",
        "closed_reason", "tail_km", "queue_m", "zone_km0", "zone_km1", "approach_kmh", "growth_mps", "stopped",
        "geofence_updates", "updated_t", "loops", "connected_view")
# this endpoint is public: warnings carry only what the pages draw (no Telegram message ids)
SHOW_WARNING = ("vid", "t", "source", "speed_kmh", "distance_m", "km", "eta_s", "clip_km", "sent_t", "arrived_t",
                "lead_s")


def handler(_event, _ctx):
    shown = {i["id"]: i for i in open_incidents(incidents)}
    latest = incidents.get_item(Key={"id": "_latest"}).get("Item")
    if latest and latest["incident_id"] not in shown:
        item = incidents.get_item(Key={"id": latest["incident_id"]}).get("Item")
        if item:
            shown[item["id"]] = from_ddb(item)
    out = []
    for inc in sorted(shown.values(), key=lambda i: -i["opened_t"]):
        ws = [{k: w[k] for k in SHOW_WARNING if k in w} for w in map(from_ddb, warnings.query(KeyConditionExpression=Key("incident_id").eq(inc["id"]))["Items"])]
        out.append({**{k: inc[k] for k in SHOW if k in inc}, "warnings": sorted(ws, key=lambda w: w["t"])})

    tick = latest_tick(ticks)
    replay = None
    if out:
        r = replays.get_item(Key={"incident_id": out[0]["id"]}).get("Item")
        replay = from_ddb(r) if r else None
    return resp(200, {
        "now": int(time.time() * 1000),
        "tick_t": tick and tick["t"],
        "vehicles_seen": tick and len(tick["rows"]),
        "connected": [{"vid": v["vid"], "cw": v["cw"], "km": v["km"], "speed_kmh": v["speed_kmh"]}
                      for v in (tick["rows"] if tick else []) if v["connected"]],
        "incidents": out,
        "replay": replay,
    })
