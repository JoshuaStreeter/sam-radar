// FAA N-number -> ICAO 24-bit address (hex), per the FAA's sequential allocation scheme.
const CHARSET = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I, O
const SUFFIX_SIZE = 1 + CHARSET.length * (1 + CHARSET.length); // 601
const BUCKET4 = 1 + CHARSET.length + 10; // 35
const BUCKET3 = 10 * BUCKET4 + SUFFIX_SIZE; // 951
const BUCKET2 = 10 * BUCKET3 + SUFFIX_SIZE; // 10111
const BUCKET1 = 10 * BUCKET2 + SUFFIX_SIZE; // 101711
const BUCKETS = [BUCKET2, BUCKET3, BUCKET4];

function suffixOffset(s: string): number {
  if (s.length === 0) return 0;
  let count = (CHARSET.length + 1) * CHARSET.indexOf(s[0]) + 1;
  if (s.length === 2) count += CHARSET.indexOf(s[1]) + 1;
  return count;
}

export function nNumberToHex(reg: string): string | null {
  let s = reg.trim().toUpperCase();
  if (s.startsWith("N")) s = s.slice(1);
  // 1-5 chars, first digit 1-9, digits then up to 2 trailing letters (no I/O)
  if (!/^[1-9][0-9]{0,4}$|^[1-9][0-9]{0,3}[A-HJ-NP-Z]{1,2}$/.test(s) || s.length > 5) return null;
  let out = 0xa00001 + (Number(s[0]) - 1) * BUCKET1;
  for (let i = 1; i < s.length; i++) {
    const c = s[i];
    if (i === 4) {
      out += CHARSET.includes(c) ? 1 + CHARSET.indexOf(c) : 1 + CHARSET.length + Number(c);
      break;
    }
    if (CHARSET.includes(c)) {
      out += suffixOffset(s.slice(i, i + 2));
      break;
    }
    out += Number(c) * BUCKETS[i - 1] + SUFFIX_SIZE;
  }
  return out.toString(16).padStart(6, "0");
}
