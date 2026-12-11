# DSH PPT Workbench M3 本地验收

正式工作区为 `/Users/xuekang.zhang/ZENK/project/dsh-ppt-studio`。架构原件与 `docs/architecture-v1.md` 字节一致，版本 v1.1.7，含 §§9.4–9.9。M2 内部 OpenAPI 仍为预期 SHA-256，M2 应用、报告和底座原文件保持原样。Git 保留 `No commits yet on main`，索引和 remote 列表为空。

## 交付文件

| 路径 | 内容 |
| --- | --- |
| `host/index.js`、`host/tsconfig.build.json`、`host/src/index.ts` | Cordis 导出入口、构建、按能力域挂载与撤销、进程和存储生命周期 |
| `host/src/routes.ts`、`application.ts`、`faults.ts`、`workspace.ts` | HTTP 真实路由、统一错误、鉴权、版本和幂等校验、工作区、原生绑定与恢复 |
| `host/src/engine.ts` | loopback 握手、带密钥探活、真实 JSON 与 multipart 调用、响应完整性、故障恢复 |
| `host/src/store.ts`、`blob.ts`、`host/storage/schema_v1.sql`、`schema_v2.sql` | Node 内置 SQLite、WAL 与事务、旧库备份迁移、修订、Blob、主模板、导出、幂等与 SSE 账本 |
| `host/src/agent.ts`、`session-id.ts`、`sse.ts`、`tools.ts` | 轨道 A 状态机、模型路由与上下文、会话 ID、SSE、Skill Provider 与五个主会话工具 |
| `host/test/host.test.ts`、`durable.test.ts` | Node HTTP / 临时 SQLite / 真实 Python 集成、Cordis 服务夹具和本地模型桩 |
| `packages/contracts/src/api.schema.ts`、`draft.schema.ts`、`index.ts` | 各 Host 路由使用的共享 Zod 契约、独立 Draft 判别联合及对外导出 |
| `docs/architecture-v1.md`、`docs/openapi-v1.yaml`、`scripts/host-openapi.mjs` | 架构原件同步、版本化 Host OpenAPI、从真实路由生成与逐字节比对 |
| `package.json`、`package-lock.json`、`tsconfig.json` | 锁定 Node 版本、编译与校验命令、可打包的 Host 入口与同包共享契约 |

`engine/.tmp/m1-and-base.sha.json` 的 44 个开工基线文件中，38 个哈希一致。变化仅为 `docs/architecture-v1.md`、`package.json`、`package-lock.json`、`packages/contracts/src/api.schema.ts`、`packages/contracts/src/index.ts`、`tsconfig.json`。M1 的规范 `DeckDocument`、导入归一化、Bridge 和原有测试保持原样。

## 验收覆盖

- Cordis 按 `webServer`、`skills` 和 `tools` 分别注入及撤销。路由入口每请求取得 `connection`，缺失和 403 拒绝一致，宿主 401 映射到统一错误。写请求校验 `sec-fetch-site`，强制六条 POST 的 UUIDv4；主动保留 `workspace` 筛选的授权边界。同请求并发重放一次提交。修订版本与幂等账本在同一事务写入，纳入 If-Match 失败和回滚测试。
- 按 Python 启动 stdout JSON 核对 PID、协议和 loopback，随后带随机秘密探活。集成测试终止实际 Python 进程后探活拉起新进程，再确认 dispose 清理。真实 HTTP 验证画廊、Markdown、HTML 分析、结构合法有 Error 的诊断 200、讲稿补全、新旧修订、JSON 导出的显式门禁、确认后软放行、未绑母版拒绝。PPTX、编辑 HTML、纯净 HTML 与 PDF 浏览器打印 HTML 使用真实边车，校验字节长度与摘要，保留 PPTX OOXML 报告。PDF 响应带 `pdfEngine: client-print`，与 html-clean 一样请求引擎 `html-final`。
- 真实企业 PPTX 样例完成上传、分析、槽位、绑定、回填、下载。跨工作区 deck、master 和下载统一 404。安全边界以小型普通非归档样本、严格 ID、真实路径、变更 Blob、错误长度和摘要验证。跨区、相对和指向区外的符号链接均拒绝登记。
- 五个工具均先验证可信运行时 cwd，再解析参数。工具覆盖同区正常登记、主会话恢复、跨区和子代理绑定拒绝、外部工具修改与实际 HTTP SSE replay。导出工具返回已核对的实际存储文件路径和质量摘要。
- 轨道 A 使用本地模型桩。验证每页单飞、抢占、取消、上游超时、持久 Diff 恢复、采纳的 If-Match 及经过 Python 复验的修订。历史窗口只包含目标页最近八轮，超过十二轮异步写入摘要。文稿上下文使用有界数据块并剔除图片 payload。模型网关实际收到 DB-first 的稳定会话 ID。
- 在原生 SQLite 上验证 51 字符的直接派生长度为 64，52 和 64 字符均派生固定长度 44 的小写前缀 ID，同前缀不同尾部可区分。合法历史路由 ID 原样复用。旧库使用 `VACUUM INTO` 备份，事务升级并联动更新非法历史 ID；历史 Turn、候选、滚动摘要和计数保留，`PRAGMA foreign_key_check` 为空。迁移时从 Turn 创建时刻的修订记录推定原版本，缺少记录时拒绝盲目采纳。
- SQLite WAL、外键、主模板及导出 Blob 原子落盘、回滚、完整性和可重放的事件账本经过临时目录验证。过期导出无法下载并进入清理路径。进程遭 `SIGKILL` 时的存储故障注入留给后续验收。

## 实机只读接线证据

下列文件均位于 `~/.dsh/profiles/web/node_modules`，本轮只读取已安装源码和类型。

| 证据 | 对应实现 |
| --- | --- |
| `dsh-media-desk/src/host.js:455–494` | 前缀路由注册及 `connection.requestRejection({ headers: req.headers })`，成功为 `undefined` |
| `dsh-guizang-design/lib/index.js:123–131` 与 `lib/skills.js:69–87` | Skill Provider 工厂、候选及资源目录字段 |
| `dsh-agent-compare/lib/host/index.js:41–44,451–479,853+` | 主会话子代理判别、结构化工具参数及 Cordis 分域 effect 的接线方式 |
| `dsh-media-desk/src/ai.js:30–87` | `llm.prepareCall` 与 `call.stream`，传入稳定 `sessionId` 和取消信号 |
| `@suifei/dsh-ai-team/lib/runtime/host-agent.js:55–65,108–121` | `unarchiveSession` 和运行时会话 `header.cwd` |
| `@deepseek-harness-tui/dsh-tui/lib/types/dsh-adapter/workspaces.js:16–44,270–302` | `workspaceRegistry.list()` 为历史登记簿。TUI 聚合还把历史条目加入列表，列表不能作为 HTTP 授权集合。 |
| `@michengai/dsh-automation/lib/index.js:22551–22563,22726–22751` | Registry 路径解析用于查登记；检查的宿主接线中未发现逐 HTTP 请求的可信活跃 cwd 或可访问工作区集合接口。 |

因此生产 HTTP 使用 §9.7 允许的、经 realpath 规范化的 `defaultWorkspace`，未配置时使用宿主 `process.cwd()`。查询参数需要来自宿主的授权集合证明，现有实机无该接口时拒绝。可信工作区上下文、授权集合及跨区拒绝以 Node 夹具验证，客户端 header 不提供授权。

## 命令、结果与摘要

Node `v26.13.0`、npm `11.20.0`、Python `3.14.0`。本地运行使用现有底座，只读 `HTML_PPT_STUDIO_DIR`。Python 已装在 `engine/.venv`，Host 也可通过 `enginePython` 指定 Python 可执行文件。根目录运行以下命令。

```sh
npm run build
npm run openapi:host
npm run openapi:host -- --check
npm run typecheck
npm run lint
npm test
npm run check:licenses
npm run test:base -- '/Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio'
shasum -a 256 docs/openapi-v1.yaml engine/openapi-internal.json docs/architecture-v1.md
```

`docs/openapi-v1.yaml` 使用 YAML 1.2 可读的 JSON 表示。生成器使用实际 HTTP 路由、绑定的请求/响应 Schema 和共享错误信封。已核对 24 个路径、28 个操作和 511 个可解析的内部引用。

| 命令 | 实际输出 |
| --- | --- |
| `npm run build` | 共享契约及 Host 的两个 `tsc` 构建均退出 0，无诊断。 |
| `npm run typecheck` | 先生成共享契约声明，再执行 `tsc --noEmit -p tsconfig.json`，退出 0，无诊断。 |
| `npm run lint` | `Checked 41 files in 86ms. No fixes applied.` |
| `npm test` | `Test Files  8 passed (8)`，`Tests  146 passed (146)`，`Duration  31.65s`。M1 120 条，M3 26 条。 |
| `npm run check:licenses` | `License check passed: 117 locked third-party entries, 60 installed manifests verified.` |
| `npm run test:base` | `Base deck compatibility passed: 4 originals parsed and round-tripped.` |

```text
Wrote 28 Host operations to docs/openapi-v1.yaml.
OpenAPI matches 28 Host operations.
0030f975b821891ba7acc0c7515edda7ed6ad4fbc73efbaad0e4643fc8ff3004  docs/openapi-v1.yaml
c3381d8034f4498773ac04304db6d5861675cd3aad71388cc726c31278526532  engine/openapi-internal.json
097b3b37e2cb71ddad28e342581602222d0ca32b5a8e1f6dcb6dca3885905a87  docs/architecture-v1.md
```

从根目录使用 `npm pack --pack-destination <临时目录> --json`，随后 `npm install --prefix <临时目录>/install --offline --ignore-scripts <临时目录>/dsh-ppt-studio-1.0.0.tgz`。临时安装输出 `added 2 packages`，Node 动态导入输出 `Packaged Host entry imported with apply and empty top-level inject.`。打包清单含 `dist/host/index.js`、`host/index.js`、SQLite DDL、共享契约、Python 源码和两份 OpenAPI。低于基线的实机 Node 核对输出如下。锁定版本线的最小 Node 22.22.2 和 24.15.0 未实跑。

```text
v20.0.0 PPT Workbench requires Node ^22.22.2 || ^24.15.0 || >=26.0.0 with node:sqlite.
v24.14.1 PPT Workbench requires Node ^22.22.2 || ^24.15.0 || >=26.0.0 (running 24.14.1).
```

从 `engine/` 复验 M2。

```sh
export HTML_PPT_STUDIO_DIR='/Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio'
.venv/bin/python -m pytest -q
.venv/bin/python -m pytest -q -m integration
.venv/bin/python -m ruff check app tests
.venv/bin/python -m ruff format --check app tests
.venv/bin/python -m mypy
.venv/bin/python -m app.openapi --check
.venv/bin/python -m pip check
.tmp/venv312/bin/python -m app.openapi --check
```

```text
61 passed in 4.49s
25 passed, 36 deselected in 4.00s
All checks passed!
23 files already formatted
Success: no issues found in 17 source files
OpenAPI matches the live FastAPI app (11 routes).
No broken requirements found.
Python 3.12.0: OpenAPI matches the live FastAPI app (11 routes).
```

## 验收边界

实际 Web Profile 安装、真实模型请求、Client / UI 及原生会话界面跳转均保留到后续。轨道 B-2 的后台子代理启动、续接、取消和权限扩张不属于 v1。架构 v1.1.7 §9.9 锁定 Host OpenAPI，三项阻塞回归通过即可进入 M4。

补充运行 `npm audit --omit=dev --json`，生产依赖仅报 M1 锁定的 `zod@3.25.76` 一项 high，涉及过大的受约束集合，可用修复版本需跨大版本。按 v1.1.7 §9.9，2 MiB 文本限制与 60 页硬边界降低本项目实际影响，提测登记为已知低影响风险，v1 保留 M1 锁定版本。登记的影响判断与审计工具的 high 严重级别分别记录。许可检查覆盖 MIT 声明。 [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)

## §9.8 文稿级 SSE

`GET /ppt-studio/api/v1/decks/{id}/events` 使用文稿专属 DTO，仅发射 `deck.external-updated` 和 `: keepalive`。首次无游标按实时尾部订阅。同文稿合法游标重放后续外部事件，超过本实现每文稿 256 条的重放窗口时只补发最新一条。无效、越界、未知或跨文稿的游标按实时尾部续听。SQLite 持久事件账本仍保留完整历史，以支持原有 Turn 流重放和游标归属校验。文稿与 Turn 流复用同一 SQLite 事件 ID。

Node HTTP 复跑覆盖无 Turn 时工具当场更新、首连跳过历史、断线重放、窗口淘汰后追平、无效和跨文稿游标、鉴权及工作区拒绝、软删关闭已有流、同一变更在双流的 ID 一致和连续版本递增。测试在服务端读取 tail 后、发送 SSE 响应头前注入一次已提交的工具写入，实际连接收到该事件。另等候一次真实心跳并验证注释为 `: keepalive`。旧 Turn 流继续覆盖无效 Turn 404、回放及实时投递。

```sh
npm exec vitest -- run host/test/host.test.ts
npm run openapi:host -- --check
```

v1.1.6 收口时，直接运行 Host 文件得到 `Test Files 1 passed (1)`，`Tests 15 passed (15)`，`Duration 28.17s`。OpenAPI 的两条 SSE 都声明 `Last-Event-ID`，文稿级 SSE 的响应引用 `DeckExternalUpdateEvent`，Turn SSE 继续引用 `DraftTurnEvent`。六条写入 POST 的必填幂等键及 `PUT /decks/{id}/session-binding` 路径保持已锁定形状。

## §9.9 M4 接线阻塞收口

本轮修改 `host/src/agent.ts`、`host/src/application.ts`、`host/src/routes.ts`、`host/test/host.test.ts`、`packages/contracts/src/api.schema.ts`、`scripts/host-openapi.mjs`、`docs/architecture-v1.md`、`docs/openapi-v1.yaml` 和本报告。

- Autofix 成功响应带持久化后的 `version` 与同版本的带引号 `ETag`。可传 `If-Match`，过期返回 `409 DECK_VERSION_CONFLICT`。真实边车完成修复后，Host 在与版本检查和幂等记录相同的 SQLite 写事务中提交；无改动时在该事务核对当前版本且不新建修订。已测试故意让并发 PUT 先提交，迟到 Autofix 被拒绝；无改动时返回版本 2，使用其 ETag 的下一次 PUT 成功写至版本 3。同一幂等键仍重放原版本 2 和 ETag。
- Wish 缺省 `deckId` 时使用临时 `dsh-ppt-wish-<uuid>` 会话，不创建文稿或持久会话；指定文稿时沿用该文稿的会话。实际模型请求格式由本地桩捕获，包含 `audience`、`targetSlides` 和 `style`。规则兜底按同一页数和样式构造大纲，并把受众用于缺口问题。未指定页数时用 4 页；未指定样式时沿用已绑定文稿的内置样式，缺省使用 `swiss`。真实渲染验证了空工作区、12 页 Academic 规则大纲与 gapData，以及桩模型的 5 页 Pitch Dark 大纲。
- 创建文稿使用现有 `DraftDeckDocument`，持久化边车实际返回的 `gateStatus` 和 `errorCount`。六行计分卡和空 `transition` 分别导入成功、保存为 `FAIL`，经允许告警导出 JSON 后原样重导入并保持 FAIL。测试覆盖超 20 行、重复页 ID 和未知 Schema 版本依旧被硬拒绝。

```sh
npm exec vitest -- run host/test/host.test.ts -t 'Autofix|six-row|Wish'
```

聚焦复跑得到 `Test Files 1 passed (1)`、`Tests 5 passed | 15 skipped (20)`、`Duration 4.34s`。OpenAPI 已校验三处机读变化，Autofix 声明可选 If-Match、必填版本和 ETag，Wish 只要求 prompt，Create 的 deck 引用 DraftDeckDocument。

## M4 交接情景

首次 `GET /decks/{id}` 到文稿 SSE 建立之间存在同步窗口。由于新连接从 tail 开始，这段时间内完成的工具写入不会变成首连推送。M4 可在 EventSource `open` 后再取一次文稿快照，按 `version` 与此时收到的事件对账。两条流共用 `seenEventIds` 去重，对 `data.version <= currentDeckVersion` 的事件不重复提示或回写旧版本。较晚返回的低版本 GET 也不覆盖已同步的高版本。

验收情景是初次 GET 得到版本 1，SSE 建立前主会话工具写入版本 2。Host 测试已验证连接建立后的 GET 读到 2，首连不推送历史的 2，后续工具写入版本 3 时只收到 3。M4 应在浏览器验证版本 3 与二次 GET 的返回先后互换、Turn 和文稿流同时收到同一事件，以及存在本地未保存编辑时的提示与版本保护。此情景沿用锁定 wire，仅依赖 GET 版本、SSE ID 和事件版本。
