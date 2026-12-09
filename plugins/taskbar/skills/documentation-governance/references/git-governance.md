# 任务包 Git 治理

任务正文和正式状态仍由任务包/生命周期维护；Git 收尾记录阶段成果，不代替验收，不调用审查、归档、飞书上传或源码提交。

## 正式 checkout 与文档分支

独立 docs 仓保留一处正式 checkout（默认分支 `master`）。同项目的源码 worktree 通过共享的仓库本地配置 `docgov.docsRoot` / `docgov.docsBranch` 指向它；TaskBar 的 `root` 仍是代码根，逻辑 `docsRoot`、任务 ID 和材料路径保持不变。配置只在本机 Git common-dir 中，不进任务资料，也不按 remote 或目录名自动认领其他仓库。

```text
python <skill>/scripts/docgov.py --docs-root <正式 docs checkout> git-configure --source <源码 checkout> --branch master
```

默认不安装 Hook、不启用自动提交。需要时另加 `--install-hook` / `--auto-commit`；`--no-auto-commit` 关闭。安装使用 Git 默认共享 hooks 或仓库外绝对 `core.hooksPath`，相对 hooksPath 会在每个 worktree 解析到不同目录，因此明确拒绝自动安装；已有 commit-msg Hook 时拒绝覆盖。负责人可在已有共享 Hook 中调用 `python <skill>/scripts/docgov.py --docs-root . git-check --message-file "$1"`。一个源码仓的所有 worktree 共用显式文档映射，它替代相对 `docgov.docs_root` 的逻辑根位置；绝对文档声明冲突仍拒绝。无映射时沿用原来的 docs 寻找方式；已配置根丢失或切离正式分支时明确报错，不回退到旧草稿。

已有 docs 内容分歧时先核对旧原件。独有文件保留原字节导入；互补内容注明来源分支；正式状态、验收、冲突方案须由任务负责人确认，不按时间戳覆盖。本任务未授权创建真实远端，不自动创建或首次推送仓库。

```text
python <skill>/scripts/docgov.py --docs-root <正式根> git-start --task 模块/active/任务 --worktree <独立目录>
# 新任务尚无 README：另传 --task-id TASK-ID，进入新 worktree 后再建立任务包
```

生成 `task/<ID>` 分支。不会移动已有脏文件或清理工作树。维护草稿时每次显式传 `--docs-root <任务 worktree>`，源码日常查询继续读取正式 checkout。

## 手工收尾

动作选择 `create`（立项）、`scope`（范围）、`handoff`（阶段交接）、`review`、`accept`、`archive`、`reopen`。标题包含任务 ID 与动作：`docs(TASK-ID): handoff phase summary`，trailer 指明任务相对路径。

```text
python <skill>/scripts/docgov.py --docs-root <任务 worktree> git-closeout --task 模块/active/任务 --action handoff --summary "phase summary" --include 模块/README.md
# 先检查返回的 files 与 message；实际提交追加 --commit
```

只选当前任务同名的 active/archive 两处目录，归档移动两边一起进入提交。`--include` 逐文件指定本次相关的总/模块 README 或同模块 SOP/reference；不要选择含其他任务编辑的共享文件。存在部分暂存的选定文件时拒绝覆盖，请先明确它的整文件范围。范围外已暂存及未暂存内容保持原样。失败保留文件和可继续处理的暂存内容；成功返回提交及本范围 remaining。

原任务可以保持 active，阶段成果照常提交。归档、重开仍先走现有生命周期，再对产生的目录移动、索引和证据执行 Git 收尾。不能为提交而补造验收信息。

## 任务节点主动提交

独立 docs 仓经项目授权启用 `docgov.autoCommit=true` 后，任务在正式 docs 分支串行更新，独立任务可共用该分支。立项、确认范围变更、可交接的阶段成果、已记录的审查与验收、归档、重开等节点的文档落盘后，Agent 主动收尾。同一轮落地多个节点时可按最终动作合为一笔。普通对话、单条执行日志和无相关差异的 Stop 不形成独立提交。

```text
python <skill>/scripts/docgov.py --docs-root <正式根> git-closeout --automatic --task 模块/active/任务 --action handoff --summary "phase summary" --path 模块/active/任务/README.md --path 模块/active/任务/verification.md
```

`--path` 逐个指定本节点的包内文件，相对于文档根。归档列出旧路径和新路径，以 `--include` 指定本次独占的索引。先核对关联文件的完整差异。多个任务共用的索引另行处理。同包有归属不明的旧草稿，或同一文件混有旧内容时，转手工核对。使用 `git-closeout --path` 预览已确认的整文件，得到本次手工授权后追加 `--commit`。需要同文件拆分时，用 Git 的交互式暂存选取确认的片段。自动入口在任务包出现未列明的改动时报告文件，保留待处理改动。未启用时 `--automatic` 只预览；无相关差异时返回 `noop`。按任务 ID 可查连续历史，例如 `git log --grep="docs(TASK-ID):"`。

已启用 Hook 并绑定本端会话时，可改用当前最终回复的独立行。列明本次实际落盘的文件，沿用同一配置和收尾入口。

```text
DOCGOV_GIT_CLOSEOUT {"action":"handoff","summary":"phase summary","paths":["模块/active/任务/README.md"],"include":["模块/README.md"]}
```

普通 Stop 仍按原协议处理。若同轮还有 `DOCGOV_COMPLETE`，先处理既有生命周期；Git 收尾继续核对实际差异。需要把验收与归档合为一笔时，可先执行各自的生命周期命令，再主动收尾，按归档后的实际文件选范围。无本端绑定、后台未结束、宿主信息不足或递归审查时跳过 Hook 提交。已配置的 `autoCommit` 只授权正式 docs 仓本地提交。源码提交、远端操作和标签使用各自的授权。

## 重大结束点标签

仅当用户或既有项目流程明确认定重大结束点时，例如现场签结或客户交付定版，对包含最终正文与证据的正式 `handoff`、`accept` 或 `archive` 提交创建本地附注标签。同一次验收与归档使用归档提交打一个标签。普通节点记录提交号即可。任务之后重开时保留原标签。

```text
python <skill>/scripts/docgov.py --docs-root <正式根> git-milestone --task 模块/archive/任务 --commit <提交号> --name site-acceptance --summary "现场签结，验收材料见任务包"
git show milestone/TASK-ID/site-acceptance:模块/archive/任务/README.md
```

标签使用 `milestone/<任务ID>/<名称>`，命令验证提交已在正式分支历史中并属于该任务。标签重名时保留原标签，后续不同的重大结束点另取名称。

## 合入与多设备更新

```text
python <skill>/scripts/docgov.py --docs-root <正式根> git-integrate --task 模块/active/任务 --branch task/TASK-ID --include 模块/README.md
```

核对任务分支的每次提交路径以及合并差异；范围外历史拒绝合入。能快进时快进，分叉时普通 merge 保留原提交。新增/移动任务、正式状态变化或验证/审查材料变化返回 confirmation_required，负责人确认后加 `--confirm-sensitive`。文本冲突保持 Git 合并现场，列出失败信息，由负责人处理并用相同任务提交格式完成合并；不自动 reset、abort 或选择一方。

```text
python <skill>/scripts/docgov.py --docs-root <正式根> git-publish --remote origin
python <skill>/scripts/docgov.py --docs-root <正式根> git-update --remote origin
```

只允许正式 checkout 的正式分支，要求工作区干净。publish 普通推送该正式分支，update fetch 后 `merge --ff-only`；不传播分支删除、不 force、不 rebase。失败或分叉保留本地提交与改动，并报告具体仓库/路径。各设备需分别配置本机正式路径；任务草稿不能用发布命令混入正式分支。

发布实际远端和首次推送仍需要对应授权。
