'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Word, glossFor } from '../lib/words';
import { getSettings, cefrLevelFor } from '../lib/storage';
import { QUESTIONS_PER_ROUND } from '../lib/prepositionPractice';
import { pickPluralRound, pluralPattern, pluralTip, choicesFor, pluralParts, pluralMastery, PATTERN_LABEL, PluralPattern } from '../lib/plurals';
import { recordPrepAnswer } from '../lib/grammarProgress';
import { playCorrectChime } from '../lib/sound';
import { stopSpeech } from '../lib/speech';
import { getOrCreateDeviceId } from '../lib/telemetry';
import { supabase } from '../lib/supabase';
import ArticleWordImage from './ArticleWordImage';
import SpeakerButton from './SpeakerButton';
import { PointsIcon } from './icons';

// The Plural bonus game: a few learned nouns (5 at A1 up to 8 at B2),
// each asked as "der Tisch → die ___": pick the ending from 3 buttons
// (lib/plurals.ts). Afterwards only the correct full plural is shown,
// with a reusable rule when one applies, so a wrong form is never written
// out. Misses come back at the end of the round until right; only the
// first answer counts toward mastery. One round = one game_plays row
// ('plurals'), +1 coin for a signed-in learner.

// Fewer learned nouns with a clear plural than this — learn more first.
const MIN_NOUNS = 5;

export default function PluralGame({ source, onQuit, onChooseGame }: {
  source: 'settings_preview' | 'daily_flow';
  onQuit?: () => void;
  onChooseGame?: () => void;
}) {
  const level = cefrLevelFor(getSettings().level);
  const nativeLanguage = getSettings().nativeLanguage;
  const [round, setRound] = useState(0);
  const [queue, setQueue] = useState<Word[]>([]);
  const [total, setTotal] = useState(0);
  const [missed, setMissed] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<PluralPattern | null>(null);
  const [done, setDone] = useState(false);
  const [earnedPoint, setEarnedPoint] = useState(false);
  const [notEnough, setNotEnough] = useState(false);

  useEffect(() => {
    const words = pickPluralRound(QUESTIONS_PER_ROUND[level]);
    setNotEnough(words.length < MIN_NOUNS);
    setQueue(words);
    setTotal(words.length);
    setMissed(new Set());
    setPicked(null);
    setDone(false);
    setEarnedPoint(false);
    return () => stopSpeech();
  }, [round, level]);

  const word = queue[0];
  const pattern = word ? pluralPattern(word)! : null;
  // Reshuffled per card (and again when a missed card comes back).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const choices = useMemo(() => (pattern ? choicesFor(pattern) : []), [word, queue.length]);
  const result = picked === null || !pattern ? null : picked === pattern;

  function pick(p: PluralPattern) {
    if (picked !== null || !word || !pattern) return;
    setPicked(p);
    const ok = p === pattern;
    if (ok) playCorrectChime();
    if (!missed.has(word.id)) recordPrepAnswer(word.id, ok, 'plural');
    if (!ok) setMissed(prev => new Set(prev).add(word.id));
  }

  async function next() {
    const rest = queue.slice(1);
    const nextQueue = result ? rest : [...rest, word];
    setPicked(null);
    if (nextQueue.length > 0) { setQueue(nextQueue); return; }
    setQueue([]);
    setDone(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user.id) setEarnedPoint(true);
      await supabase.from('game_plays').insert({
        device_id: getOrCreateDeviceId(),
        user_id: session?.user.id ?? null,
        source,
        game: 'plurals',
      });
    } catch {
      // best-effort, same as the other games
    }
  }

  const mastery = pluralMastery();
  const tip = word && pattern ? pluralTip(word, pattern) : null;
  const parts = word ? pluralParts(word) : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <span />
        <h1 className="text-2xl font-bold text-on-bg text-center" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>Plural</h1>
        {onQuit ? (
          <button type="button" onClick={onQuit} className="justify-self-end text-right text-sm font-semibold text-on-bg/80 hover:text-on-bg underline">
            Finish for today →
          </button>
        ) : (
          <Link href="/" className="justify-self-end text-right text-sm font-semibold text-on-bg/80 hover:text-on-bg underline">
            ← Home
          </Link>
        )}
      </div>

      {notEnough && !done && (
        <div className="bg-paper/75 backdrop-blur-sm rounded-2xl border border-paper-line/50 shadow-sm p-6 text-center text-ink-soft text-sm">
          Learn a few more nouns first — this game uses the ones you already know.
        </div>
      )}

      {!notEnough && !done && word && pattern && parts && (
        <div className="bg-paper/75 backdrop-blur-sm rounded-2xl shadow-sm border border-paper-line/50 p-6 flex flex-col items-center gap-4">
          <div className="w-full flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-label">
            <span>How does the plural end?</span>
            <span className="text-ink-soft">{Math.min(total, total - queue.length + 1)} / {total}</span>
          </div>
          <ArticleWordImage word={word} revealed={false} />
          <div className="text-center">
            <div className="text-3xl font-bold text-ink">
              {word.article} {word.de} <SpeakerButton word={word} className="align-middle text-label hover:text-label transition-colors text-xl" />
            </div>
            <div className="text-ink-soft text-sm mt-1">{glossFor(word, nativeLanguage)}</div>
          </div>
          <div className="text-2xl font-semibold text-ink-soft">→ die ___</div>
          <div className="w-full flex justify-center gap-2">
            {choices.map(c => {
              const isAnswer = picked !== null && c === pattern;
              const pickedWrong = picked === c && c !== pattern;
              return (
                <button
                  key={c}
                  type="button"
                  disabled={picked !== null}
                  onClick={() => pick(c)}
                  className={`flex-1 max-w-[7.5rem] px-2 py-3 rounded-xl font-bold text-lg border-2 transition-all active:scale-95 ${
                    isAnswer ? 'border-good bg-good/25 text-good-deep'
                      : pickedWrong ? 'border-clay bg-clay/20 text-clay animate-shake'
                        : 'border-accent/50 text-label hover:bg-accent/10'
                  }`}
                >
                  {PATTERN_LABEL[c]}
                </button>
              );
            })}
          </div>
          {result !== null && tip && (
            <>
              <div className={`w-full text-center py-3 px-2 rounded-xl font-semibold ${result ? 'bg-good/25 text-good-deep' : 'bg-clay/20 text-clay'}`}>
                <div className="text-lg">{result ? '✓ Correct!' : '✗ Not quite'}</div>
                {/* Only the correct plural is ever written out. */}
                <div className="text-2xl font-bold text-ink mt-1">
                  die {parts.stem}<span className="text-label underline decoration-2 underline-offset-4">{parts.ending}</span>
                </div>
                <div className="text-sm font-medium mt-1">{PATTERN_LABEL[pattern]}</div>
                <div className="text-sm font-normal text-ink-soft mt-1">{tip.text}</div>
              </div>
              <button
                type="button"
                onClick={next}
                className="w-full bg-accent text-white py-3 rounded-xl font-semibold hover:bg-accent-deep active:scale-95 transition-all"
              >
                {result ? 'Next →' : 'Next — this one comes back →'}
              </button>
            </>
          )}
        </div>
      )}

      {done && (
        <div className="bg-paper/75 backdrop-blur-sm rounded-2xl border border-paper-line/50 shadow-sm p-6 flex flex-col items-center gap-2 text-center">
          <h2 className="text-lg font-bold text-ink">{total - missed.size} of {total} right first time</h2>
          <p className="text-ink-soft text-sm">Plurals mastered: {mastery.mastered} / {mastery.total} of your nouns</p>
          {earnedPoint && (
            <div className="flex items-center gap-1 text-label font-mono font-bold text-sm">
              <PointsIcon className="w-4 h-4" /> +1
            </div>
          )}
        </div>
      )}

      {(done || notEnough) && (
        <div className="flex flex-col items-center gap-2">
          {onQuit && (
            <button
              type="button"
              onClick={onQuit}
              className="w-full max-w-[220px] text-white py-3.5 rounded-full font-bold text-lg shadow-md active:scale-95 transition-all"
              style={{ backgroundImage: 'linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%)' }}
            >
              Finish
            </button>
          )}
          {onChooseGame && (
            <button type="button" onClick={onChooseGame} className="text-on-bg/80 hover:text-on-bg text-sm font-medium underline">
              Choose another game
            </button>
          )}
          {done && (
            <button type="button" onClick={() => setRound(r => r + 1)} className="text-on-bg/80 hover:text-on-bg text-sm font-medium underline">
              Play again
            </button>
          )}
        </div>
      )}
    </div>
  );
}
