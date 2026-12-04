import { REVIEW_BANNED_WORDS } from '@ticketify/shared';
import { foldDiacritics } from '../movies/slug';

const EXACT = new Set<string>(REVIEW_BANNED_WORDS.exact);
const FOLDED = new Set<string>(REVIEW_BANNED_WORDS.folded);

/** Words of a text in lower case: runs of letters (any script) and digits. */
const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * Whether a review's text should wait for an admin (UC-C06): a word is on the exact list (with
 * its diacritics), or, folded, on the abbreviation list. Whole words only, so "lớn",
 * "cutting" or "ccc" pass.
 */
export function needsModeration(content: string | null): boolean {
  if (!content) return false;
  const words = wordsOf(content.normalize('NFC'));
  return words.some((word) => EXACT.has(word) || FOLDED.has(foldDiacritics(word)));
}
