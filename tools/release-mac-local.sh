#!/usr/bin/env bash
# Build the Apple Silicon macOS release on this Mac and attach it to the SAME draft release that CI
# created for Windows: GitHub Release (v<version>) + DeskFamiliar Hub draft (target darwin-aarch64).
#
# Hosted macOS runners are not used for this private repo, so macOS ships from a local Mac.
# Intel (x86_64) Macs are intentionally not built. No CN mirror: Hub serves the GitHub URL.
#
# Requirements on this Mac:
#   - Developer ID Application certificate in Keychain (see tools/build-mac-signed.sh; optional
#     notarization via APPLE_NOTARY_PROFILE or APPLE_API_* / APPLE_ID env vars)
#   - Tauri updater private key: TAURI_SIGNING_PRIVATE_KEY (content or path), or a key file at
#     TAURI_SIGNING_PRIVATE_KEY_PATH (default ~/.tauri/pie-aicut.key). Must match the key in the
#     TAURI_SIGNING_PRIVATE_KEY GitHub secret, otherwise in-app updates fail signature checks.
#   - HUB_CI_TOKEN env var (same value as the GitHub secret) to push the Hub draft
#   - gh (logged in), python3, pnpm, Rust with the aarch64-apple-darwin target
#
# Usage:
#   HUB_CI_TOKEN=... pnpm release:mac              # full flow
#   SKIP_HUB=1 pnpm release:mac                    # build + upload to GitHub only
#   SKIP_BUILD=1 HUB_CI_TOKEN=... pnpm release:mac # re-upload/re-sync an existing build
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

REPO="${GITHUB_REPOSITORY:-dsyze/pie-aicut}"
TARGET="darwin-aarch64"
BUNDLE_DIR="$ROOT_DIR/apps/desktop/src-tauri/target/aarch64-apple-darwin/release/bundle"
META_DIR="$ROOT_DIR/dist-meta/mac-local"

die() { echo "Error: $*" >&2; exit 1; }

[[ "$(uname -s)" == "Darwin" ]] || die "run this on macOS"
[[ "$(uname -m)" == "arm64" ]] || echo "Warning: not an Apple Silicon host; cross-compiling aarch64." >&2
for bin in gh python3 pnpm; do command -v "$bin" >/dev/null || die "'$bin' not found"; done
gh auth status >/dev/null 2>&1 || die "gh is not logged in (run: gh auth login)"

VERSION="$(python3 -c 'import json;print(json.load(open("apps/desktop/src-tauri/tauri.conf.json",encoding="utf-8-sig"))["version"])')"
TAG="v${VERSION}"
echo "==> Pie AICut ${TAG} · ${TARGET} · ${REPO}"

if [[ "${SKIP_HUB:-0}" != "1" && -z "${HUB_CI_TOKEN:-}" ]]; then
  die "HUB_CI_TOKEN is not set (or pass SKIP_HUB=1 to only upload to GitHub)"
fi

# 1. Updater signing key (Hub never serves an updater payload without a signature)
if [[ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" ]]; then
  KEY_FILE="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/pie-aicut.key}"
  [[ -f "$KEY_FILE" ]] || die "no updater key: set TAURI_SIGNING_PRIVATE_KEY or put the key at $KEY_FILE"
  TAURI_SIGNING_PRIVATE_KEY="$(cat "$KEY_FILE")"
fi
export TAURI_SIGNING_PRIVATE_KEY
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"

# 2. The draft GitHub Release normally comes from the Windows CI run; create it if missing
if gh release view "$TAG" -R "$REPO" >/dev/null 2>&1; then
  IS_DRAFT="$(gh release view "$TAG" -R "$REPO" --json isDraft -q .isDraft)"
  [[ "$IS_DRAFT" == "true" ]] || echo "Warning: ${TAG} is already published on GitHub; assets will be added to it." >&2
else
  echo "==> GitHub release ${TAG} not found; creating a draft"
  gh release create "$TAG" -R "$REPO" --draft --title "Pie AICut ${TAG}" \
    --notes "See CHANGELOG / docs for release notes."
fi

# 3. Build, codesign (+ optional notarize) the .app/.dmg and the signed updater bundle
if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  rm -rf "$BUNDLE_DIR"   # never pick up a stale artifact from an older version
  pnpm install --frozen-lockfile
  rustup target add aarch64-apple-darwin >/dev/null 2>&1 || true
  bash tools/build-mac-signed.sh
fi

DMG="$(ls -t "$BUNDLE_DIR"/dmg/*.dmg 2>/dev/null | head -n 1 || true)"
APP_TGZ="$(ls -t "$BUNDLE_DIR"/macos/*.app.tar.gz 2>/dev/null | head -n 1 || true)"
[[ -n "$DMG" && -f "$DMG" ]] || die "no .dmg under $BUNDLE_DIR/dmg"
[[ -n "$APP_TGZ" && -f "$APP_TGZ" ]] || die "no updater .app.tar.gz under $BUNDLE_DIR/macos (is createUpdaterArtifacts on?)"
[[ -f "${APP_TGZ}.sig" ]] || die "updater signature ${APP_TGZ}.sig missing (check TAURI_SIGNING_PRIVATE_KEY)"
case "$(basename "$DMG")" in
  *"_${VERSION}_"*) ;;
  *) die "$(basename "$DMG") does not match version ${VERSION}" ;;
esac

# 4. Attach to the GitHub release (GitHub turns spaces into dots in asset names)
echo "==> Uploading to GitHub release ${TAG}"
gh release upload "$TAG" -R "$REPO" --clobber "$DMG" "$APP_TGZ" "${APP_TGZ}.sig"

# 5. Push the darwin-aarch64 artifact into the Hub DRAFT (Windows stays untouched: Hub upserts per target)
rm -rf "$META_DIR"
mkdir -p "$META_DIR"
HUB_MIRROR_BASE_URL="" python3 scripts/sync-release-to-hub.py collect-target \
  --target "$TARGET" --bundle-dir "$BUNDLE_DIR" --repo "$REPO" \
  --out "$META_DIR/artifact-meta-${TARGET}.json"

if [[ "${SKIP_HUB:-0}" == "1" ]]; then
  echo "==> SKIP_HUB=1: not pushing to Hub (metadata: $META_DIR)"
else
  GITHUB_TOKEN="$(gh auth token)" python3 scripts/sync-release-to-hub.py sync \
    --meta-dir "$META_DIR" --repo "$REPO" --require-push \
    --out-payload "$META_DIR/hub-draft-payload-${TARGET}.json"
fi

echo ""
echo "==> Done. Next:"
echo "    1. Check https://github.com/${REPO}/releases/tag/${TAG} has the Windows + macOS assets, then publish it"
echo "       (draft assets are not publicly downloadable until the GitHub release is published)."
echo "    2. In the Hub admin, confirm ${VERSION} lists windows-x86_64 and ${TARGET} (updater ready), then publish."
