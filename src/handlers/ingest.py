"""POST /positions: check the shared secret, store every position, forward connected vehicles to the tracker."""
import base64
import hmac
import json
import os
import time
from datetime import datetime, timezone
from decimal import Decimal

import boto3

from rules.config import POSITION_TTL_S
from rules.ingest import parse_positions

ssm = boto3.client("ssm")
geo = boto3.client("location")
table = boto3.resource("dynamodb").Table(os.environ["POSITIONS_TABLE"])
TRACKER = os.environ["TRACKER_NAME"]
_secret = None


def _resp(code, body):
    return {"statusCode": code, "headers": {"content-type": "application/json"}, "body": json.dumps(body)}


def handler(event, _ctx):
    global _secret
    if _secret is None:
        _secret = ssm.get_parameter(Name="/kohra/ingest/shared_secret", WithDecryption=True)["Parameter"]["Value"].encode()
    given = (event.get("headers") or {}).get("x-kohra-secret", "").encode()
    if not hmac.compare_digest(given, _secret):
        return _resp(401, {"error": "unauthorized"})

    body = event.get("body") or ""
    if event.get("isBase64Encoded"):
        body = base64.b64decode(body).decode()
    try:
        positions = parse_positions(json.loads(body))
    except (ValueError, TypeError, KeyError) as e:
        return _resp(400, {"error": str(e)[:200]})

    expires = int(time.time()) + POSITION_TTL_S
    with table.batch_writer() as bw:
        for p in positions:
            bw.put_item(Item={**{k: Decimal(str(v)) if isinstance(v, float) else v for k, v in p.items()}, "expires": expires})

    connected = [p for p in positions if p["connected"]]
    errors = []
    for i in range(0, len(connected), 10):  # tracker takes at most 10 devices per call
        errors += geo.batch_update_device_position(TrackerName=TRACKER, Updates=[{
            "DeviceId": p["vid"],
            "SampleTime": datetime.fromtimestamp(p["t"] / 1000, timezone.utc),
            "Position": [p["lon"], p["lat"]],
            "PositionProperties": {"speed_kmh": f"{p['speed_kmh']:.1f}", "heading": f"{p['heading']:.0f}"},
        } for p in connected[i:i + 10]])["Errors"]
    if errors:
        print(json.dumps({"msg": "tracker errors", "errors": errors[:5]}, default=str))
    return _resp(200, {"stored": len(positions), "tracked": len(connected), "tracker_errors": len(errors)})
