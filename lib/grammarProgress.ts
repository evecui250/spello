'use client';

import { today } from './storage';

// Progress on grammar exercises that belong to the learner rather than to
// one book — the Präpositionen game's per-item record (by item id, see
// lib/prepositions.ts), the Plural game's per-noun record (lib/plurals.ts)
// and the past-tense step's per-verb stats (by word
// id, see lib/pastTense.ts). One account-wide localStorage key, synced as
// user_progress.grammar_progress and merged item by item (see
// mergeGrammarProgress), so practising on the phone counts on the web too.

export interface PrepositionRecord {
  days: string[]; // dates it was answered right first time in a round
  last: string;   // date it was last asked
}
export interface PastTenseStat { right: number; wrong: number; streak: number; last: string }

export interface GrammarProgress {
  prep: Record<string, PrepositionRecord>;
  // The Plural game, by word id — same record shape as prep.
  plural: Record<string, PrepositionRecord>;
  pastTense: Record<string, PastTenseStat>;
}

const KEY = 'wb2_grammar_progress';

function empty(): GrammarProgress {
  return { prep: {}, plural: {}, pastTense: {} };
}

export function getGrammarProgress(): GrammarProgress {
  if (typeof window === 'undefined') return empty();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    const g: GrammarProgress = { ...empty(), ...(raw ?? {}) };
    // Past-tense stats used to live per book (wb2_past_tense__<level>, on
    // this device only) — folded in once, then removed.
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith('wb2_past_tense__')) continue;
      const old = JSON.parse(localStorage.getItem(k) || '{}') as Record<string, PastTenseStat>;
      g.pastTense = mergePastTense(g.pastTense, old);
      localStorage.removeItem(k);
      localStorage.setItem(KEY, JSON.stringify(g));
    }
    return g;
  } catch {
    return empty();
  }
}

export function saveGrammarProgress(g: GrammarProgress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(g));
  } catch {
    // Storage full/blocked — only this practice record suffers.
  }
}

// --- Präpositionen ---------------------------------------------------------

// Mastered = right first time on two different days (a lucky guess is 1 in 3).
export const PREP_MASTERY_DAYS = 2;

export function isPrepMastered(r?: PrepositionRecord): boolean {
  return !!r && r.days.length >= PREP_MASTERY_DAYS;
}

// firstTry: answered right the first time it came up in this round.
export function recordPrepAnswer(id: string, firstTry: boolean, kind: 'prep' | 'plural' = 'prep'): void {
  const g = getGrammarProgress();
  const t = today();
  const r = g[kind][id] ?? { days: [], last: '' };
  g[kind][id] = { days: firstTry && !r.days.includes(t) ? [...r.days, t] : r.days, last: t };
  saveGrammarProgress(g);
}

// --- Sync merge ------------------------------------------------------------

function mergePastTense(a: Record<string, PastTenseStat>, b: Record<string, PastTenseStat>): Record<string, PastTenseStat> {
  const out = { ...a };
  for (const [id, s] of Object.entries(b ?? {})) {
    const cur = out[id];
    // The more recently practised side wins; a tie keeps the bigger counts.
    if (!cur || s.last > cur.last || (s.last === cur.last && s.right + s.wrong > cur.right + cur.wrong)) out[id] = s;
  }
  return out;
}

export function mergeGrammarProgress(local: GrammarProgress, remote: unknown): GrammarProgress {
  if (!remote || typeof remote !== 'object') return local;
  const r = remote as Partial<GrammarProgress>;
  const mergeRecords = (a: Record<string, PrepositionRecord>, b: Record<string, PrepositionRecord> = {}) => {
    const out = { ...a };
    for (const [id, rec] of Object.entries(b)) {
      const cur = out[id];
      out[id] = cur
        ? { days: [...new Set([...cur.days, ...rec.days])].sort(), last: rec.last > cur.last ? rec.last : cur.last }
        : rec;
    }
    return out;
  };
  return {
    prep: mergeRecords(local.prep, r.prep),
    plural: mergeRecords(local.plural, r.plural),
    pastTense: mergePastTense(local.pastTense, r.pastTense ?? {}),
  };
}
