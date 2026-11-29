// Listening sentences for the 3rd review (components/DailySessionFlow's
// round-4 card, lib/listening.ts): a short German sentence using the word,
// read aloud, with the word blanked for the learner to type.
//
// Made on demand and shared (owner call, 2026-11-29): the first learner who
// needs a word's sentence triggers it, it's stored in listening_sentences
// and the custom-word-audio bucket, and everyone after gets the stored
// copy for free. Nothing is made for words nobody reaches.
//
// Each new sentence is checked twice before it's stored: an independent
// model must fill the gap with the same word, and the recording is played
// back through speech recognition. A learner's "report" marks it, and the
// next request makes a fresh one (the old one is kept in `previous`).
//
// action 'get':    {key, word, level} -> {sentence, answer, hintEn, hintZh, audioUrl}
// action 'report': {key} -> {ok}

import { trimAndLevel, wavFile } from '../_shared/audio.ts';

const OPENAI_API_KEY = Deno.env.get('OPENAI_API_KEY');
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const WRITE_MODEL = 'gpt-5.6-luna';
const CHECK_MODEL = 'gpt-4o-mini';
const TTS_MODEL = 'gpt-4o-mini-tts';
const STT_MODEL = 'gpt-4o-mini-transcribe';
const VOICE = 'nova';
const BUCKET = 'custom-word-audio';

const DAILY_AI_CALL_LIMIT = 1000;
const DAILY_AI_CALL_LIMIT_ANONYMOUS = 300;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SENTENCE_VOICE = (
  'Speak in clear, authentic Standard High German (Hochdeutsch) as a native speaker, at a natural ' +
  'but unhurried pace for a language learner, with normal sentence melody. Never English-influenced ' +
  'pronunciation. No pause before or after the sentence.'
);

interface WordInput {
  de: string; en: string; type: string; article?: string;
  thirdPerson?: string; pastTense?: string; perfectTense?: string;
}

const WRITE_PROMPT = (w: WordInput, level: string) =>
  `Write ONE short, natural, everyday German sentence (5–12 words) for a CEFR ${level} learner that uses ` +
  `the word "${w.article ? w.article + ' ' : ''}${w.de}" (${w.type}, meaning "${w.en}"). Use only vocabulary a ` +
  `${level} learner knows. The word must appear exactly once, as ONE single word (for a separable verb choose ` +
  `a form where it isn't split, e.g. the infinitive after a modal verb, or the participle). It may be inflected. ` +
  'Respond as JSON: {"sentence": "the full sentence", "answer": "the target word exactly as it appears in the ' +
  'sentence", "en": "natural English translation", "zh": "natural Simplified Chinese translation"}.';

const CHECK_PROMPT =
  'A German listening exercise has a sentence with one gap "___", the English meaning of the whole sentence, ' +
  'and the dictionary form of the missing word. Write the exact form that fills the gap, and say whether the ' +
  'completed sentence is natural, correct German. Respond as JSON: {"answer": "...", "natural": true|false}.';

const norm = (s: string) => s.toLowerCase().replace(/ß/g, 'ss').replace(/[^a-zäöü0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

async function chat(model: string, system: string, user: string): Promise<{ json: Record<string, unknown>; usage: Record<string, number> }> {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENAI_API_KEY}` },
    body: JSON.stringify({ model, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  });
  if (!res.ok) throw new Error(`OpenAI ${model}: ${(await res.text()).slice(0, 200)}`);
  const out = await res.json();
  return { json: JSON.parse(out.choices?.[0]?.message?.content ?? '{}'), usage: out.usage ?? {} };
}

// The answer as a whole word in the sentence, exactly once.
function gapped(sentence: string, answer: string): string | null {
  const esc = answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^\\p{L}])${esc}(?=$|[^\\p{L}])`, 'gu');
  const hits = [...sentence.matchAll(re)];
  if (hits.length !== 1) return null;
  const at = hits[0].index! + hits[0][1].length;
  return sentence.slice(0, at) + '___' + sentence.slice(at + answer.length);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });
  try {
    const { createClient } = await import('jsr:@supabase/supabase-js@2');
    const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const body = await req.json();
    const key = typeof body.key === 'string' ? body.key.slice(0, 120) : '';
    if (!key) return json({ error: 'Missing key' }, 400);

    if (body.action === 'report') {
      const { data } = await db.from('listening_sentences').select('reports').eq('key', key).maybeSingle();
      if (data) await db.from('listening_sentences').update({ reports: (data.reports ?? 0) + 1 }).eq('key', key);
      return json({ ok: true });
    }

    // A stored, unreported sentence: free for everyone.
    const { data: row } = await db.from('listening_sentences').select('*').eq('key', key).maybeSingle();
    if (row && row.reports === 0) return json(toResponse(row));

    // --- Making a new one: counts against the caller's daily AI limit ---
    const w = body.word as WordInput;
    const level = typeof body.level === 'string' ? body.level : 'A1';
    if (!w?.de || !w?.en) return json({ error: 'Missing word' }, 400);

    let userId: string | null = null;
    const authHeader = req.headers.get('Authorization');
    if (authHeader) {
      const caller = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { global: { headers: { Authorization: authHeader } } });
      userId = (await caller.auth.getUser()).data.user?.id ?? null;
    }
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? null;
    if (!userId && !ip) return json({ error: 'Could not identify caller' }, 400);
    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);
    let q = db.from('ai_usage').select('id', { count: 'exact', head: true }).gte('created_at', todayStart.toISOString());
    q = userId ? q.eq('user_id', userId) : q.eq('ip_address', ip);
    const { count } = await q;
    if ((count ?? 0) >= (userId ? DAILY_AI_CALL_LIMIT : DAILY_AI_CALL_LIMIT_ANONYMOUS)) return json({ limitReached: true });

    const logUsage = (model: string, input: number, output: number) => db.from('ai_usage').insert({
      user_id: userId, ip_address: ip, word_id: key.slice(0, 64), level, kind: 'listening', model,
      input_tokens: input, output_tokens: output,
    });

    // 1. Write it, and have a second model fill the gap blind. Two tries.
    let made: { sentence: string; answer: string; en: string; zh: string; gap: string } | null = null;
    for (let attempt = 0; attempt < 2 && !made; attempt++) {
      const { json: s, usage } = await chat(WRITE_MODEL, WRITE_PROMPT(w, level), 'Write it.');
      await logUsage(WRITE_MODEL, usage.prompt_tokens ?? 0, usage.completion_tokens ?? 0);
      const sentence = String(s.sentence ?? '').trim();
      const answer = String(s.answer ?? '').trim();
      const gap = sentence && answer && !/\s/.test(answer) ? gapped(sentence, answer) : null;
      if (!gap || sentence.split(/\s+/).length > 16) continue;
      const { json: c, usage: cu } = await chat(CHECK_MODEL, CHECK_PROMPT,
        JSON.stringify({ sentence: gap, meaning: s.en, dictionaryForm: w.de }));
      await logUsage(CHECK_MODEL, cu.prompt_tokens ?? 0, cu.completion_tokens ?? 0);
      if (c.natural !== true || norm(String(c.answer ?? '')) !== norm(answer)) continue;
      made = { sentence, answer, en: String(s.en ?? ''), zh: String(s.zh ?? ''), gap };
    }
    if (!made) return json({ error: 'Could not make a sentence' }, 502);

    // 2. Record it, then play it back through speech recognition: the
    //    answer must be heard and most of the sentence recognised.
    let wav: Uint8Array | null = null;
    let verified = false;
    for (let attempt = 0; attempt < 2 && !verified; attempt++) {
      const tts = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENAI_API_KEY}` },
        body: JSON.stringify({ model: TTS_MODEL, voice: VOICE, input: made.sentence, instructions: SENTENCE_VOICE, response_format: 'pcm' }),
      });
      if (!tts.ok) break;
      const raw = new Uint8Array(await tts.arrayBuffer());
      wav = wavFile(trimAndLevel(new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 2))));
      await logUsage(TTS_MODEL, made.sentence.length, 0);
      const form = new FormData();
      form.append('file', new Blob([wav], { type: 'audio/wav' }), 'sentence.wav');
      form.append('model', STT_MODEL);
      form.append('language', 'de');
      const stt = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST', headers: { Authorization: `Bearer ${OPENAI_API_KEY}` }, body: form,
      });
      if (!stt.ok) break;
      const heard = await stt.json();
      await logUsage(STT_MODEL, heard.usage?.input_tokens ?? 0, heard.usage?.output_tokens ?? 0);
      const said = norm(made.sentence).split(' ');
      const got = new Set(norm(String(heard.text ?? '')).split(' '));
      verified = got.has(norm(made.answer)) && said.filter(x => got.has(x)).length / said.length >= 0.8;
    }

    let audioPath: string | null = null;
    if (wav) {
      const path = `listening-${crypto.randomUUID()}.wav`;
      const { error } = await db.storage.from(BUCKET).upload(path, wav, { contentType: 'audio/wav', upsert: true });
      if (!error) audioPath = path;
    }

    const stored = {
      key, word_de: w.de, level, sentence: made.sentence, answer: made.answer, hint_en: made.en, hint_zh: made.zh,
      audio_path: audioPath, audio_verified: verified, reports: 0, updated_at: new Date().toISOString(),
      previous: row ? [...(row.previous ?? []), { sentence: row.sentence, answer: row.answer, reports: row.reports }] : [],
    };
    await db.from('listening_sentences').upsert(stored, { onConflict: 'key' });
    return json(toResponse(stored));
  } catch (err) {
    console.error('listening-sentence error:', err);
    return json({ error: 'Unexpected error' }, 500);
  }
});

// deno-lint-ignore no-explicit-any
function toResponse(r: any) {
  return {
    sentence: r.sentence, answer: r.answer, hintEn: r.hint_en ?? '', hintZh: r.hint_zh ?? '',
    // Only a recording that passed the playback check is served; without
    // one the app keeps the single-word listening step for that word.
    audioUrl: r.audio_path && r.audio_verified ? `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${r.audio_path}` : null,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } });
}
