#!/usr/bin/env python3
"""Article ("der/die/das") memory images — a TEST batch for the owner to
judge the idea before anything goes into the app.

Each article has one recurring character whose own noun has that gender,
in one fixed colour, so "der Tisch" is remembered as the dachshund at the
table:
    der Dackel     (dachshund, blue)  — reference public/pet_dachshund_full.png
    die Katze      (tabby cat, red)   — reference public/pet_cat_full.png
    das Kaninchen  (rabbit, green)    — reference public/congrats_rabbit.png
The character wears a collar in its colour and sits on a soft circle of
that colour. These images are separate from the word images used while
learning (public/images/words/) and would only be shown where articles
are practised.

Usage (OPENAI_API_KEY from the environment or .env.local):
    python3 scripts/generate-article-images.py
Writes PNGs to scripts/review/article-images/ (gitignored).
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO_ROOT, 'scripts', 'review', 'article-images')
MODEL = 'gpt-image-2'

CHARACTERS = {
    'der': {'ref': 'public/pet_dachshund_full.png', 'who': 'the long-haired brown-and-tan dachshund puppy',
            'color': 'blue', 'hex': '#3B82C4'},
    'die': {'ref': 'public/pet_cat_full.png', 'who': 'the brown tabby kitten with a white chest',
            'color': 'red', 'hex': '#D9534F'},
    'das': {'ref': 'public/congrats_rabbit.png', 'who': 'the small brown rabbit with a white chest (only the rabbit — none of the meadow, text or card from the reference)',
            'color': 'green', 'hex': '#4CAF6A'},
}

TEST_NOUNS = [
    ('der', 'Tisch', 'sitting happily at a small wooden table'),
    ('der', 'Apfel', 'holding a big shiny red apple in its front paws'),
    ('der', 'Stuhl', 'sitting proudly on a simple wooden chair'),
    ('die', 'Lampe', 'playfully batting at a small table lamp that is switched on'),
    ('die', 'Tasse', 'sipping from a cup of tea held in its paws'),
    ('die', 'Tür', 'peeking curiously around a half-open wooden door'),
    ('das', 'Buch', 'reading an open book held in its front paws'),
    ('das', 'Fenster', 'looking out of a small open window with curtains'),
    ('das', 'Brot', 'nibbling a loaf of bread'),
]

PROMPT = (
    "Draw {who} from the reference image — keep it recognisably the same character: same species, "
    "fur colours and markings, face, proportions and soft storybook illustration style. It is {action}. "
    "It wears a plain {color} collar. Behind it is a single soft, flat {color} circle ({hex}) as a backdrop. "
    "The {noun_en} must be large, clear and instantly recognisable. Nothing else in the picture: no text, "
    "no letters, no room, no scenery; transparent background outside the circle. The whole scene fits "
    "inside the frame with margin on all sides. Wholesome, friendly, for a language-learning app."
)

NOUN_EN = {'Tisch': 'table', 'Apfel': 'apple', 'Stuhl': 'chair', 'Lampe': 'lamp', 'Tasse': 'cup',
           'Tür': 'door', 'Buch': 'book', 'Fenster': 'window', 'Brot': 'bread'}


def load_key():
    key = os.environ.get('OPENAI_API_KEY')
    env_path = os.path.join(REPO_ROOT, '.env.local')
    if not key and os.path.exists(env_path):
        for line in open(env_path, encoding='utf-8'):
            if line.strip().startswith('OPENAI_API_KEY='):
                key = line.split('=', 1)[1].strip().strip('"\'')
    if not key:
        sys.exit('Set OPENAI_API_KEY in the environment or in .env.local first.')
    return key


def multipart(fields, files):
    boundary = uuid.uuid4().hex
    out = b''
    for k, v in fields.items():
        out += f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
    for k, (name, data, mime) in files.items():
        out += f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\nContent-Type: {mime}\r\n\r\n'.encode()
        out += data + b'\r\n'
    out += f'--{boundary}--\r\n'.encode()
    return out, f'multipart/form-data; boundary={boundary}'


def generate(key, article, noun, action):
    path = os.path.join(OUT_DIR, f'{article}_{noun}.png')
    if os.path.exists(path):
        return f'{article} {noun}: already there'
    c = CHARACTERS[article]
    prompt = PROMPT.format(who=c['who'], action=action, color=c['color'], hex=c['hex'], noun_en=NOUN_EN[noun])
    ref = open(os.path.join(REPO_ROOT, c['ref']), 'rb').read()
    fields = {'model': MODEL, 'prompt': prompt, 'size': '1024x1024', 'quality': 'medium', 'background': 'transparent'}
    for attempt in range(2):
        body, ctype = multipart(fields, {'image[]': (os.path.basename(c['ref']), ref, 'image/png')})
        req = urllib.request.Request('https://api.openai.com/v1/images/edits', data=body,
                                     headers={'Content-Type': ctype, 'Authorization': f'Bearer {key}'})
        try:
            with urllib.request.urlopen(req, timeout=300) as resp:
                result = json.loads(resp.read())
            break
        except urllib.error.HTTPError as e:
            text = e.read().decode(errors='replace')
            # Not every image model takes a transparent background — retry without.
            if attempt == 0 and 'background' in text:
                fields.pop('background')
                continue
            return f'{article} {noun}: HTTP {e.code} {text[:300]}'
        except OSError as e:  # dropped connection etc. — one more try
            if attempt == 0:
                continue
            return f'{article} {noun}: {e}'
    open(path, 'wb').write(base64.b64decode(result['data'][0]['b64_json']))
    return f'{article} {noun}: ok'


def main():
    key = load_key()
    os.makedirs(OUT_DIR, exist_ok=True)
    with ThreadPoolExecutor(3) as pool:
        for line in pool.map(lambda t: generate(key, *t), TEST_NOUNS):
            print(line)


if __name__ == '__main__':
    main()
