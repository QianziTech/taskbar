"""任务发现与状态读取：inspect / report-complete / adopt。"""
from __future__ import annotations

import re
from pathlib import Path

from .lifecycle import (
    ARCHIVEABLE,
    REPORT_FROM,
    STATES,
    ensure_adopted,
    current_state,
    read_readme,
    set_state,
)

TASK_DIR_RE = re.compile(r"^\d{4}-\d{2}-\d{2}-.+")


def discover_tasks(active_dir: Path) -> list[Path]:
    """列出 active 下符合命名规范的任务目录。"""
    if not active_dir.is_dir():
        return []
    return sorted(
        child for child in active_dir.iterdir()
        if child.is_dir() and TASK_DIR_RE.fullmatch(child.name)
    )


def task_summary(task_dir: Path, area: str, docs_root: Path) -> dict:
    meta, state, body = current_state(task_dir, area)
    return {
        "task": str(task_dir.relative_to(docs_root)).replace("\\", "/") if task_dir.is_relative_to(docs_root) else str(task_dir),
        "state": state,
        "complexity": meta.get("complexity") or "simple",
        "review_policy": meta.get("review_policy") or "advisory",
        "has_reviews": (task_dir / "reviews").is_dir(),
        "reviews": sorted(
            p.name for p in (task_dir / "reviews").glob("*.json") if p.is_file()
        ) if (task_dir / "reviews").is_dir() else [],
    }


def _next_action(task_dir: Path, state: str, gate_ready: bool | None) -> str:
    """One concrete command for the current state; avoids re-reading gate noise."""
    task = str(task_dir)
    if state == "active":
        return (f"继续原任务实施与验证；整体完成后可运行 docgov report-complete --task {task} 登记候选完成，"
                f"或在用户明确整体验收通过后直接运行 docgov record-acceptance --task {task}")
    if state == "needs_work":
        return (f"修复原验收缺口并验证后运行 docgov report-complete --task {task}；"
                f"已有用户整体验收确认时可直接运行 docgov record-acceptance --task {task}")
    if state == "implementation_reported":
        return f"docgov formal-review --task {task}"
    if state == "formal_review":
        return "等待原生 reviewer 结果，再用 docgov review-result 回填"
    if state == "substantive_review_pending":
        return f"用户选择后 docgov substantive-review --task {task} --approved"
    if state == "review_blocked":
        return f"核对缺口后返工；或用户现场确认后 docgov record-acceptance --task {task}"
    if state == "accepted":
        if not gate_ready:
            return (f"先核对 gate_problems；已有用户整体验收确认时可运行 docgov record-acceptance --task {task} "
                    f"--user-confirmation \"<用户原话>\" --evidence \"<验收依据>\"，再运行 docgov finalize --task {task}")
        return f"docgov finalize --task {task}"
    if state in ("canceled", "superseded"):
        return f"docgov finalize --task {task}"
    return "已归档，无需操作"


def inspect(task_dir: Path, area: str, docs_root: Path) -> dict:
    meta, state, body = current_state(task_dir, area)
    status = meta.get("state")
    if not isinstance(status, str) or status not in STATES:
        status = state
    from .finalize import gate_review

    # 归档门禁只对可归档状态有意义；active/needs_work 报“缺 diff”会把阶段
    # 正常状态显示成门禁失败，历史会话已因此把 gate_ready 当噪声。
    applicable = area == "archive" or status in ARCHIVEABLE
    gates = gate_review(task_dir, meta) if applicable else []
    reviews = {}
    reviews_dir = task_dir / "reviews"
    if reviews_dir.is_dir():
        for rfile in ("formal.json", "substantive.json", "acceptance.json"):
            path = reviews_dir / rfile
            if path.is_file():
                import json

                try:
                    reviews[rfile.replace(".json", "")] = json.loads(path.read_text(encoding="utf-8"))
                except (json.JSONDecodeError, OSError):
                    reviews[rfile.replace(".json", "")] = {"verdict": "error"}
    return {
        "task": str(task_dir.relative_to(docs_root)).replace("\\", "/") if task_dir.is_relative_to(docs_root) else str(task_dir),
        "dir": str(task_dir),
        "area": area,
        "state": status,
        "state_since": meta.get("state_since"),
        "complexity": meta.get("complexity") or "simple",
        "review_policy": meta.get("review_policy") or "advisory",
        "followup_policy": meta.get("followup_policy") or "successor-by-default",
        "predecessors": meta.get("predecessors") or [],
        "backlinks": meta.get("backlinks") or [],
        "gate_applicable": applicable,
        "gate_ready": (not gates) if applicable else None,
        "gate_problems": gates,
        "next_action": _next_action(task_dir, status, (not gates) if applicable else None),
        "reviews": reviews,
        "body_status": body,
    }


def report_complete(task_dir: Path, area: str) -> dict:
    """执行器报告候选完成（≠ 实质完成）。幂等：仅 active/needs_work 可转入 implementation_reported。"""
    meta, state, _ = current_state(task_dir, area)
    if state == "implementation_reported":
        return {"status": "noop", "message": "任务已是 implementation_reported（重复提交幂等）"}
    if state not in REPORT_FROM:
        return {"status": "blocked", "message": f"report-complete 仅在状态 {REPORT_FROM} 可运行；当前 {state}"}
    set_state(task_dir, area, "implementation_reported")
    return {"status": "reported", "message": "已登记候选完成（implementation_reported）；模型审查运行 docgov formal-review，已有用户整体验收确认时可运行 docgov record-acceptance"}


def adopt(task_dir: Path, area: str, *, state: str | None = None) -> dict:
    """为旧 README 初始化 frontmatter（机器状态），正文语义不改。幂等。"""
    meta, _body = read_readme(task_dir)
    if isinstance(meta.get("state"), str) and meta["state"] in STATES:
        return {"status": "noop", "message": "任务已有 frontmatter 状态，无需 adopt"}
    ensure_adopted(task_dir, area, state=state)
    _, state2, _ = current_state(task_dir, area)
    return {"status": "adopted", "message": f"已初始化 frontmatter（state={state2}）: {task_dir}"}
