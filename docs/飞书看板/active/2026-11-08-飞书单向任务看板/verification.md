# 验证记录

## 2026-11-23 第一阶段范围调整与修复

本轮起点为 PR #1 / `e45a63c`；本地验证完成后，用户于 2026-11-23 授权提交并推送，未执行发布。Git 原件备份/取回及定时同步转入下一阶段；保留任务 ID 和目录，未将未实现功能标为完成。

| 验证 | 结果与证据 |
| --- | --- |
| 构建与 OpenAPI | `npm run build` 通过，视图配置接口及生成类型已更新 |
| 类型与 lint | `npm run typecheck`、`npm run lint` 通过 |
| 相关文件格式 | 对本轮 `packages/taskbar-cli` 改动文件执行 Prettier check，通过；未全仓格式化无关 CRLF 文件 |
| 自动测试 | 80 个用例均取得通过结果。最后一次全量 77/80，3 个 CLI 子进程因本机 `VirtualAlloc failed` / `ncrypto::CSPRNG` 初始化失败；关闭本轮浏览器和临时服务后按测试名重跑 3/3 通过。首次新增接口后的路径数断言已从 23 同步为 24，对应 Web 10/10 通过 |
| 配置保存 | 新测试覆盖空白可选字段清空、错误 App ID/域名/环境变量名拒绝时原配置与 Secret 保持不变 |
| CLI 登录 | 模拟发码后，在独立 Node CLI 进程完成授权；用户信息正确，临时授权被移除，stdout 不含测试 access token；变更 App ID 后旧会话拒绝继续 |
| 飞书视图 | 模拟接口确认创建/复用 3 个视图、按 display_state 分栏、资料待处理按字段/正文/附件非成功或空值筛选；重跑不重复创建 |
| 同步状态 | 混合成功/失败汇总为 partial，不借用任一任务的成功 URL/时间；module/state/area 筛选准确，中断状态在详情降级为 partial |
| Web 实际交互 | Playwright + Edge，临时配置与模拟飞书响应：只填 App ID/Secret，租户域名留空可保存；点击「授权登录」后自动显示“用户授权完成，已保存用户令牌”和“已授权：本地测试用户”，未再点击完成确认。Chrome headless 工具启动超时，切换 Edge 后完成验证 |
| 文档与索引 | 本轮相关 Markdown 的 155 个本地链接检查无缺失；TaskBar 查询确认 BOARD/BACKUP/SCHEDULE/ARCH/READ 的 ID、分类、active 状态与更新后的下一步，未上传任务材料 |

接口依据：官方视图 create/patch Markdown 文档，以及官方 lark-cli `base +view-set-group --dry-run` 输出的 v3 group 路径和 `group_config`。新用户设备码默认申请两项视图权限；自定义 scope 配置仍由用户维护。

真实平台边界：本轮未使用真实账号登录、创建 Base 或写视图/正文。实际租户的 v3 分组权限、图文/附件阅读、网页与手机效果仍须验收。按现有任务契约保留 active；未申报整包完成或归档。`docgov inspect` 可读取当前任务，但整包历史审查材料仍超过 600 KB 上限，本轮未放宽上限或生成局部通过结论。


## 2026-11-19 同步进度与整项目上传

### 目标

同项目一键上传要有入口；上传过程要能看见进度——全局入口看整体，单任务执行后能聚焦到该任务看逐文件上传情况。

### 调整

| 项 | 调整前 | 调整后 |
| --- | --- | --- |
| 进度载体 | 只有 `sync_results`（开始写一次空 message 的 `running`，结束才写结果） | 新增 `sync_runs` 表 + `src/sync-progress.ts`：任务 × 阶段 × 文件三级快照，每次变化即落库，保留最近 5 次 |
| 文件粒度 | `result.files` 只在 `finish()` 阶段逐条 push | `publish` 收 `onFiles`，prepare 阶段每文件先 `start` 后终态，正文阶段报当前文件 |
| 文件总数 | 随上传进度增长，分母在变 | 开跑前按材料清单铺满，`counts.files` 从第一秒即为真值 |
| 进度查询 | 无 | `GET /api/sync/progress`，返回快照与 `counts`；进程已退出仍标 running 时降级 `partial` |
| 前端入口 | 只有任务详情里的单任务同步 | 顶栏加「上传进度」「上传整项目」；任务详情执行后自动打开进度并定位该任务 |
| 项目级上传 | 只有 CLI 支持（`sync --project`） | `SyncPreviewPanel` 不传 `taskId` 即整项目，新增 `ProjectSyncDialog` 复用同一面板 |

### 结果

| 项 | 状态 | 依据 |
| --- | --- | --- |
| 逐文件上报顺序 | 通过 | 新用例 `publishing reports one start and one terminal event per file in each phase`：4 个文件 prepare 阶段 start 与终态顺序一致、无 failed、字节数均 > 0；body 阶段只覆盖 `.md` 且 start/success 成对 |
| 快照可回读 | 通过 | 新用例 `sync persists a queryable run snapshot with per-file outcome`：整项目触发后 `status=success`、`counts.files=4/filesDone=4`、每项终态、`currentFile=null` |
| 进度不等于成功 | 通过 | `settleRun()` 对「进程已退出但 status 仍是 running」的运行为 `partial` 并写明「结果未确认」，不判成功 |
| 空状态与范围 | 通过 | `web.test.mjs`：无运行时 `/api/sync/progress` 返回 `run: null`；整项目触发（不带 taskId）后 `scope.taskId=null`、`counts.tasks` 与任务数一致、结束后无任务残留 running/uploading |
| 契约生成 | 通过 | `npm run openapi` 生成 `SyncRun`/`SyncProgress`，路径数 22 → 23，用例断言 `/api/sync/progress` 与 `SyncRun.counts` 均在文档里 |
| 前端类型与构建 | 通过 | `vue-tsc --noEmit`、`vite build`（随 `npm test` 执行）通过 |
| 真实页面渲染 | 通过（合成数据） | 起本地服务 + 无头 Chrome（CDP）实点：顶栏「上传进度」「上传整项目」均在；进度弹窗显示「上传字段与附件 · 正在处理 …/verification.md」、任务 2/4 与文件 4/10·失败 1 两条进度条均按 50% 填充（实测 386/772 px）、展开后逐文件显示 17.7 KB 已上传 / 25.5 KB 上传中 / 471.0 KB 待上传；失败任务行显示「飞书 failed：附件上传被拒（20 MB 上限）」 |
| 整项目入口 | 通过（合成数据） | 选中项目后点「上传整项目」：弹窗标题为「上传整项目 · taskbar」，范围内文案为「taskbar / 项目内全部任务」，预览、目的地下拉与两张目的地卡片复用单任务面板；未选项目时按钮禁用并提示「先选择一个项目」 |

> 页面走查用的是临时状态库（项目根指向真实 `docs`，飞书目的地关闭，并种入一份合成 run 快照），没有向真实飞书发起任何上传。

```text
npm test            → # tests 74 / # pass 74 / # fail 0
npm run typecheck   → 通过
npm run lint        → 通过
npx prettier --check src web tests → 通过
```

### 未验证与残余风险

- **真实飞书账号未跑**：逐文件进度只在本地假远端（`fakeFeishu`）验证过；真实网络下 350ms 写节流会让单文件停留更久，进度时序需在真机上看一眼。
- **单任务自动聚焦未实点**：`SyncPreviewPanel` 执行成功后 `openProgress({projectId, taskId})` 打开并高亮该任务，走查时没有真实上传可触发，只做了代码路径检查；`.focused` 高亮与自动展开属于未在浏览器里点过的一处。
- **仍是文件级而非字节级**：`upload_all` 一次传整个文件，中途没有回调点，20 MB 内拿不到百分比；要做百分比得换分片上传，代价是重做基于 file_token 的幂等覆盖，本轮不做。
- **CLI 无进度输出**：`taskbar sync` 仍阻塞到结束一次性打印 JSON，看不到中途状态；本次进度只服务 Web。
- **保存飞书配置仍复用同一把锁**：`/api/sync/status` 那 1–2 秒仍会显示「同步中」，进度面板不受影响（它读的是 run 表，配置保存不写 run），但两处判定口径尚未统一。
- 无取消、无失败子集重试，中断后只能整轮重来（幂等覆盖保证不会重复建对象）。

## 2026-11-18 权限清单入口与弹窗基础组件

### 目标

全局配置页要能直接看到「需要哪些权限」并跳到飞书申请，链接必须带 App ID；先把弹窗外壳抽成公共组件，风格与现有页面一致后再做新弹窗。

### 调整

| 项 | 调整前 | 调整后 |
| --- | --- | --- |
| 弹窗外壳 | 只在 `ProjectDestinationDialog` 内，遮罩/标题/Esc/底部区各写一遍 | 抽成 `web/components/BaseDialog.vue`：遮罩、标题栏、关闭、Esc、滚动锁、`footer` 插槽统一提供 |
| 项目目的地弹窗 | 自带 60 行外壳样式 + 本地 keydown | 改用 `BaseDialog`，只剩内容样式；Esc 由外壳统一处理 |
| 权限清单 | 只在指南 §2.1 的表格里，页面仅有一段长文案 | 新增「查看所需权限」弹窗：按组列出 scope / 用途 / 调用接口 / 实测提示，标注必填、按需、可选 |
| 申请链接 | 只在报错时由 `FeishuError` 带出 | 弹窗按当前 App ID 现拼 `open.feishu.cn/app/{appId}/auth?q=…`；未填 App ID 只展示清单不出链接 |
| 授权范围 | 硬编码在 `auth.ts` | 统一在 `src/adapters/feishu/permissions.ts`，`defaultUserScopes` 取 `default=true` 的项（仍是原 15 条，不扩大申请） |
| 单一来源 | 文档、页面、`auth.ts` 三处各写一份 | 代码 `permissionGroups` → `/api/settings/feishu.permissions` → 弹窗；文档 §2.1 与之同源 |

### 结果

| 项 | 状态 | 依据 |
| --- | --- | --- |
| 清单接口 | 通过 | `/api/settings/feishu` 返回 8 组 22 项，必填 14 项；`base:record:retrieve`、`docx:document.block:convert` 均在列且带提示 |
| 默认授权范围不变 | 通过 | `requestedScopes()` 仍是原 15 条 + `offline_access`，改结构不改申请面 |
| 清单一致性 | 通过 | 新增用例：scope 不重复、格式合法、标「必填」的必须落在默认授权范围、两条专项权限必须在列 |
| 前端编译 | 通过 | `vue-tsc --noEmit`、`vite build` 通过；新组件随全局配置页打包 |
| 弹窗渲染 | 通过 | 用 Vite SSR 管线加载真实 SFC 渲染：22 项 / 必填 14 / 分组与提示齐全 / 链接形如 `open.feishu.cn/app/cli_…/auth?q=…&token_type=user` / 未填 App ID 时不出链接并给出提示 |
| 弹窗抽离无回归 | 通过 | 同一管线渲染 `ProjectDestinationDialog`：只有一层 `.backdrop`、`role=dialog`、`aria-labelledby` 正常、标题与「保存并启用 / 检查连接」仍在 |
| 真实浏览器点击 | 未执行 | 本轮未起 dev 实例；Esc 关闭、背景滚动锁、点击遮罩关闭这三条交互只经代码路径检查，需下次起服务时点一遍 |

```text
npm test            → # tests 72 / # pass 72 / # fail 0
npm run lint        → 通过
npm run format:check→ 通过
GET /api/settings/feishu → permissions: 8 组 / 22 项 / 必填 14
```


## 2026-11-18 提交链路：身份解析与权限前置检查

### 背景

在 `npm run dev` 实例（API 4317 / Vite 5173，当时开发配置为 `examples/config.json`，现已迁至仓库根 `.taskbar/config.json`）里手动点「执行本次同步」没有任何可见反馈。查库发现 12:58 与 12:59 两次尝试都留了记录，失败原因均为「缺少 App ID」，但同一时刻「接入检查」却显示通过。

### 根因

| # | 现象 | 原因 |
| --- | --- | --- |
| 1 | 提交必失败于「缺少 App ID」 | `application/sync.ts` 直接 `new FeishuClient(destination)`，构造函数只从环境变量取 appId；`integrations.feishu.appId` 从未传入。`feishu-setup.ts` 走 `sourceFor`，所以检查能过、提交必挂 |
| 2 | 点按钮像没反应 | 未生成预览时按钮禁用且无提示；提交后失败文案与上一次完全相同，界面看不出变化 |
| 3 | 检查通过但提交失败 | `check` 只验 `fields`，不验记录检索；缺 `base:record:retrieve` 时字段可读、记录不可读 |

### 调整

| 项 | 调整前 | 调整后 |
| --- | --- | --- |
| 同步身份解析 | 只读环境变量 | 复用 `sourceFor`：`integrations.feishu.appId` → 项目级旧字段 → 环境变量 |
| 授权范围 | 有 `base:record:read` | 补 `base:record:retrieve`（记录检索只认 `bitable:app` 系或它） |
| 权限错误识别 | 只解析 `99991672` | 同时解析 `99991679`，附所需 scope 与申请链接 |
| 接入检查 | 只验字段与目录 | 增加「读 1 条记录」探测，缺权限在提交前暴露 |
| 提交按钮 | 禁用无说明 | 显示具体原因（未预览 / Git 未接入 / 飞书未启用 / 同步中） |
| 提交后反馈 | 静默刷新 | 「已提交同步请求，正在等待结果…」→ 轮询至结果变化 → 「同步结束 — 飞书 失败：…」 |

### 权限缺口实测顺序

按真实提交的实际顺序记录。每一步都在前一步通过之后才失败，所以单次检查不足以判断权限是否齐备。

| # | 触发点 | 报错 | 缺的权限 | 结论 |
| --- | --- | --- | --- | --- |
| 0 | 初始化 | `缺少 App ID` | 非权限问题：`sync` 只读环境变量 | 已修，见上表 |
| 1 | `POST .../records/search` | `99991679`，`required one of: [bitable:app, bitable:app:readonly, base:record:retrieve]` | `base:record:retrieve` | `base:record:read` 不覆盖检索 |
| 2 | `GET /drive/v1/files`（「从账号选择」） | `99991672` | `drive:drive:readonly` 或 `space:document:retrieve` | 只影响选目的地，可退回粘贴链接 |
| 3 | `POST /bitable/v1/apps`（新建 Base） | `99991672` | `bitable:app` | 仅新建时需要 |
| 4 | `POST /drive/v1/files/create_folder` | `99991672` | `space:folder:create` | 建任务文件夹需要 |
| 5 | `POST /docx/v1/documents/blocks/convert` | `99991679`，`required: [docx:document.block:convert]` | `docx:document.block:convert` | 缺它正文只能建出空文档 |
| 6 | 字段写入 | `字段 display_state 缺少预先配置的单选值: active` | 非权限问题：机器状态写进中文单选列 | 已修，见下节 |

补充事实：

- 第 1、5 条都发生在「已能读表、已能写字段」之后，说明飞书把 `records/search` 与 `blocks/convert` 归为独立权限，不随 `base:record:read` / `docx:document:write_only` 授予。
- 用户令牌的 scope 是授权时快照。补完权限后仅发布版本不够，还要在全局配置重新授权；否则报错与补权限前完全一致（本轮因此重复失败一次）。
- 全量权限对照与报错码解释见 [飞书接入配置指南 §2.1](../../SOP/飞书接入配置指南.md#21-权限清单) 与 [§2.3 报错对照](../../SOP/飞书接入配置指南.md#23-报错对照)。

### 字段值口径（同轮修复）

权限打通后接连暴露两处「机器值写进中文单选列」的问题，都属于口径不一致：

| 现象 | 原因 | 调整 |
| --- | --- | --- |
| `字段 display_state 缺少预先配置的单选值: active` | 看板「任务状态」是中文单选（进行中/已验收…），代码直接写 frontmatter 机器状态 `active` | 新增 `states.ts` 作为唯一映射；`publish` 写 `stateLabel(...)`；`fieldPlan` 的选项改为由该映射生成 |
| `字段 backup_status 缺少预先配置的单选值: not_configured` | 发布分项状态是机器值（success/partial/…），单选列只收中文（成功/部分完成/失败/未覆盖/不适用） | `config.ts` 新增 `statusLabel`；四处状态列统一转换，库里仍记机器值 |
| 未知状态会污染词表 | 单选列写入未知值会被飞书自动建选项 | `display_state` 允许扩项（看板状态会随生命周期增加）；发布状态列仍按固定词表校验，写错直接报错 |
| 一次权限失败刷屏 9 条同样错误 | 每个文件各拼一段 | `collapse()` 同因合并为「N 个文件（含 xxx）：原因」，单条错误保持原样 |

### 结果

| 项 | 状态 | 依据 |
| --- | --- | --- |
| 同步能拿到全局配置里的 appId | 通过 | 新增「sync resolves the App ID from global integration settings, not only the environment」 |
| 检查能提前发现缺记录权限 | 通过 | 新增「access check surfaces a missing record-read scope before the first submit」 |
| 任务状态写中文 | 通过 | 新增「board state column receives the Chinese label instead of the machine state」；真实记录回读为「进行中」 |
| 发布状态写中文 | 通过 | 测试 fixture 的单选词表改为与 `fieldPlan` 一致，不再比线上宽松 |
| 真实提交已打到飞书 | 通过 | 失败信息由「缺少 App ID」→ `records/search` → `backup_status` → 现在只剩 `blocks/convert` |
| 字段与附件分项 | 通过 | 真实记录回读：字段=成功、附件=成功、任务文件夹与任务正文链接已写回 |
| 正文分项 | 未通过 | 缺 `docx:document.block:convert`，见未完成项 |

```text
npm test            → # tests 71 / # pass 71 / # fail 0
npm run lint        → 通过
npm run format:check→ 通过
POST /api/sync（Origin 同源）      → 202 accepted
GET  /api/sync/status              → feishu partial：fields=success body=partial attachments=success
POST /api/integrations/feishu/check→ ok=false，直接给出缺的 scope（修前为 ok=true）
```

### 未完成项

- **还缺一个正文权限**：`POST /docx/v1/documents/blocks/convert`（Markdown → 原生块）需要 `docx:document.block:convert`。开通并发布版本后，需在「全局配置」重新授权一次用户身份（令牌 scope 是授权时快照）。
- 首轮提交仍需人工确认：任务文件夹、任务正文两个链接已生成，但正文内容尚未写入（转换未通过），需在权限补齐后重跑核对阅读效果。
- 授权范围由 `TASKBAR_FEISHU_SCOPES` 覆盖时，需自行包含 `base:record:retrieve` 与 `docx:document.block:convert`。

## 2026-11-18 引用与附件的容缺口径

### 背景

本机滚动预览显示 19 个任务（33 条）带"必要材料缺口"，且 81 个任务有普通引用提示。核对后确认多数阻断来自判定口径而非材料真缺：源码/配置/日志引用被当作必要附件、`codex://` 自定义 scheme 与 `D:/` 盘符路径被判成越界、正文链接降级与锚点被直接计入 partial。飞书只承担可读正文与必要素材，不需要按 Git 原字节口径要求同一套材料。

### 调整

| 项 | 调整前 | 调整后 |
| --- | --- | --- |
| 必要材料判定 | 扩展名白名单外的一律算必要 | 仅内嵌图片与二进制附件（pdf/docx/xlsx/pptx/zip/7z/rar/tar/gz/csv/mp3/mp4/wav/mov 及图片格式）算必要；代码、配置、日志、普通文档一律提示 |
| 外部 URL | `scheme:` 一律判越界 | 仅 `scheme:` 且非盘符视为外部 URL，不产生缺口；盘符路径按本地路径解析 |
| 项目外引用 | 计入 `unresolved` 阻断 | 计入 `references` 提示，理由写明"未拉取；需要时显式加入 materials" |
| 正文链接降级 | 计入 `issues` → `body=partial` | 计入 `notes`：保留路径说明，正文仍为 success；Mermaid 写入失败、图片上传失败仍为 partial |
| 正文内嵌素材失败 | 计入 `attachments`，与上下文附件混在一起 | 计入正文问题（`body=partial`）：缺图、图表为空、图片回读不一致都属"飞书支持范围内的检测项" |
| 提交成功判定 | 任一附件缺口即 partial | 字段与正文可读即 success；上下文附件缺口只体现在 `attachments_status` 与 `sync_message` |
| 结果文案 | 无 | `sync_message` 追加"N 处引用降级为路径说明"与"N 项附件未随飞书交付，完整上下文以原件或 Git 为准" |

### 结果

口径确认（用户 2026-11-18）：线上只需能读计划正文；完整上下文不必由飞书承担，后续推送到其他机器也不以飞书为来源。飞书支持范围内的能力仍逐项检测、如实报告，包括 Markdown 转换、单元格、图片/Mermaid 写入与回读、20 MB 素材上限、1000 块插入上限。

| 项 | 状态 | 依据 |
| --- | --- | --- |
| 真实项目预览缺口收敛 | 通过 | 102 个任务：19 → 2 个任务、33 → 2 条缺口；TB-ARCH-001 的设计稿 DOCX 与 `base-20261024-failed-item-flow-copy` 的确认截图保留 |
| 跨任务链接不影响提交状态 | 通过 | `tests/feishu.test.mjs` 新增「links outside the publish set degrade to notes without failing the body」 |
| 代码/日志/配置/scheme 不阻断 | 通过 | `tests/materials.test.mjs` 新增「code, logs, config and custom-scheme links never block Feishu delivery」 |
| 必要图片与附件仍被识别 | 通过 | `missing or unselected images and attachments remain required and are not auto-selected` 保持；缺口记入 `attachments_status`，不再阻断整条记录 |
| 附件缺口不阻断正文提交 | 通过 | `publish` 的 `successful` 只取正文问题；文案列出"N 项附件未随飞书交付，完整上下文以原件或 Git 为准" |
| 正文素材失败仍为 partial | 通过 | `image and final status failures remain partial...`：缺图/图表为空/回读不一致仍判 `body=partial` |
| 越界安全边界不变 | 通过 | 越界仍不读取，仅从阻断降为提示；junction/符号链接仍阻断（`selection is explicit and external paths and junctions are not traversed`） |

```text
npm test            → # tests 68 / # pass 68 / # fail 0
npm run lint        → 通过
npm run format:check→ 通过
node dist/cli.js sync --dry-run → 有缺口任务 2、缺口 2、引用提示 436
```

### 未完成项

- **真实发布仍未执行**：本机 `config.json` 没有项目级飞书目的地（`enabled=false`，无 appToken/tableId/folderToken），集成视图 `appId` 为空；用户令牌 access 已于 2026-11-18T11:33Z 到期，refresh 可用至 11-25，但刷新需要 `client_id`。实际值只在 `~/.lark-cli/config.json` 查到（本记录不抄录），按既定约定未自动导入 TaskBar 配置。缺 appId 与目的地，因此只能验证到"可提交"而非"已提交"。
- 任务级材料声明尚未支持：现在只有项目级 `materials`，把某个任务引用的外部目录拉进来会同时进入该项目所有任务。是否改为 README frontmatter 声明任务级材料，待确认。
- 未验证：真实 Docx 正文中链接降级后的阅读效果、`sync_message` 文案在表格中的长度表现。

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
| 新建文件夹（父目录缺省为根） | 通过 | `creating a folder falls back to the drive root as parent` |
| 新建 Base 写入全部受管字段（说明写键名、单选带选项、建「任务」表） | 通过 | `creating a base writes every managed field with canonical keys` |
| 旧配置（无 `integrations`、项目级 `identity.appIdEnv`） | 通过 | 既有 `tests/feishu.test.mjs` 11 项全部通过 |

### 命令与输出摘要

```text
npm test            → # tests 63 / # pass 63 / # fail 0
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
- 浏览与新建：`setup.ts` 的 `root()/files()/createTable()`、`feishu-setup.ts` 的 `browse()/createFolder()/createBase()`、`client.ts` 的 `FeishuError.scope` 与 `parseScopeRequest()`；端点为 `GET /api/settings/feishu/drive`、`POST /api/settings/feishu/drive/folder`、`POST /api/settings/feishu/base`；CLI 为 `feishu browse|create-folder|create-base`。
- 修改：`src/config.ts`（`integrations.feishu`）、`src/types.ts`、`src/adapters/feishu/{config,client}.ts`、`src/application/feishu.ts`、`src/api/schemas.ts`、`src/server/routes.ts`、`src/cli.ts`、`web/api/{client,types}.ts`、`web/components/{FeishuConnection,ProjectSidebar}.vue`、`web/pages/TaskWorkspace.vue`。
- 删除：第一版单页 `web/components/SettingsPage.vue`，内容拆为全局页与项目弹窗。
- 既有 `settings()` 结构、`FeishuPublisher` 发布链路未改；`target()` 依赖的 `client.appId` 由 token 来源提供，行为不变。

### 界面调整后复跑（同日）

侧栏全局配置 + 项目目的地弹窗改造完成后复跑：

```text
npm run typecheck   → 通过（含 vue-tsc，4 个改动组件与 1 个新弹窗无类型错误）
npm run lint        → 通过
npx prettier --write → 4 个组件重排格式后 format:check 通过
npm test            → # tests 63 / # pass 63 / # fail 0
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
| 真实后端的「从账号选择」 | 通过：`/api/settings/feishu/drive` 200 返回 `permission`，界面渲染「需要权限…／去开放平台开通 ↗／重新读取」，无 JS 报错 |
| 真实后端的读取失败提示 | 通过：红条只留「GET /bitable/v1/apps/… 失败 (HTTP 400, code 99991672)」，其下一行「缺少应用权限：bitable:app:readonly… · 去开放平台开通 ↗」，链接可点 |
| 选择器「新建」行 | 通过：输入框 + 单行按钮（140×39，不换行），下方说明文案随页签切换 |
| 新建 Base 真实后端 | 通过：`POST /api/settings/feishu/base` 返回 400 `99991672`（缺 `bitable:app` 等），界面显示错误与申请链接，**未产生任何远端写入** |
| 新建 Base/文件夹成功路径 | 通过（拦截响应）：Base 回填链接并提示「写入 4 个受管字段。还差文档根文件夹…」；文件夹回填后自动触发「读取表与字段」并渲染映射区 |

### 真实实例只读探测（2026-11-17）

本机已配置应用身份（App ID `cli_aa4f01...`，租户 `dcnvno78mjgq.feishu.cn`，Secret 在本机凭据文件）。只读探测结果：

| 接口 | 结果 |
| --- | --- |
| `oauth/v3/token`（client_credentials） | 通过，取到应用 token |
| `drive/explorer/v2/root_folder/meta` | 200，返回根目录 token |
| `drive/v1/files`（`order_by=name&direction=asc`） | 400 `99992402` field validation failed —— **参数非法，已修**：该接口只接受 `order_by=EditedTime\|CreatedTime`、`direction=ASC\|DESC` |
| `drive/v1/files`（`order_by=EditedTime&direction=DESC`） | 400 `99991672`，缺 `drive:drive` / `drive:drive:readonly` / `space:document:retrieve`，响应含官方申请链接 |
| `bitable/v1/apps/{token}/tables`（示例 Base） | 400 `99991672`，缺 `bitable:app:readonly` / `bitable:app` / `base:table:read` |
| `wiki/v2/spaces` | 400 `99991672`，缺 `wiki:wiki` / `wiki:wiki:readonly` / `wiki:space:retrieve` |

结论：**凭据与 token 交换可用，但该应用尚未开通任何数据权限**（多维表格、云空间、wiki 全部 99991672），所以"读取表与字段 → 保存"在真实 Base 上仍走不到；界面与 CLI 会把所需 scope 和官方申请链接直接给出，开通并发布版本后无需改代码。**未执行任何远端写操作**（未建字段、未建 Base、未发布、未同步）；示例 Base 的字段列表来自此前用 lark-cli 的只读核对，不是本轮产品链路。

上一轮记录过"本机外网出口中断"，本轮已恢复：`taskbar feishu browse` 与页面上的「从账号选择」都能真实打到飞书并拿到上述响应。

- 本地服务 `taskbar web --port 34631/34633` 启动成功，`/` 与 `/api/settings/feishu` 正常，跨源写请求被拒绝。
- 截图为临时产物（`.workbuddy/tmp/`，已加入忽略），不入库；**开通权限后用真实 Base 的映射展示仍未目视**。

### 建表接口的真实行为（2026-11-17，用户身份）

运行中的进程「新建多维表格」在 `POST /bitable/v1/apps/{token}/tables` 报 HTTP 200 + `1254001 WrongRequestBody`。用本机用户身份在该次已建好的 Base（`TmQrbw...`，名 `Taskbar`，只有默认「数据表」）上逐项拆解请求体：

| 请求体 | 结果 |
| --- | --- |
| `{"table":{"name":"任务"}}` | 200 成功，视图名为默认「表格视图 1」 |
| `{"table":{"name":"任务","default_view_name":"全部任务"}}` | 200 `1254001 WrongRequestBody` —— **本次故障原因** |
| 同上但视图名换成 ASCII（`All tasks` / `View1`） | 同样 `1254001`，与中文无关 |
| `{"table":{"name":"...","default_view_name":"","fields":[]}}` | 400 `1254021 View name cannot be empty.`（空串另有专门校验） |
| `{"table":{"name":"...","default_view_name":"全部任务","fields":[{"field_name":"标题","type":1}]}}` | 200 成功，视图名确为「全部任务」 |
| 顶层写 `name` / `default_view_name`（不套 `table`） | 200 `1254001` |

结论：**`default_view_name` 必须与至少一个 `fields` 一起提交**；只给视图名、或给空 `fields` 都会被判请求体非法，与 app_token、权限、身份无关（同 Base 的只读接口正常）。已把 `Setup.createTable()` 改为建表只提交 `table.name`，再用 `GET .../tables/{tableId}/views` + `PATCH .../views/{view_id}` 把默认视图改名为「全部任务」，这两个调用已在上述 Base 上真实跑通（`表格视图 1 → 全部任务`）。

探测确实在真实账号写过：共创建 `probeB`、`probeD`、`probeG` 三张探测表（另有一次 `fields: []` 未创建），已全部 `DELETE`，Base 内只剩默认「数据表」。该 Base 是那次失败请求留下的空壳（名 `Taskbar`），保留待用户决定删除或复用。

### 换表、检查连接与建表残留（2026-11-18 修复）

用户实测三个问题：换多维表格后报 `该多维表格没有数据表 tblVGUlo5P76ngSb`；改了地址点「检查连接」仍是旧地址且保存不了；新建出来的表是飞书默认格式并多出残留列。

| 现象 | 根因 | 修复 |
| --- | --- | --- |
| 换表后报"没有数据表 tbl…" | 弹窗把已保存的 `tableId` 回填后不再失效，换链接、新建 Base 后仍带着旧表 ID 去 `inspect`/`import`；表 ID 不跨 Base 通用 | 前端 `useBase()`/`watch(baseLink)` 在 Base 变化时清空 `tableId`；后端 `inspect()` 依次回退：链接 `?table=` → 唯一的数据表 → 报错列出可选表 |
| 「检查连接」查旧地址、保存失败 | 该按钮只传 `projectId`，读的始终是已保存配置；改表单后不变。保存失败是上一行的旧表 ID 卡住 `apply → inspect` | 表单与已保存目的地不一致（`dirty`）时禁用检查并提示先保存；保存路径不再带旧表 ID |
| 新建 Base 呈现飞书默认表 + 残留列 | 新建 Base 自带一张默认「数据表」；原实现又建一张「任务」表且只传 `table.name`，飞书先补一列默认「文本」作索引列（索引列不能删除/移动/隐藏），再逐个追加受管列 | `Setup.createTable()` 改为 `fields` 与 `default_view_name` 一次提交，首列取「任务标题」（文本，满足索引列类型限制）；建好后删除飞书自带的默认表，返回 `removed` / `residue` |

- 建表请求体若被拒（`1254000`/`1254001`，例如租户不接受 `fields[].description`），去掉字段说明重试一次；映射退回按约定中文列名匹配。网络中断不重试，避免建出重复表。
- 默认表删除失败不阻断建 Base，表名进 `residue`，弹窗提示手工清理；已有表的未识别列仍以「N 个未识别的远端字段（不会写入，可手工删除）」列出。
- 本轮新增/改写 3 项用例：`creating a base lays out our table first and removes the built-in one`、`a rejected field description falls back to the same table without it`、`a table id from another base falls back instead of blocking inspection`；`npm test` 66 项通过，typecheck/lint/format:check 通过。
- **未在真实账号执行**：新表首列索引列、默认表删除、19 列原子建表均按官方接口约定实现，需在开通 `bitable:app` 的应用上真机跑一次「新建 Base → 回读映射」，同时确认建表 `fields` 是否接受 `description`（若被拒会走无说明回退，映射仍可用）。

### 未完成项与残余风险

- 设备码授权端点按 lark-cli 1.0.98 的实现取 `accounts.feishu.cn/oauth/v1/device_authorization` + `/oauth/v3/token`（`grant_type=urn:ietf:params:oauth:grant-type:device_code`）。**未在真实应用上跑通一次完整授权**，端点或参数若有出入，需要按实际报错调整，备用入口是粘贴用户令牌。
- `import` 只在模拟响应下验证；未用真实 Base 跑过"读取表/字段 → 自动映射 → 保存"——2026-11-17 实测该应用缺 `bitable:app:read` 等数据权限，需先在开放平台开通并发布版本。
- `createMissingFields` 的真实建列请求未执行。
- 新建文件夹与新建多维表格（含写入受管字段）此前只在假响应下验证。2026-11-17 起「建表 → 重命名默认视图 → 写受管字段」已在真实 Base 上分段跑通（见上一节），但**完整链路（建 Base → 建表 → 写 19 个受管字段 → 回读映射）尚未在真实账号一次性执行**；建文件夹的真实调用仍未执行。
- 应用身份与用户身份都未做真实发布；写权限、附件覆盖、查看者阅读仍未验收。
- 本机凭据为明文 JSON，仅靠文件权限保护；非 Windows 平台未做额外保护。
- **审查材料超过单次上限**：`docgov inspect` 报告任务包的审查快照约 606 KB / 63 项，超过 600 KB 上限，因此 `gate_ready` 为 false。已把 `review_scope` 从整个 `packages/taskbar-cli/web` 收敛到 `web/components`、`web/pages`、`web/composables`、`web/utils` 与 `web/api/{client,types}.ts`（排除生成物 `schema.d.ts` 与构建产物），仍差约 6 KB。要正式送审需二选一：把 scope 进一步收到本轮 diff 触及的文件，或按"配置中心 / 发布链路"拆成两个可独立验收的任务。本轮未请求审查，故未改动拆分结构。

### 设计输入（非产品链路）

2026-11-17 用已登录的 `lark-cli 1.0.98` 只读核对了示例 Base：`base +table-list`、`+field-list` 返回 22 个字段，其中 `title`、`priority`、`last_sync_at` 等规范键名保存在字段说明里，`folder_url`（"任务文件夹"）的说明是样例文字而非键名。据此确定"说明优先、名称兜底"的映射顺序，并保留"未识别字段"提示。该核对只用于确认映射依据，产品运行不解析 lark-cli 的凭据或缓存。
