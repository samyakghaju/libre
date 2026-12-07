/**
 * One three.js in the bundle (next.config.ts, the webpack config's `three` aliases). Webpack looks for a package in
 * every node_modules up the tree, including a node_modules inside node_modules, which Node skips. A copied
 * node_modules that carries a link to another checkout's (node_modules/node_modules -> …) then hands the libraries
 * inside it (takram's sky, postprocessing) that other checkout's three, while the game gets the copy's: two
 * WebGLRenderer classes, takram's `instanceof WebGLRenderer` fails on the game's renderer, and the physical sky stops
 * with "reading 'hasFeature'". This builds that layout in a temp folder and checks that webpack's resolver, given the
 * config's aliases, sends every `three` request to one package, from the game's code and from inside the libraries;
 * then it checks the same on this checkout.
 *
 *   npx tsx scripts/verify/verify-one-three.ts
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import enhancedResolve from 'enhanced-resolve';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(72)} ${detail}`);
  if (!ok) failures.push(name);
};

type Alias = Record<string, string>;
type WebpackHook = (config: { resolve: { alias: Record<string, unknown> } }) => { resolve: { alias: Record<string, unknown> } };

const repo = process.cwd();
const configPath = join(repo, 'next.config.ts');

/** next.config.ts's config as `next build` sees it (the export is the config, or a function of the phase) */
function loadConfig(): { webpack?: WebpackHook; turbopack?: unknown } {
  delete require.cache[require.resolve(configPath)];
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const exported = require(configPath).default as unknown;
  return typeof exported === 'function' ? exported('phase-production-build', { defaultConfig: {} }) : (exported as { webpack?: WebpackHook });
}

/** next.config.ts's webpack aliases, read with `cwd` as the project folder (the config finds three from there) */
function aliasesFrom(cwd: string): Alias {
  const before = process.cwd();
  process.chdir(cwd);
  try {
    const config = loadConfig();
    if (typeof config.webpack !== 'function') return {};
    return config.webpack({ resolve: { alias: {} } }).resolve.alias as Alias;
  } finally {
    process.chdir(before);
  }
}

/** Webpack 5's resolver as Next sets it up for browser code (ESM imports), with the given aliases */
const resolverWith = (alias: Alias) =>
  enhancedResolve.create.sync({
    conditionNames: ['import', 'module', 'browser', 'default'],
    mainFields: ['browser', 'module', 'main'],
    extensions: ['.js', '.mjs', '.ts', '.tsx'],
    symlinks: true,
    alias,
  });
const where = (resolve: ReturnType<typeof resolverWith>, from: string, request: string) => {
  try {
    const found = resolve(from, request);
    return found ? realpathSync(found) : 'not found';
  } catch (e) {
    return `error: ${(e as Error).message.split('\n')[0]}`;
  }
};

// 1. The layout that broke the sky, in a temp folder: a project whose node_modules is a copy with three and a library
//    that imports it, plus a node_modules/node_modules link to another tree that has its own three
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'one-three-')));
try {
  const threeExports = (JSON.parse(readFileSync(join(repo, 'node_modules/three/package.json'), 'utf8')) as { exports: unknown }).exports;
  const writeFile = (file: string, text: string) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  const fakeThree = (dir: string) => {
    writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'three', version: '0.0.0', type: 'module', exports: threeExports }));
    for (const f of ['build/three.module.js', 'build/three.webgpu.js', 'build/three.tsl.js', 'build/three.core.js', 'examples/jsm/loaders/EXRLoader.js']) writeFile(join(dir, f), 'export {};\n');
    writeFile(join(dir, 'build/three.cjs'), 'module.exports = {};\n');
  };
  writeFile(join(tmp, 'package.json'), JSON.stringify({ name: 'layout', private: true }));
  writeFile(join(tmp, 'src/lib/render/x.ts'), 'export {};\n');
  fakeThree(join(tmp, 'node_modules/three'));
  writeFile(join(tmp, 'node_modules/@takram/three-geospatial/package.json'), JSON.stringify({ name: '@takram/three-geospatial', type: 'module', exports: { '.': { import: './build/index.js' } } }));
  writeFile(join(tmp, 'node_modules/@takram/three-geospatial/build/index.js'), "import { WebGLRenderer } from 'three';\nexport { WebGLRenderer };\n");
  fakeThree(join(tmp, 'other/node_modules/three'));
  symlinkSync(join(tmp, 'other/node_modules'), join(tmp, 'node_modules/node_modules'));

  const game = join(tmp, 'src/lib/render');
  const library = join(tmp, 'node_modules/@takram/three-geospatial/build');
  const plain = resolverWith({});
  const gameThree = where(plain, game, 'three');
  const libraryThree = where(plain, library, 'three');
  check('copied layout, no aliases: the library gets another three (the hazard)', gameThree !== libraryThree, libraryThree.replace(tmp, '<tmp>'));

  const aliases = aliasesFrom(tmp);
  check('next.config.ts gives webpack `three` aliases', Object.keys(aliases).some((k) => k.startsWith('three')), Object.keys(aliases).join(' '));
  const pinned = resolverWith(aliases);
  const own = join(tmp, 'node_modules/three');
  for (const request of ['three', 'three/webgpu', 'three/tsl', 'three/addons/loaders/EXRLoader.js', 'three/examples/jsm/loaders/EXRLoader.js']) {
    const a = where(pinned, game, request);
    const b = where(pinned, library, request);
    check(`copied layout, with aliases: '${request}' is one file, the project's`, a === b && a.startsWith(own + '/'), `${a.replace(tmp, '<tmp>')}${a === b ? '' : ` vs ${b.replace(tmp, '<tmp>')}`}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// 2. This checkout: the aliases point at files that exist, and the game and the libraries that import three get the
//    same files through them. The config also names a `turbopack` config: with a `webpack` one alone, Next 16 stops a
//    default (Turbopack) `next build`, which is what CI and the deploy run
const rawConfig = loadConfig();
check('a webpack config comes with a turbopack config (CI builds with Turbopack)', !rawConfig.webpack || Boolean(rawConfig.turbopack));
const aliases = aliasesFrom(repo);
for (const [key, target] of Object.entries(aliases)) {
  if (!key.startsWith('three')) continue;
  let kind = 'missing';
  try {
    kind = statSync(target).isDirectory() ? 'dir' : 'file';
  } catch {}
  check(`alias ${key} points at something that exists`, kind !== 'missing', `${kind} ${target.replace(repo, '.')}`);
}
const pinned = resolverWith(aliases);
const libraries = ['@takram/three-geospatial', '@takram/three-atmosphere', '@takram/three-clouds', 'postprocessing'];
for (const request of ['three', 'three/webgpu', 'three/tsl', 'three/addons/loaders/EXRLoader.js']) {
  const game = where(pinned, join(repo, 'src/lib/render'), request);
  const others = libraries.map((lib) => where(pinned, join(repo, 'node_modules', lib, 'build'), request));
  check(`this checkout: '${request}' is one file for the game and ${libraries.length} libraries`, !game.startsWith('error') && others.every((x) => x === game), game.replace(realpathSync(repo), '.'));
}

if (failures.length) {
  console.error(`\n${failures.length} one-three check(s) failed`);
  process.exit(1);
}
console.log('\nAll one-three checks passed.');
