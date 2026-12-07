/**
 * Seals or opens one file with the content key, to check what upload-hosted.mjs sends and what the site serves
 * (docs/HOSTED-CONTENT.md). The key comes from LIBRECORSA_CONTENT_KEY, the file LIBRECORSA_CONTENT_KEY_FILE names, or
 * `.content-key` at the repository's root (scripts/lib/content-seal.mjs).
 *
 *   npm run content-seal -- keygen                     prints a new random key (base64), for the repository secret
 *   npm run content-seal -- seal <file> <out>          seals a file as upload-hosted.mjs does
 *   npm run content-seal -- open <file> <out>          opens a sealed file (a plain one is copied as it is)
 *   npm run content-seal -- check <file or URL> ...    says whether each is sealed, and with a key whether it opens to a GLB
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isSealed, loadContentKeys, newKey, open, seal, SEAL_HEADER_BYTES, SEAL_TAG_BYTES } from "../lib/content-seal.mjs";

const [command, ...rest] = process.argv.slice(2);
const usage = () => {
  console.error("Usage: content-seal keygen | seal <file> <out> | open <file> <out> | check <file or URL> ...");
  process.exit(1);
};

/** The machine's keys, or an exit with a note on where to put one */
function keys() {
  const { keys: found } = loadContentKeys();
  if (!found.length) {
    console.error("No content key: set LIBRECORSA_CONTENT_KEY, or LIBRECORSA_CONTENT_KEY_FILE, or .content-key at the repository's root");
    process.exit(1);
  }
  return found;
}

const mb = (n) => `${(n / 1048576).toFixed(2)} MB`;

async function read(source) {
  if (!/^https?:\/\//.test(source)) return readFileSync(source);
  const res = await fetch(source);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function paths(rest) {
  const [input, output] = rest;
  if (!input || !output) usage();
  if (path.resolve(input) === path.resolve(output)) {
    console.error("The output must be another file: the input is never overwritten");
    process.exit(1);
  }
  return [input, output];
}

switch (command) {
  case "keygen":
    console.log(newKey());
    break;
  case "seal": {
    const [input, output] = paths(rest);
    const bytes = readFileSync(input);
    if (isSealed(bytes)) {
      console.error(`${input} is sealed already`);
      process.exit(1);
    }
    const sealed = seal(bytes, keys()[0]);
    writeFileSync(output, sealed);
    console.log(`${output}: ${mb(bytes.length)} sealed to ${mb(sealed.length)}`);
    break;
  }
  case "open": {
    const [input, output] = paths(rest);
    const bytes = readFileSync(input);
    const opened = open(bytes, isSealed(bytes) ? keys() : []);
    writeFileSync(output, opened);
    console.log(`${output}: ${isSealed(bytes) ? `opened, ${mb(bytes.length)} to ${mb(opened.length)}` : "not sealed, copied as it is"}`);
    break;
  }
  case "check": {
    if (!rest.length) usage();
    const { keys: found } = loadContentKeys();
    let bad = 0;
    for (const source of rest) {
      try {
        const bytes = await read(source);
        if (!isSealed(bytes)) {
          const glb = bytes.subarray(0, 4).toString("latin1") === "glTF";
          console.log(`${source}: not sealed (${glb ? "a plain GLB" : "not a GLB"}, ${mb(bytes.length)})`);
          continue;
        }
        const note = `sealed, format ${bytes[4]}, key id ${bytes[5]}, ${mb(bytes.length - SEAL_HEADER_BYTES - SEAL_TAG_BYTES)} of ciphertext`;
        if (!found.length) {
          console.log(`${source}: ${note} (no key here to open it)`);
          continue;
        }
        const opened = open(bytes, found);
        const glb = opened.subarray(0, 4).toString("latin1") === "glTF";
        if (!glb) bad++;
        console.log(`${source}: ${note}; opens to ${glb ? "a GLB" : "something that is not a GLB"} of ${mb(opened.length)}`);
      } catch (err) {
        bad++;
        console.log(`${source}: ${err instanceof Error ? err.message : err}`);
      }
    }
    process.exit(bad ? 1 : 0);
  }
  default:
    usage();
}
