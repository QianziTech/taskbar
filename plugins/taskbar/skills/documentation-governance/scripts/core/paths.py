"""docgov 确定性核心：任务路径解析与包含性校验。"""
from __future__ import annotations

import os
import sys
from pathlib import Path

DEFAULT_DOCS_NAME = "docs"
LIFECYCLE_AREAS = ("active", "archive")


class TaskError(Exception):
    """用法/路径/状态机错误：不产生副作用。"""


def _upwards(candidate: Path, target_name: str) -> Path | None:
    for ancestor in (candidate, *candidate.parents):
        if (ancestor / target_name).is_dir():
            return ancestor
    return None


def resolve_docs_root(explicit: str | None, start: Path | None = None) -> Path:
    """解析文档根：显式 --docs-root 优先；否则自 start（默认 cwd）向上查找最近含默认 docs 目录的祖先。

    找不到时给出可移植提示，不假设工作区布局。
    """
    start = (start or Path.cwd()).resolve()
    if explicit:
        root = (start / explicit if not Path(explicit).is_absolute() else Path(explicit)).resolve()
        if not root.is_dir():
            raise TaskError(f"文档根不存在: {root}")
        return root
    anchor = _upwards(start, DEFAULT_DOCS_NAME)
    if anchor is None:
        raise TaskError(
            f"未在 {start} 及其祖先目录找到 {DEFAULT_DOCS_NAME}/；"
            "请在仓库根运行或显式传入 --docs-root <路径>"
        )
    return anchor / DEFAULT_DOCS_NAME


def contains(docs_root: Path, path: Path) -> bool:
    return path.resolve().is_relative_to(docs_root.resolve())


def parse_task(docs_root: Path, raw: str, *, allow_missing: bool = False) -> dict:
    """把任务路径归一化为 {module, area, name, task_dir, rel}。

    接受绝对路径、相对 cwd 路径、相对文档根的 `module/active|archive/task`，
    或相对文档根父目录的 `docs/module/active|archive/task`。
    校验：位于文档根内、rel 恰好 3 段、area ∈ active|archive（防止把任务内
    assets/reviews 等更深子目录误当任务目录）。``allow_missing`` 仅供
    Finalizer 恢复 active 目录已被移动但归档尚未完成的中间状态。
    """
    root = docs_root.resolve()
    candidate = Path(raw)
    if not candidate.is_absolute():
        candidate = (Path.cwd() / candidate).resolve()
    if not contains(root, candidate):
        # 尝试以文档根或其父目录为基准的简写；仅接受恰好 3 段且第二段为 active|archive 的候选
        found = None
        for base in (root, root.parent):
            trial = (base / Path(raw)).resolve()
            if not contains(root, trial):
                continue
            rel_try = trial.relative_to(root)
            if len(rel_try.parts) == 3 and rel_try.parts[1] in LIFECYCLE_AREAS:
                found = trial
                break
        if found is None:
            raise TaskError(
                f"任务路径不在文档根 {root} 之下或不是任务目录: {raw}\n"
                "任务路径应形如 docs/<module>/active|archive/<task> "
                "或 <module>/active|archive/<task>"
            )
        candidate = found
    rel = candidate.relative_to(root)
    parts = rel.parts
    if len(parts) != 3:
        raise TaskError(f"任务路径必须是 3 段（模块/生命周期/任务）: {raw}")
    module, area = parts[0], parts[1]
    if area not in LIFECYCLE_AREAS:
        raise TaskError(f"生命周期目录必须为 active|archive，实际为: {area}")
    if not candidate.is_dir() and not allow_missing:
        raise TaskError(f"任务目录不存在: {candidate}")
    return {
        "module": module,
        "area": area,
        "name": candidate.name,
        "task_dir": candidate,
        "module_dir": root / module,
        "archive_dir": root / module / "archive",
        "active_dir": root / module / "active",
        "rel": rel.as_posix(),
    }


def script_dir() -> Path:
    """docgov 脚本所在目录（自定位，不依赖部署绝对路径）。"""
    return Path(os.path.dirname(os.path.abspath(__file__))).parent


def out(*parts: object) -> None:
    print(*parts, file=sys.stdout)
