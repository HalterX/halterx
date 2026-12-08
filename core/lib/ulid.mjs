// ULID: ids made on many machines without talking to each other (spec 6.4): 48-bit time in ms + 80 random bits,
// Crockford base32, 26 characters, sortable by time. Within one process, ids made in the same millisecond still sort
// (the random part is incremented). No external package.
import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

let lastTime = -1;
let lastRandom = null; // 16 digits of 5 bits

function randomDigits() {
  const bytes = randomBytes(16);
  return [...bytes].map((b) => b & 31);
}

function increment(digits) {
  const next = [...digits];
  for (let i = next.length - 1; i >= 0; i--) {
    if (next[i] < 31) {
      next[i] += 1;
      return next;
    }
    next[i] = 0;
  }
  throw new Error('ULID random part overflow within one millisecond');
}

export function ulid(now = Date.now()) {
  let random;
  if (now === lastTime) random = increment(lastRandom);
  else random = randomDigits();
  lastTime = now;
  lastRandom = random;
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  return time + random.map((d) => ALPHABET[d]).join('');
}

/** Time of a ULID, in ms since the epoch. */
export function ulidTime(id) {
  let t = 0;
  for (const c of id.slice(0, 10)) t = t * 32 + ALPHABET.indexOf(c);
  return t;
}
