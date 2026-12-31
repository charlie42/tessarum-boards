// Normalizes European/Nordic characters that Unicode NFKD does not decompose,
// plus strips accents and punctuation so "kobke", "hammershoi", "cw eckersberg",
// and "mednyanszky" match cleanly.
const EXTRA_FOLDS: Record<string, string> = {
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  å: 'a'
};

export function foldText(input: string): string {
  const lowered = input.toLowerCase();
  let replaced = '';
  for (const ch of lowered) {
    replaced += EXTRA_FOLDS[ch] ?? ch;
  }
  return replaced
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z])\.([a-z])\./g, '$1$2')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
