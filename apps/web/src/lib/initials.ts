/** "Nguyễn Văn An" → "NA": first and last word, for an avatar disc. */
export function initials(fullName: string) {
  const words = fullName.trim().split(/\s+/);
  return (
    (words[0]?.[0] ?? '') + (words.length > 1 ? (words.at(-1)?.[0] ?? '') : '')
  ).toUpperCase();
}
