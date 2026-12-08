// Language layer (decision D16): every user-facing string of Halter lives in English catalogs in this repo,
// core/i18n/en/<namespace>.json. A machine may add a language pack kept OUTSIDE the repo:
//
//   <halter>/.halter-lang.local   (gitignored)   {"lang": "vi", "pack": "D:/AI/Claude/halter-vi/i18n"}
//
// Then t() reads <pack>/<lang>/<namespace>.json first and falls back to English for any missing key.
// Overrides: env HALTER_LANG (e.g. "en" forces English) and HALTER_LANG_PACK. Under the Node test runner
// (NODE_TEST_CONTEXT is set) the pack is ignored unless HALTER_LANG is set, so tests are deterministic on every machine.
//
//   t('checks', 'k4.tooManyLines', { lines: 120, limit: 100 })   // "{lines}" placeholders are filled from params
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HALTER = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EN_DIR = join(HALTER, 'core', 'i18n', 'en');
const cache = new Map();

function readJson(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Active language and pack directory: { lang, pack } ("en" and null when no pack is configured). */
export function activeLanguage(env = process.env) {
  if (env.HALTER_LANG === 'en') return { lang: 'en', pack: null };
  const local = readJson(join(HALTER, '.halter-lang.local')) ?? {};
  const lang = env.HALTER_LANG || (env.NODE_TEST_CONTEXT ? 'en' : local.lang) || 'en';
  const pack = env.HALTER_LANG_PACK || local.pack || null;
  return lang === 'en' || !pack ? { lang: 'en', pack: null } : { lang, pack };
}

function catalog(dir, ns) {
  const file = join(dir, `${ns}.json`);
  if (!cache.has(file)) cache.set(file, readJson(file) ?? {});
  return cache.get(file);
}

const fill = (text, params) => String(text).replace(/\{(\w+)\}/g, (m, k) => (params[k] === undefined ? m : String(params[k])));

/** Translated, filled string for namespace + key. Unknown key in English too: returns "ns:key" so it shows up in tests. */
export function t(ns, key, params = {}, env = process.env) {
  const { lang, pack } = activeLanguage(env);
  const local = lang !== 'en' ? catalog(join(pack, lang), ns)[key] : undefined;
  const text = local ?? catalog(EN_DIR, ns)[key];
  return text === undefined ? `${ns}:${key}` : fill(text, params);
}

/**
 * Path of a file that may exist per language (e.g. the project templates in templates/du-an/), given relative to the Halter
 * root: <pack>/<lang>/<rel> when the active language pack has that file, otherwise the repo file <halter>/<rel>.
 */
export function localizedPath(rel, env = process.env) {
  const { lang, pack } = activeLanguage(env);
  if (lang !== 'en') {
    const local = join(pack, lang, rel);
    if (existsSync(local)) return local;
  }
  return join(HALTER, rel);
}

/** For tests: forget cached catalogs (after writing a temporary pack). */
export function clearI18nCache() {
  cache.clear();
}
