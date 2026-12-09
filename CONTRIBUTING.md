# 贡献指南（Contributing to Pie AICut）

感谢关注并参与 **Pie AICut（`mappie-studio`）** 开源项目！为保障代码库架构清晰与长期许可合规，提交 Pull Request（PR）前请阅读并遵守以下规范。

---

## 1. 贡献者许可协议（CLA）

- 所有外部代码贡献（Pull Request）在合入主分支前，贡献者须签署项目的**贡献者许可协议（Contributor License Agreement, CLA）**。
- CLA 用于确认贡献者拥有所提交代码的合法授权，并授予项目维护方在统一开源许可框架下分发与长期维护该代码的权利。
- 未完成 CLA 签署的外部 PR 将暂缓合并。

---

## 2. 主仓库架构边界（模块职责红线）

Pie AICut 坚持**“确定性渲染引擎 + 开放协议桥接”**的极简架构定位，PR 必须严格遵守以下边界：

1. **禁止合入上层模型与业务编排逻辑**：主仓库仅负责确定性渲染（WebGPU/TSL）、工程 Schema 校验（`.mappie.json`）、本地媒体/音频处理、资产与插件运行时管理，以及标准本地协议桥接（MCP / REST）。
2. **禁止合入账号体系与商业/云端业务代码**：任何特定大模型 SDK/推理逻辑、用户账号鉴权、云端计费或上层 Agent 决策编排代码，均不得直接合入主仓库源码树。
3. **标准协议扩展**：外部 AI 能力与扩展工具应通过 `project.mappie.json`、`project_apply_patch`、本地 MCP/REST 接口或独立伴生插件（见 [docs/14-community-plugin-sdk.md](docs/14-community-plugin-sdk.md)）在仓库外部实现。

---

## 3. 提交前验证

提交 PR 前，请先阅读 [docs/Authority.md](docs/Authority.md) 了解仓库边界与文档同步规范，并在本地运行全仓检查：

```powershell
pnpm desktop:check
pnpm desktop:test
pnpm typecheck
pnpm test
pnpm build
```
