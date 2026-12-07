#!/usr/bin/env bash
# Notarises one file (a .zip holding the macOS app, or a signed .dmg) with Apple's notary service and waits for the
# verdict, with an App Store Connect team API key: NOTARY_API_KEY (the .p8 file's path), APPLE_API_KEY_ID and
# APPLE_API_ISSUER_ID. Prints the notary log (what Apple found, file by file) and fails unless the file is Accepted.
# Stapling the ticket is the caller's (release-launcher.yml; launcher/README.md: Signing and notarising the macOS app).
#
# Usage: launcher/tools/notarise.sh <file>
set -euo pipefail

file="${1:?usage: notarise.sh <file>}"
: "${NOTARY_API_KEY:?the path of the App Store Connect API key (.p8)}"
: "${APPLE_API_KEY_ID:?the ID of the API key}"
: "${APPLE_API_ISSUER_ID:?the issuer ID of the API key}"
auth=(--key "$NOTARY_API_KEY" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER_ID")

result="$(mktemp)"
trap 'rm -f "$result"' EXIT
echo "Notarising $(basename "$file") ($(du -h "$file" | cut -f1))"
# --wait gives one JSON answer at the end; a failure to submit or a timeout exits non-zero, a rejection doesn't
xcrun notarytool submit "$file" "${auth[@]}" --wait --timeout 1h --output-format json > "$result" || true
id="$(plutil -extract id raw -o - "$result" 2> /dev/null || true)"
status="$(plutil -extract status raw -o - "$result" 2> /dev/null || true)"
echo "$(basename "$file"): ${status:-no verdict} (submission ${id:-none})"
if [ -n "$id" ]; then
  xcrun notarytool log "$id" "${auth[@]}" || echo "(no notary log for $id)"
fi
if [ "$status" != "Accepted" ]; then
  cat "$result"
  echo "::error::$(basename "$file") was not notarised: ${status:-no verdict}"
  exit 1
fi
