/**
 * The /cars and /circuits pages (src/app/cars, src/app/circuits): drawn on the server, they list every car and layout
 * the game's menus list, each with a link into the game and its model credit, and nothing the menus leave out
 * (preview cars, unlisted circuits). The sitemap names both, and no credit carries a name the project never uses.
 *
 *   NEXT_PUBLIC_HOSTED_CONTENT=1 npx tsx scripts/verify/verify-catalogue-pages.ts
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(64)} ${detail}`);
  if (!ok) failures.push(name);
};

async function main() {
  const { CARS, BUILT_IN_CAR_IDS } = await import('../../src/lib/cars/car-registry');
  const { CIRCUIT_VENUES, TRACKS } = await import('../../src/lib/track-registry');
  const carsPage = await import('../../src/app/cars/page');
  const circuitsPage = await import('../../src/app/circuits/page');
  const sitemap = (await import('../../src/app/sitemap')).default;
  const { I18nProvider } = await import('../../src/i18n/I18nProvider');

  // Inside the provider the root layout puts every page in, which gives components their messages
  const draw = (page: React.ComponentType) => renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(page)));
  const carsHtml = draw(carsPage.default);
  const circuitsHtml = draw(circuitsPage.default);
  const linkTo = (q: string) => `href="/play?${q}"`;

  // Cars
  if (CARS.length === 0) check('a copy that lists no car says where the game is', carsHtml.includes('No cars in this copy'));
  const missingCars = CARS.filter((c) => !carsHtml.includes(`id="${c.id}"`) || !carsHtml.includes(linkTo(`car=${encodeURIComponent(c.id)}`)));
  check('every listed car has its entry and a link into the game', missingCars.length === 0, missingCars.map((c) => c.id).join(', '));
  const listedCars = new Set<string>(CARS.map((c) => c.id));
  const leakedCars = [...BUILT_IN_CAR_IDS].filter((id) => !listedCars.has(id) && carsHtml.includes(`car=${encodeURIComponent(id)}"`));
  check('no preview or unlisted car is on /cars', leakedCars.length === 0, leakedCars.join(', '));
  check('every car names whose model it is', (carsHtml.match(/Model: /g) ?? []).length === CARS.length);
  check('/cars has one h1 and a heading per car', (carsHtml.match(/<h1/g) ?? []).length === 1 && (carsHtml.match(/<h3/g) ?? []).length === CARS.length);

  // Circuits
  const layouts = CIRCUIT_VENUES.flatMap((v) => v.layouts);
  const missingLayouts = layouts.filter((t) => !circuitsHtml.includes(linkTo(`track=${encodeURIComponent(t.id)}`)));
  check('every listed layout has a link into the game', missingLayouts.length === 0, missingLayouts.map((t) => t.id).join(', '));
  const missingVenues = CIRCUIT_VENUES.filter((v) => !circuitsHtml.includes(`id="${v.id}"`));
  check('every listed circuit has its entry', missingVenues.length === 0, missingVenues.map((v) => v.id).join(', '));
  const unlisted = TRACKS.filter((t) => t.unlisted);
  const leakedTracks = unlisted.filter((t) => circuitsHtml.includes(`track=${encodeURIComponent(t.id)}"`) || circuitsHtml.includes(`id="${t.id}"`));
  check('no unlisted circuit is on /circuits', leakedTracks.length === 0, leakedTracks.map((t) => t.id).join(', '));
  check('/circuits has one h1 and a heading per circuit', (circuitsHtml.match(/<h1/g) ?? []).length === 1 && (circuitsHtml.match(/<h3/g) ?? []).length === CIRCUIT_VENUES.length);

  // Words neither page may carry (the repository's naming rules)
  const BANNED = [/\bVRC\b/, /Virtual Racing Cars/i, /Race Sim Studio/i, /\bURD\b/, /United Racing Design/i, /Custom Shaders/i, /Lights Patch/i, /\bCSP\b/, /Kunos/i];
  for (const [name, html] of [['/cars', carsHtml], ['/circuits', circuitsHtml]] as const) {
    const hits = BANNED.filter((re) => re.test(html.replace(/<[^>]+>/g, ' ')));
    check(`${name} names nobody the project never credits`, hits.length === 0, hits.map(String).join(', '));
  }

  // Search engines find them
  const urls = sitemap().map((e) => new URL(e.url).pathname);
  check('the sitemap lists /cars and /circuits', urls.includes('/cars') && urls.includes('/circuits'), urls.join(' '));
  check('each page has its own canonical address', carsPage.metadata.alternates?.canonical === '/cars' && circuitsPage.metadata.alternates?.canonical === '/circuits');

  if (failures.length) {
    console.error(`\n${failures.length} check(s) failed`);
    process.exit(1);
  }
  console.log('\nAll catalogue page checks passed.');
}

void main();
