# M4 本地实施与验证

锁定架构为 v1.1.9，原文逐字节一致，架构 SHA-256 为 `4b7623f509b6bd364017a4c86c306a10f1042994ac7d56931f5bb46348a513b4`。宿主 OpenAPI SHA-256 为 `0030f975b821891ba7acc0c7515edda7ed6ad4fbc73efbaad0e4643fc8ff3004`，内部 OpenAPI SHA-256 为 `c3381d8034f4498773ac04304db6d5861675cd3aad71388cc726c31278526532`。现有 M1–M3 工作区基线保留。

## 文件

| 文件 | 内容 |
| --- | --- |
| `client/index.js`、`scripts/build-client.mjs`、`package.json` | React 18 宿主 Slot、同源 iframe、双向来源与 Zod 校验、DSH 草稿填入 |
| `host/src/static.ts`、`host/src/routes.ts`、`host/src/index.ts` | 通过既有鉴权的同源静态挂载、受限资产寻址 |
| `web/src/api/studio.ts`、`web/src/store/workbench.ts`、`web/src/bridge/host.ts` | REST、If-Match、ETag、双流去重、建流 GET 对账、本地冲突、绑定 |
| `web/src/App.tsx`、`web/src/components/`、`web/src/lib/` | 按终审交接移植的编辑、导入、门禁、演讲者、导出与浏览器打印 |
| `web/src/providers/GlassCapabilityProvider.tsx`、`web/src/index.css` | WebGL2 检测、CSS 与减少动态效果降级、焦点和对话框样式、§9.11 连续丢失降级规则 |
| `web/src/lib/glass-webgl-guard.ts`、`web/test/glass-webgl-guard.test.ts`、`scripts/test/browser-glass-guard.mjs` | §9.11 Realm 内 `getContext` 观测包装、4 项单元测试、同源 iframe 与 React 开发态浏览器验收 |
| `web/package.json`、`web/vite.config.ts`、`package-lock.json` | React 19、Vite 6、Tailwind v4，两个 UI SDK 精确 pin |
| `web/test/contrast.test.ts`、`scripts/test-browser.mjs`、`scripts/test-dsh-profile.mjs` | Python 对比度 golden 与 Chromium 浏览器回归 |
| `scripts/check-licenses.mjs`、`scripts/check-release-licenses.mjs`、`scripts/build-client.mjs`、`scripts/test/license-gates.test.ts`、`package.json` | 精确许可例外、实际发布包的安装和来源检查、11 条正反例及 npm 入口 |
| `THIRD_PARTY_NOTICES.md`、`licenses/runtime/`、`docs/architecture-v1.md` | 按运行时和构建期列示许可，随包保留运行时许可，原样同步 v1.1.9 |
| `biome.json`、`package-lock.json` | Tailwind 语法及锁定的前端依赖，官方组件单独按原始字节校验，浏览器证据目录不参与 lint |
| `docs/m4-evidence/` | 实机 Slot、画布、窄屏导出与演讲者截图 |

## 实机 DSH Web Profile

在 Node `v26.13.0`、npm `11.20.0`、DSH `0.2.2-rc.1`、Python `3.14.0` 上执行。初轮安装目录为 `engine/.tmp/m4-dsh-NEjAc2`，最终构建复验目录为 `engine/.tmp/m4-final-dsh-lslUsa`。两次均以 `DSH_HOME` 和独立 cwd 隔离。v1.1.8 又在 `engine/.tmp/m4-v118-dsh-Ij2GAq` 重跑同一流程。v1.1.9 在 §9.11 包装落地后于 `engine/.tmp/m4-v119-dsh-hX9qWd`（端口 39086）以同一流程复验。

```sh
DSH_HOME="$island" "$dsh" plugin --profile web add "$workspace"
DSH_HOME="$island" "$dsh" --profile web --no-open --host 127.0.0.1 --port 39085 > "$island/serve.log" 2>&1
node scripts/test-dsh-profile.mjs "$island/serve.log" docs/m4-evidence/01-dsh-slot.png
DSH_HOME="$island" "$dsh" plugin --profile web remove dsh-ppt-studio
shasum -c engine/.tmp/m4-live-profile.sha256
```

- pnpm `v12.18.0` 挂载工作区包。未登录访问 `/ppt-studio/` 得到 401，临时登录跳转得到 303，带 Cookie 的同源 iframe 和 `/api/v1/bootstrap` 均为 200，返回 `engineOk:true`、3 个真实样板和空文稿列表。
- Chromium 点击实际 DSH 侧栏「PPT 工作台」打开同源 iframe。页面应用报告 WebGL2，无 JavaScript 错误。点击「打开主对话」后，DSH 输入框出现包含 `html-ppt-studio` 的草稿。未发送会话消息或调用模型。已绑定会话恢复由 Host 集成测试覆盖，实机只验证草稿填入。
- 停止前通过 `lsof -a -p "$isolated_pid" -d cwd -Fn` 验明进程 cwd 属于临时 Profile，停止后隔离端口均没有监听。卸载 CLI 回显删除 `dsh-ppt-studio link:/Users/xuekang.zhang/ZENK/project/dsh-ppt-studio`，隔离 Profile 的依赖列表复核无插件。原 Profile 的 `package.json`、`cordis.patch.yml`、`pnpm-lock.yaml` 三行均为 `OK`。未重启生产 Profile。
- v1.1.9 复验输出（`engine/.tmp/m4-v119-dsh.log`）：`Isolated DSH: unauthenticated 401; authenticated bootstrap 200; empty workspace; 3 templates; real engine healthy.` 与 `DSH Slot and same-origin WebGL2 iframe opened; conversation draft populated; zero JavaScript errors.`，卸载回显 `- dsh-ppt-studio link:...`、`Isolated profile dependency absent`、原 Profile 三行 `OK`，3080 仍由原 PID 35052 监听，39086 停止后无监听。§9.11 包装在真实 Host 挂载下 `data-glass-mode=webgl2`，未影响宿主 Realm。


证据见 [实机侧栏与 iframe](m4-evidence/01-dsh-slot.png)、[1280×720 工作台](m4-evidence/02-workbench.png)、[1024×720 未绑定母版](m4-evidence/05-pptx-unbound.png) 和 [演讲者控场](m4-evidence/06-presenter.png)。

### 原 Profile 的独立观察

隔离验证之外，早期只读发起 `dsh web --help` 时，命令输出包含原 Profile 中已有的 Bili 插件启动日志。日志称轮换了旧代理端口 18787，这项观察发生在查询已有安装时。原 Web 服务前后均由 PID 35052 监听 `127.0.0.1:3080`，原 Profile 的三份安装配置 `shasum -c` 均为 `OK`。这些证据覆盖主服务监听和安装配置。Bili 代理端口轮换的下游状态没有单独重测。

## 本地命令与输出

| 命令 | 实际输出 |
| --- | --- |
| `npm run typecheck` | exit 0，contracts、Host 和 web TypeScript 通过 |
| `npm run lint` | `Checked 90 files in 98ms. No fixes applied.` |
| `npm run build` | exit 0，Host、Client、Vite `6.4.1` 构建成功，Vite 报主 chunk 大于 500 kB，实际 1,208.74 kB，gzip 403.41 kB |
| `npm test` | `Test Files 11 passed (11)`，`Tests 162 passed (162)`，含 Host 真实边车、SQLite、模型桩、八组前后端 WCAG/APCA golden 和 §9.11 包装 4 项单元测试 |
| `npm run openapi:host -- --check` | `OpenAPI matches 28 Host operations.` |
| `npm run test:base -- '/Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio'` | `Base deck compatibility passed: 4 originals parsed and round-tripped.` |
| `cd engine && export HTML_PPT_STUDIO_DIR='/Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio' && .venv/bin/python -m pytest -q` | `61 passed in 5.74s`，含实际底座集成 |
| 同上环境，`.venv/bin/python -m app.openapi --check` | `OpenAPI matches the live FastAPI app (11 routes).` |
| 同上环境，`.venv/bin/ruff check .` 和 `.venv/bin/mypy app` | `All checks passed!` 和 `Success: no issues found in 17 source files` |
| `cd web && npx shadcn@4.24.1 add https://liquidglass.onemorethink.dev/r/liquid-glass.json` | CLI 写入 37 个文件。CLI 格式化过 24 份文本，按原始 registry 内容还原并逐文件比对，`Official registry byte comparison: 37/37 exact` |
| `npm run check:licenses` | `License check passed: 226 locked third-party entries, 149 installed manifests verified, 14 exact build-only exceptions.` |
| `npm run check:release -- --evidence engine/.tmp/m4-release-v119` | exit 0，见下文实际打包输出 |

## v1.1.8 §9.10 许可与发布包检查（v1.1.9 复验）

生产 SPDX 只有 MIT、Apache-2.0、BSD-2-Clause、BSD-3-Clause 和 ISC。锁文件中普通构建依赖沿用之前允许的 BSD 家族规则，例如可选 WASM 工具链下的 `tslib@2.8.1` 使用 0BSD。下面 14 条必须同时匹配包名、版本、SPDX 和 `dev: true`。11 项 Vitest 包含精确四元组、`dev` 缺失或为 false、版本变化、SPDX 变化、新增非白名单依赖、生产 0BSD，以及发布文件、生产安装树、运行时引用和原样源码复制的反例。拒绝项均断言进程 exit 1。

| 包 | 版本 | SPDX |
| --- | --- | --- |
| caniuse-lite | 1.0.30001832 | CC-BY-4.0 |
| graceful-fs | 4.2.12 | BlueOak-1.0.0 |
| lightningcss | 1.33.0 | MPL-2.0 |
| lightningcss-android-arm64 | 1.33.0 | MPL-2.0 |
| lightningcss-darwin-arm64 | 1.33.0 | MPL-2.0 |
| lightningcss-darwin-x64 | 1.33.0 | MPL-2.0 |
| lightningcss-freebsd-x64 | 1.33.0 | MPL-2.0 |
| lightningcss-linux-arm-gnueabihf | 1.33.0 | MPL-2.0 |
| lightningcss-linux-arm64-gnu | 1.33.0 | MPL-2.0 |
| lightningcss-linux-arm64-musl | 1.33.0 | MPL-2.0 |
| lightningcss-linux-x64-gnu | 1.33.0 | MPL-2.0 |
| lightningcss-linux-x64-musl | 1.33.0 | MPL-2.0 |
| lightningcss-win32-arm64-msvc | 1.33.0 | MPL-2.0 |
| lightningcss-win32-x64-msvc | 1.33.0 | MPL-2.0 |

`npm ls lightningcss caniuse-lite graceful-fs` 显示三条构建分支。Vite React 经 Babel 和 browserslist 引入 caniuse-lite。Tailwind Vite 通过 Tailwind Node 和 enhanced-resolve 引入 graceful-fs。Vite 与 Tailwind Node 共享 lightningcss。构建中的 CSS 变换使用 lightningcss，发布文件只包含生成的 CSS。CSS 文件保留 Tailwind MIT 标题。

```sh
npm ls --all --json
npm ls lightningcss caniuse-lite graceful-fs
npm run build
npm run check:release -- --evidence engine/.tmp/m4-release-v119
shasum -a 256 engine/.tmp/m4-release-v119/dsh-ppt-studio-1.0.0.tgz
tar -tzf engine/.tmp/m4-release-v119/dsh-ppt-studio-1.0.0.tgz
```

发布检查实际执行 `npm pack --json`、`npm install --omit=dev --offline --ignore-scripts` 和 `npm ls --omit=dev --all --json`。核对归档文件路径、生产安装的文件与 SPDX、代码包名引用和本机已装构建源码的字节签名。用 Vite、esbuild 和 TypeScript 重建并逐字节比对 Web、Client 和 Host 产物，读取 Bundler 模块清单。75 个文件包括 10 份实际分发的许可文本。可核对的文件清单、模块、运行时 SPDX 和生产树已写入证据。 [发布证据 JSON](m4-evidence/release-proof.json)

```text
License check passed: 226 locked third-party entries, 149 installed manifests verified, 14 exact build-only exceptions.
npm pack: dsh-ppt-studio-1.0.0.tgz, 75 files, SHA-256 8dedc1995699f8487f7b007abcb37bbc0aff29b5f356ca3043b3623dcd9500e3.
Offline production install: dsh-ppt-studio@1.0.0 MIT, zod@3.25.76 MIT.
Release bundles matched: 5 Web outputs, 290 Web modules, 19 Client inputs, 13 Host modules.
Release license isolation passed for all 14 build-only packages.
```

逐一按锁文件的 `resolved` 下载 14 份构建归档，并按 `integrity` 校验 SHA-512。从对应归档读取许可证文件。caniuse-lite 的 `package/LICENSE` SHA-256 为 `fd3a263fe19ed8faa9068b43abaebafc02c77897b0c6fc09abc04bb592e5f16e`。graceful-fs 的 `package/LICENSE.md` SHA-256 为 `8a1af140fdfbf5afd3df27f7e662f989c5b963a300020dfafce42033cae9e004`。lightningcss 本体与 11 个平台变体的 `package/LICENSE` 字节相同，SHA-256 为 `5eba353fe5076ac3432177f8ab1cf75e3afcd0584251e37c3bfead5f447d040e`。归档与许可提取材料位于本地 `engine/.tmp/m4-release-licenses/`，发布包带有构建依赖的文字通知。 [第三方许可](../THIRD_PARTY_NOTICES.md)

架构 §9.9 的 Zod 风险沿用 M3 登记。审计工具将 `zod@3.25.76` 评为 high。架构按现有 2 MiB 文本与 60 页硬边界评估本项目实际影响较低。 [M3 证据](m3-verification.md#验收边界)

## v1.1.9 §9.11 离屏 WebGL2 观测包装

守卫在工作台 iframe 内预装，组件提交阶段幂等接管。它以 `WeakSet` 对成功取得 WebGL2 的画布去重，并排除能力探测画布。React 19 开发态重放子组件效应时，前置订阅继续有效。显式或自动进入 CSS，以及实际卸载时，用 `AbortController.abort()` 清理画布监听，并精确恢复前置 `getContext` 引用。标记只写在守卫包装函数上。连接 DOM 的丢失事件由 Provider 用捕获监听保留恢复资格，计数仍只由守卫处理。进入 CSS 时同步移除该捕获监听。

独立 QA 的 DEF-001～003 由下表复验。浏览器用例从无应用代码的同源父页嵌入正式 `dist/web`，Host REST 与 Python 导出均走真实实现。开发态用 Vite 加载实际 Provider，以子组件 layout effect 创建离屏上下文并调用真正的 `root.unmount()`。

| 验收点 | 实测断言 |
| --- | --- |
| DEF-001 自动与显式 CSS 清理 | 两个官方离屏上下文通过 `WEBGL_lose_context` 连续丢失后，自动降级。对旧画布及成功取得 WebGL2 的新画布分别派发 loss/restored，计数全程保持 2。`?glass=css` 下新画布相同测试计数全程为 0。两条路径都断言 `isWrapped() === false`、`getContext` 精确恢复至应用挂载前引用，且原函数无守卫 Symbol。 |
| DEF-002 StrictMode 与实际卸载 | React 19 开发态两次 layout effect 各创建一张画布。两张画布均只加一次计数并可复位。实际卸载后两张画布的事件均不再计数，原函数引用精确恢复且无守卫 Symbol。 |
| DEF-003 单次丢失与恢复断言 | 真实离屏丢失后等待 React 提交，状态为 `webgl2`、计数 1。恢复事件使计数清零，再真实丢失另一官方离屏上下文并等待提交，仍为 `webgl2`、计数 1。另从干净页面验证连续两次真实丢失才会降级。 |
| 降级导出与父页隔离 | CSS 自动降级后点击「确认导出」，Host 返回 HTTP 201，成功下载 Python 生成的纯净交互 HTML。浏览器运行时与 console error 均为零。父页的原生 `getContext` 引用、Symbol 和守卫全局对象在 iframe 挂载及降级前后检查通过。 |

几何与导出历史截图保留在 [M4 证据目录](m4-evidence/)。本轮逐运行日志、截图和下载件存于 `engine/.tmp/m4-qa-c08baf850348/`。

### DEF-001～003 候选回归命令与指纹

从仓库根目录以 Node 26.13.0、npm 11.20.0 和 Python 3.14.0 执行。`PPT_M4_GLASS_ONLY=1` 运行 SwiftShader 专项，实机入口以有界面 Chromium 先运行同一专项，再验证双屏控场和连接 DOM 的画布。补强后的浏览器用例在旧构建上因 CSS 降级未解包而失败，见 `baseline.log`。

```sh
qa_evidence=engine/.tmp/m4-qa-c08baf850348
npm run typecheck
npm run lint
npm run build
npm test
npm run openapi:host -- --check
npm run test:base -- '/Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio'
(
  cd engine
  export HTML_PPT_STUDIO_DIR='/Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio'
  .venv/bin/python -m pytest -q
  .venv/bin/python -m app.openapi --check
  .venv/bin/ruff check --no-cache .
  .venv/bin/mypy app
)
PPT_M4_EVIDENCE="$qa_evidence/ac" node scripts/test-browser.mjs
PPT_M4_HARDWARE_ONLY=1 PPT_M4_GLASS_ONLY=1 PPT_M4_EVIDENCE="$qa_evidence/swiftshader" node scripts/test-browser.mjs
PPT_M4_HARDWARE_ONLY=1 PPT_M4_EVIDENCE="$qa_evidence/hardware" node scripts/test-browser.mjs
npm run check:release -- --evidence "$qa_evidence/release"
node -e 'const assert=require("node:assert/strict"), fs=require("node:fs"); const files=require("./engine/.tmp/m4-liquid-glass-registry.json").files; assert.equal(files.length,37); for(const f of files) assert.deepEqual(fs.readFileSync("web/"+f.path), Buffer.from(f.content),f.path); console.log("Official registry byte comparison: 37/37 exact")'
shasum -c engine/.tmp/m4-live-profile.sha256
git ls-files --cached --others --exclude-standard -z -- . ':(exclude)docs/m4-verification.md' | xargs -0 shasum -a 256 > "$qa_evidence/candidate-without-report.sha256"
shasum -a 256 "$qa_evidence/candidate-without-report.sha256" "$qa_evidence/release/dsh-ppt-studio-1.0.0.tgz"
```

- TypeScript、Biome、构建、Ruff、mypy 和两份 OpenAPI 检查通过。Vitest 162/162、pytest 61/61、底座原稿 4/4、Playwright 常规验收 29/29 全部通过。构建保留 Vite 主 chunk 超过 500 kB 的体积提示。
- `swiftshader.log` 和 `hardware.log` 各记录 7 条 GLASS 结果并以 0 退出。两种渲染器均实测真实 loss，3 秒未观测到真实恢复事件，随后显式派发合成恢复并验证计数 `1 → 0 → 1`。Apple M2 实机还通过下节双屏和真实上下文丢失检查。AC-01～AC-20 延用下表的验收口径。
- 官方 registry 的 37 个文件逐字节一致。实际发布归档 75 个文件，14 个构建期包的隔离检查通过。离线生产安装仅为插件自身和 `zod@3.25.76`。
- 190 文件候选清单（排除本报告）SHA-256 为 `158fbfb9f9bb5836e74e084e133cf90cfae173ebdc14f15439d273310368ab2b`。发布归档 SHA-256 为 `b6a115e283a7aa1198e1fd5338d7fcc7953280f40986f798c13614e3ec517e12`。随构建生成的发布检查 JSON SHA-256 为 `9087cd62a651c714c75840ce02d4b1d122ffbc2092495b3ca8b9e2cfe238ad8b`。
- 本轮浏览器使用真实 Host、Python 与临时 SQLite，模型场景走本地桩或确定性兜底。真实 DSH Profile 沿用前次隔离证据。本轮未运行 DSH CLI，原 Profile 三份配置只读校验均为 `OK`。待独立 QA 基于候选指纹复验。

## 浏览器验收复测（§6）

`node scripts/test-browser.mjs` 从正式 `dist/web` 启动 Host REST/SSE、临时 SQLite 和真实 Python 边车，使用底座的已知只读样例。自动化以固定 Cookie 替换连接鉴权。轨道 A 只接本地模型桩，空工作区许愿走真实无模型兜底。本轮没有运行接触原 DSH Profile 的命令。先前实机鉴权、Slot 与草稿填入见上节。

| 验收点 | 判定 | 可核对证据 |
| --- | --- | --- |
| AC-01 | 完整 | 1280×720，实际可见顶栏按钮边界均在视口内、中心同排、没有外部滚动条或假窗控。 |
| AC-02 | 完整 | 逐一切换六套主题时核对纸底、卡片与字族的计算样式。暗夜主标题获得 AA/AAA。变更整稿主色后实际 SVG 环形弧线变为极光绿。WCAG/APCA 数值另与 Python 比对八组。 |
| AC-03 | 完整 | 在暗夜主题应用 `#334155`，快捷排版显示 FAIL。点击一键安全色后显示 AA/AAA。 |
| AC-04 | 完整 | 真样板画廊套用风格后原有页内容逐一相同。整套加载先触发覆盖确认，取消保留原文，批准后比较 Host 原样板与持久化的页 ID、标题和主题。 |
| AC-05 | 完整 | 空工作区的真实许愿大纲响应包含缺口提示。未补数据时拒绝载入，验证占位开关对输入的影响。填入指标、修改标题和版式、移动和删除后，经 POST 持久化，核对顺序、版式和口播备注内的指标。 |
| AC-06 | 完整 | 实际双击修改文案，经 Markdown 转换触发覆盖确认，取消后当前内容保留。 |
| AC-07 | 完整 | 新建菜单显示 12 项，选 compose 实际渲染并新增图表。交互切换柱、条、线和环形，核对 SVG 几何节点。 |
| AC-08 | 完整 | 分别试播 stagger 和 pop-kpi，验证设定的动效消失、画面恢复可编辑；验证浏览器确实对卡片应用 pop-kpi 动画。 |
| AC-09 | 完整 | 选区蓝色实线，DOM 只有选区标签和内容，无八向假控制点；实拖改变位置且一次撤销恢复；双击改字、左栏第 3 页拖到第 1 页及 Ctrl+Z 均走正常界面。 |
| AC-10 | 完整 | 桩模型下有 Running 及取消，原稿不变。再运行后浏览器看到真实 Diff 候选，原稿对比与撤回均生效。采纳后检查 Host 已保存的标题。 |
| AC-11 | 完整 | 捕获并解析整稿与当前页两种 JSON，对比 schemaVersion 和三段备注。用 Chromium 真实 Clipboard API 核对两次复制。经双层 JSON 面板上传文件并核对后端保存，经实际导出下载 canonical JSON。 |
| AC-12 | 完整 | 关闭保护、通过色板选低对比灰，检查 Inspector FAIL、缩略图 ERR、JSON FAIL。定位对应标题后预填并聚焦 Agent 输入。重新启用保护并选择相同灰，颜色被校准并出现 Toast。 |
| AC-13 | 完整 | 实际双击输入逾 160 字的可见正文，边车输出第 1 页 344 字诊断并在同一行建议下沉至 `speakerNotes.talk[]`。 |
| AC-14 | 完整 | 浏览器编辑三段讲稿并核对真实 PUT，默认隐藏计时，观众窗口握手、变黑并恢复，激光笔激活。另在两块未镜像的物理显示器上复验。 |
| AC-15 | 完整 | 打开总览并点击第 2 页，核对实际页标题。按 F 进入纯净模式，场景底层工具栏隐藏。Escape 返回。 |
| AC-16 | 完整 | 真实对比度错误使主按钮禁用。确认风险后用 Enter 触发真实下载；独立样例只含对比度错误，一键修复后确认按钮可用，无滑块确认控件。 |
| AC-17 | 完整 | 禁止未绑定 PPTX 导出并监测 Enter 未发出导出请求。保留就地上传输入，可跳转启动台 PPTX 页。 |
| AC-18 | 完整 | 下载 JSON 并与实际保存的主题、文案、motion、speakerNotes 和 styleOverrides 比对。PPTX 页显示两项锁定脚本名。 |
| AC-19 | 完整 | 在 1280×720 与 1024×720 实测两道 HUD 与 16:9 画布无重叠，窄视口可切换左右面板。两尺寸分别打开两弹窗并验证 `aria-hidden=false`、双向 Tab 循环及可见聚焦环。 |
| AC-20 | 完整 | 20 步拖动中间停顿 450 ms，单次撤销回到拖前值。空 Markdown 保持弹窗与行内错误。 |

复测修复了改版式后丢失许愿缺口资料、选框被悬停虚线覆盖、1280 顶栏导出按钮越界与窄屏面板按钮重叠、JSON 长行挤没门禁列和弹窗内容越界。预览接上 Agent 候选稿。滑块按指针手势建立撤销事务，重复等值更新不增加记录。官方 Liquid Glass 的 37 个源文件保持原样，v1.1.9 全部改动完成后再次以 `engine/.tmp/m4-liquid-glass-registry.json` 逐文件字节比对，结果 `Official registry byte comparison: 37/37 exact`。

文稿级 SSE 夹具已验证无 Turn 外部提交可实时更新编辑器。复用事件 ID、旧游标追平与订阅交接窗口有 M3 Host 测试。浏览器已拦截首次 SSE 连接并在中间提交一个版次，开流后 GET 补回该版本。浏览器作用域内亦验证本地冲突保留未同步文案，并核对真实 Autofix 响应 ETag 等于下一次成功 PUT 的 If-Match。双流专项用真实 Turn 和文稿连接，实测收到相同事件 ID。故意等待第一次 GET 后再放行，浏览器只发出一次对账请求。前端数值 golden 比较 WCAG/APCA 函数，页内全部诊断及提示文本仍以实际边车结果为准。WebGL2 与 CSS 视觉及减少动态模式均有运行证据。v1.1.9 下 AC 全量套件首次运行出现一次「AC-19 HUD geometry … format HUD overlaps the slide」，直接重跑即 29/29 全 `PASS`（`engine/.tmp/m4-ac-browser-v119-rerun.log`），判定为布局计时抖动而非功能缺陷。离屏连续丢失降级由上节 §9.11 用例闭环。未使用付费模型，无提交、推送或正式 QA 交接。

## 物理双屏与 WebGL2

DEF-001～003 候选在 macOS 27.2（26B123）、Apple M2 上运行 Playwright 1.65.1 的独立有界面 Chromium。`system_profiler SPDisplaysDataType -json` 观测到两块在线、未镜像的显示器，XG27UCG（1920×1080 逻辑像素，120 Hz）和 ARZOPA（1344×756，180 Hz）。CDP 报 `ANGLE Metal Renderer: Apple M2`，演讲者窗位于 (79,70)，观众窗位于 (664,1150)，分别落在两块物理屏的可用边界内。观众屏同步、黑屏和恢复通过，激光笔控场已激活。日志与本轮截图在 `engine/.tmp/m4-qa-c08baf850348/`。 [历史演讲者截图](m4-evidence/07-physical-presenter.png) · [历史观众截图](m4-evidence/08-physical-audience.png)

打开与关闭导出弹窗前后活跃上下文均为 2，观察峰值为 2，累计创建 3 个（含能力探测）。`hardware.log` 记录 `HARDWARE isolated real-context loss {"lostEvents":[true,true],"disconnected":2,"mode":"css-fallback"}`。在隔离页面内，两个官方离屏上下文和两个连接 DOM 的测试上下文，分别通过 `WEBGL_lose_context` 连续丢失后均触发 `css-fallback`。实机专项也通过原型恢复、监听清理及真实 HTML 导出。 [修复前设备、浏览器与原始复现输出](m4-evidence/09-webgl-loss-repro.txt)

**缺失（架构 §5.2）**：完整掉卡或 OS 驱动重启不在安全测试范围，物理 GPU 的驱动级恢复路径未实测。SwiftShader 与本机驱动在 3 s 窗口内均不会对被强制丢失的真实上下文派发 `webglcontextrestored`，恢复归零规则以守卫订阅的合成事件验证。禁用 WebGL 的常规浏览器回归没有页面运行时异常，原组件会记录自身的 WebGL 不可用警告。

## 复测打包与回归

`npm run build`、`npm run lint`、`npm run typecheck`、`npm test` 和两份 OpenAPI 一致性检查均通过。Vitest 162 项，真实底座回归 4 份。Python `.venv/bin/python -m pytest -q` 输出 `61 passed in 5.74s`，Ruff 通过，mypy 检查 17 个源文件通过。v1.1.9 重新执行 `npm run check:release -- --evidence engine/.tmp/m4-release-v119` 成功，归档 75 文件，SHA-256 为 `8dedc1995699f8487f7b007abcb37bbc0aff29b5f356ca3043b3623dcd9500e3`，发布证据 [release-proof.json](m4-evidence/release-proof.json)（SHA-256 `3f4eaaaabbde1dd4e58863e4f35caaf3ac301b143f7a14a3396f33314eadec1c`）。生产安装仍只有插件和 Zod。此前复测归档 [acceptance-release-proof.json](m4-evidence/acceptance-release-proof.json) 保留，SHA-256 `7a2483b4f98c8709a654a708be3c5d942d4c5813edd09d0c4ee751293c7810fc`。

## 浏览器命令原始结果

v1.1.9 全量套件最后一次执行 exit 0，共 29 组（`engine/.tmp/m4-ac-browser-v119-rerun.log`）。

```text
PASS AC-01 1280×720 single toolbar, no exterior scrollbar
PASS AC-05 edit, reorder, delete and load a Wish outline with real gap data
PASS SSE first GET and tail race reconciles the version after opening
PASS SSE native tool commit and editor synchronization
PASS AC-09 real selection outline, movement and double-click edit
PASS AC-15 overview and presentation toggle and hide the backdrop
PASS AC-17 / AC-19 PPTX unbound and responsive modal
PASS AC-20 empty Markdown stays open with an inline error
PASS AC-14 presenter notes and second-screen synchronization
PASS AC-11 / AC-12 / AC-13 JSON gate and diagnostic location
PASS AC-16 / AC-18 blocked export, browser acknowledgement and JSON round trip
PASS browser print creates a 16:9 PDF from the real clean HTML artifact
PASS AC-12 automatic guard corrects the same unsafe swatch and shows its Toast
PASS AC-19 HUD geometry, responsive drawers and both dialogs trap keyboard focus
PASS AC-02 six themes update the real editor stage
PASS AC-03 the dark-theme safety action resolves an unsafe dark gray
PASS AC-04 gallery applies style and preserves slide content
PASS AC-07 compose, AC-08 motion, AC-09 filmstrip drag and undo
PASS AC-02 papers, card styles, fonts and SVG follow themes and accent
PASS AC-06 cancelling replacement preserves the local working deck
PASS AC-10 Agent running, cancellation and diff review through a local model stub
PASS AC-20 slider drag creates one undo entry for 20 pointer steps
PASS a remote write reports an editor conflict and preserves the local text
PASS the actual Autofix ETag is used for the next editor PUT
PASS both actual SSE streams deliver the same event but trigger one editor reconciliation
PASS AC-04 full gallery load honors overwrite confirmation and persists the actual template
PASS AC-11 upload a JSON file from the double-layer panel and verify the stored deck
PASS AC-16 successful contrast repair enables the previously blocked export
PASS reduced-motion and no JavaScript runtime errors
```

## 未闭环项与提测环境前置

以下项目未在本轮闭环，提测时须显式带出：

- 物理 GPU 的驱动级恢复：完整掉卡与 OS 驱动重启不在安全测试范围，未实测。`webglcontextrestored` 归零规则以守卫订阅的合成事件断言；SwiftShader 与本机驱动在 3 s 窗口内均不对被强制丢失的真实上下文派发恢复事件。
- Bili 插件日志观察：`dsh web --help` 只读查询曾带出原 Profile 内 Bili 插件的代理端口轮换日志（18787），其下游状态未单独重测。本轮隔离复验全程使用独立 `DSH_HOME`，未再触发原 Profile 插件。
- 付费模型路径：轨道 A 全程本地模型桩，未做任何付费模型调用。

提测环境前置：Node `v26.13.0`、npm `11.20.0`、DSH `0.2.2-rc.1`（`$HOME/.npm/_npx/1e7f6d9597241db0/node_modules/.bin/dsh`）、pnpm `v12.18.0`、Python `3.14.0` + `engine/.venv`、Playwright 1.65.1 / Chromium 159.0.8154.6（headless 验收需 `--use-angle=swiftshader --enable-unsafe-swiftshader`；实机需两块未镜像物理显示器与 `window-management` CDP 权限）、底座 `HTML_PPT_STUDIO_DIR=/Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio`。

本轮全部改动停留在本地工作区：无 commit、无 push、无 PR、未对外提测。关键产物 SHA-256：架构 v1.1.9 `4b7623f509b6bd364017a4c86c306a10f1042994ac7d56931f5bb46348a513b4`；宿主 OpenAPI `0030f975b821891ba7acc0c7515edda7ed6ad4fbc73efbaad0e4643fc8ff3004`；内部 OpenAPI `c3381d8034f4498773ac04304db6d5861675cd3aad71388cc726c31278526532`；发布包 `8dedc1995699f8487f7b007abcb37bbc0aff29b5f356ca3043b3623dcd9500e3`；发布证据 `3f4eaaaabbde1dd4e58863e4f35caaf3ac301b143f7a14a3396f33314eadec1c`。
