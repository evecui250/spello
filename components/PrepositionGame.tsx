'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { getSettings, cefrLevelFor } from '../lib/storage';
import { PrepositionItem } from '../lib/prepositions';
import { pickRound, masteryCount } from '../lib/prepositionPractice';
import { recordPrepAnswer } from '../lib/grammarProgress';
import { playCorrectChime } from '../lib/sound';
import { stopSpeech } from '../lib/speech';
import { shuffled } from '../lib/practice';
import { getOrCreateDeviceId } from '../lib/telemetry';
import { supabase } from '../lib/supabase';
import TextSpeakerButton from './TextSpeakerButton';
import { PointsIcon } from './icons';

// The Präpositionen bonus game: a few gap-fill cards from the learner's
// CEFR level (5 at A1 up to 8 at B2, see QUESTIONS_PER_ROUND). Pick the
// preposition from 3 options; from A2 on, then pick the case it takes.
// A miss shows the rule and the card comes back at the end of the round
// until it's right. Only each card's first answer counts toward mastery
// (lib/grammarProgress.ts). One finished round = one game_plays row
// ('prepositions'), +1 coin for a signed-in learner.

const CASE_LABEL = { Akk: 'Akkusativ', Dat: 'Dativ' } as const;

export default function PrepositionGame({ source, onQuit, onChooseGame }: {
  source: 'settings_preview' | 'daily_flow';
  onQuit?: () => void;
  onChooseGame?: () => void;
}) {
  const level = cefrLevelFor(getSettings().level);
  const nativeLanguage = getSettings().nativeLanguage;
  const [round, setRound] = useState(0);
  const [queue, setQueue] = useState<PrepositionItem[]>([]);
  const [total, setTotal] = useState(0);
  const [missed, setMissed] = useState<Set<string>>(new Set());
  const [prep, setPrep] = useState<string | null>(null);
  const [caseChoice, setCaseChoice] = useState<'Akk' | 'Dat' | null>(null);
  const [result, setResult] = useState<boolean | null>(null);
  const [done, setDone] = useState(false);
  const [earnedPoint, setEarnedPoint] = useState(false);

  useEffect(() => {
    const items = pickRound(level);
    setQueue(items);
    setTotal(items.length);
    setMissed(new Set());
    setPrep(null);
    setCaseChoice(null);
    setResult(null);
    setDone(false);
    setEarnedPoint(false);
    return () => stopSpeech();
  }, [round, level]);

  const item = queue[0];
  const options = useMemo(() => (item ? shuffled([item.answer, ...item.wrong]) : []), [item]);

  function check(p: string, c: 'Akk' | 'Dat' | null) {
    if (!item) return;
    const ok = p === item.answer && (item.case === null || c === item.case);
    setResult(ok);
    if (ok) playCorrectChime();
    // The first answer to each card is the one that counts toward mastery.
    if (!missed.has(item.id)) recordPrepAnswer(item.id, ok);
    if (!ok) setMissed(prev => new Set(prev).add(item.id));
  }

  function pickPrep(p: string) {
    if (result !== null) return;
    setPrep(p);
    if (item.case === null) check(p, null);
    else if (caseChoice) check(p, caseChoice);
  }

  function pickCase(c: 'Akk' | 'Dat') {
    if (result !== null) return;
    setCaseChoice(c);
    if (prep) check(prep, c);
  }

  async function next() {
    stopSpeech();
    const rest = queue.slice(1);
    const nextQueue = result ? rest : [...rest, item];
    setPrep(null);
    setCaseChoice(null);
    setResult(null);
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
        game: 'prepositions',
      });
    } catch {
      // best-effort, same as the other games
    }
  }

  const [before, after] = item ? item.sentence.split('___') : ['', ''];
  const filled = item ? `${before}${item.answer}${after}` : '';
  const progress = masteryCount(level);
  const chip = (selected: boolean, right: boolean, wrong: boolean) =>
    `px-4 py-2.5 rounded-xl font-bold text-lg border-2 transition-all active:scale-95 ${
      right ? 'border-good bg-good/25 text-good-deep'
        : wrong ? 'border-clay bg-clay/20 text-clay'
          : selected ? 'border-accent bg-accent text-white'
            : 'border-accent/50 text-label hover:bg-accent/10'
    }`;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <span />
        <h1 className="text-2xl font-bold text-on-bg text-center" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>Präpositionen</h1>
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

      {!done && item && (
        <div className="bg-paper/75 backdrop-blur-sm rounded-2xl shadow-sm border border-paper-line/50 p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-label">
            <span>{progress.listLevel} · {item.case ? 'preposition + case' : 'preposition'}</span>
            <span className="text-ink-soft">{Math.min(total, total - queue.length + 1)} / {total}</span>
          </div>
          <p className="text-ink-soft text-sm text-center">{nativeLanguage === 'zh' ? item.hintZh : item.hintEn}</p>
          <p className="text-xl font-semibold text-ink text-center leading-relaxed">
            {before}
            <span className={`inline-block min-w-[3.5rem] mx-1 px-2 rounded-lg border-b-2 ${
              result === null ? 'border-accent/60 text-label' : result ? 'border-good text-good-deep' : 'border-clay text-clay'
            }`}>
              {result === null ? (prep ?? ' ') : item.answer}
            </span>
            {after}
          </p>
          <div className="flex justify-center gap-2">
            {options.map(o => (
              <button
                key={o}
                type="button"
                disabled={result !== null}
                onClick={() => pickPrep(o)}
                className={chip(prep === o, result !== null && o === item.answer, result === false && prep === o && o !== item.answer)}
              >
                {o}
              </button>
            ))}
          </div>
          {item.case && (
            <div className="flex justify-center gap-2">
              {(['Akk', 'Dat'] as const).map(c => (
                <button
                  key={c}
                  type="button"
                  disabled={result !== null}
                  onClick={() => pickCase(c)}
                  className={`${chip(caseChoice === c, result !== null && c === item.case, result === false && caseChoice === c && c !== item.case)} !text-base`}
                >
                  {CASE_LABEL[c]}
                </button>
              ))}
            </div>
          )}
          {result !== null && (
            <>
              <div className={`text-center py-3 px-2 rounded-xl font-semibold ${result ? 'bg-good/25 text-good-deep' : 'bg-clay/20 text-clay'}`}>
                <div className="text-lg">{result ? '✓ Correct!' : '✗ Not quite'}</div>
                <div className="text-sm font-medium mt-0.5">{item.rule}</div>
                <div className="text-sm font-medium mt-1 text-ink">
                  {filled} <TextSpeakerButton text={filled} className="align-middle" />
                </div>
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

      {!done && !item && (
        <div className="bg-paper/75 backdrop-blur-sm rounded-2xl border border-paper-line/50 shadow-sm p-6 text-center text-ink-soft text-sm">
          No preposition practice for this level yet.
        </div>
      )}

      {done && (
        <div className="bg-paper/75 backdrop-blur-sm rounded-2xl border border-paper-line/50 shadow-sm p-6 flex flex-col items-center gap-2 text-center">
          <h2 className="text-lg font-bold text-ink">
            {total - missed.size} of {total} right first time
          </h2>
          <p className="text-ink-soft text-sm">
            {progress.listLevel} prepositions mastered: {progress.mastered} / {progress.total}
          </p>
          {earnedPoint && (
            <div className="flex items-center gap-1 text-label font-mono font-bold text-sm">
              <PointsIcon className="w-4 h-4" /> +1
            </div>
          )}
        </div>
      )}

      {done && (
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
          <button type="button" onClick={() => setRound(r => r + 1)} className="text-on-bg/80 hover:text-on-bg text-sm font-medium underline">
            Play again
          </button>
        </div>
      )}
    </div>
  );
}
