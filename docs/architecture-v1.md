# DSH PPT Workbench v1.1.12 — 架构设计与契约锁定文档（DSH 实机接入 & Agent 会话管理深化版 + M1–M4 勘误锁定）

> **文档状态**：**LOCKED v1.1.12 · QA Candidate Errata**（2026-12-10 主人 `LGTM / Approve` 签核锁定，含 M1–M4 契约及结构化许愿大纲页数一致性裁决 §9）  
> **修订原因**：响应主人审阅意见（`dsh 接入的部分 调研清楚 以及agent的会话管理等关键`），已实机审计本机 `~/.dsh/profiles/web` 下的 DeepSeek Harness (`dsh >=0.2.1-rc.5 <0.3.0`) 插件机制及已安装的同类型插件（`dsh-media-desk`、`dsh-guizang-design`、`@suifei/dsh-ai-team`、`dsh-agent-compare`、`@michengai/dsh-codex-ui`），将泛化假设全面替换为 **100% 对齐 DSH 真实 Cordis 运行时的生产级契约**，并补齐双轨 **Agent 会话管理** 完整架构。  
> **跟踪事项**：`item:23`  
> **上游基线**：
> - 产品式样书：[ui-spec-v1.md](file:///Users/xuekang.zhang/ZENK/project/dsh-ppt-%20workbench/docs/ui-spec-v1.md)（AC-01 ~ AC-20）
> - UI 交接契约（LGTM 定稿）：[ui-handoff-v1.md](file:///Users/xuekang.zhang/ZENK/project/dsh-ppt-%20workbench/docs/ui-handoff-v1.md)
> - 底座技能：[html-ppt-studio](file:///Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio/SKILL.md)（v1 零依赖脚本与模板）  
> **目标代码仓**：`/Users/xuekang.zhang/ZENK/project/dsh-ppt-studio`

---

## 0. 已锁定基线与实机审计关键结论

### 0.1 主人拍板基线（4 项 + 本轮 2 项深化）
| 维度 | 最终架构结论 |
| :--- | :--- |
| **DSH 插件接入形态** | 标准 **DeepSeek Harness Cordis 双半片插件包**（`dsh plugin --profile web add`）：Client 半片注册侧栏与主区 Slot，以 **同源 `iframe`（`/ppt-studio/`）+ 精确 `location.origin` `postMessage`** 承载工作台完整 UI；Host 半片挂载 `/ppt-studio/*` 同源路由、Skill 提供方与 Agent 工具 |
| **引擎与运行时拓扑** | **DSH Node.js Host 插件（薄网关 + 鉴权 + DSH LLM/Agent 会话管理 + 进程托管）** ⇄ **Python FastAPI Engine Sidecar（`127.0.0.1` 临时端口 + 启动秘钥，直调 `html-ppt-studio/scripts/*.py`）** |
| **Agent 会话管理** | **双轨会话架构**：轨道 A 为画布内联微调/大纲生成（直调 DSH `ctx.llm.prepareCall` + 插件自管多轮会话与 `deckSessionId` 路由 + 单飞互斥 + `AbortController` 取消）；轨道 B 为深度跨文件创作（对接 DSH 原生 `ctx.agents` / `ctx.sessions` / `ctx.subagents` / `ctx.uiWorkspace` 双向协作，内置 4 项实机防坑守卫） |
| **前端技术栈** | **React 19 + TypeScript 5.8 + Vite 6 + Tailwind CSS v4 + 官方 Liquid Glass UI**（iframe 隔离彻底避免与 DSH 宿主 React 18 冲突；锁定 `@ui-sdk/*@0.1.0-beta.13` 并补 WebGL2→CSS 降级与 Apache-2.0 声明） |
| **正式代码仓** | 统一新建 **`/Users/xuekang.zhang/ZENK/project/dsh-ppt-studio`**（去空格，对齐 Orca 登记路径；保留旧目录作冷备至验收结束） |

### 0.2 前置审计发现的 8 项高危坑（编码前全部拦截）
1. **DSH 插件路由不自动鉴权**：实机核查 `dsh-media-desk` 证实 `ctx.webServer.register` 不会替插件鉴权，**每个请求必须显式调用 `ctx.get('connection')?.requestRejection({ headers: req.headers })`（缺服务即 fail-closed 403）**，写接口还须校验 `sec-fetch-site === 'same-origin' | 'none'`。
2. **React 18 vs React 19 版本冲突**：DSH Web 宿主 Client 运行在 React 18（`^18.2.0`），而工作台 Liquid Glass UI 依赖 React 19 + Tailwind v4。通过 Client 半片仅写 60 行零依赖 `React.createElement` 壳层并挂载同源 `<iframe src="/ppt-studio/" />`，实现 100% 运行时与样式隔离。
3. **DSH 外部模型调用缺 `sessionId` 触发 `400 MissingSessionID`**：部分网关（如 `opencode-go`）按会话路由，调 `ctx.llm.prepareCall().stream(...)` **必须携带稳定 `sessionId`**（如 `dsh-ppt-deck-<deckId>`）。
4. **DSH 原生 Agent 会话 3 大实机事故**（来自 `@suifei/dsh-ai-team` 与 `dsh-agent-compare` 生产经验）：
   - 归档受管父会话会触发 `archived-session-gate` 静默阻断整条子代理链路（必须 `unarchiveSession` 自愈）；
   - 插件自行 `agents.resume` 子代理会抢占写租约导致 `NOT_RESUMABLE`（唤醒唯一路径是 `subagents.sendMessage`）；
   - 会话 `cwd` 创建后不可变，切换工作区/模型路由后必须校验 `cwd` 与重置 provider 路由并持久化 `model/selection`。
5. **原型 vs 底座 Schema 漂移 #1（致命：`funnel.stages`）**：原型用 `stagesFunnel`，底座 `build_deck.py` 读 `stages` → 本契约采用 12 版式判别联合类型 + 导入归一化器彻底修复。
6. **原型 vs 底座 Schema 漂移 #2/#3**：底座模板含 `speakerNotes.talk: string` 与 `theme.style`，文档偶写 `series[].values` → 契约锁定规范态（`talk: string[]`、`series[].data`、`theme.style`+`family` 双镜像）并前置 `normalizeDeckInput()` 零损兼容。
7. **开源协议与 Beta 核查**：原型依赖除 `@ui-sdk/core` / `@ui-sdk/react` 为 **Apache-2.0（`0.1.0-beta.13`）** 外其余全为 MIT；商用完全兼容，已锁死精确版本、补 `THIRD_PARTY_NOTICES.md` 与 `GlassCapabilityProvider` 降级。
8. **Python 环境隔离**：本机全局 Python `3.14.0` 无 `fastapi / uvicorn / pydantic / python-pptx`，必须采用独立 `engine/.venv` 管理依赖，并默认复用底座 `fill_pptx_from_layouts.py` 零依赖 OOXML 回填（可选装 `python-pptx` 增强）。

---

## 1. 系统拓扑与核心数据流

### 1.1 DSH 插件完整系统边界

```mermaid
flowchart TB
  subgraph DSHWeb["DSH Web App (React 18 宿主浏览器壳 · http://127.0.0.1:3080)"]
    Sidebar["sidebar.panellist Slot (PPT Workbench 入口)"]
    MainSlot["main Slot -> StudioPanel (60行无依赖 React.createElement 壳)"]
    ChatUI["DSH 主对话 UI (ctx.uiWorkspace)"]
    HostServices["theme / locale / uiWorkspace 客户端服务"]
  end

  subgraph Iframe["同源 iframe: /ppt-studio/ (React 19 + Tailwind v4 + Liquid Glass UI)"]
    Bridge["BridgeClient (location.origin postMessage)"]
    CapGuard["GlassCapabilityProvider (WebGL2 -> CSS 降级)"]
    Store["DeckStore + 事务 Undo/Redo + AgentSessionPanel"]
    FastVal["即时前端校验器 (<16ms WCAG/APCA/字数/5x5)"]
    Audience["独立观众屏 (?mode=audience via BroadcastChannel)"]
  end

  subgraph DSHHost["DSH Host Process (Node.js Cordis 运行时 · host/)"]
    Auth["ctx.connection.requestRejection + sec-fetch-site"]
    Router["ctx.webServer (/ppt-studio/* 同源前缀路由)"]
    Skills["ctx.skills.registerProvider (html-ppt-studio Skill)"]
    Tools["ctx.tools.register (ppt_deck_* 主机侧工具)"]
    SessionMgr["AgentSessionManager (双轨会话治理)"]
    LLM["ctx.llm + ctx.agentDefaultModel (免独立 API Key)"]
    NativeAgents["ctx.agents / ctx.sessions / ctx.subagents"]
    Supervisor["EngineSidecarSupervisor (懒启动/健康检查/dispose回收)"]
    DB["SQLite WAL ($DSH_HOME/ppt-studio/workbench.db) + Atomic Blobs"]
  end

  subgraph PyEngine["Python FastAPI Engine Sidecar (127.0.0.1:<ephemeral> · engine/)"]
    FastAPI["FastAPI + Pydantic v2 + Internal Secret Guard"]
    Adapter["StudioAdapter (asyncio.to_thread 隔离沙箱直调)"]
  end

  subgraph BaseSkill["html-ppt-studio (只读底座)"]
    Scripts["8 个确定性 Python 脚本 + templates/gallery.json"]
  end

  Sidebar --> MainSlot
  MainSlot <-->|"同源 postMessage (dsh-ppt-bridge.1)"| Bridge
  HostServices <--> MainSlot
  MainSlot -.->|"startSession / openSession"| ChatUI
  Bridge --> Store
  Store --> FastVal
  Store <-->|"BroadcastChannel / localStorage"| Audience
  Store <-->|"同源 REST + SSE (/ppt-studio/api/*)"| Auth --> Router
  Router --> SessionMgr
  Router --> DB
  Router -->|"反代确定性计算 (/internal/v1/* + X-DSH-Internal-Secret)"| Supervisor --> FastAPI
  SessionMgr --> LLM
  SessionMgr --> NativeAgents
  SessionMgr --> DB
  Tools --> DB
  Tools --> FastAPI
  Skills -.-> BaseSkill
  FastAPI --> Adapter -->|"只读直调"| Scripts
```

### 1.2 核心时序：DSH 挂载、双轨 Agent 会话与软拦截交付

```mermaid
sequenceDiagram
  autonumber
  participant DSHClient as DSH Client 半片 (React 18)
  participant UI as Workbench iframe (React 19)
  participant Host as DSH Host 插件 (Cordis)
  participant DSHLLM as DSH ctx.llm / ctx.agents
  participant Py as FastAPI Engine Sidecar

  Note over DSHClient,UI: 1. 同源 iframe 挂载与主题/语言同步
  DSHClient->>UI: <iframe src="/ppt-studio/?lang=zh" />
  UI->>DSHClient: postMessage(dsh-ppt:ready, location.origin)
  DSHClient->>UI: postMessage(dsh-ppt:host-context { scheme, lang, workspaceCwd })
  UI->>Host: GET /ppt-studio/api/v1/bootstrap (同源 Cookie/凭证)
  Host-->>UI: 200 OK { decks, activeModel, availableModels, gallery, capabilities }

  Note over UI,Py: 2. 轨道 A：画布内联 Agent 局部修正（单飞 + 可取消 + Diff Review）
  UI->>Host: POST /ppt-studio/api/v1/decks/{id}/agent/turns (Idempotency-Key, slideId, targetKey, instruction)
  Host->>Host: 获取 (deckId, slideId) 单飞锁 + 创建 agent_turns(running) + AbortController
  Host-->>UI: 202 Accepted { sessionId, turnId, status: "running", streamUrl }
  UI->>Host: GET /ppt-studio/api/v1/agent/turns/{turnId}/events (SSE)
  Host->>DSHLLM: ctx.llm.prepareCall().stream({ sessionId: "dsh-ppt-deck-<id>", signal })
  alt 用户点击取消
    UI->>Host: POST /ppt-studio/api/v1/agent/turns/{turnId}/cancel
    Host->>DSHLLM: abortController.abort()
    Host-->>UI: SSE event: cancelled（不改文稿、不占 Undo）
  else 模型返回结构化 Patch
    Host->>Py: POST /internal/v1/patch-and-validate (patch_slide + validate_deck)
    Py-->>Host: { afterSlide, validationSummary, wcagReport }
    Host-->>UI: SSE event: completed { turn }
    UI->>UI: Diff Review（点击「采纳」才 PUT 保存新版本并入 Undo 栈）
  end

  Note over UI,DSHLLM: 3. 轨道 B：移交 DSH 主对话深度创作（双向闭环）
  UI->>DSHClient: postMessage(dsh-ppt:open-chat-session { deckId, mode, boundSessionId?, draftPrompt? })
  DSHClient->>DSHClient: ctx.uiWorkspace.openSession(boundSessionId) 或 startSession(draftPrompt)
  Note over DSHLLM,Host: 主对话 Agent 执行 html-ppt-studio Skill 并调用 Host Tool: ppt_deck_register
  DSHLLM->>Host: tool execute ppt_deck_register(deckPath / slidesJson)
  Host->>Py: POST /internal/v1/validate (validate_deck.py 权威门禁)
  Host-->>UI: SSE event: deck.external-updated { deckId, version, source: "dsh-chat" }
```

### 1.3 目标仓库与 DSH 插件目录结构（`/Users/xuekang.zhang/ZENK/project/dsh-ppt-studio`）

```text
dsh-ppt-studio/
├── package.json                         # DSH 插件根清单（dsh.bundle.patch + dsh.client + exports）
├── cordis.patch.yml                     # DSH Profile 挂载补丁（- insert: [{ id: ppt-studio, name: 'dsh-ppt-studio' }]）
├── LICENSE                              # MIT
├── THIRD_PARTY_NOTICES.md               # Apache-2.0 (@ui-sdk/*) 与 MIT 第三方依赖声明
├── icon.svg                             # DSH 插件市场与侧栏图标
├── docs/
│   ├── ui-spec-v1.md                    # 产品式样书（AC-01~AC-20 只读基线）
│   ├── architecture-v1.md               # 本架构契约定稿
│   └── openapi-v1.yaml                  # HTTP/SSE 机读契约
├── skills/
│   └── html-ppt-studio/                 # 打包或软链对齐底座 html-ppt-studio（供 ctx.skills 注册）
├── packages/
│   └── contracts/                       # 共享 TS + Zod 契约包（Host/Web/Test 共用）
│       └── src/
│           ├── deck.schema.ts           # ppt-deck.1 12 版式判别联合 Zod Schema
│           ├── bridge.schema.ts         # 同源 iframe postMessage 契约
│           ├── session.schema.ts        # Agent 会话/Turn/SSE 事件契约
│           ├── api.schema.ts            # REST 负载与统一错误码契约
│           └── normalize.ts             # 兼容旧模板/原型字段的归一化器
├── host/                                # DSH Host 半片（Node.js >=20 ESM · Cordis 插件）
│   ├── index.js                         # export const inject & apply(ctx) 入口
│   ├── auth.js                          # ctx.connection.requestRejection + sec-fetch-site 守卫
│   ├── routes.js                        # /ppt-studio/* 静态托管 + API 路由 + Engine 反代
│   ├── skill-provider.js                # ctx.skills.registerProvider (rank: 600)
│   ├── tools.js                         # ctx.tools.register (ppt_deck_list/get/patch/register/export)
│   ├── engine-supervisor.js             # Python FastAPI 边车懒启动、健康检查、SIGTERM 回收
│   ├── session/
│   │   ├── llm-session-manager.js       # 轨道 A：ctx.llm 调优、稳定 sessionId、单飞锁、上下文压缩、取消
│   │   ├── native-agent-bridge.js       # 轨道 B：ctx.agents/sessions/subagents 托管、防归档/写锁/cwd 守卫
│   │   ├── fallback-patcher.js          # 无模型/超时时的确定性规则修正兜底
│   │   └── sse-hub.js                   # SSE 事件推送与断线重连（Last-Event-ID）
│   └── storage/
│       ├── db.js                        # SQLite WAL（$DSH_HOME/ppt-studio/workbench.db）
│       └── blob-store.js                # 原子写盘（tmp + rename）、路径遍历防护、TTL 清理
├── client/                              # DSH Client 半片源码（打包输出至 dist/client.js）
│   └── index.js                         # window.__ModuleLoader__.load + sidebar.panellist + main iframe + uiWorkspace
├── web/                                 # 完整工作台前端（React 19 + Vite 6 + Tailwind v4 + Liquid Glass UI）
│   ├── package.json                     # 精确锁定 @ui-sdk/*@0.1.0-beta.13
│   ├── vite.config.ts                   # base: '/ppt-studio/'，打包输出至 ../dist/web/
│   └── src/
│       ├── bridge/                      # 同源 postMessage 客户端（Standalone 降级模式兼容独立开发）
│       ├── providers/                   # GlassCapabilityProvider（WebGL2 -> CSS 降级）
│       ├── api/                         # Typed REST + SSE 客户端（Idempotency-Key / If-Match）
│       ├── store/                       # DeckStore + 事务 Undo/Redo + AgentSessionStore
│       ├── lib/                         # contrast.ts / validator.ts / themes.ts
│       └── components/                  # 复用 UI 终审通过的 Liquid Glass 组件映射
├── engine/                              # Python FastAPI 确定性计算边车（>=3.11，独立 .venv）
│   ├── pyproject.toml                   # fastapi, uvicorn, pydantic>=2.9, python-multipart; optional: python-pptx
│   └── app/
│       ├── main.py                      # 127.0.0.1 绑定 + X-DSH-Internal-Secret 校验
│       ├── studio_adapter.py            # asyncio.to_thread 只读沙箱直调 html-ppt-studio/scripts/*.py
│       └── routers/                     # parse, analyze, patch, validate, build, pptx
└── scripts/
    ├── build.mjs                        # 构建 client -> dist/client.js & web -> dist/web/
    ├── dev.sh                           # 独立开发模式（同时支持 dsh plugin --profile web add 本地联调）
    └── check-licenses.mjs               # CI 开源协议门禁（仅允许 MIT/Apache-2.0/BSD/ISC）
```

---

## 2. DSH 深度接入契约（基于实机 Cordis `0.2.x` 验证）

### 2.1 插件包清单与 Profile 挂载（`package.json` + `cordis.patch.yml`）

```json
{
  "name": "dsh-ppt-studio",
  "version": "1.0.0",
  "type": "module",
  "main": "./host/index.js",
  "exports": {
    ".": "./host/index.js",
    "./client": "./dist/client.js",
    "./cordis.patch.yml": "./cordis.patch.yml",
    "./package.json": "./package.json",
    "./icon": "./icon.svg"
  },
  "dsh": {
    "manifestVersion": 1,
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": {
      "platform": "web",
      "inject": []
    }
  },
  "engines": {
    "node": "^22.22.2 || ^24.15.0 || >=26.0.0",
    "dsh": ">=0.2.1-rc.5 <0.3.0"
  },
  "license": "MIT"
}
```

```yaml
# cordis.patch.yml
- insert:
    - id: ppt-studio
      name: 'dsh-ppt-studio'
```

安装与卸载（零残留可逆效果）：
```bash
# 本地开发/安装到 DSH Web Profile
dsh plugin --profile web add /Users/xuekang.zhang/ZENK/project/dsh-ppt-studio
# 卸载时 Cordis ctx.effect 自动注销 /ppt-studio 路由、Skill、Tools 并 SIGTERM 回收 Python 边车
```

### 2.2 Host 半片服务注入矩阵（`host/index.js`）

| DSH Cordis 服务 | 注入方式 | 用途 | 缺失时的降级策略 |
| :--- | :--- | :--- | :--- |
| `webServer` | 必需 (`inject`) | 注册 `/ppt-studio` 前缀路由（静态 SPA + API + SSE） | 插件仅作为无头 Skill/Tools 模式加载 |
| `connection` | 必需 (`inject`) | `connection.requestRejection({ headers })` 全量请求鉴权 | **Fail-Closed**：拿不到服务即拒绝所有 HTTP 请求 (`403`) |
| `skills` | 必需 (`inject`) | `skills.registerProvider(...)` 注入 `html-ppt-studio` (`rank: 600`) | 记告警日志，不影响工作台 UI |
| `tools` | 必需 (`inject`) | 注册 `ppt_deck_list / get / patch / register / export` 5 个主机工具 | 记告警日志，仅关闭主对话工具联动 |
| `llm` + `agentDefaultModel` | 可选 (`serviceOf`) | 轨道 A 模型流式调用与工作台模型选择器（免配独立 API Key） | 显式标注 `modelOk: false`，确定性规则引擎兜底 |
| `agents` / `sessions` / `subagents` / `workspaceRegistry` | 可选 (`serviceOf`) | 轨道 B 受管原生 Agent 会话创建、恢复、取消、防归档自愈 | 关闭「后台托管子代理」入口，仍支持 Client 跳转主对话 |

### 2.3 Client 半片与同源 `postMessage` 桥接契约（`dsh-ppt-bridge.1`）

Client 半片严格遵循 `dsh-guizang-design/lib/client.js` 实机验证模式（React 18 零第三方依赖壳层，挂载 `sidebar.panellist` + `main` Slot，iframe 同源加载 `/ppt-studio/`）：

```ts
// packages/contracts/src/bridge.schema.ts
import { z } from 'zod';

const Envelope = z.object({
  protocol: z.literal('dsh-ppt-bridge.1'),
  requestId: z.string().uuid(),
  timestamp: z.number().int(),
});

// DSH Client Shell (React 18) -> Workbench iframe (React 19)
export const HostToWorkbenchMessageSchema = z.discriminatedUnion('type', [
  Envelope.extend({
    type: z.literal('dsh-ppt:host-context'),
    payload: z.object({
      colorScheme: z.enum(['light', 'dark']),        // 来自 ctx.theme.getTheme() / 'theme/change'
      locale: z.enum(['zh', 'en']),                  // 来自 ctx.locale.getSnapshot() / 'locale/change'
      workspaceCwd: z.string().optional(),           // 当前 DSH 工作区路径
      reducedMotion: z.boolean().default(false),
    }),
  }),
  Envelope.extend({
    type: z.literal('dsh-ppt:command'),
    payload: z.object({
      action: z.enum(['open-launchpad', 'open-export', 'save-now', 'focus-deck']),
      deckId: z.string().optional(),
      slideIndex: z.number().int().min(0).optional(),
    }),
  }),
  Envelope.extend({
    type: z.literal('dsh-ppt:chat-session-result'),
    payload: z.object({
      ok: z.boolean(),
      sessionId: z.string().optional(),
      errorMessage: z.string().optional(),
    }),
  }),
]);

// Workbench iframe (React 19) -> DSH Client Shell (React 18)
export const WorkbenchToHostMessageSchema = z.discriminatedUnion('type', [
  Envelope.extend({
    type: z.literal('dsh-ppt:ready'),
    payload: z.object({
      pluginVersion: z.string(),
      schemaVersion: z.literal('ppt-deck.1'),
      webgl2Supported: z.boolean(),
    }),
  }),
  Envelope.extend({
    type: z.literal('dsh-ppt:state-changed'),
    payload: z.object({
      deckId: z.string(),
      deckTitle: z.string(),
      dirty: z.boolean(),
      slideCount: z.number().int(),
      gateStatus: z.enum(['PASS', 'WARN', 'FAIL']),
      errorCount: z.number().int(),
    }),
  }),
  Envelope.extend({
    type: z.literal('dsh-ppt:open-chat-session'),
    payload: z.object({
      deckId: z.string(),
      mode: z.enum(['resume-bound', 'start-new']),
      boundSessionId: z.string().optional(),         // resume-bound 时调用 ctx.uiWorkspace.openSession
      draftPrompt: z.string().max(8000).optional(),  // start-new 时填入草稿不自动发送
    }),
  }),
]);
```

> **Standalone 开发兼容**：当 `window.parent === window`（脱离 DSH 宿主独立开发/测试）时，`BridgeClient` 自动切换为 Standalone 本地模式，不阻断渲染与 API 联调。

---

## 3. Agent 会话管理核心架构（双轨治理与生命周期状态机）

### 3.1 双轨定位与职责切分

| 维度 | 轨道 A：画布内联轻量 Agent 会话（默认高频） | 轨道 B：DSH 原生协作 Agent 会话（深度创作） |
| :--- | :--- | :--- |
| **适用场景** | AC-05 许愿式生成大纲 & 缺口检测；AC-10 锁定 `<blockId>` 局部修正（精简字数/高管口径/对比度/悬停提示/动效建议） | 跨本地文件/代码库调研起稿、调用 `image_gen` 配图、在 DSH 主对话调用 `html-ppt-studio` Skill 产出整稿并回填工作台 |
| **底层 DSH 接口** | `ctx.llm.prepareCall()` + `ctx.agentDefaultModel` | `ctx.uiWorkspace.startSession / openSession` + Host Tools (`ctx.tools`) + 可选 `ctx.subagents.startActivation({ delivery: 'caller' })` |
| **会话隔离粒度** | `1 Deck = 1 主会话 (dsh-ppt-deck-<deckId>)`，按 `(slideId, targetKey)` 切片上下文 | `1 Deck 最多绑定 1 个受管/关联 DSH Session (bound_dsh_session_id)` |
| **写文稿策略** | **严禁直接覆盖**：先经 `patch_slide.py` + `validate_deck.py` 产出候选快照进入 `Diff Review`，用户点击「采纳」才提交新版本 | 主对话经 Host Tool `ppt_deck_register` / `ppt_slide_patch` 写入新修订版，SSE 通知前端展示 Diff/切换提示 |
| **模型与鉴权** | 100% 复用 DSH 已配置 Provider/Model，零额外 API Key | 100% 复用 DSH 宿主会话权限与模型路由 |

### 3.2 轨道 A：画布内联 Agent 会话核心机制

1. **稳定网关会话标识（`sessionId`）**：
   - 每个 Deck 创建时生成持久 `llmSessionId = "dsh-ppt-deck-" + deckId`；
   - 每次调用 `ctx.llm.prepareCall().stream({ ..., sessionId: llmSessionId, signal })` 均透传该 ID，满足 `opencode-go` 等按会话路由网关的强校验，同时最大化模型端 Prompt Cache 命中率。
2. **动态模型选择与路由切换自愈**：
   - 启动时与 `GET /ppt-studio/api/v1/models` 通过 `ctx.llm.listProviders()` / `listModels()` 返回可用模型，默认跟随 `ctx.agentDefaultModel.currentSelection()`，支持工作台级助手模型覆盖（`assistantOverride`）；
   - **路由切换重置规则**：一旦 `(provider, model, reasoningEffort)` 变化，立即清空上次故障标记 `modelStatus`，并在 `agent_sessions` 记录最新 `model_selection_json`，防止旧 provider 残留导致缺 Key 报错。
3. **上下文预算与滚动压缩（防 Token 爆炸）**：
   - 严禁把整份 `slides.json`（尤其 `image` 块的 base64 data URL）直接塞给模型；
   - `buildTurnContext()` 严格按预算裁剪：
     - **固定层（≤ 1.5K tokens）**：`deckTitle`、当前主题 Token、全稿各页 `id + layout + title` 极简目录、目标页完整 JSON（**剔除 `image.src` 替换为 `[IMAGE_REF:<id>]`**）、锁定 `targetKey` 详情及当前门禁告警；
     - **滑动历史层（≤ 2K tokens）**：仅取同 `(deckId, slideId)` 最近 **8 轮已采纳/已完成 turn**；超过 12 轮自动触发异步摘要压缩写入 `agent_sessions.rolling_summary`；
     - **Prompt Injection 隔离**：所有文稿内容与用户导入的 Markdown/PPTX 文本包裹在 `<deck_data>` 中，系统提示词明确声明其仅为数据、绝非指令。
4. **单飞并发控制（Single-Flight）与强取消状态机**：
   ```mermaid
   stateDiagram-v2
     [*] --> Idle
     Idle --> Running: POST /agent/turns (获取 deck+slide 单飞锁)
     Running --> Cancelled: POST /cancel -> AbortController.abort()
     Running --> Failed: 超时(45s) / 模型异常 / JSON解析失败
     Running --> DiffReview: patch_slide + validate_deck 通过 -> SSE completed
     DiffReview --> Applied: 用户「采纳」-> PUT /decks/{id} (If-Match) + 入 Undo 栈
     DiffReview --> Rejected: 用户「撤回」-> 丢弃候选快照（零脏数据）
     Cancelled --> Idle: 释放锁（不占 Undo 栈）
     Failed --> Idle: 保留用户输入支持一键重试
     Applied --> Idle
     Rejected --> Idle
   ```
   - 并发冲突：同一 `(deckId, slideId)` 在 `Running` 期间收到新 turn 请求，默认返回 `409 AGENT_SESSION_BUSY`（或前端传 `preempt: true` 先取消旧 turn 再启动新 turn）。
   - 断线重连：SSE 支持 `Last-Event-ID`，浏览器刷新或切 Tab 回来可从 `GET /ppt-studio/api/v1/decks/{id}/agent/session` 完整恢复 `Running` 进度或未决的 `DiffReview` 快照！
   - 确定性兜底：当 DSH 未配置可用模型或模型超时，对 `精简字数 / 修复对比度 / 补全备注` 三类高频指令允许显式降级为 `fallback-rules`（在 Diff 卡片标明 `引擎：本地确定性规则`），绝不静默伪造 AI 结果。

### 3.3 轨道 B：DSH 原生 Agent 会话接入守卫（4 条生产铁律）

1. **受管会话不借用用户主对话 & `cwd` 不变性守卫**：
   - 若插件在后台派生托管子代理，必须为每个工作区独立维护宿主会话；冷恢复前校验 `session.header.cwd === expectedWorkspaceCwd`，不匹配时释放句柄并重建，严防多项目串工作目录。
2. **防 `archived-session-gate` 静默阻断**：
   - 恢复受管会话或关联的 `bound_dsh_session_id` 前，先调用 `workspaceRegistry?.unarchiveSession(sessionId)`（幂等无副作用），防止已归档谱系导致 `agent/pre-step` 静默返回 `blocked`。
3. **严禁抢占子代理写租约**：
   - 若经 `subagents.startActivation({ delivery: 'caller' })` 启动子代理，后续唤醒与追问**唯一允许走 `subagents.sendMessage(parent, childId, content)`**，并在关键节点执行 `sessions.flush(session)`；禁止插件直接对子代理调用 `agents.resume`。
4. **准确回合收敛（`settled` 协议）与防回环**：
   - 托管子代理一律采用 `delivery: 'caller'` 将结果回交插件，禁止直接向主对话广播触发二次模型循环；
   - 回合结束判定基于 `turn/end` + `inbox` 待办队列归零 + `800ms` 静默确认窗口（取消宽限 `15s`），并聚合 `assistant/message` 中的完整 token 用量上报至工作台遥测栏。

---

## 4. 机读锁定契约（Locked Contracts）

### 4.1 Contract A：`ppt-deck.1` 12 版式判别联合 Schema（TS + Zod）

> **强制铁律**：前后端、Host Tools 与 FastAPI Engine 共用同一规范契约；所有外部导入（底座 `templates/*.json`、用户上传 `.json`、原型草稿）必须先经 `normalizeDeckInput()` 清洗（兼容 `stagesFunnel → stages`、`talk: string → string[]`、`series[].values → data`、`theme.style ↔ family` 双镜像），再通过 `DeckDocumentSchema.parse()`。

```ts
// packages/contracts/src/deck.schema.ts
import { z } from 'zod';

export const BuiltinStyleIdSchema = z.enum([
  'swiss', 'magazine', 'minimal', 'pitch-dark', 'academic', 'bento-warm',
]);
export const ThemeStyleIdSchema = z.union([BuiltinStyleIdSchema, z.literal('custom')]);
export const MotionPresetSchema = z.enum([
  'none', 'fade-up', 'stagger', 'zoom-in', 'slide-left', 'pop-kpi',
]);
export const MotionConfigSchema = z.union([
  MotionPresetSchema,
  z.object({
    preset: MotionPresetSchema,
    durationMs: z.number().int().min(120).max(2000).optional(),
    staggerMs: z.number().int().min(0).max(400).optional(),
    engine: z.enum(['css', 'animejs']).default('css'),
  }),
]);
export const HexColorSchema = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);

// 严格对齐 validate_deck.py _validate_style_overrides
export const StyleOverridesSchema = z.object({
  fontFamily: z.enum(['sans', 'serif', 'mono']).optional(),
  fontSize: z.number().min(10).max(96).optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  color: HexColorSchema.optional(),
  lineHeight: z.number().min(1.0).max(2.5).optional(),
  letterSpacing: z.number().min(-4).max(20).optional(),
  padding: z.number().min(0).max(64).optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  offsetX: z.number().min(-480).max(480).optional(),
  offsetY: z.number().min(-480).max(480).optional(),
  zIndex: z.number().int().min(0).max(50).optional(),
}).strict();

export const SpeakerNotesSchema = z.object({
  purpose: z.string().trim().min(1),
  talk: z.array(z.string().trim().min(1)).min(1),
  transition: z.string().trim().default(''),
});

export const ChartTypeSchema = z.enum(['bar', 'horizontal-bar', 'line', 'donut']);
export const ChartSeriesSchema = z.object({
  name: z.string().min(1),
  data: z.array(z.number().finite()).min(1), // 对齐 build_deck.py render_chart_block
});

const BaseBlock = z.object({
  id: z.string().min(1).max(64),
  span: z.union([z.literal(1), z.literal(2)]).default(1),
  title: z.string(),
  motion: MotionConfigSchema.optional(),
  styleOverrides: StyleOverridesSchema.optional(),
});

export const ComposeBlockSchema = z.discriminatedUnion('type', [
  BaseBlock.extend({ type: z.literal('text'), text: z.string() }),
  BaseBlock.extend({
    type: z.literal('chart'),
    chartType: ChartTypeSchema,
    engine: z.enum(['svg', 'chartjs']).default('svg'),
    unit: z.string().default(''),
    showValues: z.boolean().default(true),
    labels: z.array(z.string().min(1)).min(1),
    series: z.array(ChartSeriesSchema).min(1),
  }),
  BaseBlock.extend({
    type: z.literal('image'),
    src: z.string().regex(/^data:image\/(png|jpeg|webp);base64,/),
    alt: z.string(),
    caption: z.string().optional(),
  }),
  BaseBlock.extend({
    type: z.literal('swimlane'),
    lanes: z.array(z.object({ role: z.string(), task: z.string() })).min(1),
    return: z.object({ from: z.number().int().min(0), to: z.number().int().min(0), label: z.string() }).optional(),
  }),
]);

const BaseSlide = z.object({
  id: z.string().min(1).max(64),
  motion: MotionConfigSchema.optional(),
  kicker: z.string().default(''),
  title: z.string().min(1),
  subtitle: z.string().optional(),
  styleOverrides: z.record(z.enum(['title', 'subtitle', 'kicker', 'body']), StyleOverridesSchema).optional(),
  speakerNotes: SpeakerNotesSchema,
});

export const SlideSchema = z.discriminatedUnion('layout', [
  BaseSlide.extend({
    layout: z.literal('cover'),
    pillars: z.array(z.object({ code: z.string(), label: z.string() })).max(4).optional(),
    footerLeft: z.string().optional(),
    footerRight: z.string().optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('cards-grid'),
    cards: z.array(z.object({ badge: z.string(), icon: z.string().optional(), title: z.string(), desc: z.string(), highlight: z.boolean().optional() })).min(1).max(6),
  }),
  BaseSlide.extend({
    layout: z.literal('process-flow'),
    steps: z.array(z.object({ icon: z.string().optional(), code: z.string(), desc: z.string(), highlight: z.boolean().optional(), tip: z.string().optional() })).min(2).max(6),
    badges: z.array(z.object({ text: z.string(), primary: z.boolean().optional() })).optional(),
    hoverTips: z.boolean().optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('kpi-stepper'),
    leftTitle: z.string().optional(),
    rightTitle: z.string().optional(),
    kpis: z.array(z.object({ icon: z.string().optional(), value: z.string(), label: z.string() })).min(1).max(4),
    boundaryNote: z.string().optional(),
    stepper: z.array(z.object({ step: z.string(), title: z.string(), status: z.string(), highlight: z.boolean().optional() })).min(1).max(6),
  }),
  BaseSlide.extend({
    layout: z.literal('layered-arch'),
    layers: z.array(z.object({ badge: z.string(), icon: z.string().optional(), title: z.string(), desc: z.string(), tags: z.array(z.string()), highlight: z.boolean().optional() })).min(2).max(5),
    flowBar: z.array(z.string()).optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('contrast-split'),
    leftPanel: z.object({ title: z.string(), colALabel: z.string(), colBLabel: z.string(), colA: z.array(z.string()), colB: z.array(z.string()) }),
    rightItems: z.array(z.object({ rank: z.string(), title: z.string(), desc: z.string(), highlight: z.boolean().optional() })).optional(),
    rightBlocks: z.array(ComposeBlockSchema).optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('cycle-ring'),
    centerDiagram: z.enum(['four-step', 'three-arrow']).optional(),
    centerImage: z.object({ src: z.string(), alt: z.string() }).optional(),
    centerMotion: z.literal('float-in').optional(),
    centerHoverTips: z.boolean().optional(),
    roles: z.array(z.string()).optional(),
    coreTitle: z.string().optional(),
    coreSubtitle: z.string().optional(),
    stages: z.array(z.object({ n: z.string(), icon: z.string().optional(), title: z.string(), scope: z.string(), active: z.boolean().optional(), tip: z.string().optional() })).min(2).max(8),
    banner: z.string().optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('matrix-2x2'),
    xAxis: z.string().optional(),
    yAxis: z.string().optional(),
    hoverTips: z.boolean().optional(),
    quadrants: z.array(z.object({ tag: z.string(), title: z.string(), items: z.array(z.string()), highlight: z.boolean().optional(), tip: z.string().optional() })).length(4),
    takeaway: z.string().optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('funnel'),
    // 对齐 build_deck.py: s.get("stages")；normalizeDeckInput 自动兼容旧 stagesFunnel
    stages: z.array(z.object({ label: z.string(), value: z.string(), rate: z.string(), pct: z.number().min(10).max(100), highlight: z.boolean().optional() })).min(2).max(6),
    insightsTitle: z.string().optional(),
    insights: z.array(z.object({ title: z.string(), desc: z.string() })).optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('scorecard'),
    options: z.array(z.object({ name: z.string(), recommended: z.boolean().optional() })).min(1).max(4),
    rows: z.array(z.object({ metric: z.string(), values: z.array(z.string()) })).min(1).max(5),
    verdict: z.string().optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('timeline-action'),
    phases: z.array(z.object({ num: z.string(), name: z.string(), tags: z.array(z.string()), current: z.boolean().optional() })).min(2).max(5),
    askTitle: z.string().optional(),
    asks: z.array(z.object({ num: z.string(), label: z.string(), detail: z.string() })).optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('compose'),
    blocks: z.array(ComposeBlockSchema).min(1),
  }),
]);

export const CustomThemeTokensSchema = z.object({
  name: z.string(),
  paper: HexColorSchema,
  grey1: HexColorSchema,
  line: HexColorSchema,
  lineSubtle: HexColorSchema,
  textPrimary: HexColorSchema,
  textSecondary: HexColorSchema,
  textHelper: HexColorSchema,
  accent: HexColorSchema,
  accentInk: HexColorSchema,
  fontDisplay: z.enum(['sans', 'serif']),
  radiusCard: z.number().min(0).max(24),
  isDark: z.boolean(),
});

export const DeckDocumentSchema = z.object({
  schemaVersion: z.literal('ppt-deck.1'),
  sourceMaster: z.string().optional(),
  deckTitle: z.string().min(1).max(200),
  headerTag: z.string().max(80).default(''),
  theme: z.object({
    style: ThemeStyleIdSchema,
    family: ThemeStyleIdSchema,
    accent: HexColorSchema,
    paper: HexColorSchema,
    aspectRatio: z.literal('16:9').default('16:9'),
    customTokens: CustomThemeTokensSchema.optional(),
  }),
  charBudget: z.object({
    targetVisibleCharsPerSlide: z.string().default('60-110'),
    policy: z.string().default('屏幕仅保留核心结论与指标，明细下沉 speakerNotes。'),
  }).optional(),
  presenter: z.object({
    timerMode: z.enum(['off', 'stopwatch', 'countdown']).default('off'),
    countdownMinutes: z.number().int().min(1).max(180).default(15),
    rehearsal: z.boolean().default(false),
    showNextSlide: z.boolean().default(true),
  }).default({ timerMode: 'off', countdownMinutes: 15, rehearsal: false, showNextSlide: true }),
  margin: z.number().min(28).max(64).default(44),
  globalScale: z.number().min(88).max(115).default(100),
  motion: MotionConfigSchema.optional(),
  slides: z.array(SlideSchema).min(1).max(60),
});
```

### 4.2 Contract B：Agent 会话与流式事件契约（TS + Zod）

```ts
// packages/contracts/src/session.schema.ts
import { z } from 'zod';
import { SlideSchema } from './deck.schema';

export const ModelSelectionSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  reasoningEffort: z.string().optional(),
});

export const AgentTurnStatusSchema = z.enum([
  'running', 'review', 'applied', 'rejected', 'cancelled', 'failed',
]);

export const AgentTurnSchema = z.object({
  turnId: z.string().uuid(),
  sessionId: z.string().min(1),
  deckId: z.string().min(1),
  slideId: z.string().min(1),
  targetKey: z.string().min(1),           // region('title'|'subtitle'|'kicker'|'body') 或 blockId
  instruction: z.string().min(1).max(2000),
  status: AgentTurnStatusSchema,
  engine: z.string(),                     // '<provider>/<model>' 或 'fallback-rules'
  summary: z.string().default(''),
  beforeSlide: SlideSchema.optional(),
  afterSlide: SlideSchema.optional(),
  wcagReport: z.string().optional(),
  tokenUsage: z.object({
    inputTokens: z.number().int().nonnegative().optional(),
    outputTokens: z.number().int().nonnegative().optional(),
    totalTokens: z.number().int().nonnegative().optional(),
  }).optional(),
  errorCode: z.string().optional(),
  errorMessage: z.string().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const AgentSessionSnapshotSchema = z.object({
  sessionId: z.string(),                  // 'dsh-ppt-deck-<deckId>'
  deckId: z.string(),
  boundDshSessionId: z.string().nullable(),
  modelSelection: ModelSelectionSchema.nullable(),
  rollingSummary: z.string().default(''),
  activeTurn: AgentTurnSchema.nullable(), // 刷新后自动恢复 Running / DiffReview
  recentTurns: z.array(AgentTurnSchema),
});

export const SseEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('progress'), id: z.string(), data: z.object({ turnId: z.string(), stage: z.enum(['context', 'llm', 'patch', 'validate']), detail: z.string() }) }),
  z.object({ event: z.literal('delta'), id: z.string(), data: z.object({ turnId: z.string(), text: z.string() }) }),
  z.object({ event: z.literal('completed'), id: z.string(), data: z.object({ turn: AgentTurnSchema }) }),
  z.object({ event: z.literal('cancelled'), id: z.string(), data: z.object({ turnId: z.string() }) }),
  z.object({ event: z.literal('failed'), id: z.string(), data: z.object({ turnId: z.string(), code: z.string(), message: z.string(), retryable: z.boolean() }) }),
  z.object({ event: z.literal('deck.external-updated'), id: z.string(), data: z.object({ deckId: z.string(), version: z.number().int(), source: z.enum(['dsh-chat', 'tool']) }) }),
]);
```

### 4.3 Contract C：同源 HTTP API（`/ppt-studio/api/v1/*`）与内部 Engine API（`/internal/v1/*`）

> 所有 `/ppt-studio/api/v1/*` 请求均经 DSH Host `ctx.connection.requestRejection()` 鉴权；写操作要求 `sec-fetch-site: same-origin | none` 与 `Idempotency-Key: <uuid-v4>`；覆盖保存文稿要求 `If-Match: "<version>"`。

| 层级与路由 | 用途 | 底层调用 | 关键约束与错误码 |
| :--- | :--- | :--- | :--- |
| `GET /ppt-studio/api/v1/bootstrap` | 首屏聚合（文稿列表、画廊、DSH 模型目录、引擎健康度） | Host DB + `ctx.llm` + Engine `/internal/v1/health` | 无可用模型时 `modelOk: false`，不阻断首屏 |
| `GET /ppt-studio/api/v1/models` / `PUT .../settings/model` | 读取/覆盖工作台助手模型（默认跟随 DSH 默认模型） | `ctx.llm.listProviders / listModels` | 切换路由自动重置会话失败态并持久化 |
| `GET /ppt-studio/api/v1/gallery` & `.../gallery/{id}` | 读取 6 主题与 3 套官方行业样板（已归一化） | Engine → `templates/gallery.json` | 零改动兼容底座 `talk: string` |
| `POST/GET/PUT/DELETE /ppt-studio/api/v1/decks[/{id}]` | 文稿 CRUD + 修订历史（支持 `If-Match` 乐观锁） | Host SQLite WAL | 并发冲突返 `409 DECK_VERSION_CONFLICT` |
| `POST /ppt-studio/api/v1/decks/{id}/validate` | 权威确定性质量门禁 | Engine → `build_deck.py` + `validate_deck.py` | 10s 超时，返回可定位错误列表 |
| `POST /ppt-studio/api/v1/decks/{id}/autofix` | 一键自动修复对比度 / 补全备注 | Engine → `contrast` + `patch_slide.py` | 返回 `fixedCount` 与复验结果 |
| `POST /ppt-studio/api/v1/launchpad/parse-markdown` | Markdown 拆页、抽表、可选下沉备注、字数预算 | Engine → `parse_markdown_to_outline.py` | 最大 `2 MB` |
| `POST /ppt-studio/api/v1/launchpad/wish-outline` | 许愿式自然语言生成可编辑大纲 + 缺口数据清单 | Host `ctx.llm`（绑定 `sessionId`）+ 规则兜底 | 不编造数字，强制标出 `gapData[]` |
| `POST /ppt-studio/api/v1/launchpad/analyze-html` | 既存 HTML/CSS 视觉 DNA 提取 + WCAG/APCA | Engine → `analyze_reference_html.py` | 最大 `2 MB` |
| `POST /ppt-studio/api/v1/masters/pptx` & `PUT /decks/{id}/master` | 上传解析企业 `.pptx/.potx` 母版与槽位映射并绑定 | Engine → `analyze_reference_pptx.py` + `inspect_pptx_layouts.py` + `fill_pptx_from_layouts.py --emit-mapping` | 最大 `25 MB` + ZIP 炸弹检测 |
| `GET /ppt-studio/api/v1/decks/{id}/agent/session` | 读取文稿 Agent 会话快照（含刷新恢复未决 Diff） | Host `LlmSessionManager` + SQLite | 返回 `AgentSessionSnapshot` |
| `POST /ppt-studio/api/v1/decks/{id}/agent/turns` | 发起轨道 A 局部修正（单飞锁 + `AbortController`） | Host `LlmSessionManager` → `ctx.llm` → Engine `patch_slide.py` | 返回 `202 { sessionId, turnId, status: "running", streamUrl }`；繁忙返 `409 AGENT_SESSION_BUSY` |
| `GET /ppt-studio/api/v1/agent/turns/{turnId}/events` | SSE 订阅 Turn 流式进度/Diff + 外部更新推送 | Host `SseHub`（支持 `Last-Event-ID`） | `text/event-stream` |
| `POST /ppt-studio/api/v1/agent/turns/{turnId}/cancel` | 中止运行中 Turn（释放单飞锁，不留脏 Diff） | `AbortController.abort()` | 幂等返回 `200 { status: "cancelled" }` |
| `POST /ppt-studio/api/v1/agent/turns/{turnId}/decision` | 对 `DiffReview` 执行 `apply`（乐观锁写稿）或 `reject` | Host `DeckService` + SQLite | `apply` 校验 `If-Match`，`reject` 零副作用 |
| `DELETE /ppt-studio/api/v1/decks/{id}/agent/session` | 清空文稿 Agent 对话上下文与摘要（不删文稿） | Host `LlmSessionManager` | 若有运行中 turn 先取消再清空 |
| `POST /ppt-studio/api/v1/decks/{id}/exports` & `GET /exports/{eid}/download` | 多格式交付（纯净 HTML / 可编辑 HTML / PPTX / PDF / JSON） | Engine → `build_deck.py` + `validate_deck.py` + `fill_pptx_from_layouts.py` | 软拦截返 `422 VALIDATION_GATE_BLOCKED`；未绑母版返 `422 PPTX_MASTER_UNBOUND` |

### 4.4 Contract D：Host 注册给 DSH 主对话的 5 个 Agent Tools（`host/tools.js`）

工具运行在 DSH Host 进程内（不走模型 bash 沙箱，免去频繁越权审批弹窗）：
1. `ppt_deck_list`：列出当前工作台文稿摘要（`id / title / slideCount / gateStatus / updatedAt`）。
2. `ppt_deck_get`：按 `deckId`（可选 `slideId`）读取规范化 `ppt-deck.1` JSON 与当前门禁告警。
3. `ppt_slide_patch`：按 `deckId + slideId` 执行原子修订（直调 Engine `patch_slide.py` + `validate_deck.py`），写入新版本并广播 `deck.external-updated`。
4. `ppt_deck_register`：将主对话用 `html-ppt-studio` Skill 生成的 `slides.json` 绝对路径校验归一化后登记进工作台，并关联当前 `boundDshSessionId`。
5. `ppt_deck_export`：按指定格式触发确定性构建与校验，返回导出文件路径与门禁摘要。

### 4.5 Contract E：SQLite WAL 持久化模型（含 Agent 会话与 Turn 账本）

存储路径：`$DSH_HOME/ppt-studio/`（默认 `~/.dsh/ppt-studio/`），包含 `workbench.db` + `blobs/masters/` + `blobs/exports/` + `tmp/`。

```sql
-- host/storage/schema_v1.sql (SQLite WAL 模式)
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  applied_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pptx_masters (
  id                TEXT PRIMARY KEY,
  workspace_cwd     TEXT NOT NULL,
  filename          TEXT NOT NULL,
  sha256            TEXT NOT NULL,
  size_bytes        INTEGER NOT NULL,
  blob_rel_path     TEXT NOT NULL,
  master_name       TEXT NOT NULL,
  tokens_json       TEXT NOT NULL,
  layouts_json      TEXT NOT NULL,
  slot_mapping_json TEXT NOT NULL,
  created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS decks (
  id                    TEXT PRIMARY KEY,
  workspace_cwd         TEXT NOT NULL,
  title                 TEXT NOT NULL,
  schema_version        TEXT NOT NULL DEFAULT 'ppt-deck.1',
  version               INTEGER NOT NULL DEFAULT 1,
  deck_json             TEXT NOT NULL,
  master_id             TEXT REFERENCES pptx_masters(id) ON DELETE SET NULL,
  bound_dsh_session_id  TEXT,
  gate_status           TEXT NOT NULL DEFAULT 'PASS',
  error_count           INTEGER NOT NULL DEFAULT 0,
  deleted_at            TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deck_revisions (
  id          TEXT PRIMARY KEY,
  deck_id     TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,
  reason      TEXT NOT NULL,
  source      TEXT NOT NULL CHECK (source IN ('ui', 'agent-inline', 'dsh-tool', 'autofix', 'import')),
  deck_json   TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  UNIQUE(deck_id, version)
);

-- 轨道 A：每文稿 1 条持久 Agent 会话
CREATE TABLE IF NOT EXISTS agent_sessions (
  session_id           TEXT PRIMARY KEY,          -- 'dsh-ppt-deck-<deckId>'
  deck_id              TEXT NOT NULL UNIQUE REFERENCES decks(id) ON DELETE CASCADE,
  model_selection_json TEXT,                      -- { provider, model, reasoningEffort }
  rolling_summary      TEXT NOT NULL DEFAULT '',  -- 超过 12 轮后的滚动压缩摘要
  turn_count           INTEGER NOT NULL DEFAULT 0,
  updated_at           TEXT NOT NULL
);

-- 轨道 A：每次局部修正/大纲生成的不可变 Turn 审计与 Diff 恢复表
CREATE TABLE IF NOT EXISTS agent_turns (
  turn_id            TEXT PRIMARY KEY,
  session_id         TEXT NOT NULL REFERENCES agent_sessions(session_id) ON DELETE CASCADE ON UPDATE CASCADE,
  deck_id            TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  slide_id           TEXT NOT NULL,
  target_key         TEXT NOT NULL,
  instruction        TEXT NOT NULL,
  status             TEXT NOT NULL CHECK (status IN ('running', 'review', 'applied', 'rejected', 'cancelled', 'failed')),
  engine             TEXT NOT NULL,
  summary            TEXT NOT NULL DEFAULT '',
  before_slide_json  TEXT,
  after_slide_json   TEXT,
  wcag_report        TEXT,
  token_usage_json   TEXT,
  error_code         TEXT,
  error_message      TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exports (
  id                TEXT PRIMARY KEY,
  deck_id           TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  deck_version      INTEGER NOT NULL,
  format            TEXT NOT NULL,
  filename          TEXT NOT NULL,
  content_type      TEXT NOT NULL,
  size_bytes        INTEGER NOT NULL,
  sha256            TEXT NOT NULL,
  blob_rel_path     TEXT NOT NULL,
  acknowledged_risk INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  expires_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key           TEXT PRIMARY KEY,
  method        TEXT NOT NULL,
  path          TEXT NOT NULL,
  request_hash  TEXT NOT NULL,
  status_code   INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  expires_at    TEXT NOT NULL
);
```

---

## 5. 非功能护栏与错误码矩阵

### 5.1 安全、鉴权与输入净化
| 风险面 | 强制护栏 |
| :--- | :--- |
| **DSH 路由未授权访问** | 所有 `/ppt-studio/*` 请求首步执行 `ctx.connection.requestRejection({ headers })`（拿不到服务即拒绝 `403`）；所有写操作（`POST/PUT/DELETE`）校验 `sec-fetch-site` 仅放行 `same-origin` / `none`。 |
| **Python Engine 边车隔离** | 仅监听 `127.0.0.1:<ephemeralPort>`，由 Host 启动时经环境变量注入 256-bit 随机 `X-DSH-Internal-Secret`；不对外暴露端口，Cordis `ctx.effect` dispose 时发送 `SIGTERM`（超时 3s 后 `SIGKILL`）彻底回收子进程。 |
| **iframe 跨源劫持** | 同源挂载 `/ppt-studio/`；Client 与 iframe 双向校验 `event.origin === location.origin` 与 `event.source === frame.contentWindow`，每条消息经 Zod 校验，禁止 `targetOrigin: '*'`。 |
| **PPTX ZIP 炸弹 & XXE & 路径遍历** | 上传 `.pptx/.potx` ≤ `25 MB`（条目 ≤ `500`、解压后 ≤ `100 MB`、压缩比 ≤ `100:1`，拒 `..`/绝对路径）；`.md/.html/.json` ≤ `2 MB`；所有 Blob 路径断言 `realpath.startsWith(BLOB_ROOT + sep)`；所有 `id` 校验 `^[a-zA-Z0-9_-]{8,64}$`。 |

### 5.2 幂等性、并发、限流与 WebGL2 降级
- **幂等键与乐观锁**：所有 `POST` 写/生成/导出带 `Idempotency-Key`（24h TTL）；`PUT /decks/{id}` 与 `POST .../decision(apply)` 强制 `If-Match`，冲突返回 `409 DECK_VERSION_CONFLICT` 附服务端最新版本号。
- **限流与超时**：轨道 A Agent Turn `10 req/min`（单飞锁 + `45s` 超时）；导出 `20 req/min`（`Semaphore(2)` + `30s` 超时）；权威校验 `120 req/min`（`10s` 超时）。
- **WebGL2 / Liquid Glass 三档降级（`GlassCapabilityProvider`）**：
  - `webgl2`（默认）：启用官方 `@ui-sdk/*@0.1.0-beta.13` 完整玻璃折射（全屏并发画布 `<= 32`，卸载弹窗即释放上下文）；
  - `css-fallback`（WebGL2 不可用 / `webglcontextlost` 连续 ≥2 次 / URL 参数 `?glass=css`）：降级纯 CSS `backdrop-filter` 高对比半透明层，保证 AC-01~AC-20 100% 可用且控制台 0 报错；
  - `reduced-motion`（跟随 DSH 宿主或系统设置）：关闭色波转场与入场动效。
- **开源协议合规（MIT + Apache-2.0）**：CI `scripts/check-licenses.mjs` 仅放行 `MIT / Apache-2.0 / BSD / ISC`；精确锁定 `@ui-sdk/core@0.1.0-beta.13` 与 `@ui-sdk/react@0.1.0-beta.13`（无 `^`），在 `THIRD_PARTY_NOTICES.md` 保留 Apache-2.0 声明。

### 5.3 统一错误码矩阵（`ApiErrorEnvelope`）

| 错误码 | HTTP | 可重试 | 前端明确行为 |
| :--- | :---: | :---: | :--- |
| `UNAUTHORIZED` / `ORIGIN_FORBIDDEN` | `401/403` | 否 | 提示 DSH 会话已失效，引导刷新工作台 |
| `DECK_VERSION_CONFLICT` | `409` | 是 | 提示文稿已被外部（如主对话工具）更新，提供「对比刷新 / 强制保存」 |
| `AGENT_SESSION_BUSY` | `409` | 是 | 提示当前页已有修正进行中，提供「取消当前并重新提交」 |
| `VALIDATION_GATE_BLOCKED` | `422` | 否 | 导出弹窗进入软拦截态，展示错误列表 +「一键修复对比度」+ 风险勾选框 |
| `PPTX_MASTER_UNBOUND` | `422` | 否 | 导出弹窗显示未绑定母版引导态与就地上传入口 |
| `UNSUPPORTED_FILE_TYPE` / `FILE_TOO_LARGE` / `INVALID_ARCHIVE_ZIPBOMB` | `413/415/400` | 否 | 关闭拖拽浮层并明确 Toast 提示原因 |
| `AGENT_JOB_CANCELLED` | `200/SSE` | 否 | 退出 `Running`，保留输入框文案，零脏 Diff |
| `LLM_UNAVAILABLE` / `AGENT_UPSTREAM_TIMEOUT` | `502/504` | 是 | 保留输入并提示检查 DSH 模型设置，对确定性指令提供「本地规则兜底」 |
| `ENGINE_SIDECAR_UNAVAILABLE` | `503` | 是 | Host 自动拉起一次重建边车，失败则提示检查 `engine/.venv` 与 `HTML_PPT_STUDIO_DIR` |

---

## 6. 关键架构决策记录（ADRs）

- **ADR-001（Cordis 双半片 + 同源 iframe 隔离）**：Client 半片仅用 60 行零依赖 React 18 壳挂载同源 `<iframe src="/ppt-studio/" />`，既 100% 符合 `dsh plugin --profile web add` 官方生态，又彻底隔离 React 19 + Tailwind v4 + WebGL2，免除跨端口 CORS 与多套鉴权。
- **ADR-002（DSH Node Host 薄网关 + Python FastAPI 确定性引擎边车）**：Node Host 承接 DSH 原生能力（`webServer`、`connection`、`skills`、`tools`、`llm`、`agents/sessions`）；Python FastAPI 边车仅做确定性 PPT 计算并直调 `html-ppt-studio/scripts/*.py`（零冷启动、零跨语言复刻漂移）。
- **ADR-003（双轨 Agent 会话管理）**：画布高频微调走 `ctx.llm` + 插件自管 `deckSessionId` / 上下文压缩 / 单飞锁 / `AbortController` / Diff Review（快、可控、不污染文稿）；重度跨文件创作走 DSH 原生 `uiWorkspace` + Host Tools + 防归档/防写锁冲突守卫（无缝联动主对话）。
- **ADR-004（判别联合 `ppt-deck.1` + 归一化层）**：用 12 版式判别联合彻底消灭原型 `stagesFunnel` 与底座 `stages` 冲突，零改动兼容底座模板 `talk: string` 与 `theme.style`。
- **ADR-005（前端实时校验 + 后端 `validate_deck.py` 权威门禁）**：前端 `<16ms` 实时反馈 WCAG/APCA/字数/5×5，导出与入库前由引擎实跑 `build_deck.py` + `validate_deck.py` 裁决，并用共享 golden fixtures 回归一致性。
- **ADR-006（16:9 矢量 PDF 零依赖默认路径）**：默认通过纯净 HTML `@page { size: 1280px 720px; margin: 0; }` 浏览器原生打印输出 16:9 矢量 PDF，检测到本机 Playwright/Chromium 时自动升级为后端直出 `.pdf` 流。

---

## 7. 建仓迁移与回滚方案（Migration & Rollback Plan）

### 7.1 零损建仓与迁移（Gate 批准后执行）
1. 在 `/Users/xuekang.zhang/ZENK/project/dsh-ppt-studio` 初始化干净 Git 仓（`main` 分支）。
2. 只读复制 `dsh-ppt- workbench/docs/ui-spec-v1.md`、UI Handoff 报告及本架构定稿至 `docs/`；迁入原型已终审的 Liquid Glass UI 组件层至 `web/`，剥离 mock 数据源并接入 `packages/contracts` 与同源 `/ppt-studio/api/v1/*`。
3. 初始化 `engine/.venv` 锁定 Python 依赖；在验收通过前**绝不删改** `/Users/xuekang.zhang/ZENK/project/dsh-ppt- workbench` 与 `/Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio`。

### 7.2 故障回滚策略
- **DSH 插件回滚（RTO < 1 min）**：通过 `dsh plugin --profile web remove dsh-ppt-studio` 或回切上一个 release tag 重新 `add`，Cordis 自动清理路由、Slot、Skill 与 Tools，并对 Python 边车发送 `SIGTERM` 零残留退出；宿主 DSH 其他插件零影响。
- **数据库回滚（RTO < 2 min）**：SQLite 仅做向前兼容追加迁移，升级前自动备份 `workbench.db.bak.<ts>`；异常时停止插件并原子 `mv` 恢复。
- **文件落盘与 WebGL2 降级（RTO = 0s）**：所有 Blob 写入 `tmp/<uuid>` 后 `rename` 原子替换；`@ui-sdk/*` Beta 出现 WebGL2 异常时 `GlassCapabilityProvider` 自动（或经 `?glass=css`）即时切回 CSS 玻璃层。

---

## 8. 下游研发里程碑（待主人 Gate 批准后交接研发小伙小C）

1. **M1 — 仓库、DSH 清单与共享契约**：建仓 `dsh-ppt-studio`、完成 `package.json` / `cordis.patch.yml`、`packages/contracts`（`deck/bridge/session/api/normalize` + Vitest 契约单测）、`THIRD_PARTY_NOTICES.md`、`scripts/check-licenses.mjs`。
2. **M2 — Python FastAPI 确定性引擎边车**：实现 `engine/`（独立 `.venv` + `X-DSH-Internal-Secret` + `StudioAdapter` 直调 8 个底座脚本 + ZIP 炸弹防护 + pytest 全量测试）。
3. **M3 — DSH Host 插件与双轨 Agent 会话层**：实现 `host/`（`connection.requestRejection`、`webServer`、边车托管、`skills/tools` 注册、SQLite WAL、轨道 A `LlmSessionManager` + 轨道 B 原生会话守卫 + SSE 断线恢复 + Node 集成测试）。
4. **M4 — Client 壳层、Web 工程化接入与全链路验收**：实现 `client/`（React 18 Slot + 同源 iframe）、迁入 `web/` 接通真实 API/SSE、`GlassCapabilityProvider` 降级守卫、AC-01~AC-20 Playwright E2E 与真实 DSH `web` Profile 实机挂载联调，提测交由 **测试小妹小Q** 做破坏性验证。

---

## 9. v1.1.1 契约勘误与裁决附录（Contract Errata · Locked）

> 本节为针对 M1 契约落地审计的正式架构裁决，与正文并入构成唯一权威真源（当示意图与本节/Zod Schema 存在差异时，一律以本节及 Zod Schema 为准）。

### 9.1 `normalizeDeckInput()` 与 `ppt-deck.1` 共享校验裁决
1. **主题 Token 补全优先级**：
   - `theme.paper`：显式 `theme.paper` > `theme.customTokens.paper`（`style === 'custom'`）> 6 套内置主题默认 `paper`（`swiss:#fafaf8` / `magazine:#f6f2ea` / `minimal:#ffffff` / `pitch-dark:#0b1220` / `academic:#fcfbf7` / `bento-warm:#f7f4ef`）。
   - `theme.accent`：显式 `theme.accent` > `theme.customTokens.accent` > 对应主题 `gallery.json` 默认 `accent`。
   - `theme.style` 与 `theme.family`：仅提供其一时互相镜像；**同时提供且不等时直接拒绝**（`INVALID_PAYLOAD`）。
2. **图表块级 `values` 与别名冲突规则**：
   - 仅当 `series` 缺失且存在非空 `values: number[]`（如 `climate-research-report.json`）时，归一化为 `series: [{ name: (typeof block.seriesName === 'string' && block.seriesName.trim()) ? block.seriesName.trim() : '数值', data: block.values }]`（对齐 `build_deck.py` L199），并删除顶层 `values`/`seriesName`。
   - 若同一对象同时存在冲突别名（图表块同时含 `series` 与 `values`、单条 series 同时含 `data` 与 `values`、漏斗页同时含 `stages` 与 `stagesFunnel`），**严格拒绝**，严禁静默覆盖。
3. **`schemaVersion` 缺省与拒绝**：
   - `schemaVersion === undefined`（如 `examples/slides.json`）允许归一化补全为 `'ppt-deck.1'`；显式提供任何非 `'ppt-deck.1'` 值（含空串、`'ppt-deck.2'`）**严格拒绝**。
4. **纳入 `packages/contracts` 共享校验的 5 条底座硬规则**（对齐 `build_deck.py` L132–365 & L599）：
   - **Raster 内嵌图**：`image.src` 与 `cycle-ring.centerImage.src` 必须匹配 `/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/`。
   - **ID 唯一性**：同一文稿 `slides[].id` 唯一；同一 `blocks[]` 或 `rightBlocks[]` 内 `block.id` 唯一且非空。
   - **非空可编辑区**：`block.title`、`text.text`、`swimlane.lanes[].role` / `task`、`swimlane.return.label` 均须 `trim().length >= 1`。
   - **泳道合法回链**：存在 `swimlane.return` 时须满足整型且 `0 <= return.to < return.from < lanes.length`。
   - **四步环形图**：`cycle-ring` 且 `centerDiagram === 'four-step'` 时禁止含 `centerImage`，且 `stages` 须包含 `'01'`、`'02'`、`'03'`、`'04'`。
5. **外部资源 ID 与文稿内部 ID 长度分离**：
   - `^[a-zA-Z0-9_-]{8,64}$` **仅用于外部资源与存储实体 ID**（`deckId`、`masterId`、`exportId`、`turnId`、`sessionId`）。
   - **文稿内部 ID**（`slide.id`、`block.id`）保留 `cover`、`s1`、`review` 等历史短 ID，锁定规则为 `1..64` 字符且匹配 `/^[a-zA-Z0-9._:-]+$/`（禁止空白、路径分隔符与 `..`）。

### 9.2 协议、幂等键与 HTTP 状态码精确裁决
1. **冲突字段统一裁决**：
   - `dsh-ppt:open-chat-session` 锁定 `{ deckId, mode: 'resume-bound' | 'start-new', boundSessionId?, draftPrompt? }`（`mode === 'resume-bound'` 必填 `boundSessionId`）。
   - SSE `completed` 锁定 `{ event: 'completed', id, data: { turn: AgentTurn } }`。
   - SSE `deck.external-updated` 锁定 `{ event: 'deck.external-updated', id, data: { deckId, version, source: 'dsh-chat' | 'tool' } }`。
   - `POST /ppt-studio/api/v1/decks/{id}/agent/turns` 的 `202 Accepted` 响应体锁定为 `{ sessionId, turnId, status: 'running', streamUrl }`。
2. **`Idempotency-Key: <uuid-v4>` 强制与可选边界**：
   - **强制要求（缺失返 `400 INVALID_PAYLOAD`）**：`POST /decks`、`POST /masters/pptx`、`POST /decks/{id}/agent/turns`、`POST /decks/{id}/exports`、`POST /decks/{id}/autofix`、`POST /launchpad/wish-outline`。
   - **可选（传入则生效，缺省放行）**：无状态计算 `POST`（`/validate`、`/launchpad/parse-markdown`、`/launchpad/analyze-html`）与天然幂等操作（`/cancel`、`/decision`、`PUT`、`DELETE`）。
3. **鉴权与上传状态码精确映射**：
   - `ctx.connection.requestRejection()` 返回 `401` → `401 UNAUTHORIZED`；返回 `403` → `403 ORIGIN_FORBIDDEN`；`connection` 服务缺失（Fail-Closed）或 `sec-fetch-site` 跨站写请求 → `403 ORIGIN_FORBIDDEN`。
   - 上传文件错误精确一一映射：`415 UNSUPPORTED_FILE_TYPE`、`413 FILE_TOO_LARGE`、`400 INVALID_ARCHIVE_ZIPBOMB`。

### 9.3 `ApiErrorEnvelope` 锁定与 M2/M3 OpenAPI 分阶段锁定归属
1. **`ApiErrorEnvelope` 现于 M1 锁定**（落入 `packages/contracts/src/api.schema.ts`）：
   ```ts
   export const ApiErrorCodeSchema = z.enum([
     'UNAUTHORIZED', 'ORIGIN_FORBIDDEN', 'RATE_LIMITED', 'INVALID_PAYLOAD',
     'DECK_NOT_FOUND', 'DECK_VERSION_CONFLICT', 'AGENT_SESSION_BUSY',
     'VALIDATION_GATE_BLOCKED', 'PPTX_MASTER_UNBOUND',
     'UNSUPPORTED_FILE_TYPE', 'FILE_TOO_LARGE', 'INVALID_ARCHIVE_ZIPBOMB',
     'AGENT_JOB_CANCELLED', 'LLM_UNAVAILABLE', 'AGENT_UPSTREAM_TIMEOUT',
     'ENGINE_SIDECAR_UNAVAILABLE', 'STUDIO_SCRIPT_FAILED',
     'PDF_ENGINE_UNAVAILABLE', 'INTERNAL_ERROR',
   ]);
   export const ApiErrorDetailsSchema = z.record(z.string(), z.unknown());
   export const ApiErrorEnvelopeSchema = z.object({
     error: z.object({
       code: ApiErrorCodeSchema,
       message: z.string().min(1),
       retryable: z.boolean(),
       requestId: z.string().min(1), // Host 复用 X-Request-Id 或生成 UUIDv4 并回写响应头
       details: ApiErrorDetailsSchema.optional(),
     }),
   });
   ```
2. **分阶段契约锁定分工**：
   - **M1（当前）**：锁定 `deck.schema.ts`、`bridge.schema.ts`、`session.schema.ts`、`ApiErrorEnvelope` 及共享值对象 DTO，不预先捏造未实现内部接口字段。
   - **M2（Python Engine）**：由研发实现 Pydantic v2 模型并产出 `engine/openapi-internal.json` 锁定 `/internal/v1/*` Engine Wire，提交前发技术leader小T 复核。
   - **M3（DSH Host）**：由研发随真实 `/ppt-studio/api/v1/*` 路由补全 `packages/contracts/src/api.schema.ts` 端到端 DTO 并交付版本化 `docs/openapi-v1.yaml`，经技术leader小T 复核锁定后供 M4 前端消费。

### 9.4 v1.1.2 轨道 A `llmSessionId` 有界派生与会话连续性裁决（M3 前锁定）
1. **有界、无冲突确定性派生函数 `deriveLlmSessionId(deckId)`**（输入须先满足 `^[a-zA-Z0-9_-]{8,64}$`，输出恒满足 `^[a-zA-Z0-9_-]{8,64}$`）：
   - **`deckId.length <= 51`（8–51 字符）**：保留原可读派生 `dsh-ppt-deck-${deckId}`（总长 `21..64` 字符，兼容 UUIDv4 与所有短 ID）。
   - **`deckId.length >= 52`（52–64 字符）**：使用独立域隔离前缀 + 全量 UTF-8 SHA-256 前 32 位小写十六进制（128-bit 摘要）：
     `dsh-ppt-dkh-${sha256HexLower(deckId).slice(0, 32)}`（固定 `44` 字符，匹配 `^dsh-ppt-dkh-[0-9a-f]{32}$`）。
   - **零冲突保证**：`dsh-ppt-deck-` 与 `dsh-ppt-dkh-` 前缀互斥，短路径与长路径永不碰撞；长路径对完整 `deckId` 做 SHA-256 哈希，同前 51 字符不同尾部的 ID 零截断冲突。
2. **持久化复用与上游连续性规则**：
   - 运行时解析始终遵循 **DB-First**：按 `deck_id` 查询 `agent_sessions.session_id`；若记录存在且满足 `^[a-zA-Z0-9_-]{8,64}$`，**直接复用原 `session_id`**，绝不因未来策略调整破坏上游网关（如 `x-opencode-session`）连续性与 Prompt Cache。
   - 若仅在历史开发库遇到超长/非法 `session_id` 脏记录，在同一 SQLite 事务中更新为 `deriveLlmSessionId(deckId)`（`agent_turns.session_id` 已配置 `ON UPDATE CASCADE` 同步级联更新，或插入新会话→更新 turns→删除旧会话），保留 `rolling_summary` 与 `agent_turns` 上下文供新上游会话平滑续接。
   - 平台内部新建 `deckId` 默认生成 UUIDv4（36 字符，落入 8–51 短路径）；外部导入的 52–64 字符 `deckId` 自动走 `dsh-ppt-dkh-` 哈希路径。
3. **边界验收预期（51 / 52 / 64）**：
   - `length === 51`：输出 `dsh-ppt-deck-<51位deckId>`，长度 `=== 64`，匹配 `^[a-zA-Z0-9_-]{8,64}$`。
   - `length === 52`：输出 `dsh-ppt-dkh-<32位小写hex>`，长度 `=== 44`，与同 51 位前缀的其他 52 位 ID 输出不同且稳定可复现。
   - `length === 64`：输出 `dsh-ppt-dkh-<32位小写hex>`，长度 `=== 44`，与同前缀 51/52/64 位 ID 均互不冲突；重复调用幂等。

### 9.5 v1.1.3 M2 内部 Engine Wire、软拦截分工与 Markdown/讲稿修复裁决
1. **Engine 鉴权与启动握手**：
   - 统一锁定请求头 **`X-DSH-Internal-Secret`**（§1.1 示意图已勘误同步）与环境变量 **`DSH_INTERNAL_SECRET`**（256-bit / 64 位小写 hex），使用 `hmac.compare_digest` 常量时间比对，**含 `GET /internal/v1/health` 在内全端点强制鉴权**（失败返 `401 UNAUTHORIZED`）。
   - Engine 固定绑定 `127.0.0.1:0`；常规/访问日志全部写 `stderr`，就绪后向 `stdout` 输出单行 JSON 并 flush：`{"event":"ready","host":"127.0.0.1","port":<int>,"pid":<int>,"protocol":"dsh-ppt-engine.1"}`。Host 托管器解析该行后再带密钥调 `GET /internal/v1/health` 完成握手（超时 `10s`）。
2. **`/internal/v1/*` 内部端点清单（10 组）与软拦截分工**：
   - 锁定端点：`GET /health`、`GET /gallery`、`GET /gallery/{templateId}`、`POST /validate`、`POST /patch-and-validate`、`POST /parse-markdown`、`POST /analyze-html`、`POST /build`、`POST /pptx/analyze`、`POST /pptx/fill`、`POST /autofix`（纯数据/multipart/产物流，不依赖磁盘绝对路径）。
   - **命名统一**：请求豁免字段统一为 `acknowledgeWarnings: bool = false`（与外部 `/exports` 同名，不使用 `acknowledgeRisk` 别名）。
   - **Engine vs Host 分工**：
     - **不可跳过硬红线（始终拒绝 `400/422`）**：Schema 非法、ZIP 炸弹/XXE/非法格式、未绑定 PPTX 母版（`PPTX_MASTER_UNBOUND`）、脚本渲染异常（`STUDIO_SCRIPT_FAILED`）。
     - **软拦截可豁免范围（仅 `acknowledgeWarnings=true` 放行，响应仍附完整 `validationSummary`）**：对比度不足、单页字数 > 160、表格 > 5×5、`speakerNotes` 缺项；`acknowledgeWarnings=false` 且存在 Error 时 Engine 直接返 `422 VALIDATION_GATE_BLOCKED`。
     - **Host 职责**：透传 `acknowledgeWarnings`、审计落库 `exports.acknowledged_risk`、处理 `Idempotency-Key` 与 Blob 原子存储；`json` 导出先调 `/internal/v1/validate` 套用同等软拦截策略。
3. **Markdown 4 组合适配、受限 `/autofix` Repair DTO 与 PDF 阶段**：
   - **Markdown 4 组合**（`splitBy: "h2" | "hr"` × `sinkLongTextToNotes: true | false`）：在 M2 `StudioAdapter` 实现确定性适配而不改写底座脚本——`h2+true` 直调 `parse_markdown`；`hr` 先按代码块外 `^\s*---\s*$` 切段提升节标题后复用底座解析；`sink=false` 保留完整正文不截断下沉并交由校验器实时标色告警；4 组合全入 M2 pytest 验收。
   - **受限 Repair DTO（`POST /internal/v1/autofix`）**：仅该端点允许 `slides[].speakerNotes` 缺失/空白（当 `"notes"` 在 `scopes` 内），主 `DeckDocument` 契约绝不放宽。确定性修复规则：`contrast` 用底座同源 WCAG+APCA 算法按明暗底色校准至安全色；`notes` 仅补缺失项绝不覆盖已有内容（`purpose` 模板化生成、`talk` 从页内结构化内容提取 1–3 条或兜底句、`transition` 衔接下一页标题或末页收尾句）。修复后强制过严格 `DeckDocument` + `validate_deck.py` 全量复验再返回。
   - **16:9 PDF 阶段（ADR-006）**：M2–M4（v1）默认走零依赖客户端纯净 HTML `@media print` 矢量打印，`GET /internal/v1/health` 预留 `pdfEngine: "client-print" | "chromium"`（v1 固定返回 `"client-print"`）；可选服务端 Chromium 直出 `.pdf` 归入 Post-M4 迭代，不阻塞 v1。

### 9.6 v1.1.4 严格 Schema 与软拦截边界 DTO 矩阵及 `multipart/mixed` 产物流编码锁定
1. **双层 DTO 明确切分（不回改破坏 M1 `DeckDocument`）**：
   - **`DeckDocument`（M1 严格规范 Schema）**：保持 `speakerNotes.purpose/talk` 必填及 `scorecard` ≤ 5×5（`options 1..4`、`rows 1..5`）不变；用于规范态产出（`GET /gallery/{id}`、`parse-markdown` 默认严格输出、`/autofix` 含 `notes` 时的严格输出复验、`ppt_deck_register` 规范态）。
   - **`DraftDeckDocument`（受限编辑/门禁边界 DTO，统一取代孤立 Repair DTO）**：保留全部结构与安全硬校验（`schemaVersion`、12 版式、唯一 ID、raster 内嵌图、泳道回链、非空可编辑块、合法 `StyleOverrides` 范围等，任一违规始终 **Hard Reject `400 INVALID_PAYLOAD`**），**仅精准放宽 2 处编辑态可诊断质量项**：
     - `slides[].speakerNotes` 允许省略或字段为空（归一化为空白对象 `{ purpose: '', talk: [], transition: '' }`）；
     - `scorecard` 放宽结构上限至 `options: 1..12`、`rows: 1..20`（防 OOM 同时允许超 5×5 表格进入门禁诊断与软拦截导出）。
2. **精确接口适用矩阵与空 `transition` 诊断级别**：
   - 接收 `DraftDeckDocument` 的端点：`POST /internal/v1/validate`、`POST /internal/v1/autofix`、`POST /internal/v1/build`、`POST /internal/v1/pptx/fill`、Host `PUT /decks/{id}`、Host `POST /decks/{id}/exports`（含 `json` 格式先走 `/validate`）。
   - 软拦截可豁免项（`acknowledgeWarnings=false` 返 `422 VALIDATION_GATE_BLOCKED`，`=true` 放行并附完整 `validationSummary`）：`contrast`、`charBudget (>160)`、`tableBudget (>5×5)`、`speakerNotes` 缺项。
   - **空 `transition` 诊断级别**：对齐 `ui-spec-v1.md` §4.8 #2（已核验全部官方模板与 `examples/slides.json` 均非空），`purpose`、`talk[]`、`transition` 任一缺失/空白统一报 `ruleId: 'speakerNotes'`, `severity: 'error'`（其中 `transition` 由 Engine 在 `validate_deck.py` 结果之上确定性补充并在 `rawLogs` 标注 `[ENGINE-RULE]`，支持 `/autofix` `scope:"notes"` 一键补齐与 `acknowledgeWarnings:true` 软放行）。
   - `/autofix` 输出复验规则：若 `scopes` 包含 `"notes"`，修复后强制过 `DeckDocument` 全量复验（仅当仍含超 5×5 表时在 `DraftDeckDocument` 校验通过并在 `validationSummary` 如实保留 `tableBudget` 告警）；若仅修 `"contrast"`，保持原缺失备注不静默篡改并过 `DraftDeckDocument` + `validate_deck.py` 复验。
3. **`/internal/v1/build` 与 `/internal/v1/pptx/fill` 统一 `multipart/mixed` 成功响应编码**：
   - 所有 `200 OK` 成功响应（无论正常通过还是 `acknowledgeWarnings=true` 软放行）统一返回 `Content-Type: multipart/mixed; boundary="<boundary>"`，避免把诊断塞进 HTTP 头与 base64 体积膨胀，并在 `engine/openapi-internal.json` 显式声明：
     - **Part 1（`metadata`）**：`Content-Type: application/json; charset=utf-8`，`Content-Disposition: inline; name="metadata"`，Body 为 `{ filename, contentType, sizeBytes, sha256, acknowledgedWarnings, validationSummary, ooxmlReport? }`；
     - **Part 2（`artifact`）**：`Content-Type: text/html; charset=utf-8` 或 `application/vnd.openxmlformats-officedocument.presentationml.presentation`，`Content-Disposition: attachment; name="artifact"; filename="<ascii>"; filename*=UTF-8''<rfc5987>`，Body 为原始产物流。
   - 所有非 2xx 错误响应仍统一返回 `application/json` 的 `ApiErrorEnvelope`。

### 9.7 v1.1.5 M3 Node/SQLite 基线、Cordis 动态注入与轨道 B 边界及工作区授权裁决
1. **Host 运行时与 SQLite 基线锁定**：
   - 批准将 Host 运行时基线升级并同步锁定为 **`"node": "^22.22.2 || ^24.15.0 || >=26.0.0"`**（对齐本机 `v26.13.0` 与实机 `dsh-agent-compare`），采用 Node 内置 `node:sqlite`（`DatabaseSync`），零外部原生 C++ 编译依赖、零 ABI 冲突。
   - `host/storage/db.js` 必须做显式启动诊断：动态探测 `node:sqlite`，若遇 `ERR_UNKNOWN_BUILTIN_MODULE` 立即抛出明确运行时版本错误（提示需 Node `^22.22.2 || ^24.15.0 || >=26.0.0`），严禁静默降级或丢数据。
2. **Cordis 按能力域独立动态注入（修复 §2.2 全有或全无注入冲突）**：
   - 顶层 `export const inject = []`，改为按服务分别动态挂载与可逆清理：
     - `ctx.inject(['webServer'], ...)`：仅在 `webServer` 可用时挂载 `/ppt-studio` 前缀路由并托管 Python 边车（dispose 自动 `SIGTERM` 回收）；
     - `connection` 不作为路由注册前置依赖，而在每次请求进入 `/ppt-studio/*` 时动态调用 `ctx.get('connection')?.requestRejection({ headers: req.headers })`，服务缺失即 Fail-Closed 返 `403 ORIGIN_FORBIDDEN`；
     - `ctx.inject(['skills'], ...)` 与 `ctx.inject(['tools'], ...)` 各自独立注册与 `ctx.effect` 清理，确保无头/SDK/TUI 环境下 Skill 与 Tools 照常可用；
     - `llm` / `agentDefaultModel` / `agents` / `sessions` / `subagents` / `workspaceRegistry` 按调用经 `serviceOf(ctx, name)` 惰性获取并按 §2.2 降级。
3. **轨道 B 范围切分（原生主对话 vs 后台托管子代理）**：
   - **Track B-1（v1 M3 必做落地：原生主对话双向协作）**：
     - Workbench → 主对话：由 Client 半片响应 `dsh-ppt:open-chat-session` 调用 `ctx.uiWorkspace.openSession(boundSessionId)`（`resume-bound`）或 `ctx.uiWorkspace.startSession(undefined, { prompt: draftPrompt, whenDraftExists: 'replace' })`（`start-new`，只填草稿不私自发送）；Host 在 `GET /decks/{id}` / `PUT /decks/{id}/session-binding` 维护 `bound_dsh_session_id`，并在恢复绑定会话前通过 `native-agent-bridge.js` 执行 `workspaceRegistry?.unarchiveSession(boundDshSessionId)` 自愈。
     - 主对话 → Workbench：经 5 个 Host Tools 读写文稿并广播 SSE `deck.external-updated`。
   - **Track B-2（Post-v1 预留：后台托管子代理 `ctx.subagents.startActivation`）**：M3 **不新增**后台子代理启动/续接/取消 HTTP 路由，**不请求 `danger-full-access`**；`host/session/native-agent-bridge.js` 仅封装 `unarchiveSession` 与 `cwd` 校验守卫供 B-1 复用及未来扩展。
4. **工作区可信来源与授权边界（HTTP 与 Host Tools 均 Fail-Closed）**：
   - **HTTP 路由**：严禁信任任意客户端伪造 Header 作为权限依据；工作区来源于宿主可信上下文（优先 `workspaceRegistry`/宿主活跃可访问工作区，次选插件配置 `defaultWorkspace` 规范化 `realpath`，最后单机兜底宿主 `process.cwd()`）。若请求携带工作区筛选参数，必须验证其属于当前宿主可访问工作区集合（已登记的历史 `cwd` 不等同授权），否则返 `403 ORIGIN_FORBIDDEN`；跨工作区访问 `deckId`/`masterId` 统一返 `404 DECK_NOT_FOUND`。
   - **Host Tools（`exec.agent.session.header.cwd`）**：唯一工作区来源为 DSH 运行时注入的 `exec?.agent?.session?.header?.cwd`（经 `realpathSync` 规范化并校验为存在的绝对目录，若有宿主策略接口一并校验可访问性）；**缺值、非法路径或目录不存在时所有 5 个工具一律 Fail-Closed 抛错（`E_WORKSPACE_UNAVAILABLE`），绝不静默回退 `process.cwd()` 或跨区读写**。`ppt_deck_register` 的 `path` 参数除须为绝对路径外，必须断言 `realpath(path)` 严格位于可信 `cwd` 目录树内（防 Host Tool 绕过沙箱越权读敏感文件）。

### 9.8 v1.1.6 文稿级外部更新 SSE 端点锁定（Track B-1 无 Turn 文稿实时推送）
1. **新增锁定路由**：`GET /ppt-studio/api/v1/decks/{id}/events`（`text/event-stream`），同步写入 M3 `docs/openapi-v1.yaml`：
   - **承载范围**：仅承载 `deck.external-updated`（格式严格沿用 §4.2：`event: deck.external-updated`、`id: <eventId>`、`data: { deckId, version, source: 'dsh-chat' | 'tool' }`）与保活注释心跳（`: keepalive`）。
   - **鉴权与隔离**：沿用 `ctx.connection.requestRejection()`（Fail-Closed `403`）与可信工作区归属校验；非法 `id` 返 `400 INVALID_PAYLOAD`，文稿不存在、已软删或跨工作区一律返 `404 DECK_NOT_FOUND`（JSON `ApiErrorEnvelope`）。
2. **新订阅初始游标与 `Last-Event-ID` 重放语义**：
   - **首次新订阅（无 `Last-Event-ID`）**：从**当前最新游标（tail / live-only）**开始订阅，**不重放历史事件**（客户端已通过 `GET /decks/{id}` 获取当前版本，避免首开误弹外部更新提示）。
   - **断线重连（带 `Last-Event-ID`）**：严格按单调游标重放 `seq > lastSeq` 的缓冲事件后转实时推送；若合法同文稿游标已早于环形缓冲窗口且存在更新外部版本，补发最新一条 `deck.external-updated` 兜底追平；若 `Last-Event-ID` 非法或不属于当前 `deckId`，忽略并按 tail 续听。
3. **与 Turn 流（`/agent/turns/{turnId}/events`）的共存与去重语义**：
   - `GET /ppt-studio/api/v1/decks/{id}/events` 为 M4 前端接收 `deck.external-updated` 的常驻权威通道（覆盖从未发起轨道 A Turn 的文稿）；
   - 允许 Turn 流保留现有透传/重放行为（零破坏 M3 已过测试），但**同一次外部写入在文稿流与 Turn 流必须发射完全相同的确定性 `event.id` 与单调递增 `data.version`**；
   - M4 前端消费端按 `seenEventIds` 去重，并忽略 `data.version <= currentDeckVersion` 的已同步事件，保证双流并发期间零重复提示、零版本回退。

### 9.9 v1.1.7 M3 Host OpenAPI 复核锁定与 M4 接线边界
1. **3 项 M4 接线 Blocking 修正（修完即锁死 `docs/openapi-v1.yaml`）**：
   - **`POST /decks/{id}/autofix`**：`AutofixResponse` 必须返回持久化后的 `version: DeckVersion` 并回写 `ETag` 响应头（支持可选 `If-Match`），防止修复写库后下次 `PUT /decks/{id}` 触发 `409 DECK_VERSION_CONFLICT`。
   - **`POST /launchpad/wish-outline`（`WishRequest`）**：`deckId` 改为可选（缺省用临时 `dsh-ppt-wish-<uuid>` 会话 ID，不要求先建文稿），并补齐可选 `audience`、`targetSlides (4..12)`、`style (BuiltinStyleId)` 字段以对齐 `ui-spec-v1.md` §4.1 / AC-05。
   - **`POST /decks`（`CreateDeckRequest`）**：`deck` 改为 `DraftDeckDocument`（仍执行全部结构与安全硬校验），保证经软拦截导出的带质量告警 `slides.json` 可完整往返导入并展示实时门禁（AC-11 + AC-16）。
2. **确认放行口径**：
   - **实机 HTTP 工作区回退**：确认当前已装 DSH 宿主无逐请求可信活跃 `cwd` 接口，且 `workspaceRegistry.list()` 仅为历史登记簿不可作授权集；锁定生产 HTTP 走 `defaultWorkspace`（`realpath`）→ `process.cwd()`，无授权集合时拒绝越权 `workspace` 查询参数（`403`）。
   - **首次 `GET /decks/{id}` 与文稿 SSE 对账**：锁定为 M4 必测验收情景（EventSource `open` 后二次 `GET` 对账、`seenEventIds` + `version` 单调前进、低版本迟到响应不覆盖、本地未保存编辑走冲突提示）。
   - **`zod@3.25.76`（`GHSA-mrhx-c7xc-m3w5`）**：受限于既有硬字节与页数边界，v1 保留不跨大版本升级，在提测说明中登记为已知低影响风险项。

### 9.10 v1.1.8 M4 构建期依赖许可精确豁免裁决（生产白名单零放宽）
1. **生产/运行时白名单保持零放宽**：所有非 `dev` 依赖（`dependencies` / 运行时安装树 / `npm pack` 发布包 / `dist/` 打包产物）继续严格仅放行 `MIT / Apache-2.0 / BSD-2-Clause / BSD-3-Clause / ISC`，绝不将 `CC-BY-4.0`、`BlueOak-1.0.0` 或 `MPL-2.0` 加入全局或生产白名单。
2. **批准限定「构建期精确四元组豁免」**：针对主人已拍板的 Vite 6 + Tailwind CSS v4 必然传递构建工具依赖，仅在 `scripts/check-licenses.mjs` 中按 `(name, exactVersion, exactSpdx, dev === true)` 精确放行以下 14 条（须逐一显式枚举包名，禁止通配）：
   - `caniuse-lite@1.0.30001832`（`CC-BY-4.0`，`dev: true`）
   - `graceful-fs@4.2.12`（`BlueOak-1.0.0`，`dev: true`）
   - `lightningcss@1.33.0` 及显式列举的 11 个同版平台变体包（`MPL-2.0`，`dev: true`）
3. **4 项强制配套门禁（缺一不可）**：
   - **`THIRD_PARTY_NOTICES.md` 分区声明**：明确区分「运行时随包分发依赖（MIT / Apache-2.0）」与「仅构建期工具链依赖（Build-Time Only，不随产物分发）」。
   - **生产安装与打包产物零渗漏核验**：自动化核对 `npm install --omit=dev` 与 `npm pack` 归档及 `dist/` 产物均不含上述 14 个构建包及其源码/运行时模块引用。
   - **CI 负向反例单测**：覆盖 4 类必拒反例并断言 `exit 1`——① 豁免包缺失 `dev: true`；② 豁免包版本漂移；③ 豁免包 SPDX 漂移或新增未登记非白名单开发依赖；④ 发布包/生产依赖树渗入构建期豁免包。
   - **治理透明登记**：无需另起外部审批阻塞 M4 提测，但须在交付与提测报告中将此 14 条构建期豁免连同 `zod@3.25.76` 一并显式列示供主人与 QA 备查。

### 9.11 v1.1.9 官方 Liquid Glass 离屏 WebGL2 上下文丢失观测裁决
1. **批准受限 Realm 内观测包装**：鉴于官方 Liquid Glass UI（37 个只读文件）内部创建未挂载 DOM 的离屏 `HTMLCanvasElement` 且不暴露 loss 回调（导致 `webglcontextlost` 无法冒泡至 `document`），批准在工作台 **iframe 自身 JS Realm 内、官方 37 个文件之外**，于组件挂载前对 `HTMLCanvasElement.prototype.getContext` 施加幂等、可逆的纯观测包装；官方 37 个文件须继续保持 `37/37` 逐字节一致，严禁触碰 `window.parent` 宿主 Realm。
2. **6 条强制护栏**：
   - 仅在 `contextId === 'webgl2'` 且原 `getContext.apply(this, args)` 返回非 `null` 上下文时订阅；其他上下文类型与异常/返回值原样透传；
   - 使用 `WeakSet<HTMLCanvasElement>` 保证单 canvas 仅订阅一次且零内存泄漏；
   - 启动能力探测画布经独立 `WeakSet`/标记排除计数；
   - 纯旁路观测（不阻断传播、不干扰 `@ui-sdk` 自身处理）：受跟踪画布 `webglcontextlost` 使连续计数 `+1`，`webglcontextrestored` 归零，连续 `>= 2` 立即触发 `GlassCapabilityProvider` 切至 `css-fallback`；
   - Symbol 防重复包装；卸载或进入 `css-fallback` 时经 `AbortController.abort()` 清理全部监听器并将 `HTMLCanvasElement.prototype.getContext` 精确还原为原始引用。
3. **锁定验收点**：真实官方离屏上下文 1 次 loss 不退（restore 归零）、连续 2 次 loss 按规则切 `css-fallback`、降级态真实导出通过、卸载/降级后原型与监听器完全还原、宿主 `window.parent` 不受影响。

### 9.12 v1.1.10 许愿大纲数字证据校验边界与 `gapData` 提示约束裁决
1. **数字证据检查（Fabricated-Number Guard）精确修复边界**：
   - 仅排除可明确识别为 **H2 章节行首连续递增结构序号** 的前缀（如一组按步长 `+1` 从 `1`/`01` 起递增、至少 2 个 H2 的 `## 01.` / `## 02.` / `## 03.` 或 `## 01 · ` 等行首结构编号），剥离该序号前缀后再执行数字来源比对。
   - **严格保留全部业务数值证据校验**：标题主体与正文中的百分比、年份、金额、数量、版本号及非顺序孤立数字（如 `## 300% 增长`、`80%`）无来源继续拒绝、有来源正常通过。必配 3 组配对回归（有序 H2 无业务数通过 / 无来源 `80%` 拒绝 / 有来源 `80%` 通过）。
2. **`gapData` 契约、系统提示与 AC-05 一致性**：
   - 保持公开 `WishResponseSchema`（`docs/openapi-v1.yaml` 不破坏）允许 `gapData` 数组；同时保留私有 `WishPlan` `gapData.min(1)` 以严守 AC-05（宽泛需求必呈缺口、绝不编造数字）。
   - 在 `wish-outline` 系统提示词中显式声明要求 `gapData` 至少返回 1 条 `{ field, question }`（消除提示词与私有 `WishPlan` 的隐性冲突）；后续真实模型验收夹具须采用明确存在数据缺口的宽泛合成需求，移除诱导 `gapData: []` 的冲突措辞。
3. **最小脱敏归因诊断**：允许在 `wish-outline` 降级分支输出脱敏结构化诊断（仅含 `requestId`、SSE/DSH 结束类型与错误码、可见文本字节数、拒绝阶段枚举 `sse_error | json_parse | plan_schema | number_guard | python_parse | slide_count_mismatch`、`gapDataLength` 与是否 fallback，不落盘正文或凭证），先以离线合成夹具全覆盖验真；不经主人另行授权不追加付费模型调用。

### 9.13 v1.1.11 模型 JSON 输出约束、有界提取与零正文解析诊断裁决
1. **DSH 原生结构化输出（Feature-Detected Opt-In）**：当前 DSH `0.2.2-rc.1` 未提供跨提供方统一 `responseFormat` 契约，禁止向 `call.stream()` 透传未文档化私有参数；仅当 DSH 正式通过官方能力元数据/API 暴露结构化 JSON 输出时，才按特性探测自动启用 `json_object` / `json_schema` 模式。
2. **无原生结构化输出时的纯 JSON 提示强化与有界提取（零语法修复）**：
   - **提示强化**：`wish-outline` 与内联 `agent-patch` 系统提示显式约束「只输出单个合法 JSON 对象，首字符 `{`、末字符 `}`，禁代码围栏、前后说明文字与注释，字符串内换行必须转义为 `\\n`」并附无业务数字的极简结构示例；`wish-outline` `maxTokens` 可按需放宽至 `1600` 防中文长纲截断。
   - **有界提取器（`extractBoundedJsonObject`，总输入上限 `32 KiB`）**：① 优先 `JSON.parse(trimmed)`；② 次选提取唯一 ` ```[json]...``` ` 围栏块（多块冲突直接拒绝）；③ 末选经字符串/转义感知的括号平衡扫描器提取文本中**唯一**顶层 `{...}` 对象（0 个或多个顶层对象均拒绝）。**严禁做任何非法 JSON 语法自动修补**（不补闭合括号、不去尾逗号、不改单引号），半截截断 JSON 仍必拒。
   - **既有强门禁纹丝不动**：提取结果仍强制通过严格 `WishPlan`（`gapData.min(1)`、`additionalProperties: false`）、v1.1.10 业务数字证据检查、真实 Python 解析与页数核对；公开 `docs/openapi-v1.yaml` 零变更。
3. **零正文解析诊断细分**：`rejectStage === 'json_parse'` 时仅追加脱敏结构字段：`parseErrorKind`（`empty | no_json_object | multiple_json_objects | unclosed_json | invalid_json_syntax | non_object_root`）、`parseErrorOffset`（`number | null`）、`hadFence`（`boolean`）、`leadingNonWsChars`（`number`）、`trailingNonWsChars`（`number`），严禁记录任何正文片段。补齐对应 7 组离线合成回归；维持纪律，未经主人另行授权不再发付费请求。

### 9.14 v1.1.12 许愿大纲结构化页数组与脱敏页数归因诊断裁决
1. **结构化页数组 → 确定性规范 Markdown 编译（消除自由 Markdown 拆页歧义）**：
   - 将内部私有 `WishPlan` 收敛为唯一结构化契约（公开 `WishResponseSchema` 与双 OpenAPI 零变更）：`{ title, subtitle?, sections: Array<{ heading, bullets: string[] (1..6) }>, gapData: Array<{ field, question }> (min 1) }`（`.strict()`）。
   - 向模型传入 `<deck_data>` 时同时显式给出 `targetSlides` 与 **`sectionCount: targetSlides - 1`**；系统提示写明 `title` 对应第 1 页封面，`sections` 数组长度必须严格等于 `sectionCount`，`heading` 与 `bullets` 均为纯单行文本（禁止含 `#` 标题符、代码围栏或内嵌换行）。
   - **严禁静默补页或截页**：`sections.length !== targetSlides - 1` 直接在 `slide_count_mismatch` 拒绝；校验通过后经确定性编译器生成严格 `1` 个 `# title` + 恰好 `targetSlides - 1` 个 `## heading` + `- bullet` 的规范 Markdown（零 `###`、零空节），随后执行完整 v1.1.10 业务数字证据校验与真实 Python `/parse-markdown` 解析，并继续断言 `outline.deck.slides.length === targetSlides`。
2. **脱敏页数归因诊断（零正文/零 PII）**：
   - 允许在 `WishDiagnostic` 中仅追加 3 个纯整数字段：`targetSlides: number`、`modelSectionCount: number | null`、`parsedSlideCount: number | null`（严禁落盘正文或标题文本）。
3. **验证与费用纪律**：离线合成回归须覆盖 `sections.length === targetSlides - 1` 通过、`targetSlides` / `targetSlides - 2` 拒绝并记录计数、内嵌 `###`/换行防误拆页、有序章节号通过与无来源业务数字拒绝；未经主人另行授权不发起付费调用。
