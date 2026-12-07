# 1958 Pontiac Bonneville Test Car Fixture

Development and verification fixture for Nepal Racing. This folder sits outside `public/` so it is never copied into production static exports (`out/`), the deployed site, the desktop launcher seed or App Store builds.

## Loading in development

Start the dev server (`npm run dev`) and open the game with:

```text
/play?car=mod:test.pontiac-1958/bonneville-58
```

In development (`NODE_ENV === "development"`), `next.config.ts` serves mod packages under `test-content/` at `/mods/<package-id>/...` and exposes them at `/mods/_dev.json`, which `src/lib/mods/mod-loader.ts` reads alongside any local packages in `public/mods/`.

## Verification

Run the headless verification suite without any hosted files:

```bash
npx tsx scripts/verify/verify-test-car.ts
```
