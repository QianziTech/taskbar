"""低成本实现审查：机械预检后由模型核对交付，格式提示不代替验收。"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote

from .lifecycle import (
    FORMAL_REVIEW_FROM,
    REVIEW_POLICIES,
    COMPLEXITIES,
    current_state,
    effective_task_id,
    need_substantive,
    set_state,
    atomic_write,
)
from .review import same_baseline, make_result
from .evidence import capture
from .paths import TaskError
from . import provider

# 任务目录允许的顶层文件（与 validate_docs_structure.py 保持一致）
TASK_FILES = {
    "README.md",
    "research.md",
    "plan.md",
    "decisions.md",
    "implementation.md",
    "verification.md",
}
ALLOWED_DIRS = {"assets", "reviews"}
TASK_DIR_RE = re.compile(r"^\d{4}-\d{2}-\d{2}-.+")
LINK_RE = re.compile(r"!?\[[^\]]*\]\(([^)]+)\)")
REQUIRED_README_SECTIONS = ("## 目标", "## 依据")


class Issue:
    def __init__(self, kind: str, code: str, message: str):
        self.kind = kind  # error | warning
        self.code = code
        self.message = message

    def to_dict(self) -> dict:
        return {"kind": self.kind, "code": self.code, "message": self.message}


def _clean_link(raw: str) -> str | None:
    target = raw.strip().strip("<>").split(maxsplit=1)[0]
    if not target or target.startswith(("#", "http://", "https://", "mailto:")):
        return None
    if re.match(r"^/?[A-Za-z]:[/\\]", target):
        return None
    return unquote(target.split("#", 1)[0])


def _check_links(task_dir: Path, errors: list[Issue]) -> None:
    for markdown in task_dir.rglob("*.md"):
        if any(part.lower() == "reviews" for part in markdown.relative_to(task_dir).parts):
            continue
        text = markdown.read_text(encoding="utf-8")
        for raw in LINK_RE.findall(text):
            target = _clean_link(raw)
            if target is None:
                continue
            resolved = (markdown.parent / target).resolve()
            if not resolved.exists():
                errors.append(Issue("warning", "broken_link", f"{markdown.name} -> {target} 不存在"))


def _check_structure(task_dir: Path, meta: dict, body: str, errors: list[Issue]) -> None:
    if not TASK_DIR_RE.fullmatch(task_dir.name):
        errors.append(Issue("warning", "task_naming", f"任务目录必须为 YYYY-MM-DD-任务概要: {task_dir.name}"))
    if meta.get("review_policy", "advisory") not in REVIEW_POLICIES:
        errors.append(Issue("error", "invalid_policy", "未知 review_policy，请明确选择支持的审查策略"))
    if meta.get("complexity", "simple") not in COMPLEXITIES:
        errors.append(Issue("error", "invalid_complexity", "complexity 必须为 simple 或 complex"))
    readme = task_dir / "README.md"
    if not readme.is_file():
        errors.append(Issue("error", "missing_readme", "缺少 README.md"))
        return
    if not meta.get("state"):
        errors.append(Issue("error", "missing_state", "缺少机器状态（frontmatter state）"))
    for section in REQUIRED_README_SECTIONS:
        if section not in body:
            errors.append(Issue("warning", "missing_section", f"README 缺少 {section}"))
    if "下一步" not in body and "归档说明" not in body and "状态" not in body:
        errors.append(Issue("warning", "missing_next", "README 缺少 下一步/归档说明"))
    # 目录内容：只允许标准过程文件 + assets/ + reviews/
    for child in task_dir.iterdir():
        if child.is_file():
            if child.name not in TASK_FILES:
                errors.append(Issue("warning", "nonstandard_file", f"非标准任务文件名: {child.name}"))
        elif child.is_dir() and child.name not in ALLOWED_DIRS:
            errors.append(Issue("warning", "nonstandard_dir", f"不允许的子目录: {child.name}"))


def formal_checks(task_dir: Path, meta: dict, body: str) -> list[Issue]:
    errors: list[Issue] = []
    _check_structure(task_dir, meta, body, errors)
    _check_links(task_dir, errors)
    return errors


def _load_or_new(path: Path) -> dict:
    if path.is_file():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except (json.JSONDecodeError, OSError):
            pass
    return {}


def _rework_count(data: dict) -> int:
    """Read a defensively bounded rework counter from a prior receipt."""
    try:
        value = int(data.get("rework_count", 0))
    except (TypeError, ValueError):
        return 0
    return max(value, 0)


def _write_json(path: Path, data: dict) -> None:
    atomic_write(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def reviews_dir(task_dir: Path) -> Path:
    return task_dir / "reviews"


def record_formal(task_dir: Path, result: dict) -> Path:
    """Persist the result and the bounded automatic-loop counter supplied by the caller."""
    path = reviews_dir(task_dir) / "formal.json"
    _write_json(path, result)
    return path


MAX_REWORK = 3


def run_formal_review(task_dir: Path, area: str, *, recheck: bool = False, automatic: bool = False,
                      harness: str | None = None) -> dict:
    """Preflight + actual read-only implementation review; never deterministic acceptance."""
    meta, state, body = current_state(task_dir, area)
    if area != "active" or state in ("canceled", "superseded", "archived"):
        return {"status": "noop", "verdict": None, "message": "终态历史任务不重复运行低成本实现审查"}
    prior = _load_or_new(reviews_dir(task_dir) / "formal.json")
    package = None
    issues = formal_checks(task_dir, meta, body)
    try:
        package = capture(task_dir)
    except (TaskError, OSError, UnicodeError) as exc:
        issues.append(Issue("error", "missing_material", str(exc)))
    baseline = package["reviewed_baseline"] if package else None
    unchanged = bool(baseline) and same_baseline(prior.get("reviewed_baseline"), baseline)
    retry_state = state in ("accepted", "review_blocked", "substantive_review_pending")
    if state not in FORMAL_REVIEW_FROM and not (retry_state and (recheck or automatic and not unchanged)):
        return {"status": "noop", "verdict": prior.get("verdict"), "message": "重复审查幂等跳过；需要时用 --recheck"}
    if unchanged and prior.get("verdict") == "fail" and not recheck:
        target = "review_blocked" if automatic and _rework_count(prior) >= MAX_REWORK else "needs_work"
        set_state(task_dir, area, target)
        return {"status": "noop", "verdict": "fail", "duplicate_baseline": True,
                "issues": prior.get("acceptance_gaps", []), "message": "相同基线的失败不重复调用模型或扣除返工次数"}
    errors = [i.message for i in issues if i.kind == "error"]
    result = None
    if not errors:
        try:
            assessment, reviewer = provider.assess(task_dir, package, "formal", harness=harness)
            result = make_result(package, "formal", assessment, reviewer)
            if not same_baseline(baseline, capture(task_dir)["reviewed_baseline"]):
                raise TaskError("reviewer 运行期间相关材料变化，结果过期，必须重新审查")
        except provider.NativeReviewRequired as request:
            outcome = provider.request_review(task_dir, request.package, "formal", automatic=automatic, harness=harness)
            set_state(task_dir, area, "formal_review")
            return outcome
        except (TaskError, OSError, ValueError) as exc:
            errors.append(str(exc))
    if errors:
        result = {
            "protocol_version": "2", "task_id": effective_task_id(task_dir, meta), "review_kind": "formal",
            "verdict": "error", "criteria": [], "acceptance_gaps": errors, "evidence": [],
            "followup_candidates": [], "reviewed_baseline": baseline,
            "reviewer": {"harness": "docgov-cli", "model": "not-completed", "run_id": None},
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
    result["warnings"] = [i.to_dict() for i in issues if i.kind == "warning"]
    return apply_formal_result(task_dir, area, result, automatic=automatic)


def apply_formal_result(task_dir: Path, area: str, result: dict, *, automatic: bool = False) -> dict:
    meta, state, body = current_state(task_dir, area)
    if area != "active" or state in ("canceled", "superseded", "archived"):
        return {"status": "blocked", "message": "终态任务不接受新的低成本实现审查结果"}
    prior = _load_or_new(reviews_dir(task_dir) / "formal.json")
    verdict = result["verdict"]
    count = ((_rework_count(prior) if prior.get("automatic") else 0) + 1
             if automatic and verdict == "fail" else 0)
    result.update(rework_count=count, automatic=automatic,
                  warnings=result.get("warnings", []))
    record_formal(task_dir, result)
    if verdict != "pass":
        target = "review_blocked" if verdict != "fail" or automatic and count >= MAX_REWORK else "needs_work"
        set_state(task_dir, area, target)
        return {"status": "error" if verdict == "error" else "recorded", "verdict": verdict,
                "issues": result["acceptance_gaps"], "message": f"低成本实现审查未通过，已置 {target}: " + "; ".join(result["acceptance_gaps"])}
    pending = need_substantive(meta.get("complexity") or "simple", meta.get("review_policy") or "advisory")
    target = "substantive_review_pending" if pending else "accepted"
    set_state(task_dir, area, target)
    return {"status": "recorded", "verdict": "pass", "issues": [], "warnings": result["warnings"],
            "message": f"原生 Agent 低成本实现审查通过，任务 {target}；高级复检仅经用户明确选择后启动"}
