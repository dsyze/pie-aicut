#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# 1. Auto-detect Developer ID Application certificate from local Keychain if not explicitly set
if [[ -z "${APPLE_SIGNING_IDENTITY:-}" ]]; then
  DETECTED_ID="$(security find-identity -v -p codesigning | sed -n 's/.*"Developer ID Application: \([^"]*\)".*/Developer ID Application: \1/p' | head -n 1 || true)"
  if [[ -z "$DETECTED_ID" ]]; then
    echo "Error: No 'Developer ID Application' certificate found in Keychain." >&2
    echo "Install your Developer ID Application certificate or set APPLE_SIGNING_IDENTITY." >&2
    exit 1
  fi
  export APPLE_SIGNING_IDENTITY="$DETECTED_ID"
fi

echo "==> Signing identity: $APPLE_SIGNING_IDENTITY"

# 2. Build & sign Apple Silicon .app and .dmg via Tauri
#    If APPLE_API_KEY/APPLE_API_ISSUER/APPLE_API_KEY_PATH or APPLE_ID/APPLE_PASSWORD/APPLE_TEAM_ID
#    are set, Tauri CLI will also automatically notarize & staple.
CI=true pnpm --filter @mappie/desktop tauri build --target aarch64-apple-darwin --bundles app,dmg

BUNDLE_DIR="$ROOT_DIR/apps/desktop/src-tauri/target/aarch64-apple-darwin/release/bundle"
APP_PATH="$BUNDLE_DIR/macos/Pie AICut.app"
DMG_PATH="$(ls -t "$BUNDLE_DIR"/dmg/*.dmg 2>/dev/null | head -n 1 || true)"

# 3. Verify code signature
echo "==> Verifying code signature on .app ..."
codesign --verify --deep --strict --verbose=2 "$APP_PATH"

# 4. Optional notarization via `xcrun notarytool` keychain profile (APPLE_NOTARY_PROFILE)
HAS_TAURI_NOTARY=0
if [[ -n "${APPLE_API_KEY:-}" && -n "${APPLE_API_ISSUER:-}" && -n "${APPLE_API_KEY_PATH:-}" ]]; then
  HAS_TAURI_NOTARY=1
elif [[ -n "${APPLE_ID:-}" && -n "${APPLE_PASSWORD:-}" && -n "${APPLE_TEAM_ID:-}" ]]; then
  HAS_TAURI_NOTARY=1
fi

if [[ "$HAS_TAURI_NOTARY" -eq 1 ]]; then
  echo "==> Notarization handled by Tauri CLI."
elif [[ -n "${APPLE_NOTARY_PROFILE:-}" ]]; then
  if [[ -z "$DMG_PATH" || ! -f "$DMG_PATH" ]]; then
    echo "Error: DMG not found under $BUNDLE_DIR/dmg" >&2
    exit 1
  fi
  echo "==> Submitting DMG to Apple notarization service (profile: $APPLE_NOTARY_PROFILE)..."
  xcrun notarytool submit "$DMG_PATH" --keychain-profile "$APPLE_NOTARY_PROFILE" --wait
  echo "==> Stapling notarization ticket to DMG..."
  xcrun stapler staple "$DMG_PATH"
  xcrun stapler validate "$DMG_PATH"
else
  echo ""
  echo "Note: Signed with Developer ID, but NOT notarized yet."
  echo "To enable one-command notarization, save your Apple credentials once to Keychain:"
  echo "  xcrun notarytool store-credentials pie-aicut-notary \\"
  echo "    --apple-id \"<your-apple-id>\" \\"
  echo "    --team-id \"<your-team-id>\" \\"
  echo "    --password \"<app-specific-password>\""
  echo "Then run:"
  echo "  APPLE_NOTARY_PROFILE=pie-aicut-notary pnpm tauri:build:mac:signed"
fi

echo ""
echo "==> Done!"
echo "    App: $APP_PATH"
[[ -n "$DMG_PATH" ]] && echo "    DMG: $DMG_PATH"
