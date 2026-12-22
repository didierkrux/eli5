"""Elliot's natural voice. Reads {"id","parts":[{"text","lang"}]} lines, writes {"id","sampleRate","pcmBase64"} lines."""
import base64, json, os, sys
import numpy as np
from supertonic import TTS

DOWNLOAD = '--download' in sys.argv
if not DOWNLOAD:
    os.environ.setdefault('HF_HUB_OFFLINE', '1')
out = os.fdopen(os.dup(1), 'w', encoding='utf-8')
os.dup2(2, 1)  # keep library messages off the answer channel

STEPS = int(os.environ.get('ELLIOT_VOICE_STEPS') or 8)
tts = TTS(model='supertonic-3', auto_download=DOWNLOAD)
style = tts.get_voice_style(voice_name=os.environ.get('ELLIOT_VOICE') or 'M2')
RATE = tts.sample_rate


def trim(wave, keep=0.06):
    """The model pads every phrase with over half a second of silence at each end."""
    loud = np.flatnonzero(np.abs(wave) > 0.008)
    if not len(loud):
        return wave[:0]
    pad = int(RATE * keep)
    wave = wave[max(0, loud[0] - pad):loud[-1] + pad].copy()
    fade = min(pad // 2, len(wave) // 2)
    wave[:fade] *= np.linspace(0, 1, fade)
    wave[len(wave) - fade:] *= np.linspace(1, 0, fade)
    return wave


def speak(parts):
    clips = []
    for part in parts:
        wave, _ = tts.synthesize(part['text'], voice_style=style, lang=part['lang'], total_steps=STEPS, speed=1.0)
        if clips:
            clips.append(np.zeros(int(RATE * 0.14), dtype=np.float32))
        clips.append(trim(np.asarray(wave, dtype=np.float32).squeeze()))
    wave = np.concatenate(clips)
    peak = float(np.abs(wave).max()) if len(wave) else 0
    if peak > 0:
        wave = wave * min(0.9 / peak, 4)
    return (wave * 32767).astype('<i2').tobytes()


speak([{'text': 'Bonjour !', 'lang': 'fr'}])
if DOWNLOAD:
    sys.exit(0)
print(json.dumps({'ready': True}), file=out, flush=True)
for line in sys.stdin:
    job = {}
    try:
        job = json.loads(line)
        answer = {'id': job['id'], 'sampleRate': RATE, 'pcmBase64': base64.b64encode(speak(job['parts'])).decode()}
    except Exception as error:
        answer = {'id': job.get('id'), 'error': str(error)[:200]}
    print(json.dumps(answer), file=out, flush=True)
