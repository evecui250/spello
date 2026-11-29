'use client';

import { Word, Level } from './words';
import { isCustomWordId, cefrLevelFor } from './storage';
import { supabase } from './supabase';

// Listening sentences for the 3rd review's final step (the round-4 card in
// DailySessionFlow): hear a short sentence, type the missing word. They're
// made on demand by the listening-sentence Edge Function and shared by all
// learners; here they're fetched in the background as the session starts
// (prefetchListening) so the card never waits, and cached on the device.
// A word without one (not ready, failed, or no verified recording) keeps
// the single-word listening step.

export interface ListeningSentence {
  key: string;
  sentence: string; // full German sentence
  answer: string;   // the word as it appears in it
  hintEn: string;
  hintZh: string;
  audioUrl: string;
}

const CACHE_KEY = 'wb2_listening_cache';
const CACHE_MAX = 300;
const mem = new Map<string, ListeningSentence>();
const pending = new Map<string, Promise<ListeningSentence | null>>();

// Shared per word: a corpus word by its id (a book's copy of a corpus word
// by the original's), a learner-added word by its spelling and type.
export function listeningKey(w: Word): string {
  if (!isCustomWordId(w.id)) return w.id;
  if (w.sourceId) return w.sourceId;
  return `custom:${w.de.toLowerCase()}|${w.type}`;
}

function readCache(): Record<string, ListeningSentence> {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
  } catch {
    return {};
  }
}

function writeCache(entry: ListeningSentence | null, removeKey?: string): void {
  try {
    const all = readCache();
    if (removeKey) delete all[removeKey];
    if (entry) all[entry.key] = entry;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - CACHE_MAX))) delete all[k];
    localStorage.setItem(CACHE_KEY, JSON.stringify(all));
  } catch {
    // Storage full/blocked — it's just fetched again next time.
  }
}

// Already on this device — what the card checks as it loads.
export function cachedListening(w: Word): ListeningSentence | null {
  const k = listeningKey(w);
  return mem.get(k) ?? readCache()[k] ?? null;
}

export function fetchListening(w: Word, level: Level): Promise<ListeningSentence | null> {
  const k = listeningKey(w);
  const have = cachedListening(w);
  if (have) return Promise.resolve(have);
  const inFlight = pending.get(k);
  if (inFlight) return inFlight;
  const p = (async () => {
    try {
      const { data, error } = await supabase.functions.invoke<Partial<ListeningSentence> & { limitReached?: boolean }>('listening-sentence', {
        body: {
          action: 'get', key: k, level: cefrLevelFor(level),
          word: { de: w.de, en: w.en, type: w.type, article: w.article, thirdPerson: w.thirdPerson, pastTense: w.pastTense, perfectTense: w.perfectTense },
        },
      });
      if (error || !data?.sentence || !data.answer || !data.audioUrl) return null;
      const entry: ListeningSentence = {
        key: k, sentence: data.sentence, answer: data.answer, hintEn: data.hintEn ?? '', hintZh: data.hintZh ?? '', audioUrl: data.audioUrl,
      };
      mem.set(k, entry);
      writeCache(entry);
      return entry;
    } catch {
      return null;
    } finally {
      pending.delete(k);
    }
  })();
  pending.set(k, p);
  return p;
}

// Two at a time, in the background, as the day's session starts.
export function prefetchListening(words: Word[], level: Level): void {
  const queue = words.filter(w => !cachedListening(w));
  const worker = async () => {
    while (queue.length > 0) await fetchListening(queue.shift()!, level);
  };
  void Promise.all([worker(), worker()]);
}

// "Report this sentence": the next learner to need it gets a new one.
export async function reportListening(s: ListeningSentence): Promise<void> {
  mem.delete(s.key);
  writeCache(null, s.key);
  try {
    await supabase.functions.invoke('listening-sentence', { body: { action: 'report', key: s.key } });
  } catch {
    // best-effort
  }
}

// The sentence split around the word (as a whole word, the same match the
// server used), for showing the gap.
export function splitAtAnswer(s: ListeningSentence): [string, string] {
  const esc = s.answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(^|[^\\p{L}])${esc}(?=$|[^\\p{L}])`, 'u').exec(s.sentence);
  if (!m) return [s.sentence, ''];
  const at = m.index + m[1].length;
  return [s.sentence.slice(0, at), s.sentence.slice(at + s.answer.length)];
}
