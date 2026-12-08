// Match paths against simple glob patterns, no external library needed.
//   *   matches any character except "/"
//   **  matches anything, including "/"; a leading "**/" also matches "no folder at all"
//   ?   matches one character except "/"
const boNho = new Map();

export function globSangRegex(glob) {
  if (boNho.has(glob)) return boNho.get(glob);
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          re += '(?:.*/)?';
        } else {
          re += '.*';
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if ('\\^$+.()|{}[]'.includes(c)) {
      re += `\\${c}`;
    } else {
      re += c;
    }
  }
  const ketQua = new RegExp(`^${re}$`);
  boNho.set(glob, ketQua);
  return ketQua;
}

export function khop(duongDan, globs = []) {
  const p = String(duongDan).replace(/\\/g, '/');
  return globs.some((g) => globSangRegex(g).test(p));
}
