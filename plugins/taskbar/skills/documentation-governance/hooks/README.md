# 可选项目 Hook

只有用户要求自动收尾时安装；不是每次 Skill 调用的前置动作。
先按 [适配说明](../references/harness-adapters.md) 配置实际可用 reviewer。

UserPromptSubmit 只绑定当前提示里的任务路径；Stop 只在已绑定、无后台任务、非递归且最后回复有独立行 `DOCGOV_COMPLETE` 时执行候选验收。
候选验收必须经过实际低成本实现审查；普通结束不推进。高级复检不由 Hook 自动授权。
无提炼无需额外收据；异常允许对话结束但不归档。有限返工和重复事件保护由共享核心维护。

安装器生成 120 秒 Hook 进程超时；随后原生 reviewer 的等待与停止由宿主管理，该超时不限制模型审查时长。旧配置应显式重装，不绕过宿主信任。

## 统一目录职责

已实现适配的端统一放在 `hooks/<harness>/`，以 `adapter.json` 为查找入口。该文件是 docgov 自己的安装与协议选择定义；不是宿主原生配置，也不是 Agent Plugins 标准清单。安装器和协议转换读取同一份定义，按目标格式生成宿主文件。

```text
hooks/
├── codex/adapter.json          # 命令型：配置路径、事件、启动和输出方式
├── claude-code/adapter.json
├── codebuddy/adapter.json      # 其他命令型端按同一方式组织
├── pi/
│   ├── adapter.json           # 扩展的安装位置、模板和运行入口
│   ├── entry.template         # 只替换源码 URI、Python、共享脚本路径
│   └── extension.mjs          # 宿主原生事件桥接
├── cline/                     # 同样包含定义、入口模板与扩展
├── opencode/
├── workbuddy/adapter.json     # 本地插件导出定义
├── dsh/
│   ├── adapter.json           # 标明原生 bundle 入口
│   ├── package.json
│   ├── cordis.patch.yml
│   └── index.mjs
└── run-core.mjs               # JS 扩展共用的 Python 进程调用
```

命令型宿主直接启动 `scripts/hook_entry.py`；扩展型宿主先加载 `.mjs`，再调用同一 Python 入口。`scripts/install_hooks.py` 保留配置合并、旧配置迁移与卸载；`scripts/adapters/native.py` 保留输入转换和输出编码；任务生命周期仍在 `scripts/core/`。旧安装命令与生成配置路径继续兼容，无需因为此次目录整理重新安装。

Copilot Cloud 读取 `copilot/adapter.json`，仅选择 Linux 启动方式，实际身份仍为 `copilot`。未确认的 Windsurf 旧版只有手工身份，尚无 `adapter.json`，不会被视为已实现自动适配。定义文件存在也不改变下表验收状态。

## 多端入口与验证边界（2026-11-27）

下表区分已写入的适配代码与真实产品验收。配置生成、SDK 测试和真实模型闭环不是同一结论。标记为部分接入的端仍属于 TB-HOOK-001 本期未完成范围。

| Harness 标识 / 运行面 | 安装或接入物料 | 当前处理与限制 |
| --- | --- | --- |
| `codex` | [adapter.json](codex/adapter.json) → `.codex/hooks.json` | 原 UserPromptSubmit/Stop 保持兼容；本轮回归测试，未重装到用户项目 |
| `claude-code` | [adapter.json](claude-code/adapter.json) → `.claude/settings.local.json` | 保留 command + args；跨工具导入出现其他端特征时拒绝冒用身份 |
| `pi` | `.pi/extensions/documentation-governance.ts` → [extension.mjs](pi/extension.mjs) | 1.6.0 的 input / before-settle、排队/取消/旧标记处理；真实 Loader/dispatcher 已测；边界没有其他扩展后台任务清单，因此标记只提醒，不推进验收；TUI/RPC 与 reviewer 待验 |
| `workbuddy` | `--plugin-dir` 导出 `.codebuddy-plugin/plugin.json`、`hooks/hooks.json` | 按本机 5.11.3 随包插件格式；最终文本和后台字段已核对，Stop 未暴露结束原因，自动验收关闭；桌面导入/触发待验 |
| `codebuddy` | `.codebuddy/settings.local.json` | Bash 命令、UserPromptSubmit/Stop、`continue:false` 转换；没有明确正常结束原因时仅绑定，不自动验收 |
| `dsh` | [Cordis bundle](dsh/package.json)，默认禁用 | 0.2.2-rc.5 临时 profile 加载及 pre-step 绑定已测；session/event 收当前回复，turn-stopping 检查当前轮；缺后台工作全貌时不验收 |
| `gemini` | `.gemini/settings.json` | BeforeAgent/AfterAgent、prompt_response 与 deny 接续转换；官方事件未给后台状态，实际默认仅绑定/提醒 |
| `cursor` | `.cursor/hooks.json` | beforeSubmitPrompt 绑定；afterAgentResponse 按 conversation/generation 保存一次回复，stop 消费；缺后台状态不自动验收；不向不支持的 prompt 输出注入上下文 |
| `copilot` CLI | `.github/hooks/documentation-governance.json` | camelCase 输入，exec/args；userPromptSubmitted 的命令输出被宿主忽略，绑定仍落盘；主 agentStop 缺最终文本，手工验收 |
| `copilot` Cloud | 安装器 `--harness copilot-cloud` 生成同位置 Linux 配置 | 是分发目标而非另一 Harness 身份；使用 python3 和仓库相对路径，skill 必须在 checkout 内；真实云端作业未运行 |
| `qwen` | `.qwen/settings.json` | UserPromptSubmit/Stop、最终回复、background_tasks/crons；真实信任加载、交互/非交互与 reviewer 待验 |
| `opencode` | `.opencode/plugins/documentation-governance/index.ts` → [extension.mjs](opencode/extension.mjs) | 当前 `@opencode/plugin` API 的 prompt 和 session instructions；卸载清理；未找到可安全接续的前置停止边界，自动验收未实现 |
| `cline` | `.cline/plugins/documentation-governance.mjs` → [extension.mjs](cline/extension.mjs) | SDK/Core 插件的 `/docgov-bind <路径>`、beforeRun 注入与 afterRun 正常结束观察；不从历史 snapshot 猜本轮输入，不自动接续；VS Code/桌面加载待验 |
| `kiro` IDE 1.x / CLI V3 | `.kiro/hooks/documentation-governance.json` | version:v1 / hooks 数组，命令 stdout 注入；主 Stop 数据与继续契约不足，手工验收。本机 2.2.2 不适用此物料 |
| `windsurf` / Cascade 旧版 | docgov 手工命令 | 未定位目标版本，未生成未经确认的旧版配置；不能用 Devin 文档重定向宣称兼容 |
| `devin` Local / CLI | `.devin/hooks.v1.json` | 顶层事件数组、prompt_id、block；主 Stop 没有最终文本，手工验收；两运行面待验 |

Copilot CLI/Cloud 和 Kiro IDE/CLI 使用产品身份：两者分别共用配置搜索路径，不能靠文件名伪造当前运行面。同一产品的运行面分别验收，仍与其他产品隔离 reviewer、pending 请求和绑定。

## Harness 身份从哪里来

docgov 以接入入口显式传给 Python 的 `--harness` 选择会话绑定和 reviewer 配置。下表记录当前各适配器的声明位置。宿主允许注入绑定上下文时，提示会给出相同的标识和手工参数。

| 声明入口 | 宿主标识 |
| --- | --- |
| 安装器生成的宿主命令配置 | `codex`、`claude-code`、`codebuddy`、`gemini`、`cursor`、`qwen`、`devin` |
| WorkBuddy 插件导出的 Hook 命令 | `workbuddy`。接入用的 `.codebuddy/settings.local.json` 路径由宿主共用 |
| Copilot CLI/Cloud 和 Kiro IDE/CLI 的生成配置 | 分别使用 `copilot` 和 `kiro`。安装目标 `copilot-cloud` 生成的命令仍传 `--harness copilot` |
| 原生扩展或 bundle 里的 Python 启动调用 | Pi、DSH、OpenCode、Cline 分别传 `pi`、`dsh`、`opencode`、`cline` |
| 手工 CLI | 主 Agent 根据实际会话传当前端标识。旧 Windsurf/Cascade 目前只有 `windsurf` 手工入口 |

Hook 收到可识别的冲突输入会跳过绑定和推进。检查项包括事件携带的 `harness`、Cursor 的 `cursor_version`、Copilot 的 `sessionId`，以及导入旧双端 Hook 时出现的 Devin `prompt_id`、WorkBuddy/CodeBuddy 共用的 `generation_id` 或无明确宿主的 `timestamp`。这些字段用于识别冲突，`generation_id` 无法区分 WorkBuddy 与 CodeBuddy。普通 shell 直接运行 docgov 时没有 Hook 事件，CLI 按显式参数选配置。派发前仍须核对请求身份与实际会话。

## 生成与卸载

从 skill 的 `scripts/` 定位命令。省略 `--apply` 只预览，不写配置；`all` 仅保持 Codex + Claude Code，绝不扩为所有新端。

```text
python <skill>/scripts/install_hooks.py --harness pi --repo <项目>
python <skill>/scripts/install_hooks.py --harness pi --repo <项目> --apply
python <skill>/scripts/install_hooks.py --harness pi --repo <项目> --action uninstall --apply
python <skill>/scripts/install_hooks.py --harness workbuddy --repo <项目> --plugin-dir <本地插件目录> --apply
python <skill>/scripts/install_hooks.py --harness copilot-cloud --repo <包含skill的仓库> --apply
```

WorkBuddy 导出不启用桌面插件，不假定 `.workbuddy/settings.json`；导入目标版本后需真实触发。卸载导出目录中的本工具 Hook 条目不会删除用户插件条目。项目扩展入口引用当前 skill 的绝对位置，移动 skill 后须显式重装。Cloud 物料不含本机 Python/源码绝对路径，云端须有 Python 及完整 skill。

DSH 使用包管理器在明确选择的 profile 中加载 [bundle](dsh/package.json)；不由普通安装器编辑 profile：

```text
dsh plugin --profile <目标profile> add <skill>/hooks/dsh
dsh --profile <目标profile> --patch <启用覆盖文件> --dump-config
```

覆盖文件按当前 profile 格式设置 `id: taskbar-documentation-governance`、`disabled: false` 和完整 `config: {python: <解释器>, hookScript: <skill>/scripts/hook_entry.py}`。包本身只有 Cordis 入口，Python 核心来自所配置 skill。停止使用时通过 profile 禁用该行或 `dsh plugin --profile <目标profile> remove taskbar-docgov-dsh`；不修改其他 profile。此次只有临时测试 profile，用户 profile 未安装。

## 部分接入端的手工路径

普通结束不推进。核对整包目标、真实验证和后台工作后，在当前宿主显式运行：

```text
python <skill>/scripts/docgov.py --docs-root <docs> bind --task <任务> --session <实际session> --harness <当前端>
python <skill>/scripts/docgov.py --docs-root <docs> report-complete --task <任务>
python <skill>/scripts/docgov.py --docs-root <docs> formal-review --task <任务> --harness <当前端>
```

`review_requested` 只表示材料就绪。主 Agent 依当前端真实可用工具执行和回填；没有原生 reviewer 时保留未验收状态，也可在用户明确整体验收后按原 `record-acceptance` 路径完成。不得启动第二个 CLI 模拟 reviewer。

## Agent Plugins 1.1 方向

`hook_entry.py --protocol portable --harness <真实端>` 仅提供当前需要的 UserPromptSubmit/Stop 语义转换。prompt 上下文键为 `additional_context`，请求接续为 `decision: continue`；无意见和故障时 stdout 为空。进程 cwd 可能是插件根，项目按事件 cwd 查找。

1.1 Working Draft Stop 不提供最终回复，也不证明子代理/后台全部结束，故该入口不自动验收；不会把原生 last_assistant_message 冒充标准字段。没有完整 Portable 插件发现/加载实现，不升级根 plugin.json，也不宣称完整 1.1 合规。

## 协议依据

- Claude/Codex：`https://code.claude.com/docs/en/hooks`、`https://learn.chatgpt.com/docs/hooks`
- CodeBuddy/WorkBuddy：`https://www.codebuddy.cn/docs/cli/hooks`、本机 WorkBuddy 5.11.3 随包 `cli/dist/codebuddy-lite-wb.mjs` 与 builtin 插件清单。
- Pi：本机 `@earendil-works/pi-coding-agent@1.6.0` 的 `docs/extensions.md` 和 `dist/core/extensions/types.d.ts`。
- DSH：`https://github.com/deepseek-ai/deepseek-harness` 的 agent/runtime-types、session/types、working-directory 及本机 0.2.2-rc.5 Loader。
- Gemini/Cursor/Copilot/Qwen：`https://geminicli.com/docs/hooks/reference/`、`https://cursor.com/docs/hooks`、`https://docs.github.com/en/copilot/reference/hooks-reference`、`https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/`。
- OpenCode/Cline：`https://opencode.ai/docs/build/plugins/server/`、`https://docs.cline.bot/sdk/plugins.md`、Cline 官方仓库 `sdk/packages/shared/src/agent.ts` 与 `sdk/packages/core/src/services/plugin-command-api.ts`。
- Kiro/Devin：`https://kiro.dev/docs/hooks/`、`https://kiro.dev/docs/hooks/types/`、`https://docs.devin.ai/cli/extensibility/hooks/lifecycle-hooks`。
- Portable：`https://github.com/agentplugins/agent-plugins-spec/blob/main/spec/1.1.0.md` §7.3.5、§7.3.8。
