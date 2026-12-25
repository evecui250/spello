// Backs the Photo page (app/photo/page.tsx): a learner's own photo -> 3–5
// German words for what's in it, plus one sentence describing the scene.
// Ported from Yutong's personal Huayu app (same prompt and word fields), but
// on OpenAI like every other function here: Huayu ran on a personal Claude
// subscription, which can't serve other people.
//
// The photo is only passed through to OpenAI — it is never stored on the
// server. The client shrinks it first (lib/photoAlbum.ts) and keeps its own
// copy on the device for the gallery.
//
// Words come back in the same shape as lookup-word's, so the client can
// corpus-match them (lib/bookImport.ts's corpusLookup) and add them to
// My dictionary exactly like a looked-up word. Same auth / daily-cap /
// ai_usage skeleton as lookup-word, plus a much smaller per-day photo cap:
// an image call costs several times a text call.

const OPENAI_API_KEY = Deno.env.get('OPENAI_API_KEY');
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const MODEL = 'gpt-4o-mini';

const DAILY_AI_CALL_LIMIT = 1000;
const DAILY_AI_CALL_LIMIT_ANONYMOUS = 300;
const DAILY_PHOTO_LIMIT = 20;
const DAILY_PHOTO_LIMIT_ANONYMOUS = 5;

// The client sends a ~1024px JPEG (well under 400 KB as base64). Anything
// much larger is a bug or abuse.
const MAX_IMAGE_CHARS = 1_500_000;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface RequestBody {
  // base64 JPEG, without the "data:" prefix
  image: string;
  level: string;
}

const TYPES = ['noun', 'verb', 'adjective', 'adverb', 'phrase'];

// Same list as lookup-word's CATEGORIES (see its comment for why matching a
// real corpus category matters for MCQ distractors).
const CATEGORIES = [
  'Alltag', 'Arbeit', 'Behörde', 'Bildung', 'Einkaufen', 'Essen', 'Familie', 'Finanzen', 'Freizeit',
  'Gefühle', 'Gesellschaft', 'Gesundheit', 'Kommunikation', 'Kultur', 'Länder', 'Medien', 'Natur',
  'Person', 'Politik', 'Reisen', 'Soziales', 'Sprache', 'Technik', 'Umwelt', 'Verkehr', 'Wohnen',
  'Zahlen', 'Zeit',
];

// Must contain the literal word "JSON" (OpenAI rejects json_object
// requests otherwise). Kept close to Huayu's prompt, which was tuned on
// real photos; field names follow lib/words.ts's Word.
function prompt(level: string): string {
  return (
    'You are the engine of a feature that teaches German through the learner\'s own photos. ' +
    `The learner's German level is CEFR ${level}. ` +
    '1. If the photo shows nothing you can name (blank, too dark, too blurry), respond {"found": false}. ' +
    '2. Otherwise pick 3-5 German words for the most prominent objects, actions or qualities visible in ' +
    `the photo. Prefer words around level ${level}; one easier or harder word is fine if it is clearly ` +
    'the best fit. Mix parts of speech when natural (e.g. nouns plus one verb or adjective). Never name ' +
    'a person, brand or place by its proper name. ' +
    '3. For each word give x,y = the normalized center of the thing it names (0..1, origin top-left), ' +
    'so a dot can be placed on it. ' +
    `4. Write ONE natural German sentence at level ${level} that describes the scene and uses as many ` +
    'of the words as possible, with its English and Simplified Chinese translation, and ONE short line ' +
    '(max ~15 words, in English) on its key grammar structure, e.g. "Inversion: place phrase first, ' +
    'verb second; zwischen + Dativ." ' +
    '5. Give a short poetic German title (2-5 words). ' +
    'Use correct German orthography (ä, ö, ü, ß). Respond with exactly this JSON: ' +
    '{"found": true, "title": "...", "words": [{"de": "dictionary form WITHOUT the article; verbs in ' +
    'the infinitive, separable/reflexive as e.g. \\"sich spiegeln\\"", "article": "der/die/das, nouns ' +
    'only", "plural": "plural form without article, nouns only, omit if none", "type": ' +
    `"${TYPES.join('|')}", "thirdPerson": "er/sie/es present, verbs only, separable prefix split off ` +
    'e.g. \\"steht auf\\"", "pastTense": "Präteritum er/sie/es form, verbs only", "perfectTense": ' +
    '"hat/ist + past participle, verbs only", "en": "short English gloss", "zh": "short Simplified ' +
    'Chinese gloss", "category": the closest of exactly these strings, omit if none fits: ' +
    `${CATEGORIES.join(', ')}, "x": 0.5, "y": 0.5}], "sentence": {"de": "...", "en": "...", "zh": ` +
    '"...", "grammar": "..."}}. Omit any field that does not apply.'
  );
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: CORS_HEADERS });
  }

  try {
    const { createClient } = await import('jsr:@supabase/supabase-js@2');
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    let userId: string | null = null;
    const authHeader = req.headers.get('Authorization');
    if (authHeader) {
      const callerClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: userData } = await callerClient.auth.getUser();
      userId = userData.user?.id ?? null;
    }
    const forwardedFor = req.headers.get('x-forwarded-for');
    const ip = forwardedFor ? forwardedFor.split(',')[0].trim() : null;
    if (!userId && !ip) {
      return json({ error: 'Could not identify caller' }, 400);
    }

    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);
    const countToday = (kind?: string) => {
      let q = supabase
        .from('ai_usage')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', todayStart.toISOString());
      q = userId ? q.eq('user_id', userId) : q.eq('ip_address', ip);
      return kind ? q.eq('kind', kind) : q;
    };
    const [{ count: callsToday, error: e1 }, { count: photosToday, error: e2 }] =
      await Promise.all([countToday(), countToday('photo')]);
    if (!e1 && (callsToday ?? 0) >= (userId ? DAILY_AI_CALL_LIMIT : DAILY_AI_CALL_LIMIT_ANONYMOUS)) {
      return json({ limitReached: true });
    }
    if (!e2 && (photosToday ?? 0) >= (userId ? DAILY_PHOTO_LIMIT : DAILY_PHOTO_LIMIT_ANONYMOUS)) {
      return json({ limitReached: true });
    }

    const body = (await req.json()) as RequestBody;
    const image = typeof body.image === 'string' ? body.image : '';
    if (!image) return json({ error: 'Missing image' }, 400);
    if (image.length > MAX_IMAGE_CHARS) return json({ error: 'Image too large' }, 400);
    const level = /^(A1|A2|B1|B2|C1|C2)$/.test(body.level) ? body.level : 'A2';

    const completion = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: prompt(level) },
          {
            role: 'user',
            content: [
              // 'high' so the x,y dots land on the right object; at ~1024px
              // that's still only a fraction of a cent on gpt-4o-mini.
              { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${image}`, detail: 'high' } },
            ],
          },
        ],
        temperature: 0.3,
        max_tokens: 1200,
      }),
    });

    if (!completion.ok) {
      const errText = await completion.text();
      console.error('OpenAI error:', errText);
      return json({ error: 'AI photo analysis failed' }, 502);
    }

    const result = await completion.json();
    const raw: string = result.choices?.[0]?.message?.content ?? '{}';
    // deno-lint-ignore no-explicit-any
    let parsed: any = {};
    try {
      parsed = JSON.parse(raw);
    } catch {
      // leave parsed empty — caught below
    }
    const usage = result.usage ?? {};
    await supabase.from('ai_usage').insert({
      user_id: userId,
      ip_address: ip,
      word_id: 'photo_vocabulary', // NOT NULL column — fixed tag like lookup-word's
      kind: 'photo',
      level,
      model: MODEL,
      input_tokens: usage.prompt_tokens ?? 0,
      output_tokens: usage.completion_tokens ?? 0,
    });

    if (parsed.found === false) return json({ found: false });

    const clamp01 = (v: unknown) => Math.min(Math.max(Number(v) || 0.5, 0), 1);
    const words = (Array.isArray(parsed.words) ? parsed.words : [])
      // deno-lint-ignore no-explicit-any
      .filter((e: any) => e && typeof e.de === 'string' && e.de.trim() && TYPES.includes(e.type) && e.en && e.zh)
      .slice(0, 5)
      // deno-lint-ignore no-explicit-any
      .map((e: any) => {
        // The model sometimes writes the article into "de" itself ("die
        // Tür") — the app keeps it separate (see lookup-word).
        const m = String(e.de).trim().match(/^(der|die|das)\s+(.+)$/i);
        const article = String(e.article || (m ? m[1] : '')).toLowerCase();
        return {
          de: m ? m[2] : String(e.de).trim(),
          article: e.type === 'noun' && ['der', 'die', 'das'].includes(article) ? article : undefined,
          plural: typeof e.plural === 'string' && e.plural.trim() ? e.plural.trim().replace(/^die\s+/i, '') : undefined,
          type: e.type,
          thirdPerson: e.thirdPerson || undefined,
          pastTense: e.pastTense || undefined,
          perfectTense: e.perfectTense || undefined,
          category: e.category && CATEGORIES.includes(e.category) ? e.category : undefined,
          en: String(e.en),
          zh: String(e.zh),
          x: clamp01(e.x),
          y: clamp01(e.y),
        };
      });
    const s = parsed.sentence ?? {};
    if (words.length === 0 || typeof s.de !== 'string' || !s.de.trim()) {
      console.error('Malformed AI response:', raw);
      return json({ error: 'AI returned an unexpected format' }, 502);
    }

    return json({
      found: true,
      title: typeof parsed.title === 'string' ? parsed.title.trim().slice(0, 80) : '',
      words,
      sentence: {
        de: s.de.trim(),
        en: typeof s.en === 'string' ? s.en.trim() : '',
        zh: typeof s.zh === 'string' ? s.zh.trim() : '',
        grammar: typeof s.grammar === 'string' ? s.grammar.trim().slice(0, 200) : '',
      },
    });
  } catch (err) {
    console.error('photo-vocabulary error:', err);
    return json({ error: 'Unexpected error' }, 500);
  }
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}
