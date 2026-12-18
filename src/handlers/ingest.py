"""POST /positions: check the shared secret, place every vehicle on the road, store the tick, forward connected
vehicles to the tracker, and open a suspected incident on a first stop (starting its Step Functions run)."""
import json
import os
import time
from datetime import datetime, timezone

import boto3

from handlers.common import authorized, body_json, ddb, latest_tick, log, open_incidents, resp, road, to_ddb
from rules.config import POSITION_TTL_S, STATE_MAX_AGE_MS
from rules.detect import find_incident, new_incident
from rules.ingest import parse_positions
from rules.tick import encode, process

geo = boto3.client("location")
sfn = boto3.client("stepfunctions")
ticks = ddb.Table(os.environ["TICKS_TABLE"])
incidents = ddb.Table(os.environ["INCIDENTS_TABLE"])
TRACKER = os.environ["TRACKER_NAME"]
MACHINE = os.environ["STATE_MACHINE"]


def handler(event, _ctx):
    if not authorized(event):
        return resp(401, {"error": "unauthorized"})
    try:
        positions = parse_positions(body_json(event))
    except (ValueError, TypeError, KeyError) as e:
        return resp(400, {"error": str(e)[:200]})

    now = int(time.time() * 1000)
    # previous tick = every vehicle's detection state; strongly consistent so a stop 4 s ago is never missed
    last = latest_tick(ticks, consistent=True)
    prev = {r["vid"]: r for r in last["rows"]} if last and now - last["t"] <= STATE_MAX_AGE_MS else {}
    rd, tolls = road()
    rows, stops, off_road = process(rd, tolls, positions, prev, now)
    ticks.put_item(Item={"k": "tick", "t": now, "rows": encode(rows), "n": len(rows),
                         "expires": now // 1000 + POSITION_TTL_S})

    # connected vehicles also go to the tracker, which checks them against the warning zones
    by_vid = {r["vid"]: r for r in rows}
    connected = [p for p in positions if p["connected"] and p["vid"] in by_vid]
    errors = []
    for i in range(0, len(connected), 10):  # the tracker takes at most 10 devices per call
        errors += geo.batch_update_device_position(TrackerName=TRACKER, Updates=[{
            "DeviceId": p["vid"],
            "SampleTime": datetime.fromtimestamp(p["t"] / 1000, timezone.utc),
            "Position": [p["lon"], p["lat"]],
            "PositionProperties": {  # the 4 allowed properties; the warn Lambda reads them from ENTER events
                "speed_kmh": f"{p['speed_kmh']:.1f}", "heading": f"{p['heading']:.0f}",
                "cw": by_vid[p["vid"]]["cw"], "km": f"{by_vid[p['vid']]['km']:.3f}"},
        } for p in connected[i:i + 10]])["Errors"]
    if errors:
        log(None, "tracker errors", errors=errors[:5])

    opened = []
    if stops:
        current = open_incidents(incidents)
        for r in stops:
            inc = find_incident(current, r["cw"], r["s"])
            if inc:
                log(inc["id"], "stop joins incident", vid=r["vid"], km=r["km"])
                continue
            inc = new_incident(r["vid"], r["cw"], r["s"], r["km"], now)
            # the first stopped report arrived one tick earlier; crash-to-phone is measured from it
            inc.update(open="1", first_report_t=last["t"] if last else now, updated_t=now)
            try:
                incidents.put_item(Item=to_ddb(inc), ConditionExpression="attribute_not_exists(id)")
            except incidents.meta.client.exceptions.ConditionalCheckFailedException:
                continue
            incidents.put_item(Item={"id": "_latest", "incident_id": inc["id"], "t": now})
            run = sfn.start_execution(stateMachineArn=MACHINE, name=inc["id"],
                                      input=json.dumps({"incident_id": inc["id"]}))
            log(inc["id"], "suspected incident opened", vid=r["vid"], cw=r["cw"], km=r["km"],
                execution=run["executionArn"])
            current.append(inc)
            opened.append(inc["id"])

    return resp(200, {"stored": len(rows), "tracked": len(connected), "tracker_errors": len(errors),
                      "off_road": off_road, "opened": opened})
