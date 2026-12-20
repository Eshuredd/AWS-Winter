"""Write web/config.js from the deployed stack: API URL and the (public, referrer-restricted) maps key.
Gitignored, so the repo never carries a live key. The ingest secret is NOT here: the page asks for it.
Run: AWS_PROFILE=sreekar AWS_REGION=ap-south-1 .venv/bin/python scripts/web_config.py"""
import json
import os
import urllib.request

import boto3

out = {o["OutputKey"]: o["OutputValue"] for o in
       boto3.client("cloudformation").describe_stacks(StackName="kohra")["Stacks"][0]["Outputs"]}
key = boto3.client("location").describe_key(KeyName="kohra-maps")["Key"]
# the bot's public @username, for the page's Start link (the token is read here and never written out)
token = boto3.client("ssm").get_parameter(Name="/kohra/telegram/bot_token", WithDecryption=True)["Parameter"]["Value"]
with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/getMe", timeout=10) as r:
    bot = json.load(r)["result"]["username"]
cfg = {"api": out["ApiUrl"], "region": boto3.session.Session().region_name, "mapsKey": key, "bot": bot}
path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "web", "config.js")
os.makedirs(os.path.dirname(path), exist_ok=True)
with open(path, "w") as f:
    f.write(f"export const CONFIG = {json.dumps(cfg, indent=2)};\n")
print("wrote web/config.js (api", cfg["api"] + ")")
