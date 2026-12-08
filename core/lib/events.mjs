// Events of a story: .harness/work-items/<story>/events.jsonl, one JSON object per line, append-only (P14, spec 6.3).
// Many machines append on many branches; .gitattributes marks *.jsonl as merge=union, so merging keeps every line of
// every side without a conflict, and the current state is computed from the events (A1-1).
//   { "id": "<ULID>", "at": "<ISO time>", "type": "agent-finished", "by": "dev-2", ...fields of the type }
// Event ids are ULIDs (spec 6.4): T6 (unique-ids) reports two events with the same id after a merge.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ulid } from './ulid.mjs';

export const WORK_ITEMS_DIR = '.harness/work-items';
const RE_STORY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/; // a Jira key, e.g. ABC-101 (spec 6.4)

export const eventsFile = (story) => `${WORK_ITEMS_DIR}/${story}/events.jsonl`;

/** Appends one event and returns it. The line is written with a single append, ending in a newline. */
export function appendEvent(root, story, { type, by, ...fields }, now = new Date()) {
  if (!RE_STORY.test(story)) throw new Error(`Not a story key: ${story}`);
  if (!type || !by) throw new Error('An event needs a type and the id of who made it (by)');
  const event = { id: ulid(now.getTime()), at: now.toISOString(), type, by, ...fields };
  const file = join(root, eventsFile(story));
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(event)}\n`);
  return event;
}

/**
 * Parses an events.jsonl text. Returns { events, bad } where bad lists { line, text } that are not JSON objects with an id.
 * Events are sorted by id (ULID = time order), so the order of lines after a union merge does not matter.
 */
export function parseEvents(text) {
  const events = [];
  const bad = [];
  String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .forEach((line, i) => {
      if (!line.trim()) return;
      try {
        const e = JSON.parse(line);
        if (e && typeof e === 'object' && typeof e.id === 'string') events.push(e);
        else bad.push({ line: i + 1, text: line });
      } catch {
        bad.push({ line: i + 1, text: line });
      }
    });
  events.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { events, bad };
}

export function readEvents(root, story) {
  const file = join(root, eventsFile(story));
  return parseEvents(existsSync(file) ? readFileSync(file, 'utf8') : '');
}
