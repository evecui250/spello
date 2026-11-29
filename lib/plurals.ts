'use client';

import { Word, CefrLevel } from './words';
import { getAllProgress, getSettings, today } from './storage';
import { allWordsForLevel, shuffled } from './practice';
import { getGrammarProgress, isPrepMastered } from './grammarProgress';

// The Plural game (components/PluralGame.tsx): pick how a learned noun
// forms its plural, from ending buttons ("-e", "¨ + -er"…). Each noun's
// pattern is worked out from its own `plural` in lib/words.ts — no AI.
// Only the correct full plural is ever written out, so a learner never
// reads a wrong form.

export type PluralPattern = 'same' | 'uml' | 'e' | 'uml-e' | 'er' | 'uml-er' | 'en' | 'nen' | 's' | 'se';

export const PATTERN_LABEL: Record<PluralPattern, string> = {
  same: 'no change',
  uml: '¨ only',
  e: '-e',
  'uml-e': '¨ + -e',
  er: '-er',
  'uml-er': '¨ + -er',
  en: '-(e)n',
  nen: '-nen',
  s: '-s',
  se: '-se',
};

// The patterns learners mix up with each one — two are offered as wrong
// choices next to the right one.
const CONFUSED_WITH: Record<PluralPattern, PluralPattern[]> = {
  same: ['e', 'uml', 'en'],
  uml: ['same', 'uml-e', 'e'],
  e: ['uml-e', 'en', 'er'],
  'uml-e': ['e', 'uml-er', 'en'],
  er: ['uml-er', 'e', 'en'],
  'uml-er': ['er', 'uml-e', 'e'],
  en: ['e', 's', 'same'],
  nen: ['en', 'e', 's'],
  s: ['en', 'e', 'same'],
  se: ['e', 's', 'en'],
};

const stripUmlauts = (s: string) => s.replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/Ä/g, 'A').replace(/Ö/g, 'O').replace(/Ü/g, 'U');

// null = no clear pattern (no plural, plural-only, or irregular like
// Museum → Museen) — such nouns aren't asked.
export function pluralPattern(w: Word): PluralPattern | null {
  if (w.type !== 'noun' || !w.plural || !w.article) return null;
  const sg = w.de.trim();
  const pl = w.plural.trim().replace(/^die\s+/i, '');
  // A hyphen inside a word is fine (E-Mail → E-Mails); spaces, brackets
  // or dashes mean a note rather than a plain plural.
  if (!pl || /\s|[(),–—]/.test(pl) || pl.startsWith('-')) return null;
  const sgN = stripUmlauts(sg);
  const plN = stripUmlauts(pl);
  if (pl === sg) {
    // A feminine noun practically never has an unchanged plural — when the
    // list says so, it's a plural-only word (die Abgase), not a pattern.
    return w.article === 'die' ? null : 'same';
  }
  if (!plN.startsWith(sgN)) return null;
  const umlaut = pl.slice(0, sg.length) !== sg;
  const suffix = plN.slice(sgN.length);
  if (suffix === '') return umlaut ? 'uml' : null;
  if (suffix === 'e') return umlaut ? 'uml-e' : 'e';
  if (suffix === 'er') return umlaut ? 'uml-er' : 'er';
  if (umlaut) return null;
  if (suffix === 'n' || suffix === 'en') return 'en';
  if (suffix === 'nen') return 'nen';
  if (suffix === 's') return 's';
  if (suffix === 'se') return 'se';
  return null;
}

// A rule the learner can reuse, when one applies to this noun — and
// whether this noun follows it. Worked out from the word itself.
export function pluralTip(w: Word, p: PluralPattern): { text: string; followsRule: boolean } {
  const de = w.de;
  const rule = (text: string, expected: PluralPattern[]) => ({
    text: expected.includes(p) ? text : `${text} — but this one is an exception.`,
    followsRule: expected.includes(p),
  });
  if (/(ung|heit|keit|schaft|ion|tät)$/.test(de)) return rule('Nouns ending in -ung, -heit, -keit, -schaft, -ion and -tät add -en.', ['en']);
  if (/(chen|lein)$/.test(de)) return rule('Nouns ending in -chen and -lein never change.', ['same']);
  if (w.article === 'die' && /in$/.test(de)) return rule('-in becomes -innen.', ['nen']);
  if (/nis$/.test(de)) return rule('-nis becomes -nisse.', ['se']);
  if (w.article === 'die' && /e$/.test(de)) return rule('Feminine nouns ending in -e add -n.', ['en']);
  if (w.article === 'der' && /e$/.test(de)) return rule('Masculine nouns ending in -e add -n.', ['en']);
  if (w.article !== 'die' && /(er|el|en)$/.test(de)) return rule('Masculine and neuter nouns ending in -er, -el or -en usually stay the same (sometimes with ¨).', ['same', 'uml']);
  if (/[aiouy]$/.test(de)) return rule('Nouns ending in -a, -i, -o, -u or -y (often loanwords) add -s.', ['s']);
  return { text: 'No reliable rule here — learn this plural with the word.', followsRule: false };
}

export function choicesFor(p: PluralPattern): PluralPattern[] {
  return shuffled([p, ...shuffled(CONFUSED_WITH[p]).slice(0, 2)]);
}

// The noun's plural split where it starts to differ from the singular,
// so the answer line can underline what changed: "Tisch|e", "St|ädte".
export function pluralParts(w: Word): { stem: string; ending: string } {
  const pl = (w.plural ?? '').replace(/^die\s+/i, '');
  let i = 0;
  while (i < pl.length && i < w.de.length && pl[i] === w.de[i]) i++;
  return { stem: pl.slice(0, i), ending: pl.slice(i) };
}

// Learned nouns of the current book that have a clear pattern.
export function pluralCandidates(): Word[] {
  const progress = getAllProgress();
  return allWordsForLevel(getSettings().level).filter(w => !!progress[w.id]?.mascotStage && pluralPattern(w) !== null);
}

// Same shape as the Präpositionen game (see lib/prepositionPractice.ts):
// still-learning nouns first, then new ones — rule-following nouns before
// exceptions, so patterns come before memorising — then mastered ones.
export function pickPluralRound(n: number): Word[] {
  const prog = getGrammarProgress().plural;
  const t = today();
  const all = pluralCandidates();
  const doneToday = (w: Word) => !!prog[w.id]?.days.includes(t);
  const byLast = (a: Word, b: Word) => (prog[a.id]?.last ?? '').localeCompare(prog[b.id]?.last ?? '');
  const learning = all.filter(w => prog[w.id] && !isPrepMastered(prog[w.id]) && !doneToday(w)).sort(byLast);
  const fresh = shuffled(all.filter(w => !prog[w.id]))
    .sort((a, b) => Number(pluralTip(b, pluralPattern(b)!).followsRule) - Number(pluralTip(a, pluralPattern(a)!).followsRule));
  const mastered = all.filter(w => isPrepMastered(prog[w.id])).sort(byLast);
  const rest = all.filter(w => prog[w.id] && !isPrepMastered(prog[w.id]) && doneToday(w));
  const round: Word[] = [];
  for (const pool of [learning, fresh, mastered, rest]) {
    for (const w of pool) {
      if (round.length >= n) return round;
      round.push(w);
    }
  }
  return round;
}

export function pluralMastery(): { mastered: number; total: number } {
  const prog = getGrammarProgress().plural;
  const all = pluralCandidates();
  return { mastered: all.filter(w => isPrepMastered(prog[w.id])).length, total: all.length };
}

export type { CefrLevel };
