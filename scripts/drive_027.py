"""Day 1 check: bus 027 drives at 80 km/h through the ingest API into a hard-coded zone; the phone should get the voice note.
shortcut: straight line near Mathura, not the real route; replaced by the simulator on Day 2.
Run: AWS_PROFILE=sreekar AWS_REGION=ap-south-1 .venv/bin/python scripts/drive_027.py"""
import json
import time
import urllib.request
from datetime import datetime

import boto3

cfn, ssm, geo, logs = (boto3.client(s) for s in ("cloudformation", "ssm", "location", "logs"))
out = {o["OutputKey"]: o["OutputValue"] for o in cfn.describe_stacks(StackName="kohra")["Stacks"][0]["Outputs"]}
secret = ssm.get_parameter(Name="/kohra/ingest/shared_secret", WithDecryption=True)["Parameter"]["Value"]
incident = f"DAY1-{datetime.now():%H%M%S}"
LON, ZONE_LAT0, ZONE_LAT1 = 77.62, 27.620, 27.630
STEP = 80 / 3.6 * 4 / 111_000  # degrees of latitude per 4 s at 80 km/h

geo.put_geofence(CollectionName="kohra-zones", GeofenceId=incident, Geometry={"Polygon": [[
    [LON - .003, ZONE_LAT0], [LON + .003, ZONE_LAT0], [LON + .003, ZONE_LAT1], [LON - .003, ZONE_LAT1], [LON - .003, ZONE_LAT0]]]})
print(f"zone {incident} put; 027 starts ~1 km south of it at 80 km/h, one report every 4 s")

lat, entered_at = ZONE_LAT0 - 0.009, None
while lat < ZONE_LAT0 + 3 * STEP:
    now = time.time()
    body = json.dumps({"positions": [{"vid": "027", "lat": lat, "lon": LON, "speed_kmh": 80, "heading": 0,
                                      "t": int(now * 1000), "connected": True}]}).encode()
    req = urllib.request.Request(out["ApiUrl"] + "/positions", body, {"content-type": "application/json", "x-kohra-secret": secret})
    with urllib.request.urlopen(req, timeout=10) as r:
        res = json.load(r)
    inside = ZONE_LAT0 <= lat <= ZONE_LAT1
    if inside and entered_at is None:
        entered_at = now
    print(f"{datetime.now():%H:%M:%S}  lat {lat:.5f}  {'INSIDE' if inside else 'outside'}  {res}")
    lat += STEP
    time.sleep(max(0, 4 - (time.time() - now)))

for _ in range(10):
    ev = [json.loads(e["message"]) | {"ts": e["timestamp"]} for e in logs.filter_log_events(
        logGroupName=f"/aws/lambda/{out['WarnFunction']}", startTime=int(entered_at * 1000) - 5000,
        filterPattern=f'"{incident}"')["events"] if e["message"].startswith("{")]
    sent = [e for e in ev if e["msg"] == "warned via telegram"]
    if sent:
        print(f"Telegram message {sent[0]['message_id']} sent {sent[0]['ts'] / 1000 - entered_at:.1f} s after 027's first report inside the zone")
        break
    time.sleep(3)
else:
    print("no 'warned via telegram' log line; warn Lambda said:", ev)
geo.batch_delete_geofence(CollectionName="kohra-zones", GeofenceIds=[incident])
