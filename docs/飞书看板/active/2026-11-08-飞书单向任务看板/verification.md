# 验证记录

## 2026-11-17 接入配置中心

### 结果

本轮实现完成并通过本地验证；真实飞书账号下的授权与导入尚未执行，整包未达完成条件。

| 项 | 状态 | 依据 |
| --- | --- | --- |
| 全局凭据 + 项目目的地配置契约 | 通过 | `tests/feishu-setup.test.mjs` 凭据与配置用例 |
| Secret 不落入 `config.json` | 通过 | 同上，断言配置文件不含明文 |
| 环境变量优先于本机凭据文件 | 通过 | 同上，`secretSource === 'env'` |
| 链接解析（base/table/folder/wiki/裸 token） | 通过 | `links resolve to tokens...` |
| 字段自动映射（说明键名优先、名称兜底、不复用列） | 通过 | `field mapping prefers description keys...` |
| 缺列必须显式确认才创建 | 通过 | `missing columns require explicit confirmation...` |
| 用户令牌过期刷新并整体保存 | 通过 | `expired user token refreshes once...` |
| 未知集成字段被拒绝 | 通过 | `configuration rejects unknown integration fields...` |
| 设置页/接口同源与跨源拒绝 | 通过 | `npm test`（web 契约用例）+ 手工 curl 403 |
| 已存目的地可反推回可粘贴链接（修改时回填） | 通过 | `saved destination can be turned back into paste-ready links` |
| 云空间浏览只返回文件夹与多维表格，快捷方式取目标 token | 通过 | `browsing lists folders and bitables so links need not be pasted` |
| 缺 `drive:drive` 时返回 scope 与申请链接，不抛死路 | 通过 | `missing drive scope returns a grant link instead of a dead end` |
| 旧配置（无 `integrations`、项目级 `identity.appIdEnv`） | 通过 | 既有 `tests/feishu.test.mjs` 11 项全部通过 |

### 命令与输出摘要

```text
npm test            → # tests 61 / # pass 61 / # fail 0
npm run typecheck   → 通过（tsc + tsconfig.tools + vue-tsc）
npm run lint        → 通过
npm run format:check→ 通过
node dist/cli.js feishu settings --json          → 返回集成视图（appId 空、secretSource=missing）
node dist/cli.js feishu inspect --base ... --folder ...  → "尚未配置飞书 App ID…"，退出码 2
curl GET  /api/settings/feishu                   → 200，含 projects 与 guide
curl POST /api/settings/feishu/clear-secret      → 200，凭据状态回落到缺失
curl POST 同接口 + Origin: https://evil.test     → 403
```

### 代码依据

- 新增：`src/credentials.ts`、`src/adapters/feishu/{links,setup,auth,oauth}.ts`、`src/application/feishu-setup.ts`、`web/components/GlobalSettings.vue`、`web/components/ProjectDestinationDialog.vue`、`web/utils/navigation.ts`、`tests/feishu-setup.test.mjs`。
- 修改：`src/config.ts`（`integrations.feishu`）、`src/types.ts`、`src/adapters/feishu/{config,client}.ts`、`src/application/feishu.ts`、`src/api/schemas.ts`、`src/server/routes.ts`、`src/cli.ts`、`web/api/{client,types}.ts`、`web/components/{FeishuConnection,ProjectSidebar}.vue`、`web/pages/TaskWorkspace.vue`。
- 删除：第一版单页 `web/components/SettingsPage.vue`，内容拆为全局页与项目弹窗。
- 既有 `settings()` 结构、`FeishuPublisher` 发布链路未改；`target()` 依赖的 `client.appId` 由 token 来源提供，行为不变。

### 界面调整后复跑（同日）

侧栏全局配置 + 项目目的地弹窗改造完成后复跑：

```text
npm run typecheck   → 通过（含 vue-tsc，4 个改动组件与 1 个新弹窗无类型错误）
npm run lint        → 通过
npx prettier --write → 4 个组件重排格式后 format:check 通过
npm test            → # tests 61 / # pass 61 / # fail 0
```

入口关系由 `web/utils/navigation.ts` 的两个注入键串起：`openSettingsKey`（侧栏 → 全局页视图）与 `openDestinationKey`（侧栏、全局页项目表、同步预览状态卡 → 项目弹窗），`TaskWorkspace.vue` 以 `provide` 下发，避免组件层层转发事件。

### 页面/运行证据

用本机 Python Playwright（`AppData/Local/Programs/Python/Python312`）+ 已下载 Chromium 实际渲染，未新增项目依赖：

| 检查 | 结果 |
| --- | --- |
| 侧栏底部「⚙ 全局配置」存在且可点 | 通过，切到「接入与凭据」页，section 为 飞书应用 / 项目目的地 / 权限与接入清单 |
| 「← 返回任务」返回列表 | 通过 |
| 选中项目后出现「⚙ 项目目的地设置」 | 通过（未选项目时按钮不渲染） |
| 弹窗布局 | 通过：遮罩居中、两个链接输入并排、页脚三按钮一行，无溢出 |
| Esc 关闭弹窗 | 通过，`[role=dialog]` 数量回到 0 |
| 空凭据读取失败提示 | 通过，弹窗内显示「尚未配置飞书 App ID；请先到「全局配置」页填写，或设置 TASKBAR_FEISHU_APP_ID」 |
| 780px 窄视口 | 通过：侧栏转为两列网格，两个入口按钮整行显示，无横向溢出 |
| 「从账号选择」列表态 | 通过：用拦截响应渲染，文件夹/表格分区标签清晰，"已略过 4 个文档"提示正常 |
| 「从账号选择」权限态 | 通过：显示缺的 scope、申请链接与「重新读取」，按钮为自然宽度不撑满 |

### 真实实例只读探测（2026-11-17）

本机已配置应用身份（App ID `cli_aa4f01...`，租户 `dcnvno78mjgq.feishu.cn`，Secret 在本机凭据文件）。只读探测结果：

| 接口 | 结果 |
| --- | --- |
| `oauth/v3/token`（client_credentials） | 通过，取到应用 token |
| `drive/explorer/v2/root_folder/meta` | 200，返回根目录 token |
| `drive/v1/files`（含空 `folder_token`） | 400 `99991672`，缺 `drive:drive` / `drive:drive:readonly` / `space:document:retrieve`，响应含官方申请链接 |
| `wiki/v2/spaces` | 400 `99991672`，缺 `wiki:wiki` / `wiki:wiki:readonly` / `wiki:space:retrieve` |

结论：凭据可用，选择器代码路径可走通到"列目录"这一步；当前应用缺云空间读取权限，界面据实显示申请入口。**未执行任何远端写操作**（未建字段、未建 Base、未发布、未同步）。

探测结束后本机外网出口中断（`curl` 直连与代理均返回 000），因此"开通权限后能列出真实目录"这一步**本轮未能实测**，需在能出网时重跑 `taskbar feishu browse` 或弹窗里的「重新读取」。

- 本地服务 `taskbar web --port 34615/34617` 启动成功，`/` 与 `/api/settings/feishu` 正常，跨源写请求被拒绝。
- 截图为临时产物（`.workbuddy/tmp/`），不入库；本轮只验证空凭据下的空态与错误态，**有真实 Base 的映射展示仍未目视**。

### 未完成项与残余风险

- 设备码授权端点按 lark-cli 1.0.98 的实现取 `accounts.feishu.cn/oauth/v1/device_authorization` + `/oauth/v3/token`（`grant_type=urn:ietf:params:oauth:grant-type:device_code`）。**未在真实应用上跑通一次完整授权**，端点或参数若有出入，需要按实际报错调整，备用入口是粘贴用户令牌。
- `import` 只在模拟响应下验证；未用真实 Base 跑过"读取表/字段 → 自动映射 → 保存"。
- `createMissingFields` 的真实建列请求未执行。
- 应用身份与用户身份都未做真实发布；写权限、附件覆盖、查看者阅读仍未验收。
- 本机凭据为明文 JSON，仅靠文件权限保护；非 Windows 平台未做额外保护。
- **审查材料超过单次上限**：`docgov inspect` 报告任务包的审查快照约 606 KB / 63 项，超过 600 KB 上限，因此 `gate_ready` 为 false。已把 `review_scope` 从整个 `packages/taskbar-cli/web` 收敛到 `web/components`、`web/pages`、`web/composables`、`web/utils` 与 `web/api/{client,types}.ts`（排除生成物 `schema.d.ts` 与构建产物），仍差约 6 KB。要正式送审需二选一：把 scope 进一步收到本轮 diff 触及的文件，或按"配置中心 / 发布链路"拆成两个可独立验收的任务。本轮未请求审查，故未改动拆分结构。

### 设计输入（非产品链路）

2026-11-17 用已登录的 `lark-cli 1.0.98` 只读核对了示例 Base：`base +table-list`、`+field-list` 返回 22 个字段，其中 `title`、`priority`、`last_sync_at` 等规范键名保存在字段说明里，`folder_url`（"任务文件夹"）的说明是样例文字而非键名。据此确定"说明优先、名称兜底"的映射顺序，并保留"未识别字段"提示。该核对只用于确认映射依据，产品运行不解析 lark-cli 的凭据或缓存。
