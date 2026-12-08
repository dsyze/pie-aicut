# 15 · 桌面端发版流程（Windows CI + macOS 本机）

> 真源：[`.github/workflows/release.yml`](../.github/workflows/release.yml)、[`tools/release-mac-local.sh`](../tools/release-mac-local.sh)、[`scripts/sync-release-to-hub.py`](../scripts/sync-release-to-hub.py)、DeskFamiliar Hub `CiReleaseController` / `UpdateService`（`deskfamiliar-platform` 仓库）。

## 发布范围

| 平台 | Hub target | 构建位置 |
|---|---|---|
| Windows x64 | `windows-x86_64` | GitHub Actions（`release.yml`，推 `v*` tag 或手动触发） |
| macOS Apple Silicon | `darwin-aarch64` | **本机 Mac**：`pnpm release:mac`（`release.yml` 的 `include_macos` 仅在有 macOS Actions 额度时勾选） |
| macOS Intel | — | 不发布 |

不配置国内镜像（`HUB_MIRROR_BASE_URL` 留空），Hub 下载与应用内升级都直接走 GitHub Release 地址。

## 为什么能分两地构建

Hub 的 `POST /v1/ci/apps/{appId}/releases` 按 **应用 + 版本** upsert 草稿、按 **target** upsert 安装包：Windows（CI）与 macOS（本机）先后推同一版本互不覆盖。CI token 只能建/改草稿，正式发布必须管理员在 Hub 后台操作。

应用内升级（Tauri v2 updater）只认带签名的安装包：Hub 对没有 `signature` 的 target 返回 `204`（视为无更新）。因此 macOS 必须用与 CI 相同的 `TAURI_SIGNING_PRIVATE_KEY` 构建，产出 `.app.tar.gz` + `.sig`。

## 步骤

1. **改版本号**：`apps/desktop/src-tauri/tauri.conf.json` 的 `version`，提交到 `main`。
2. **Windows（CI）**：推 tag `v<version>`（或 Actions 页手动运行 *Release Desktop Installers*，`include_macos` 保持关闭）。CI 会：
   - 构建 NSIS/MSI 安装包与升级签名，上传到 **草稿** GitHub Release `v<version>`；
   - 把 `windows-x86_64` 推进 Hub 草稿。
3. **macOS（本机）**：在 Mac 上拉取同一提交后运行

   ```bash
   export HUB_CI_TOKEN=...            # 与 GitHub secret 相同
   # 升级私钥：TAURI_SIGNING_PRIVATE_KEY（内容或路径），或放在 ~/.tauri/pie-aicut.key
   pnpm release:mac
   ```

   脚本依次：检查版本与草稿 Release（不存在则新建草稿）→ `tools/build-mac-signed.sh` 构建并 Developer ID 签名（配置了 `APPLE_NOTARY_PROFILE` 等则同时公证）→ 校验 `.dmg` / `.app.tar.gz` / `.sig` → 上传到同一 GitHub Release → `collect-target darwin-aarch64` 并推 Hub 草稿。

   可选开关：`SKIP_HUB=1` 只传 GitHub；`SKIP_BUILD=1` 复用已有构建重新上传/同步。
4. **发布 GitHub Release**：确认 Windows 与 macOS 资产齐全后把草稿发布。草稿资产对外不可下载，必须先于 Hub 发布。
5. **发布 Hub**：后台确认该版本同时列出 `windows-x86_64` 与 `darwin-aarch64`（updater ready），再发布。

## 注意

- 每次推 Hub 都会用脚本默认文案覆盖该草稿的更新说明；如需自定义说明，在两端都推完后再到 Hub 后台编辑。
- Hub 拒绝通过 CI 覆盖已发布版本（`409 release_already_published`），修正请发新的补丁版本。
- `.sh` 通过 `.gitattributes` 强制 LF，避免 Windows 检出后在 macOS 上报 `$'\r'`。
