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

## 已启用 Harness Hook

沿用现有本端会话绑定。只有本轮明确要求阶段 Git 收尾时，在最终回复独立一行输出：

```text
DOCGOV_GIT_CLOSEOUT {"action":"handoff","summary":"phase summary","include":["模块/README.md"]}
```

普通 Stop 和 `DOCGOV_COMPLETE` 保持原有行为。Git 标记只读取当前回复；无绑定、后台未结束、宿主信息不足或递归审查不提交。未启用 `docgov.autoCommit=true` 时输出本次 paths 与手工入口提示；显式启用时调用同一 closeout。重复事件且无新改动返回 noop。这个入口不自动 merge/push，不推进生命周期，不把任务绑定当作用户提交授权。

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

发布实际远端和首次推送仍需要对应授权。验收用临时 bare remote 与两个 checkout 演练，不代表真实托管或现场部署已完成。
