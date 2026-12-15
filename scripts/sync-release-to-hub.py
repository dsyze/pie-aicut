#!/usr/bin/env python3
"""
Collect Tauri desktop installer artifacts, compute real SHA-256 + file sizes,
and push a DRAFT app release to DeskFamiliar Hub:
  POST {HUB_BASE_URL}/v1/ci/apps/{app_id}/releases  (header: X-Hub-Ci-Token)

Zero third-party dependencies (Python 3.9+ stdlib only).

Modes:
  1. --collect-target <target> --bundle-dir <dir> --out <meta.json>
     Scans a single platform's Tauri bundle output, selects the primary installer,
     computes SHA-256 & size, builds the GitHub Releases URL (and optional mirror),
     and writes a per-target metadata JSON file.
  2. --sync --meta-dir <dir> --out-payload <hub-app-draft-payload.json>
     Merges all per-target metadata JSONs into a CiReleaseRequest payload and,
     when --hub-url and --hub-ci-token (or env HUB_BASE_URL / HUB_CI_TOKEN) are set,
     POSTs the draft release to DeskFamiliar Hub.
  3. --self-test
     Runs an end-to-end local verification using synthetic bundle files and a local
     mock HTTP server to verify payload schema, SHA-256 calculation, and HTTP headers.
"""

from __future__ import annotations

import argparse
import hashlib
import http.server
import json
import os
import re
import sys
import tempfile
import threading
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

DEFAULT_APP_ID = "pie-aicut"
DEFAULT_REPO = "dsyze/pie-aicut"
DEFAULT_HUB_URL = "https://api.deskfamiliar.com"
DEFAULT_TAURI_CONF = Path("apps/desktop/src-tauri/tauri.conf.json")

# Prefer updater-signed artifacts when `.sig` is present; otherwise fall back to primary installers.
TARGET_SIGNED_PATTERNS: dict[str, list[tuple[str, ...]]] = {
    "windows-x86_64": [
        ("nsis", "*-setup.exe"),
        ("nsis", "*.exe"),
        ("msi", "*.msi"),
    ],
    "darwin-aarch64": [
        ("macos", "*.app.tar.gz"),
    ],
    "darwin-x86_64": [
        ("macos", "*.app.tar.gz"),
    ],
    "linux-x86_64": [
        ("appimage", "*.AppImage"),
        ("deb", "*.deb"),
    ],
}

# Fallback priority order when no `.sig` updater signature file is present
TARGET_PATTERNS: dict[str, list[tuple[str, ...]]] = {
    "windows-x86_64": [
        ("nsis", "*-setup.exe"),
        ("nsis", "*.exe"),
        ("msi", "*.msi"),
    ],
    "darwin-aarch64": [
        ("dmg", "*.dmg"),
        ("macos", "*.app.tar.gz"),
    ],
    "darwin-x86_64": [
        ("dmg", "*.dmg"),
        ("macos", "*.app.tar.gz"),
    ],
    "linux-x86_64": [
        ("appimage", "*.AppImage"),
        ("deb", "*.deb"),
    ],
}


def read_tauri_version(conf_path: Path) -> str:
    data = json.loads(conf_path.read_text(encoding="utf-8-sig"))
    version = str(data.get("version", "")).strip()
    if not version:
        raise RuntimeError(f"Missing 'version' in {conf_path}")
    return version


def sha256_file(path: Path) -> tuple[str, int]:
    h = hashlib.sha256()
    total = 0
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
            total += len(chunk)
    return h.hexdigest(), total


def github_release_asset_name(filename: str) -> str:
    """GitHub Releases replaces spaces with dots in uploaded asset URLs."""
    return re.sub(r"\s+", ".", filename.strip())


def _find_matching_bundle(bundle_dir: Path, patterns: list[tuple[str, ...]], require_sig: bool) -> Path | None:
    def has_sig(p: Path) -> bool:
        return (not require_sig) or Path(str(p) + ".sig").is_file()

    for subdir, glob_pat in patterns:
        search_root = bundle_dir / subdir
        if not search_root.is_dir():
            continue
        matches = sorted(
            p for p in search_root.glob(glob_pat)
            if p.is_file() and not p.name.endswith(".sig") and has_sig(p)
        )
        if matches:
            return matches[0]
    for _, glob_pat in patterns:
        matches = sorted(
            p for p in bundle_dir.rglob(glob_pat)
            if p.is_file() and not p.name.endswith(".sig") and has_sig(p)
        )
        if matches:
            return matches[0]
    return None


def find_primary_installer(bundle_dir: Path, target: str) -> Path:
    if target not in TARGET_PATTERNS:
        raise RuntimeError(f"Unsupported Hub target triple: {target}")
    signed_patterns = TARGET_SIGNED_PATTERNS.get(target, [])
    signed = _find_matching_bundle(bundle_dir, signed_patterns, require_sig=True)
    if signed is not None:
        return signed
    unsigned = _find_matching_bundle(bundle_dir, TARGET_PATTERNS[target], require_sig=False)
    if unsigned is not None:
        return unsigned
    raise RuntimeError(f"No installer found for {target} under {bundle_dir}")


def infer_channel(version: str, explicit_channel: str | None) -> str:
    if explicit_channel and explicit_channel.strip():
        return explicit_channel.strip().lower()
    return "beta" if "-" in version else "stable"


def cmd_collect_target(args: argparse.Namespace) -> int:
    version = (args.version or read_tauri_version(Path(args.tauri_conf))).lstrip("vV")
    tag = args.tag or f"v{version}"
    bundle_dir = Path(args.bundle_dir)
    installer = find_primary_installer(bundle_dir, args.target)
    sha256, size_bytes = sha256_file(installer)

    sig_path = Path(str(installer) + ".sig")
    signature = sig_path.read_text(encoding="utf-8").strip() if sig_path.is_file() else None

    asset_name = github_release_asset_name(installer.name)
    encoded_name = urllib.parse.quote(asset_name)
    primary_url = f"https://github.com/{args.repo}/releases/download/{tag}/{encoded_name}"

    mirror_url = None
    if args.mirror_base_url:
        base = args.mirror_base_url.rstrip("/")
        mirror_url = f"{base}/{version}/{encoded_name}"

    meta = {
        "target": args.target,
        "filename": installer.name,
        "release_asset_name": asset_name,
        "primary_url": primary_url,
        "mirror_url": mirror_url,
        "signature": signature,
        "sha256": sha256,
        "file_size": size_bytes,
    }
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[collect-target] {args.target}: {installer.name} ({size_bytes} bytes, sha256={sha256[:12]}...)")
    return 0


def post_hub_draft(hub_url: str, app_id: str, ci_token: str, payload: dict[str, Any]) -> dict[str, Any]:
    endpoint = f"{hub_url.rstrip('/')}/v1/ci/apps/{app_id}/releases"
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "X-Hub-Ci-Token": ci_token,
            "User-Agent": "pie-aicut-release-sync/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Hub CI sync failed: HTTP {exc.code} {endpoint}: {err_body}") from exc


def fetch_github_release_assets(repo: str, tag: str, github_token: str) -> list[dict[str, Any]]:
    if not github_token:
        return []
    url = f"https://api.github.com/repos/{repo}/releases?per_page=20"
    req = urllib.request.Request(
        url,
        method="GET",
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {github_token}",
            "User-Agent": "pie-aicut-release-sync/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            releases = json.loads(resp.read().decode("utf-8"))
        if not isinstance(releases, list):
            return []
        for rel in releases:
            if rel.get("tag_name") == tag:
                assets = rel.get("assets", [])
                return assets if isinstance(assets, list) else []
    except Exception as exc:
        print(f"[sync] WARN: Failed to query GitHub release assets for {tag}: {exc}")
    return []


def resolve_exact_github_asset_url(
    target: str,
    raw: dict[str, Any],
    gh_assets: list[dict[str, Any]],
) -> tuple[str, str | None]:
    primary_url = raw["primary_url"]
    mirror_url = raw.get("mirror_url")
    file_size = raw.get("file_size")
    filename = str(raw.get("filename") or "")
    if not gh_assets or not file_size:
        return primary_url, mirror_url

    candidates = [
        a for a in gh_assets
        if a.get("size") == file_size and not str(a.get("name", "")).endswith(".sig")
    ]
    if not candidates:
        return primary_url, mirror_url

    if len(candidates) > 1:
        arch_hint = "aarch64" if "aarch64" in target else "x64" if "x86_64" in target else ""
        ext_hint = ".app.tar.gz" if filename.endswith(".app.tar.gz") else Path(filename).suffix
        hinted = [
            a for a in candidates
            if (not arch_hint or arch_hint in str(a.get("name", "")).lower() or target in str(a.get("name", "")).lower())
            and (not ext_hint or str(a.get("name", "")).endswith(ext_hint))
        ]
        if hinted:
            candidates = hinted

    best = candidates[0]
    exact_url = best.get("browser_download_url")
    exact_name = best.get("name")
    if isinstance(exact_url, str) and exact_url.startswith("https://"):
        # Draft GitHub Releases expose an ephemeral `untagged-<hash>` download URL that 404s
        # publicly even after publishing; preserve the canonical tag prefix from primary_url.
        if "/releases/download/untagged-" in exact_url:
            if isinstance(exact_name, str) and exact_name and "/" in primary_url:
                primary_prefix = primary_url.rsplit("/", 1)[0]
                primary_url = f"{primary_prefix}/{urllib.parse.quote(exact_name)}"
        else:
            primary_url = exact_url
        if isinstance(mirror_url, str) and "/" in mirror_url and isinstance(exact_name, str) and exact_name:
            mirror_prefix = mirror_url.rsplit("/", 1)[0]
            mirror_url = f"{mirror_prefix}/{urllib.parse.quote(exact_name)}"
    return primary_url, mirror_url


def cmd_sync(args: argparse.Namespace) -> int:
    version = (args.version or read_tauri_version(Path(args.tauri_conf))).lstrip("vV")
    tag = args.tag or f"v{version}"
    channel = infer_channel(version, args.channel)
    meta_dir = Path(args.meta_dir)
    meta_files = sorted(meta_dir.rglob("*.json"))
    if not meta_files:
        raise RuntimeError(f"No artifact metadata JSON files found under {meta_dir}")

    github_token = (getattr(args, "github_token", "") or os.environ.get("GITHUB_TOKEN") or "").strip()
    gh_assets = fetch_github_release_assets(args.repo, tag, github_token) if github_token else []

    artifacts: list[dict[str, Any]] = []
    seen_targets: set[str] = set()
    for mf in meta_files:
        raw = json.loads(mf.read_text(encoding="utf-8-sig"))
        target = raw.get("target")
        if not target or target in seen_targets:
            continue
        seen_targets.add(target)
        primary_url, mirror_url = resolve_exact_github_asset_url(target, raw, gh_assets)
        artifacts.append(
            {
                "target": target,
                "primary_url": primary_url,
                "mirror_url": mirror_url,
                "signature": raw.get("signature"),
                "sha256": raw.get("sha256"),
                "file_size": raw.get("file_size"),
            }
        )

    if not artifacts:
        raise RuntimeError(f"No valid target artifacts found in {meta_dir}")

    payload: dict[str, Any] = {
        "version": version,
        "channel": channel,
        "update_level": args.update_level,
        "min_supported_version": args.min_supported_version or None,
        "release_page_url": f"https://github.com/{args.repo}/releases/tag/{tag}",
        "notes_en": args.notes_en or f"Pie AICut v{version} built via GitHub Actions.",
        "notes_zh": args.notes_zh or f"Pie AICut v{version}（GitHub Actions 自动构建草稿，待管理员审核发布）。",
        "artifacts": artifacts,
    }

    if args.out_payload:
        out = Path(args.out_payload)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[sync] Wrote payload to {out} ({len(artifacts)} targets)")

    hub_url = (args.hub_url or os.environ.get("HUB_BASE_URL") or DEFAULT_HUB_URL).strip()
    ci_token = (args.hub_ci_token or os.environ.get("HUB_CI_TOKEN") or "").strip()

    if not ci_token:
        msg = "HUB_CI_TOKEN is not set; skipping Hub HTTP push (draft payload JSON was still generated)."
        if args.require_push:
            raise RuntimeError(msg)
        print(f"[sync] WARN: {msg}")
        return 0

    resp = post_hub_draft(hub_url, args.app_id, ci_token, payload)
    print(f"[sync] OK: Pushed DRAFT {args.app_id}@{version} ({len(artifacts)} targets) to {hub_url}")
    print(json.dumps(resp, ensure_ascii=False, indent=2))
    return 0


def run_self_test() -> int:
    captured: dict[str, Any] = {}

    class MockHubHandler(http.server.BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length).decode("utf-8")
            captured["path"] = self.path
            captured["token"] = self.headers.get("X-Hub-Ci-Token")
            captured["body"] = json.loads(body)
            resp = json.dumps({"success": True, "code": "ok", "data": {"id": 99, "status": "draft"}}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(resp)))
            self.end_headers()
            self.wfile.write(resp)

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), MockHubHandler)
    port = server.server_address[1]
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()

    try:
        with tempfile.TemporaryDirectory(prefix="pie-aicut-hub-sync-test-") as td:
            root = Path(td)
            win_bundle = root / "win-bundle" / "nsis"
            mac_dmg_dir = root / "mac-bundle" / "dmg"
            mac_updater_dir = root / "mac-bundle" / "macos"
            meta_dir = root / "meta"
            win_bundle.mkdir(parents=True)
            mac_dmg_dir.mkdir(parents=True)
            mac_updater_dir.mkdir(parents=True)

            win_exe = win_bundle / "Pie AICut_0.2.0_x64-setup.exe"
            win_exe.write_bytes(b"fake-win-installer-bytes")
            (win_bundle / "Pie AICut_0.2.0_x64-setup.exe.sig").write_text("WIN_MINISIGN_SIG", encoding="utf-8")

            # Unsigned dmg + signed .app.tar.gz: signed updater bundle must win
            (mac_dmg_dir / "Pie AICut_0.2.0_aarch64.dmg").write_bytes(b"fake-mac-dmg-bytes")
            mac_tar = mac_updater_dir / "Pie AICut.app.tar.gz"
            mac_tar.write_bytes(b"fake-mac-updater-tar-gz")
            (mac_updater_dir / "Pie AICut.app.tar.gz.sig").write_text("MAC_MINISIGN_SIG", encoding="utf-8")

            cmd_collect_target(
                argparse.Namespace(
                    target="windows-x86_64",
                    bundle_dir=str(root / "win-bundle"),
                    out=str(meta_dir / "windows-x86_64.json"),
                    version="0.2.0",
                    tag="v0.2.0",
                    repo=DEFAULT_REPO,
                    tauri_conf=str(DEFAULT_TAURI_CONF),
                    mirror_base_url="https://api.deskfamiliar.com/downloads/apps/pie-aicut",
                )
            )
            cmd_collect_target(
                argparse.Namespace(
                    target="darwin-aarch64",
                    bundle_dir=str(root / "mac-bundle"),
                    out=str(meta_dir / "darwin-aarch64.json"),
                    version="0.2.0",
                    tag="v0.2.0",
                    repo=DEFAULT_REPO,
                    tauri_conf=str(DEFAULT_TAURI_CONF),
                    mirror_base_url=None,
                )
            )

            cmd_sync(
                argparse.Namespace(
                    meta_dir=str(meta_dir),
                    out_payload=str(root / "hub-app-draft-payload.json"),
                    app_id=DEFAULT_APP_ID,
                    repo=DEFAULT_REPO,
                    version="0.2.0",
                    tag="v0.2.0",
                    channel=None,
                    update_level="recommended",
                    min_supported_version=None,
                    notes_en="Release 0.2.0",
                    notes_zh="发布 0.2.0",
                    tauri_conf=str(DEFAULT_TAURI_CONF),
                    hub_url=f"http://127.0.0.1:{port}",
                    hub_ci_token="self-test-token",
                    github_token="",
                    require_push=True,
                )
            )

            assert captured["path"] == "/v1/ci/apps/pie-aicut/releases", captured
            assert captured["token"] == "self-test-token", captured
            arts = {a["target"]: a for a in captured["body"]["artifacts"]}
            assert set(arts.keys()) == {"windows-x86_64", "darwin-aarch64"}, arts
            assert arts["windows-x86_64"]["primary_url"].endswith(
                "/v0.2.0/Pie.AICut_0.2.0_x64-setup.exe"
            ), arts["windows-x86_64"]
            assert arts["windows-x86_64"]["signature"] == "WIN_MINISIGN_SIG"
            assert arts["windows-x86_64"]["mirror_url"].endswith(
                "/0.2.0/Pie.AICut_0.2.0_x64-setup.exe"
            ), arts["windows-x86_64"]
            assert len(arts["windows-x86_64"]["sha256"]) == 64
            assert arts["darwin-aarch64"]["signature"] == "MAC_MINISIGN_SIG"
            assert arts["darwin-aarch64"]["file_size"] == len(b"fake-mac-updater-tar-gz")

            resolved_url, resolved_mirror = resolve_exact_github_asset_url(
                "darwin-aarch64",
                {
                    "filename": "Pie AICut.app.tar.gz",
                    "primary_url": "https://github.com/dsyze/pie-aicut/releases/download/v0.2.0/Pie.AICut.app.tar.gz",
                    "mirror_url": "https://api.deskfamiliar.com/downloads/apps/pie-aicut/0.2.0/Pie.AICut.app.tar.gz",
                    "file_size": len(b"fake-mac-updater-tar-gz"),
                },
                [
                    {
                        "name": "Pie.AICut_aarch64.app.tar.gz",
                        "size": len(b"fake-mac-updater-tar-gz"),
                        "browser_download_url": "https://github.com/dsyze/pie-aicut/releases/download/v0.2.0/Pie.AICut_aarch64.app.tar.gz",
                    }
                ],
            )
            assert resolved_url.endswith("/Pie.AICut_aarch64.app.tar.gz"), resolved_url
            assert resolved_mirror and resolved_mirror.endswith("/Pie.AICut_aarch64.app.tar.gz"), resolved_mirror

            draft_url, draft_mirror = resolve_exact_github_asset_url(
                "windows-x86_64",
                {
                    "filename": "Pie AICut_0.2.0_x64-setup.exe",
                    "primary_url": "https://github.com/dsyze/pie-aicut/releases/download/v0.2.0/Pie.AICut_0.2.0_x64-setup.exe",
                    "mirror_url": "https://api.deskfamiliar.com/downloads/apps/pie-aicut/0.2.0/Pie.AICut_0.2.0_x64-setup.exe",
                    "file_size": len(b"fake-win-installer-bytes"),
                },
                [
                    {
                        "name": "Pie.AICut_0.2.0_x64-setup.exe",
                        "size": len(b"fake-win-installer-bytes"),
                        "browser_download_url": "https://github.com/dsyze/pie-aicut/releases/download/untagged-724e6a73274074733119/Pie.AICut_0.2.0_x64-setup.exe",
                    }
                ],
            )
            assert draft_url == "https://github.com/dsyze/pie-aicut/releases/download/v0.2.0/Pie.AICut_0.2.0_x64-setup.exe", draft_url
            assert draft_mirror == "https://api.deskfamiliar.com/downloads/apps/pie-aicut/0.2.0/Pie.AICut_0.2.0_x64-setup.exe", draft_mirror
            print("OK: mappie-studio sync-release-to-hub.py self-test passed (2 targets + .sig priority verified).")
            return 0
    finally:
        server.shutdown()
        server.server_close()


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Sync Pie AICut desktop release drafts to DeskFamiliar Hub")
    sub = p.add_subparsers(dest="cmd")

    c = sub.add_parser("collect-target", help="Collect one target's Tauri installer metadata & SHA-256")
    c.add_argument("--target", required=True, choices=sorted(TARGET_PATTERNS.keys()))
    c.add_argument("--bundle-dir", required=True)
    c.add_argument("--out", required=True)
    c.add_argument("--version")
    c.add_argument("--tag")
    c.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", DEFAULT_REPO))
    c.add_argument("--tauri-conf", default=str(DEFAULT_TAURI_CONF))
    c.add_argument("--mirror-base-url", default=os.environ.get("HUB_MIRROR_BASE_URL", ""))

    s = sub.add_parser("sync", help="Merge per-target metadata JSONs and push DRAFT release to Hub")
    s.add_argument("--meta-dir", required=True)
    s.add_argument("--out-payload", default="hub-app-draft-payload.json")
    s.add_argument("--app-id", default=DEFAULT_APP_ID)
    s.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", DEFAULT_REPO))
    s.add_argument("--version")
    s.add_argument("--tag")
    s.add_argument("--channel")
    s.add_argument("--update-level", default="recommended", choices=["optional", "recommended", "required"])
    s.add_argument("--min-supported-version")
    s.add_argument("--notes-en")
    s.add_argument("--notes-zh")
    s.add_argument("--tauri-conf", default=str(DEFAULT_TAURI_CONF))
    s.add_argument("--hub-url", default=os.environ.get("HUB_BASE_URL", DEFAULT_HUB_URL))
    s.add_argument("--hub-ci-token", default=os.environ.get("HUB_CI_TOKEN", ""))
    s.add_argument("--github-token", default=os.environ.get("GITHUB_TOKEN", ""))
    s.add_argument("--require-push", action="store_true")

    p.add_argument("--self-test", action="store_true", help="Run built-in self-test")
    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if args.self_test:
        return run_self_test()
    if args.cmd == "collect-target":
        return cmd_collect_target(args)
    if args.cmd == "sync":
        return cmd_sync(args)
    parser.print_help()
    return 2


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
