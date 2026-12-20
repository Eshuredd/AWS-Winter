"""The one place a warning is sent. Called by EventBridge (geofence ENTER, rule filtered to ENTER) and by the zone
Lambda (time-to-queue). Skips the wrong carriageway and queued vehicles, allows one warning per vehicle per incident
(conditional write: EventBridge may deliver twice), and sends bus 027's warning to Telegram as a Hindi voice note:
to the visitor whose run it is if they linked their chat (tglink.py), otherwise to the owner's chat.
Voice clips depend only on the rounded distance, so each is made once and reused by its Telegram file ID."""
import os
import time

import boto3

from handlers import telegram
from handlers.common import ddb, from_ddb, log, param, road, to_ddb
from rules.link import run_tag
from rules.road import place
from rules.warning import caption, enter_check, hindi_text, rounded_km, should_warn

polly = boto3.client("polly")
incidents = ddb.Table(os.environ["INCIDENTS_TABLE"])
warnings = ddb.Table(os.environ["WARNINGS_TABLE"])
ticks = ddb.Table(os.environ["TICKS_TABLE"])
DRIVER_VID = os.environ["DRIVER_VID"]  # the one vehicle linked to the Telegram chat (bus 027)
CLIPS = "_clips"                        # warnings-table partition holding {km: file_id}


def handler(event, _ctx):
    if "detail" in event:  # EventBridge "Location Geofence Event"
        d = event["detail"]
        props = d.get("PositionProperties") or {}
        iid, vid = d["GeofenceId"], d["DeviceId"]
        speed = float(props["speed_kmh"]) if "speed_kmh" in props else None
        km = float(props["km"]) if "km" in props else None
        item = incidents.get_item(Key={"id": iid}).get("Item")
        inc = from_ddb(item) if item else None
        cw = props.get("cw")
        s = road()[0][cw].s_at(km) if cw in road()[0] and km is not None else None
        if s is None:
            return log(iid, "skip: no carriageway on the ENTER event", vid=vid, source="geofence")
        # the 4 position properties have no room for wrong_way: re-place the ENTER position as ingest did
        lon, lat = d.get("Position") or (None, None)
        at = place(road()[0], lon, lat, speed, float(props["heading"]), cw) \
            if lon is not None and speed is not None and "heading" in props else None
        skip, distance = enter_check(inc, cw, s, speed, wrong_way=bool(at and at["wrong_way"]))
        if skip:
            return log(iid, f"skip: {skip}", vid=vid, source="geofence", speed_kmh=speed)
        w = {"incident_id": iid, "vid": vid, "source": "geofence", "speed_kmh": speed, "distance_m": round(distance),
             "km": km, "cw": cw, "tail_km": inc.get("tail_km", inc["km"])}
    else:
        w = event
        if not should_warn(w.get("speed_kmh")):
            return log(w["incident_id"], "skip: queued or speed unknown", vid=w["vid"], source=w["source"])
        # an async retry can arrive minutes later: never warn about an incident that has closed since
        item = incidents.get_item(Key={"id": w["incident_id"]}, ConsistentRead=True).get("Item")
        if not item or item.get("status") == "closed":
            return log(w["incident_id"], "skip: incident closed", vid=w["vid"], source=w["source"])

    iid, vid, now = w["incident_id"], w["vid"], int(time.time() * 1000)
    eta = round(w["distance_m"] / (w["speed_kmh"] / 3.6), 1)
    key = {"incident_id": iid, "vid": vid}
    try:
        warnings.put_item(ConditionExpression="attribute_not_exists(vid)", Item=to_ddb({
            **key, "t": now, "source": w["source"], "speed_kmh": float(w["speed_kmh"]),
            "distance_m": w["distance_m"], "km": w.get("km"), "eta_s": eta, "driver": vid == DRIVER_VID,
            "clip_km": rounded_km(w["distance_m"])}))  # which spoken clip; the driver page plays the same one
    except warnings.meta.client.exceptions.ConditionalCheckFailedException:
        return log(iid, "skip: already warned", vid=vid, source=w["source"])

    if vid != DRIVER_VID:
        return log(iid, "warned (no driver chat linked)", vid=vid, source=w["source"], speed_kmh=w["speed_kmh"],
                   distance_m=w["distance_m"], eta_s=eta)

    km = rounded_km(w["distance_m"])
    text = caption(km, _label(w["cw"]), w.get("tail_km"))
    try:
        chat, who = _chat()
        msg, reused = _send(km, text, chat)
    except Exception:
        warnings.delete_item(Key=key)  # free the slot so a retry can send
        raise
    sent = int(time.time() * 1000)
    warnings.update_item(Key=key, UpdateExpression="SET sent_t = :s, message_id = :m",
                         ExpressionAttributeValues={":s": sent, ":m": msg["message_id"]})
    log(iid, "warned via telegram", to=who, vid=vid, source=w["source"], km=km, eta_s=eta, message_id=msg["message_id"],
        clip_reused=reused, send_ms=sent - now)


def _label(cw):
    return {"A2N": "Agra→Noida", "N2A": "Noida→Agra"}.get(cw, cw)


def _chat():
    """The chat linked to the run holding the sender lock (the run bus 027 is in), else the owner's chat."""
    lock = ticks.get_item(Key={"k": "lock", "t": 0}).get("Item")
    link = lock and ticks.get_item(Key={"k": f"tg#{run_tag(lock['session'])}", "t": 0}).get("Item")
    if link and link.get("expires", 0) > time.time():  # TTL deletes lazily
        return int(link["chat"]), "visitor"
    return param("/kohra/telegram/chat_id"), "owner"


def _send(km, text, chat):
    token = param("/kohra/telegram/bot_token")
    clip = warnings.get_item(Key={"incident_id": CLIPS, "vid": f"km{km}"}).get("Item")
    if clip:
        try:
            return telegram.call(token, "sendVoice", {"chat_id": chat, "voice": clip["file_id"], "caption": text}), True
        except RuntimeError:
            pass  # file ID no longer valid: upload a fresh clip below
    audio = polly.synthesize_speech(Engine="neural", VoiceId="Kajal", LanguageCode="hi-IN",
                                    OutputFormat="ogg_opus", Text=hindi_text(km))["AudioStream"].read()
    msg = telegram.send_voice(token, chat, audio, text)
    warnings.put_item(Item={"incident_id": CLIPS, "vid": f"km{km}", "file_id": msg["voice"]["file_id"]})
    return msg, False
