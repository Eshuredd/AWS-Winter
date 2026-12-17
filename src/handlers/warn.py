"""The one place a warning is sent. Called by EventBridge (geofence ENTER) and, from Day 2, by the zone Lambda."""
import json
import os
import time

import boto3

from handlers import telegram
from rules.warning import caption, hindi_text, rounded_km, should_warn

ssm = boto3.client("ssm")
polly = boto3.client("polly")
ddb = boto3.client("dynamodb")
WARNINGS = os.environ["WARNINGS_TABLE"]
DRIVER_VID = os.environ["DRIVER_VID"]  # the one vehicle linked to the Telegram chat (bus 027)
_params = {}


def _param(name):
    if name not in _params:
        _params[name] = ssm.get_parameter(Name=name, WithDecryption=True)["Parameter"]["Value"]
    return _params[name]


def handler(event, _ctx):
    if "detail" in event:  # EventBridge "Location Geofence Event", rule filtered to ENTER
        d = event["detail"]
        props = d.get("PositionProperties") or {}
        w = {"incident_id": d["GeofenceId"], "vid": d["DeviceId"], "source": "geofence",
             "speed_kmh": float(props["speed_kmh"]) if "speed_kmh" in props else None,
             "distance_m": 1000}  # shortcut: fixed 1 km until the zone Lambda (Day 2) supplies the distance to the tail
    else:
        w = {**event, "source": event.get("source", "ttq")}

    def log(msg, **kw):
        print(json.dumps({"incident_id": w["incident_id"], "vid": w["vid"], "source": w["source"], "msg": msg, **kw}))

    if not should_warn(w.get("speed_kmh")):
        return log("skip: queued or speed unknown", speed_kmh=w.get("speed_kmh"))

    key = {"incident_id": {"S": w["incident_id"]}, "vid": {"S": w["vid"]}}
    try:  # one warning per vehicle per incident; EventBridge may deliver twice
        ddb.put_item(TableName=WARNINGS, ConditionExpression="attribute_not_exists(vid)", Item={
            **key, "t": {"N": str(int(time.time() * 1000))}, "source": {"S": w["source"]}})
    except ddb.exceptions.ConditionalCheckFailedException:
        return log("skip: already warned")

    if w["vid"] != DRIVER_VID:
        return log("warned (no driver chat linked)", speed_kmh=w["speed_kmh"])

    km = rounded_km(w["distance_m"])
    try:
        audio = polly.synthesize_speech(Engine="neural", VoiceId="Kajal", LanguageCode="hi-IN",
                                        OutputFormat="ogg_opus", Text=hindi_text(km))["AudioStream"].read()
        msg = telegram.send_voice(_param("/kohra/telegram/bot_token"), _param("/kohra/telegram/chat_id"), audio,
                                  caption(km, w.get("carriageway"), w.get("chainage_km")))
    except Exception:
        ddb.delete_item(TableName=WARNINGS, Key=key)  # free the slot so the retry can send
        raise
    log("warned via telegram", speed_kmh=w["speed_kmh"], km=km, message_id=msg["message_id"])
