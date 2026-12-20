"""Point the Telegram bot at POST /telegram (visitors linking their chat), with a secret only Telegram sends back.
Creates the secret in SSM on first run; prints neither it nor the token. After this, getUpdates (voice_test.py) stops
working until the webhook is deleted. Run: AWS_PROFILE=sreekar AWS_REGION=ap-south-1 .venv/bin/python scripts/set_webhook.py"""
import os
import secrets
import sys

import boto3

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src"))
from handlers import telegram  # noqa: E402

ssm = boto3.client("ssm")
NAME = "/kohra/telegram/webhook_secret"
try:
    ssm.get_parameter(Name=NAME)
except ssm.exceptions.ParameterNotFound:
    ssm.put_parameter(Name=NAME, Type="SecureString", Value=secrets.token_hex(32))
get = lambda n: ssm.get_parameter(Name=n, WithDecryption=True)["Parameter"]["Value"]  # noqa: E731
api = {o["OutputKey"]: o["OutputValue"] for o in
       boto3.client("cloudformation").describe_stacks(StackName="kohra")["Stacks"][0]["Outputs"]}["ApiUrl"]
token = get("/kohra/telegram/bot_token")
telegram.call(token, "setWebhook", {"url": f"{api}/telegram", "secret_token": get(NAME), "allowed_updates": ["message"]})
info = telegram.call(token, "getWebhookInfo")
print("webhook:", info["url"], "| last error:", info.get("last_error_message"))
