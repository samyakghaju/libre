#!/bin/sh
# Xcode's "Bundle the game" build phase: copies the store build of the game (apple/build/web, made by
# `npm run apple:web`) into the app as web/, which GameServer serves at librecorsa://app/.
set -eu

src="${LIBRECORSA_WEB_DIR:-$SRCROOT/build/web}"
dest="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/web"

if [ ! -f "$src/index.html" ] || [ ! -f "$src/app-store.json" ]; then
  echo "error: no store build of the game in $src: run \`npm run apple:web\` first (apple/README.md)"
  exit 1
fi
mkdir -p "$dest"
rsync -a --delete "$src/" "$dest/"
echo "Bundled $(du -sh "$dest" | cut -f1) of the game from $src"
