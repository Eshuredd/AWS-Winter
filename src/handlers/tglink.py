"""POST /telegram: Telegram's webhook. A visitor taps the page's 'Get bus 027's warning on Telegram' link and then
Start; this stores their chat against their run's tag for a day, so the warn Lambda sends 027's voice note to them.
Only Telegram knows the webhook secret, so nobody else can link a chat. Chat IDs are never logged."""
import hmac
import os
import time

from handlers import telegram
from handlers.common import body_json, ddb, log, param, resp
from rules.link import parse_start

ticks = ddb.Table(os.environ["TICKS_TABLE"])
LINK_TTL_S = 24 * 3600


def handler(event, _ctx):
    sent = (event.get("headers") or {}).get("x-telegram-bot-api-secret-token", "")
    if not hmac.compare_digest(sent.encode(), param("/kohra/telegram/webhook_secret").encode()):
        return resp(403, {"error": "forbidden"})
    try:
        got = parse_start(body_json(event))
    except ValueError:
        got = None
    if not got:
        return resp(200, {})  # always 200 to Telegram, or it retries the update
    chat, tag = got
    if tag:
        ticks.put_item(Item={"k": f"tg#{tag}", "t": 0, "chat": chat, "expires": int(time.time()) + LINK_TTL_S})
        log(None, "telegram chat linked to a run", tag=tag[:8])
        text = ("Linked. Start traffic on the Kohra page, simulate the crash and add bus 027. When AWS warns bus 027, "
                "its Hindi voice warning arrives here. This link is forgotten after a day.")
    else:
        text = "Open the Kohra Chain-Stop page and tap 'Get bus 027's warning on Telegram' to link this chat to your run."
    try:
        telegram.call(param("/kohra/telegram/bot_token"), "sendMessage", {"chat_id": chat, "text": text})
    except RuntimeError as e:
        log(None, "telegram reply failed", error=str(e)[:120])
    return resp(200, {})
