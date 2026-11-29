'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  getDailySession, saveDailySession, DailySession, SessionPhase,
  getWordProgress, saveWordProgress, getAllProgress, getSettings, saveSettings, today,
  Round, WordProgress, Settings, MascotStageId, DailyStats, ParagraphExercise,
  isStudyGoalDoneToday, isReviewGoalDoneToday, markStudyGoalDone, markReviewGoalDone,
  touchStreak, markCongratsShown, getDailyStats, addEarnedPuppy, addEarnedUpgrade,
  logWordActivity, getPetAgeDays, formatPetAge, isTodayAPetAgeDay,
} from '../lib/storage';
import {
  wordsById, generateHint, checkAnswer, applyResult, applyReviewResult, requestHint, demoteReviewRound,
  buildMcqChoices, buildReverseMcqChoices, buildMatchingPages, getKnownVocabulary, isBootstrapCopyWord, shuffled,
  gamesUnlocked, buildWordsInContextBatches,
} from '../lib/practice';
import { generateWordsInContextExercise } from '../lib/wordsInContext';
import { REVIEW_PLAN, recordMilestonePass, markWordKnown } from '../lib/srs';
import { recordSentenceBonus } from '../lib/shop';
import { Word, WordType, Level, resolveClickedWord, glossFor, findWordByEnglishForm, findWordByLemma, segmentChineseForClicks, tokenize, isWordToken, diffAgainstAttempt, applyGlossFallback } from '../lib/words';
import LetterInputRow, { LetterInputRowHandle } from './LetterInputRow';
import SpecialCharButtons from './SpecialCharButtons';
import VoiceInputButton from './VoiceInputButton';
import SpeakerButton from './SpeakerButton';
import SpeakerIcon from './SpeakerIcon';
import TextSpeakerButton from './TextSpeakerButton';
import TranslationChoiceCard from './TranslationChoiceCard';
import WordMeaningChoiceCard from './WordMeaningChoiceCard';
import PastTenseCard from './PastTenseCard';
import { pastTenseEnabled, pickPastTenseVerbs, recordPastTense, perfectFormOf } from '../lib/pastTense';
import MatchingQuizPage from './MatchingQuizPage';
import DachshundMascot from './Mascot';
import { PointsIcon } from './icons';
import CongratsModal from './CongratsModal';
import WordMatchGame from './WordMatchGame';
import ArtikelBlitzGame from './ArtikelBlitzGame';
import GamePicker, { GameId } from './GamePicker';
import WordsInContextGame from './WordsInContextGame';
import PrepositionGame from './PrepositionGame';
import PluralGame from './PluralGame';
import SignInNudge from './SignInNudge';
import WordInfoPanel from './WordInfoPanel';
import GlossPopup from './GlossPopup';
import { speakWord, speakText, stopSpeech, prefetchWordAudio, playRecording } from '../lib/speech';
import { ListeningSentence, cachedListening, prefetchListening, reportListening, splitAtAnswer } from '../lib/listening';
import { imageUrlForWord } from '../lib/wordImage';
import { WORDS_WITH_IMAGES } from '../lib/wordImageManifest';
import { scheduleSync, syncNow } from '../lib/sync';
import { playCorrectChime } from '../lib/sound';
import { correctSentence, generateSentence, generateParagraphExercise, explainCorrection, getSentenceGlosses, WordGloss, ExplanationResult, DailyLimitReachedError, AIUnreachableError } from '../lib/ai';
import ParagraphExerciseCard from './ParagraphExerciseCard';
import WhyExplanationSheet from './WhyExplanationSheet';
import { supabase } from '../lib/supabase';

// Locates wordForm inside sentence (case-insensitive) so callers can bold
// it — used by ReferenceSentence (round 1's copy-mode reference / the
// history replay of one of those rounds).
function splitOnWordForm(sentence: string, wordForm: string): { before: string; match: string; after: string } | null {
  const idx = sentence.toLowerCase().indexOf(wordForm.toLowerCase());
  if (idx === -1) return null;
  return {
    before: sentence.slice(0, idx),
    match: sentence.slice(idx, idx + wordForm.length),
    after: sentence.slice(idx + wordForm.length),
  };
}

// Same idea as splitOnWordForm, but for the ENGLISH/CHINESE translation
// line (see ReferenceSentence) — finds the target word's own gloss inside
// it so that can be bolded too (e.g. "verderben", en: "to spoil, go bad",
// bolds "spoil" inside "...it will spoil quickly."). English tokens get
// the same de-inflection (strip -s/-ed/-ing/-ies) findWordByEnglishForm's
// own corpus lookup already relies on, since a translation is written
// naturally and almost never uses the bare dictionary form verbatim.
// Chinese has no inflection to strip, so it's a plain substring search
// over each of word.zh's own comma/／-separated senses instead.
// Best-effort: returns null (plain, unbolded text) rather than risk a
// wrong guess when nothing lines up cleanly.
// Common irregular English forms that no suffix rule can derive (went isn't
// "go" with anything stripped off it) — the biggest real source of missed
// bolding, since a natural AI-written sentence uses whatever tense/form
// actually fits, not the bare dictionary form. Not exhaustive (this is
// still a best-effort client-side guess, not something the AI itself
// tagged) — covers the common irregular verbs/nouns/comparatives a B1/B2
// sentence is likely to reach for.
const IRREGULAR_EN_FORMS: Record<string, string> = {
  am: 'be', is: 'be', are: 'be', was: 'be', were: 'be', been: 'be', being: 'be',
  has: 'have', had: 'have', having: 'have',
  does: 'do', did: 'do', done: 'do',
  went: 'go', gone: 'go', goes: 'go',
  ate: 'eat', eaten: 'eat',
  bought: 'buy',
  saw: 'see', seen: 'see',
  took: 'take', taken: 'take',
  made: 'make',
  gave: 'give', given: 'give',
  got: 'get', gotten: 'get',
  came: 'come',
  found: 'find',
  thought: 'think',
  knew: 'know', known: 'know',
  told: 'tell',
  became: 'become',
  began: 'begin', begun: 'begin',
  broke: 'break', broken: 'break',
  brought: 'bring',
  built: 'build',
  chose: 'choose', chosen: 'choose',
  drank: 'drink', drunk: 'drink',
  drove: 'drive', driven: 'drive',
  fell: 'fall', fallen: 'fall',
  felt: 'feel',
  flew: 'fly', flown: 'fly',
  forgot: 'forget', forgotten: 'forget',
  heard: 'hear',
  held: 'hold',
  kept: 'keep',
  left: 'leave',
  lost: 'lose',
  met: 'meet',
  paid: 'pay',
  ran: 'run',
  said: 'say',
  sold: 'sell',
  sent: 'send',
  sat: 'sit',
  spoke: 'speak', spoken: 'speak',
  spent: 'spend',
  stood: 'stand',
  taught: 'teach',
  understood: 'understand',
  wore: 'wear', worn: 'wear',
  wrote: 'write', written: 'write',
  won: 'win',
  slept: 'sleep',
  sang: 'sing', sung: 'sing',
  rode: 'ride', ridden: 'ride',
  rose: 'rise', risen: 'rise',
  threw: 'throw', thrown: 'throw',
  grew: 'grow', grown: 'grow',
  swam: 'swim', swum: 'swim',
  shook: 'shake', shaken: 'shake',
  stole: 'steal', stolen: 'steal',
  froze: 'freeze', frozen: 'freeze',
  hid: 'hide', hidden: 'hide',
  meant: 'mean',
  dealt: 'deal',
  swept: 'sweep',
  kneeled: 'kneel', knelt: 'kneel',
  bent: 'bend',
  lent: 'lend',
  children: 'child', men: 'man', women: 'woman', people: 'person',
  feet: 'foot', teeth: 'tooth', mice: 'mouse', geese: 'goose',
  better: 'good', best: 'good', worse: 'bad', worst: 'bad',
  further: 'far', furthest: 'far', farther: 'far', farthest: 'far',
  less: 'little', least: 'little', more: 'much', most: 'much',
};

// Every plausible lemma a single inflected English token could reduce to —
// gathered as a set of GUESSES rather than one deterministic answer, since
// English spelling rules are ambiguous in isolation (does "-es" reduce
// "boxes" to "box", or does "-s" reduce "makes" to "make"? both patterns
// are real). Cheap to over-generate candidates here since callers only
// ever check set membership against a short, known list of senses.
function englishLemmaCandidates(token: string): string[] {
  const lower = token.toLowerCase();
  const c = new Set<string>([lower]);
  if (IRREGULAR_EN_FORMS[lower]) c.add(IRREGULAR_EN_FORMS[lower]);
  if (lower.length > 3 && lower.endsWith('ies')) c.add(lower.slice(0, -3) + 'y');
  if (lower.endsWith('es')) c.add(lower.slice(0, -2));
  if (lower.endsWith('s') && !lower.endsWith('ss')) c.add(lower.slice(0, -1));
  const doubledEd = lower.match(/^(.+?)([a-z])\2ed$/);
  if (doubledEd) c.add(doubledEd[1] + doubledEd[2]);
  if (lower.length > 3 && lower.endsWith('ied')) c.add(lower.slice(0, -3) + 'y');
  if (lower.endsWith('ed')) {
    c.add(lower.slice(0, -2)); // e.g. "worked" -> "work"
    c.add(lower.slice(0, -1)); // e.g. "used" -> "use" (silent e kept)
  }
  const doubledIng = lower.match(/^(.+?)([a-z])\2ing$/);
  if (doubledIng) c.add(doubledIng[1] + doubledIng[2]);
  if (lower.endsWith('ing')) {
    c.add(lower.slice(0, -3)); // e.g. "working" -> "work"
    c.add(lower.slice(0, -3) + 'e'); // e.g. "making" -> "make"
  }
  if (lower.length > 3 && lower.endsWith('ier')) c.add(lower.slice(0, -3) + 'y');
  if (lower.length > 4 && lower.endsWith('iest')) c.add(lower.slice(0, -4) + 'y');
  if (lower.endsWith('er')) c.add(lower.slice(0, -2));
  if (lower.endsWith('est')) c.add(lower.slice(0, -3));
  return [...c];
}


function splitOnTranslationForm(translation: string, word: Word, nativeLanguage: 'en' | 'zh'): { before: string; match: string; after: string } | null {
  if (nativeLanguage === 'zh') {
    const senses = (word.zh ?? '').split(/[／,]/).map(s => s.trim()).filter(Boolean);
    for (const sense of senses) {
      const idx = translation.indexOf(sense);
      if (idx !== -1) return { before: translation.slice(0, idx), match: translation.slice(idx, idx + sense.length), after: translation.slice(idx + sense.length) };
    }
    return null;
  }
  // Senses kept as WORD ARRAYS (not single strings) so a phrasal gloss
  // like "take care of" can match a contiguous multi-word run in the
  // translation too, not just a single token — a real gap before (only
  // the first word of a multi-word sense could ever match anything).
  const senses = word.en
    .split(/\s*\/\s*|,/)
    .map(s => s.trim().replace(/^to\s+/i, '').toLowerCase())
    .filter(Boolean)
    .map(s => s.split(/\s+/));
  const maxPhraseLen = senses.reduce((m, s) => Math.max(m, s.length), 1);

  const tokens = tokenize(translation);
  const offsets: number[] = [];
  { let o = 0; for (const t of tokens) { offsets.push(o); o += t.length; } }
  const wordIdxs = tokens.map((t, i) => (isWordToken(t) ? i : -1)).filter(i => i !== -1);

  // Longest phrase first at each position (so "take care of" wins over
  // just "take" when both could match), scanning left to right so the
  // FIRST occurrence in the sentence is what gets highlighted.
  for (let start = 0; start < wordIdxs.length; start++) {
    for (let len = Math.min(maxPhraseLen, wordIdxs.length - start); len >= 1; len--) {
      const idxSlice = wordIdxs.slice(start, start + len);
      const candidateSets = idxSlice.map(i => englishLemmaCandidates(tokens[i]));
      const matched = senses.find(sense => sense.length === len && sense.every((w, k) => candidateSets[k].includes(w)));
      if (matched) {
        const startOffset = offsets[idxSlice[0]];
        const lastIdx = idxSlice[idxSlice.length - 1];
        const endOffset = offsets[lastIdx] + tokens[lastIdx].length;
        return { before: translation.slice(0, startOffset), match: translation.slice(startOffset, endOffset), after: translation.slice(endOffset) };
      }
    }
  }
  return null;
}

// applyGlossFallback/GlossSpan moved to lib/words.ts so MistakeRedoCard
// (the Mistake Notebook's redo flow) can share the exact same
// prompt-word-clickability logic as this file's own SentenceExercise.

// diffWords/diffAgainstAttempt moved to lib/words.ts so the Word List's
// "Needs practice" redo flow (see MistakeRedoCard) can share the exact
// same perfect/diff logic as this file's own SentenceExercise, rather than
// a second copy drifting out of sync.



// How many of the 4 lifetime milestones (Learn, 1st/2nd/3rd review) a word
// has actually, permanently earned — read straight from its saved
// mascotStage/fullyMastered, so this is always live/accurate (in
// particular: it flips up the instant a milestone pass is saved, while
// the "✓ Correct!" banner is still showing, not just once the NEXT word
// loads).
function chunksEarned(mascotStage: MascotStageId | undefined, fullyMastered: boolean): 0 | 1 | 2 | 3 | 4 {
  if (fullyMastered || mascotStage === 'long-crowned') return 4;
  if (mascotStage === 'medium') return 3;
  if (mascotStage === 'short') return 2;
  if (mascotStage === 'puppy') return 1;
  return 0;
}

// Which of the 4 lifetime-milestone chunks TODAY's episode is working
// toward, keyed off the word's mascot stage rather than which rounds that
// stage's REVIEW_PLAN entry happens to span. Used to be `roundRange[0]`
// (a milestone's startRound), back when every milestone had a distinct
// startRound (1/2/3/4) so it could double as a chunk index for free. That
// stopped being true once puppy- and short-stage reviews were eased to
// share the same round span (2-3) — two different milestones with the
// same startRound made roundRange[0] ambiguous. This is just
// chunksEarned(stage, false) + 1: "the chunk right after whatever's
// already permanently earned", which is exactly "today's target" and
// stays correct regardless of how round spans overlap.
function chunkForStage(mascotStage: MascotStageId | undefined): 1 | 2 | 3 | 4 {
  return (Math.min(4, chunksEarned(mascotStage, false) + 1)) as 1 | 2 | 3 | 4;
}

// Always-4-chunk progress bar — one per lifetime milestone (Learn, 1st/
// 2nd/3rd review), not per round-within-today's-episode like the old dot
// row (which showed a DIFFERENT NUMBER of dots depending on the word's
// stage — 2 for a fresh word, 1 for a medium-stage review — the exact
// inconsistency that made it hard to tell at a glance which stage a word
// was actually at). `activeChunk` (see chunkForStage) is today's target
// chunk UNLESS it's already been earned (chunksEarned already covers it —
// reading live progress rather than inferring purely from the stage this
// episode started at is what makes the just-answered chunk actually turn
// green instead of staying amber until the next word loads). A wrong
// answer/hint never changes which milestone is being worked toward, only
// where currentRound sits within its round span, so exactly one chunk is
// ever "today's target" at a time — never two.
function MilestoneBar({ activeChunk, wordId }: { activeChunk: 1 | 2 | 3 | 4; wordId: string }) {
  const progress = getWordProgress(wordId);
  const earned = chunksEarned(progress.mascotStage, progress.fullyMastered);
  return (
    <div className="flex gap-1.5">
      {([1, 2, 3, 4] as const).map(chunk => (
        <div
          key={chunk}
          className={`h-2 flex-1 rounded-full transition-colors duration-300 ${
            chunk <= earned ? 'bg-good-deep'
              : chunk === activeChunk ? 'bg-accent'
                : 'bg-accent/15'
          }`}
        />
      ))}
    </div>
  );
}

// The card header's own label — one name per chunk of the MilestoneBar
// below it (see chunksEarned/chunkForStage), not per individual round.
// Chunk 1 (Day 1) is introduction: round 1 in the round-ladder card here,
// then the reversed-MCQ batch checkpoint (see enterStudyMcqPhase) — a
// standalone screen with no MilestoneBar of its own, same as review's own
// MCQ checkpoint. On puppy/short review milestones, round 2 and round 3
// share chunk 2/3 the same visible-exercises-one-chunk way introduction
// used to before round 2 moved out of this card entirely; showing
// "Round 2"/"Round 3" text alongside a bar that only has ONE chunk for
// both was confusing (looked like there were more stages than the bar
// actually has). Keyed by the same 1-4 chunk index as MilestoneBar's
// activeChunk — see chunkForStage for why that's no longer just a round
// number.
const CHUNK_LABELS: Record<1 | 2 | 3 | 4, string> = {
  1: 'New',
  2: '1st review',
  3: '2nd review',
  4: '3rd review',
};

export type RoundMode = 'study' | 'review';

// A read-only snapshot of one just-answered round card, kept purely so the
// learner can page back and glance at what they just did (e.g. re-read a
// correction) — never re-editable, never re-scored. sentence is set only
// for a round-1 translate-mode pass; every other round (copy-the-word,
// typing rounds 2-4, review) shows the plain correct/incorrect banner
// instead, keyed off word.de/word.article like the live card does.
interface CardSnapshot {
  word: Word;
  roundMode: RoundMode;
  round: Round;
  roundRange: [Round, Round];
  // Captured alongside roundRange at episode-load time (see chunkForStage)
  // — the header label/MilestoneBar this snapshot replays need to show
  // whichever milestone THIS episode was actually working toward, not
  // whatever the word's live progress says now (which may have since
  // advanced past it).
  activeChunk: 1 | 2 | 3 | 4;
  wordStatus: 'New' | 'Continuing' | 'Review';
  correct: boolean;
  // isDirect marks a sentence-writing-mode-OFF round (see directSentence) —
  // there's no real translate-and-correct interaction behind it, just a
  // fetched reference sentence alongside a copy-the-word pass, so the
  // history replay below shows it that way instead of as a translate/
  // correction card.
  sentence?: { sentence: string; wordForm: string; englishPrompt?: string; englishPromptZh?: string; userInput: string; isDirect?: boolean } | null;
  // The round 2+/review context sentence actually shown live (see the
  // parent's currentRound > 1 block) — captured at answer time so
  // reopening this exact card via "Previous" shows precisely what was on
  // screen then, not whatever the word's live saved sentence happens to
  // be now (only ever different if a LATER round for this same word, or a
  // future day, overwrote it — rare, but the live state and "what this
  // historical round actually looked like" aren't guaranteed to match).
  contextSentence?: { sentence: string; wordForm: string; englishPrompt?: string; englishPromptZh?: string } | null;
}

// Round 1 (translation exercise, all non-bootstrap words — see
// isBootstrapCopyWord): the AI generates an English sentence built only
// from vocabulary the learner already knows (lib/practice.ts's
// getKnownVocabulary) plus the new word, the learner translates it into
// German, and a second AI call corrects their OWN translation attempt
// (preserving their word choices/approach, not substituting an independent
// translation — see correct-sentence's prompt). The corrected translation
// becomes the word's permanent example sentence (shown on Word List, but
// not during later spelling rounds — reading it there doesn't actually
// help recall a word's spelling). Available whether signed in or not
// (during this early testing phase — see correct-sentence/generate-
// sentence, which rate-limit anonymous callers by IP instead of by
// user_id when there's no session to log usage against).
// Plural (nouns) / conjugation forms (verbs) — the same small caption
// used under a word's headline wherever it's shown at full size:
// SentenceWordHeader (round 1), the round-1-fallback "Copy this word"
// header, and now also the post-Check reveal on every later spelling
// round (see the parent's feedback!==null branch), so a learner isn't
// only ever shown this once, on day 1, and never again.
// Short tag for every word type that isn't a noun/verb (those two get
// their own richer line below instead — plural, or full conjugation).
// Confirmed real: a learner only ever saw a grammar note for nouns/verbs;
// every other word type (by far the minority of the corpus, but still a
// few hundred words) showed nothing at all here.
const WORD_TYPE_LABEL: Partial<Record<WordType, string>> = {
  adjective: 'Adjective',
  adverb: 'Adverb',
  preposition: 'Preposition',
  conjunction: 'Conjunction',
  phrase: 'Phrase',
};

function WordGrammarInfo({ word }: { word: Word }) {
  // Centered — this used to inherit whatever alignment its parent
  // happened to set (fine in the two ORIGINAL spots that were already
  // text-center containers, but left-aligned once also placed inside the
  // round 2+/review context block, which isn't).
  const cls = 'text-xs text-ink-soft mt-0.5 text-center';
  if (word.type === 'noun') {
    // Plural only shows when the corpus actually has one (a handful of
    // nouns — e.g. uncountable ones — are stored with an empty plural on
    // purpose); still tagged as a noun either way rather than showing
    // nothing for those.
    return <div className={cls}>{word.plural ? `Plural: die ${word.plural}` : 'Noun'}</div>;
  }
  if (word.type === 'verb') {
    return (
      <div className={cls}>
        {word.thirdPerson && word.pastTense && word.perfectTense
          ? `Verb | ${word.thirdPerson}, ${word.pastTense}, ${word.perfectTense}`
          : 'Verb'}
      </div>
    );
  }
  const label = WORD_TYPE_LABEL[word.type];
  return label ? <div className={cls}>{label}</div> : null;
}

// SentenceWordHeader is shown above both the input step and the result step
// (see the parent's currentRound === 1 branch) so the word stays visible
// throughout — the correction lands on the same card instead of swapping to
// what reads as a different screen. No "New word" caption here: the
// New/Continuing/Review badge already at the top of the card says that.
function SentenceWordHeader({ word }: { word: Word }) {
  return (
    <div className="text-center -mt-1">
      <div className="text-2xl font-bold text-ink tracking-wide break-words">
        {word.article ? `${word.article} ` : ''}{word.de}{' '}
        <SpeakerButton word={word} className="align-middle text-label hover:text-label transition-colors text-xl" />
      </div>
      <WordGrammarInfo word={word} />
    </div>
  );
}

// Before study's first round, today's new words are shown once as
// swipeable cards — round 1 asks for half of each word's letters by ear,
// so it shouldn't be the first time the learner sees the word at all.
// Purely a glance: nothing is scored, and "Start" works from any card. A
// word the learner already knows can be marked mastered right here.
function NewWordsPreview({ words, nativeLanguage, onDone, onMastered }: {
  words: Word[];
  nativeLanguage: 'en' | 'zh';
  onDone: () => void;
  onMastered: (w: Word) => void;
}) {
  const [rawIndex, setIndex] = useState(0);
  const index = Math.min(rawIndex, words.length - 1);
  const scrollerRef = useRef<HTMLDivElement>(null);
  // Each card says its word as it comes into view (if auto-play is on).
  useEffect(() => {
    if (getSettings().autoPlayAudio && words[index]) speakWord(words[index]);
  }, [index, words]);
  const goTo = (i: number) => {
    const el = scrollerRef.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
  };
  const isLast = index >= words.length - 1;
  return (
    <div className="py-6 max-w-sm mx-auto flex flex-col gap-5">
      <h2 className="text-2xl font-bold text-on-bg text-center" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>
        Today&apos;s new words
      </h2>
      <div
        ref={scrollerRef}
        onScroll={e => {
          const el = e.currentTarget;
          const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
          if (i !== index) setIndex(i);
        }}
        className="flex overflow-x-auto snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {words.map(w => (
          <div key={w.id} className="w-full shrink-0 snap-center px-1">
            <div className="bg-paper/75 backdrop-blur-sm rounded-2xl shadow-sm border border-paper-line/50 p-6 flex flex-col items-center gap-3 text-center min-h-[18rem] justify-center">
              <RoundWordImage word={w} />
              <div className="text-3xl font-bold text-ink tracking-wide break-words">
                {w.article ? `${w.article} ` : ''}{w.de}{' '}
                <SpeakerButton word={w} className="align-middle text-label hover:text-label transition-colors text-2xl" />
              </div>
              <WordGrammarInfo word={w} />
              <div className="text-xl font-semibold text-ink-soft">{glossFor(w, nativeLanguage)}</div>
            </div>
          </div>
        ))}
      </div>
      {words[index] && (
        <SkipWordButton key={`preview-skip-${words[index].id}`} word={words[index]} onSkip={() => onMastered(words[index])} />
      )}
      {words.length > 1 && (
        <div className="flex justify-center gap-1.5">
          {words.map((w, i) => (
            <button
              key={w.id}
              type="button"
              aria-label={`Word ${i + 1}`}
              onClick={() => goTo(i)}
              className={`h-2 rounded-full transition-all ${i === index ? 'w-5 bg-on-bg' : 'w-2 bg-on-bg/35'}`}
            />
          ))}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={isLast ? onDone : () => goTo(index + 1)}
          className="w-full bg-accent text-white py-3 rounded-xl font-semibold hover:bg-accent-deep active:scale-95 transition-all"
        >
          {isLast ? 'Start →' : 'Next word →'}
        </button>
        {!isLast && (
          <button type="button" onClick={onDone} className="w-full py-1.5 text-sm font-semibold text-on-bg/75 hover:text-on-bg">
            Skip to practice
          </button>
        )}
      </div>
    </div>
  );
}

// Most words don't have a pre-generated illustration yet (see
// scripts/generate-bootstrap-images.py) — render nothing rather than a
// broken-image icon when the file 404s.
function RoundWordImage({ word }: { word: Word }) {
  const [failed, setFailed] = useState(false);
  // A new word swapping in should re-attempt a fresh <img> (and re-show it
  // if a previous word in this session had no image) rather than staying
  // permanently hidden from an earlier word's error.
  useEffect(() => setFailed(false), [word.id]);
  // WORDS_WITH_IMAGES (a build-time manifest of what's actually under
  // public/images/words/) is checked synchronously, before ever rendering
  // an <img> at all — this used to always reserve a w-24 h-24 box and let
  // a real 404 collapse it, which fixed an earlier layout-jump bug but
  // traded it for a permanent blank gap on every one of the (majority of)
  // words with no illustration. Knowing in advance means a word with no
  // image renders nothing here at all — no gap, no flash, no jump either
  // way. `failed` stays as a defensive fallback only, in case the
  // manifest and the actual files on disk ever drift out of sync.
  if (!WORDS_WITH_IMAGES.has(word.id) || failed) return null;
  return (
    <div className="w-24 h-24 mx-auto mb-1">
      {/* key={word.id} forces a fresh <img> element per word instead of
          just updating `src` on the same one — without it, a slow-loading
          new image left the PREVIOUS word's picture visibly on screen
          until the new one finished decoding (a real reported mix-up: the
          picture briefly didn't match the word/text already showing).
          Safe to just go blank in the meantime rather than keep the old
          one — the surrounding box is a fixed w-24 h-24 regardless of
          whether the image inside has loaded yet, so this never causes
          the word/spelling-tiles layout below to jump either way. */}
      <img
        key={word.id}
        src={imageUrlForWord(word)}
        alt=""
        className="w-full h-full object-contain"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

function SentenceExercise({
  word, level, correction, onCorrected, onNext, onUnreachable, input, onInputChange,
}: {
  word: Word;
  level: Level;
  // Also owned by the parent, same as `correction` below (see its own
  // comment) — specifically so the learner's in-progress typed attempt
  // survives the sentence-writing-mode toggle, which unmounts this whole
  // component (see the parent's sentenceInput state for the full reasoning).
  input: string;
  onInputChange: (value: string) => void;
  // Owned by the parent (persists across this same render — see the
  // round-1 branch below, which no longer swaps to a separate result view
  // on correction, so the learner's own typed attempt stays visible
  // alongside the correction instead of disappearing).
  correction: { sentence: string; wordForm: string; englishPrompt?: string; englishPromptZh?: string } | null;
  // userInput (the learner's own typed attempt) rides along only for the
  // Back button's history snapshot — the parent keeps it separate from what
  // actually gets persisted to WordProgress.
  onCorrected: (correction: { sentence: string; wordForm: string; englishPrompt?: string; englishPromptZh?: string }, userInput: string) => void;
  onNext: () => void;
  // Called when either AI call fails with AIUnreachableError (a genuine
  // network-level failure to reach the Edge Function, not an ordinary API
  // error) — see the parent's handleAiUnreachable for what this does
  // (turns sentence-writing mode off going forward and auto-files a bug
  // report), so this component itself only needs to report the event up.
  onUnreachable: () => void;
}) {
  // Almost every word already has a pre-generated exercisePrompt baked into
  // lib/words.ts (see scripts/generate-exercise-prompts.py) — instant, no
  // AI wait at all for this step. generateSentence is only a live fallback
  // for the rare word missing one (e.g. added to the corpus after the last
  // batch run). SentenceExercise is remounted (key={word.id}) per word, so
  // these initializers are safe to read directly from the word prop.
  // False once this exercise unmounts — a correction still in flight when
  // the learner moves on (e.g. skips the word, see handleSkipWord) must not
  // land afterward: onCorrected would run against the skipped word's stale
  // session and re-route the whole flow.
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);
  const [promptSentence, setPromptSentence] = useState<string | null>(word.exercisePrompt ?? null);
  // Chinese translation of promptSentence, for DISPLAY only — the AI calls
  // below (generateSentence's known-vocabulary constraint, correctSentence's
  // own understanding) always use the English promptSentence regardless of
  // nativeLanguage; this is purely what the learner sees on screen.
  const [promptSentenceZh, setPromptSentenceZh] = useState<string | null>(word.exercisePromptZh ?? null);
  const [promptStatus, setPromptStatus] = useState<'loading' | 'ready' | 'error' | 'limit-reached' | 'unreachable'>(word.exercisePrompt ? 'ready' : 'loading');
  const [promptRetry, setPromptRetry] = useState(0);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error' | 'limit-reached' | 'unreachable'>('idle');
  // The "Why?" button's own state — entirely separate from `status`
  // above (the main check), since asking for an explanation is optional
  // and happens after a correction already landed, never blocking or
  // replacing it.
  const [explanation, setExplanation] = useState<ExplanationResult | null>(null);
  const [explanationStatus, setExplanationStatus] = useState<'idle' | 'loading' | 'error' | 'limit-reached' | 'unreachable'>('idle');
  // Whether the dedicated Why? sheet is open — separate from `explanation`
  // itself so a second tap re-opens the already-fetched sheet without a
  // second API call, instead of the button disappearing once fetched once.
  const [showWhySheet, setShowWhySheet] = useState(false);
  // Per-word lemma+translation for EVERY content word in the correction
  // (not just ones already in Spello's corpus) — fetched separately once
  // the correction lands (see the effect below), so it never delays the
  // correction itself. Keyed by the word exactly as it appears in
  // correction.sentence, matching resolveClickedWord's own token shape.
  const [glosses, setGlosses] = useState<Record<string, WordGloss>>({});
  // Same idea as `glosses` above, but for the PROMPT sentence (English/
  // Chinese, before the learner has translated it) — see the effect below
  // and findWordByEnglishForm/segmentChineseForClicks's own comments for
  // why a corpus-only lookup used to leave some prompt words permanently
  // unclickable (a real reported bug: "carefully" in a prompt sentence
  // wasn't in Spello's corpus at all, so tapping it did nothing). Keyed by
  // the word exactly as it appears in promptSentence/promptSentenceZh —
  // {lemma: German hint, gloss: that word's own base form}, same shape as
  // `glosses`, just built from the not-yet-translated sentence instead
  // (see getSentenceGlosses' direction param).
  const [promptGlosses, setPromptGlosses] = useState<Record<string, WordGloss>>({});
  // Which word in the corrected sentence the learner tapped (see the
  // clickable-word rendering below and WordInfoPanel) — cleared implicitly
  // on remount (this whole component is keyed by word.id) rather than
  // needing its own reset effect. selectedPromptWord is the same idea but
  // for the PROMPT sentence (a hint while still attempting the
  // translation) — kept as its own separate state so tapping a word in
  // one sentence never disturbs whatever's showing for the other.
  // selectedGlossToken is the fallback for a correction word that isn't a
  // real corpus entry (see GlossPopup below) — mutually exclusive with
  // selectedWord, since only one detail panel shows at a time.
  // selectedPromptGlossToken is that same fallback for the PROMPT sentence
  // (see promptGlosses above) — mutually exclusive with selectedPromptWord
  // the same way.
  const [selectedWord, setSelectedWord] = useState<Word | null>(null);
  const [selectedGlossToken, setSelectedGlossToken] = useState<string | null>(null);
  const [selectedPromptWord, setSelectedPromptWord] = useState<Word | null>(null);
  const [selectedPromptGlossToken, setSelectedPromptGlossToken] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Some of the attempt came from voice entry (see VoiceInputButton) —
  // the correction then leaves capitals/punctuation/spelling alone.
  const [spoken, setSpoken] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  useEffect(() => {
    if (!correction) return;
    let cancelled = false;
    getSentenceGlosses(word.id, correction.sentence, level, getSettings().nativeLanguage)
      .then(words => { if (!cancelled) setGlosses(words); })
      // Best-effort — a failure here just means correction words stay
      // non-clickable (beyond whatever the corpus/heuristic chain below
      // already resolves), never a blocking error for the exercise itself.
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [correction]);

  useEffect(() => {
    if (promptStatus !== 'ready' || !promptSentence) return;
    const nativeLanguage = getSettings().nativeLanguage;
    // Whichever sentence is actually ON SCREEN — the Chinese one when
    // that's the display language and it's actually available, English
    // otherwise (including a Chinese learner whose prompt has no zh
    // translation yet, which already falls back to English on screen —
    // see the render branch below).
    const sentenceOnScreen = nativeLanguage === 'zh' && promptSentenceZh ? promptSentenceZh : promptSentence;
    let cancelled = false;
    getSentenceGlosses(word.id, sentenceOnScreen, level, nativeLanguage, 'native-to-de')
      .then(words => { if (!cancelled) setPromptGlosses(words); })
      // Best-effort, same as the correction's own glosses effect above —
      // a failure just means prompt words stay non-clickable beyond
      // whatever the corpus lookup already resolves.
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptStatus, promptSentence, promptSentenceZh]);

  useEffect(() => {
    if (word.exercisePrompt) return;
    let cancelled = false;
    setPromptStatus('loading');
    generateSentence(word.id, word.de, word.en, level, getKnownVocabulary(level), getSettings().nativeLanguage)
      .then(({ sentence, sentenceZh }) => {
        if (cancelled) return;
        setPromptSentence(sentence);
        setPromptSentenceZh(sentenceZh ?? null);
        setPromptStatus('ready');
      })
      .catch((e) => {
        if (cancelled) return;
        if (e instanceof AIUnreachableError) { setPromptStatus('unreachable'); onUnreachable(); return; }
        setPromptStatus(e instanceof DailyLimitReachedError ? 'limit-reached' : 'error');
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word.id, promptRetry]);

  // The corrected sentence has no pre-recorded audio file of its own (unlike
  // single vocabulary words) — always the free on-device browser voice, same
  // as speakWord's own fallback path, so this costs no API/AI usage at all.
  // Cancelled on cleanup (word change, or this whole exercise unmounting) —
  // otherwise a still-queued utterance keeps playing after the learner has
  // already moved on to the next word or left the page entirely. On a
  // genuinely perfect translation, the chime plays first and the spoken
  // sentence is delayed a beat behind it (same reasoning as the
  // round-ladder's own chime-then-word sequencing) rather than both
  // firing at once.
  useEffect(() => {
    if (!correction) return;
    const diff = diffAgainstAttempt(input, correction.sentence);
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The corrected sentence is no longer read out automatically (owner
    // call): it would be the browser's lower-quality voice, and a real
    // recording costs money for every sentence. Its 🔊 button makes and
    // plays the real one on request.
    if (diff.perfect) playCorrectChime();
    return () => { clearTimeout(timer); stopSpeech(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [correction]);

  async function handleSubmit() {
    if (!input.trim() || status === 'loading' || !promptSentence) return;
    // Dismisses the on-screen keyboard the moment Check is pressed,
    // instead of leaving it up until the learner taps away themselves —
    // confirmed real: several testers reported the keyboard staying open
    // after they'd finished typing, requiring a second, separate tap to
    // close it.
    textareaRef.current?.blur();
    setStatus('loading');
    try {
      const result = await correctSentence(word.id, word.de, level, promptSentence, input.trim(), word.thirdPerson, undefined, spoken);
      if (!aliveRef.current) return;
      // promptSentenceZh pairs with promptSentence here the same way it's
      // displayed above (corpus exercisePromptZh, or the live generateSentence
      // call's own sentenceZh) — saving it alongside is what lets a later
      // display of this exact sentence (Word List, the daily summary) show
      // Chinese consistently instead of falling back to English for
      // whichever words the corpus itself has no translation for.
      onCorrected({ sentence: result.sentence, wordForm: result.wordForm, englishPrompt: promptSentence, englishPromptZh: promptSentenceZh ?? undefined }, input.trim());
    } catch (e) {
      if (e instanceof AIUnreachableError) { setStatus('unreachable'); onUnreachable(); return; }
      setStatus(e instanceof DailyLimitReachedError ? 'limit-reached' : 'error');
    }
  }

  // Diffed against `input` (the learner's own raw attempt, still in local
  // state even after correction lands — see its own comment) rather than
  // re-deriving anything from the correction response itself, since the
  // AI never reports "was this already correct" explicitly (see
  // correct-sentence) — comparing what came back against what they
  // actually wrote is what tells us that.
  const correctionDiff = correction ? diffAgainstAttempt(input, correction.sentence) : null;
  // The chime for a genuinely perfect translation lives in the speakText
  // effect above (sequenced ahead of the spoken sentence), not a separate
  // effect here.

  // Not folded into onUnreachable — that's for the two calls this exercise
  // can't function without (the prompt itself, the correction); this is a
  // small optional extra on top of a correction that already succeeded,
  // so a plain inline error is enough here.
  async function handleExplain() {
    // Already fetched — just re-open the sheet, no need to call again.
    if (explanation) { setShowWhySheet(true); return; }
    if (!correction) return;
    setExplanationStatus('loading');
    // Cap how many points come back at how many words actually changed
    // (see correctionDiff, above) — a correction that only touched one
    // or two words has at most one or two real points to make; asking
    // for "up to 4" regardless used to pad out trivial corrections with
    // generic filler alongside the real point.
    const maxPoints = correctionDiff ? Math.max(1, correctionDiff.tokens.filter(t => t.changed).length) : undefined;
    // One retry before surfacing a failure — every other AI call in this
    // app already does this (see getSentenceGlosses/getMyProfile's own
    // fixes), and this one never had it, despite a real "sometimes stuck"
    // report that a transient failure (not just the token-truncation bug
    // fixed server-side) plausibly explains for at least some occurrences.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await explainCorrection(word.id, word.de, level, input, correction.sentence, getSettings().nativeLanguage, maxPoints);
        setExplanation(result);
        setExplanationStatus('idle');
        setShowWhySheet(true);
        return;
      } catch (e) {
        if (e instanceof DailyLimitReachedError) { setExplanationStatus('limit-reached'); return; }
        if (attempt === 0) continue;
        // Distinguished from a generic failure same as handleSubmit's own
        // correction call above — a genuine "can't reach the AI service"
        // case was previously shown the same generic "couldn't load" text
        // as a malformed-response or truncated-completion failure.
        setExplanationStatus(e instanceof AIUnreachableError ? 'unreachable' : 'error');
      }
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <SentenceWordHeader word={word} />
      {promptStatus === 'loading' && (
        <p className="text-ink-soft text-sm text-center py-4">Preparing a sentence…</p>
      )}
      {promptStatus === 'error' && (
        <div className="flex flex-col gap-2">
          <p className="text-clay text-sm text-center">Couldn't prepare a sentence — check your connection and try again.</p>
          <button
            onClick={() => setPromptRetry(k => k + 1)}
            className="w-full bg-accent text-white py-3 rounded-xl font-semibold hover:bg-accent-deep active:scale-95 transition-all"
          >
            Retry
          </button>
        </div>
      )}
      {promptStatus === 'limit-reached' && (
        <p className="text-label text-sm text-center py-4">
          You've used up today's practice limit — come back tomorrow for more!
        </p>
      )}
      {promptStatus === 'unreachable' && (
        <p className="text-label text-sm text-center py-4">
          Can't reach our AI service right now (this can happen depending on your network) —
          switched off sentence-writing mode. You can turn it back on anytime in Profile.
        </p>
      )}
      {promptStatus === 'ready' && promptSentence && (
        <>
          <div className="bg-accent/10 rounded-xl px-3 py-2 text-center">
            <div className="text-xs uppercase tracking-wide text-label mb-1">Translate to German</div>
            {/* No visual affordance otherwise marks which words are
                clickable (hover alone isn't discoverable on a touch
                screen, which this PWA mostly runs on) — a persistent,
                short reminder rather than a one-time tip, since there's
                nothing else teaching this. */}
            <p className="text-[11px] text-label/80 mb-1">Tip: tap a word for a hint</p>
            <div className="text-ink italic">
              {/* Tap a word for a hint — its German dictionary-form
                  translation, regardless of this word's own tense/case
                  here ("reads" and "read" both just show "lesen"). English
                  goes through the same tokenize+lookup shape the corrected
                  sentence's own clickable words already use; Chinese has
                  no word boundaries to tokenize, so it's segmented as a
                  whole string instead (see segmentChineseForClicks). A
                  corpus match wins first either way; promptGlosses (an AI
                  lookup over this exact sentence, applyGlossFallback
                  above) fills in every OTHER content word so a prompt
                  word being clickable never depends on it happening to
                  already be a Spello corpus entry — confirmed real: a
                  learner couldn't tap "carefully" in a prompt sentence at
                  all before this, since it was never anyone's corpus
                  word, so they just left it untranslated (see
                  correct-sentence's own comment on catching that). A pure
                  grammar word (the/a, 的/了/吗) still stays plain, since
                  the AI is told to skip those the same way the corpus
                  lookup always did. */}
              {getSettings().nativeLanguage === 'zh' && promptSentenceZh
                ? applyGlossFallback(segmentChineseForClicks(promptSentenceZh, word), promptGlosses).map((span, i) => {
                  if (span.word) {
                    return (
                      <button
                        key={i}
                        type="button"
                        // Clicking the already-selected word again hides its
                        // hint instead of just re-showing the same panel.
                        onClick={() => { setSelectedPromptGlossToken(null); setSelectedPromptWord(prev => (prev?.id === span.word!.id ? null : span.word!)); }}
                        className="hover:bg-accent/70 rounded px-0.5 -mx-0.5 transition-colors"
                      >
                        {span.text}
                      </button>
                    );
                  }
                  if (span.gloss) {
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => { setSelectedPromptWord(null); setSelectedPromptGlossToken(prev => (prev === span.text ? null : span.text)); }}
                        className="hover:bg-accent/70 rounded px-0.5 -mx-0.5 transition-colors"
                      >
                        {span.text}
                      </button>
                    );
                  }
                  return <span key={i}>{span.text}</span>;
                })
                : tokenize(promptSentence).map((text, i, tokens) => {
                  // Passing the sentence's own next word-token lets a
                  // multi-word gloss ("spend time") resolve correctly from
                  // clicking just its first word — see
                  // findWordByEnglishForm's own comment for the real
                  // "spend" -> aufwenden (should've been verbringen) case
                  // this fixes.
                  const nextWordToken = tokens.slice(i + 1).find(isWordToken);
                  const rawMatch = /[A-Za-z]/.test(text) ? findWordByEnglishForm(text, word, nextWordToken) : undefined;
                  // A single corpus candidate is trusted outright even when
                  // it's the WRONG part of speech for this exact sentence —
                  // there's no tie to break, so pickBestCandidate's
                  // multi-candidate bail-outs never fire (real case: "a wave
                  // of complaints" resolved to the verb "winken" because
                  // that's the only corpus entry glossing to "wave" at all,
                  // even though the AI's own sentence-aware gloss for this
                  // exact token — already fetched into promptGlosses below —
                  // correctly has it as a noun). Cross-check the single
                  // corpus match's headword against the AI's lemma for this
                  // token when both exist; a clear mismatch means the corpus
                  // hit is very likely the wrong sense, so fall back to the
                  // context-aware AI gloss instead of the confidently-wrong
                  // corpus one.
                  // The AI's sentence-aware gloss now wins whenever it's in:
                  // a dictionary match on the English alone picks a sense
                  // without context (real report: "is about to" showed
                  // "bevorstehen", while the correction — rightly — used
                  // "gleich"). Its lemma is still looked up in the corpus,
                  // so a known word keeps its full entry (article, audio).
                  // The plain English match only fills in while the AI
                  // glosses are still loading.
                  const aiGloss = promptGlosses[text];
                  const aiCorpusWord = aiGloss ? findWordByLemma(aiGloss.lemma) : undefined;
                  const match = aiGloss ? aiCorpusWord : rawMatch;
                  const gloss = !match ? aiGloss : undefined;
                  if (match) {
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => { setSelectedPromptGlossToken(null); setSelectedPromptWord(prev => (prev?.id === match.id ? null : match)); }}
                        className="hover:bg-accent/70 rounded px-0.5 -mx-0.5 transition-colors"
                      >
                        {text}
                      </button>
                    );
                  }
                  if (gloss) {
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => { setSelectedPromptWord(null); setSelectedPromptGlossToken(prev => (prev === text ? null : text)); }}
                        className="hover:bg-accent/70 rounded px-0.5 -mx-0.5 transition-colors"
                      >
                        {text}
                      </button>
                    );
                  }
                  return <span key={i}>{text}</span>;
                })}
            </div>
          </div>
          {selectedPromptWord && <WordInfoPanel key={`prompt-${selectedPromptWord.id}`} word={selectedPromptWord} />}
          {!selectedPromptWord && selectedPromptGlossToken && promptGlosses[selectedPromptGlossToken] && (
            <GlossPopup
              key={`prompt-gloss-${selectedPromptGlossToken}`}
              surfaceForm={selectedPromptGlossToken}
              gloss={promptGlosses[selectedPromptGlossToken]}
            />
          )}
          <div className="relative">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={e => onInputChange(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (!correction) handleSubmit();
                }
              }}
              disabled={status === 'loading' || status === 'limit-reached' || !!correction}
              placeholder={`Your best attempt is fine — mixing in ${getSettings().nativeLanguage === 'zh' ? 'Chinese' : 'English'} is OK too.`}
              rows={2}
              className="w-full border-2 border-paper-line rounded-xl pl-3 pr-11 py-2 text-ink placeholder:text-ink-soft focus:outline-none focus:border-accent/50 resize-none disabled:opacity-60"
            />
            {!correction && (
              <VoiceInputButton
                wordId={word.id}
                nativeLanguage={getSettings().nativeLanguage}
                disabled={status === 'loading' || status === 'limit-reached'}
                onError={setVoiceError}
                onText={text => {
                  setSpoken(true);
                  onInputChange(input.trim() ? `${input.trim()} ${text}` : text);
                  textareaRef.current?.focus();
                }}
                className="absolute right-1.5 bottom-2"
              />
            )}
          </div>
          {/* No German keyboard on hand? There's no web API to switch the
              OS's on-screen keyboard layout — this row of ä/ö/ü/ß buttons
              is the actual, working fix (see SpecialCharButtons). Hidden
              once corrected, same as the textarea being disabled then. */}
          {voiceError && !correction && <p className="text-clay text-xs text-center -mt-1">{voiceError}</p>}
          {!correction && <SpecialCharButtons inputRef={textareaRef} />}
          {status === 'error' && (
            <p className="text-clay text-sm text-center">Couldn't get a correction — check your connection and try again.</p>
          )}
          {status === 'limit-reached' && (
            <p className="text-label text-sm text-center">
              You've used up today's practice limit — come back tomorrow for more!
            </p>
          )}
          {status === 'unreachable' && (
            <p className="text-label text-sm text-center">
              Can't reach our AI service right now (this can happen depending on your network) —
              switched off sentence-writing mode. You can turn it back on anytime in Profile.
            </p>
          )}
          {correction && correctionDiff ? (
            <>
              <div className="relative text-center py-3 rounded-xl font-semibold bg-good/25 border border-good px-4">
                {/* Upper-right corner of the panel, not inline with the
                    rest of the content — a grammar explanation is a
                    secondary, optional action on top of the correction,
                    not part of reading it. Nothing to explain when there
                    was no correction needed at all. */}
                {!correctionDiff.perfect && (
                  <button
                    type="button"
                    onClick={handleExplain}
                    disabled={explanationStatus === 'loading'}
                    aria-label="Explain the grammar"
                    className="absolute top-2 right-2 text-label text-xs font-semibold bg-paper/70 hover:bg-paper hover:text-label rounded-full px-2 py-0.5 transition-colors disabled:opacity-50"
                  >
                    {explanationStatus === 'loading' ? '…' : 'Why?'}
                  </button>
                )}
                <div className="text-xs uppercase tracking-wide text-good-deep mb-1 font-medium flex items-center justify-center gap-1.5">
                  {correctionDiff.perfect ? '✓ Perfect!' : 'Correction'}
                  <TextSpeakerButton text={correction.sentence} className="text-good hover:text-good-deep transition-colors normal-case" />
                </div>
                <div className="text-lg text-good-deep">
                  {correctionDiff.tokens.map(({ text, changed }, i) => {
                    // Every token is already either a whole word or a whole
                    // non-word (punctuation/whitespace) run — see tokenize's
                    // regex — so there's no need to re-split; just check
                    // whether THIS one looks up to a dictionary word at all.
                    // See resolveClickedWord for the full resolution chain
                    // (AI lemma -> heuristic -> separable-prefix repair).
                    // The AI lemma map now comes from `glosses` (fetched
                    // separately, see the effect above) rather than riding
                    // along on the correction itself — that's what lets the
                    // main correction render fast. A word not resolved
                    // against the corpus at all still gets a gloss fallback
                    // below, so EVERY content word ends up clickable, not
                    // just ones already in Spello's own vocabulary.
                    // `changed` (from diffAgainstAttempt, above) underlines
                    // specifically the words that differ from what the
                    // learner actually wrote — independent of whether it's
                    // also clickable, so a wrong word stays both lookup-able
                    // and visibly flagged.
                    const lemmaMap = Object.fromEntries(Object.entries(glosses).map(([k, v]) => [k, v.lemma]));
                    const match = isWordToken(text)
                      ? resolveClickedWord(text, lemmaMap, word.de)
                      : undefined;
                    const gloss = !match ? glosses[text] : undefined;
                    // Purple reads as a calm "this changed" flag against the
                    // green correction box — amber (and red, tried earlier)
                    // both looked alarming/urgent here, which isn't the tone
                    // a correction should have.
                    const underline = changed ? ' underline decoration-accent decoration-2 underline-offset-2' : '';
                    if (match) {
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => { setSelectedGlossToken(null); setSelectedWord(prev => (prev?.id === match.id ? null : match)); }}
                          className={`hover:bg-good/70 rounded px-0.5 -mx-0.5 transition-colors${underline}`}
                        >
                          {text}
                        </button>
                      );
                    }
                    if (gloss) {
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => { setSelectedWord(null); setSelectedGlossToken(prev => (prev === text ? null : text)); }}
                          className={`hover:bg-good/70 rounded px-0.5 -mx-0.5 transition-colors${underline}`}
                        >
                          {text}
                        </button>
                      );
                    }
                    return <span key={i} className={underline}>{text}</span>;
                  })}
                </div>
              </div>
              {showWhySheet && explanation && (
                <WhyExplanationSheet explanation={explanation} onClose={() => setShowWhySheet(false)} />
              )}
              {!correctionDiff.perfect && explanationStatus === 'error' && (
                <p className="text-clay text-xs -mt-2">Couldn't load an explanation — try again.</p>
              )}
              {!correctionDiff.perfect && explanationStatus === 'unreachable' && (
                <p className="text-clay text-xs -mt-2">Can't reach our AI service right now.</p>
              )}
              {!correctionDiff.perfect && explanationStatus === 'limit-reached' && (
                <p className="text-label text-xs -mt-2">Used up today's practice limit — come back tomorrow.</p>
              )}
              {selectedWord && <WordInfoPanel key={selectedWord.id} word={selectedWord} />}
              {!selectedWord && selectedGlossToken && glosses[selectedGlossToken] && (
                <GlossPopup surfaceForm={selectedGlossToken} gloss={glosses[selectedGlossToken]} />
              )}
              <button
                onClick={onNext}
                className="w-full bg-accent text-white py-3 rounded-xl font-semibold hover:bg-accent-deep active:scale-95 transition-all"
              >
                Next →
              </button>
            </>
          ) : (
            <button
              onClick={handleSubmit}
              disabled={!input.trim() || status === 'loading' || status === 'limit-reached'}
              className="w-full bg-accent text-white py-3 rounded-xl font-semibold disabled:opacity-40 hover:bg-accent-deep active:scale-95 transition-all"
            >
              {status === 'loading' ? 'Checking…' : 'Check'}
            </button>
          )}
        </>
      )}
    </div>
  );
}

// Shows a correct example sentence with the target word called out in bold
// — used for round 1's copy-mode reference (sentence writing mode off, or
// the history replay of one of those rounds), and now also round 2+/
// review's own context sentence (see the parent's currentRound > 1
// branch). wordForm is the exact inflected substring the AI reported
// using, so the bolding (or the blank, when masked) lines up with however
// the word actually appears in the sentence (which may differ from its
// dictionary form, e.g. plural/case endings).
//
// masked (round 2+/review's pre-Check state only): swaps the target word
// for a plain blank instead of bolding it — the whole point of showing
// context here is the SENTENCE, not a second free look at the spelling
// mid-attempt, which would just hand the learner the answer they're
// supposed to be recalling unaided. A fixed-width blank rather than one
// sized to the word's own length, so it doesn't leak letter-count as an
// extra hint on top of whatever the letter-tiles already show. Revealed
// (masked=false) the instant Check is pressed, same moment the tiles
// themselves reveal right/wrong.
function ReferenceSentence({ example, word, masked = false }: {
  example: { sentence: string; wordForm: string; englishPrompt?: string; englishPromptZh?: string };
  // Optional purely for the translation fallback below — a saved
  // exampleSentence from before englishPrompt/englishPromptZh existed as
  // fields at all has neither, which used to just silently show the
  // German sentence with no translation underneath it (confirmed real:
  // "sometimes only the German sentence is shown"). Falling back to the
  // corpus's own pre-baked exercisePrompt/exercisePromptZh (the same
  // fallback chain the history/"Back" view already uses elsewhere in this
  // file) recovers a translation for that case; still nothing to show
  // for the rare word with neither.
  word?: Word;
  masked?: boolean;
}) {
  const parts = splitOnWordForm(example.sentence, example.wordForm);
  // englishPrompt/englishPromptZh is literally what this German sentence
  // translates (see correctSentence's own contract) — the same meaning,
  // just not re-fetched as a separate "translate this back" call. Shown
  // beneath so copy-mode (no writing exercise, so this is the learner's
  // only look at what the sentence actually means) isn't just an opaque
  // German string to memorize.
  const nativeLanguage = getSettings().nativeLanguage;
  const translation = nativeLanguage === 'zh'
    ? (example.englishPromptZh ?? word?.exercisePromptZh ?? example.englishPrompt)
    : (example.englishPrompt ?? word?.exercisePrompt);
  // Bold the target word's own gloss inside the translation too, same
  // spirit as bolding wordForm in the German sentence above — needs the
  // actual Word (for its en/zh gloss), so this stays null (plain,
  // unbolded translation) for the one call site that doesn't pass one.
  const translationParts = translation && word ? splitOnTranslationForm(translation, word, nativeLanguage) : null;
  return (
    <div className="text-center bg-accent/10 rounded-xl px-3 py-2">
      {/* No "Example sentence"/"In context" label any more — confirmed
          real feedback that it read as clutter once the sentence itself
          was already doing that job. The speaker button now sits inline
          at the END of the German sentence instead of its own header row
          above it — confirmed real that the old row-above placement took
          up a lot of vertical space for a single icon. */}
      <div className="text-ink italic">
        {parts ? (
          <>
            {parts.before}
            {masked ? (
              <span className="inline-block px-2 rounded bg-accent/70 text-transparent select-none not-italic" aria-hidden>
                ____
              </span>
            ) : (
              <span className="font-bold text-label not-italic">{parts.match}</span>
            )}
            {parts.after}
          </>
        ) : example.sentence}
        {/* A regular breakable space here let the button wrap onto its
            own line right after the target word got filled in (its real
            length pushed the line width past the sentence's own, unlike
            the fixed-width "____" blank before Check) — a non-breaking
            space keeps the icon glued to the sentence's last word so it
            only ever wraps together with it, never dangling alone. */}
        {' '}
        <TextSpeakerButton text={example.sentence} className="text-label hover:text-label transition-colors align-middle not-italic" />
      </div>
      {translation && (
        <div className="text-ink-soft text-sm mt-1">
          {translationParts ? (
            <>
              {translationParts.before}
              <span className="font-bold text-label">{translationParts.match}</span>
              {translationParts.after}
            </>
          ) : translation}
        </div>
      )}
    </div>
  );
}

// "I already know this" under every per-word card (see handleSkipWord).
// A skip retires the word for good, so the button only opens a small
// confirmation window saying exactly that; the skip itself happens on its
// "Mark as mastered" button. Keyed by word at each call site, so a new
// card always starts with the window closed.
// The multiple-choice screens are short, so they sit centered in the space
// between the top of the screen and the bottom bars (practice page's own
// mb-14 for StudyRoadmap + main's top/bottom padding, see app/layout.tsx)
// instead of at the top, out of easy thumb reach. Centered ONCE, as each
// question first appears: the top edge is then pinned, so when the answer
// feedback and Next button appear the card only grows downward. Keeping it
// truly centered (justify-center) made the whole card jump up on every
// answer, which felt messy (a real report). Keyed per question at the call
// site, so every new question is measured and centered afresh.
const MCQ_AREA_STYLE = { minHeight: 'calc(100dvh - 10.5rem - var(--safe-top) - var(--safe-bottom))' };

function McqStage({ children }: { children: React.ReactNode }) {
  const areaRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState<number | null>(null);
  useLayoutEffect(() => {
    const area = areaRef.current, content = contentRef.current;
    if (area && content) setOffset(Math.max(0, Math.round((area.clientHeight - content.offsetHeight) / 2)));
  }, []);
  return (
    <div ref={areaRef} className="flex flex-col" style={MCQ_AREA_STYLE}>
      <div
        ref={contentRef}
        className="flex flex-col gap-3"
        style={{ marginTop: offset ?? 0, visibility: offset === null ? 'hidden' : undefined }}
      >
        {children}
      </div>
    </div>
  );
}

function SkipWordButton({ word, onSkip }: { word: Word; onSkip: () => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="self-center rounded-full px-4 py-1.5 text-sm font-semibold text-on-bg/75 hover:text-on-bg transition-all active:scale-95"
        style={{ textShadow: '0 1px 2px rgba(0,0,0,0.35)' }}
      >
        Mastered
      </button>
      {confirming && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setConfirming(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-sm bg-paper rounded-2xl shadow-xl p-5 flex flex-col gap-3 text-center"
            onClick={e => e.stopPropagation()}
          >
            <h2 className="font-bold text-ink text-lg">
              Mark &ldquo;{word.article ? `${word.article} ` : ''}{word.de}&rdquo; as mastered?
            </h2>
            <p className="text-ink-soft text-sm">
              It will be skipped and won&apos;t show up in your study or reviews again. You&apos;ll still see it in Rapid review.
            </p>
            <div className="flex flex-col gap-2 mt-1">
              <button
                type="button"
                onClick={() => { setConfirming(false); onSkip(); }}
                className="w-full bg-accent text-white py-3 rounded-xl font-semibold hover:bg-accent-deep active:scale-95 transition-all"
              >
                Mark as mastered
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="w-full text-ink-soft py-2 text-sm font-semibold hover:text-ink transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

// A word marked mastered mid-session (see SkipWordButton) leaves every
// one of today's queues at once.
function sessionWithoutWord(session: DailySession, wordId: string): DailySession {
  const drop = (ids: string[]) => ids.filter(id => id !== wordId);
  const reviewRounds = Object.fromEntries(Object.entries(session.reviewRounds ?? {}).filter(([id]) => id !== wordId));
  return {
    ...session,
    studyWordIds: drop(session.studyWordIds),
    reviewWordIds: drop(session.reviewWordIds),
    studyMcqQueueIds: drop(session.studyMcqQueueIds),
    studyMcqWrongIds: drop(session.studyMcqWrongIds),
    reviewMcqQueueIds: drop(session.reviewMcqQueueIds),
    reviewMcqWrongIds: drop(session.reviewMcqWrongIds),
    reviewMcqReversedQueueIds: drop(session.reviewMcqReversedQueueIds),
    reviewMcqReversedWrongIds: drop(session.reviewMcqReversedWrongIds),
    ...(session.studyQueueIds ? { studyQueueIds: drop(session.studyQueueIds) } : {}),
    ...(session.reviewQueueIds ? { reviewQueueIds: drop(session.reviewQueueIds) } : {}),
    ...(session.studyRound1NeededIds ? { studyRound1NeededIds: drop(session.studyRound1NeededIds) } : {}),
    reviewRounds,
  };
}

export function isRoundsDone(id: string, mode: RoundMode): boolean {
  const p = getWordProgress(id);
  if (mode === 'study') return !!p.mascotStage;
  return p.fullyMastered || !!(p.nextReviewDue && p.nextReviewDue > today());
}

export default function DailySessionFlow() {
  const router = useRouter();
  const [session, setSession] = useState<DailySession | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [ready, setReady] = useState(false);

  const [queue, setQueue] = useState<Word[]>([]);
  const [totalWords, setTotalWords] = useState(0);
  const reviewRoundsRef = useRef<Record<string, Round>>({});

  const [currentRound, setCurrentRound] = useState<Round>(1);
  // Which rounds this specific card's episode actually spans — Day-1 study
  // is always rounds 1-2 (sentence, then half-hinted spelling); a review
  // episode's range depends on the word's CURRENT mascot stage (see
  // REVIEW_PLAN): puppy-stage and short-stage reviews both run 2-3
  // (half-hint then first-letter-hint — the 2nd review repeats the 1st's
  // difficulty on purpose, easing the ramp), and medium-stage runs 3-4
  // (first-letter-hint then a final no-hint round). The round dots below
  // render only this range, not a fixed 4, since most episodes never
  // touch rounds outside it.
  const [roundRange, setRoundRange] = useState<[Round, Round]>([1, 2]);
  // Which of the 4 lifetime-milestone chunks this episode targets — see
  // chunkForStage. Set alongside roundRange in loadCurrent, from the same
  // stage read, but kept as its own piece of state rather than derived
  // from roundRange[0] since puppy- and short-stage reviews now share a
  // round span (see REVIEW_PLAN) and are no longer distinguishable that way.
  const [activeChunk, setActiveChunk] = useState<1 | 2 | 3 | 4>(1);
  const [hint, setHint] = useState<boolean[]>([]);
  const [values, setValues] = useState<string[]>([]);
  const [articleValues, setArticleValues] = useState<string[]>(['', '', '']);
  const [feedback, setFeedback] = useState<boolean | null>(null);
  // A ref, not state: read only inside advanceStudyQueue/advanceReviewQueue
  // (never rendered) — a ref sidesteps any risk of a same-tick read seeing
  // a stale value the way a state setter's value wouldn't be (same
  // staleness reasoning reviewRoundsRef exists for elsewhere in this file).
  const justCompletedRef = useRef(false);
  const [attemptKey, setAttemptKey] = useState(0);

  // Bumped on every matching-quiz page completion so MatchingQuizPage always
  // remounts fresh for the next page.
  const [matchingPageKey, setMatchingPageKey] = useState(0);
  const [mcqCurrent, setMcqCurrent] = useState<{ word: Word; correct: string; choices: string[] } | null>(null);
  // The current word's saved example sentence, if it already has one from
  // a previous round-1 pass — gates which round-1 UI shows, AND (now) is
  // also shown as context on every round 2+/review card too (see the
  // parent's currentRound > 1 branch and ReferenceSentence's own masked
  // prop). Typed with the full translation fields (not just sentence/
  // wordForm) specifically so that reuse doesn't need a second, separate
  // read of the same saved data. The just-produced correction for the
  // round-1 sentence exercise is a separate piece of state (sentenceResult,
  // below) shown in place of the generic "✓ Correct!" banner.
  const [exampleSentence, setExampleSentence] = useState<{ sentence: string; wordForm: string; englishPrompt?: string; englishPromptZh?: string } | null>(null);
  const [sentenceResult, setSentenceResult] = useState<{ sentence: string; wordForm: string; englishPrompt?: string; englishPromptZh?: string } | null>(null);
  // The learner's in-progress typed attempt, lifted up here (rather than
  // living only as SentenceExercise's own local state) specifically so it
  // survives the sentence-writing-mode toggle: that switch changes which
  // branch renders below, unmounting SentenceExercise entirely, and a
  // component's local state doesn't survive its own unmount. Reset to ''
  // whenever the word changes (see the effect below) so it doesn't leak
  // into the next word's exercise.
  const [sentenceInput, setSentenceInput] = useState('');
  // The optional "build a sentence" step after a correct round-1 answer
  // (see isStudyListenFill) — swaps the card's lower half for
  // SentenceExercise until the learner moves on.
  const [buildingSentence, setBuildingSentence] = useState(false);
  // The 3rd review's final step as a whole sentence to listen to (see
  // lib/listening.ts) — set as the card loads, only when one is ready;
  // otherwise that step stays the single-word one.
  const [listening, setListening] = useState<ListeningSentence | null>(null);
  const [listenInput, setListenInput] = useState('');
  const [listenReported, setListenReported] = useState(false);
  const listenRef = useRef<HTMLInputElement | null>(null);
  // The bonus paragraph exercise's own generation status -- separate from
  // `status`/`directSentenceStatus` above since it's a wholly different
  // phase (study-paragraph) that can't overlap with either of those. Reset
  // to 'idle' whenever paragraphExerciseIndex advances to a batch that
  // isn't cached yet (see the effect below).
  const [paragraphStatus, setParagraphStatus] = useState<'idle' | 'loading' | 'ready' | 'error' | 'limit-reached' | 'unreachable'>('idle');
  // "Review" = already fully learned, back for spaced repetition. "New" =
  // never touched before today. "Continuing" = mid-ladder from a PREVIOUS
  // day (not brand new, hasn't reached round 4 yet either) — this is the
  // one that looks confusingly like "new" without a label, since it still
  // shows up in the study queue and can start anywhere from round 2-4.
  const [wordStatus, setWordStatus] = useState<'New' | 'Continuing' | 'Review'>('New');
  // Choices already shown per word this round-1.5 pass, in-memory only (a
  // retry within the redo loop should get fresh distractors; losing this on
  // a reload is a harmless cosmetic detail, not a correctness issue).
  const mcqSeenRef = useRef<Record<string, string[]>>({});
  const [showCongrats, setShowCongrats] = useState(false);
  // Snapshotted once, the moment the congrats phase is entered (see the
  // effect below) — NOT re-read fresh on every render. getDailyStats()
  // resets to zero the instant its own `date` no longer matches today()
  // (a real, correct reset for a genuinely new calendar day), but the
  // congrats card can render some time after the session that earned
  // these numbers actually finished (the user closing/reopening the tab,
  // or simply still being on screen right as a midnight rollover
  // happens) — re-fetching at render time meant a late-night session
  // could finish, and by the time this modal actually painted, the day
  // had already turned over, showing "0 reviewed" for a session that
  // very much wasn't zero. Capturing it once at phase-entry means the
  // card always reflects what was actually just accomplished.
  const [congratsStats, setCongratsStats] = useState<DailyStats | null>(null);
  // Only signed-in learners actually earn points (see lib/shop.ts) --
  // checked once here so the study-done/report phases' own "+N points"
  // lines (this round's count only, not the day's running total that
  // CongratsModal shows) can gate on it the same way CongratsModal does.
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSignedIn(!!data.session));
  }, []);
  const [showSignInNudge, setShowSignInNudge] = useState(false);
  // Non-null while today's new words are being previewed before their
  // first round (see beginStudy): the session study begins with, and the
  // words to show.
  const [previewFor, setPreviewFor] = useState<{ ds: DailySession; words: Word[] } | null>(null);
  // Whether today already counted toward the pet's age when this session
  // opened (see isTodayAPetAgeDay) — if not, this session's result card
  // shows the pet getting a day older.
  const todayCountedAtStart = useRef(true);
  // Which of the two bonus-round games is showing during session.phase
  // === 'play' (see GamePicker) — purely a within-render choice, not
  // persisted to DailySession, same reasoning as WordMatchGame's own
  // internal phase state. Reset to the picker every time 'play' is
  // (re)entered, in handleCloseCongrats below.
  const [activeGame, setActiveGame] = useState<'picker' | GameId>('picker');

  // Dev/design preview: /practice/?previewSignInNudge=1 shows the sign-in
  // card immediately, without needing to actually reach the real trigger
  // (sign out and finish a day's goal) to check how it looks. Plain
  // window.location (not Next's useSearchParams) specifically to avoid the
  // Suspense-boundary requirement that hook needs under `output: 'export'`,
  // for a debug-only one-liner that doesn't need it.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('previewSignInNudge') === '1') setShowSignInNudge(true);
  }, []);

  // Every answered round card this session (study or review), oldest first
  // — purely a "peek backward" log for the Back button below; never
  // touches scoring/progress, which is already committed the moment
  // submitResult runs. historyIndex === null means showing the live,
  // still-in-progress card; otherwise showing cardHistory[historyIndex]
  // read-only.
  const [cardHistory, setCardHistory] = useState<CardSnapshot[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);

  const activeInputRef = useRef<HTMLInputElement | null>(null);
  const letterRowRef = useRef<LetterInputRowHandle | null>(null);
  const articleRowRef = useRef<LetterInputRowHandle | null>(null);
  const handleNextRef = useRef<() => void>(() => {});
  // The chime-then-word delay in submitResult, below — tracked so a fast
  // learner advancing to the next card before it fires doesn't leave it
  // to go off late, over whatever's now on screen (see loadCurrent's own
  // cancel of this).
  const pendingWordAudioTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const roundMode: RoundMode = session?.phase === 'review-rounds' ? 'review' : 'study';
  const word = queue[0] ?? null;
  const needsArticle = !!(settings?.requireArticle && word?.type === 'noun' && word?.article);
  // The medium-stage word's final review (REVIEW_PLAN.medium.startRound/
  // capRound are both 4 — a study episode never reaches round 4 at all, see
  // roundRange's own comment) — prompts by ear instead of by gloss text: the
  // learner hears the German word and spells it from that, rather than
  // translating a shown English/Chinese prompt. A miss here still demotes
  // to round 2 (demoteReviewRound) same as before — untouched, only the
  // round-4 prompt itself changes.
  const isFinalNoHintReview = currentRound === 4 && roundMode === 'review';
  // Study's round 1 (owner call, replacing the old copy mode / AI
  // sentence-writing split): hear the word, see its meaning, fill in the
  // missing half of the letters. A miss shows the answer and sends the
  // card to the back of the queue for another try (see advanceStudyQueue).
  // A correct answer can optionally go on to build a sentence with the
  // word (+1 coin, see handleSentenceBonus) — no longer required.
  const isStudyListenFill = currentRound === 1 && roundMode === 'study';
  // Sentence bonus is offered only where a sentence exercise works: the
  // few words flagged copyModeOnly have no reliable prompt sentence.
  const canBuildSentence = !!word && isStudyListenFill && !word.copyModeOnly;

  function persistSession(next: DailySession) {
    setSession(next);
    saveDailySession(next);
  }

  // Fired the first time any AI call this session fails with
  // AIUnreachableError. Purely telemetry now: auto-files a bug report
  // through the same pipeline the manual "Report a problem" button uses,
  // so a real outage gets flagged without the learner having to notice
  // and report it themselves. This used to ALSO disable AI-powered
  // sentence writing for the rest of the session (and, before that, an
  // even earlier bug had it persist that override into Settings — see
  // git history) — dropped both after checking real production data on a
  // reported case: the very next several AI calls right after a single
  // dropped request all succeeded within about a second. One transient
  // failure (a flaky connection, a request interrupted by
  // navigation/refresh) isn't evidence AI is durably unreachable, so it
  // shouldn't degrade every following word in the session — each call is
  // now free to just succeed or fail on its own. The bug-report insert
  // has an honest limitation worth naming: if the real cause is "this
  // device can't reach Supabase at all" (rather than, say, just this one
  // Edge Function route having an issue), the report itself — also a
  // Supabase call — may fail silently too. It's still worth attempting,
  // since it catches every failure mode short of a full domain-level
  // block.
  const aiUnreachableReportedRef = useRef(false);
  function handleAiUnreachable() {
    if (aiUnreachableReportedRef.current) return;
    aiUnreachableReportedRef.current = true;
    // Real gap a report caught (see lib/speech.ts's reportTtsError, which
    // had the identical mistake): this always filed as "(signed out)" even
    // for a genuinely signed-in learner, because it hardcoded user_id/email
    // to null instead of reading the real session — unlike BugReportButton's
    // manual flow, which does.
    supabase.auth.getSession().then(({ data }) => {
      supabase.from('bug_reports').insert({
        user_id: data.session?.user.id ?? null,
        email: data.session?.user.email ?? null,
        message: 'Auto-detected: could not reach the AI service (correct-sentence/generate-sentence timed out or failed at the network level, not just an API error).',
        page_path: window.location.pathname,
        user_agent: navigator.userAgent,
      }).then(() => {}, () => {});
    }, () => {});
  }

  // Backfills a missing reference sentence for a round 2+/review card whose
  // progress simply predates this feature (or whose real round-1 pass hit
  // sentenceWritingMode === false while an earlier AI call had already
  // failed this session, so useDirectSentence above never got to run for
  // it) — without this, such a word would show no context at all, forever,
  // and keep auto-advancing on a correct answer unlike every other round
  // 2+ card. Same two exceptions as everywhere else this session:
  // isBootstrapCopyWord's ~220 A1 words never get an AI sentence at any
  // round. Same generateSentence -> correctSentence (no user translation)
  // pipeline as useDirectSentence, just triggered later in a word's life
  // instead of only at round 1, and persisted onto the word's progress so
  // it sticks for every future review too, not just this card.
  const backfillingForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!word || !settings || currentRound <= 1) return;
    if (exampleSentence || isBootstrapCopyWord(word)) return;
    if (backfillingForRef.current === word.id) return;
    backfillingForRef.current = word.id;
    let cancelled = false;
    (async () => {
      try {
        let englishPrompt = word.exercisePrompt;
        let englishPromptZh = word.exercisePromptZh;
        if (!englishPrompt) {
          const generated = await generateSentence(word.id, word.de, word.en, settings.level, getKnownVocabulary(settings.level), settings.nativeLanguage);
          englishPrompt = generated.sentence;
          englishPromptZh = generated.sentenceZh;
        }
        const result = await correctSentence(word.id, word.de, settings.level, englishPrompt, undefined, word.thirdPerson);
        if (cancelled) return;
        const sentence = { sentence: result.sentence, wordForm: result.wordForm, englishPrompt, englishPromptZh };
        setExampleSentence(sentence);
        saveWordProgress({ ...getWordProgress(word.id), exampleSentence: sentence });
        scheduleSync();
      } catch (e) {
        if (!cancelled && e instanceof AIUnreachableError) handleAiUnreachable();
        // Any other failure just leaves this card without a sentence —
        // the quick auto-advance timer below is still correct for it.
      } finally {
        if (backfillingForRef.current === word.id) backfillingForRef.current = null;
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word, currentRound, exampleSentence, settings]);

  const loadCurrent = (w: Word, mode: RoundMode) => {
    // A still-pending "speak the word 550ms after the chime" call from the
    // PREVIOUS card (see submitResult) must not go off now, over whatever
    // this new card turns out to be — a real candidate for "I only hear
    // the chime, not the word" on a fast advance that outraces the delay
    // (the AbortError-guarded speakWord itself already protects against
    // an even later stray call, but this closes the gap for the timer
    // never even getting that far).
    clearTimeout(pendingWordAudioTimer.current);
    const progress = getWordProgress(w.id);
    const stage = (progress.mascotStage ?? 'puppy') as 'puppy' | 'short' | 'medium';
    // A 'short'-stage word never reaches here in review mode — it's fully
    // handled by its own reversed-MCQ batch checkpoint before the
    // round-ladder is ever entered (see REVIEW_PLAN's own comment), so
    // this narrowing is safe.
    const plan = REVIEW_PLAN[stage === 'medium' ? 'medium' : 'puppy'];
    const round = mode === 'review' ? (reviewRoundsRef.current[w.id] ?? plan.startRound) : progress.round;
    setCurrentRound(round);
    setRoundRange(mode === 'review' ? [plan.startRound, plan.capRound] : [1, 2]);
    setActiveChunk(mode === 'review' ? chunkForStage(stage) : 1);
    // Study's round 1 is listen-and-fill-half (see isStudyListenFill) —
    // the same half-hidden letters review's round 2 uses.
    const h = generateHint(w, mode === 'study' && round === 1 ? 2 : round);
    const chars = [...w.de];
    setHint(h);
    setValues(chars.map((c, i) => (h[i] ? '' : c)));
    setArticleValues(['', '', '']);
    setFeedback(null);
    setBuildingSentence(false);
    justCompletedRef.current = false;
    setAttemptKey(k => k + 1);
    setExampleSentence(progress.exampleSentence ?? null);
    setSentenceResult(null);
    setSentenceInput('');
    setWordStatus(mode === 'review' ? 'Review' : (progress.lastPracticed && progress.lastPracticed !== today() ? 'Continuing' : 'New'));
    // Hearing the word IS study round 1's prompt, so it always plays.
    if (mode === 'study' && round === 1) speakWord(w);
    // Round 4 is only ever reached in review mode (medium stage's final,
    // no-hint review — see REVIEW_PLAN) and audio IS this round's prompt
    // now, not an optional pronunciation aid, so it always plays on load
    // regardless of the autoPlayAudio setting.
    // With a listening sentence ready, the sentence is the prompt instead.
    const listen = mode === 'review' && round === 4 ? cachedListening(w) : null;
    setListening(listen);
    setListenInput('');
    setListenReported(false);
    if (mode === 'review' && round === 4) {
      if (listen) playRecording(listen.audioUrl, listen.sentence);
      else speakWord(w);
    }
  };

  function enterRoundsPhase(ds: DailySession, mode: RoundMode) {
    const ids = mode === 'study' ? ds.studyWordIds : ds.reviewWordIds;
    // Resume the exact in-session order if one was already persisted (see
    // studyQueueIds/reviewQueueIds); only the very first entry into this
    // phase this session falls back to computing it fresh from `ids`.
    const persistedQueueIds = mode === 'study' ? ds.studyQueueIds : ds.reviewQueueIds;
    const isFirstEntryToday = persistedQueueIds === undefined;
    const sourceIds = persistedQueueIds !== undefined ? persistedQueueIds : ids;
    let pending = sourceIds.filter(id => !isRoundsDone(id, mode));
    // A "Continuing" word (started introduction on a previous day, already
    // past round 1) would otherwise sit wherever buildStudyWords happened to
    // place it — often near the front, since it's prioritized for
    // *inclusion* in today's batch. Sorting round-1-needing words first, just
    // once at the start of today's session, means the learner meets every
    // brand-new word before any carryover word's round-2+ continuation —
    // independent of the MCQ checkpoint below, which is now scoped to just
    // the round-1-needing words (see studyRound1NeededIds) rather than
    // studyWordIds as a whole.
    let studyRound1NeededIds: string[] | undefined;
    if (mode === 'study' && isFirstEntryToday) {
      // A word that started introduction on an EARLIER day but never
      // finished it (no mascotStage, already past round 1) restarts from
      // round 1 — copy/sentence, then the meaning checkpoint — like any
      // new word. Otherwise it jumped straight to the old round-2 spelling
      // card, which isn't part of introduction any more (a real report:
      // "some words directly start with the second round"; mostly words
      // left mid-introduction back when round 2 still existed). A word
      // whose round 1 was done earlier TODAY is a resume and is left alone.
      for (const id of ids) {
        const p = getWordProgress(id);
        if (!p.mascotStage && p.round > 1 && p.lastPracticed !== today()) {
          saveWordProgress({ ...p, round: 1 });
        }
      }
      const progress = getAllProgress();
      pending = [...pending].sort((a, b) => (progress[a]?.round ?? 1) - (progress[b]?.round ?? 1));
      // Captured once, right here — see DailySession.studyRound1NeededIds
      // for why the MCQ checkpoint needs this narrower set instead of all
      // of studyWordIds.
      studyRound1NeededIds = ids.filter(id => (progress[id]?.round ?? 1) === 1);
    } else if (mode === 'study' && !ds.studyMcqDone) {
      // Resuming before every new word has had its round 1: those words
      // come first again (stable — their saved order is kept). The queue is
      // only saved on Next, so leaving from a correction screen used to
      // bring that just-finished word back first, now at its round-2
      // spelling card, ahead of the words still waiting for a sentence
      // (a real report: "it showed the first word again in spelling mode").
      const progress = getAllProgress();
      pending = [...pending].sort((a, b) => ((progress[a]?.round ?? 1) === 1 ? 0 : 1) - ((progress[b]?.round ?? 1) === 1 ? 0 : 1));
    }
    const words = wordsById(pending);
    setQueue(words);
    setTotalWords(ids.length);
    // Restored from the persisted session (see DailySession.reviewRounds)
    // rather than reset to {} unconditionally — this function re-runs on
    // every remount (navigating away and back, e.g. to change a Settings
    // toggle), and a hard reset here used to silently rewind any
    // in-progress review word back to its milestone's starting round.
    reviewRoundsRef.current = { ...(ds.reviewRounds ?? {}) };
    const withQueue: DailySession = mode === 'study'
      ? { ...ds, studyQueueIds: pending, ...(studyRound1NeededIds !== undefined ? { studyRound1NeededIds } : {}) }
      : { ...ds, reviewQueueIds: pending };
    persistSession(withQueue);
    if (words.length > 0) {
      loadCurrent(words[0], mode);
    } else if (mode === 'study') {
      finishStudyRounds(withQueue);
    } else {
      finishReviewRounds(withQueue);
    }
  }

  // Pre-review reminder for every puppy/medium-stage review word (see
  // reviewMcqQueueIds — 'short'-stage words never appear here, they get
  // their own reversed-direction checkpoint below instead) — retried
  // until a clean pass: once the queue drains, a non-empty
  // reviewMcqWrongIds becomes the next (reshuffled) pass, same mechanic
  // as enterStudyMcqPhase below. Once BOTH this and the reversed
  // checkpoint (if any) are done, continues into the round-ladder.
  function enterReviewMcqPhase(ds: DailySession) {
    if (ds.reviewMcqQueueIds.length === 0) {
      if (ds.reviewMcqWrongIds.length > 0) {
        const next: DailySession = { ...ds, reviewMcqQueueIds: shuffled(ds.reviewMcqWrongIds), reviewMcqWrongIds: [] };
        persistSession(next);
        enterReviewMcqPhase(next);
        return;
      }
      if (ds.reviewMcqReversedQueueIds.length > 0) {
        const next: DailySession = { ...ds, phase: 'review-mcq-reversed' };
        persistSession(next);
        enterReviewMcqReversedPhase(next);
        return;
      }
      const next: DailySession = { ...ds, phase: 'review-rounds' };
      persistSession(next);
      enterRoundsPhase(next, 'review');
      return;
    }
    const w = wordsById([ds.reviewMcqQueueIds[0]])[0];
    if (!w) {
      const next: DailySession = { ...ds, reviewMcqQueueIds: ds.reviewMcqQueueIds.slice(1) };
      persistSession(next);
      enterReviewMcqPhase(next);
      return;
    }
    const { correct, choices } = buildMcqChoices(w, mcqSeenRef.current[w.id] ?? []);
    mcqSeenRef.current[w.id] = [...(mcqSeenRef.current[w.id] ?? []), ...choices];
    setMcqCurrent({ word: w, correct, choices });
  }

  // 'short'-stage review's ONLY checkpoint (see REVIEW_PLAN/SessionPhase's
  // own comments) — reversed-direction MCQ, same retry-until-clean
  // mechanic as enterReviewMcqPhase above, but a fully separate queue/
  // phase so the two directions never mix on the same screen. Unlike
  // that forward checkpoint (pure reinforcement), a correct answer here
  // is what actually advances short -> medium — see
  // handleReviewMcqReversedAnswer. Ends by continuing into the
  // round-ladder, same as enterReviewMcqPhase's own tail (by the time
  // this drains, every 'short'-stage word has already passed and moved
  // on to 'medium' with a future nextReviewDue, so isRoundsDone
  // naturally skips them there without any extra filtering needed).
  function enterReviewMcqReversedPhase(ds: DailySession) {
    if (ds.reviewMcqReversedQueueIds.length === 0) {
      if (ds.reviewMcqReversedWrongIds.length > 0) {
        const next: DailySession = { ...ds, reviewMcqReversedQueueIds: shuffled(ds.reviewMcqReversedWrongIds), reviewMcqReversedWrongIds: [] };
        persistSession(next);
        enterReviewMcqReversedPhase(next);
        return;
      }
      const next: DailySession = { ...ds, phase: 'review-rounds' };
      persistSession(next);
      enterRoundsPhase(next, 'review');
      return;
    }
    const w = wordsById([ds.reviewMcqReversedQueueIds[0]])[0];
    if (!w) {
      const next: DailySession = { ...ds, reviewMcqReversedQueueIds: ds.reviewMcqReversedQueueIds.slice(1) };
      persistSession(next);
      enterReviewMcqReversedPhase(next);
      return;
    }
    // getSettings() directly, not the `settings` state variable -- a
    // session resuming STRAIGHT into this phase on a fresh page load
    // calls this synchronously from the same mount effect that just
    // called setSettings(), before React has actually applied that
    // state update -- `settings` would silently still be its initial
    // null there, wrongly falling back to English rather than the
    // learner's real nativeLanguage. getSettings() reads localStorage
    // directly, no state-timing race to fall into.
    const { correct, choices } = buildReverseMcqChoices(w, getSettings().nativeLanguage, mcqSeenRef.current[w.id] ?? []);
    mcqSeenRef.current[w.id] = [...(mcqSeenRef.current[w.id] ?? []), ...choices];
    setMcqCurrent({ word: w, correct, choices });
  }

  // Round-1.5 checkpoint — introduction's ONLY remaining test once round 1
  // is done (owner call: round 2's half-hint typing is gone from
  // introduction entirely). Reversed-direction MCQ (German shown, pick
  // its meaning — see WordMeaningChoiceCard), and this is now what
  // actually completes introduction (handleStudyMcqAnswer's own correct
  // branch calls applyResult/recordMilestonePass), not just reinforcement
  // the way review's own forward-direction MCQ checkpoint still is. Same
  // retry-until-clean mechanic as review's own MCQ above — a wrong pick
  // does NOT demote anything, it just requeues into studyMcqWrongIds for
  // another attempt (fresh distractors) once the current pass drains, so
  // a stumble here costs another question later in the batch, never a
  // trip back to round 1. Ends by continuing the round ladder (which, for
  // a brand new word, will find nothing left to do and fall straight
  // through to finishStudyRounds — see enterRoundsPhase's own tail; a
  // rare pre-existing word already mid-introduction at round 2 from
  // before this changed is the one case that still has something left
  // there).
  function enterStudyMcqPhase(ds: DailySession) {
    if (ds.studyMcqQueueIds.length === 0) {
      if (ds.studyMcqWrongIds.length > 0) {
        const next: DailySession = { ...ds, studyMcqQueueIds: shuffled(ds.studyMcqWrongIds), studyMcqWrongIds: [] };
        persistSession(next);
        enterStudyMcqPhase(next);
        return;
      }
      const next: DailySession = { ...ds, phase: 'study-rounds' };
      persistSession(next);
      enterRoundsPhase(next, 'study');
      return;
    }
    const w = wordsById([ds.studyMcqQueueIds[0]])[0];
    if (!w) {
      const next: DailySession = { ...ds, studyMcqQueueIds: ds.studyMcqQueueIds.slice(1) };
      persistSession(next);
      enterStudyMcqPhase(next);
      return;
    }
    // getSettings() directly, not the `settings` state variable -- a
    // session resuming STRAIGHT into this phase on a fresh page load
    // calls this synchronously from the same mount effect that just
    // called setSettings(), before React has actually applied that
    // state update -- `settings` would silently still be its initial
    // null there, wrongly falling back to English rather than the
    // learner's real nativeLanguage. getSettings() reads localStorage
    // directly, no state-timing race to fall into.
    const { correct, choices } = buildReverseMcqChoices(w, getSettings().nativeLanguage, mcqSeenRef.current[w.id] ?? []);
    mcqSeenRef.current[w.id] = [...(mcqSeenRef.current[w.id] ?? []), ...choices];
    setMcqCurrent({ word: w, correct, choices });
  }

  // --- Mount: load today's session (Home always creates one before routing
  // here) and resume at whatever phase it's at. ---
  useEffect(() => {
    const s = getSettings();
    setSettings(s);
    todayCountedAtStart.current = isTodayAPetAgeDay();
    const ds = getDailySession();
    if (!ds) { setReady(true); return; }

    // Idempotent: a batch that was empty from the very start still needs its
    // goal marked done, since its phase never visits the normal completion
    // transition that would otherwise do this.
    if (ds.studyWordIds.length === 0 && !isStudyGoalDoneToday()) markStudyGoalDone(0);
    if (ds.reviewWordIds.length === 0 && !isReviewGoalDoneToday()) markReviewGoalDone(0);

    setSession(ds);
    // Imported/added words have no pre-recorded clip — generate any missing
    // ones now, in the background, so their cards and multiple-choice
    // questions play the real voice rather than the browser's.
    prefetchWordAudio(wordsById([...ds.studyWordIds, ...ds.reviewWordIds]));
    // The 3rd review's listening sentences (strong-stage words), prepared
    // now in the background so their cards never wait.
    const progressNow = getAllProgress();
    prefetchListening(wordsById(ds.reviewWordIds).filter(w => progressNow[w.id]?.mascotStage === 'medium'), getSettings().level);
    if (ds.phase === 'study-mcq') enterStudyMcqPhase(ds);
    else if (ds.phase === 'study-rounds') beginStudy(ds);
    else if (ds.phase === 'review-mcq') enterReviewMcqPhase(ds);
    else if (ds.phase === 'review-mcq-reversed') enterReviewMcqReversedPhase(ds);
    else if (ds.phase === 'review-rounds') enterRoundsPhase(ds, 'review');
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A past-tense step whose next verb can't be shown (gone from the word
  // list since, or its forms changed) skips it rather than sticking.
  useEffect(() => {
    if (session?.phase !== 'review-past-tense') return;
    const verb = wordsById((session.pastTenseQueueIds ?? []).slice(0, 1))[0];
    if (verb && perfectFormOf(verb)) return;
    const rest = (session.pastTenseQueueIds ?? []).slice(1);
    persistSession(rest.length > 0
      ? { ...session, pastTenseQueueIds: rest }
      : { ...session, pastTenseQueueIds: [], pastTenseDone: true, phase: 'report' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.phase, session?.pastTenseQueueIds]);

  // --- report phase: auto-skip when nothing upgraded (same routing as its
  // own "Continue" button — onward into study if there's any today, since
  // review runs first now, otherwise straight to congrats) ---
  useEffect(() => {
    if (!session || session.phase !== 'report') return;
    const total = Object.values(session.earnedUpgrades).reduce((a, b) => a + (b ?? 0), 0);
    if (total === 0) handleContinueFromReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.phase]);

  // Real, confirmed report: a learner reviewed 17 words, reached this
  // report screen, then left shortly after (tapping Continue first, but
  // still gone within the debounce/flush window in some cases) and later
  // found only 1 of those 17 reflected in their synced points. The
  // regular debounced scheduleSync + visibilitychange/pagehide flush
  // (see lib/sync.ts) should already cover this, but reaching this report
  // screen is exactly the moment a whole batch of review progress is
  // freshest and about to matter most (it's what the Leaderboard/points
  // this learner is about to go look at will reflect) — an immediate,
  // awaited push right here closes whatever gap let that debounced path
  // miss most of a batch, without waiting on a timer or a page-hide event
  // that may fire later than the learner actually leaves.
  useEffect(() => {
    if (session?.phase === 'report' || session?.phase === 'congrats') syncNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.phase]);

  // --- congrats phase: fire streak/congrats bookkeeping once, then show the modal ---
  useEffect(() => {
    if (!session || session.phase !== 'congrats') return;
    const stats = getDailyStats();
    if (stats.studyDone && stats.reviewDone && !stats.congratsShown) {
      touchStreak();
      markCongratsShown();
    }
    // Snapshot BEFORE showing the modal (see congratsStats' own comment) —
    // markCongratsShown() above doesn't change studiedCount/reviewedCount,
    // so re-reading here isn't required for correctness, just consistent
    // with "the numbers this effect just looked at are the ones shown".
    setCongratsStats(stats);
    setShowCongrats(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.phase]);

  // sentenceForHistory carries the learner's own typed attempt alongside the
  // correction, purely for the Back button's read-only replay below — it's
  // never written into WordProgress (extra is the only thing that is).
  const submitResult = (
    correct: boolean,
    extra?: Partial<WordProgress>,
    sentenceForHistory?: { sentence: string; wordForm: string; englishPrompt?: string; englishPromptZh?: string; userInput: string; isDirect?: boolean },
  ) => {
    if (!session || !word || !settings || feedback !== null) return;
    const progress = getWordProgress(word.id);
    const beforeStage = progress.mascotStage;
    setCardHistory(h => [...h, {
      word, roundMode, round: currentRound, roundRange, activeChunk, wordStatus, correct, sentence: sentenceForHistory ?? null,
      contextSentence: currentRound > 1 ? (exampleSentence ?? null) : null,
    }]);

    if (roundMode === 'review') {
      const outcome = applyReviewResult(progress, correct, currentRound);
      if (outcome.isFinal) delete reviewRoundsRef.current[word.id];
      else reviewRoundsRef.current[word.id] = outcome.nextRound;

      saveWordProgress(outcome.progress);
      scheduleSync();
      // Only once this word's review is actually DONE for today
      // (isFinal) — confirmed real: logging on every submission counted
      // a word the learner started but hadn't finished (still mid-retry
      // after a wrong answer, still sitting in the queue) as "reviewed"
      // on the Progress page calendar, which didn't match reality (their
      // own daily-goal counts still showed it as not-yet-done).
      if (outcome.isFinal) logWordActivity(word.id, 'reviewed');
      setFeedback(correct);
      justCompletedRef.current = outcome.isFinal;

      // Always persists the ref's new state (see DailySession.reviewRounds)
      // — folded into one persistSession call together with the earned-
      // upgrade bump, rather than two separate calls, since a second call
      // spreading the same (still-stale, pre-rerender) `session` variable
      // would silently undo whatever the first call had just changed.
      const stage = outcome.progress.mascotStage;
      const earnedUpgrade = !!(outcome.isFinal && outcome.scored && correct && stage && beforeStage !== stage);
      persistSession({
        ...session,
        reviewRounds: { ...reviewRoundsRef.current },
        ...(earnedUpgrade ? { earnedUpgrades: { ...session.earnedUpgrades, [stage!]: (session.earnedUpgrades[stage!] ?? 0) + 1 } } : {}),
      });
      if (earnedUpgrade) addEarnedUpgrade(stage!);
    } else {
      const updated = { ...applyResult(progress, correct), ...extra };
      // A correct submission here normally means "done with the round-
      // ladder, hand off to the reversed-MCQ batch" (round 1 -- see
      // applyResult's own comment on why a bare promotion to round 2
      // doesn't render anywhere any more, and enterStudyMcqPhase for what
      // completes introduction instead). The one exception: a rare
      // pre-existing word already mid-introduction at round 2 from before
      // that changed (still shown via the old round-2 typing UI) that
      // just got demoted BACK to round 1 by a wrong answer there (see the
      // round-ladder's own copy-mode rendering, gated on `exampleSentence`
      // already existing) -- a correct redo there only re-promotes it to
      // round 2 (applyResult's own round<2 branch), it does NOT complete
      // introduction, so treating `correct` alone as "done" here skipped
      // that word's real round-2 retest entirely and silently dropped it
      // from the ladder (confirmed real: reported as "gets demoted to
      // level 1 [copy the word], then never returns to level 2 [half-
      // hinted]"). Recognized by `exampleSentence` already being set
      // BEFORE this submission -- the only way a round-1 card can have
      // one at all is exactly this demoted-back case (a genuine first
      // pass never has one yet, see the JSX's own currentRound===1 gate).
      // A word restarted at round 1 today (see enterRoundsPhase) can carry
      // an old saved sentence too, but it's a genuine round-1 pass that
      // hands off to the meaning checkpoint, not this redo case.
      const isDemotedRoundTwoRedo = currentRound === 1 && !!exampleSentence
        && !(session.studyRound1NeededIds ?? []).includes(word.id);
      const completed = isDemotedRoundTwoRedo ? correct && !!updated.mascotStage : correct;
      const earnedBadge = updated.studiedTimes > progress.studiedTimes;

      saveWordProgress(updated);
      scheduleSync();
      // earnedBadge is the exact submission that completes round-1
      // introduction (mascotStage reaches 'puppy' for the first time) — the
      // Progress page calendar's "learned" bucket; any other CORRECT study
      // attempt on this word today (e.g. round 1 -> round 2, not yet
      // earning the badge) is "reviewed" instead, same as review-mode's
      // own submissions above. A wrong answer doesn't log anything —
      // same reasoning as the review branch: it didn't actually finish
      // anything for this word today.
      if (correct) logWordActivity(word.id, earnedBadge ? 'learned' : 'reviewed');
      setFeedback(correct);
      justCompletedRef.current = completed;

      if (earnedBadge) {
        persistSession({ ...session, earnedPuppies: session.earnedPuppies + 1 });
        addEarnedPuppy();
      }
    }

    // A round-1 sentence-writing/direct-sentence submission always calls
    // this with correct=true (see this function's own params — there's no
    // real pass/fail for a translation attempt, just a correction), so it
    // must NOT get this generic chime: that would fire on every attempt,
    // "perfect" or not. The sentence-writing case already has its own
    // chime, gated on the correction actually being perfect (see
    // SentenceExercise's own effect); the direct-sentence (copy mode)
    // case never had a real attempt to judge at all, so no chime. Real
    // bug caught live: checking only `exampleSentence` here missed the
    // IMPERFECT half of a real sentence-writing submission entirely
    // (extra carries `lastMistake` then, not `exampleSentence`, which is
    // only ever set on a perfect one) — so an imperfect attempt fell
    // through to fire this generic chime anyway (audibly wrong: chiming
    // on a WRONG answer) AND scheduled a redundant playWord() call
    // racing against SentenceExercise's own already-correctly-silent
    // effect for that same submission, which real reports connect to the
    // sentence's speaker button going completely unresponsive afterward.
    const isSentenceOrDirectSubmission = currentRound === 1 && !!(extra?.exampleSentence || extra?.lastMistake);
    // The round-1 translate exercise already auto-plays the corrected
    // sentence itself (see SentenceExercise) — playing the bare word here
    // too would overlap it. Gated on isSentenceOrDirectSubmission (not just
    // `!extra?.exampleSentence`, which the chime condition above already
    // moved past) — real bug caught live: the exampleSentence-only check
    // missed the IMPERFECT half of a sentence-writing submission the exact
    // same way the chime's own check used to (extra carries `lastMistake`
    // then, not `exampleSentence`), so a wrong translation attempt played
    // BOTH the bare word here AND SentenceExercise's own spoken correction
    // at the same time. Every actual spelling card (round 2+, study or
    // review) still always confirms pronunciation right after Check
    // regardless of the autoPlayAudio setting and regardless of right/
    // wrong — hearing the correct word immediately after attempting to
    // spell it is the whole point, not something that setting should gate.
    //
    // On a CORRECT answer, the chime plays first and the word's own
    // pronunciation is delayed a beat behind it — playing both at the
    // same instant made the chime intermittently inaudible, and the
    // order also just reads better: "yes, correct" before "here's how
    // it's said".
    const playWord = () => {
      if (!isSentenceOrDirectSubmission) speakWord(word);
    };
    if (correct && !isSentenceOrDirectSubmission) {
      playCorrectChime();
      clearTimeout(pendingWordAudioTimer.current);
      pendingWordAudioTimer.current = setTimeout(playWord, 550);
    } else {
      playWord();
    }
  };

  // The listening step's Check: the form heard in the sentence.
  const handleListenCheck = () => {
    if (!listening || feedback !== null) return;
    listenRef.current?.blur();
    stopSpeech();
    submitResult(checkAnswer(listening.answer, listenInput));
  };

  // Check works with blanks left (a learner with no idea can still see
  // the answer — it just counts as a miss); Enter waits for a full fill so
  // a stray double-Enter can't fail the next card unseen.
  const handleSubmit = () => {
    if (!word) return;
    // Same reasoning as SentenceExercise's own handleSubmit -- dismiss the
    // on-screen keyboard the moment Check fires instead of leaving it up
    // until the learner taps away themselves.
    activeInputRef.current?.blur();
    // The final no-hint review round (round 4) autoplays the word's own
    // audio as its prompt (see loadCurrent), possibly still mid-playback
    // (or mid word-repeat) the instant a fast learner hits Check — a real
    // report of the correct-chime going silent right after answering
    // there traces to competing audio at that exact moment (the Web Audio
    // API chime and an active HTMLMediaElement clip don't always mix
    // cleanly, especially on mobile). Stopping any in-flight word audio
    // first, before submitResult's own chime-then-word sequence begins,
    // gives the chime a clean stage regardless of how fast the answer came.
    stopSpeech();
    const wordRight = checkAnswer(word.de, values.join(''));
    const articleGuess = articleValues.join('').toLowerCase();
    const articleRight = !needsArticle || articleGuess === word.article;
    // Chime lives in submitResult now, sequenced ahead of the word's own
    // pronunciation (see its own comment) — playing it here too would
    // double it up.
    submitResult(wordRight && articleRight);
  };

  // The optional sentence step's result (see buildingSentence): saved the
  // same way the old required round-1 sentence was — a perfect attempt
  // becomes the word's example sentence, an imperfect one goes to the
  // Notebook for a redo — plus 1 coin, once per word per session.
  const sentenceBonusIdsRef = useRef(new Set<string>());
  function handleSentenceBonus(
    correction: { sentence: string; wordForm: string; englishPrompt?: string; englishPromptZh?: string },
    userInput: string,
  ) {
    if (!word) return;
    setSentenceResult(correction);
    const perfect = diffAgainstAttempt(userInput, correction.sentence).perfect;
    const at = new Date().toISOString();
    saveWordProgress({
      ...getWordProgress(word.id),
      ...(perfect ? { exampleSentence: { ...correction, at }, lastMistake: undefined } : {
        lastMistake: {
          englishPrompt: correction.englishPrompt,
          englishPromptZh: correction.englishPromptZh,
          userInput,
          correctedSentence: correction.sentence,
          wordForm: correction.wordForm,
          at,
        },
      }),
    });
    scheduleSync();
    if (!sentenceBonusIdsRef.current.has(word.id)) {
      sentenceBonusIdsRef.current.add(word.id);
      void recordSentenceBonus();
    }
  }
  // A deliberate "give me more help" request — demotes one round (more
  // scaffolding) instead of retrying the same round the way a wrong typed
  // answer does. Not available at round 1 (nothing lower to demote to); the
  // button itself is hidden then. Counts as a mistake for SRS purposes, same
  // as a wrong answer, since the learner didn't recall it unaided.
  const handleHint = () => {
    if (!word || feedback !== null || currentRound <= 1) return;
    const progress = getWordProgress(word.id);
    // Review's own demotion isn't a plain "one step back" any more now
    // that round 3 is gone (see demoteReviewRound's own comment for why
    // medium jumps straight to round 2 instead of a contiguous -1) —
    // requestHint's generic demoteRound is still exactly right for
    // study's own legacy round-2 carryover case, so only review branches
    // away from it here.
    const touched = { ...progress, lastPracticed: today() };
    const nextRound = roundMode === 'review'
      ? demoteReviewRound(currentRound)
      : requestHint(progress, currentRound).nextRound;
    const updated = roundMode === 'study' ? { ...touched, round: nextRound } : touched;
    saveWordProgress(updated);
    scheduleSync();
    if (roundMode === 'review' && session) {
      reviewRoundsRef.current[word.id] = nextRound;
      persistSession({ ...session, reviewRounds: { ...reviewRoundsRef.current } });
    }

    setCurrentRound(nextRound);
    const h = generateHint(word, nextRound);
    const chars = [...word.de];
    setHint(h);
    setValues(chars.map((c, i) => (h[i] ? '' : c)));
    setArticleValues(['', '', '']);
    setAttemptKey(k => k + 1);
  };

  // The matching-quiz recap, at the true end of either study or review —
  // pages are fully padded to 5 (or fewer, only if the whole batch is under
  // 5) up front, so the queue is just consumed 5 at a time — see
  // currentMatchingPage/handleMatchingPageComplete.
  function enterMatchingPhase(ds: DailySession, mode: RoundMode) {
    const wordIds = mode === 'study' ? ds.studyWordIds : ds.reviewWordIds;
    persistSession({
      ...ds,
      phase: mode === 'study' ? 'study-matching' : 'review-matching',
      ...(mode === 'study' ? { studyMatchingDone: true } : { reviewMatchingDone: true }),
      matchingQueueIds: buildMatchingPages(wordIds).flat(),
    });
  }

  // Shared by finishStudyRounds and the matching-quiz recap's own
  // completion — whichever gets there second is what actually continues
  // past study. Study is always the LAST block of the day now (review runs
  // first — see startDailySession), so there's nothing left to route to
  // afterward except the "N words learned" summary itself; its own
  // "Continue" button (handleFinishStudy) takes it from there to congrats.
  function proceedPastStudy(ds: DailySession) {
    persistSession({ ...ds, phase: 'study-done' });
  }

  // Day 1 truly complete for every word in today's batch (round 2 passed —
  // see isRoundsDone's study branch) — the matching-quiz recap runs once,
  // here at the actual end, before the "N words learned" summary.
  // Introduction no longer ends with a matching-quiz recap (owner call —
  // it's round 1 -> the reversed-MCQ batch, full stop) — straight to the
  // "N words learned" summary. enterMatchingPhase/'study-matching' are
  // left in place (just never entered by a new session any more) purely
  // so a session that happened to already be mid-recap at the exact
  // moment this changed still finishes cleanly instead of crashing.
  function finishStudyRounds(ds: DailySession) {
    markStudyGoalDone(ds.studyWordIds.length);
    proceedPastStudy(ds);
  }

  // Every review word has reached its own milestone's cap round — same
  // matching-quiz recap as study, then straight to the report card. Review
  // runs FIRST in the day (see startDailySession) — the report card's own
  // "Continue" button (handleContinueFromReport) is what takes it onward
  // into study, so no separate interim screen is needed here either.
  function finishReviewRounds(ds: DailySession) {
    markReviewGoalDone(ds.reviewWordIds.length);
    if (!ds.reviewMatchingDone) {
      enterMatchingPhase(ds, 'review');
      return;
    }
    finishReview(ds);
  }

  // Review's last step before the report: a few of today's review verbs
  // in the Perfekt, when the learner has it on (see lib/pastTense.ts).
  function finishReview(ds: DailySession) {
    if (!ds.pastTenseDone && pastTenseEnabled()) {
      const verbs = pickPastTenseVerbs(wordsById(ds.reviewWordIds));
      if (verbs.length > 0) {
        persistSession({
          ...ds, phase: 'review-past-tense',
          pastTenseQueueIds: verbs.map(v => v.id), pastTenseRetriedIds: [], pastTenseTotal: verbs.length,
        });
        return;
      }
    }
    persistSession({ ...ds, phase: 'report' });
  }

  // A miss goes to the back of the step once, like the meaning quizzes.
  function handlePastTenseDone(correct: boolean) {
    if (!session) return;
    const [id, ...rest] = session.pastTenseQueueIds ?? [];
    if (!id) return;
    recordPastTense(id, correct);
    const retried = session.pastTenseRetriedIds ?? [];
    const retry = !correct && !retried.includes(id);
    const queue = retry ? [...rest, id] : rest;
    if (queue.length === 0) {
      persistSession({ ...session, pastTenseQueueIds: [], pastTenseDone: true, phase: 'report' });
      return;
    }
    persistSession({
      ...session,
      pastTenseQueueIds: queue,
      pastTenseRetriedIds: retry ? [...retried, id] : retried,
      pastTenseTotal: (session.pastTenseTotal ?? queue.length) + (retry ? 1 : 0),
    });
  }

  // Retried until a clean pass — see enterReviewMcqPhase.
  function handleReviewMcqAnswer(correct: boolean) {
    if (!session || !mcqCurrent) return;
    // No playCorrectChime() here -- TranslationChoiceCard already plays it
    // the moment a correct choice is picked, not when Next is eventually
    // clicked.
    const next: DailySession = {
      ...session,
      reviewMcqQueueIds: session.reviewMcqQueueIds.slice(1),
      reviewMcqWrongIds: correct ? session.reviewMcqWrongIds : [...session.reviewMcqWrongIds, mcqCurrent.word.id],
    };
    setMcqCurrent(null);
    persistSession(next);
    enterReviewMcqPhase(next);
  }

  // Retried until a clean pass — see enterReviewMcqReversedPhase. Unlike
  // handleReviewMcqAnswer (pure reinforcement, never touches progress), a
  // CORRECT answer here is what actually advances 'short' -> 'medium' —
  // this phase is short-stage review's ONLY checkpoint, there's no
  // round-ladder step behind it the way puppy/medium still have. A WRONG
  // answer touches nothing at all (no schedule change) — it just
  // requeues into reviewMcqReversedWrongIds same as always, so a stumble
  // costs another question later in this same batch.
  // WordMeaningChoiceCard's own "Can't listen right now? Show the word"
  // fallback — once tapped, every OTHER audio-first MCQ_reversed question
  // today (study or review) also starts pre-revealed, rather than making
  // the learner tap the same escape hatch again for every single word.
  function handleRevealMcqReversed() {
    if (!session || session.mcqReversedRevealed) return;
    persistSession({ ...session, mcqReversedRevealed: true });
  }

  function handleReviewMcqReversedAnswer(correct: boolean) {
    if (!session || !mcqCurrent) return;
    const word = mcqCurrent.word;
    if (correct) {
      const progress = getWordProgress(word.id);
      const updated = recordMilestonePass({ ...progress, lastPracticed: today() }, 'medium');
      saveWordProgress(updated);
      scheduleSync();
      logWordActivity(word.id, 'reviewed');
      addEarnedUpgrade('medium');
    }
    const next: DailySession = {
      ...session,
      reviewMcqReversedQueueIds: session.reviewMcqReversedQueueIds.slice(1),
      reviewMcqReversedWrongIds: correct ? session.reviewMcqReversedWrongIds : [...session.reviewMcqReversedWrongIds, mcqCurrent.word.id],
      ...(correct ? { earnedUpgrades: { ...session.earnedUpgrades, medium: (session.earnedUpgrades.medium ?? 0) + 1 } } : {}),
    };
    setMcqCurrent(null);
    persistSession(next);
    enterReviewMcqReversedPhase(next);
  }

  // Retried until a clean pass — see enterStudyMcqPhase. Unlike
  // handleReviewMcqAnswer (pure reinforcement, never touches progress),
  // a CORRECT answer here is what actually completes introduction now —
  // this phase only ever gets a word once its round-1 pass has already
  // set progress.round to 2 (see advanceStudyQueue's own gate), so
  // applyResult's cap-round branch always resolves to recordMilestonePass
  // here, exactly the way a clean round-2 typing pass used to. A WRONG
  // answer touches nothing at all (no demotion) — it just requeues into
  // studyMcqWrongIds same as always, so a stumble costs another question
  // later in this same batch, never a trip back to round 1.
  function handleStudyMcqAnswer(correct: boolean) {
    if (!session || !mcqCurrent) return;
    const word = mcqCurrent.word;
    let earnedBadge = false;
    if (correct) {
      const progress = getWordProgress(word.id);
      const updated = applyResult(progress, true);
      earnedBadge = updated.studiedTimes > progress.studiedTimes;
      saveWordProgress(updated);
      scheduleSync();
      // Same "learned" vs "reviewed" distinction submitResult's own study
      // branch draws — earnedBadge is the exact answer that completes
      // introduction (mascotStage reaches 'puppy' for the first time).
      logWordActivity(word.id, earnedBadge ? 'learned' : 'reviewed');
      if (earnedBadge) addEarnedPuppy();
    }
    // See handleReviewMcqAnswer's own comment -- TranslationChoiceCard
    // (and WordMeaningChoiceCard, the same way) already played the chime
    // on pick.
    const next: DailySession = {
      ...session,
      studyMcqQueueIds: session.studyMcqQueueIds.slice(1),
      studyMcqWrongIds: correct ? session.studyMcqWrongIds : [...session.studyMcqWrongIds, mcqCurrent.word.id],
      // Folded into this same persistSession call, not a separate one —
      // see submitResult's own review branch for why a second call
      // spreading the same (still-stale, pre-rerender) `session` would
      // silently undo the queue update just made above.
      ...(earnedBadge ? { earnedPuppies: session.earnedPuppies + 1 } : {}),
    };
    setMcqCurrent(null);
    persistSession(next);
    enterStudyMcqPhase(next);
  }

  function advanceStudyQueue() {
    if (!session) return;
    const rest = queue.slice(1);
    if (!justCompletedRef.current) rest.push(queue[0]);
    continueStudyQueue(session, rest);
  }

  // The tail of advanceStudyQueue, split out so a Skip (handleSkipWord)
  // can continue from its own just-updated session/queue instead of the
  // pre-skip ones still in state.
  function continueStudyQueue(session: DailySession, rest: Word[]) {
    setQueue(rest);
    const restIds = rest.map(w => w.id);

    // The round-1.5 reversed-MCQ checkpoint (now what actually completes
    // introduction — see enterStudyMcqPhase) fires once, exactly when
    // every word that actually NEEDED a round-1 pass today has finished
    // it (a round-1 submission always promotes round 1 -> 2, so
    // "round >= 2" is that signal). Scoped to studyRound1NeededIds (see
    // its own comment), NOT the full studyWordIds — a "Continuing" carryover word already past
    // round 1 would otherwise satisfy this gate for free, firing the
    // checkpoint (and quizzing on that carryover word too) the moment a
    // single genuinely-new word finishes round 1, before the learner has
    // even reached the carryover words in today's queue.
    if (!session.studyMcqDone) {
      const progress = getAllProgress();
      const round1NeededIds = session.studyRound1NeededIds ?? session.studyWordIds;
      const allDoneRound1 = round1NeededIds.every(id => (progress[id]?.round ?? 1) >= 2);
      if (allDoneRound1) {
        const next: DailySession = {
          ...session, studyQueueIds: restIds, phase: 'study-mcq',
          studyMcqDone: true, studyMcqQueueIds: [...round1NeededIds],
        };
        persistSession(next);
        enterStudyMcqPhase(next);
        return;
      }
    }

    const next: DailySession = { ...session, studyQueueIds: restIds };
    persistSession(next);
    if (rest.length > 0) loadCurrent(rest[0], 'study');
    else finishStudyRounds(next);
  }

  function advanceReviewQueue() {
    if (!session) return;
    const rest = queue.slice(1);
    if (!justCompletedRef.current) rest.push(queue[0]);
    continueReviewQueue(session, rest);
  }

  function continueReviewQueue(session: DailySession, rest: Word[]) {
    setQueue(rest);
    const next: DailySession = { ...session, reviewQueueIds: rest.map(w => w.id) };
    persistSession(next);
    if (rest.length > 0) loadCurrent(rest[0], 'review');
    else finishReviewRounds(next);
  }

  // "I already know this" — available on every per-word card (round
  // ladder and all three MCQ checkpoints). Marks the word Mastered for good
  // (see markWordKnown) and takes it out of today's session entirely —
  // every queue, plus studyWordIds/reviewWordIds, so it doesn't come back
  // in a retry pass, the matching recap, Words in Context, or the day's
  // "N words learned/reviewed" counts — then carries on exactly as if the
  // card had been finished.
  function handleSkipWord(skipped: Word) {
    if (!session) return;
    stopSpeech();
    clearTimeout(pendingWordAudioTimer.current);
    saveWordProgress(markWordKnown(getWordProgress(skipped.id)));
    scheduleSync();
    const ds = sessionWithoutWord(session, skipped.id);
    reviewRoundsRef.current = { ...ds.reviewRounds };

    switch (session.phase) {
      case 'study-mcq':
        setMcqCurrent(null);
        persistSession(ds);
        enterStudyMcqPhase(ds);
        return;
      case 'review-mcq':
        setMcqCurrent(null);
        persistSession(ds);
        enterReviewMcqPhase(ds);
        return;
      case 'review-mcq-reversed':
        setMcqCurrent(null);
        persistSession(ds);
        enterReviewMcqReversedPhase(ds);
        return;
      case 'study-rounds':
      case 'review-rounds': {
        const rest = queue.filter(w => w.id !== skipped.id);
        setTotalWords(n => Math.max(0, n - 1));
        if (session.phase === 'study-rounds') continueStudyQueue(ds, rest);
        else continueReviewQueue(ds, rest);
        return;
      }
    }
  }

  const handleNext = () => {
    if (!session || !word) return;
    if (roundMode === 'review') {
      advanceReviewQueue();
      return;
    }
    advanceStudyQueue();
  };
  handleNextRef.current = handleNext;

  function currentMatchingPage(ds: DailySession): Word[] {
    return wordsById(ds.matchingQueueIds.slice(0, 5));
  }

  function handleMatchingPageComplete() {
    if (!session) return;
    setMatchingPageKey(k => k + 1);
    const remainingQueue = session.matchingQueueIds.slice(5);

    if (remainingQueue.length > 0) {
      persistSession({ ...session, matchingQueueIds: remainingQueue });
      return;
    }
    finishMatchingPhase(session);
  }

  // Reached from either study-matching or review-matching, at the true end
  // of that side's rounds — routes to whatever comes after each.
  function finishMatchingPhase(ds: DailySession) {
    if (ds.phase === 'study-matching') {
      proceedPastStudy(ds);
    } else {
      finishReview(ds);
    }
  }

  // The "N words learned" summary's own "Continue" button. Words in
  // Context used to be offered here; it's one of the bonus games now (see
  // WordsInContextGame), so study ends straight at congrats. Its two
  // phases below stay only so a session already mid-exercise finishes.
  function handleFinishStudy() {
    if (!session) return;
    persistSession({ ...session, phase: 'congrats' });
  }

  function handleSkipParagraph() {
    if (!session) return;
    persistSession({ ...session, phase: 'congrats' });
  }

  function handleStartParagraph() {
    if (!session) return;
    persistSession({ ...session, phase: 'study-paragraph', paragraphExerciseIndex: 0 });
  }

  // Advances past the batch currently showing -- to the next one if there
  // is one, otherwise congrats (same destination as skipping).
  function handleParagraphComplete() {
    if (!session) return;
    const batches = buildWordsInContextBatches(wordsById(session.studyWordIds), getSettings().level);
    const nextIndex = (session.paragraphExerciseIndex ?? 0) + 1;
    if (nextIndex < batches.length) {
      persistSession({ ...session, paragraphExerciseIndex: nextIndex });
    } else {
      persistSession({ ...session, phase: 'congrats' });
    }
  }

  // Generates (or reuses a cached) exercise for whichever batch
  // paragraphExerciseIndex currently points at. Runs once per index --
  // guarded by paragraphStatus so a re-render mid-flight (e.g. an unrelated
  // settings change) doesn't fire a second concurrent AI call for the same
  // batch.
  useEffect(() => {
    if (!session || session.phase !== 'study-paragraph') return;
    const index = session.paragraphExerciseIndex ?? 0;
    if (session.paragraphExercises?.[index]) {
      setParagraphStatus('ready');
      return;
    }
    if (paragraphStatus === 'loading') return;
    const batches = buildWordsInContextBatches(wordsById(session.studyWordIds), getSettings().level);
    const batch = batches[index];
    if (!batch) return;
    setParagraphStatus('loading');
    const settings = getSettings();
    // Every word already in today's whole session (not just this one
    // batch) is off-limits as a decoy (see addDistractors).
    const excludeWordIds = new Set([...session.studyWordIds, ...session.reviewWordIds]);

    generateWordsInContextExercise(batch, settings.level, settings.nativeLanguage, excludeWordIds)
      .then(withDistractors => {
        if (!withDistractors) { setParagraphStatus('error'); return; }
        const current = getDailySession();
        if (!current) return;
        persistSession({ ...current, paragraphExercises: { ...current.paragraphExercises, [index]: withDistractors } });
        setParagraphStatus('ready');
      })
      .catch(e => {
        if (e instanceof AIUnreachableError) { setParagraphStatus('unreachable'); return; }
        setParagraphStatus(e instanceof DailyLimitReachedError ? 'limit-reached' : 'error');
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.phase, session?.paragraphExerciseIndex]);

  // The report card's (review's results screen) own "Continue" button —
  // review runs first in the day, so this is what takes the learner onward
  // into study, or straight to congrats if there's nothing to study today.
  // Study's entry point (fresh, after review, or resuming): before the
  // first round-1 card, the day's new words are shown once as swipeable
  // cards to glance through (see NewWordsPreview) — round 1 then asks for
  // half of each word's letters by ear, so it shouldn't be the very first
  // time the learner sees it. Once per session (studyPreviewDone); a
  // session resumed mid-study isn't interrupted.
  function beginStudy(ds: DailySession) {
    if (!ds.studyPreviewDone) {
      const t = today();
      const progress = getAllProgress();
      // Same set enterRoundsPhase will start at round 1 (see its own
      // restart of earlier-day unfinished words).
      const words = wordsById(ds.studyWordIds).filter(w => {
        const p = progress[w.id];
        return !p?.mascotStage && ((p?.round ?? 1) === 1 || p?.lastPracticed !== t);
      });
      if (words.length > 0) {
        setPreviewFor({ ds, words });
        return;
      }
    }
    enterRoundsPhase(ds, 'study');
  }

  function handleFinishPreview() {
    if (!previewFor) return;
    const next: DailySession = { ...previewFor.ds, studyPreviewDone: true };
    persistSession(next);
    setPreviewFor(null);
    enterRoundsPhase(next, 'study');
  }

  // "Mastered" on a preview card: same as the in-round button (see
  // handleSkipWord), minus a queue to advance — the word just leaves the
  // deck, and an emptied deck goes straight on.
  function handlePreviewMastered(w: Word) {
    if (!previewFor) return;
    stopSpeech();
    saveWordProgress(markWordKnown(getWordProgress(w.id)));
    scheduleSync();
    const ds = sessionWithoutWord(previewFor.ds, w.id);
    persistSession(ds);
    const words = previewFor.words.filter(x => x.id !== w.id);
    if (words.length > 0) {
      setPreviewFor({ ds, words });
      return;
    }
    const next: DailySession = { ...ds, studyPreviewDone: true };
    persistSession(next);
    setPreviewFor(null);
    if (next.studyWordIds.length > 0) enterRoundsPhase(next, 'study');
    else persistSession({ ...next, phase: 'congrats' });
  }

  function handleContinueFromReport() {
    if (!session) return;
    if (session.studyWordIds.length > 0) {
      const next: DailySession = { ...session, phase: 'study-rounds' };
      persistSession(next);
      beginStudy(next);
    } else {
      persistSession({ ...session, phase: 'congrats' });
    }
  }

  // The actual "leave the daily flow" step — shared by closing the
  // congrats card directly (no bonus round today) and quitting out of the
  // bonus round once a learner's done playing it (see handleCloseCongrats/
  // handleQuitPlay). Always the same ending regardless of which path got
  // here: mark today's session done, then either nudge an anonymous
  // learner to sign in or send them home.
  async function finishForToday() {
    if (session) persistSession({ ...session, phase: 'done' });
    // One soft nudge, right after the celebration rather than overlapping
    // or blocking it — a learner who isn't signed in has just finished
    // today's goal, the moment they're most likely to actually care about
    // not losing it. Checked fresh here (not a cached signedIn state) since
    // sign-in status can change mid-session and this only needs to be
    // right once, at this exact moment.
    const { data: { session: authSession } } = await supabase.auth.getSession();
    if (!authSession) {
      setShowSignInNudge(true);
      return;
    }
    router.push('/');
  }

  async function handleCloseCongrats() {
    setShowCongrats(false);
    // The bonus round only exists at all when there's enough learned
    // vocabulary to fill even one board (see hasEnoughWordsForGame) — the
    // exact same gate StudyRoadmap already uses to decide whether to show
    // "Play" as a real destination in the first place, so a learner who
    // never sees it promised there never lands on it here either.
    if (session && gamesUnlocked()) {
      setActiveGame('picker');
      persistSession({ ...session, phase: 'play' });
      return;
    }
    await finishForToday();
  }

  // Replayable as many times as the learner likes (see WordMatchGame's own
  // "Play again" button) — this only fires once they actively choose to
  // stop, via its "Finish for today" button.
  async function handleQuitPlay() {
    await finishForToday();
  }

  function handleCloseSignInNudge() {
    setShowSignInNudge(false);
    router.push('/');
  }

  // Enter advances past feedback; a correct answer also auto-advances. Only
  // live during the actual round-ladder screens — otherwise a stale
  // `feedback` left over from the round just before an MCQ/matching phase
  // started would fire handleNext (built for the round queue) into a screen
  // it knows nothing about. Re-evaluated on phase changes too, so a phase
  // change on its own (without `feedback` changing) still clears any
  // pending auto-advance timer from the round that just ended.
  const isRoundScreen = session?.phase === 'study-rounds' || session?.phase === 'review-rounds';
  useEffect(() => {
    // The sentence step's own textarea takes Enter while it's open.
    if (feedback === null || !isRoundScreen || buildingSentence) return;
    // Time-gated rather than requiring a keyup-then-keydown: the sentence
    // exercise's Check is async (awaits the AI call), so by the time
    // `feedback` actually flips true and this effect attaches, the Enter
    // press that triggered Check has long since released — its keyup never
    // reaches this listener, so a "must see a keyup before arming" gate
    // just silently eats the next fresh press, forcing a second one to
    // register. A short ignore-window after attaching still filters out
    // key-repeat from a still-held Enter carrying over from a *synchronous*
    // submit (e.g. LetterInputRow's rounds), without needing that press's
    // keyup to ever be observed.
    const attachedAt = Date.now();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && Date.now() - attachedAt > 300) handleNextRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    // No auto-advance timer any more, on ANY round (removed entirely —
    // confirmed real, repeatedly: it kept resurfacing in different
    // corners no single condition anticipated, like a word demoted back
    // to round-1 copy mode via Hint, which fell through every existing
    // suppression check since it uses neither the sentence exercise nor
    // has a context sentence of its own). Advancing after a correct
    // answer is always a deliberate action now — the visible Next button
    // every round-ladder screen already shows once feedback lands, or
    // this same Enter shortcut.
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [feedback, isRoundScreen, buildingSentence]);

  const articleComplete = !needsArticle || articleValues.every(v => !!v);
  const wordComplete = hint.length > 0 && hint.every((h, i) => !h || !!values[i]) && articleComplete;

  // Verification-code-style instant feedback: the moment every tile holds
  // the actually-correct letter (and the article, if any is required),
  // submit right away instead of waiting for an explicit Check tap --
  // same pattern as a phone/SMS code field auto-submitting the instant the
  // last correct digit lands. Deliberately one-sided: a COMPLETE-but-wrong
  // fill does NOT auto-submit -- the learner still has to press Check
  // themselves to see a wrong answer. Only a genuinely correct fill skips
  // that step, which is the only case this was ever about (typing has to
  // stop somewhere either way; a wrong answer isn't "done" the same way a
  // right one is).
  useEffect(() => {
    if (!word || feedback !== null || !wordComplete) return;
    const wordRight = checkAnswer(word.de, values.join(''));
    const articleGuess = articleValues.join('').toLowerCase();
    const articleRight = !needsArticle || articleGuess === word.article;
    if (wordRight && articleRight) handleSubmit();
    // handleSubmit/word/needsArticle are recreated every render but this
    // effect only needs to re-check when the actual typed content (or the
    // feedback gate) changes -- including them would just re-run this on
    // every keystroke-unrelated render for no benefit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, articleValues, wordComplete, feedback]);

  const completedCount = totalWords - queue.length;
  const progressPct = totalWords > 0 ? Math.min(100, Math.round((completedCount / totalWords) * 100)) : 0;

  if (!ready || !settings) return null;

  // Checked ahead of every phase branch below (not nested inside the
  // 'done' one) so the ?previewSignInNudge=1 dev-preview effect works
  // regardless of whatever session/phase state happens to already be on
  // screen — the real flow only ever sets this true right as phase
  // becomes 'done' anyway (see handleCloseCongrats), so this is a no-op
  // reordering for actual users.
  if (showSignInNudge) {
    return <SignInNudge onClose={handleCloseSignInNudge} />;
  }

  if (previewFor) {
    return <NewWordsPreview words={previewFor.words} nativeLanguage={settings.nativeLanguage} onDone={handleFinishPreview} onMastered={handlePreviewMastered} />;
  }

  if (!session) {
    return (
      <div className="text-center py-16">
        <p className="text-on-bg/70 mb-6">No session started yet today.</p>
        <Link href="/" className="text-on-bg underline">Back to Home</Link>
      </div>
    );
  }

  // "Pet age: 13 days (+1 day)" on a result card.
  const petAgeLine = (
    <p className="text-on-bg/85 text-sm font-semibold mb-4" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>
      Pet age: {formatPetAge(getPetAgeDays())}
      {!todayCountedAtStart.current && isTodayAPetAgeDay() && <span className="text-good"> (+1 day)</span>}
    </p>
  );

  // study-mcq (introduction's reversed-direction checkpoint, now the
  // thing that actually completes introduction — see enterStudyMcqPhase)
  // and review-mcq (the existing forward-direction, pure-reinforcement
  // checkpoint, unchanged) render different card components for the same
  // reason they're built as different components at all — see
  // WordMeaningChoiceCard's own comment on why the two directions get
  // distinct framing copy rather than sharing one.
  if (session.phase === 'study-mcq') {
    if (!mcqCurrent) return null;
    return (
      <McqStage key={`${mcqCurrent.word.id}:${mcqCurrent.choices.join('|')}`}>
        <WordMeaningChoiceCard
          key={mcqCurrent.word.id}
          word={mcqCurrent.word}
          correct={mcqCurrent.correct}
          choices={mcqCurrent.choices}
          onAnswer={handleStudyMcqAnswer}
          initiallyRevealed={!!session.mcqReversedRevealed}
          onReveal={handleRevealMcqReversed}
        />
        <SkipWordButton key={`skip-${mcqCurrent.word.id}`} word={mcqCurrent.word} onSkip={() => handleSkipWord(mcqCurrent.word)} />
      </McqStage>
    );
  }
  if (session.phase === 'review-mcq') {
    if (!mcqCurrent) return null;
    return (
      <McqStage key={`${mcqCurrent.word.id}:${mcqCurrent.choices.join('|')}`}>
        <TranslationChoiceCard key={mcqCurrent.word.id} word={mcqCurrent.word} correct={mcqCurrent.correct} choices={mcqCurrent.choices} onAnswer={handleReviewMcqAnswer} isReview />
        <SkipWordButton key={`skip-${mcqCurrent.word.id}`} word={mcqCurrent.word} onSkip={() => handleSkipWord(mcqCurrent.word)} />
      </McqStage>
    );
  }
  // 'short'-stage review's own checkpoint — see enterReviewMcqReversedPhase.
  // A fully separate phase/screen from review-mcq above (not merged into
  // one mixed-direction batch), so a learner is never asked to switch
  // direction mid-stream without a clear break.
  if (session.phase === 'review-mcq-reversed') {
    if (!mcqCurrent) return null;
    return (
      <McqStage key={`${mcqCurrent.word.id}:${mcqCurrent.choices.join('|')}`}>
        <WordMeaningChoiceCard
          key={mcqCurrent.word.id}
          word={mcqCurrent.word}
          correct={mcqCurrent.correct}
          choices={mcqCurrent.choices}
          onAnswer={handleReviewMcqReversedAnswer}
          isReview
          initiallyRevealed={!!session.mcqReversedRevealed}
          onReveal={handleRevealMcqReversed}
        />
        <SkipWordButton key={`skip-${mcqCurrent.word.id}`} word={mcqCurrent.word} onSkip={() => handleSkipWord(mcqCurrent.word)} />
      </McqStage>
    );
  }

  if (session.phase === 'review-past-tense') {
    const verb = wordsById((session.pastTenseQueueIds ?? []).slice(0, 1))[0];
    if (!verb || !perfectFormOf(verb)) return null; // see the effect that moves past this
    const total = session.pastTenseTotal ?? 1;
    return (
      <McqStage key={`past-${verb.id}-${session.pastTenseQueueIds?.length}`}>
        <PastTenseCard
          word={verb}
          nativeLanguage={getSettings().nativeLanguage}
          position={total - (session.pastTenseQueueIds?.length ?? 1) + 1}
          total={total}
          onDone={handlePastTenseDone}
        />
      </McqStage>
    );
  }

  if (session.phase === 'study-matching' || session.phase === 'review-matching') {
    const page = currentMatchingPage(session);
    if (page.length === 0) return null;
    return <MatchingQuizPage key={matchingPageKey} words={page} onComplete={handleMatchingPageComplete} />;
  }

  if (session.phase === 'study-done') {
    // Every word in studyWordIds started the day without a mascotStage (that's
    // what made it eligible for today's batch — see buildStudyWords) and, by
    // the time this phase is reached, all of them have one (that's what
    // finishStudyRounds's completion check means) — so the whole batch is
    // this session's newly-Introduced words, no extra date filtering needed.
    const todaysWords = wordsById(session.studyWordIds);
    return (
      <div className="text-center py-16">
        <h2 className="text-2xl font-bold text-on-bg mb-2" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>
          Study complete!
        </h2>
        <p className="text-on-bg/80 mb-1">
          Today {session.studyWordIds.length} word{session.studyWordIds.length === 1 ? '' : 's'} learned.
        </p>
        {signedIn && (
          <p className="flex items-center justify-center gap-1.5 text-on-bg/90 font-mono font-bold mb-6" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>
            <PointsIcon className="w-4 h-4" /> +{session.studyWordIds.length} points
          </p>
        )}
        {/* Only when there was no review card first — that one already
            showed today's +1 day. */}
        {session.reviewWordIds.length === 0 ? petAgeLine : (
          <p className="text-on-bg/85 text-sm font-semibold mb-4" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>
            Pet age: {formatPetAge(getPetAgeDays())}
          </p>
        )}
        {/* Moved up here (right under the summary line) rather than below
            the full word list -- real feedback was that learners had to
            scroll past every word introduced today just to find the way
            forward. Left in place at the bottom too would just be a
            redundant second copy of the same action, so this replaces
            that one rather than duplicating it. */}
        <div className="flex flex-col items-center gap-3 mb-6">
          <button
            onClick={handleFinishStudy}
            className="bg-accent text-white px-8 py-3 rounded-xl font-semibold hover:bg-accent-deep active:scale-95 transition-all"
          >
            Continue →
          </button>
          <Link href="/" className="text-on-bg underline text-sm">Back to Home</Link>
        </div>
        {session.earnedPuppies > 0 && (
          <div className="mx-auto mb-6 max-w-xs bg-paper/75 backdrop-blur-sm border border-paper-line/50 rounded-2xl px-5 py-4 flex flex-col items-center gap-1.5">
            <DachshundMascot stage="puppy" className="w-20 h-20" />
            <p className="text-ink font-semibold">
              {session.earnedPuppies} pupp{session.earnedPuppies === 1 ? 'y' : 'ies'} earned today!
            </p>
          </div>
        )}
        {todaysWords.length > 0 && (
          <div className="mx-auto mb-6 max-w-sm flex flex-col gap-2 text-left">
            <div className="text-on-bg/70 text-xs font-semibold uppercase tracking-wide text-center mb-1">
              Words introduced today
            </div>
            {todaysWords.map(w => {
              const sentence = getWordProgress(w.id).exampleSentence;
              return (
                <div key={w.id} className="bg-paper/75 backdrop-blur-sm rounded-xl border border-paper-line/50 shadow-sm px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">
                      {w.article ? `${w.article} ` : ''}{w.de}
                      <SpeakerButton word={w} className="ml-1.5 text-label hover:text-ink transition-colors align-middle" />
                    </span>
                    <span className="shrink-0 text-[10px] font-medium text-ink-soft bg-paper-dim rounded-full px-2 py-0.5">
                      Introduced
                    </span>
                  </div>
                  <div className="text-ink-soft text-sm">{glossFor(w, getSettings().nativeLanguage)}</div>
                  {sentence && (
                    <div className="mt-1.5 pt-1.5 border-t border-paper-line/60 flex flex-col gap-0.5">
                      {sentence.englishPrompt && (
                        <div className="text-ink-soft text-xs">
                          {getSettings().nativeLanguage === 'zh' ? (sentence.englishPromptZh ?? w.exercisePromptZh ?? sentence.englishPrompt) : sentence.englishPrompt}
                        </div>
                      )}
                      <div className="text-ink text-sm italic">{sentence.sentence}</div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (session.phase === 'study-paragraph-offer') {
    const batches = buildWordsInContextBatches(wordsById(session.studyWordIds), getSettings().level);
    const totalWords = batches.flat().length;
    return (
      <div className="text-center py-16">
        <h2 className="text-2xl font-bold text-on-bg mb-2" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>
          Bonus: Words in Context
        </h2>
        <p className="text-on-bg/80 mb-6 max-w-xs mx-auto">
          We'll write {batches.length > 1 ? `${batches.length} short German exercises` : 'a short German exercise'} using
          {' '}{totalWords} of today's new words. Tap each word into the blank where it belongs.
        </p>
        <div className="flex flex-col items-center gap-3">
          <button
            onClick={handleStartParagraph}
            className="bg-accent text-white px-8 py-3 rounded-xl font-semibold hover:bg-accent-deep active:scale-95 transition-all"
          >
            Let's do it →
          </button>
          <button onClick={handleSkipParagraph} className="text-on-bg underline text-sm">
            Skip for today
          </button>
        </div>
      </div>
    );
  }

  if (session.phase === 'study-paragraph') {
    const batches = buildWordsInContextBatches(wordsById(session.studyWordIds), getSettings().level);
    const index = session.paragraphExerciseIndex ?? 0;
    const batch = batches[index];
    // Shouldn't happen (offer screen already confirmed batches.length > 0,
    // and handleParagraphComplete stops advancing once the index runs out)
    // -- defensive fallback straight past the whole bonus rather than a
    // blank screen if it somehow does.
    if (!batch) { handleSkipParagraph(); return null; }

    if (paragraphStatus === 'idle' || paragraphStatus === 'loading') {
      return (
        <div className="text-center py-16">
          <p className="text-on-bg/80 text-sm">Preparing your words in context…</p>
        </div>
      );
    }
    if (paragraphStatus !== 'ready' || !session.paragraphExercises?.[index]) {
      return (
        <div className="text-center py-16 flex flex-col items-center gap-4">
          <p className="text-on-bg/80 text-sm max-w-xs mx-auto">
            {paragraphStatus === 'limit-reached'
              ? "You've used up today's AI bonus exercises — come back tomorrow!"
              : "Couldn't put today's exercise together right now."}
          </p>
          <button
            onClick={handleSkipParagraph}
            className="bg-accent text-white px-6 py-2.5 rounded-xl font-semibold hover:bg-accent-deep active:scale-95 transition-all"
          >
            Continue →
          </button>
        </div>
      );
    }

    return (
      <div>
        {batches.length > 1 && (
          <div className="text-center text-on-bg/70 text-xs font-semibold uppercase tracking-wide mb-3">
            Exercise {index + 1} of {batches.length}
          </div>
        )}
        <ParagraphExerciseCard
          key={index}
          exercise={session.paragraphExercises[index]}
          words={batch}
          onComplete={handleParagraphComplete}
        />
      </div>
    );
  }

  if (session.phase === 'report') {
    // Every word that reaches this report already passed its review round(s)
    // today (see applyReviewResult / recordMilestonePass) — there's no
    // partial-credit state to report separately from the list below, so a
    // review with nothing to show just skips this phase entirely.
    if (session.reviewWordIds.length === 0) return null;
    const reviewedWords = wordsById(session.reviewWordIds);
    return (
      <div className="text-center py-16">
        <h2 className="text-2xl font-bold text-on-bg mb-2" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>
          {session.reviewWordIds.length} word{session.reviewWordIds.length === 1 ? '' : 's'} reviewed today
        </h2>
        {signedIn && (
          <p className="flex items-center justify-center gap-1.5 text-on-bg/90 font-mono font-bold mb-4" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>
            <PointsIcon className="w-4 h-4" /> +{session.reviewWordIds.length} points
          </p>
        )}
        {petAgeLine}
        {/* Moved up from below the word list -- same reasoning as
            study-done's own Continue button above: don't make learners
            scroll past every reviewed word just to move on. */}
        <button
          onClick={handleContinueFromReport}
          className="bg-accent text-white px-8 py-3 rounded-xl font-semibold hover:bg-accent-deep active:scale-95 transition-all mb-6"
        >
          Continue →
        </button>
        {reviewedWords.length > 0 && (
          <div className="mx-auto mb-6 max-w-sm flex flex-col gap-2 text-left">
            {reviewedWords.map(w => {
              const progress = getWordProgress(w.id);
              const sentence = progress.exampleSentence;
              return (
                <div key={w.id} className="bg-paper/75 backdrop-blur-sm rounded-xl border border-paper-line/50 shadow-sm px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="font-semibold text-ink">
                      {w.article ? `${w.article} ` : ''}{w.de}
                    </span>
                    <SpeakerButton word={w} className="ml-1.5 text-label hover:text-ink transition-colors align-middle" />
                    <div className="text-ink-soft text-sm">{glossFor(w, getSettings().nativeLanguage)}</div>
                    {sentence && (
                      <div className="mt-1.5 pt-1.5 border-t border-paper-line/60 flex flex-col gap-0.5">
                        {sentence.englishPrompt && (
                          <div className="text-ink-soft text-xs">
                            {getSettings().nativeLanguage === 'zh' ? (sentence.englishPromptZh ?? w.exercisePromptZh ?? sentence.englishPrompt) : sentence.englishPrompt}
                          </div>
                        )}
                        <div className="text-ink text-sm italic">{sentence.sentence}</div>
                      </div>
                    )}
                  </div>
                  <DachshundMascot stage={progress.mascotStage ?? 'puppy'} className="w-11 h-11 shrink-0" />
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (session.phase === 'congrats') {
    if (!showCongrats || !congratsStats) return null;
    return (
      <CongratsModal
        studiedCount={congratsStats.studiedCount}
        reviewedCount={congratsStats.reviewedCount}
        language="German"
        level={settings?.level}
        date={today()}
        onClose={handleCloseCongrats}
      />
    );
  }

  if (session.phase === 'play') {
    if (activeGame === 'picker') {
      return <GamePicker onPick={setActiveGame} onSkip={finishForToday} />;
    }
    const onChooseGame = () => setActiveGame('picker');
    if (activeGame === 'artikel_blitz') {
      return <ArtikelBlitzGame source="daily_flow" onQuit={handleQuitPlay} onChooseGame={onChooseGame} />;
    }
    if (activeGame === 'plurals') {
      return <PluralGame source="daily_flow" onQuit={handleQuitPlay} onChooseGame={onChooseGame} />;
    }
    if (activeGame === 'prepositions') {
      return <PrepositionGame source="daily_flow" onQuit={handleQuitPlay} onChooseGame={onChooseGame} />;
    }
    if (activeGame === 'words_in_context') {
      return <WordsInContextGame source="daily_flow" onQuit={handleQuitPlay} onChooseGame={onChooseGame} />;
    }
    return <WordMatchGame source="daily_flow" onQuit={handleQuitPlay} onChooseGame={onChooseGame} />;
  }

  if (session.phase === 'done') {
    // Closing the congrats card already navigates to Home directly (see
    // handleCloseCongrats) — this only renders in the brief instant before
    // that push resolves, or if the phase is reached some other way.
    return null;
  }

  // --- study-rounds / review-rounds: the shared spelling-round card ---
  if (!word) return null;
  const chars = [...word.de];

  // Back button: a pure "peek backward" log, never re-editable/re-scored —
  // see CardSnapshot. Viewing history swaps out the whole live card for a
  // read-only one; the one edge case that loses anything is an UNSUBMITTED
  // in-progress translation, since the read-only history view doesn't
  // render SentenceExercise at all while it's showing — accepted as a
  // rare, low-stakes tradeoff rather than keeping every round type's UI
  // permanently mounted-but-hidden just for this (the attempt itself does
  // survive a plain sentence-writing-mode toggle now, via sentenceInput
  // above, just not this specific history view). Every other round type's
  // state (values/hint/articleValues) lives in this component already, so
  // it's untouched either way.
  // submitResult pushes the live card's own snapshot into cardHistory the
  // moment it's answered (feedback !== null) — so once that's happened,
  // cardHistory's last entry is just a duplicate of what's already on
  // screen, and the newest entry actually worth paging back TO is one
  // further behind that.
  const newestHistoryIndex = feedback !== null ? cardHistory.length - 2 : cardHistory.length - 1;

  if (historyIndex !== null) {
    const snap = cardHistory[historyIndex];
    return (
      <div className="flex flex-col gap-5">
        <div className="bg-paper/75 backdrop-blur-sm rounded-2xl shadow-sm border border-paper-line/50 p-6 flex flex-col gap-5 min-h-[30rem]">
          <div>
            <div className="text-sm font-medium text-label mb-1">
              {CHUNK_LABELS[snap.activeChunk]}
            </div>
            <MilestoneBar activeChunk={snap.activeChunk} wordId={snap.word.id} />
          </div>

          <div className="text-center">
            <div className="text-2xl font-semibold text-ink">{glossFor(snap.word, getSettings().nativeLanguage)}</div>
          </div>

          {snap.sentence && snap.sentence.isDirect ? (
            <div className="flex flex-col gap-3">
              <div className="text-center -mt-1">
                <div className="text-xs uppercase tracking-wide text-ink-soft mb-1">Copy this word</div>
                <div className="text-2xl font-bold text-ink tracking-wide break-words">
                  {snap.word.article ? `${snap.word.article} ` : ''}{snap.word.de}
                </div>
                <WordGrammarInfo word={snap.word} />
              </div>
              <ReferenceSentence example={snap.sentence} word={snap.word} />
              <div className={`text-center py-3 rounded-xl font-semibold text-lg ${snap.correct ? 'bg-good/25 text-good-deep' : 'bg-clay/20 text-clay'}`}>
                {snap.correct ? '✓ Correct!' : '✗ Wrong that time'}
              </div>
            </div>
          ) : snap.sentence ? (
            <div className="flex flex-col gap-3">
              <SentenceWordHeader word={snap.word} />
              <div className="bg-accent/10 rounded-xl px-3 py-2 text-center">
                <div className="text-xs uppercase tracking-wide text-label mb-1">Translate to German</div>
                <div className="text-ink italic">
                  {getSettings().nativeLanguage === 'zh' ? (snap.sentence.englishPromptZh ?? snap.word.exercisePromptZh ?? snap.sentence.englishPrompt) : snap.sentence.englishPrompt}
                </div>
              </div>
              <div className="w-full border-2 border-paper-line rounded-xl px-3 py-2 text-ink-soft">
                {snap.sentence.userInput}
              </div>
              <div className="text-center py-3 rounded-xl font-semibold bg-good/25 border border-good px-4">
                <div className="text-xs uppercase tracking-wide text-good-deep mb-1 font-medium flex items-center justify-center gap-1.5">
                  Correction
                  <TextSpeakerButton text={snap.sentence.sentence} className="text-good hover:text-good-deep transition-colors normal-case" />
                </div>
                <div className="text-lg text-good-deep">
                  {tokenize(snap.sentence.sentence).map((text, i) => <span key={i}>{text}</span>)}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="text-center -mt-1">
                <div className="text-2xl font-bold text-ink tracking-wide break-words">
                  {snap.word.article ? `${snap.word.article} ` : ''}{snap.word.de}
                </div>
              </div>
              <div className={`text-center py-3 rounded-xl font-semibold text-lg ${snap.correct ? 'bg-good/25 text-good-deep' : 'bg-clay/20 text-clay'}`}>
                {snap.correct ? '✓ Correct!' : '✗ Wrong that time'}
              </div>
              {/* Same round 2+/review context block the live card showed —
                  see the live version's own comment. Always revealed here
                  (never masked): "Previous" is a read-only replay of an
                  ALREADY-answered round, so it should show exactly what
                  was on screen right before Next was pressed, not the
                  pre-Check state — confirmed real: this used to show
                  nothing at all once paged back to. */}
              {snap.round > 1 && (
                <div className="flex flex-col gap-2">
                  {snap.contextSentence && <ReferenceSentence example={snap.contextSentence} word={snap.word} />}
                  <WordGrammarInfo word={snap.word} />
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <button
              onClick={() => setHistoryIndex(i => Math.max(0, (i ?? 0) - 1))}
              disabled={historyIndex === 0}
              className="flex-1 bg-paper text-label border-2 border-paper-line py-2.5 rounded-xl font-semibold disabled:opacity-40 hover:enabled:bg-accent/10 transition-all"
            >
              ← Previous
            </button>
            <button
              onClick={() => setHistoryIndex(i => (i !== null && i < newestHistoryIndex ? i + 1 : null))}
              className="flex-1 bg-accent text-white py-2.5 rounded-xl font-semibold hover:bg-accent-deep active:scale-95 transition-all"
            >
              Next →
            </button>
          </div>
        </div>
      </div>
    );
  }


  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between text-xs text-on-bg/70">
          <span>
            {roundMode === 'study'
              ? `${completedCount} / ${totalWords} new words learned today`
              : `${completedCount} / ${totalWords} words reviewed`}
          </span>
          {newestHistoryIndex >= 0 && (
            <button
              onClick={() => setHistoryIndex(newestHistoryIndex)}
              className="text-on-bg/75 hover:text-on-bg underline font-medium"
            >
              ← Previous
            </button>
          )}
        </div>
        <div className="h-2 w-full bg-paper/15 rounded-full overflow-hidden">
          {/* emerald, matching MilestoneBar's own earned/completed color —
              this fill represents progress already done, not "still to
              go" (that's what amber means on MilestoneBar), so it should
              read the same way here for consistency. */}
          <div
            className="h-full bg-good-deep rounded-full transition-[width] duration-500 ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      <div className="bg-paper/75 backdrop-blur-sm rounded-2xl shadow-sm border border-paper-line/50 p-6 flex flex-col gap-5 min-h-[30rem]">
        <div>
          <div className="flex items-center justify-between mb-1">
            <div className="text-sm font-medium text-label">
              {CHUNK_LABELS[activeChunk]}
            </div>
          </div>
          <MilestoneBar activeChunk={activeChunk} wordId={word.id} />
        </div>

        <div className="text-center">
          <RoundWordImage word={word} />
          {isFinalNoHintReview && listening ? (
            <div className="flex flex-col items-center gap-3">
              <div className="text-xs uppercase tracking-wide text-ink-soft">Listen and type the missing word</div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => playRecording(listening.audioUrl, listening.sentence)}
                  aria-label="Play the sentence"
                  className="flex items-center justify-center w-16 h-16 rounded-full bg-accent/15 text-label hover:bg-accent/25 active:scale-95 transition-all"
                >
                  <SpeakerIcon className="w-7 h-7" />
                </button>
                <button
                  type="button"
                  onClick={() => playRecording(listening.audioUrl, listening.sentence, 0.75)}
                  aria-label="Play it slower"
                  className="flex items-center justify-center w-11 h-11 rounded-full bg-accent/10 text-label hover:bg-accent/20 active:scale-95 transition-all text-xl"
                >
                  🐢
                </button>
              </div>
              <p className="text-lg font-semibold text-ink leading-relaxed px-2">
                {splitAtAnswer(listening)[0]}
                <span className={`inline-block min-w-[4rem] mx-1 border-b-2 ${feedback === null ? 'border-accent/60' : feedback ? 'border-good text-good-deep' : 'border-clay text-clay'}`}>
                  {feedback === null ? '\u00a0' : listening.answer}
                </span>
                {splitAtAnswer(listening)[1]}
              </p>
            </div>
          ) : isFinalNoHintReview ? (
            <div className="flex flex-col items-center gap-2">
              <div className="text-xs uppercase tracking-wide text-ink-soft">Listen and spell what you hear</div>
              <SpeakerButton
                word={word}
                className="flex items-center justify-center w-16 h-16 rounded-full bg-accent/15 text-label hover:bg-accent/25 active:scale-95 transition-all"
                iconClassName="w-7 h-7"
              />
            </div>
          ) : (
            <div className="text-2xl font-semibold text-ink">{glossFor(word, getSettings().nativeLanguage)}</div>
          )}
          {isStudyListenFill && !buildingSentence && (
            <div className="flex items-center justify-center gap-2 mt-2">
              <SpeakerButton
                word={word}
                className="flex items-center justify-center w-11 h-11 rounded-full bg-accent/15 text-label hover:bg-accent/25 active:scale-95 transition-all"
                iconClassName="w-5 h-5"
              />
              <span className="text-xs uppercase tracking-wide text-ink-soft">Listen and fill in the missing letters</span>
            </div>
          )}
        </div>

        {/* Context for every round 2+/review card, not just round 1 —
            fixed in this ONE spot regardless of feedback state (used to
            jump from here, pre-Check, down to the bottom, post-Check —
            confirmed real: reported as visually inconsistent). Pre-Check,
            the word's own saved sentence shows with the target word
            blanked out (a hint about USAGE/meaning, not a second free
            look at the spelling they're supposed to be recalling
            unaided — see ReferenceSentence's own masked comment); the
            instant Check is pressed, it reveals in place, joined by the
            same plural/verb-forms round 1 already shows once and never
            again otherwise (see WordGrammarInfo). currentRound > 1
            excludes round 1 itself (which either runs its own translate
            exercise or, in copy-mode, already shows the word in full —
            nothing to mask there) and any round-1 Hint-demotion (still
            pure copy-mode, same reasoning). */}
        {(currentRound > 1 || (isStudyListenFill && feedback !== null && !buildingSentence)) && !(isFinalNoHintReview && listening) && (
          <div className="flex flex-col gap-2">
            {exampleSentence && (
              <ReferenceSentence example={exampleSentence} word={word} masked={feedback === null} />
            )}
            {feedback !== null && <WordGrammarInfo word={word} />}
          </div>
        )}

        {/* The optional sentence step after a correct round-1 answer (see
            isStudyListenFill/handleSentenceBonus) takes over the lower
            half of the card; its own Next button moves on. */}
        {buildingSentence ? (
          <>
            <SentenceExercise
              key={word.id}
              word={word}
              level={settings.level}
              correction={sentenceResult}
              input={sentenceInput}
              onInputChange={setSentenceInput}
              onCorrected={handleSentenceBonus}
              onNext={handleNext}
              onUnreachable={handleAiUnreachable}
            />
            {/* It's optional — moving on without writing one is fine. */}
            {!sentenceResult && (
              <button type="button" onClick={handleNext} className="w-full text-ink-soft py-1 text-sm font-medium hover:text-ink transition-colors">
                Skip, next word
              </button>
            )}
          </>
        ) : (
          <>
            {isFinalNoHintReview && listening ? (
              <input
                ref={listenRef}
                value={listenInput}
                onChange={e => setListenInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && listenInput.trim()) handleListenCheck(); }}
                disabled={feedback !== null}
                autoFocus
                placeholder="the word you hear"
                autoCapitalize="off"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                className="w-full text-center text-xl font-semibold border-2 border-accent/70 rounded-xl px-3 py-2.5 text-ink bg-paper focus:outline-none focus:border-accent disabled:opacity-70"
              />
            ) : (
            <>
            {word.type === 'noun' && word.article && (
              needsArticle ? (
                <div className="text-center -mb-2">
                  <div className="text-xs uppercase tracking-wide text-ink-soft mb-1">Article — der / die / das</div>
                  <LetterInputRow
                    ref={articleRowRef}
                    chars={word.article ? [...word.article] : ['_', '_', '_']}
                    hint={[true, true, true]}
                    values={articleValues}
                    onChange={setArticleValues}
                    onSubmit={() => { if (wordComplete) handleSubmit(); }}
                    disabled={feedback !== null}
                    showCorrectness={feedback !== null}
                    activeInputRef={activeInputRef}
                    resetFocusKey={`article-${word.id}-${attemptKey}`}
                    autoFocus
                    onFilled={() => letterRowRef.current?.focusFirstEmpty()}
                  />
                </div>
              ) : (
                <div className="flex justify-center gap-2">
                  <span className="bg-accent/15 text-label font-bold px-4 py-1 rounded-full text-lg">{word.article}</span>
                </div>
              )
            )}

            <LetterInputRow
              ref={letterRowRef}
              chars={chars}
              hint={hint}
              values={values}
              onChange={next => setValues(word.type === 'noun' && next[0] ? [next[0].toUpperCase(), ...next.slice(1)] : next)}
              onSubmit={() => { if (wordComplete) handleSubmit(); }}
              disabled={feedback !== null}
              showCorrectness={feedback !== null}
              activeInputRef={activeInputRef}
              resetFocusKey={`${word.id}-${attemptKey}`}
              autoFocus={!needsArticle}
              onBackspaceAtStart={needsArticle ? () => {
                setArticleValues(v => v.map((c, i) => (i === v.length - 1 ? '' : c)));
                articleRowRef.current?.focusLast();
              } : undefined}
            />
            </>
            )}

            {/* Sits in normal flow right after the blanks (not inside the
                mt-auto block below) — reported that the middle of the
                card felt overly empty, since mt-auto was pushing this row
                all the way down to sit flush with Check/Hint rather than
                staying close to the letters it's actually for. Pulling it
                up here doesn't disturb the mt-auto block's own height
                consistency (see its own comment) since that block's floor
                is unchanged either way. */}
            {feedback === null && <SpecialCharButtons inputRef={isFinalNoHintReview && listening ? listenRef : activeInputRef} />}

            {/* min-h keeps this action area a consistent height across both
                states — without it, the "answering" layout (Check + Hint)
                and the "feedback" layout (banner + Next) render at
                different total heights, so Check/Hint/Next visibly jump
                position every time the card switches between them. Sized
                generously enough to cover the taller variant (round 2+
                with the Hint button, or a two-line-wrapped feedback
                message on a long word) — a shorter variant just leaves
                empty space below it instead of the container shrinking,
                since flex-col lays children out from the top regardless
                of the container's own height. */}
            {feedback === null ? (
              <div className="flex flex-col gap-3 min-h-48 mt-auto">
                <button
                  onClick={isFinalNoHintReview && listening ? handleListenCheck : handleSubmit}
                  className="w-full bg-accent text-white py-3 rounded-xl font-semibold disabled:opacity-40 hover:bg-accent-deep active:scale-95 transition-all"
                >
                  Check
                </button>
                {currentRound > 1 && (
                  // Explicit key -- without one, this sits at the same
                  // child position the feedback screen's own "Next →"
                  // button occupies (see below), so advancing to a new
                  // round-2+ card let React reuse that SAME DOM node
                  // rather than mount a fresh one: the node's className
                  // morphed from Next's bg-accent straight to Hint's
                  // transparent background, and since both classNames
                  // include a transition, the browser animated that
                  // color change -- a real, confirmed "purple blink"
                  // right after tapping Next. A distinct key tells React
                  // these are different elements, forcing a clean
                  // unmount/remount instead of an in-place style morph.
                  <button key="hint" onClick={handleHint} className="w-full text-ink-soft py-1 text-sm font-medium hover:text-ink transition-colors">
                    Hint
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-3 min-h-48 mt-auto">
                <div className={`text-center py-3 px-2 rounded-xl font-semibold text-lg break-words ${feedback ? 'bg-good/25 text-good-deep' : 'bg-clay/20 text-clay'}`}>
                  {isFinalNoHintReview && listening ? (
                    <>
                      {feedback ? '✓ Correct!' : <>✗ The answer is: <span>{listening.answer}</span></>}
                      <div className={`text-sm font-medium mt-1 ${feedback ? 'text-good-deep/80' : 'text-clay/80'}`}>
                        {word.article ? `${word.article} ` : ''}{word.de} ·{' '}
                        {getSettings().nativeLanguage === 'zh' ? (listening.hintZh || listening.hintEn) : listening.hintEn}
                      </div>
                    </>
                  ) : feedback ? '✓ Correct!' : (
                    <>
                      ✗ The answer is:{' '}
                      <span className="">{word.article ? `${word.article} ` : ''}{word.de}</span>{' '}
                      <SpeakerButton word={word} className="align-middle text-clay/75 hover:text-clay transition-colors" />
                    </>
                  )}
                  {/* This round's prompt was audio, not a shown translation
                      (see isFinalNoHintReview) — the meaning is only
                      revealed now, alongside the spelling correction. */}
                  {isFinalNoHintReview && !listening && (
                    <div className={`text-sm font-medium mt-1 ${feedback ? 'text-good-deep/80' : 'text-clay/80'}`}>
                      {glossFor(word, getSettings().nativeLanguage)}
                    </div>
                  )}
                </div>
                {isFinalNoHintReview && listening && (
                  <button
                    type="button"
                    disabled={listenReported}
                    onClick={() => { setListenReported(true); void reportListening(listening); }}
                    className="-mt-1 self-center text-xs text-ink-soft hover:text-ink underline disabled:no-underline"
                  >
                    {listenReported ? 'Thanks — it will be replaced' : 'Something wrong with this sentence?'}
                  </button>
                )}
                {feedback && canBuildSentence && (
                  <button
                    key="sentence"
                    onClick={() => setBuildingSentence(true)}
                    className="w-full border-2 border-accent/60 text-label py-2.5 rounded-xl font-semibold flex items-center justify-center gap-1 hover:bg-accent/10 active:scale-95 transition-all"
                  >
                    Build a sentence with it
                    {signedIn && <> · +1 <PointsIcon className="w-4 h-4" /></>}
                  </button>
                )}
                <button
                  key="next"
                  onClick={handleNext}
                  className="w-full bg-accent text-white py-3 rounded-xl font-semibold hover:bg-accent-deep active:scale-95 transition-all"
                >
                  Next →
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {feedback === null && (
        <SkipWordButton key={`skip-${word.id}`} word={word} onSkip={() => handleSkipWord(word)} />
      )}
    </div>
  );
}
