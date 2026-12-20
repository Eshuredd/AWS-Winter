"""Linking a visitor's own Telegram chat to their live run. The page's Start link carries a tag hashed from its
session (the session itself is the lock credential, so it never leaves the page); the bot gets '/start <tag>'."""
import hashlib
import re

_TAG = re.compile(r"[0-9a-f]{32}")


def run_tag(session):
    """The page computes the same: first 16 bytes of SHA-256 of the session, as hex."""
    return hashlib.sha256(session.encode()).hexdigest()[:32]


def parse_start(update):
    """A Telegram webhook update -> (chat_id, tag) for '/start <tag>' in a private chat, (chat_id, None) for any
    other private message, None for anything else (groups, channels, edits, callbacks)."""
    msg = update.get("message") if isinstance(update, dict) else None
    chat = msg.get("chat") if isinstance(msg, dict) else None
    if not isinstance(chat, dict) or chat.get("type") != "private" or not isinstance(chat.get("id"), int):
        return None
    parts = msg.get("text", "").split() if isinstance(msg.get("text"), str) else []
    tag = parts[1] if len(parts) == 2 and parts[0] == "/start" and _TAG.fullmatch(parts[1]) else None
    return chat["id"], tag
