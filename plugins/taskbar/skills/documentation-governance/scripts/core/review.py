"""One validation and snapshot-binding contract for model and manual results."""
from __future__ import annotations

import json
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path

from .evidence import baseline as current_baseline, capture
from .lifecycle import RECORD_REVIEW_FROM, current_state, effective_task_id, set_state, atomic_write
from .paths import TaskError

VERDICTS = ("pass", "fail", "needs_human", "error")
# 现场验收只能接在“实施已报告”之后，避免从 active 直接把没做过的包标成已完成。
ACCEPTANCE_FROM = ("implementation_reported", "formal_review", "needs_work",
                   "review_blocked", "substantive_review_pending", "accepted")


def same_baseline(reviewed: object, current: dict) -> bool:
    return (isinstance(reviewed, dict) and bool(reviewed.get("input_sha"))
            and reviewed.get("input_sha") == current.get("input_sha"))


def validate_result(data: object, *, allow_legacy: bool = False) -> list[str]:
    """Shared shape/invariant validator; v1 is only readable for historical archives."""
    if not isinstance(data, dict):
        return ["审查记录必须是对象"]
    errors = []
    legacy = allow_legacy and data.get("protocol_version") == "1"
    if data.get("protocol_version") != "2" and not legacy:
        errors.append("需要 v2 实现审查记录；旧确定性 pass 不能作为新的验收")
    if not isinstance(data.get("task_id"), str) or not data.get("task_id", "").strip():
        errors.append("task_id 必须是非空字符串")
    if data.get("review_kind") not in ("formal", "substantive"):
        errors.append("review_kind 必须为 formal|substantive")
    if data.get("verdict") not in VERDICTS:
        errors.append("verdict 非法")
    for field in ("evidence", "acceptance_gaps", "followup_candidates"):
        value = data.get(field)
        if not isinstance(value, list) or (not legacy and any(not isinstance(x, str) or not x.strip() for x in value)):
            errors.append(f"{field} 必须是非空字符串组成的数组（数组可空）")
    reviewer = data.get("reviewer")
    if (not isinstance(reviewer, dict) or not all(isinstance(reviewer.get(k), str) and reviewer[k].strip()
                                                for k in ("harness", "model"))
            or "run_id" not in reviewer or not isinstance(reviewer.get("run_id"), (str, type(None)))):
        errors.append("reviewer 必须包含 harness/model/run_id")
    if legacy:
        for field in ("evidence", "followup_candidates"):
            values = data.get(field)
            if isinstance(values, list) and any(not isinstance(v, str) for v in values):
                errors.append(f"{field} 的历史条目必须是字符串")
        if data.get("review_kind") == "substantive" and data.get("verdict") == "pass" and not data.get("evidence"):
            errors.append("历史实质审查 pass 也必须有 evidence")
        return errors
    criteria = data.get("criteria")
    if not isinstance(criteria, list):
        errors.append("缺少逐项 criteria")
        criteria = []
    for item in criteria:
        if (not isinstance(item, dict) or not isinstance(item.get("requirement"), str)
                or not item.get("requirement", "").strip() or item.get("verdict") not in VERDICTS[:3]
                or not isinstance(item.get("reason"), str) or not item.get("reason", "").strip()
                or not isinstance(item.get("evidence"), list)
                or any(not isinstance(x, str) or not x.strip() for x in item.get("evidence", []))):
            errors.append("criteria 项缺少有效 requirement/verdict/evidence/reason")
    if data.get("verdict") == "pass":
        if (not data.get("evidence") or not criteria or data.get("acceptance_gaps")
                or any(not isinstance(c, dict) or c.get("verdict") != "pass" or not c.get("evidence") for c in criteria)):
            errors.append("pass 必须逐项通过、包含 evidence，且不能遗留 acceptance_gaps")
        bound = data.get("reviewed_baseline")
        if not isinstance(bound, dict) or not re.fullmatch(r"[0-9a-f]{64}", str(bound.get("input_sha", ""))):
            errors.append("pass 缺少 reviewed_baseline.input_sha")
        if isinstance(reviewer, dict) and reviewer.get("model") == "deterministic":
            errors.append("确定性预检不能替代格式审查")
    if data.get("verdict") in ("fail", "needs_human") and not data.get("acceptance_gaps"):
        errors.append("fail/needs_human 必须携带具体 acceptance_gaps")
    return errors


def _reference_exists(reference: str, sources: dict) -> bool:
    key, sep, lines = reference.partition("#L")
    if key not in sources:
        return False
    if not sep:
        return True
    match = re.fullmatch(r"(\d+)(?:-L?(\d+))?", lines)
    if not match or "text" not in sources[key]:
        return False
    start, end = int(match[1]), int(match[2] or match[1])
    return 1 <= start <= end <= len(sources[key]["text"].splitlines())


def validate_evidence(data: dict, package: dict) -> list[str]:
    sources = package["sources"]
    refs = list(data.get("evidence", []))
    for item in data.get("criteria", []):
        refs.extend(item.get("evidence", []))
    errors = [f"证据引用不在审查快照内或行号无效: {ref}" for ref in refs if not _reference_exists(ref, sources)]
    if data.get("verdict") == "pass" and package["scope"]:
        def implementation_reference(ref):
            key = ref.partition("#L")[0]
            source = sources.get(key, {})
            if "text" not in source:
                return False
            if key == "changes:diff" or key.startswith("changes:diff:"):
                return bool(re.search(r"(?m)^[+-](?![+-])", source["text"]))
            path = key.removeprefix("source:")
            return key.startswith("source:") and any(path == p or path.startswith(p + "/") for p in package["scope"])
        if not any(implementation_reference(r) for r in refs):
            errors.append("实现任务 pass 必须引用实际源码或变更，不能只引用任务文档/二进制摘要")
    if data.get("verdict") == "pass":
        for repo in package.get("repositories", []):
            covered = any(implementation_reference(ref) and (
                ref.partition("#L")[0] == repo["diff_key"] or any(
                    ref.partition("#L")[0] == "source:" + p or
                    ref.partition("#L")[0].startswith("source:" + p + "/") for p in repo["scope"])) for ref in refs)
            if not covered:
                errors.append("实现任务 pass 缺少仓库源码/diff 依据: " + repo["path"])
    return errors


def make_result(package: dict, kind: str, assessment: dict, reviewer: dict) -> dict:
    if not isinstance(assessment, dict):
        raise TaskError("reviewer 结果不是对象")
    criteria = assessment.get("criteria")
    if not isinstance(criteria, list) or any(not isinstance(c, dict) or not isinstance(c.get("evidence"), list) for c in criteria):
        raise TaskError("reviewer 缺少逐项验收 criteria")
    refs = [r for c in criteria for r in c["evidence"]]
    if any(not isinstance(r, str) for r in refs):
        raise TaskError("reviewer evidence 必须是字符串")
    result = {
        "protocol_version": "2", "task_id": package["task_id"], "review_kind": kind,
        "verdict": assessment.get("verdict"), "criteria": criteria,
        "acceptance_gaps": assessment.get("acceptance_gaps"),
        "evidence": sorted(set(refs)), "followup_candidates": assessment.get("followup_candidates"),
        "reviewed_baseline": package["reviewed_baseline"],
        "reviewer": dict(reviewer, run_id=reviewer.get("run_id") or uuid.uuid4().hex),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    problems = validate_result(result)
    if not problems:
        problems = validate_evidence(result, package)
    if problems:
        raise TaskError("reviewer 结果无效: " + "; ".join(problems))
    return result


def validate_acceptance(result: dict) -> list[str]:
    problems = validate_result(result)
    if (result.get("review_kind") != "substantive" or result.get("verdict") != "pass"
            or not isinstance(result.get("reviewer"), dict) or result["reviewer"].get("model") != "manual"):
        problems.append("现场验收必须是 manual substantive pass，不能冒充模型审查")
    if not isinstance(result.get("user_confirmation"), str) or not result.get("user_confirmation", "").strip():
        problems.append("缺少用户明确确认原任务整体验收通过的原话")
    evidence = result.get("acceptance_evidence")
    if not isinstance(evidence, list) or not evidence or any(not isinstance(x, str) or not x.strip() for x in evidence):
        problems.append("缺少现场验收依据（版本/环境、通过的验收项或记录位置）")
    if result.get("revoked_on"):
        problems.append(f"现场验收记录已于 {result['revoked_on']} 被 reopen 撤销，需重新确认")
    return problems


def record_acceptance(task_dir: Path, area: str, *, user_confirmation: str, evidence: list[str]) -> dict:
    """Record explicit whole-task human acceptance without requiring a model pass."""
    _meta, state, _body = current_state(task_dir, area)
    if area != "active" or state in ("canceled", "superseded", "archived"):
        return {"status": "blocked", "message": f"现场验收不允许在当前状态 {state} 写入"}
    if state not in ACCEPTANCE_FROM:
        return {"status": "blocked",
                "message": f"现场验收需要任务先报告实施完成；当前 {state}。请先运行 docgov report-complete"}
    if not isinstance(user_confirmation, str) or not user_confirmation.strip() or not evidence or any(
            not isinstance(x, str) or not x.strip() for x in evidence):
        return {"status": "error", "message": "必须提供用户整体验收通过的原话和非空现场验收依据"}
    package = capture(task_dir, acceptance_only=True)
    assessment = {"verdict": "pass", "criteria": [{
        "requirement": "原任务整体目标及验收条件已由用户确认通过",
        "verdict": "pass", "evidence": ["task:README.md"], "reason": user_confirmation.strip()}],
        "acceptance_gaps": [], "followup_candidates": []}
    result = make_result(package, "substantive", assessment, {"harness": "docgov-cli", "model": "manual"})
    result.update(user_confirmation=user_confirmation.strip(), acceptance_evidence=[x.strip() for x in evidence])
    problems = validate_acceptance(result)
    if problems:
        return {"status": "error", "message": "; ".join(problems)}
    atomic_write(task_dir / "reviews" / "acceptance.json", json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    set_state(task_dir, area, "accepted")
    return {"status": "recorded", "verdict": "pass", "message": "已记录用户现场整体验收，任务 accepted；可运行 finalize 归档"}


def record_review(task_dir: Path, area: str, payload: dict, *,
                  kind_override: str | None = None, manual_current: bool = False) -> dict:
    if not isinstance(payload, dict):
        return {"status": "error", "message": "审查结果必须是 JSON 对象"}
    if payload.get("review_kind") != "substantive" or kind_override not in (None, "substantive"):
        return {"status": "error", "message": "record-review 只接受实质审查。格式审查请运行 docgov formal-review。"}
    meta, state, _ = current_state(task_dir, area)
    if area != "active" or state not in (*RECORD_REVIEW_FROM, "accepted"):
        return {"status": "blocked", "message": f"实质审查记录不允许在当前状态 {state} 写入"}
    try:
        package = capture(task_dir)
        result = dict(payload)
        if manual_current:
            result.update(task_id=package["task_id"], reviewed_baseline=package["reviewed_baseline"])
        problems = validate_result(result)
        if problems:
            return {"status": "error", "message": "; ".join(problems)}
        if result.get("task_id") != package["task_id"] or not same_baseline(result.get("reviewed_baseline"), package["reviewed_baseline"]):
            return {"status": "blocked", "message": "审查 task_id/基线缺失或已变化，请重新 prepare-review；不重绑定旧结果"}
        formal = json.loads((task_dir / "reviews" / "formal.json").read_text(encoding="utf-8"))
        if (validate_result(formal) or formal.get("review_kind") != "formal" or formal.get("task_id") != package["task_id"]
                or formal.get("verdict") != "pass" or not same_baseline(formal.get("reviewed_baseline"), package["reviewed_baseline"])):
            return {"status": "blocked", "message": "请先 formal-review --recheck，通过当前基线的格式审查"}
        if not manual_current:
            problems = validate_evidence(result, package)
            if problems:
                return {"status": "error", "message": "; ".join(problems)}
    except (TaskError, OSError, ValueError) as exc:
        return {"status": "blocked", "message": f"无法核验当前审查材料: {exc}"}
    path = task_dir / "reviews" / "substantive.json"
    try:
        previous = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        previous = {}
    keys = ("task_id", "review_kind", "verdict", "criteria", "evidence", "acceptance_gaps", "reviewer", "reviewed_baseline")
    if isinstance(previous, dict) and all(previous.get(k) == result.get(k) for k in keys):
        return {"status": "noop", "verdict": result["verdict"], "message": "同一基线的同格式审查查结果已记录（幂等）"}
    result.setdefault("created_at", datetime.now(timezone.utc).isoformat())
    atomic_write(path, json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    next_state = {"pass": "accepted", "fail": "needs_work", "needs_human": "review_blocked", "error": "review_blocked"}[result["verdict"]]
    set_state(task_dir, area, next_state)
    return {"status": "recorded", "verdict": result["verdict"], "message": f"实质审查 {result['verdict']} 已记录，任务 {next_state}"}


def run_substantive(task_dir: Path, area: str, *, approved: bool = False, harness: str | None = None) -> dict:
    if not approved:
        return {"status": "blocked", "message": "实质复检必须经用户明确选择，再传 --approved；不自动启动"}
    from . import provider
    from .lifecycle import write_readme
    meta, state, body = current_state(task_dir, area)
    if area != "active" or state not in ("accepted", "substantive_review_pending", "review_blocked"):
        return {"status": "blocked", "message": "请先完成格式审查"}
    try:
        package = capture(task_dir)
        formal = json.loads((task_dir / "reviews" / "formal.json").read_text(encoding="utf-8"))
        if (validate_result(formal) or formal.get("review_kind") != "formal" or formal.get("verdict") != "pass"
                or formal.get("task_id") != package["task_id"] or not same_baseline(formal.get("reviewed_baseline"), package["reviewed_baseline"])):
            raise TaskError("当前基线缺少有效的格式审查 pass")
        meta["review_policy"] = "substantive-always"
        write_readme(task_dir, meta, body)
        set_state(task_dir, area, "substantive_review_pending")
        assessment, reviewer = provider.assess(task_dir, package, "substantive", harness=harness)
        result = make_result(package, "substantive", assessment, reviewer)
        return record_review(task_dir, area, result)
    except provider.NativeReviewRequired as request:
        return provider.request_review(task_dir, request.package, "substantive", harness=harness)
    except (TaskError, OSError, ValueError) as exc:
        return {"status": "blocked", "message": f"实质复检未完成，保留待验收状态: {exc}"}
