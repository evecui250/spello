-- Per-learner progress on grammar exercises that aren't tied to one book:
-- the Präpositionen game's per-item record and the past-tense step's verb
-- stats (see lib/grammarProgress.ts). One jsonb blob, merged item by item.
alter table public.user_progress add column if not exists grammar_progress jsonb;

-- The Präpositionen game (components/PrepositionGame.tsx): one row per
-- finished round, +1 coin like the other games.
alter table public.game_plays drop constraint if exists game_plays_game_check;
alter table public.game_plays add constraint game_plays_game_check
  check (game in ('wortpaare', 'artikel_blitz', 'sentence', 'words_in_context', 'prepositions'));
