---
owner: @esengine
backup: @SivanCola
status: active
reviewed: 2026-12-18
---

# 上游同步策略与功能对照表（F1）

> project-console 是**别人的项目**，位于本仓库外的 `../project-console/`。
> 本仓库**只读不改它**；Studio 这份能力是"对着抄"的独立实现，由我们单独维护。
> 上游更新时按需把新能力/修复同步过来，本文件是同步时的地图。

## 1. 同步原则

1. **单向**：`project-console` → `DeepSeek-Reasonix`。绝不反向写回上游目录。
2. **等价而非逐字**：后端用 Go 重写（不是翻译 JS），前端用 React 重写（不是翻译 Vue）。
   同步的是**行为契约**：识别规则、启停参数、端口语义、状态机、页面信息架构。
3. **宿主差异留在 Studio**：原生壳（mac Swift / win C#）、令牌鉴权、DeviceShare
   到达方式、配置落点都按 Studio 的约定，不从上游照搬。
4. **不引入上游依赖**：Studio 侧不依赖 `../project-console` 的任何文件、包或运行时；
   上游仅作为阅读参考。构建、发布、CI 全部自足。

## 2. 功能对照表

### 后端（上游 Node → Studio Go）

| 上游能力 | 上游文件 | Studio 实现 | 备注 |
| --- | --- | --- | --- |
| 配置模型 settings/projects | `config/*.json`、`lib/settings.js` | `internal/console/store.go`、`DESIGN-config.md` | 落点从应用数据目录改为 Studio state `<user state>/reasonix/console/` |
| 项目扫描与类型识别 | `lib/scan.js`、`lib/manager.js` | `internal/console/scan.go` | 识别规则对齐；额外接受 spring-boot-starter-parent/dependencies 声明式工程 |
| 启动/停止/重启、端口冲突 | `lib/manager.js`、`lib/proc.js` | `internal/console/process.go` | 固定端口绝不改写、detached 托管、进程树 kill 对齐 |
| 编译（Maven/Vite/javac） | `lib/manager.js` | `internal/console/build.go` | 快速去 clean、`-pl -am` 聚合、npm install 判定、源码新鲜度 |
| 异步任务账本 | `lib/jobs.js` | `internal/console/jobs.go` | 30min/200 条、落盘恢复、智能启停、一键全启停 |
| 遥测采样 | `lib/metrics.js` | `internal/console/telemetry.go` | ps/CIM/jstat 堆采样，趋势需上层周期调用 |
| 日志源发现 / tail | `lib/logs.js` | `internal/console/telemetry.go` | 三源（console/build/应用），SSE 推送在 E3 路由层 |
| 静态文件热同步 | `lib/static-sync.js` | `internal/console/telemetry.go` | 一次性同步已实现；长驻 watch 待后续阶段 |
| 平台工具链探测 | `lib/platform.js` | `internal/console/platform.go` | mac java_home/brew、win 环境变量+where、linux 兜底 |
| HTTP 路由 | `server.js` | `internal/frontend/serve/device_console.go` + `device_console_runtime.go` | 不兼容原 `/api/*`，用 `/console/*`，含斜杠项目 ID 用 `{id...}` |

### 前端（上游 Vue → Studio React）

| 上游页面 | 上游文件 | Studio 实现 | 备注 |
| --- | --- | --- | --- |
| 星系主页 / 星图引擎 | `web/src/pages/GalaxyHome.vue`、`web/src/galaxy/engine.ts` | `ui/galaxy/GalaxyHome.tsx`、`GalaxyCanvas.tsx` | 双星系 Canvas、飞行弧线、镜头、HUD、搜索 |
| 星图目录 | `web/src/pages/CatalogPage.vue` | `ui/galaxy/CatalogPage.tsx` | 筛选/排序/批量 |
| 星球档案 | `web/src/pages/ProjectPage.vue` | `ui/galaxy/ProjectDetail.tsx` | Git/文件编辑改为复用 Studio 现有能力 |
| 项目日志 | `web/src/pages/ProjectLogsPage.vue` | `ui/galaxy/ProjectLogs.tsx` | 源/等级/搜索/暂停 |
| 设置 | `web/src/pages/SettingsPage.vue` | `ui/galaxy/GalaxySettings.tsx` | 扫描目录/工具链/参数 |
| 舰长手册 | `web/src/pages/ManualPage.vue` | `ui/galaxy/ManualPage.tsx` | — |
| 类型契约 | `web/src/types.ts` | `internal/console/wire.go`、`ui/galaxy/types.ts` | Go ↔ TS 双份镜像 |
| API 客户端 | `web/src/api.ts` | `port/console.ts` | `/console` 前缀、same-origin |
| 手机安全确认 | —（上游无） | `ui/galaxy/DeviceConfirm.tsx` | Studio 新增，配合 DeviceShare |
| 页面串联 / 入口 | `web/src/router.ts`、`App.vue` | `ui/galaxy/GalaxyView.tsx`、`ui/Nav.tsx`、`ui/App.tsx` | Studio 用状态切换而非 react-router |

### 明确不迁移

| 上游项 | 决定 | 原因 |
| --- | --- | --- |
| `mac/`（Swift + AppKit + WKWebView） | 不迁移、不维护 | Studio 为唯一入口 |
| `win/`（C# WinForms + WebView2） | 不迁移、不维护 | 同上 |
| `Dockerfile` / `docker-compose.yml` | 不迁移 | Studio 由内核托管，无需独立容器 |
| 令牌鉴权 / HttpOnly Cookie | 不照搬 | Studio 用自身 auth + DeviceShare 门禁 |
| 原 `git` 分支 / PR 协作规范 | 不迁移 | 那是上游仓库的协作方式 |

## 3. 同步检查点（上游更新时按此清单走）

1. **读变更**：`git -C ../project-console log` / README / `docs/PLAN.md`，定位涉及 `lib/**`、`web/src/**` 的提交。
2. **行为 diff**：对照上表逐项判断哪些行为契约变了（识别规则、命令参数、状态机、字段）。
3. **后端同步**：改 `internal/console/*.go`，补齐/更新对应 `_test.go`，`go test ./internal/console/...` 全绿。
4. **前端同步**：改 `ui/galaxy/*.tsx` 与 `types.ts`/`wire.go` 镜像字段，`pnpm exec tsc --noEmit` + 对应 vitest 全绿。
5. **契约回归**：若 wire 字段变化，同时更新 Go `wire.go` 与 TS `types.ts`，并跑 dev 代理冒烟。
6. **文档**：更新本表与 `DESIGN-config.md`，在 `PLAN-INDEX.md` 记一笔同步版本/日期。

## 4. 已知差异（同步时不要误判为缺陷）

- 聚合子模块 `moduleRel`：上游有独立字段，Studio 用 `Project.Rel` 近似（已拍板）。
- buildScript 默认值：取上游实际代码的 `build`，不取早期任务书的 `build:dev`。
- Spring Boot 判定：Studio 更宽容（接受 starter-parent/dependencies）。
- URL 生成：按 loopback，与配置 host 无关（上游行为）。
- 长驻静态热同步 watch：Studio 当前只做一次性 `SyncStaticFiles`，后续阶段再补定时器。
- 手机端：Studio 用 DeviceShare 门禁 + confirm:true + 审计日志，上游无对应能力。

## 5. 版本锚点

- 立项日期：2026-12-18。
- 上游 `project-console` 版本：`package.json` version `1.0.0`（仅作参考，不作为 Studio 版本号）。
- Studio 侧无独立版本号：随 Reasonix Studio 版本发布。
