# 包拆分候选：taskbar-cli 与 taskbar-web 分离

> 状态：**提议，待批准**（未改代码、未改 AGENTS.md、未改本包 §1 结论）
> 记录日期：2026-11-18
> 提出：用户；判断与代价评估见下文
> 关联：[README](README.md) §1、[dev-environment](dev-environment.md)

## 提议内容

把前端从 `packages/taskbar-cli` 拆成独立的 `packages/taskbar-web`：

- `packages/taskbar-web`：Vue 页面、Vite 配置、前端依赖（vue / mermaid / markdown-it / vite 等）、静态产物。
- `packages/taskbar-cli`：TUI、回环 HTTP/JSON API、应用服务层与同步适配器，不再自带页面源码。
- 构建时两者结合，最终仍只发布一个可执行入口 `taskbar`。
- dev 时两者可同启也可分别启动，页面把请求发往 CLI 提供的 API。
- 动机：不同模块组可独立兼容/更新，长期维护更有利。

## 现状耦合清单（2026-11-18 实测）

| 耦合点 | 位置 | 性质 |
| --- | --- | --- |
| 源码 import | 无 | `web/` 对 `src/` **零引用** |
| 接口契约 | `scripts/openapi.mjs` 写 `dist/openapi.json`，同时写 `web/api/schema.d.ts` | 构建期生成，方向为 cli → web |
| 产物路径 | `src/server/http.ts:58` 取 `new URL('../web/', import.meta.url)`，即 `dist/web` | 运行期同包相对路径 |
| dev 编排 | `scripts/dev.mjs` 在 cli 包内，用 cli 的 cwd 起 vite | 工具归属错位 |
| 测试 | `tests/web.test.mjs` 直接 import `../web/markdown.ts`、`../web/utils/format.ts` | cli 的测试覆盖前端源码 |
| 依赖声明 | 一个 `package.json` 同时含 `yaml`/`zod` 与 `vue`/`vite`/`mermaid` | 工具链与运行时依赖混列 |

结论：**源码层耦合接近于零**，真正缠在一起的是契约生成、产物路径、dev 编排和测试归属四处。这四处都能各自修掉，拆包并非消除它们的唯一手段。

## 拆分包能买到什么

- 依赖分层：升级前端工具链（vite / vue / mermaid）不触碰 CLI 运行时依赖；CLI 的 `dependencies` 只剩 `yaml`、`zod`、`mdast-util-from-markdown`。
- 独立版本与变更记录，可按「某组模块」单独发版、单独适配。
- **页面可复用到规划中的 `taskbar-hub`**（中枢同样需要 Web 入口）。这是当前最有价值的杠杆，也是本提议最强的理由。
- dev 编排上移到仓库根，cli 包只保留 TUI 与 API 职责，职责表述与目录一致。
- 审查边界自然对齐：前端与后端可按任务包分别声明 `review_scope`。

## 买不到什么（需要在决定时明确）

- **用户不会「只装前端」**：全局入口仍是 `taskbar`，web 是它的依赖。所谓独立更新，是发布与版本节奏独立，不是安装单元独立；用户侧升级仍是一次 `npm update -g`。
- **API 兼容不会自动获得**：拆包只让分别发版成为可能，不提供兼容保护。契约仍是 `openapi.json` + 生成类型，版本对齐要靠构建期约束。
- **不降低今天的耦合**：上表四处属于打包与编排问题，拆包会连带重写它们，但不是「拆了耦合就没了」——`/api` 前缀冲突（见 [dev-environment](dev-environment.md)）在 web 包内依然存在，仍须单独修。

## 推荐形态

若批准拆分，建议按以下形态落地，而不是「两个包各自发布、靠 semver 在运行时拼装」：

1. **只发布一个入口包**：`taskbar` 的 bin 仍在 cli；`taskbar-web` 作为 cli 的**运行时依赖**，自身 `files` 含 `dist/`，提供静态产物。
2. **版本精确锁**：cli 对 web 依赖写精确版本（非 `^`），由根脚本统一升版。这样既保留独立发版能力，又避免「用户升级后拿到未适配的页面」。
3. **产物解析跨包化**：`http.ts` 改为解析 `taskbar-web` 包位置（`import.meta.resolve`）取得 `dist`，并处理 web 包缺失/损坏时的明确报错；dev 下 `node_modules` 里是符号链接、发布后是真实目录，两条路径都要成立。
4. **契约方向固定为 cli → web**：`openapi.json` 由 cli 生成并随包导出；`web/api/schema.d.ts` 由 web 自己按该契约生成，**不再写回 cli 目录**。
5. **构建分三段，顺序显式**：`tsc` + 生成 openapi（cli）→ 生成前端类型 + `vite build`（web）→ cli 打包。不要依赖 `npm run --workspaces` 的隐式顺序，根脚本显式串联。
6. **dev 编排上移仓库根**：根 `npm run dev` 同时起 `cli dev:api` 与 `web dev`；`dev:api` / `dev:web` 保留为分别启动。`scripts/dev.mjs` 从 cli 包移出。
7. **前端测试随包迁移**：`tests/web.test.mjs` 的 `markdown.ts`、`utils/format.ts` 用例移到 `packages/taskbar-web`；cli 只保留向后端与 HTTP 的行为测试。

## 需要一并修改的既有结论

拆分与当前结论直接冲突，批准后必须同步改写，不能只在代码里改：

- 本包 [README](README.md) §1：「交付上暂不拆出独立 `taskbar-web-server` 或 `taskbar-hub` 包。CLI 与服务端共用一个 npm 包和应用服务层」。
- 仓库 `AGENTS.md` 的组件归属表（新增 `packages/taskbar-web/` 一行，并说明构建顺序）与根 `workspaces` 登记。
- 本包 `review_scope`（`packages/taskbar-cli/web` 需改为 `packages/taskbar-web`）。
- 根 `README.md`、`packages/taskbar-cli/README.md` 中对「页面随 CLI 包分发」的表述。

这些都在任务包之外，属项目规范与仓库约定，需用户明确授权后修改。

## 建议顺序

1. 先做 [dev-environment](dev-environment.md) 的 S1（消除 `/api` 前缀冲突）：这是 bug 级修复，拆不拆包都要做，且能让开发体验立刻恢复。
2. 再批准并执行拆包；dev 编排随拆分重写一次即可，避免先改 `dev.mjs` 再改一遍。
3. 拆包完成后补 `verification.md`，并核对：全局安装后页面可取、`taskbar web` 发布态行为不变、前端与后端可分别构建与测试。

## 未决问题

- `taskbar-web` 是否有除 cli 之外的第二个消费方（例如 `taskbar-hub` 的时间点）？若有明确时间表，拆分的收益提前兑现；若长期没有，收益主要是依赖分层与发版节奏。
- 独立发版是否真的会发生（例如只改页面样式时是否愿意单独发 web 版本）？若实践中永远是同步发版，精确锁版本 + 单入口包已足够，拆包的必要性下降。
- `taskbar-web` 是否需要浏览器可独立访问的 dev 模式（连接远程 API），这会决定它是否需要 CORS 或 dev 代理的额外约束。
