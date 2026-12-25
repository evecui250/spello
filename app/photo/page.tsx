'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Word, glossFor } from '../../lib/words';
import {
  getSettings, getActiveLevel, cefrLevelFor, newCustomWordId, DICTIONARY_BOOK_ID,
  getAllCustomWordsAcrossLevels,
} from '../../lib/storage';
import { analyzePhoto, PhotoWord, DailyLimitReachedError, AIUnreachableError } from '../../lib/ai';
import { corpusLookup, matchKey } from '../../lib/bookImport';
import { addCustomWordIntroduced } from '../../lib/customWords';
import {
  PhotoEntry, listPhotoEntries, savePhotoEntry, deletePhotoEntry, shrinkPhoto, blobToBase64,
} from '../../lib/photoAlbum';
import { ARTICLE_COLOR } from '../../lib/articleColors';
import { scheduleSync } from '../../lib/sync';
import { prefetchWordAudio } from '../../lib/speech';
import SpeakerButton from '../../components/SpeakerButton';
import TextSpeakerButton from '../../components/TextSpeakerButton';

// Photo → words, ported from Yutong's Huayu app: the learner takes or picks
// a photo, the photo-vocabulary Edge Function names 3–5 things in it at the
// learner's level and writes one sentence about the scene, and the learner
// ticks which words to add to My dictionary (same path as the Words page's
// look-up-and-add, so they join reviews as Introduced). Past photos stay
// in an on-device gallery (lib/photoAlbum.ts).

type Status = 'idle' | 'working' | 'not-found' | 'limit-reached' | 'unreachable' | 'error';

// Where a photo word stands against what the learner already has. A word
// already in the book they're studying, or already added, can't be added
// twice.
type WordState = 'new' | 'in-book' | 'added';

// "der Tisch" for nouns so corpusLookup only matches a corpus noun (see
// its case rule); the bare form otherwise.
function lookupForm(w: PhotoWord): string {
  return w.article ? `${w.article} ${w.de}` : w.de;
}

function wordKey(w: { de: string; article?: string }): string {
  return `${w.article ?? ''} ${matchKey(w.de)}`;
}

// A Blob's object URL that lives as long as the component showing it.
function useBlobUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) { setUrl(null); return; }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

function Thumb({ entry, active, onClick }: { entry: PhotoEntry; active: boolean; onClick: () => void }) {
  const url = useBlobUrl(entry.image);
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative aspect-square rounded-xl overflow-hidden bg-black/20 ${active ? 'ring-2 ring-accent' : ''}`}
      aria-label={entry.title || 'Photo'}
    >
      {url && <img src={url} alt="" className="w-full h-full object-cover" />}
      {entry.title && (
        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent text-white text-[11px] font-semibold px-1.5 pt-4 pb-1 truncate text-left">
          {entry.title}
        </span>
      )}
    </button>
  );
}

// Label positions (fractions of the photo). Each dot stays on its object,
// but a label that would cover an earlier one moves down a row — two
// things the model places close together (a window in a door) otherwise
// print on top of each other. Labels near an edge are pulled inwards so
// they aren't clipped.
const LABEL_W = 0.26;
const LABEL_H = 0.075;
function layoutLabels(words: PhotoWord[]): { x: number; y: number }[] {
  const placed: { x: number; y: number }[] = [];
  return words.map(w => {
    const x = Math.min(Math.max(w.x, 0.13), 0.87);
    let y = w.y + 0.02;
    while (placed.some(p => Math.abs(p.x - x) < LABEL_W && Math.abs(p.y - y) < LABEL_H) && y < 0.95) y += LABEL_H;
    const pos = { x, y: Math.min(y, 0.93) };
    placed.push(pos);
    return pos;
  });
}

function PhotoWithLabels({ entry, imageUrl }: { entry: PhotoEntry; imageUrl: string | null }) {
  const labels = layoutLabels(entry.words);
  const colorOf = (w: PhotoWord) => (w.article ? ARTICLE_COLOR[w.article].solid : '#1f2937');
  return (
    <div className="relative rounded-2xl overflow-hidden shadow-md bg-black/20">
      {imageUrl && <img src={imageUrl} alt="" className="w-full block" />}
      {entry.words.map((w, i) => (
        <span
          key={`dot-${i}`}
          className="absolute w-3 h-3 rounded-full border-2 border-white shadow pointer-events-none"
          style={{ left: `${w.x * 100}%`, top: `${w.y * 100}%`, transform: 'translate(-50%, -50%)', background: colorOf(w) }}
        />
      ))}
      {entry.words.map((w, i) => (
        <span
          key={`label-${i}`}
          className="absolute whitespace-nowrap text-[12px] font-bold text-white px-2 py-0.5 rounded-full shadow pointer-events-none"
          style={{ left: `${labels[i].x * 100}%`, top: `${labels[i].y * 100}%`, transform: 'translateX(-50%)', background: `${colorOf(w)}e6` }}
        >
          {w.article ? `${w.article} ` : ''}{w.de}
        </span>
      ))}
    </div>
  );
}

export default function PhotoPage() {
  const [entries, setEntries] = useState<PhotoEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [pending, setPending] = useState<Blob | null>(null); // the photo being analysed
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [customVersion, setCustomVersion] = useState(0);
  const [nativeLanguage, setNativeLanguage] = useState<'en' | 'zh'>('en');
  const [justAdded, setJustAdded] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNativeLanguage(getSettings().nativeLanguage);
    listPhotoEntries().then(setEntries).catch(() => setEntries([]));
  }, []);

  const selected = entries.find(e => e.id === selectedId) ?? null;
  const selectedUrl = useBlobUrl(selected?.image ?? null);
  const pendingUrl = useBlobUrl(pending);

  const states: WordState[] = useMemo(() => {
    if (!selected) return [];
    const activeLevel = getActiveLevel();
    const mine = new Set(getAllCustomWordsAcrossLevels().map(wordKey));
    return selected.words.map(w => {
      if (mine.has(wordKey(w))) return 'added';
      const hit = corpusLookup(lookupForm(w));
      if (hit && hit.level === activeLevel) return 'in-book';
      return 'new';
    });
    // customVersion: re-check after adding
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, customVersion]);

  // Every addable word starts ticked when a photo is opened.
  useEffect(() => {
    setChecked(new Set(states.flatMap((s, i) => (s === 'new' ? [i] : []))));
    setJustAdded(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  async function handleFile(file: File) {
    setStatus('working');
    setSelectedId(null);
    try {
      const image = await shrinkPhoto(file);
      setPending(image);
      const level = cefrLevelFor(getActiveLevel());
      const result = await analyzePhoto(await blobToBase64(image), level);
      if (!result) { setStatus('not-found'); return; }
      const entry: PhotoEntry = {
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        level,
        image,
        ...result,
      };
      // The gallery is a convenience: if the device refuses to store it
      // (private mode, storage full) the result still shows this time.
      await savePhotoEntry(entry).catch(() => {});
      setEntries(prev => [entry, ...prev]);
      setSelectedId(entry.id);
      setPending(null);
      setStatus('idle');
    } catch (e) {
      if (e instanceof DailyLimitReachedError) setStatus('limit-reached');
      else if (e instanceof AIUnreachableError) setStatus('unreachable');
      else setStatus('error');
    }
  }

  function handleAdd() {
    if (!selected) return;
    const added: Word[] = [];
    for (const i of checked) {
      if (states[i] !== 'new') continue;
      const { x: _x, y: _y, ...pw } = selected.words[i];
      const hit = corpusLookup(lookupForm(selected.words[i]));
      // A corpus copy brings its curated example prompt and recorded
      // audio along (same as PDF import's corpus match).
      const word: Word = hit
        ? { ...hit, id: newCustomWordId(), level: DICTIONARY_BOOK_ID, sourceId: hit.id }
        : { ...pw, id: newCustomWordId(), level: DICTIONARY_BOOK_ID };
      addCustomWordIntroduced(word);
      added.push(word);
    }
    if (added.length === 0) return;
    scheduleSync();
    // Real pronunciation clips for the AI-defined ones (a no-op for corpus
    // copies, see lib/speech.ts).
    prefetchWordAudio(added);
    setCustomVersion(v => v + 1);
    setChecked(new Set());
    setJustAdded(added.length);
  }

  async function handleDelete() {
    if (!selected || !window.confirm('Delete this photo from your gallery? Words you added stay in My dictionary.')) return;
    await deletePhotoEntry(selected.id).catch(() => {});
    setEntries(prev => prev.filter(e => e.id !== selected.id));
    setSelectedId(null);
  }

  const addable = [...checked].filter(i => states[i] === 'new').length;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold text-on-bg text-center" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>Photo</h1>
      <p className="text-on-bg/75 text-sm text-center -mt-2">Take or choose a photo and learn the German for what's in it.</p>

      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0];
          e.target.value = ''; // so picking the same photo again still fires
          if (f) handleFile(f);
        }}
      />
      <button
        type="button"
        onClick={() => fileInput.current?.click()}
        disabled={status === 'working'}
        className="w-full bg-accent text-white py-3 rounded-xl font-semibold disabled:opacity-50 hover:bg-accent-deep active:scale-95 transition-all flex items-center justify-center gap-2"
      >
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          <circle cx="12" cy="13" r="3.5" />
        </svg>
        {status === 'working' ? 'Looking at your photo…' : 'Take or choose a photo'}
      </button>

      {status === 'working' && pendingUrl && (
        <div className="relative rounded-2xl overflow-hidden shadow-md">
          <img src={pendingUrl} alt="" className="w-full block opacity-60" />
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="inline-block w-10 h-10 border-4 border-white/50 border-t-white rounded-full animate-spin" />
          </div>
        </div>
      )}
      {status !== 'idle' && status !== 'working' && (
        <div className="bg-paper/75 backdrop-blur-sm rounded-xl border border-paper-line/50 px-4 py-3 text-sm">
          {status === 'not-found' && <p className="text-ink-soft">Couldn't make out anything to name in that photo. Try another one.</p>}
          {status === 'limit-reached' && <p className="text-label">You've used today's photo lookups. Come back tomorrow.</p>}
          {(status === 'unreachable' || status === 'error') && (
            <p className="text-clay">Couldn't analyse that photo right now. Check your connection and try again.</p>
          )}
        </div>
      )}

      {selected && (
        <div className="flex flex-col gap-3">
          <PhotoWithLabels entry={selected} imageUrl={selectedUrl} />
          {selected.title && (
            <p className="text-on-bg text-lg italic text-center" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>{selected.title}</p>
          )}

          <div className="bg-paper/75 backdrop-blur-sm rounded-xl border border-paper-line/50 shadow-sm px-4 py-3 flex flex-col gap-2">
            {selected.words.map((w, i) => {
              const state = states[i];
              const asWord = { ...w, id: `photo-preview-${i}`, level: DICTIONARY_BOOK_ID } as Word;
              return (
                <label key={i} className={`flex items-center gap-3 py-1 ${state === 'new' ? 'cursor-pointer' : ''}`}>
                  <input
                    type="checkbox"
                    className="w-5 h-5 accent-[var(--color-accent)] shrink-0"
                    disabled={state !== 'new'}
                    checked={state !== 'new' || checked.has(i)}
                    onChange={e => setChecked(prev => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(i); else next.delete(i);
                      return next;
                    })}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">
                      {w.article && <span style={{ color: ARTICLE_COLOR[w.article].text }}>{w.article} </span>}
                      {w.de}
                      {w.plural && <span className="text-ink-soft font-normal text-sm"> · die {w.plural}</span>}
                      {w.perfectTense && <span className="text-ink-soft font-normal text-sm"> · {w.perfectTense}</span>}
                    </span>
                    <span className="block text-ink-soft text-sm">{glossFor(asWord, nativeLanguage)}</span>
                  </span>
                  {state === 'in-book' && <span className="text-xs text-ink-soft shrink-0">In your book</span>}
                  {state === 'added' && <span className="text-xs text-ink-soft shrink-0">Added</span>}
                  {/* No paid audio generation for a word that isn't saved
                      yet (see SpeakerButton's allowAudioGeneration). */}
                  <SpeakerButton word={asWord} allowAudioGeneration={false} />
                </label>
              );
            })}
            {addable > 0 && (
              <button
                type="button"
                onClick={handleAdd}
                className="mt-1 w-full bg-accent text-white text-sm py-2.5 rounded-lg font-semibold hover:bg-accent-deep active:scale-95 transition-all"
              >
                Add {addable} word{addable === 1 ? '' : 's'} to My dictionary
              </button>
            )}
            {justAdded > 0 && (
              <p className="text-sm text-ink-soft text-center">
                Added {justAdded} word{justAdded === 1 ? '' : 's'}. They'll come up in your reviews.
              </p>
            )}
          </div>

          <div className="bg-paper/75 backdrop-blur-sm rounded-xl border border-paper-line/50 shadow-sm px-4 py-3 flex flex-col gap-1.5">
            <div className="flex items-start gap-2">
              <p className="flex-1 text-ink font-semibold">{selected.sentence.de}</p>
              {/* Tap-only: a sentence recording is paid (see CLAUDE.md). */}
              <TextSpeakerButton text={selected.sentence.de} />
            </div>
            <p className="text-ink-soft text-sm">{nativeLanguage === 'zh' && selected.sentence.zh ? selected.sentence.zh : selected.sentence.en}</p>
            {selected.sentence.grammar && <p className="text-label text-xs">{selected.sentence.grammar}</p>}
          </div>

          <button type="button" onClick={handleDelete} className="text-on-bg/60 text-sm self-center underline">
            Delete this photo
          </button>
        </div>
      )}

      {entries.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-on-bg/70 text-sm">Your photos · saved on this device only</p>
          <div className="grid grid-cols-3 gap-2">
            {entries.map(e => (
              <Thumb key={e.id} entry={e} active={e.id === selectedId} onClick={() => { setSelectedId(e.id); setStatus('idle'); }} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
