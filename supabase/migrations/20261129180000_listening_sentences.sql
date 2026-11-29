-- Listening sentences for the 3rd review (see supabase/functions/
-- listening-sentence): made the first time any learner needs one for a
-- word, then reused by everyone. Only the Edge Function (service role)
-- reads or writes this table.
create table if not exists public.listening_sentences (
  key text primary key,            -- corpus word id, or custom:<word>|<type>
  word_de text not null,
  level text,
  sentence text not null,          -- the full German sentence
  answer text not null,            -- the word exactly as it appears in it
  hint_en text,
  hint_zh text,
  audio_path text,                 -- in the custom-word-audio bucket
  audio_verified boolean not null default false,
  reports integer not null default 0,
  previous jsonb not null default '[]'::jsonb, -- replaced versions, newest last
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.listening_sentences enable row level security;
