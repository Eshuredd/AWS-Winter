"""Measured numbers for every incident, straight from DynamoDB timestamps (spec: report only what we measured).
Prints a Markdown table: detection time, bus 027 warning, warning time, close, and the replay comparison.
Run: AWS_PROFILE=sreekar AWS_REGION=ap-south-1 .venv/bin/python scripts/measure.py [--since 2026-12-18]"""
import sys
from datetime import datetime, timedelta, timezone

import boto3
from boto3.dynamodb.conditions import Key

IST = timezone(timedelta(hours=5, minutes=30))
out = {o["OutputKey"]: o["OutputValue"] for o in
       boto3.client("cloudformation").describe_stacks(StackName="kohra")["Stacks"][0]["Outputs"]}
ddb = boto3.resource("dynamodb")
incidents, warnings, replays = (ddb.Table(out[k]) for k in ("IncidentsTable", "WarningsTable", "ReplaysTable"))
since = sys.argv[sys.argv.index("--since") + 1] if "--since" in sys.argv else "2000-01-01"
since_ms = datetime.fromisoformat(since).replace(tzinfo=IST).timestamp() * 1000

items, kw = [], {}
while True:
    page = incidents.scan(**kw)
    items += [i for i in page["Items"] if not i["id"].startswith("_") and i["opened_t"] >= since_ms]
    if "LastEvaluatedKey" not in page:
        break
    kw["ExclusiveStartKey"] = page["LastEvaluatedKey"]

s = lambda ms: f"{float(ms) / 1000:.1f}"
print("| Incident | Detected after 1st stopped report, s | Confirmed after, s | Warned | Bus 027: sent after 1st stopped report, s | Bus 027: warning before reaching queue, s | Other warned vehicles: warning, s | Closed (reason, after) | Replay after 1 km: fixed / moving avg, s (n) |")
print("|---|---|---|---|---|---|---|---|---|")
for inc in sorted(items, key=lambda i: i["opened_t"]):
    ws = warnings.query(KeyConditionExpression=Key("incident_id").eq(inc["id"]))["Items"]
    bus = next((w for w in ws if w["vid"] == "027"), None)
    others = [s(w["lead_s"] * 1000) for w in ws if w["vid"] != "027" and "lead_s" in w]
    rep = replays.get_item(Key={"incident_id": inc["id"]}).get("Item")
    after = rep and rep["summary"].get("after_1km", {})
    print("|", " | ".join([
        inc["id"],
        s(inc["opened_t"] - inc["first_report_t"]),
        s(inc["confirmed_t"] - inc["opened_t"]) if "confirmed_t" in inc else "–",
        str(len(ws)),
        s(bus["sent_t"] - inc["first_report_t"]) if bus and "sent_t" in bus else "–",
        f"{float(bus['lead_s']):.1f} ({bus['source']})" if bus and "lead_s" in bus else "–",
        ", ".join(others) or "–",
        f"{inc.get('closed_reason', 'open')}, {s(inc['closed_t'] - inc['opened_t'])}" if "closed_t" in inc else inc["status"],
        f"{after['fixed_avg_s']} / {after['moving_avg_s']} ({after['n']})" if after and after.get("n") else "–",
    ]), "|")
