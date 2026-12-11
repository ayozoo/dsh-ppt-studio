# DSH PPT Workbench M2 验收报告

在 `/Users/xuekang.zhang/ZENK/project/dsh-ppt-studio` 完成 M2。本地架构原样同步到 v1.1.4，按 §9.5 的启动与路由约定及 §9.6 的草稿、门禁和产物编码矩阵实现。M1 原有 29 个文件与开工时哈希相同，唯一更新的 M1 路径是另行授权同步的 `docs/architecture-v1.md`。另外核对了八个脚本、四份底座模板 JSON 和两份 PPTX 母版的哈希。

## 架构复核修复

- `/internal/v1/validate` 默认使用 `mode: "editor"`、`enforceGate: false` 和 `acknowledgeWarnings: false`。结构合法的草稿即使有质量错误也返回 200 和完整 Summary。显式启用门禁后，未确认的质量错误返回 422，`details.validationSummary` 与诊断模式的完整 Summary 相同。确认后返回 200，`exported` 会让底座构建和校验都启用 `--exported`。
- `/internal/v1/patch-and-validate` 接收 `DraftDeckDocument`，并返回 `DraftSlide` 判别联合及修改后真实校验结果。复验覆盖缺讲稿和六行计分卡的独立局部修改、保留字段原文、保留质量诊断及执行后拒绝结构非法修改。引擎检查修改结果的目标身份和目标页外数据。
- 内部 OpenAPI 源于实际路由定义，根级 `x-startup` 描述已实测的 stdout 单行 JSON 握手及探活入口。复核涉及的变更文件为 `engine/app/wire.py`、`engine/app/studio_adapter.py`、`engine/app/main.py`、`engine/tests/test_end_to_end.py`、`engine/openapi-internal.json` 和本报告。四个新增阻塞复现用例在修复前全部失败，修复后通过。

## 交付文件

```text
docs/architecture-v1.md
engine/.gitignore
engine/app/__init__.py
engine/app/archive.py
engine/app/deck_models.py
engine/app/diagnostics.py
engine/app/faults.py
engine/app/legacy.py
engine/app/limits.py
engine/app/main.py
engine/app/openapi.py
engine/app/repairs.py
engine/app/routers/__init__.py
engine/app/routers/internal.py
engine/app/sandbox.py
engine/app/source_adapters.py
engine/app/studio_adapter.py
engine/app/transport.py
engine/app/wire.py
engine/biome.json
engine/openapi-internal.json
engine/pyproject.toml
engine/requirements-lock.txt
engine/tests/conftest.py
engine/tests/test_archive.py
engine/tests/test_deck_models.py
engine/tests/test_end_to_end.py
engine/tests/test_internal.py
engine/tests/test_startup.py
engine/m2-verification.md
```

`engine/.venv`、其它 Python 环境、缓存和临时产物均为忽略项。`engine/biome.json` 继承 M1 lint 规则，只排除新增的虚拟环境和临时产物目录。

## 内部接口与关键行为

- `GET /health`、`GET /gallery`、`GET /gallery/{templateId}`，以及 `POST /validate`、`/patch-and-validate`、`/parse-markdown`、`/analyze-html`、`/build`、`/pptx/analyze`、`/pptx/fill`、`/autofix`，均挂在 `/internal/v1`。
- 进程固定绑定 `127.0.0.1:0`。`DSH_INTERNAL_SECRET` 使用 64 位小写十六进制，经 `hmac.compare_digest` 校验 `X-DSH-Internal-Secret`。就绪消息为一行 `ready` JSON，包含实际端口、PID 和 `dsh-ppt-engine.1`；访问日志写入 stderr。实际子进程空密钥探活返 401，带密钥探活返 200，SIGTERM 后退出。
- `DeckDocument` 保持规范态限制。`DraftDeckDocument` 只允许讲稿缺项与受限计分卡草稿，最多 12 个选项、20 行；非法 Schema、失效归档、缺母版及渲染故障仍硬拒绝。旧冲突中的空 `transition` 作为 `speakerNotes` 错误报告具体页、ID 和字段，通过 `[ENGINE-RULE]` 与 `source: engine` 标明来源。
- 导出或显式启用门禁时，未确认的软错误返回 `422 VALIDATION_GATE_BLOCKED`。正常通过和显式确认后的制品均用 `multipart/mixed`，第一段为完整 JSON 元数据，第二段为原始文件字节。已核对 `sha256`、长度、类型、RFC5987 文件名、大诊断报告以及 JSON 错误响应。
- Markdown 覆盖 `h2`／`hr` 与是否下沉的四种组合，代码围栏内的分隔符和标题不制造新页。关闭下沉时正文留在页面，可无损表示的简单表格保留计分卡形态，其他全文走组合文字块。
- 讲稿修复只补空项，现有文字保留原样，修复后复验规范 Schema；仅超 5×5 的表格可按草稿复验并保留原诊断。仅修对比度时原讲稿保持原样。自定义主题借用底座浅色或暗色 CSS 骨架，覆盖规范 Token，验收包含实际纸底与 accent ink 的对比度。
- 原脚本从固定白名单解析。工作文件使用每次请求的私有临时目录，脚本通过 `asyncio.to_thread` 运行。需要命令行的脚本用 `-I -S -B`，原 `patch_slide.py` 则直调 `apply_patch`，避免大图片进入 argv。校验组合时限 10 秒，导出时限 30 秒、并发上限 2。输入不接受本机文件路径。
- 输入门禁覆盖 2 MiB UTF-8 文本以及 25 MiB PPTX/POTX。归档限制为 500 项、100 MiB 解压、100∶1 压缩比，拒路径越界、重复或链接型条目、DTD／实体和无效 OOXML。边界验证使用小型合法夹具、条目元数据和底座现有母版。

## 八个底座脚本的实际覆盖

| 脚本 | 实测 |
| --- | --- |
| `parse_markdown_to_outline.py` | 四组合均经脚本生成大纲和初稿；真实长正文、代码围栏与两页结构经过验收。 |
| `analyze_reference_html.py` | 直接读取底座 `tests/scenarios/s08_styles_and_exported/deck-magazine.html`，提取 magazine 风格及页面结构。 |
| `patch_slide.py` | 真实调用 `apply_patch`，验证数字形态页 ID、文本修订、大于 200 KiB 的合法 raster 块、缺讲稿和六行计分卡草稿。 |
| `build_deck.py` | 实际生成编辑版和纯净 HTML，检查内容安全、打印规则及底座渲染硬拒绝。 |
| `validate_deck.py` | 实跑 WCAG/APCA、密度与表格门禁，校验否决和软放行均保留报告。对比度修复复用该脚本的两种算法。 |
| `analyze_reference_pptx.py` | 直接读底座 `demo/test-template/enterprise-master.pptx`，验证主题、16:9 尺寸和蓝图输出。 |
| `inspect_pptx_layouts.py` | 实际提取母版版式、占位槽和坐标。 |
| `fill_pptx_from_layouts.py` | 实际发出槽位映射并回填 PPTX，验证 ZIP 完整、母版 XML 字节保留、正文及原生备注；另用同一底座母版制备的临时 POTX 验证回填后的 PPTX 类型。 |

## 可复现命令和实际输出

运行条件为 Python `>=3.11`、`HTML_PPT_STUDIO_DIR` 指向可读的八脚本底座；底座回归还使用已构建的 M1 `@dsh-ppt-studio/contracts` 和 Node。生产安装可省略 `dev` extra。

```sh
cd '/Users/xuekang.zhang/ZENK/project/dsh-ppt-studio'
python3 -m venv engine/.venv
engine/.venv/bin/python -m pip install -c engine/requirements-lock.txt -e './engine[dev]'
cd engine
export HTML_PPT_STUDIO_DIR='/Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio'
.venv/bin/python -m app.openapi
.venv/bin/python -m app.openapi --check
shasum -a 256 openapi-internal.json
.venv/bin/python -m pytest --basetemp .tmp/review-full -q
.venv/bin/python -m pytest --basetemp .tmp/review-integration -m integration -q
.venv/bin/ruff check app tests
.venv/bin/ruff format --check app tests
.venv/bin/python -m mypy
.venv/bin/python -m pip check
```

```text
Python 3.14.0
Wrote engine/openapi-internal.json from the live FastAPI app.
OpenAPI matches the live FastAPI app (11 routes).
c3381d8034f4498773ac04304db6d5861675cd3aad71388cc726c31278526532  openapi-internal.json
61 passed in 5.52s
25 passed, 36 deselected in 3.94s
All checks passed!
23 files already formatted
Success: no issues found in 17 source files
No broken requirements found.
```

用同一套依赖约束另建 3.12 隔离环境，复验同一份 OpenAPI 和测试。

```sh
/Users/xuekang.zhang/.pyenv/versions/3.12.0/bin/python3.12 -m venv .tmp/venv312
.tmp/venv312/bin/python -m pip install --cache-dir .tmp/pip-cache -q -c requirements-lock.txt -e '.[dev]'
.tmp/venv312/bin/python --version
.tmp/venv312/bin/python -m app.openapi --check
.tmp/venv312/bin/python -m pytest --basetemp .tmp/review-312 -q
```

```text
Python 3.12.0
OpenAPI matches the live FastAPI app (11 routes).
61 passed in 4.68s
```

M1 从仓库根目录复跑，Node `v26.13.0`，npm `11.20.0`。

```sh
npm run typecheck
npm run lint
npm test
npm run check:licenses
npm run build
npm run test:base -- '/Users/xuekang.zhang/ZENK/project/Skills/html-ppt-studio'
```

| M1 命令 | 实际结果 |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit -p tsconfig.json`，无诊断。 |
| `npm run lint` | `Checked 23 files in 60ms. No fixes applied.` |
| `npm test` | `Test Files  6 passed (6)`，`Tests  120 passed (120)`。 |
| `npm run check:licenses` | `License check passed: 116 locked third-party entries, 59 installed manifests verified.` |
| `npm run build` | `tsc -p tsconfig.build.json`，无诊断。 |
| `npm run test:base` | `Base deck compatibility passed: 4 originals parsed and round-tripped.` |

另外，Python 集成测试直接读取同四份底座原稿，使用实际 M1 入口归一化，再逐对象比对 Python 规范模型和草稿模型的输出。

```sh
cmp docs/architecture-v1.md '/Users/xuekang.zhang/Library/Application Support/orca/agy-sessions/1e5de6c9772c24c12e4a8555f03c4896/brain/ac006d2b-f427-4a61-bf2e-b0f31d61f125/dsh-ppt-workbench-arch-v1.md'
shasum -a 256 docs/architecture-v1.md
```

```text
4c362e4894a39899b5ce6365f8e6454732f7071149c13b49ca9d932d51a76ae5  docs/architecture-v1.md
```

## 后续范围

- 两项复核阻塞已通过验收，按复核意见可以推进 M3。M3 Host 使用更新后的内部 OpenAPI 接线握手、外部路由和 `multipart/mixed` 解析。JSON 导出应显式启用 `enforceGate: true`。外部 `html-clean` 与 `pdf` 的 `client-print` 路径均映射到 Engine `html-final`。Host 路由、幂等键、Blob 存储、SQLite 和真实 DSH 挂载留待后续。
- PDF 能力报告为 `client-print`，本次验证了纯净 HTML 打印规则。浏览器实际打印、Office 实际打开、服务端 Chromium PDF 直出和可选 `python-pptx` 后端待各自范围验证。
- 本机实跑 Python 3.14.0 与 3.12.0，构建配置和静态检查以 3.11 为下限。Python 3.11 实机及其它平台未运行。
- 当前是 `main` 的无提交工作区，索引和 remote 列表均为空。底座、旧原型和 DSH Profile 未更改，未提交、推送、开 PR 或挂载。
