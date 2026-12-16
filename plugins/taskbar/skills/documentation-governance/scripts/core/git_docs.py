"""Task-scoped docs history using ordinary Git worktrees, commits and merges."""
from __future__ import annotations

import re
import shlex
import subprocess
import sys
from pathlib import Path

from .paths import TaskError, parse_task
from .lifecycle import effective_task_id, read_readme

ACTIONS = ("create", "scope", "handoff", "review", "accept", "archive", "reopen")
MILESTONE_ACTIONS = ("handoff", "accept", "archive")


def git(root: Path, *args: str, check: bool = True, env: dict | None = None) -> str:
    try:
        result = subprocess.run(["git", "--literal-pathspecs", "-C", str(root), *args],
                                capture_output=True, encoding="utf-8", errors="replace",
                                timeout=120, env=env)
    except (OSError, subprocess.SubprocessError) as exc:
        raise TaskError(f"Git 操作失败 ({root}): {exc}") from exc
    if check and result.returncode:
        raise TaskError(f"Git {' '.join(args[:2])} 失败 ({root}): {result.stderr.strip() or result.stdout.strip()}")
    return result.stdout


def repository(root: Path) -> Path:
    resolved = root.resolve()
    if Path(git(resolved, "rev-parse", "--show-toplevel").strip()).resolve() != resolved:
        raise TaskError(f"文档根必须是独立 Git checkout 的根目录: {root}")
    return resolved


def option(root: Path, name: str) -> str:
    return git(root, "config", "--local", "--get", "docgov." + name, check=False).strip()


def formal_root(root: Path) -> Path:
    value = option(root, "formalRoot")
    return repository(Path(value)) if value else repository(root)


def assert_formal(root: Path) -> str:
    branch = option(root, "formalBranch") or "master"
    if root.resolve() != formal_root(root) or git(root, "branch", "--show-current").strip() != branch:
        raise TaskError(f"请在正式 checkout {formal_root(root)} 的 {branch} 分支执行")
    return branch


def configure(root: Path, source: Path | None, branch: str, auto_commit: bool | None,
              install_hook: bool = False) -> dict:
    root = repository(root)
    git(root, "check-ref-format", "--branch", branch)
    if git(root, "branch", "--show-current").strip() != branch:
        raise TaskError(f"正式文档根当前不在 {branch} 分支: {root}")
    if source:
        source = source.resolve()
        git(source, "rev-parse", "--show-toplevel")
    if install_hook:
        hooks_path = git(root, "config", "--get", "core.hooksPath", check=False).strip()
        if hooks_path and not Path(hooks_path).is_absolute():
            raise TaskError("相对 core.hooksPath 无法跨文档 worktree 共用；请先将其设为仓库外的绝对共享 Hook 目录，未改配置")
        hook = ((root / hooks_path).resolve() / "commit-msg" if hooks_path else
                Path(git(root, "rev-parse", "--path-format=absolute", "--git-path", "hooks/commit-msg").strip()))
        if hook.is_relative_to(root) and '.git' not in hook.relative_to(root).parts:
            raise TaskError("Hook 目录位于文档正文内；请使用仓库外共享目录或 Git 默认 hooks，未改配置")
        if hook.exists():
            raise TaskError(f"已有 commit-msg Hook，未覆盖；请在其中调用 docgov git-check: {hook}")
    git(root, "config", "--local", "docgov.formalRoot", str(root))
    git(root, "config", "--local", "docgov.formalBranch", branch)
    if auto_commit is not None:
        git(root, "config", "--local", "docgov.autoCommit", str(auto_commit).lower())
    if source:
        git(source, "config", "--local", "docgov.docsRoot", str(root))
        git(source, "config", "--local", "docgov.docsBranch", branch)
    if install_hook:
        entry = Path(__file__).resolve().parents[1] / "docgov.py"
        hook.parent.mkdir(parents=True, exist_ok=True)
        hook.write_text("#!/bin/sh\nexec " + shlex.quote(Path(sys.executable).as_posix()) + " "
                        + shlex.quote(entry.as_posix()) + ' --docs-root . git-check --message-file "$1"\n',
                        encoding="utf-8")
        hook.chmod(0o755)
    return {"status": "configured", "docs_root": str(root), "branch": branch,
            "source": str(source) if source else None, "auto_commit": option(root, "autoCommit") == "true"}


def task_scope(root: Path, raw: str, related: list[str], ref: str = "HEAD") -> tuple[str, str, list[str]]:
    task = parse_task(root, raw, allow_missing=True)
    existing = task["task_dir"]
    if not existing.exists():
        existing = root / task["module"] / ("archive" if task["area"] == "active" else "active") / task["name"]
    if existing.exists():
        meta, _ = read_readme(existing)
    else:
        content = git(root, "show", f"{ref}:{task['rel']}/README.md")
        from .lifecycle import split_frontmatter
        meta, _ = split_frontmatter(content)
    task_id = effective_task_id(existing, meta)
    if not re.fullmatch(r"[\w.-]+", task_id):
        raise TaskError(f"任务 ID 不适合作为分支或提交 scope: {task_id}")
    scopes = [f"{task['module']}/{area}/{task['name']}" for area in ("active", "archive")]
    for raw_path in related:
        path = Path(raw_path)
        if path.is_absolute() or ".." in path.parts or ".git" in path.parts:
            raise TaskError(f"关联文件必须是文档根内的相对路径: {raw_path}")
        relative = path.as_posix()
        allowed = relative in ("README.md", f"{task['module']}/README.md") or (
            len(path.parts) >= 3 and path.parts[0] == task["module"] and path.parts[1] in ("SOP", "reference"))
        if not allowed or (root / path).is_dir() or not (root / path).resolve().is_relative_to(root):
            raise TaskError(f"非本任务索引或提炼文件: {raw_path}")
        scopes.append(relative)
    return task_id, task["rel"], list(dict.fromkeys(scopes))


def changed(root: Path, scopes: list[str]) -> list[str]:
    files = git(root, "diff", "--name-only", "--no-renames", "-z", "HEAD", "--", *scopes)
    files += git(root, "diff", "--cached", "--name-only", "--no-renames", "-z", "--", *scopes)
    files += git(root, "ls-files", "--others", "--exclude-standard", "-z", "--", *scopes)
    return sorted(set(filter(None, files.split("\0"))))


def closeout(root: Path, raw: str, action: str, summary: str, related: list[str], commit: bool = False,
             *, automatic: bool = False, paths: list[str] | None = None) -> dict:
    root = repository(root)
    if action not in ACTIONS or not summary.strip() or "\n" in summary or "\r" in summary:
        raise TaskError("提交需要有效动作和单行说明")
    if automatic:
        commit = option(root, "autoCommit") == "true"
        if commit:
            assert_formal(root)
    task_id, rel, scopes = task_scope(root, raw, related)
    files = changed(root, scopes)
    if paths is not None or (automatic and commit):
        selected = set(scopes[2:])
        for raw_path in paths or []:
            path = Path(raw_path)
            relative = path.as_posix()
            if ".." in path.parts or not any(relative.startswith(scope + "/") for scope in scopes[:2]):
                raise TaskError(f"--path 必须指定当前任务包内的具体文件: {raw_path}")
            selected.add(relative)
        if automatic and commit and (unlisted := sorted(set(files) - selected)):
            raise TaskError("任务包有未明确归属本节点的改动，请手工用 git-closeout --path 选文件：" + ", ".join(unlisted))
        files = [file for file in files if file in selected]
    subject = f"docs({task_id}): {action} {summary.strip()}"
    message = f"{subject}\n\nDocgov-Task: {rel}"
    for file in related:
        message += f"\nDocgov-Include: {Path(file).as_posix()}"
    result = {"status": "preview", "task_id": task_id, "task": rel, "files": files, "message": message}
    if not commit or not files:
        return {**result, "status": "preview" if not commit else "noop"}
    if git(root, "diff", "--name-only", "--diff-filter=U").strip():
        raise TaskError("仓库有未解决的合并冲突；先处理冲突，不改变当前暂存区")
    staged = set(git(root, "diff", "--cached", "--name-only", "-z").split("\0"))
    unstaged = set(git(root, "diff", "--name-only", "-z").split("\0"))
    if partial := sorted(set(files) & staged & unstaged):
        raise TaskError("选定文件同时包含已暂存和未暂存改动，未覆盖部分暂存；请先明确整文件范围: " + ", ".join(partial))
    # git commit --only uses working-tree contents for exactly these paths while
    # preserving already staged changes to every other path. Add only new paths,
    # which --only cannot otherwise address. Failed commits retain all edits.
    new = set(git(root, "ls-files", "--others", "--exclude-standard", "-z", "--", *files).split("\0"))
    if pending := [file for file in files if file in new]:
        git(root, "add", "--", *pending)
    git(root, "commit", "--only", "-m", message, "--", *files)
    remaining = [file for file in changed(root, scopes) if file in files or paths is None]
    # Another task can commit between our commit and this lookup on the shared branch.
    revision = git(root, "log", "-1", "--format=%H", "--fixed-strings", "--all-match",
                   f"--grep={subject}", f"--grep=Docgov-Task: {rel}").strip()
    return {**result, "status": "committed" if not remaining else "remaining_changes",
            "commit": revision, "remaining": remaining}


def milestone(root: Path, raw: str, revision: str, name: str, summary: str) -> dict:
    root = repository(root)
    branch = assert_formal(root)
    task_id, _, scopes = task_scope(root, raw, [])
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name) or not summary.strip():
        raise TaskError("里程碑需要小写字母、数字或连字符组成的名称，以及说明")
    commit = git(root, "rev-parse", "--verify", "--end-of-options", f"{revision}^{{commit}}").strip()
    if git(root, "merge-base", commit, branch).strip() != commit:
        raise TaskError(f"里程碑提交须已进入正式 docs 分支 {branch}")
    message = git(root, "show", "-s", "--format=%B", commit)
    subject = message.splitlines()[0] if message else ""
    trailers = [line for line in message.splitlines() if line.startswith("Docgov-Task: ")]
    if (not any(subject.startswith(f"docs({task_id}): {action} ") for action in MILESTONE_ACTIONS)
            or trailers not in [[f"Docgov-Task: {scope}"] for scope in scopes]):
        raise TaskError(f"请选择 {task_id} 的 handoff、accept 或 archive 收尾提交")
    tag = f"milestone/{task_id}/{name}"
    git(root, "tag", "--annotate", "-m", summary.strip(), "--", tag, commit)
    return {"status": "tagged", "task_id": task_id, "commit": commit, "tag": tag}


def check_commit(root: Path, message_file: Path) -> dict:
    root = repository(root)
    message = message_file.read_text(encoding="utf-8-sig")
    subject = re.match(r"docs\(([\w.-]+)\): (" + "|".join(ACTIONS) + r") \S[^\n]*", message)
    tasks = re.findall(r"(?m)^Docgov-Task: (.+)$", message)
    if not subject or len(tasks) != 1:
        raise TaskError("提交信息需为 docs(任务ID): 动作 说明，并有唯一 Docgov-Task trailer")
    related = re.findall(r"(?m)^Docgov-Include: (.+)$", message)
    task_id, _, scopes = task_scope(root, tasks[0], related)
    # The hook judges the staged document, not an unstaged identity edit.
    for scope in scopes[:2]:
        staged = git(root, "show", f":{scope}/README.md", check=False)
        if staged:
            from .lifecycle import split_frontmatter
            task_id = effective_task_id(root / scope, split_frontmatter(staged)[0])
            break
    if task_id != subject[1]:
        raise TaskError(f"提交任务 ID 与任务正文不符: {subject[1]} / {task_id}")
    files = list(filter(None, git(root, "diff", "--cached", "--name-only", "--no-renames", "-z").split("\0")))
    outside = [file for file in files if not any(file == scope or file.startswith(scope + "/") for scope in scopes)]
    if outside:
        raise TaskError(f"{task_id} 暂存区包含范围外文件: {', '.join(outside)}")
    return {"status": "checked", "task_id": task_id, "files": files}


def start(root: Path, raw: str, destination: Path, task_id: str | None = None) -> dict:
    root = formal_root(root)
    formal = assert_formal(root)
    clean(root)
    if task_id:
        rel = parse_task(root, raw, allow_missing=True)["rel"]
        if not re.fullmatch(r"[\w.-]+", task_id):
            raise TaskError("任务 ID 无效")
        if (root / rel).exists() and task_scope(root, raw, [])[0] != task_id:
            raise TaskError("任务 ID 与已有任务不符")
    else:
        task_id, rel, _ = task_scope(root, raw, [])
    branch = "task/" + task_id
    git(root, "worktree", "add", "-b", branch, str(destination.resolve()), formal)
    return {"status": "started", "branch": branch, "worktree": str(destination.resolve()), "task": rel}


def clean(root: Path):
    if dirty := git(root, "status", "--porcelain").strip():
        raise TaskError(f"正式 checkout 存在改动，未移动或清理: {root}\n{dirty}")


def integrate(root: Path, raw: str, branch: str, related: list[str], confirmed: bool = False) -> dict:
    root = formal_root(root)
    assert_formal(root)
    clean(root)
    task_id, rel, scopes = task_scope(root, raw, related, ref=branch)
    if branch != "task/" + task_id:
        raise TaskError(f"任务分支应为 task/{task_id}")
    if not git(root, "rev-list", f"HEAD..{branch}").strip():
        return {"status": "noop", "task_id": task_id, "message": "任务分支已合入"}
    base = git(root, "merge-base", "HEAD", branch).strip()
    files = list(filter(None, git(root, "diff", "--name-only", "--no-renames", "-z", base, branch).split("\0")))
    history_files = []
    for commit in git(root, "rev-list", f"{base}..{branch}").splitlines():
        history_files.extend(filter(None, git(root, "diff-tree", "--root", "-m", "--no-commit-id", "--name-only", "--no-renames", "-r", "-z", commit).split("\0")))
    outside = sorted({file for file in [*files, *history_files] if not any(file == scope or file.startswith(scope + "/") for scope in scopes)})
    if outside:
        raise TaskError(f"{task_id} 分支含范围外路径: {', '.join(outside)}")
    sensitive = []
    for file in files:
        if "/reviews/" in file or Path(file).name == "verification.md":
            sensitive.append(file)
        if file.endswith("/README.md"):
            from .lifecycle import split_frontmatter, body_status
            old = git(root, "show", f"{base}:{file}", check=False)
            new = git(root, "show", f"{branch}:{file}", check=False)
            if not old or not new or (split_frontmatter(old)[0].get("state"), body_status(old)) != (
                    split_frontmatter(new)[0].get("state"), body_status(new)):
                sensitive.append(file)
    if sensitive and not confirmed:
        return {"status": "confirmation_required", "task_id": task_id, "paths": sorted(set(sensitive)),
                "message": "新增/移动、正式状态或验收材料需任务负责人确认后传 --confirm-sensitive"}
    head = git(root, "rev-parse", "HEAD").strip()
    if base == head:
        git(root, "merge", "--ff-only", branch)
    else:
        # Keep the actual merge and conflicts for the owner to resolve; no reset/abort.
        git(root, "merge", "--no-ff", "--no-commit", branch)
        merge_message = f"docs({task_id}): handoff merge task branch\n\nDocgov-Task: {rel}"
        merge_message += "".join(f"\nDocgov-Include: {file}" for file in related)
        git(root, "commit", "-m", merge_message)
    return {"status": "integrated", "task_id": task_id, "commit": git(root, "rev-parse", "HEAD").strip()}


def transfer(root: Path, remote: str, publish: bool) -> dict:
    root = repository(root)
    branch = assert_formal(root)
    clean(root)
    if not remote or remote.startswith("-") or remote not in git(root, "remote").splitlines():
        raise TaskError(f"未配置远端: {remote}；不会创建远端或猜测落点")
    if publish:
        git(root, "push", remote, f"HEAD:refs/heads/{branch}")
    else:
        git(root, "fetch", remote, f"refs/heads/{branch}")
        git(root, "merge", "--ff-only", "FETCH_HEAD")
    return {"status": "published" if publish else "updated", "branch": branch,
            "commit": git(root, "rev-parse", "HEAD").strip()}
