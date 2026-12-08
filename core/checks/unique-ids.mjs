// T6 · unique-ids: two records with the same id after a merge (spec section 8).
// Many machines create records on many branches, then union merges keep every line (spec 6.4). Looks at:
//   - events: every id in .harness/work-items/*/events.jsonl appears once across all stories (ULIDs: a repeat means a line
//     was copied, or two machines made ids by hand); a line that is not an event with an id is reported too;
//   - decisions: two files in the decision folder with the same number (e.g. two branches each added "0005-…").
// Not lessons: Halter's lesson log repeats a lesson's id on purpose to record a new status (append-only event log).
// Readable numbers (L-0031, DEC-0016) given by CI on merge come later (stage 2); then this check covers them as well.
import { WORK_ITEMS_DIR, parseEvents } from '../lib/events.mjs';
import { HALTER_DECISIONS_DIR } from '../lib/halter.mjs';
import { t } from '../lib/i18n.mjs';

const RE_EVENTS = new RegExp(`^${WORK_ITEMS_DIR.replace(/\./g, '\\.')}/[^/]+/events\\.jsonl$`);
const DECISION_DIRS = ['docs/decisions', HALTER_DECISIONS_DIR];
const RE_DECISION = /^(\d{3,})-[^/]+\.md$/;

export default {
  code: 'T6',
  name: 'unique-ids',
  description: 'No event id or decision number appears twice after merging',
  modes: ['fast', 'full'],
  async check(ctx) {
    const files = ctx.trackedFiles('T6');
    const failures = [];
    const seen = new Map(); // id -> file of first occurrence
    for (const file of files.filter((f) => RE_EVENTS.test(f)).sort()) {
      const { events, bad } = parseEvents(ctx.readFile(file));
      for (const b of bad) {
        failures.push({ file, reason: t('checks', 't6.badLine', { line: b.line }), fix: t('checks', 't6.badLineFix') });
      }
      for (const e of events) {
        if (seen.has(e.id)) {
          failures.push({ file, reason: t('checks', 't6.duplicateEvent', { id: e.id, first: seen.get(e.id) }), fix: t('checks', 't6.duplicateEventFix') });
        } else {
          seen.set(e.id, file);
        }
      }
    }
    for (const dir of DECISION_DIRS) {
      const numbers = new Map();
      for (const file of files.filter((f) => f.startsWith(`${dir}/`)).sort()) {
        const m = RE_DECISION.exec(file.slice(dir.length + 1));
        if (!m) continue;
        const n = Number(m[1]);
        if (numbers.has(n)) {
          failures.push({ file, reason: t('checks', 't6.duplicateDecision', { number: m[1], first: numbers.get(n) }), fix: t('checks', 't6.duplicateDecisionFix') });
        } else {
          numbers.set(n, file);
        }
      }
    }
    return failures;
  },
};
