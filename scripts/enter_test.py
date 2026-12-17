"""Spec's 10-minute Amazon Location test: does a device swallowed by an updated geofence get ENTER?
Control: a device that crosses the edge by moving. Reads the warn Lambda's log lines to see which got ENTER.
Run: AWS_PROFILE=sreekar AWS_REGION=ap-south-1 .venv/bin/python scripts/enter_test.py"""
import json
import time
from datetime import datetime, timezone

import boto3

geo, logs, cfn = boto3.client("location"), boto3.client("logs"), boto3.client("cloudformation")
out = {o["OutputKey"]: o["OutputValue"] for o in cfn.describe_stacks(StackName="kohra")["Stacks"][0]["Outputs"]}
run = datetime.now().strftime("%H%M%S")
zone, swallow, cross = f"SWALLOW-{run}", f"swallow-{run}", f"cross-{run}"
P = (77.620, 27.600)  # parked device (lon, lat)


def box(lat0, lat1, lon0=77.615, lon1=77.625):  # counter-clockwise outer ring
    return {"Polygon": [[[lon0, lat0], [lon1, lat0], [lon1, lat1], [lon0, lat1], [lon0, lat0]]]}


def update(dev, lon, lat, label):
    t = datetime.now(timezone.utc)
    err = geo.batch_update_device_position(TrackerName="kohra-tracker", Updates=[{
        "DeviceId": dev, "SampleTime": t, "Position": [lon, lat],
        "PositionProperties": {"speed_kmh": "60.0", "heading": "0"}}])["Errors"]
    print(f"{t:%H:%M:%S}  {label}" + (f"  ERROR {err}" if err else ""))


start = int(time.time() * 1000)
geo.put_geofence(CollectionName="kohra-zones", GeofenceId=zone, Geometry=box(27.605, 27.610))
print(f"zone {zone}: lat 27.605-27.610 (parked device at 27.600 is outside)")
update(swallow, *P, "swallow: parked, outside")
update(cross, 77.620, 27.603, "cross: outside, moving north")
time.sleep(4)
update(swallow, *P, "swallow: parked, still outside")
update(cross, 77.620, 27.607, "cross: drove inside (control, expect ENTER)")
time.sleep(4)
geo.put_geofence(CollectionName="kohra-zones", GeofenceId=zone, Geometry=box(27.595, 27.610))
print("zone grown to lat 27.595-27.610: now covers the parked device")
for i in range(3):
    time.sleep(4)
    update(swallow, *P, f"swallow: parked, same position, update {i + 1} after growth")
time.sleep(4)
update(swallow, P[0], P[1] + 0.00001, "swallow: moved ~1 m, still inside")

print("waiting 25 s for EventBridge -> warn Lambda -> logs ...")
time.sleep(25)
events = logs.filter_log_events(logGroupName=f"/aws/lambda/{out['WarnFunction']}", startTime=start,
                                filterPattern=f'"{zone}"')["events"]
got = {json.loads(e["message"])["vid"]: datetime.fromtimestamp(e["timestamp"] / 1000).strftime("%H:%M:%S")
       for e in events if e["message"].startswith("{")}
for dev in (cross, swallow):
    print(f"{dev}: {'ENTER -> warn Lambda at ' + got[dev] if dev in got else 'NO ENTER'}")
geo.batch_delete_geofence(CollectionName="kohra-zones", GeofenceIds=[zone])
print("verdict:", "swallowed vehicles DO get ENTER" if swallow in got else
      "swallowed vehicles do NOT get ENTER" if cross in got else "control failed: ENTER path itself not working")
