"""Read-only workspace and task discovery; no TaskBar, registry, or cache."""
from __future__ import annotations

import re
from pathlib import Path
from urllib.parse import unquote

from .lifecycle import BODY_TO_STATE, STATES, body_status, current_state, read_readme, split_frontmatter
from .paths import TaskError, contains, parse_task, configured_docs_root
from .governance import read_binding

SKIP_NAMES = {".git", ".agents", ".claude", ".codex", ".governance", "node_modules",
              "skills", "templates", "examples", "__pycache__"}
ENTRY_NAMES = ("AGENTS.md", "README.md")


def _absolute(raw: str | Path | None) -> Path:
    if not raw or not Path(raw).is_absolute():
        raise TaskError("需要当前会话的绝对工作目录；不能使用安装目录或进程 cwd 代替")
    path = Path(raw).resolve()
    if not path.is_dir():
        raise TaskError(f"工作目录不存在: {path}")
    return path


def _anchor(cwd: Path) -> Path:
    # Stop at the first repository/project boundary, never inspect sibling repos.
    docs_candidate = None
    for path in (cwd, *cwd.parents):
        if (path / ".git").exists() or (path / "AGENTS.md").is_file():
            return path
        if docs_candidate is None and (path / "docs").is_dir():
            docs_candidate = path
        readme = path / "README.md"
        if readme.is_file() and "docgov" in split_frontmatter(readme.read_text(encoding="utf-8-sig"))[0]:
            return path
    return docs_candidate or cwd


def _declarations(root: Path) -> tuple[dict, list[Path]]:
    config: dict = {}
    linked: list[Path] = []
    for name in ENTRY_NAMES:
        entry = root / name
        if not entry.is_file():
            continue
        meta, body = split_frontmatter(entry.read_text(encoding="utf-8-sig"))
        declared = meta.get("docgov", {})
        if not isinstance(declared, dict):
            raise TaskError(f"{entry} 的 docgov 必须是对象")
        for key, value in declared.items():
            if key in config and config[key] != value:
                raise TaskError("AGENTS.md 与 README.md 的 docgov 声明冲突")
            config[key] = value
        # Only explicit documentation links in project entry files, not every link.
        for label, target in re.findall(r"\[([^\]]+)\]\(([^)]+)\)", body):
            if not re.search(r"docs|文档|任务中心|任务包", label, re.I):
                continue
            target = unquote(target.split("#", 1)[0].strip("<>"))
            if not target or "://" in target:
                continue
            path = root / target
            if path.name.lower() == "readme.md":
                path = path.parent
            if path.is_dir():
                linked.append(path)
    docs = config.get("docs_root")
    if docs is not None and (not isinstance(docs, str) or not docs.strip()):
        raise TaskError("docgov.docs_root 必须是非空路径")
    hooks = config.get("hooks", {})
    if not isinstance(hooks, (dict, bool)) or (isinstance(hooks, dict) and
            any(type(value) is not bool for value in hooks.values())):
        raise TaskError("docgov.hooks 必须是布尔值或 Harness 到布尔值的映射")
    return config, linked


def task_info(docs_root: Path, raw: str | Path) -> dict:
    """Validate a real package, including legacy status, without adopting it."""
    task = parse_task(docs_root, str(raw))
    meta, state, body = current_state(task["task_dir"], task["area"])
    if "state" in meta and meta["state"] not in STATES:
        raise TaskError("目标任务 state 无效")
    if task["area"] == "active" and state == "archived":
        raise TaskError("目标任务状态与 active 目录冲突")
    # current_state permits archive fallback. Discovery still needs task evidence.
    if not (meta.get("state") in STATES or body_status(body) in BODY_TO_STATE):
        raise TaskError("目标 README 缺少任务状态")
    if not re.search(r"(?mi)^#{1,6}[ \t]+[^\n]*(?:目标|需求|Goal|Objective)[^\n]*\n+[ \t]*[^#\s]", body):
        raise TaskError("目标 README 缺少任务目标")
    if any(part.lower() in SKIP_NAMES for part in task["task_dir"].parts):
        raise TaskError("示例、模板或 skill 副本不是工作区任务包")
    return {**task, "state": state, "meta": meta, "body": body}


def iter_tasks(docs_root: Path, module: str | None = None):
    """Visit only module/{active,archive}/task/README.md, never task materials."""
    if module and (Path(module).name != module or module in (".", "..")):
        raise TaskError("module 必须是文档根内的单层目录名")
    modules = [docs_root / module] if module else sorted(docs_root.iterdir())
    for folder in modules:
        if not folder.is_dir() or folder.name.lower() in SKIP_NAMES:
            continue
        for area in ("active", "archive"):
            parent = folder / area
            if not parent.is_dir() or not contains(docs_root, parent):
                continue
            for task in sorted(parent.iterdir()):
                if task.is_dir() and (task / "README.md").is_file() and contains(docs_root, task):
                    yield task


def _task_id_matches(docs_root: Path, task_id: str):
    for candidate in iter_tasks(docs_root):
        try:
            meta, _ = read_readme(candidate)
        except (TaskError, ValueError):
            continue
        value = meta.get("task_id")
        if isinstance(value, str) and value.strip() == task_id:
            yield candidate


def _repository_relation(task: dict, docs_root: Path, repository: Path) -> bool:
    entries = task["meta"].get("review_repositories", [])
    return isinstance(entries, list) and any(
        isinstance(item, dict) and isinstance(item.get("path"), str)
        and (docs_root.parent / item["path"]).resolve() == repository
        for item in entries
    )


def detect_workspace(cwd: str | Path | None, *, workspace_root: str | Path | None = None,
                     docs_root: str | Path | None = None, task: str | Path | None = None,
                     task_id: str | None = None, harness: str | None = None, session: str | None = None,
                     bound_only: bool = False) -> dict:
    """Return supported/unsupported/uncertain and independently report Hook opt-out.

    Explicit roots are caller-supplied configuration, not roots inferred from a
    prompt. Cross-repository targets require a declared documentation relation.
    """
    try:
        current = _absolute(cwd)
        boundary = _anchor(current)
        root = _absolute(workspace_root) if workspace_root else boundary
        if not contains(root, current):
            raise TaskError("当前会话不在所选工作区内")
        config, linked = _declarations(root)
        local, _ = _declarations(boundary) if boundary != root else (config, [])
        hooks_enabled = all(value is not False and
                            (not isinstance(value, dict) or value.get(harness) is not False)
                            for value in (config.get("hooks", {}), local.get("hooks", {})))
        declared = config.get("docs_root")
        mapped = configured_docs_root(current) if not docs_root else None
        if mapped:
            if declared and Path(declared).is_absolute() and Path(declared).resolve() != mapped:
                raise TaskError("已配置正式文档根与项目声明冲突")
            # A source-worktree-relative docs convention names the logical root;
            # the explicitly registered Git mapping relocates that root for all worktrees.
            declared = str(mapped)
        if docs_root and declared and (root / docs_root).resolve() != (root / declared).resolve():
            raise TaskError("传入文档根与项目声明冲突")
        if docs_root or declared:
            candidates = [root / (docs_root or declared)]
        else:
            candidates = [root / "docs", *linked]
            # A separately checked-out docs repository can itself be the cwd.
            if any(folder.is_dir() and folder.name.lower() not in SKIP_NAMES
                   and any((folder / area).is_dir() for area in ("active", "archive"))
                   for folder in root.iterdir()):
                candidates.append(root)
        candidates = list(dict.fromkeys(path.resolve() for path in candidates if path.is_dir()))
        if not candidates:
            return {"status": "unsupported", "reason": "没有明确的文档根", "workspace_root": str(root)}
        if task_id is not None:
            targets = [(docs, path) for docs in candidates for path in _task_id_matches(docs, task_id)]
            if len(targets) != 1:
                return {"status": "uncertain" if targets else "unsupported",
                        "reason": f"任务 ID 重复: {task_id}" if targets else f"未找到任务 ID: {task_id}",
                        "workspace_root": str(root)}
            docs, task = targets[0]
            candidates = [docs]
        matches = []
        problems = []
        for docs in candidates:
            found = None
            try:
                binding = read_binding(docs, session, harness) if session and task is None else None
                if bound_only and not binding:
                    continue
                selected_task = task or (binding or {}).get("task_path")
                if selected_task:
                    target = Path(selected_task)
                    if target.name.lower() == "readme.md":
                        target = target.parent
                    if not mapped and not target.is_absolute() and (current / target).exists():
                        target = current / target
                    # Preserve the existing Stop retry after the finalizer has
                    # moved a bound task; never reinterpret a new user target.
                    if binding and not (docs / target).exists():
                        parts = target.parts
                        if len(parts) == 3 and parts[1] == "active":
                            archived = docs / parts[0] / "archive" / parts[2]
                            if archived.is_dir():
                                target = archived
                    found = task_info(docs, target)
                else:
                    for candidate in iter_tasks(docs):
                        try:
                            found = task_info(docs, candidate)
                            break
                        except TaskError as exc:
                            problems.append(str(exc))
                if boundary not in (root, docs) and (boundary / ".git").exists():
                    if found is None or not _repository_relation(found, docs, boundary):
                        raise TaskError("跨仓库任务缺少明确的实现仓库关系")
                if found is not None or (declared and not problems and selected_task is None):
                    matches.append((docs, found, selected_task))
            except (TaskError, OSError, ValueError) as exc:
                problems.append(str(exc))
        if len(matches) != 1:
            return {"status": "uncertain" if matches or problems else "unsupported",
                    "reason": "多个文档根无法唯一确定" if len(matches) > 1 else
                              problems[0] if problems else "没有可识别的任务包",
                    "workspace_root": str(root)}
        docs, found, selected_task = matches[0]
        result = {"status": "supported", "reason": "已识别任务包" if found else "已声明文档根，暂无任务包",
                  "workspace_root": str(root), "docs_root": str(docs), "hooks_enabled": hooks_enabled}
        if found and selected_task is not None:
            result["task"] = {"path": str(found["task_dir"]), "state": found["state"], "area": found["area"]}
        return result
    except (TaskError, OSError, ValueError) as exc:
        return {"status": "uncertain", "reason": str(exc)}


def search_tasks(docs_root: Path, query: str, *, module: str | None = None) -> dict:
    """Small lexical fallback over task READMEs; never builds an index."""
    matches, errors = [], []
    words = query.casefold().split()
    for candidate in iter_tasks(docs_root, module):
        try:
            task = task_info(docs_root, candidate)
            task_id = task["meta"].get("task_id")
            title = re.search(r"(?m)^#\s+(.+)$", task["body"])
            title = title.group(1) if title else candidate.name
            haystack = f"{task_id or ''}\n{task['rel']}\n{task['body']}".casefold()
            if all(word in haystack for word in words):
                matches.append({"task_id": task_id, "title": title, "state": task["state"],
                                "path": str(candidate), "readme": str(candidate / "README.md")})
        except (TaskError, OSError) as exc:
            errors.append({"readme": str(candidate / "README.md"), "reason": str(exc)})
    matches.sort(key=lambda item: (str(item["task_id"]).casefold() != query.casefold(), item["path"]))
    return {"matches": matches, "errors": errors}
