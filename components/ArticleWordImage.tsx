'use client';

import { useEffect, useState } from 'react';
import { Word } from '../lib/words';
import { imageUrlForWord } from '../lib/wordImage';
import { WORDS_WITH_IMAGES } from '../lib/wordImageManifest';
import { ARTICLE_COLOR, Article } from '../lib/articleColors';

// A noun's normal picture on a round backdrop for article practice: plain
// while the learner is choosing (a coloured backdrop would give the answer
// away), then filled with the article's colour once answered — the moment
// the colour should stick. Nothing for a noun without a picture.
export default function ArticleWordImage({ word, revealed }: { word: Word; revealed: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [word.id]);
  if (!WORDS_WITH_IMAGES.has(word.id) || failed) return null;
  const color = word.article ? ARTICLE_COLOR[word.article as Article] : null;
  return (
    <div
      className="w-28 h-28 rounded-full flex items-center justify-center transition-colors duration-300"
      style={{
        backgroundColor: revealed && color ? color.soft : 'rgba(120, 113, 108, 0.12)',
        boxShadow: revealed && color ? `inset 0 0 0 3px ${color.solid}` : undefined,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img key={word.id} src={imageUrlForWord(word)} alt="" onError={() => setFailed(true)} className="w-20 h-20 object-contain" />
    </div>
  );
}
