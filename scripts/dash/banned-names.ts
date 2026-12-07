/**
 * Names the project never ships (the repository's naming rules), as patterns for the dash bake and its checks. Built
 * from fragments so this file does not spell them either. A match needs a non-letter (or the text's edge) on both
 * sides, so it also finds them between `-` and `_` in a file name; multi-word names allow spaces, `_` or `-` between
 * their words.
 */
const NAMES: readonly (readonly string[])[] = [
  ["v" + "rc"],
  ["vir" + "tual", "rac" + "ing", "ca" + "rs"],
  ["r" + "ss"],
  ["ra" + "ce", "si" + "m", "stu" + "dio"],
  ["u" + "rd"],
  ["uni" + "ted", "rac" + "ing", "des" + "ign"],
  ["c" + "sp"],
  ["cus" + "tom", "sha" + "ders"],
  ["lig" + "hts", "pa" + "tch"],
  ["cre" + "w", "chi" + "ef"],
];

export const BANNED_NAME_PATTERNS: readonly RegExp[] = NAMES.map(
  (words) => new RegExp(`(?<![a-z])${words.join("[\\s_-]*")}(?![a-z])`, "i")
);

/** The banned names a text carries (their patterns, for a report that names none of them) */
export function bannedNameHits(text: string): string[] {
  return BANNED_NAME_PATTERNS.filter((re) => re.test(text)).map((re, i) => `banned name #${BANNED_NAME_PATTERNS.indexOf(re) + 1 || i + 1}`);
}

/** The printable ASCII runs of at least `min` characters in a binary file, for scanning it as text */
export function printableRuns(buf: Uint8Array, min = 4): string {
  const out: string[] = [];
  let cur = "";
  for (const b of buf) {
    if (b >= 0x20 && b < 0x7f) cur += String.fromCharCode(b);
    else {
      if (cur.length >= min) out.push(cur);
      cur = "";
    }
  }
  if (cur.length >= min) out.push(cur);
  return out.join("\n");
}
