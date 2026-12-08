// Vietnamese letters, for the scans that keep what HalterX ships in English (DEC 0005, DEC 0008): the English-product test
// and the scan of a public release (scripts/export-release.mjs).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Vietnamese letters: the seven letters with a breve, circumflex, horn or bar, the precomposed tone marks (U+1EA0–U+1EF9), the Latin-1 vowels with grave, acute or
// tilde that Vietnamese also uses, and combining tone marks (text written in decomposed form).
export const VIETNAMESE = /[\u00e0\u00e1\u00e3\u00e8\u00e9\u00ec\u00ed\u00f2\u00f3\u00f5\u00f9\u00fa\u00fd\u00c0\u00c1\u00c3\u00c8\u00c9\u00cc\u00cd\u00d2\u00d3\u00d5\u00d9\u00da\u00dd\u0103\u00e2\u0111\u00ea\u00f4\u01a1\u01b0\u0102\u00c2\u0110\u00ca\u00d4\u01a0\u01af\u1ea0-\u1ef9\u0300-\u0303\u0309\u0323]/;

/** Lines with Vietnamese letters in the given files: [{ file, line, text }]. */
export function vietnameseLines(root, files) {
  const found = [];
  for (const file of files) {
    let text;
    try {
      text = readFileSync(join(root, file), 'utf8');
    } catch {
      continue;
    }
    text.split('\n').forEach((line, i) => {
      if (VIETNAMESE.test(line)) found.push({ file, line: i + 1, text: line.trim().slice(0, 120) });
    });
  }
  return found;
}
