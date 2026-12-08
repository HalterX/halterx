// Messages for people, in English like everything HalterX puts into a project (DEC 0005),
// kept in catalogs core/i18n/en/<namespace>.json, never inline in code.
//
//   t('gate', 'result.green', { checks: 12 })   // "{checks}" placeholders are filled from params
//
// Words that differ between GitLab and GitHub are never written into a message: "{platform}" (GitLab, GitHub), "{cr}"
// (MR, PR) and "{changeRequest}" (merge request, pull request) are filled from the current platform (core/platform),
// unless params give them.
//
// An unknown key returns "ns:key", so a missing message shows up in tests instead of an empty string.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { wordsOf } from '../platform/index.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'i18n', 'en');
const cache = new Map();

function catalog(ns) {
  if (!cache.has(ns)) {
    let data = {};
    try {
      data = JSON.parse(readFileSync(join(DIR, `${ns}.json`), 'utf8'));
    } catch {
      data = {};
    }
    cache.set(ns, data);
  }
  return cache.get(ns);
}

const fill = (text, params) => String(text).replace(/\{(\w+)\}/g, (m, k) => (params[k] === undefined ? m : String(params[k])));

/** text with "{platform}", "{cr}" and "{changeRequest}" filled from the current platform; other text, and non-strings, as they are. */
export function withPlatformWords(text) {
  if (typeof text !== 'string') return text;
  const { platform, cr, changeRequest } = wordsOf();
  return fill(text, { platform, cr, changeRequest });
}

export function t(ns, key, params = {}) {
  const text = catalog(ns)[key];
  if (text === undefined) return `${ns}:${key}`;
  const { platform, cr, changeRequest } = wordsOf();
  return fill(text, { platform, cr, changeRequest, ...params });
}
