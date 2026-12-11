# DSH PPT Workbench M1 验收报告

目标工作区为 `/Users/xuekang.zhang/ZENK/project/dsh-ppt-studio`。开工时目录为空，`git status --short --branch` 返回 `fatal: not a git repository (or any of the parent directories): .git`。执行 `git init --initial-branch=main` 后完成本地实现。结束时 `git status` 显示 `## No commits yet on main`，索引与 remote 列表为空。

## 变更文件

| 路径 | 交付 |
| --- | --- |
| `.gitignore`、`LICENSE`、`icon.svg` | 忽略本地产物、MIT 许可和清单引用的插件图标 |
| `package.json`、`package-lock.json`、`cordis.patch.yml` | DSH 双半片清单、npm 锁文件、`ppt-studio` Cordis 挂载补丁 |
| `biome.json`、`tsconfig.json`、`packages/contracts/package.json`、`packages/contracts/tsconfig.build.json` | 严格 TypeScript、Biome lint、共享契约 workspace 与 ESM／声明文件构建 |
| `docs/architecture-v1.md`、`docs/ui-spec-v1.md`、`docs/m1-verification.md` | 原样复制的锁定文档与本报告 |
| `packages/contracts/src/deck.schema.ts`、`identifiers.schema.ts`、`normalize.ts` | 12 版式、4 组合块、主题和双层备注、共享硬规则、内部／外部 ID 与旧字段兼容导入 |
| `packages/contracts/src/bridge.schema.ts`、`session.schema.ts`、`api.schema.ts`、`index.ts` | 双向消息、Session/Turn/SSE、共享 HTTP 值对象、202/ErrorEnvelope 与公开 ESM 入口 |
| `packages/contracts/test/api.test.ts`、`bridge.test.ts`、`deck.test.ts`、`fixtures.ts`、`hard-rules.test.ts`、`normalize.test.ts`、`session.test.ts` | Vitest 契约回归及测试夹具 |
| `THIRD_PARTY_NOTICES.md`、`scripts/check-licenses.mjs`、`scripts/verify-base-decks.mjs` | 第三方声明、许可门禁与底座原文件回归命令 |

契约按架构 v1.1.2 §9.1–9.3 校验图片、唯一 ID、非空可编辑区、泳道回链和四步环。重复别名与显式未知版本报错。Bridge 涵盖两个方向各三种消息，恢复绑定会话要求 `boundSessionId`。SSE 涵盖六个事件，已验证 `completed.data.turn` 与 `deck.external-updated.data.version`。HTTP 契约覆盖六条必带 UUID-v4 幂等键的 POST、其余写操作的可选键、保存版本、202 `status: running` 和附 `requestId` 的 19 种错误码。

## 本地验证记录

主环境为 Node `v26.13.0` 和 npm `11.20.0`。以下命令均退出 `0`。

| 命令 | 实际输出 |
| --- | --- |
| `npm ci --no-audit --no-fund` | `added 60 packages in 2s`。npm 对 esbuild 与 fsevents 的 install scripts 提示尚未配置 `allowScripts`，后续构建及测试均通过。 |
| `npm run typecheck` | `tsc --noEmit -p tsconfig.json`，无诊断输出。 |
| `npm run lint` | `biome lint --error-on-warnings .`，`Checked 21 files in 20ms. No fixes applied.` |
| `npm test` | Vitest `v3.2.6`，`Test Files  6 passed (6)`，`Tests  120 passed (120)`，用时 `329ms`。Bridge 8、API 23、Session 21、Deck 27、硬规则 24、归一化 17。 |
| `npm run check:licenses` | `License check passed: 116 locked third-party entries, 59 installed manifests verified.` |
| `npm run build` | `npm run build --workspace @dsh-ppt-studio/contracts` → `tsc -p tsconfig.build.json`，无诊断输出。`packages/contracts/dist/` 生成 7 个 `.js` 和 7 个 `.d.ts`，ESM 包入口用于底座回归。 |
| `npm run test:base -- /Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio` | `Base deck compatibility passed: 4 originals parsed and round-tripped.` |

底座回归直接读取原始文件，比较归一化前后的页序、页 ID、版式、主题及图表数据，并断言输入对象未被修改、规范输出可重复导入。

```text
templates/saas-growth-review.json: 4 slides, 4 legacy notes, 0 legacy charts, theme bento-warm.
templates/product-keynote-dark.json: 4 slides, 4 legacy notes, 0 legacy charts, theme pitch-dark.
templates/climate-research-report.json: 4 slides, 4 legacy notes, 2 legacy charts, theme academic.
examples/slides.json: 1 slides, 0 legacy notes, 0 legacy charts, theme swiss.
Base deck compatibility passed: 4 originals parsed and round-tripped.
```

另以 Node `v20.0.0` 直接运行工具入口，确认严格类型检查、120 个 Vitest 用例、契约构建与四份样例均通过。

```sh
node20='/Users/xuekang.zhang/.nvm/versions/node/v20.0.0/bin/node'
"$node20" --version
"$node20" node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
"$node20" node_modules/vitest/vitest.mjs run
"$node20" node_modules/typescript/bin/tsc -p packages/contracts/tsconfig.build.json
"$node20" scripts/verify-base-decks.mjs '/Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio'
```

许可门禁用工作区内的临时锁文件与安装清单单独验证。许可齐全的用例退出 `0`，GPL-3.0-only、可选包缺少锁定许可、必需包缺失、安装许可与锁文件不符四种情况均退出 `1`。临时夹具已清理。Lint 采用 Biome，最初试算的 ESLint 依赖树包含 `argparse@2.0.1` 的 `Python-2.0` 许可，超出架构允许范围。

两份文档逐字节核对通过。

```sh
cmp docs/architecture-v1.md '/Users/xuekang.zhang/Library/Application Support/orca/agy-sessions/1e5de6c9772c24c12e4a8555f03c4896/brain/ac006d2b-f427-4a61-bf2e-b0f31d61f125/dsh-ppt-workbench-arch-v1.md'
cmp docs/ui-spec-v1.md '/Users/xuekang.zhang/ZENK/project/dsh-ppt- workbench/docs/ui-spec-v1.md'
shasum -a 256 docs/architecture-v1.md docs/ui-spec-v1.md
```

```text
29dcf295bdececd04c32434b2c8694f45db7d8e666f67550e9ef77e20b79b882  docs/architecture-v1.md
99d524444cecfb97f43e8dfb5c718fe21ae76892e50f5c6ac5d46a8c4888bdbb  docs/ui-spec-v1.md
```

## M3 的 ID 组合约束

v1.1.1 的原公式见架构 §3.2 第 363 行，即 `llmSessionId = "dsh-ppt-deck-" + deckId`，§9.1 第 931 行将 `deckId` 与 `sessionId` 的独立上限均定为 64 字符。以下命令在 `npm run build` 后复现边界。四列依次为 `deckId` 长度、其校验结果、派生 `sessionId` 长度和其校验结果。

```sh
node --input-type=module -e '
import { HostResourceIdSchema } from '@dsh-ppt-studio/contracts';
for (const size of [51, 52, 64]) {
  const deckId = 'd'.repeat(size);
  const sessionId = 'dsh-ppt-deck-' + deckId;
  console.log(
    size,
    HostResourceIdSchema.safeParse(deckId).success,
    sessionId.length,
    HostResourceIdSchema.safeParse(sessionId).success,
  );
}
'
```

```text
51 true 64 true
52 true 65 false
64 true 77 false
```

这影响 M3 的轨道 A 创建、既有会话迁移和恢复路径。架构负责人已在 v1.1.2 §9.4 锁定派生及连续性规则。52–64 字符的 `deckId` 使用 44 字符哈希 ID，恢复时优先复用已存合法会话 ID，历史非法 ID 在事务内迁移，并按更新后的 §4.5 级联到 Turn 账本。M1 保留两个字段各自的 8–64 字符校验，该派生、迁移与恢复逻辑由 M3 实现和验证。

## 后续里程碑范围

- M2 负责 FastAPI/Pydantic、底座脚本接入及 `engine/openapi-internal.json`。
- M3 按架构 §4.5 和 §8 实现原样 SQLite DDL `host/storage/schema_v1.sql`、WAL 持久化、Host 端到端 DTO、`docs/openapi-v1.yaml`、鉴权、真实会话与 SSE。存储语句、实际鉴权、Host 运行时及网络端点尚待实现和验证。
- M4 负责 Client/Web、在 `web/package.json` 精确锁定 UI SDK `0.1.0-beta.13`、浏览器 AC-01 至 AC-20 验收及 DSH `web` Profile 实机挂载。M1 的构建产物为共享契约包，插件 Host/Client 入口将在对应里程碑提供。
- 本次操作限于目标工作区。底座和旧原型用于只读核对，宿主配置未写入。提交、推送、PR 与提测待协调者另行授权。
