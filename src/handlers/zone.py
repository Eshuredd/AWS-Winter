"""One loop of an incident's Step Functions run (every 10 s): find the queue tail, size the warning zone, move the
geofence when its start moved > 200 m, warn by time-to-queue, record when warned vehicles reach the queue, and
advance suspected -> confirmed -> clearing -> closed. Returns {"status"}; the state machine stops on "closed"."""
import json
import os
import time

import boto3
from boto3.dynamodb.conditions import Key

from handlers.common import ddb, from_ddb, latest_ticks, log, road, to_ddb
from rules.config import LOOP_S
from rules.detect import should_confirm
from rules.queue import (advance, approach_speed, decision, has_arrived, is_flowing, needs_geofence_update,
                         queue_tail, tail_growth, time_to_queue_targets, zone)

geo = boto3.client("location")
lam = boto3.client("lambda")
incidents = ddb.Table(os.environ["INCIDENTS_TABLE"])
ticks = ddb.Table(os.environ["TICKS_TABLE"])
warnings = ddb.Table(os.environ["WARNINGS_TABLE"])
COLLECTION = os.environ["COLLECTION"]
WARN_FN, REPLAY_FN = os.environ["WARN_FN"], os.environ["REPLAY_FN"]


def handler(event, _ctx):
    iid = event["incident_id"]
    item = incidents.get_item(Key={"id": iid}, ConsistentRead=True).get("Item")
    if not item or item["status"] == "closed":
        return {"status": "closed"}
    inc, now = from_ddb(item), int(time.time() * 1000)
    rd = road()[0][inc["cw"]]
    recent = latest_ticks(ticks, 3)  # the last 12 s of sends: arrival is timed to the send, not to this loop
    tick = recent[0] if recent else None
    fresh = tick is not None and now - tick["t"] <= 3 * LOOP_S * 1000
    flowing = False

    if fresh:
        on_cw = [v for v in tick["rows"] if v["cw"] == inc["cw"]]
        tail = queue_tail(on_cw, inc["cw"], inc["s"], inc.get("tail_s"))
        g = tail_growth(inc.get("tail_hist", []), now, tail)
        v_bar = approach_speed(on_cw, inc["cw"], tail)
        z0, z1 = zone(tail, v_bar, g)
        inc.update(tail_s=tail, tail_km=round(rd.km(tail), 3), queue_m=round(inc["s"] - tail),
                   approach_kmh=round(v_bar, 1), growth_mps=round(g, 2),
                   zone_s0=round(z0), zone_s1=round(z1), zone_km0=round(rd.km(z0), 3), zone_km1=round(rd.km(z1), 3),
                   tail_hist=[h for h in inc.get("tail_hist", []) if now - h[0] <= 120_000] + [[now, round(tail)]],
                   stopped=sum(1 for v in on_cw if v["speed_kmh"] < 5 and abs(v["s"] - inc["s"]) <= 300))

        if needs_geofence_update(inc.get("geofence_start"), z0):
            geo.put_geofence(CollectionName=COLLECTION, GeofenceId=iid,
                             Geometry={"Polygon": [rd.strip(z0, z1)]})
            inc["geofence_start"], inc["geofence_updates"] = round(z0), inc.get("geofence_updates", 0) + 1
            log(iid, "geofence moved", zone_km=[inc["zone_km0"], inc["zone_km1"]], tail_km=inc["tail_km"],
                queue_m=inc["queue_m"], growth_mps=inc["growth_mps"], approach_kmh=inc["approach_kmh"])

        if should_confirm(inc, on_cw, now):
            inc.update(status="confirmed", confirmed_t=now)
            log(iid, "incident confirmed", stopped=inc["stopped"])

        warned = {w["vid"]: from_ddb(w) for w in warnings.query(KeyConditionExpression=Key("incident_id").eq(iid), ConsistentRead=True)["Items"]}
        by_vid = {v["vid"]: v for v in on_cw}
        for vid, d, secs in time_to_queue_targets(on_cw, inc["cw"], tail, g):
            if vid in warned:
                continue
            v = by_vid[vid]
            lam.invoke(FunctionName=WARN_FN, InvocationType="Event", Payload=json.dumps({
                "incident_id": iid, "vid": vid, "source": "time-to-queue", "speed_kmh": v["speed_kmh"],
                "distance_m": round(d), "km": v["km"], "cw": inc["cw"], "tail_km": inc["tail_km"]}))
            log(iid, "time-to-queue: warn", vid=vid, distance_m=round(d), seconds=round(secs, 1))

        for vid, w in warned.items():  # measured seconds of warning, once a warned vehicle reaches the queue
            if "arrived_t" in w or not (by_vid.get(vid) and has_arrived(by_vid[vid], inc["cw"], inc["s"])):
                continue
            arrived_t = tick["t"]  # the first of the last 3 sends in which it was already in the queue (4 s resolution)
            for older in recent[1:]:
                ov = next((r for r in older["rows"] if r["vid"] == vid), None)
                if not (ov and has_arrived(ov, inc["cw"], inc["s"])):
                    break
                arrived_t = older["t"]
            lead = round((arrived_t - w["t"]) / 1000, 1)
            warnings.update_item(Key={"incident_id": iid, "vid": vid},
                                 UpdateExpression="SET arrived_t = :a, lead_s = :l",
                                 ExpressionAttributeValues={":a": arrived_t, ":l": to_ddb(float(lead))})
            log(iid, "warned vehicle reached the queue", vid=vid, lead_s=lead)

        flowing = is_flowing(on_cw, inc)
        # every connected vehicle with AWS's decision on it, for the control centre (the four-vehicle check)
        inc["connected_view"] = []
        for v in tick["rows"]:
            if v["connected"]:
                code, s2q = decision(v, inc, tail, (z0, z1), warned, g)
                inc["connected_view"].append({"vid": v["vid"], "cw": v["cw"], "km": v["km"], "speed_kmh": v["speed_kmh"],
                                              "decision": code, "secs": s2q})

    before = inc["status"]
    inc = advance(inc, now, flowing, data_t=tick["t"] if tick else inc["opened_t"])
    inc.update(updated_t=now, loops=inc.get("loops", 0) + 1, data_t=tick and tick["t"])
    if inc["status"] != before:
        log(iid, f"status {before} -> {inc['status']}", reason=inc.get("closed_reason"))
    if inc["status"] == "closed":
        inc.pop("open", None)
    incidents.put_item(Item=to_ddb(inc))
    if inc["status"] == "closed":  # after the save, so the replay reads the closed incident and its closed_t
        try:  # a failed delete must not block the close; a leftover strip warns no one (closed incidents are skipped)
            geo.batch_delete_geofence(CollectionName=COLLECTION, GeofenceIds=[iid])
        except Exception as e:  # noqa: BLE001
            log(iid, "geofence delete failed", error=type(e).__name__)
        lam.invoke(FunctionName=REPLAY_FN, InvocationType="Event", Payload=json.dumps({"incident_id": iid}))
    return {"status": inc["status"]}
