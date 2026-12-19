"""Fixed vs moving zone over one incident's logged ticks. Invoked by the zone Lambda when an incident closes, or by
POST /replay {"incident_id"} (needs the ingest secret: a replay reads every stored tick of the run)."""
import os
import time

from boto3.dynamodb.conditions import Key

from handlers.common import authorized, body_json, ddb, from_ddb, log, resp, to_ddb
from rules.replay import replay
from rules.tick import decode

incidents = ddb.Table(os.environ["INCIDENTS_TABLE"])
ticks = ddb.Table(os.environ["TICKS_TABLE"])
replays = ddb.Table(os.environ["REPLAYS_TABLE"])


def handler(event, _ctx):
    api = "requestContext" in event
    if api:
        if not authorized(event):
            return resp(401, {"error": "unauthorized"})
        try:
            iid = str(body_json(event)["incident_id"])[:100]
        except (ValueError, TypeError, KeyError):
            return resp(400, {"error": "send {\"incident_id\": ...}"})
    else:
        iid = event["incident_id"]

    item = incidents.get_item(Key={"id": iid}, ConsistentRead=True).get("Item")
    if not item:
        return resp(404, {"error": "no such incident"}) if api else None
    inc = from_ddb(item)
    t_end = inc.get("closed_t") or int(time.time() * 1000)
    started = time.time()

    logged, kwargs = [], {"KeyConditionExpression": Key("k").eq("tick") & Key("t").between(inc["opened_t"], t_end)}
    while True:
        page = ticks.query(**kwargs)
        for it in page["Items"]:  # keep only what the rules look at: this carriageway, behind the incident
            rows = [r for r in decode(it["rows"]) if r["cw"] == inc["cw"] and r["s"] <= inc["s"] + 20]
            logged.append((int(it["t"]), rows))
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]

    result = replay(logged, inc["cw"], inc["s"], inc["opened_t"])
    replays.put_item(Item=to_ddb({"incident_id": iid, "t": int(time.time() * 1000), "ticks": len(logged),
                                  "until_t": t_end, **result}))
    log(iid, "replay stored", ticks=len(logged), seconds=round(time.time() - started, 1), **result["summary"])
    return resp(200, result["summary"]) if api else result["summary"]
