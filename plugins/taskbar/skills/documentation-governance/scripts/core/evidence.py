"""One bounded, task-scoped snapshot shared by reviewers and archive gates.

Git refs explain the change range; unrelated HEAD/worktree changes are not gates.
No commands from task documents are executed. Missing scope/material fails closed.
"""
from __future__ import annotations

import hashlib
import difflib
import json
import os
import re
import subprocess
from pathlib import Path

from .lifecycle import effective_task_id, read_readme, split_frontmatter
from .paths import TaskError

MAX_FILES = 512
MAX_BYTES = 6_000_000
TASK_DOCS = ("README.md", "plan.md", "verification.md", "implementation.md", "decisions.md")
SKIP_DIRS = {".git", ".governance", "node_modules", "__pycache__", ".venv"}
LINK_RE = re.compile(r"!?\[[^\]]*\]\(([^)]+)\)")


def git_root(path: Path) -> Path | None:
    try:
        result = subprocess.run(["git", "-C", str(path), "rev-parse", "--show-toplevel"],
                                capture_output=True, text=True, timeout=5)
    except (OSError, subprocess.SubprocessError):
        return None
    return Path(result.stdout.strip()).resolve() if result.returncode == 0 else None


def _git(root: Path, *args: str) -> str:
    try:
        result = subprocess.run(["git", "--literal-pathspecs", "-C", str(root), *args], capture_output=True,
                                encoding="utf-8", errors="replace", timeout=10)
    except (OSError, subprocess.SubprocessError) as exc:
        raise TaskError(f"无法读取任务 Git 范围: {exc}") from exc
    if result.returncode:
        raise TaskError("无法读取任务 Git 范围；请检查 review_base 和 review_scope")
    return result.stdout


def normalize_readme(text: str) -> str:
    meta, body = split_frontmatter(text.replace("\r\n", "\n"))
    # These are lifecycle/provenance, not acceptance requirements.
    meta = {k: v for k, v in meta.items() if k not in
            {"state", "state_since", "updated_at", "backlinks", "archived_on", "review_base", "review_scope",
             "review_policy", "complexity", "review_repositories", "reopened_on", "reopen_reason"}}
    body = re.sub(r"(?m)^[ \t]*[->*]?[ \t]*状态[ \t]*[：:][^\n]*$",
                  "> 状态：<STATE>", body, count=1)
    return json.dumps(meta, ensure_ascii=False, sort_keys=True) + "\n" + body.strip()


def capture(task_dir: Path, *, size_only: bool = False, acceptance_only: bool = False) -> dict:
    """Read only declared source scopes + task materials and directly linked evidence.

    review_scope is an explicit list of repo-relative files/directories; [] means a
    documentation-only review, not a new task goal or permission to archive.
    The model must reject code goals without code evidence.
    Directory scopes include additions/deletions. Do not select the whole repo just
    to suppress missing-scope errors; include relevant dependencies deliberately.
    """
    meta, _ = read_readme(task_dir)
    limits = meta.get("review_limits", {}) if not acceptance_only else {}
    if not isinstance(limits, dict) or set(limits) - {"files", "bytes"}:
        raise TaskError("review_limits 只支持 files、bytes 正整数")
    max_files, max_bytes = limits.get("files", MAX_FILES), limits.get("bytes", MAX_BYTES)
    if any(type(value) is not int or value <= 0 for value in (max_files, max_bytes)):
        raise TaskError("review_limits.files/bytes 必须是正整数")
    task_dir = task_dir.resolve()
    workspace = task_dir.parents[3]
    # Field acceptance concerns the delivered version described by the user,
    # not a model assessment of source files in the current local checkout.
    declared = None if acceptance_only else meta.get("review_repositories")
    repositories = []
    if declared is not None:
        if not isinstance(declared, list) or not declared:
            raise TaskError("review_repositories 必须是非空仓库列表；纯文档审查使用 review_scope: []")
        if meta.get("review_scope") or meta.get("review_base"):
            raise TaskError("review_repositories 不可与非空 review_scope 或 review_base 混用")
        root = workspace
        for item in declared:
            if not isinstance(item, dict) or not isinstance(item.get("path"), str) or not item["path"].strip():
                raise TaskError("review_repositories 每项必须声明 path、scope 和可选 base")
            repo = (workspace / item["path"]).resolve()
            if not repo.is_relative_to(workspace) or git_root(repo) != repo:
                raise TaskError("实现仓库必须是工作区内实际 Git 根: " + item["path"])
            name = repo.relative_to(workspace).as_posix()
            if any(r["name"] == name for r in repositories):
                raise TaskError("实现仓库重复: " + name)
            repositories.append({"root": repo, "name": name, "scope": item.get("scope"), "base": item.get("base")})
    else:
        root = workspace if acceptance_only else git_root(task_dir) or workspace
        repositories.append({"root": root, "name": None,
                             "scope": [] if acceptance_only else meta.get("review_scope"),
                             "base": None if acceptance_only else meta.get("review_base")})
    for repo in repositories:
        scope = repo["scope"]
        if not isinstance(scope, list) or any(not isinstance(x, str) or not x.strip() for x in scope):
            raise TaskError("缺少有效 review_scope/scope：列出相关源码/测试路径；纯文档任务显式填写 []")
        if declared is not None and not scope:
            raise TaskError("实现仓库 scope 不得为空；仅声明本任务涉及的仓库")
        base = repo["base"]
        repo["base_sha"] = None
        if base is not None:
            if not isinstance(base, str) or not re.fullmatch(r"[0-9a-fA-F]{7,40}", base):
                raise TaskError("review_base/base 必须是明确的起始提交 SHA（不接受会移动的分支名）")
            repo["base_sha"] = _git(repo["root"], "rev-parse", "--verify", base + "^{commit}").strip()
    sources: dict[str, dict] = {}
    sizes: dict[str, int] = {}
    total = 0
    normalized_scope = []

    def check_limit(label: str, size: int) -> None:
        if not size_only and not acceptance_only and (len(sources) + 1 > max_files or total + size > max_bytes):
            raise TaskError(
                f"审查材料超过上限：加入 {label} 后 {len(sources) + 1}/{max_files} 项、"
                f"{total + size}/{max_bytes} bytes；运行 prepare-review --check-size --json "
                "查看大文件，精确范围或按模型容量调整 review_limits；现场整体验收可用 record-acceptance；不能截断后判通过")

    def add(path: Path, label: str, *, required: bool = True) -> None:
        nonlocal total
        resolved = path.resolve()
        if not resolved.is_relative_to(root):
            raise TaskError(f"审查路径越过工作区: {label}")
        if label in sources:
            return
        if not resolved.is_file():
            if required:
                raise TaskError(f"审查材料不存在或不可读: {label}")
            return
        size = resolved.stat().st_size
        check_limit(label, size)
        sizes[label] = size
        if size_only:
            total += size
            sources[label] = {"bytes": size}
            return
        try:
            raw = resolved.read_bytes()
        except OSError as exc:
            raise TaskError(f"无法读取审查材料: {label}") from exc
        total += len(raw)
        try:
            text = raw.decode("utf-8-sig")
            if "\x00" in text:
                raise UnicodeError("binary")
        except UnicodeError:
            sources[label] = {"binary_sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw),
                              "note": "仅能验证文件存在和版本，不能由此证明图像/二进制内容正确"}
        else:
            if label == "task:README.md":
                text = normalize_readme(text)
            sources[label] = {"text": text.replace("\r\n", "\n")}

    for name in TASK_DOCS:
        add(task_dir / name, "task:" + name, required=name == "README.md")
    # Only direct links in the task's process documents; never crawl a whole docs tree.
    from urllib.parse import unquote
    for name in TASK_DOCS:
        if acceptance_only:
            break
        file = task_dir / name
        if not file.is_file():
            continue
        for raw in LINK_RE.findall(file.read_text(encoding="utf-8")):
            target = raw.strip().strip("<>").split(maxsplit=1)[0] if raw.strip() else ""
            if not target or target.startswith(("#", "http:", "https:", "mailto:")):
                continue
            path = (file.parent / unquote(target.split("#", 1)[0])).resolve()
            allowed = path.is_relative_to(task_dir.parents[2]) or any(path.is_relative_to(r["root"]) for r in repositories)
            if path.is_file() and path.is_relative_to(root) and allowed:
                if path.parent == task_dir and path.name in TASK_DOCS:
                    continue
                if path.is_relative_to(task_dir / "reviews") or any(part in SKIP_DIRS for part in path.relative_to(root).parts):
                    continue
                label = ("task:" + path.relative_to(task_dir).as_posix() if path.is_relative_to(task_dir)
                         else "source:" + path.relative_to(root).as_posix())
                add(path, label)

    review_repositories = []
    for repo in repositories:
        repo_root, base_sha = repo["root"], repo["base_sha"]
        repo_scope = []
        prefix = repo["name"] + "/" if repo["name"] not in (None, ".") else ""
        for raw in repo["scope"]:
            path = (repo_root / raw).resolve()
            if not path.is_relative_to(repo_root) or path == repo_root or path.is_relative_to(task_dir):
                raise TaskError(f"review_scope 应是工作区内具体源码/依赖范围，而非整个仓库或任务目录: {raw}")
            rel = path.relative_to(repo_root).as_posix()
            if any(part in SKIP_DIRS for part in path.relative_to(repo_root).parts):
                raise TaskError(f"review_scope 不得包含运行目录: {raw}")
            repo_scope.append(rel)
            normalized_scope.append(prefix + rel)
            if path.is_dir():
                def walk_error(exc):
                    raise TaskError(f"无法遍历审查范围: {exc}") from exc
                for directory, dirs, files in os.walk(path, followlinks=False, onerror=walk_error):
                    dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not (Path(directory) / d).is_symlink())
                    for name in sorted(files):
                        child = Path(directory) / name
                        if not child.resolve().is_relative_to(repo_root):
                            raise TaskError(f"审查路径越过实现仓库: {child}")
                        add(child, "source:" + prefix + child.relative_to(repo_root).as_posix())
            elif path.is_file():
                add(path, "source:" + prefix + rel)
            elif base_sha:
                if not _git(repo_root, "ls-tree", "-r", "--name-only", base_sha, "--", rel).strip():
                    raise TaskError(f"声明的源码路径不存在且不在起始提交中: {raw}")
            else:
                raise TaskError(f"声明的源码路径不存在: {raw}")
        repo_scope = sorted(set(repo_scope))
        diff_key = "changes:diff" + (":" + repo["name"] if declared is not None else "")
        if base_sha and repo_scope:
            patch = _git(repo_root, "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", base_sha, "--", *repo_scope)
            untracked = _git(repo_root, "ls-files", "--others", "--exclude-standard", "-z", "--", *repo_scope)
            for rel in sorted(filter(None, untracked.split("\0"))):
                source = sources.get("source:" + prefix + rel, {})
                if size_only and source:
                    try:
                        text = (repo_root / rel).read_text(encoding="utf-8-sig").replace("\r\n", "\n")
                        source = {"text": text} if "\x00" not in text else {}
                    except UnicodeError:
                        source = {}
                if "text" in source:
                    patch += "\n".join(difflib.unified_diff([], source["text"].splitlines(),
                        fromfile="/dev/null", tofile="b/" + rel, lineterm="")) + "\n"
            size = len(patch.encode("utf-8"))
            check_limit(diff_key, size)
            sizes[diff_key] = size
            total += size
            sources[diff_key] = {"text": patch}
        review_repositories.append({"path": repo["name"], "scope": [prefix + p for p in repo_scope],
                                    "base_commit": base_sha, "diff_key": diff_key})
    normalized_scope = sorted(set(normalized_scope))
    if size_only:
        within = len(sizes) <= max_files and total <= max_bytes
        return {"status": "within_limit" if within else "over_limit",
                "task_id": effective_task_id(task_dir, meta), "within_limit": within,
                "file_count": len(sizes), "total_bytes": total,
                "limits": {"files": max_files, "bytes": max_bytes},
                "largest_sources": [{"source": key, "bytes": size} for key, size in
                                    sorted(sizes.items(), key=lambda item: (-item[1], item[0]))[:10]],
                "message": f"审查范围 {len(sizes)}/{max_files} 项，{total}/{max_bytes} bytes；"
                           + ("未超过上限，仅为材料大小诊断，不代表审查通过。" if within else
                              "超过上限；精确范围后可按模型容量调整 review_limits；现场整体验收可用 record-acceptance。")}
    material = {"scope": normalized_scope, "sources": dict(sorted(sources.items()))}
    if declared is not None:
        material["repositories"] = review_repositories
    digest = hashlib.sha256(json.dumps(material, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
    return {"task_id": effective_task_id(task_dir, meta), "scope": normalized_scope,
            "sources": material["sources"], "reviewed_baseline": {"input_sha": digest},
            "base_commit": repositories[0]["base_sha"] if declared is None else None,
            "repositories": review_repositories if declared is not None else [], "notes": [
                "测试记录是执行器提供的证据，不等于 reviewer 独立重新执行过测试。",
                "二进制/远程页面内容未提供时，不得声称已经检查其内容。",
                "只评原目标；一般优化进入 followup_candidates，不据此阻断完成。",
                "未提供 review_base 时只审查当前范围内容，不声称已覆盖任务历史改动。"]}


def baseline(task_dir: Path) -> dict:
    return capture(task_dir)["reviewed_baseline"]
