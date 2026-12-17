"""Telegram Bot API with the stdlib only (the Lambda runtime has no `requests`). Never log the URL: it holds the token."""
import json
import urllib.error
import urllib.request
import uuid


def call(token, method, fields=None, files=None):
    url = f"https://api.telegram.org/bot{token}/{method}"
    if files:
        b = uuid.uuid4().hex
        body = b"".join(
            f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
            for k, v in (fields or {}).items()
        )
        for k, (name, data, ctype) in files.items():
            body += f'--{b}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + data + b"\r\n"
        body += f"--{b}--\r\n".encode()
        req = urllib.request.Request(url, body, {"Content-Type": f"multipart/form-data; boundary={b}"})
    else:
        req = urllib.request.Request(url, json.dumps(fields or {}).encode(), {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.load(r)["result"]
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"telegram {method} failed: {e.code} {e.read().decode()[:300]}") from None


def send_voice(token, chat_id, ogg_opus, caption):
    """Returns the Message; result['voice']['file_id'] lets later sends skip the upload."""
    return call(token, "sendVoice", {"chat_id": chat_id, "caption": caption},
                {"voice": ("warning.ogg", ogg_opus, "audio/ogg")})
