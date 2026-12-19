"""The driver page's audio: the same Hindi warning as the Telegram voice note, one MP3 per rounded distance (0 = just ahead, 1-8 km),
plus clips.json with the Hindi and English text. Made once with Polly (Kajal, neural, hi-IN); deploy_web.sh uploads them.
MP3 here, not OGG/Opus, because Safari on iPhone plays MP3 everywhere.
Run: AWS_PROFILE=sreekar AWS_REGION=ap-south-1 .venv/bin/python scripts/make_clips.py"""
import json
import pathlib
import sys

import boto3

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))
from rules.warning import caption, hindi_text  # noqa: E402

out = ROOT / "web" / "clips"
out.mkdir(exist_ok=True)
polly = boto3.client("polly")
texts = {}
for km in range(0, 9):
    texts[km] = {"hi": hindi_text(km), "en": caption(km)}
    audio = polly.synthesize_speech(Engine="neural", VoiceId="Kajal", LanguageCode="hi-IN", OutputFormat="mp3",
                                    Text=hindi_text(km))["AudioStream"].read()
    (out / f"km{km}.mp3").write_bytes(audio)
    print(f"km{km}.mp3 {len(audio)} bytes")
(out / "clips.json").write_text(json.dumps(texts, ensure_ascii=False, indent=1))
