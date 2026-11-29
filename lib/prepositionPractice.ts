'use client';

import { CefrLevel, LEVEL_ORDER } from './words';
import { PREPOSITION_ITEMS, PrepositionItem } from './prepositions';
import { getGrammarProgress, isPrepMastered } from './grammarProgress';
import { today } from './storage';

// How the Präpositionen game (components/PrepositionGame.tsx) picks a
// round. Owner's targets: A1 has 30 items, A2 60 (B1/B2 80 each, still to
// be generated); an item is mastered after being right first time on two
// different days, so ~10 rounds master A1 and ~20 master A2.

export const QUESTIONS_PER_ROUND: Record<CefrLevel, number> = { A1: 5, A2: 6, B1: 7, B2: 8, C1: 8, C2: 8 };

// The level's own list, in teaching order. A level without a list yet
// (B1+ until it's generated) practises the highest list below it.
export function itemsForLevel(level: CefrLevel): { items: PrepositionItem[]; listLevel: CefrLevel } {
  for (let i = LEVEL_ORDER.indexOf(level); i >= 0; i--) {
    const items = PREPOSITION_ITEMS.filter(it => it.level === LEVEL_ORDER[i]);
    if (items.length > 0) return { items, listLevel: LEVEL_ORDER[i] };
  }
  return { items: [], listLevel: level };
}

// Items still being learned come first (longest unseen first), then new
// ones in teaching order — so a new item only joins once there's room,
// and the most common items are met first. Anything already right today
// waits for another day (mastery needs two different days) unless there's
// nothing else left to ask.
export function pickRound(level: CefrLevel): PrepositionItem[] {
  const { items } = itemsForLevel(level);
  const n = QUESTIONS_PER_ROUND[level];
  const prog = getGrammarProgress().prep;
  const t = today();
  const doneToday = (it: PrepositionItem) => !!prog[it.id]?.days.includes(t);
  const byLast = (a: PrepositionItem, b: PrepositionItem) => (prog[a.id]?.last ?? '').localeCompare(prog[b.id]?.last ?? '');

  const learning = items.filter(it => prog[it.id] && !isPrepMastered(prog[it.id]) && !doneToday(it)).sort(byLast);
  const fresh = items.filter(it => !prog[it.id]);
  const mastered = items.filter(it => isPrepMastered(prog[it.id])).sort(byLast);
  const rest = items.filter(it => prog[it.id] && !isPrepMastered(prog[it.id]) && doneToday(it));

  const round: PrepositionItem[] = [];
  for (const pool of [learning, fresh, mastered, rest]) {
    for (const it of pool) {
      if (round.length >= n) return round;
      round.push(it);
    }
  }
  return round;
}

export function masteryCount(level: CefrLevel): { mastered: number; total: number; listLevel: CefrLevel } {
  const { items, listLevel } = itemsForLevel(level);
  const prog = getGrammarProgress().prep;
  return { mastered: items.filter(it => isPrepMastered(prog[it.id])).length, total: items.length, listLevel };
}
