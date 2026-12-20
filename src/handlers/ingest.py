"""POST /positions: hold the one-sender lock, place every vehicle on the road, store the tick, forward connected
vehicles to the tracker, and open a suspected incident on a first stop (starting its Step Functions run)."""
import json
import os
import time
from datetime import datetime, timezone

import boto3
from botocore.exceptions import ClientError

from handlers.common import (body_json, ddb, from_ddb, latest_tick, log, open_incidents, resp, road,
                             to_ddb)
from rules.config import LOCK_LEASE_S, LOCK_MAX_S, POSITION_TTL_S, STATE_MAX_AGE_MS
from rules.detect import find_incident, new_incident
from rules.ingest import parse_positions, parse_session
from rules.tick import encode, process

geo = boto3.client("location")
sfn = boto3.client("stepfunctions")
ticks = ddb.Table(os.environ["TICKS_TABLE"])
incidents = ddb.Table(os.environ["INCIDENTS_TABLE"])
TRACKER = os.environ["TRACKER_NAME"]
MACHINE = os.environ["STATE_MACHINE"]
LOCK = {"k": "lock", "t": 0}  # the one-sender lock, kept beside the ticks (latest_tick reads only k="tick")
ConditionalFailed = ticks.meta.client.exceptions.ConditionalCheckFailedException


def handler(event, _ctx):
    now = int(time.time() * 1000)
    try:
        body = body_json(event)
        session, positions = parse_session(body), parse_positions(body, now)
    except (ValueError, TypeError, KeyError) as e:
        return resp(400, {"error": str(e)[:200]})
    if not _hold_lock(session, now // 1000):
        return resp(409, {"error": "busy", "message": "Someone else is running the live demo. "
                          "Their run shows in the control centre; try again when it ends."})

    # previous tick = every vehicle's detection state; strongly consistent so a stop 4 s ago is never missed
    last = latest_tick(ticks, consistent=True)
    prev = {r["vid"]: r for r in last["rows"]} if last and now - last["t"] <= STATE_MAX_AGE_MS else {}
    rd, tolls = road()
    rows, stops, off_road = process(rd, tolls, positions, prev, now)
    ticks.put_item(Item={"k": "tick", "t": now, "rows": encode(rows), "n": len(rows),
                         "expires": now // 1000 + POSITION_TTL_S})

    opened = []
    if stops:
        current = _open_incidents()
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
                log(inc["id"], "incident id already taken this second; stop not opened", vid=r["vid"])
                continue
            incidents.put_item(Item={"id": "_latest", "incident_id": inc["id"], "t": now})
            try:
                run = sfn.start_execution(stateMachineArn=MACHINE, name=inc["id"],
                                          input=json.dumps({"incident_id": inc["id"]}))
            except ClientError as e:
                # with no run nothing would advance or close it, and every later stop would join it
                incidents.update_item(
                    Key={"id": inc["id"]}, UpdateExpression="SET #s = :c, closed_t = :t, closed_reason = :r REMOVE #o",
                    ExpressionAttributeNames={"#s": "status", "#o": "open"},
                    ExpressionAttributeValues={":c": "closed", ":t": now, ":r": "its Step Functions run did not start"})
                log(inc["id"], "could not start the incident run; closed it", error=e.response["Error"]["Code"])
                continue
            log(inc["id"], "suspected incident opened", vid=r["vid"], cw=r["cw"], km=r["km"],
                execution=run["executionArn"])
            current.append(inc)
            opened.append(inc["id"])

    # connected vehicles also go to the tracker (after incidents, so a tracker failure can't lose one), which checks them against the warning zones
    by_vid = {r["vid"]: r for r in rows}
    connected = [p for p in positions if p["connected"] and p["vid"] in by_vid]
    errors = []
    for i in range(0, len(connected), 10):  # the tracker takes at most 10 devices per call
        try:
            errors += geo.batch_update_device_position(TrackerName=TRACKER, Updates=[{
                "DeviceId": p["vid"],
                "SampleTime": datetime.fromtimestamp(p["t"] / 1000, timezone.utc),
                "Position": [p["lon"], p["lat"]],
                "PositionProperties": {  # the 4 allowed properties; the warn Lambda reads them from ENTER events
                    "speed_kmh": f"{p['speed_kmh']:.1f}", "heading": f"{p['heading']:.0f}",
                    "cw": by_vid[p["vid"]]["cw"], "km": f"{by_vid[p['vid']]['km']:.3f}"},
            } for p in connected[i:i + 10]])["Errors"]
        except ClientError as e:  # throttled or rejected: lose these updates, never the tick or an incident
            errors.append({"Error": {"Code": e.response["Error"]["Code"]}})
    if errors:
        log(None, "tracker errors", errors=errors[:5])

    return resp(200, {"stored": len(rows), "tracked": len(connected), "tracker_errors": len(errors),
                      "off_road": off_road, "opened": opened})


def _hold_lock(session, now_s):
    """One sender at a time (AWS keeps a single stream of traffic): renew this session's lease, or take the lock
    when it is free or its holder stopped sending. False while someone else holds it, or this run hit its limit."""
    names = {"#s": "session", "#u": "until", "#st": "started"}
    try:
        ticks.update_item(Key=LOCK, UpdateExpression="SET #u = :u", ConditionExpression="#s = :s AND #st > :cut",
                          ExpressionAttributeNames=names,
                          ExpressionAttributeValues={":s": session, ":u": now_s + LOCK_LEASE_S, ":cut": now_s - LOCK_MAX_S})
        return True
    except ConditionalFailed:
        pass
    try:
        ticks.put_item(Item={**LOCK, "session": session, "started": now_s, "until": now_s + LOCK_LEASE_S},
                       ConditionExpression="attribute_not_exists(k) OR #u < :now",
                       ExpressionAttributeNames={"#u": "until"}, ExpressionAttributeValues={":now": now_s})
        log(None, "live run started", session=session[:8])
        return True
    except ConditionalFailed:
        return False


def _open_incidents():
    """Open incidents from the sparse index, plus the newest one read strongly consistent: the index can lag,
    and a second stop 4 s after the first must join that incident, not open another."""
    current = {i["id"]: i for i in open_incidents(incidents)}
    latest = incidents.get_item(Key={"id": "_latest"}, ConsistentRead=True).get("Item")
    if latest and latest["incident_id"] not in current:
        item = incidents.get_item(Key={"id": latest["incident_id"]}, ConsistentRead=True).get("Item")
        if item and item.get("open") == "1":
            current[item["id"]] = from_ddb(item)
    return list(current.values())
