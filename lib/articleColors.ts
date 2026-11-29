// One fixed colour per article, used wherever articles are practised
// (Artikel Blitz, Mistakes → Articles) so "der = blue" becomes a memory
// hook: der blue, die red, das green — the usual classroom scheme.
// Deliberately NOT used on the normal learning cards' pictures.
export type Article = 'der' | 'die' | 'das';

export const ARTICLE_COLOR: Record<Article, { solid: string; soft: string; text: string }> = {
  der: { solid: '#3B82C4', soft: 'rgba(59, 130, 196, 0.28)', text: '#2A6AA6' },
  die: { solid: '#D9534F', soft: 'rgba(217, 83, 79, 0.26)', text: '#B83E3A' },
  das: { solid: '#3E9E5F', soft: 'rgba(62, 158, 95, 0.28)', text: '#2E7F4A' },
};
