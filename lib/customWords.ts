'use client';

import { Word } from './words';
import { addCustomWord, ensureDictionaryBook, getWordProgress, saveWordProgress } from './storage';
import { recordMilestonePass } from './srs';

// Shared by the Words page's look-up-and-add and the Photo page's
// add-from-photo (both file words under My dictionary).
// Stamps a freshly-added word straight to "Introduced" (mascotStage
// 'puppy') the moment it's added, rather than leaving it with no progress
// at all until it happens to come up in a future study session —
// addCustomWord only ever wrote the vocabulary record itself, never a
// WordProgress row, so without this a newly-added word looked identical
// to a plain "New" corpus word and wouldn't enter the review rotation
// until manually studied first. recordMilestonePass is the exact same
// helper a real Day-1 study pass uses to make this transition, so a
// freshly-added word gets a real nextReviewDue and counts identically to
// one introduced the normal way — same pipeline, no separate handling
// needed anywhere else (see lib/practice.ts's allWordsForLevel/
// buildReviewWords, which key off mascotStage regardless of how a word
// got it).
export function addCustomWordIntroduced(word: Word): void {
  ensureDictionaryBook();
  addCustomWord(word);
  saveWordProgress(recordMilestonePass(getWordProgress(word.id), 'puppy'));
}
