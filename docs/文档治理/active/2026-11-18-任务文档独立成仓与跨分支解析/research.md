# 两个项目的文档与实现出处

## 建包前的实况（2026-11-18）

| 项目 | 本机核对结果 | 分仓时要保留的内容 |
| --- | --- | --- |
| TaskBar | 在 `D:/Programing/TaskBar/docs` 运行 `git rev-parse --show-toplevel` 返回 TaskBar 源码根。登记 checkout 当时位于 `feat/tb-board-001@c782be4`，标准目录下有 11 个包，均有 `task_id`。`git diff --name-status master HEAD -- docs` 可见当前分支独有的 DSH 包、本地看板的 dev 环境和拆包文档，以及同一飞书任务的 README/计划差异。另一个 `feat/feishu-lark-cli` 工作树还有未提交的索引、任务正文及未跟踪的飞书计划和调研 | 各分支独有任务、同 ID 的互补计划和验收事实、工作树中尚未提交的原件。只导入 master 或只导入当前 checkout 都会漏掉已观察到的材料 |
| Warehousing | `D:/Warehousing` 与 `D:/Warehousing/docs` 均无 `.git`，在 docs 中 `git rev-parse --show-toplevel` 报 `not a git repository`。BE、FE 是独立 Git 根。标准目录有 92 个包，81 个有显式 `task_id`，11 个沿用旧身份。50 个 README 声明 `review_repositories` | 目前实际文件、模块和选定材料、旧 ID 映射。历史只能从已有资料中取回，首次提交能建立现有文档的起点 |

`base-20261102-plc-debug-signals` 是跨仓样例。同一份 README 给 `Warehousing-Be.worktrees/plc-debug-signals` 和 `Warehousing-Fe.worktrees/plc-debug-signals` 分别列出 `base` 和 `scope`。移动文档后，若沿用“相对文档目录猜代码仓”的行为，可能找不到上述两棵树。TaskBar 也有类似风险：既有任务的非空 `review_scope` 指向源码，分仓后就近 Git 根会变成文档仓。

## 影响哪些读取与写回

| 操作 | 当前实现 | 独立文档仓的要求 |
| --- | --- | --- |
| 项目与任务发现 | `packages/taskbar-cli/src/config.ts` 用项目根匹配 cwd，`docsRoot` 为相对路径。`packages.ts` 在 `project.root/docsRoot` 下读取 active/archive，优先用显式 ID，其次是配置映射、SQLite 记录、旧目录派生值 | 代码 cwd 和内容根可分别登记，沿用原 `project_id` 和逻辑目录。可从文档仓、已登记的代码工作树或显式 `--project` 找到同一个任务 |
| 预览、附件、优先级及同步 | `materials.ts` 从任务目录及显式 `materials` 收集。`application/tasks.ts` 用 `project.root` 定位预览文件和写回优先级。`paths.ts` 检查真实路径并拒绝沿链接出界 | 路径相对于各自明确的根解析。读取正文、归档和优先级写回落在同一份文档上。资料备份和飞书的输入同样取自权威文档目录 |
| docgov 执行与审查 | 既有 `--docs-root` 可选任务树。当前 `scripts/core/evidence.py::capture` 从任务路径固定层级推导工作区。显式实现仓须在该根内，单仓缺省用任务目录的 Git 根 | 将“从哪里找任务”和“审查哪份实现”分开传入。`--docs-root` 已能解决前者。对后者保留每个实现仓的相对 scope 和有依据的起始 SHA |

## 推荐布局与选择理由

每个项目使用一个稳定的本地文档 checkout。TaskBar 可采用与源码仓并列的独立仓，保留 `docs/<模块>/{active,archive}`，从各代码 worktree 登记到同一个文档根。Warehousing 优先评估在**现有 `D:/Warehousing/docs` 原位**建立独立仓，直接以模块目录作为仓根下的内容，已有外部路径和大部分相对链接可继续使用。两种布局共享“一个项目一个文档根”的解析方式。

TaskBar 的任务中心、模块索引、任务包、相互引用的 SOP/reference 及必要附件一并导入。依赖现有 `docs/` 根设计稿时优先保留相对结构。确实随代码版本交付的开发手册可留在代码仓，改成能指出仓库和版本的引用。分支间如需记录不同实现进度，在同一任务里记录各实现仓、分支、适用范围和各自验证结果；整包只有一个正式状态。独立安装的 skill 仍以选定版本维护。

专用资料备份仓接收可取回的副本，文档仓承载日常编辑、生命周期与文档历史。两者可以各自启用。备份目标、取回与上传仍沿用 [TB-BACKUP-001](../../../同步备份/active/2026-11-08-原件备份与取回/README.md)。
