# Third-party notices

## Distributed runtime components

| Component | Version | SPDX | License text included |
| --- | --- | --- | --- |
| Zod | 3.25.76 | MIT | [Zod](licenses/runtime/zod.txt) |
| UI SDK Core | 0.1.0-beta.13 | Apache-2.0 | [UI SDK Core](licenses/runtime/ui-sdk-core.txt) |
| UI SDK React | 0.1.0-beta.13 | Apache-2.0 | [UI SDK React](licenses/runtime/ui-sdk-react.txt) |
| Liquid Glass registry components | 37 upstream files | MIT | [Liquid Glass](licenses/runtime/liquid-glass.txt) |
| Hugeicons Core Free Icons | 3.3.0 | MIT | [Hugeicons Core Free Icons](licenses/runtime/hugeicons-core-free-icons.txt) |
| Hugeicons React | 1.1.10 | MIT | [Hugeicons React](licenses/runtime/hugeicons-react.txt) |
| React | 19.3.1 | MIT | [React](licenses/runtime/react.txt) |
| React DOM | 19.3.1 | MIT | [React DOM](licenses/runtime/react-dom.txt) |
| Scheduler | 0.28.0 | MIT | [Scheduler](licenses/runtime/scheduler.txt) |
| Tailwind CSS styles | 4.3.5 | MIT | [Tailwind CSS](licenses/runtime/tailwindcss.txt) |

Both UI SDK packages are pinned to the exact listed release. The Liquid Glass component files match the official registry byte for byte. [Liquid Glass registry](https://liquidglass.onemorethink.dev/r/liquid-glass.json)

The Hugeicons free package declares MIT in its npm manifest. Its license text comes from the upstream repository. [Hugeicons upstream license](https://github.com/hugeicons/hugeicons/blob/main/LICENSE.md)

## Build-time only

The following packages are build tools. Their archives and implementation code are excluded from the release package, compiled bundles and production dependency tree. Architecture v1.1.8 §9.10 approves each exact tuple below when its lockfile entry has `dev: true`.

| Package | Exact version | SPDX | Upstream license path |
| --- | --- | --- | --- |
| caniuse-lite | 1.0.30001832 | CC-BY-4.0 | `package/LICENSE` |
| graceful-fs | 4.2.12 | BlueOak-1.0.0 | `package/LICENSE.md` |
| lightningcss | 1.33.0 | MPL-2.0 | `package/LICENSE` |
| lightningcss-android-arm64 | 1.33.0 | MPL-2.0 | `package/LICENSE` |
| lightningcss-darwin-arm64 | 1.33.0 | MPL-2.0 | `package/LICENSE` |
| lightningcss-darwin-x64 | 1.33.0 | MPL-2.0 | `package/LICENSE` |
| lightningcss-freebsd-x64 | 1.33.0 | MPL-2.0 | `package/LICENSE` |
| lightningcss-linux-arm-gnueabihf | 1.33.0 | MPL-2.0 | `package/LICENSE` |
| lightningcss-linux-arm64-gnu | 1.33.0 | MPL-2.0 | `package/LICENSE` |
| lightningcss-linux-arm64-musl | 1.33.0 | MPL-2.0 | `package/LICENSE` |
| lightningcss-linux-x64-gnu | 1.33.0 | MPL-2.0 | `package/LICENSE` |
| lightningcss-linux-x64-musl | 1.33.0 | MPL-2.0 | `package/LICENSE` |
| lightningcss-win32-arm64-msvc | 1.33.0 | MPL-2.0 | `package/LICENSE` |
| lightningcss-win32-x64-msvc | 1.33.0 | MPL-2.0 | `package/LICENSE` |

Run `npm run check:licenses` after dependency installation. Run `npm run build` and `npm run check:release` to verify the published archive, bundle module provenance and offline production installation.
