#!/usr/bin/env python3
"""Builds the item list for the planned "Präpositionen" game: words with a
governed preposition (Rektion) — "sich freuen auf + Akk.", "Angst vor + Dat."
— each with a fresh example sentence that has a gap for the preposition.

Sources (see the owner discussion of 2026-11-29 for why):
- Candidates come from Spello's own corpus (lib/words.ts), level by level.
- The pairing, case and a NEW sentence are written by the model (pass 1).
  Nothing is copied from published lists or grammar books.
- Pass 2 re-checks every item independently: the model sees only the gapped
  sentence, the hint and the four options, never the intended answer, and
  fills the gap itself. Any disagreement, or a second option that also
  fits, flags the item for human review.
- The Goethe-Zertifikat word lists (dtz_wortliste_*.pdf in the repo root,
  untracked, © Goethe-Institut) are used only as a level check: does the
  pairing occur in that level's (or a lower level's) list? Their sentences
  are never stored or shown.

Usage (key from the environment, or OPENAI_API_KEY=... in .env.local):
    python3 scripts/generate-preposition-exercises.py generate --levels A1 A2
    python3 scripts/generate-preposition-exercises.py audit
    python3 scripts/generate-preposition-exercises.py repair   # swap options that also fit, then audit again
    python3 scripts/generate-preposition-exercises.py a1-basics  # A1: time & place chunks instead
    python3 scripts/generate-preposition-exercises.py select --levels A1 A2  # top 30 / 60, in order
    python3 scripts/generate-preposition-exercises.py review   # writes the review files

Resumable: results are cached in scripts/.preposition-exercises-cache.json
(gitignored); re-running only fills in what's missing.
"""
import argparse
import csv
import json
import os
import random
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORDS_PATH = os.path.join(REPO_ROOT, 'lib', 'words.ts')
SCRIPTS = os.path.dirname(os.path.abspath(__file__))
CACHE_PATH = os.path.join(SCRIPTS, '.preposition-exercises-cache.json')
GOETHE_TEXT_PATH = os.path.join(SCRIPTS, '.goethe-wordlist-text.json')
REVIEW_DIR = os.path.join(SCRIPTS, 'review')

MODEL = 'gpt-5.6-sol'
BATCH_SIZE = 15
MAX_WORKERS = 4
RELEVANT_TYPES = {'noun', 'verb', 'adjective'}
LEVEL_ORDER = ['A1', 'A2', 'B1', 'B2']
# Which Goethe list covers which level (A2 has no list of its own in the repo).
GOETHE_PDFS = {'A1': 'dtz_wortliste_A1.pdf', 'B1': 'dtz_wortliste_B1.pdf'}
PREPOSITIONS = {
    'an', 'auf', 'aus', 'bei', 'durch', 'für', 'gegen', 'in', 'mit', 'nach',
    'über', 'um', 'unter', 'von', 'vor', 'zu', 'zwischen',
}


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


ENTRY_RE = re.compile(
    r"\{\s*id:\s*'(?P<id>\w+)',\s*de:\s*'(?P<de>(?:[^'\\]|\\.)*)'"
    r"(?:,\s*article:\s*'(?P<article>[^']*)')?.*?"
    r"en:\s*'(?P<en>(?:[^'\\]|\\.)*)'.*?"
    r"type:\s*'(?P<type>\w+)'.*?"
    r"level:\s*'(?P<level>\w+)'"
)


def parse_words(levels):
    content = open(WORDS_PATH, encoding='utf-8').read()
    words = []
    for line in content.split('\n'):
        m = ENTRY_RE.search(line)
        if not m or m.group('type') not in RELEVANT_TYPES or m.group('level') not in levels:
            continue
        words.append({
            'id': m.group('id'), 'de': m.group('de').replace("\\'", "'"),
            'article': m.group('article'), 'en': m.group('en').replace("\\'", "'"),
            'type': m.group('type'), 'level': m.group('level'),
        })
    return words


def load_cache():
    if os.path.exists(CACHE_PATH):
        return json.load(open(CACHE_PATH, encoding='utf-8'))
    return {'generated': {}, 'audited': {}}


def save_cache(cache):
    tmp = CACHE_PATH + '.tmp'
    json.dump(cache, open(tmp, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    os.replace(tmp, CACHE_PATH)


def call_openai(key, system, user, schema_name, schema):
    body = {
        'model': MODEL,
        'messages': [{'role': 'system', 'content': system}, {'role': 'user', 'content': user}],
        'response_format': {'type': 'json_schema', 'json_schema': {'name': schema_name, 'strict': True, 'schema': schema}},
        'reasoning_effort': 'medium',
    }
    for attempt, max_tokens in enumerate((6000, 12000, 16000)):
        body['max_completion_tokens'] = max_tokens
        req = urllib.request.Request(
            'https://api.openai.com/v1/chat/completions', data=json.dumps(body).encode(),
            headers={'Content-Type': 'application/json', 'Authorization': f'Bearer {key}'},
        )
        for retry in range(6):
            try:
                with urllib.request.urlopen(req, timeout=180) as resp:
                    result = json.loads(resp.read())
                break
            except urllib.error.HTTPError as e:
                text = e.read().decode(errors='replace')
                if e.code == 429 and 'insufficient_quota' not in text and retry < 5:
                    time.sleep(min(2 ** (retry + 1), 30))
                    continue
                raise RuntimeError(f'HTTP {e.code}: {text[:300]}')
        raw = result['choices'][0]['message'].get('content')
        if raw:
            return json.loads(raw), result.get('usage', {})
    raise RuntimeError('empty response even at the largest token budget')


# --- Pass 1: generate -------------------------------------------------------

ITEM_SCHEMA = {
    'type': 'object', 'additionalProperties': False,
    'required': ['id', 'rule', 'preposition', 'case', 'meaning_en', 'sentence', 'hint_en', 'hint_zh', 'also_valid', 'distractors'],
    'properties': {
        'id': {'type': 'string'},
        'rule': {'type': 'string'},
        'preposition': {'type': 'string'},
        'case': {'type': 'string', 'enum': ['Akk', 'Dat', 'none']},
        'meaning_en': {'type': 'string'},
        'sentence': {'type': 'string'},
        'hint_en': {'type': 'string'},
        'hint_zh': {'type': 'string'},
        'also_valid': {'type': 'array', 'items': {'type': 'string'}},
        'distractors': {'type': 'array', 'items': {'type': 'string'}},
    },
}
GEN_SCHEMA = {
    'type': 'object', 'additionalProperties': False, 'required': ['items'],
    'properties': {'items': {'type': 'array', 'items': ITEM_SCHEMA}},
}

GEN_PROMPT = """You are a careful German teacher building exercises for a vocabulary app.
You get a JSON list of German words (id, de, type, article, English gloss) from CEFR level {level}.

For each word, decide whether it has a GOVERNED preposition (Rektion) that learners must memorise
with it: a verb ("warten auf", "sich freuen auf", "denken an"), an adjective ("stolz auf",
"zufrieden mit") or a noun ("Angst vor", "Interesse an"). Location idioms ("am Bahnhof") do NOT
count, and neither do verbs that take a plain accusative/dative object with no preposition. Most
words have none: return items only for real, common pairings a {level} learner meets. If a word has
two common pairings with different meanings (sich freuen auf / über), you may return one item for
each. Return nothing for the other words.

For each item:
- id: the word's id.
- rule: the pairing as a learner would memorise it, e.g. "sich freuen auf + Akk.", "Angst vor + Dat.".
- preposition: just the preposition, lowercase ("auf").
- case: "Akk" or "Dat" — the case the preposition governs in this pairing.
- meaning_en: a few English words for what the pairing means ("to look forward to").
- sentence: ONE new, natural, everyday German sentence (max 12 words) using the pairing, with
  exactly "___" where the preposition goes. Use only vocabulary a {level} learner knows.
  The preposition must not contract with the article (no am/im/zum/zur/vom/beim/ins/ans) — and
  don't write the stiff uncontracted form either ("bei dem Arzt", "zu dem Kurs", "von dem Lehrer",
  "zu der Familie", "an dem Wetter", "in das Kino"): after bei/von/zu/an/in use an indefinite or
  possessive article (einem, meinem, deiner…), a pronoun, or a plural instead. The word right after the gap must make the case visible
  (an article or pronoun such as den/dem/einen/einem/der/die/mich/mir/dich/dir/ihn/ihm/uns/euch),
  never a bare plural, a name or a da-/wo-compound.
- hint_en / hint_zh: the whole sentence translated into natural English / Simplified Chinese.
- also_valid: other prepositions this SAME word also commonly takes (e.g. "über" for "sich freuen
  auf"), so the game never offers them as wrong answers. Empty array if none.
- distractors: exactly 3 prepositions (from: an, auf, aus, bei, für, gegen, in, mit, nach, über,
  um, von, vor, zu) that learners plausibly confuse with the answer but that are WRONG in this
  sentence. Never the answer, never anything in also_valid.

Respond as JSON: {{"items": [...]}}."""


def generate(key, levels):
    cache = load_cache()
    words = [w for w in parse_words(levels) if w['id'] not in cache['generated']]
    print(f'{len(words)} words to check')
    batches = [words[i:i + BATCH_SIZE] for i in range(0, len(words), BATCH_SIZE)]

    def run(batch):
        level = batch[0]['level']
        payload = [{k: w[k] for k in ('id', 'de', 'type', 'article', 'en') if w[k]} for w in batch]
        out, usage = call_openai(key, GEN_PROMPT.format(level=level), json.dumps(payload, ensure_ascii=False), 'items', GEN_SCHEMA)
        return batch, out['items'], usage

    totals = {'in': 0, 'out': 0}
    with ThreadPoolExecutor(MAX_WORKERS) as pool:
        futures = [pool.submit(run, b) for b in batches]
        for n, f in enumerate(as_completed(futures), 1):
            try:
                batch, items, usage = f.result()
            except Exception as e:
                print(f'  batch failed (will retry on re-run): {e}')
                continue
            by_word = {w['id']: [] for w in batch}
            for it in items:
                if it['id'] in by_word and valid_item(it):
                    by_word[it['id']].append(it)
            for w in batch:
                cache['generated'][w['id']] = {'word': w, 'items': by_word[w['id']]}
            totals['in'] += usage.get('prompt_tokens', 0)
            totals['out'] += usage.get('completion_tokens', 0)
            save_cache(cache)
            print(f'  {n}/{len(batches)} batches, {sum(len(v["items"]) for v in cache["generated"].values())} items so far')
    print(f'tokens: {totals}')


# Mechanical checks on top of the prompt — anything failing is dropped.
# Preposition + definite article pairs German merges (beim, zum, zur, vom,
# am, im, ins, ans): the full form in a sentence sounds stiff.
CONTRACTING = {('bei', 'dem'), ('von', 'dem'), ('zu', 'dem'), ('zu', 'der'), ('in', 'dem'),
               ('an', 'dem'), ('in', 'das'), ('an', 'das')}


def stiff_uncontracted(it):
    m = re.search(r'___ (\w+)', it['sentence'])
    return bool(m) and (it['preposition'].strip().lower(), m.group(1).lower()) in CONTRACTING


def valid_item(it):
    p = it['preposition'].strip().lower()
    if p not in PREPOSITIONS or it['sentence'].count('___') != 1 or stiff_uncontracted(it):
        return False
    if len(set(d.lower() for d in it['distractors'])) != 3 or p in [d.lower() for d in it['distractors']]:
        return False
    if any(d.lower() in [a.lower() for a in it['also_valid']] for d in it['distractors']):
        return False
    return len(it['sentence'].split()) <= 16


# --- Pass 2: independent audit ---------------------------------------------

AUDIT_SCHEMA = {
    'type': 'object', 'additionalProperties': False, 'required': ['results'],
    'properties': {'results': {'type': 'array', 'items': {
        'type': 'object', 'additionalProperties': False,
        'required': ['key', 'answer', 'case', 'other_fitting', 'natural', 'note'],
        'properties': {
            'key': {'type': 'string'},
            'answer': {'type': 'string'},
            'case': {'type': 'string', 'enum': ['Akk', 'Dat', 'none']},
            'other_fitting': {'type': 'array', 'items': {'type': 'string'}},
            'natural': {'type': 'boolean'},
            'note': {'type': 'string'},
        },
    }}},
}

AUDIT_PROMPT = """You are checking German grammar exercises. Each has a sentence with one gap "___",
its English meaning, and several options. For each:
- answer: the option that correctly and naturally fills the gap with that meaning.
- case: the case that preposition governs in this sentence ("Akk" or "Dat"; "none" if the option is a
  fused form like am/im/zum whose case isn't being asked).
- other_fitting: any OTHER options that would also be grammatical and natural there (even with a
  slightly different meaning). Empty if none.
- natural: true if the completed sentence is natural, correct German a native speaker would say.
- note: a short reason when something is off, otherwise "".
Respond as JSON: {"results": [...]}, one per exercise, keeping each "key"."""


def audit(key):
    cache = load_cache()
    todo = []
    for wid, entry in cache['generated'].items():
        for i, it in enumerate(entry['items']):
            k = f'{wid}#{i}'
            if k not in cache['audited']:
                options = [it['preposition']] + it['distractors']
                random.Random(k).shuffle(options)
                todo.append({'key': k, 'sentence': it['sentence'], 'meaning': it['hint_en'], 'options': options})
    print(f'{len(todo)} items to audit')
    batches = [todo[i:i + BATCH_SIZE] for i in range(0, len(todo), BATCH_SIZE)]

    def run(batch):
        out, _ = call_openai(key, AUDIT_PROMPT, json.dumps(batch, ensure_ascii=False), 'audit', AUDIT_SCHEMA)
        return out['results']

    with ThreadPoolExecutor(MAX_WORKERS) as pool:
        for n, f in enumerate(as_completed([pool.submit(run, b) for b in batches]), 1):
            try:
                for r in f.result():
                    cache['audited'][r['key']] = r
            except Exception as e:
                print(f'  batch failed (will retry on re-run): {e}')
                continue
            save_cache(cache)
            print(f'  {n}/{len(batches)} batches')


# --- Repair: wrong options that turned out to fit too ----------------------
# Any option the checker found also fits the sentence becomes "also valid"
# for that item and is swapped for another commonly-confused preposition;
# the item is then checked again from scratch.

CONFUSABLES = ['an', 'auf', 'für', 'über', 'mit', 'von', 'zu', 'bei', 'nach', 'vor', 'in', 'um', 'aus', 'gegen']


def redo_stiff():
    cache = load_cache()
    redo = [wid for wid, e in cache['generated'].items() if any(stiff_uncontracted(it) for it in e['items'])]
    for wid in redo:
        n = len(cache['generated'][wid]['items'])
        del cache['generated'][wid]
        for i in range(n):
            cache['audited'].pop(f'{wid}#{i}', None)
    save_cache(cache)
    print(f'{len(redo)} words with stiff "bei dem"-style sentences cleared; run "generate" again')


def repair():
    cache = load_cache()
    fixed = 0
    for wid, entry in cache['generated'].items():
        for i, it in enumerate(entry['items']):
            k = f'{wid}#{i}'
            a = cache['audited'].get(k)
            if not a or not a['other_fitting'] or a['answer'].lower() != it['preposition'].lower():
                continue
            fitting = {o.lower() for o in a['other_fitting']}
            it['also_valid'] = sorted({*(x.lower() for x in it['also_valid']), *fitting})
            keep = [d for d in it['distractors'] if d.lower() not in fitting]
            source = sorted(CHUNK_ANSWERS) if it.get('kind') == 'chunk' else CONFUSABLES
            pool = [c for c in source if c != it['preposition'].lower() and c not in it['also_valid'] and c not in keep]
            random.Random(k).shuffle(pool)
            it['distractors'] = keep + pool[:3 - len(keep)]
            it['repairs'] = it.get('repairs', 0) + 1
            del cache['audited'][k]
            fixed += 1
    save_cache(cache)
    print(f'{fixed} items given new wrong options; run "audit" again to re-check them')


# --- A1: time and place chunks ----------------------------------------------
# A1 learners meet prepositions as fixed chunks of time and place ("am
# Montag", "um 8 Uhr", "im Januar", "mit dem Bus", "nach Hause"), not as
# verb pairings, so A1 gets its own set: the answer may be a fused form
# (am/im/zum…) and there's no case question.

A1_KEY = 'A1-basics'
CHUNK_ANSWERS = {'am', 'im', 'um', 'an', 'in', 'ins', 'zum', 'zur', 'nach', 'zu', 'mit', 'von', 'vom',
                 'bei', 'beim', 'seit', 'ab', 'bis', 'für', 'auf', 'vor', 'aus', 'über', 'ans'}

A1_PROMPT = """You are a careful German teacher building a beginner (CEFR A1) exercise set.
List the 40 most useful A1 preposition chunks, most common first: time (am Montag, am Morgen,
um 8 Uhr, im Januar, im Sommer, in der Nacht, seit, vor, ab…), place and direction (in der
Schule, zu Hause, nach Hause, zum Arzt, ins Kino, aus Deutschland, bei meiner Oma…), transport
(mit dem Bus) and a few everyday fixed phrases every beginner needs (warten auf, Danke für).
Each chunk is one item; don't repeat the same pattern twice (one item for "am + weekday").

For each item:
- id: a short slug ("am-wochentag").
- rule: what the learner should remember, e.g. "am + Wochentag (am Montag)", "um + Uhrzeit".
- preposition: the exact word that fills the gap, which may be a fused form (am, im, zum, ins…).
- case: "none".
- meaning_en: a few English words.
- sentence: ONE short, natural everyday sentence (max 10 words) with exactly "___" for that word,
  using only A1 vocabulary.
- hint_en / hint_zh: the whole sentence in natural English / Simplified Chinese.
- also_valid: other words that would also be correct in this exact sentence (ideally none —
  write the sentence so only one fits).
- distractors: exactly 3 words beginners really confuse here (e.g. an/in/um for "am Montag"),
  all WRONG in this sentence.
Respond as JSON: {"items": [...]}, in order from most to least useful."""


def valid_chunk(it):
    p = it['preposition'].strip().lower()
    ds = [d.strip().lower() for d in it['distractors']]
    return (p in CHUNK_ANSWERS and it['sentence'].count('___') == 1 and len(set(ds)) == 3 and p not in ds
            and not any(d in [a.lower() for a in it['also_valid']] for d in ds) and len(it['sentence'].split()) <= 14)


def a1_basics(key):
    cache = load_cache()
    out, usage = call_openai(key, A1_PROMPT, 'Make the list.', 'items', GEN_SCHEMA)
    items = []
    for rank, it in enumerate(out['items']):
        if valid_chunk(it):
            items.append({**it, 'id': A1_KEY, 'kind': 'chunk', 'rank': rank})
    old = cache['generated'].get(A1_KEY, {}).get('items', [])
    for i in range(len(old)):
        cache['audited'].pop(f'{A1_KEY}#{i}', None)
    cache['generated'][A1_KEY] = {
        'word': {'id': A1_KEY, 'de': '(time & place)', 'article': None, 'en': '', 'type': 'chunk', 'level': 'A1'},
        'items': items,
    }
    save_cache(cache)
    print(f'{len(items)} A1 chunk items kept of {len(out["items"])}; tokens {usage}')


# --- Selection: the most useful N per level, in teaching order -------------

PER_LEVEL = {'A1': 30, 'A2': 60, 'B1': 80, 'B2': 80}

RANK_SCHEMA = {
    'type': 'object', 'additionalProperties': False, 'required': ['order'],
    'properties': {'order': {'type': 'array', 'items': {'type': 'string'}}},
}

RANK_PROMPT = """You are a German teacher choosing which preposition exercises a CEFR {level} learner should
practise first. You get exercises (key, rule, sentence; "goethe": true if the pairing appears in
an official Goethe-Institut word list). Order ALL keys from most to least useful: how often a
learner at this level will need the pairing in everyday life, then exam relevance. Put last any
exercise whose sentence sounds stiff, regional or unnatural, or that repeats a pairing already
covered by another exercise. Respond as JSON: {{"order": [keys...]}}."""


def clean(cache, k, it):
    a = cache['audited'].get(k)
    return bool(a) and a['answer'].lower() == it['preposition'].lower() and not a['other_fitting'] and a['natural'] \
        and (it.get('kind') == 'chunk' or a['case'] == it['case'])


def select(key, levels):
    cache = load_cache()
    texts = goethe_text()
    cache.setdefault('selected', {})
    for level in levels:
        n = PER_LEVEL[level]
        if level == 'A1':
            items = [(f'{A1_KEY}#{i}', it) for i, it in enumerate(cache['generated'].get(A1_KEY, {}).get('items', []))]
            keys = [k for k, it in sorted(items, key=lambda x: x[1]['rank']) if clean(cache, k, it)]
        else:
            pool = []
            # Verb/adjective/noun pairings of this level's words AND the level
            # below: A1 practises time/place chunks instead, so the most
            # common pairings (warten auf, sich freuen auf — A1 words) are
            # first practised at A2.
            below = LEVEL_ORDER[max(0, LEVEL_ORDER.index(level) - 1)]
            for wid, e in cache['generated'].items():
                if e['word']['level'] not in (level, below) or wid == A1_KEY:
                    continue
                for i, it in enumerate(e['items']):
                    k = f'{wid}#{i}'
                    if clean(cache, k, it):
                        pool.append({'key': k, 'rule': it['rule'], 'sentence': it['sentence'],
                                     'goethe': bool(seen_in_goethe(texts, e['word'], it['preposition'], level))})
            out, _ = call_openai(key, RANK_PROMPT.format(level=level), json.dumps(pool, ensure_ascii=False), 'rank', RANK_SCHEMA)
            valid = {p['key'] for p in pool}
            keys = [k for k in dict.fromkeys(out['order']) if k in valid]
        cache['selected'][level] = keys[:n]
        print(f'{level}: {len(keys)} clean items -> kept {len(cache["selected"][level])}')
    save_cache(cache)


# --- Export: the approved selection -> lib/prepositions.ts ------------------

EXPORT_PATH = os.path.join(REPO_ROOT, 'lib', 'prepositions.ts')


def export():
    cache = load_cache()
    out = []
    seen_ids = set()
    for level in LEVEL_ORDER:
        for k in cache.get('selected', {}).get(level, []):
            wid, i = k.rsplit('#', 1)
            it = cache['generated'][wid]['items'][int(i)]
            chunk = it.get('kind') == 'chunk'
            # Stable across re-exports, so learners' progress keeps pointing
            # at the same item: the A1 chunk's slug, or word id + preposition.
            item_id = f"a1-{it['id'] if not chunk else slug(it['rule'])}" if chunk else f"{wid}-{it['preposition'].lower()}"
            n = 2
            base = item_id
            while item_id in seen_ids:
                item_id = f'{base}-{n}'
                n += 1
            seen_ids.add(item_id)
            out.append({
                'id': item_id, 'level': level, 'rule': it['rule'], 'answer': it['preposition'],
                'case': None if chunk else it['case'], 'sentence': it['sentence'],
                'hintEn': it['hint_en'], 'hintZh': it['hint_zh'], 'wrong': it['distractors'][:2],
                **({} if chunk else {'wordId': wid}),
            })
    body = ',\n'.join('  ' + json.dumps(x, ensure_ascii=False) for x in out)
    open(EXPORT_PATH, 'w', encoding='utf-8').write(
        "// Generated by scripts/generate-preposition-exercises.py (export) from the\n"
        "// owner-approved selection — edit the script's data and re-export rather\n"
        "// than hand-editing here. Items are in teaching order per level.\n\n"
        "import { CefrLevel } from './words';\n\n"
        "export interface PrepositionItem {\n"
        "  id: string;\n  level: CefrLevel;\n  rule: string;\n  answer: string;\n"
        "  case: 'Akk' | 'Dat' | null; // null: A1 time/place chunk, no case question\n"
        "  sentence: string; // exactly one ___ where the answer goes\n"
        "  hintEn: string;\n  hintZh: string;\n  wrong: string[]; // 2 checked-wrong options\n"
        "  wordId?: string;\n}\n\n"
        f"export const PREPOSITION_ITEMS: PrepositionItem[] = [\n{body},\n];\n")
    print(f'{len(out)} items -> lib/prepositions.ts')


def slug(text):
    return re.sub(r'[^a-z0-9]+', '-', text.lower().replace('ä', 'ae').replace('ö', 'oe').replace('ü', 'ue').replace('ß', 'ss')).strip('-')[:40]


# --- Level check against the Goethe lists (facts only) ---------------------

def goethe_text():
    if os.path.exists(GOETHE_TEXT_PATH):
        return json.load(open(GOETHE_TEXT_PATH, encoding='utf-8'))
    js = r"""
const fs = require('fs');
import('pdfjs-dist/legacy/build/pdf.mjs').then(async pdfjs => {
  const out = {};
  for (const [level, file] of Object.entries(JSON.parse(process.argv[1]))) {
    if (!fs.existsSync(file)) continue;
    const d = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)) }).promise;
    let t = '';
    for (let i = 1; i <= d.numPages; i++) {
      const c = await (await d.getPage(i)).getTextContent();
      t += c.items.map(x => x.str + (x.hasEOL ? '\n' : ' ')).join('');
    }
    out[level] = t.replace(/[ \t]+/g, ' ');
  }
  process.stdout.write(JSON.stringify(out));
});
"""
    res = subprocess.run(['node', '-e', js, json.dumps(GOETHE_PDFS)], cwd=REPO_ROOT, capture_output=True, text=True)
    data = json.loads(res.stdout or '{}')
    json.dump(data, open(GOETHE_TEXT_PATH, 'w', encoding='utf-8'))
    return data


def seen_in_goethe(texts, word, prep, level):
    stem = re.sub(r'^sich ', '', word['de']).split()[0].lower()[:5]
    for lv, text in texts.items():
        if LEVEL_ORDER.index(lv) > LEVEL_ORDER.index(level) + 1:
            continue
        for line in text.lower().split('\n'):
            if stem in line and re.search(rf'\b{re.escape(prep)}\b', line):
                return lv
    return ''


# --- Review files -----------------------------------------------------------

def review():
    cache = load_cache()
    texts = goethe_text()
    rows = []
    for wid, entry in cache['generated'].items():
        for i, it in enumerate(entry['items']):
            a = cache['audited'].get(f'{wid}#{i}')
            flags = []
            if not a:
                flags.append('not audited')
            else:
                if a['answer'].lower() != it['preposition'].lower():
                    flags.append(f"checker chose '{a['answer']}'")
                if it.get('kind') != 'chunk' and a['case'] != it['case']:
                    flags.append(f"checker says {a['case']}")
                if a['other_fitting']:
                    flags.append('also fits: ' + ', '.join(a['other_fitting']))
                if not a['natural']:
                    flags.append('unnatural: ' + a['note'])
            goethe = seen_in_goethe(texts, entry['word'], it['preposition'], entry['word']['level'])
            rows.append({
                'level': entry['word']['level'], 'word': entry['word']['de'], 'rule': it['rule'],
                'sentence': it['sentence'], 'hint_en': it['hint_en'], 'hint_zh': it['hint_zh'],
                'key': f'{wid}#{i}',
                'answer': it['preposition'] if it.get('kind') == 'chunk' else f"{it['preposition']} + {it['case']}",
                'wrong_options': ', '.join(it['distractors']),
                'also_valid': ', '.join(it['also_valid']), 'goethe_list': goethe, 'flags': '; '.join(flags),
            })
    rows.sort(key=lambda r: (LEVEL_ORDER.index(r['level']), r['word']))
    os.makedirs(REVIEW_DIR, exist_ok=True)
    path = os.path.join(REVIEW_DIR, 'preposition-exercises.csv')
    with open(path, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()) if rows else ['level'])
        w.writeheader()
        w.writerows(rows)
    # The chosen set per level, in teaching order, as the game will show it:
    # 3 options per card (the answer + the first 2 checked-wrong options).
    selected = cache.get('selected', {})
    by_key = {r['key']: r for r in rows}
    sel_rows = []
    for lv in LEVEL_ORDER:
        for pos, k in enumerate(selected.get(lv, []), 1):
            r = dict(by_key[k])
            r['level'] = lv  # the game level, which can be above the word's own
            r['order'] = pos
            r['wrong_options'] = ', '.join(r['wrong_options'].split(', ')[:2])
            sel_rows.append(r)
    if sel_rows:
        sel_path = os.path.join(REVIEW_DIR, 'preposition-exercises-selected.csv')
        with open(sel_path, 'w', encoding='utf-8-sig', newline='') as f:
            fields = ['level', 'order', 'rule', 'sentence', 'answer', 'wrong_options', 'hint_en', 'hint_zh', 'goethe_list']
            w = csv.DictWriter(f, fieldnames=fields, extrasaction='ignore')
            w.writeheader()
            w.writerows(sel_rows)
        print(f'selected: {len(sel_rows)} items -> {os.path.relpath(sel_path, REPO_ROOT)}')
    flagged = [r for r in rows if r['flags']]
    print(f'{len(rows)} items, {len(flagged)} flagged, '
          f"{sum(1 for r in rows if r['goethe_list'])} found in a Goethe list -> {os.path.relpath(path, REPO_ROOT)}")
    for lv in LEVEL_ORDER:
        n = sum(1 for r in rows if r['level'] == lv)
        if n:
            print(f'  {lv}: {n} items, {sum(1 for r in flagged if r["level"] == lv)} flagged')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('step', choices=['generate', 'a1-basics', 'audit', 'repair', 'redo-stiff', 'select', 'review', 'export'])
    ap.add_argument('--levels', nargs='+', default=['A1', 'A2'])
    args = ap.parse_args()
    if args.step == 'review':
        review()
        return
    if args.step == 'export':
        export()
        return
    if args.step == 'repair':
        repair()
        return
    if args.step == 'redo-stiff':
        redo_stiff()
        return
    key = load_key()
    if args.step == 'generate':
        generate(key, set(args.levels))
    elif args.step == 'a1-basics':
        a1_basics(key)
    elif args.step == 'select':
        select(key, args.levels)
    else:
        audit(key)


if __name__ == '__main__':
    main()
