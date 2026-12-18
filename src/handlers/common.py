"""Small shared helpers for the handlers: DynamoDB number conversion, JSON logs, the route, the latest tick."""
import base64
import hmac
import json
import os
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

from rules.road import road_from_json
from rules.tick import decode

ddb = boto3.resource("dynamodb")
_ssm = boto3.client("ssm")
_cache = {}


def to_ddb(x):
    if isinstance(x, float):
        return Decimal(str(round(x, 3)))
    if isinstance(x, dict):
        return {k: to_ddb(v) for k, v in x.items() if v is not None}
    if isinstance(x, list):
        return [to_ddb(v) for v in x]
    return x


def from_ddb(x):
    if isinstance(x, Decimal):
        return int(x) if x == x.to_integral_value() else float(x)
    if isinstance(x, dict):
        return {k: from_ddb(v) for k, v in x.items()}
    if isinstance(x, list):
        return [from_ddb(v) for v in x]
    return x


def log(incident_id, msg, **kw):
    """Every line carries the incident ID once one exists, so one ID can be followed through every service."""
    print(json.dumps({"incident_id": incident_id, "msg": msg, **kw}, default=str))


def road():
    if "road" not in _cache:
        with open(os.path.join(os.path.dirname(__file__), "..", "route.json")) as f:
            _cache["road"] = road_from_json(json.load(f))
    return _cache["road"]


def param(name):
    if name not in _cache:
        _cache[name] = _ssm.get_parameter(Name=name, WithDecryption=True)["Parameter"]["Value"]
    return _cache[name]


def authorized(event):
    given = (event.get("headers") or {}).get("x-kohra-secret", "").encode()
    return hmac.compare_digest(given, param("/kohra/ingest/shared_secret").encode())


def body_json(event):
    body = event.get("body") or ""
    if event.get("isBase64Encoded"):
        body = base64.b64decode(body).decode()
    return json.loads(body)


def resp(code, body):
    return {"statusCode": code, "headers": {"content-type": "application/json", "cache-control": "no-store"},
            "body": json.dumps(body, default=str, separators=(",", ":"))}


def latest_ticks(table, n=1, consistent=False):
    """Newest n tick items, newest first, rows decoded."""
    items = table.query(KeyConditionExpression=Key("k").eq("tick"), ScanIndexForward=False, Limit=n,
                        ConsistentRead=consistent)["Items"]
    return [{"t": int(it["t"]), "rows": decode(it["rows"])} for it in items]


def latest_tick(table, consistent=False):
    """Newest tick item, rows decoded, or None."""
    got = latest_ticks(table, 1, consistent)
    return got[0] if got else None


def open_incidents(table):
    """Open incidents via the sparse index: only open ones carry the `open` attribute."""
    items = table.query(IndexName="OpenIndex", KeyConditionExpression=Key("open").eq("1"))["Items"]
    return [from_ddb(i) for i in items]
