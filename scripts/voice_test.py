"""Day 1: Polly (Kajal, neural, hi-IN, ogg_opus) -> Telegram sendVoice from the laptop.
Finds the chat ID from the bot's /start message the first time and stores it in SSM.
Run: AWS_PROFILE=sreekar AWS_REGION=ap-south-1 .venv/bin/python scripts/voice_test.py"""
import sys

import boto3

sys.path.insert(0, "src")
from handlers import telegram  # noqa: E402

HINDI = "सावधान! लगभग एक किलोमीटर आगे ट्रैफ़िक रुका हुआ है। अभी गाड़ी धीमी करें।"
CAPTION = "Stopped traffic about 1 km ahead, Agra→Noida, km 127. Slow down now. (test)"

ssm = boto3.client("ssm")
token = ssm.get_parameter(Name="/kohra/telegram/bot_token", WithDecryption=True)["Parameter"]["Value"]
try:
    chat_id = ssm.get_parameter(Name="/kohra/telegram/chat_id")["Parameter"]["Value"]
except ssm.exceptions.ParameterNotFound:
    chats = {u["message"]["chat"]["id"] for u in telegram.call(token, "getUpdates")
             if u.get("message", {}).get("text", "").startswith("/start")}
    if len(chats) != 1:
        sys.exit(f"Expected one chat that sent /start, found {len(chats)}. Send /start to the bot from your phone.")
    chat_id = str(chats.pop())
    ssm.put_parameter(Name="/kohra/telegram/chat_id", Type="String", Value=chat_id)
    print("chat ID found via /start and stored in SSM")

audio = boto3.client("polly").synthesize_speech(
    Engine="neural", VoiceId="Kajal", LanguageCode="hi-IN", OutputFormat="ogg_opus", Text=HINDI
)["AudioStream"].read()
msg = telegram.send_voice(token, chat_id, audio, CAPTION)
print(f"Polly: {len(audio)} bytes ogg_opus | Telegram: message {msg['message_id']} sent, "
      f"voice {msg['voice']['duration']} s, mime {msg['voice'].get('mime_type')}")
