// Reads the trailer block of a commit message: the last paragraph, "Key: value" lines (spec 6.4).
//   Agent: dev
//   On-behalf-of: dev-2
//   Model: anthropic/claude-sonnet-5-5
//   Story: ABC-101
// Same rule as Halter's K8: only the last paragraph counts (a line "Agent: dev" in the body, followed by a blank line,
// is not a trailer). Lines starting with # are git comments still in the message file when the hook runs.
// Keys are compared without case; values are trimmed. A key may appear several times (all values kept, in order).

/** Agent names that mean "a person made this commit": HalterX writes human; Halter (until proposal 0001) writes nguoi. */
export const HUMAN_AGENT_NAMES = new Set(['human', 'nguoi']);

const RE_TRAILER = /^([A-Za-z][\w-]*):\s*(.*?)\s*$/;

/** Returns Map<lowercase key, string[]> of the trailer block. */
export function readTrailers(message) {
  const lines = String(message ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => !l.startsWith('#'));
  let end = lines.length - 1;
  while (end >= 0 && !lines[end].trim()) end--;
  let start = end;
  while (start > 0 && lines[start - 1].trim()) start--;
  const out = new Map();
  if (start <= 0) return out; // a one-paragraph message (subject only) has no trailer block
  for (const line of lines.slice(start, end + 1)) {
    const m = RE_TRAILER.exec(line.trim());
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(m[2]);
  }
  return out;
}

/** "human", an agent role name, or null when the message has no Agent trailer. Several different values: returns "". */
export function agentOf(trailers) {
  const values = [...new Set((trailers.get('agent') ?? []).map((v) => v.toLowerCase()))];
  if (!values.length) return null;
  if (values.length > 1) return '';
  return HUMAN_AGENT_NAMES.has(values[0]) ? 'human' : values[0];
}

export const firstValue = (trailers, key) => (trailers.get(key.toLowerCase()) ?? [])[0] ?? null;
