#!/usr/bin/env python3
"""Thin host adapters around the shared docgov lifecycle.

The platform event is read from stdin.  UserPromptSubmit only records a
session-to-task binding and injects instructions; Stop is deliberately quiet
unless the session is bound and the assistant emitted the exact completion
marker.  All lifecycle decisions remain in ``scripts/core``.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import socket
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from core import finalize as finalize_mod  # noqa: E402
from core import git_docs  # noqa: E402
from core import formal as formal_mod  # noqa: E402
from core import tasks as tasks_mod  # noqa: E402
from core.governance import (  # noqa: E402
    clear_binding,
    read_binding,
    update_binding_receipt,
    write_binding_receipt,
)
from core.lifecycle import current_state  # noqa: E402
from core.paths import TaskError, parse_task  # noqa: E402
from core.workspace import detect_workspace, task_info  # noqa: E402
from core.evidence import baseline as review_baseline, normalize_readme  # noqa: E402
from core.harnesses import HARNESS_DIRS  # noqa: E402
from adapters.native import normalize, output, CONTINUATION_PREFIX  # noqa: E402

COMPLETION_MARKER = "DOCGOV_COMPLETE"
COMPLETION_RE = re.compile(rf"(?m)^[ \t]*{re.escape(COMPLETION_MARKER)}[ \t]*\r?$")
TASK_PATH_RE = re.compile(
    r"(?P<path>(?:(?:[A-Za-z]:[\\/])|(?:\.{0,2}[\\/])|(?:[^\\/\s\"'`<>(),;:，；：！？。]+[\\/]))"
    r"(?:[^\s\"'`<>(),;，；：！？。]+[\\/])*"
    r"(?:docs[\\/])?[^\s\"'`<>(),;，；：！？。]+[\\/]active[\\/][^\s\"'`<>(),;，；：！？。]+)",
    re.IGNORECASE,
)
ARCHIVE_PATH_RE = re.compile(
    TASK_PATH_RE.pattern.replace(r"[\\/]active[\\/]", r"[\\/]archive[\\/]"),
    re.IGNORECASE,
)
SHORT_TASK_PATH_RE = re.compile(
    r"(?P<path>[^\\/\s\"'`<>(),;:，；：！？。]+[\\/]active[\\/][^\s\"'`<>(),;，；：！？。]+)",
    re.IGNORECASE,
)
SHORT_ARCHIVE_PATH_RE = re.compile(
    r"(?P<path>[^\\/\s\"'`<>(),;:，；：！？。]+[\\/]archive[\\/][^\s\"'`<>(),;，；：！？。]+)",
    re.IGNORECASE,
)
QUOTED_TASK_PATH_RE = re.compile(
    r"(?P<quote>[\"'`])(?P<path>[^\"'`<>]*[\\/]active[\\/][^\"'`<>]+)(?P=quote)",
    re.IGNORECASE,
)
QUOTED_ARCHIVE_PATH_RE = re.compile(
    r"(?P<quote>[\"'`])(?P<path>[^\"'`<>]*[\\/]archive[\\/][^\"'`<>]+)(?P=quote)",
    re.IGNORECASE,
)

TRAILING_PATH_PUNCT = ".,;:)]}，。；：！？、）》】」』…"
TASK_ID_TOKEN = r"\w(?:[\w.-]*\w)?"
TASK_ID_END = r"(?=$|[ \t\r\n`\"'”」,，。；;:：!?！？、)）]|\.(?:\s|$))"
TASK_ID_RE = re.compile(
    r"(?:(?P<label>任务[ \t]*(?:ID|编号)|(?<!\w)task[ _-]?id)[ \t]*[:：=][ \t]*"
    r"|(?<!\w)(?:请(?:你)?[ \t]*)?(?:继续[ \t]*)?(?:执行|处理|实施|绑定|续接)[ \t]*任务(?:包)?"
    r"(?![ \t]*(?:ID|编号)[ \t]*[:：=])(?:[ \t]*[:：][ \t]*|[ \t]+|(?=`))"
    r"|(?<!\w)(?:continue|resume|execute|bind|work[ \t]+on)[ \t]+(?:the[ \t]+)?task[ \t]+)"
    rf"(?P<quote>[`\"'“「])?(?P<id>{TASK_ID_TOKEN}){TASK_ID_END}",
    re.IGNORECASE,
)
NEXT_TASK_ID_RE = re.compile(
    rf"[`\"'”」]?[ \t]*(?:[,，、]|和|与|或|(?:and|or)\b)[ \t]*"
    rf"[`\"'“「]?(?P<id>{TASK_ID_TOKEN}){TASK_ID_END}",
    re.IGNORECASE,
)


def _event_name(ev: dict) -> str:
    raw = ev.get("hook_event_name") or ev.get("event") or ""
    return re.sub(r"[_\-]", "", str(raw)).lower()


def _message(ev: dict) -> str:
    for key in ("last_assistant_message", "message", "last_message"):
        value = ev.get(key)
        if isinstance(value, str):
            return value
    return ""


def _non_recursive(ev: dict | None = None) -> bool:
    if os.environ.get("DOCGOV_INTERNAL_REVIEW", "").strip().lower() in ("1", "true", "yes"):
        return False
    # Some wrappers cannot propagate environment variables to a child hook;
    # accept their explicit internal-review flag as an equivalent guard.
    for key in ("internal_review", "is_internal_review", "docgov_internal_review"):
        value = (ev or {}).get(key)
        if value is True or (isinstance(value, str) and value.strip().lower() in {"1", "true", "yes"}):
            return False
    return True


def _has_background_tasks(ev: dict) -> bool:
    for key in ("background_tasks", "background_task", "session_crons"):
        if _background_value_active(ev.get(key)):
            return True
    return False


def _background_value_active(value: object) -> bool:
    """Interpret the small set of background-task shapes used by Harnesses.

    Empty/completed status containers are inactive; an unknown non-empty
    object remains conservative and is treated as active so Stop cannot race
    a task that the adapter failed to describe precisely.
    """
    if value is None or value is False or value == 0:
        return False
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {
            "", "[]", "{}", "false", "0", "none", "null", "completed",
            "complete", "done", "finished", "failed", "cancelled", "canceled",
            "idle", "stopped", "success",
        }:
            return False
        if normalized in {"running", "pending", "active", "queued", "starting", "in_progress", "in-progress"}:
            return True
        return True
    if isinstance(value, (list, tuple, set)):
        return any(_background_value_active(item) for item in value)
    if isinstance(value, dict):
        flags = [value[name] for name in ("running", "pending", "active") if name in value]
        if any(_background_value_active(flag) for flag in flags):
            return True
        for name in ("status", "state"):
            if name in value:
                return _background_value_active(value[name])
        for name in ("tasks", "items", "background_tasks", "background_task", "session_crons"):
            if name in value:
                return _background_value_active(value[name])
        if flags:
            return False
        return bool(value)
    return bool(value)


def _candidate_path(raw: str, docs_root: Path, expected_area: str = "active",
                    cwd: str | None = None) -> tuple[str, Path] | None:
    raw = raw.strip().strip("<>\"'`")
    if not raw:
        return None
    # Do not accept a spelling that contains traversal components even when
    # normalization happens to land back inside docs/.  This keeps prompt
    # extraction from turning an ambiguous path into a write authorization.
    if any(part == ".." for part in re.split(r"[\\/]", raw)):
        return None
    variants = [raw]
    trimmed = raw.rstrip(TRAILING_PATH_PUNCT)
    if trimmed and trimmed != raw:
        variants.append(trimmed)
    bases = [Path(cwd), docs_root, docs_root.parent] if cwd else [docs_root, docs_root.parent]
    missing: tuple[str, Path] | None = None
    for variant in variants:
        value = Path(variant)
        if value.name.lower() == "readme.md":
            value = value.parent
        trials = [value] if value.is_absolute() else [base / value for base in bases]
        if not value.is_absolute() and value.parts and value.parts[0] == "docs":
            trials.insert(0, docs_root / Path(*value.parts[1:]))
        for trial in trials:
            try:
                candidate = trial.resolve()
                rel = candidate.relative_to(docs_root.resolve())
            except (OSError, ValueError):
                continue
            if len(rel.parts) != 3 or rel.parts[1].lower() != expected_area.lower():
                continue
            if not candidate.is_relative_to(docs_root.resolve()):
                continue
            resolved = (rel.as_posix(), candidate)
            if candidate.exists():
                return resolved
            # When the token only differs by sentence-closing punctuation,
            # prefer the trimmed spelling for a not-yet-created candidate;
            # an exact existing directory above still wins.
            if missing is None or variant != raw:
                missing = resolved
    if missing:
        return missing
    return None


def _task_paths(ev: dict, area: str = "active") -> list[str]:
    # The current UserPromptSubmit prompt is the closest representation of
    # the user's original intent.  Do not recursively inspect tool_input or
    # transcript-like payloads: they can contain historical task paths and
    # cause an unrelated task to be rebound. Cline's explicit bind command
    # supplies task_path instead of a user prompt.
    quoted_pattern, full_pattern, short_pattern = (
        (QUOTED_TASK_PATH_RE, TASK_PATH_RE, SHORT_TASK_PATH_RE) if area == "active" else
        (QUOTED_ARCHIVE_PATH_RE, ARCHIVE_PATH_RE, SHORT_ARCHIVE_PATH_RE)
    )
    values = []
    prompt = ev.get("prompt")
    if isinstance(prompt, str):
        values.append((prompt, False))
    elif "prompt" not in ev:
        explicit = ev.get("task_path")
        if isinstance(explicit, str):
            values.append((explicit, True))
    found: dict[str, str] = {}
    for value, allow_raw in values:
        candidates = [value] if allow_raw else []
        quoted = list(quoted_pattern.finditer(value))
        candidates.extend(match.group("path") for match in quoted)
        # Mask quoted spans before applying the whitespace-delimited regexes;
        # otherwise a quoted task name containing spaces yields both a
        # truncated false candidate and the intended full path.
        masked = quoted_pattern.sub(lambda match: " " * len(match.group(0)), value)
        full_matches = list(full_pattern.finditer(masked))
        candidates.extend(match.group("path") for match in full_matches)
        # A drive-qualified/cross-project path also contains a valid-looking
        # ``module/active/task`` suffix.  Do not let the short-path fallback
        # reinterpret that suffix as a path in the current project; doing so
        # would defeat the cross-project containment check.  Keep short
        # matches only when they do not overlap an already extracted full
        # path (a separate short path elsewhere in the prompt remains valid
        # and will make the normal ambiguity rule apply).
        full_spans = [match.span("path") for match in full_matches]
        candidates.extend(
            match.group("path")
            for match in short_pattern.finditer(masked)
            if not any(
                match.start("path") < end and match.end("path") > start
                for start, end in full_spans
            )
        )
        for candidate in candidates:
            candidate = candidate.strip().strip("<>\"'`")
            key = os.path.normcase(candidate).replace("\\", "/")
            found[key] = candidate
    return sorted(found.values())


def _task_candidates(ev: dict, docs_root: Path, area: str = "active") -> list[tuple[str, Path]]:
    found = {}
    for candidate in _task_paths(ev, area):
        normalized = _candidate_path(candidate, docs_root, expected_area=area, cwd=ev.get("cwd"))
        if normalized:
            key = os.path.normcase(normalized[0]).replace("\\", "/")
            found[key] = normalized
    return sorted(found.values())


def _prompt_task_ids(ev: dict) -> list[str]:
    if "prompt" not in ev:
        # Cline supplies an explicit argument to docgov-bind.
        value = ev.get("task_path")
        if isinstance(value, str):
            value = value.strip().strip("`\"'“”「」")
            if re.fullmatch(TASK_ID_TOKEN, value):
                return [value]
        return []
    prompt = ev["prompt"]
    if not isinstance(prompt, str):
        return []
    value = prompt.strip().strip("`\"'“”「」")
    # A bare ID such as TB-HOOK-001 is actionable; a plain word or number is
    # ordinary conversation. Other IDs can be supplied with an explicit label.
    if (re.fullmatch(TASK_ID_TOKEN, value) and re.search(r"[-_.]", value)
            and any(char.isdigit() for char in value) and any(char.isalpha() for char in value)):
        return [value]
    ids = []
    for match in TASK_ID_RE.finditer(prompt):
        if not (match["label"] or match["quote"] == "`" or re.search(r"[-_]", match["id"])):
            continue
        ids.append(match["id"])
        following = NEXT_TASK_ID_RE.match(prompt, match.end())
        while following and re.search(r"[-_]", following["id"]):
            ids.append(following["id"])
            following = NEXT_TASK_ID_RE.match(prompt, following.end())
    return list(dict.fromkeys(ids))


def _archive_candidates(ev: dict, docs_root: Path) -> list[str]:
    return [rel for rel, _ in _task_candidates(ev, docs_root, "archive")]


def _resolve_task_rel(ev: dict, docs_root: Path) -> str | None:
    """Backward-compatible helper returning the sole prompt task path."""
    candidates = _task_candidates(ev, docs_root)
    return candidates[0][0] if len(candidates) == 1 else None


def _completion_signal(ev: dict) -> bool:
    """Whether ``last_assistant_message`` contains the strict marker.

    Stop events from Codex and Claude use this field; generic ``message``
    values are intentionally not treated as an automatic completion signal.
    """
    latest = ev.get("last_assistant_message")
    return isinstance(latest, str) and bool(COMPLETION_RE.search(latest))


def _binding_context(rel: str, harness: str, session: str) -> str:
    identity = (
        f"当前 Hook 声明的 Harness 为 `{harness}`。"
        f"本会话手工执行 formal-review、substantive-review 或 review-result 时使用 `--harness {harness}`。"
        if harness in HARNESS_DIRS
        else "通用 Hook 未声明具体宿主。先根据实际会话确认 Harness，再显式传入 --harness。"
    )
    return (
        f"documentation-governance 已绑定任务 {rel}。{identity}继续执行用户当前的原始需求；"
        "治理流程只补充收尾条件，不得改写需求或反复重做已完成工作。"
        "明确要求实施/落地代码时，创建后继任务只是路由步骤，必须在同一会话继续实施；"
        "若当前包明确仅评估/调研，完成时必须说明代码尚未实施，并保留 active 等待实施决策。"
        "局部文档修订、文档校验或阶段完成不触发整包收尾；绑定路径不代表用户要求归档。"
        "实际实施、验证或需要保留的澄清发生后，按 Skill 写入执行日志。"
        f"当前来源使用 record-execution --harness {harness} --binding {json.dumps(session, ensure_ascii=False)}；"
        "执行前核对任务，普通问答只读。"
        "完成实现、验证、审查材料和必要的 "
        "SOP/reference 提炼后（无提炼无需额外命令），声明 review_scope 并准备真实验收证据；"
        "收到 native_agent_review 后先核对 preference.harness 与实际会话一致，再用本端原生只读 Agent 执行，"
        "只传审查提示和输入路径并等待真实结果回填。"
        "身份不一致或本端无原生 reviewer 时，说明原因并保留待审，不换端或启动其他 CLI。"
        "指定模型不可用时让用户选择，不静默替换。未指定型号时继承。实质复检先征得用户确认。"
        f"原任务整体目标已兑现、实现 diff 和验证材料就绪后，即可在最终回复输出独立行 {COMPLETION_MARKER} 作为候选完成，"
        "由 Stop 串联确定性预检与低成本实现审查；发出标记不要求 diff 已审查，普通 Stop 不推进状态。"
        "模型路径正常归档仍须有已审查的实现 diff；用户明确要求归档时可手动 finalize --user-request 引用原话，"
        "Hook 不推导或代传归档授权。"
    )


def _session_id(ev: dict) -> str | None:
    value = ev.get("session_id") or ev.get("run_id")
    return str(value) if value else None


def _execution_source(ev: dict) -> dict:
    return {
        "session_id": ev.get("session_id") or None,
        "run_id": ev.get("run_id") or None,
        "turn_id": ev.get("turn_id") or None,
        "message_id": ev.get("message_id") or None,
        "session_link": ev.get("session_link") or ev.get("session_url") or None,
        "transcript_path": ev.get("transcript_path") or None,
        "device": socket.gethostname(),
    }


def _review_identity(task_dir: Path | None) -> object:
    if task_dir is None:
        return None
    try:
        return review_baseline(task_dir)
    except (TaskError, OSError, ValueError):
        # Before scope/material is available, only identify this incomplete
        # request. It is not a passing review baseline and cannot permit archive.
        try:
            return normalize_readme((task_dir / "README.md").read_text(encoding="utf-8"))
        except (TaskError, OSError, ValueError):
            return "unreadable"


def _native_result_ids(task_dir: Path | None) -> dict:
    """A real async result is new progress, even when source and final text are unchanged."""
    if task_dir is None:
        return {}
    result = {}
    for kind in ("formal", "substantive"):
        try:
            record = json.loads((task_dir / "reviews" / f"{kind}.json").read_text(encoding="utf-8"))
            if isinstance(record, dict) and record.get("request_id"):
                result[kind] = record["request_id"]
        except (OSError, ValueError):
            pass
    return result


def _stop_fingerprint(ev: dict, task_dir: Path | None = None) -> str:
    """Prefer host event identity; otherwise distinguish repaired task material.

    ``stop_hook_active`` means the assistant continued after a Stop hook, not
    that this event is a duplicate.  Hosts without event IDs can repeat the
    same completion text after repairs, so their fallback includes the task
    content baseline (not lifecycle state or generated review receipts).
    A turn ID alone is only a scope: multiple Stop attempts can share a turn.
    """
    explicit = ev.get("event_id") or ev.get("stop_id")
    if explicit:
        material = f"id:{explicit}"
    else:
        material = json.dumps(
            {
                "run_id": ev.get("run_id"),
                "session_id": ev.get("session_id"),
                "turn_id": ev.get("turn_id"),
                "message": _message(ev),
                "review_material": _review_identity(task_dir),
                "native_result_ids": _native_result_ids(task_dir),
            },
            ensure_ascii=False,
            sort_keys=True,
            default=str,
        )
    return hashlib.sha256(material.encode("utf-8", "replace")).hexdigest()[:32]


def _maybe_bind(ev: dict, docs_root: Path, harness: str = "generic", *, resolved_task: Path | None = None) -> dict:
    session_id = _session_id(ev)
    if not session_id:
        return {"status": "noop", "reason": "missing_session", "message": "事件缺少 session_id，跳过绑定"}
    if ev.get("source") == "extension" or str(ev.get("prompt", "")).startswith(CONTINUATION_PREFIX):
        return {"status": "noop", "reason": "extension_input", "message": "接续上下文不是新的用户授权"}
    if resolved_task is not None:
        rel = resolved_task.relative_to(docs_root).as_posix()
        candidates = [(rel, resolved_task)] if resolved_task.parent.name == "active" else []
        archives = [rel] if not candidates else []
    else:
        candidates = _task_candidates(ev, docs_root)
        archives = _archive_candidates(ev, docs_root) if not candidates else []
    if len(candidates) > 1:
        # The new prompt supersedes any previous target.  Leaving its receipt
        # alive would let a later Stop finalize an unrelated, formerly bound task.
        clear_binding(docs_root, session_id, harness)
        paths = ", ".join(path for path, _ in candidates)
        return {
            "status": "noop",
            "reason": "ambiguous_task",
            "message": f"提示中存在多个任务路径（{paths}），未自动绑定；请显式选择一个任务",
            "additional_context": f"发现多个 documentation-governance 任务路径：{paths}。请明确指定唯一 active 任务路径。",
        }
    if not candidates:
        if archives:
            clear_binding(docs_root, session_id, harness)
            paths = ", ".join(archives)
            return {
                "status": "noop",
                "reason": "archive_path",
                "message": f"提示引用的是 archive 任务（{paths}），不自动绑定；请按后继任务规则处理",
                "additional_context": (
                    f"发现归档任务路径：{paths}。归档任务不自动绑定，请按后继任务规则判断是否创建后继任务。"
                ),
            }
        existing = read_binding(docs_root, session_id, harness)
        if existing and existing.get("task_path"):
            update_binding_receipt(docs_root, session_id,
                                   {"response": None, "turn_id": ev.get("turn_id"),
                                    "execution_source": _execution_source(ev)}, harness)
            return {
                "status": "bound",
                "reason": "retained",
                "task": existing["task_path"],
                "message": f"保留任务绑定: {existing['task_path']}",
                "additional_context": _binding_context(existing["task_path"], harness, session_id),
            }
        return {"status": "noop", "reason": "no_task_path", "message": "提示中未识别任务路径，不绑定"}

    rel, candidate = candidates[0]
    try:
        task_info(docs_root, candidate)
    except (TaskError, OSError) as exc:
        clear_binding(docs_root, session_id, harness)
        return {"status": "noop", "reason": "invalid_task", "message": str(exc)}
    try:
        path = write_binding_receipt(
            docs_root,
            session_id,
            rel,
            harness,
            turn_id=ev.get("turn_id"),
            execution_source=_execution_source(ev),
        )
    except Exception as exc:  # fail-open: binding must not block the prompt
        # Binding must never prevent the user's prompt from being processed.
        return {"status": "noop", "reason": "binding_write_failed", "message": f"绑定收据写入失败，已继续提示: {exc}"}
    return {
        "status": "bound",
        "reason": None,
        "task": rel,
        "receipt": str(path),
        "message": f"已绑定任务: {rel}",
        "additional_context": _binding_context(rel, harness, session_id),
    }


def _resolve_bound_task(docs_root: Path, rel: str) -> dict | None:
    try:
        return parse_task(docs_root, rel)
    except TaskError:
        # A task may have been moved by a previous Stop invocation.  Resolve
        # the corresponding archive path so retries can repair/verify it.
        parts = Path(rel).parts
        if len(parts) == 3 and parts[1].lower() == "active":
            archived = docs_root / parts[0] / "archive" / parts[2]
            if archived.is_dir():
                try:
                    return parse_task(docs_root, archived.as_posix())
                except TaskError:
                    return None
        return None


def _stop_result(ev: dict, docs_root: Path, harness: str = "generic") -> dict:
    if not _non_recursive(ev):
        return {"status": "noop", "reason": "recursive", "message": "内部审查进程，跳过 Stop Hook"}
    if ev.get("stop_reason") not in (None, "end_turn", "completed", "stop") or ev.get("aborted") is True:
        if harness == "cursor" and _session_id(ev):
            update_binding_receipt(docs_root, _session_id(ev), {"response": None}, harness)
        return {"status": "noop", "reason": "abnormal_stop", "message": "非正常结束，不推进验收"}
    if _has_background_tasks(ev):
        return {"status": "noop", "reason": "background_tasks_active", "message": "存在后台任务，暂不推进文档治理"}
    if not _completion_signal(ev) and harness != "cursor":
        return {"status": "noop", "reason": "no_completion_signal", "message": "未发现严格完成标记，普通 Stop 放行"}

    session_id = _session_id(ev)
    if not session_id:
        return {"status": "noop", "reason": "missing_session", "message": "Stop 缺少 session_id，普通结束放行"}
    binding = read_binding(docs_root, session_id, harness)
    if not binding or not binding.get("task_path"):
        return {"status": "noop", "reason": "no_binding", "message": "会话未绑定任务，普通结束放行"}
    if harness == "cursor":
        response = binding.get("response") or {}
        if not ev.get("turn_id") or response.get("turn_id") != ev["turn_id"]:
            return {"status": "noop", "reason": "missing_current_response"}
        ev = dict(ev, last_assistant_message=response.get("text"))
        # Consume once; a later Stop cannot reuse a prior assistant response.
        update_binding_receipt(docs_root, session_id, {"response": None}, harness)
        if not _completion_signal(ev):
            return {"status": "noop", "reason": "no_completion_signal"}
    if ev.get("_completion_problem"):
        return {"status": "warning", "reason": "completion_unverified", "message": ev["_completion_problem"]}
    rel = str(binding["task_path"])
    task = _resolve_bound_task(docs_root, rel)
    if task is None:
        return {"status": "noop", "reason": "bad_binding", "message": f"绑定任务不存在，普通结束放行: {rel}"}
    fingerprint = _stop_fingerprint(ev, task["task_dir"])
    if binding.get("last_stop_fingerprint") == fingerprint:
        return {"status": "noop", "reason": "duplicate_event", "message": "重复 Stop 事件，跳过重复推进", "task": rel}
    try:
        update_binding_receipt(docs_root, session_id, {"last_stop_fingerprint": fingerprint}, harness)
    except OSError:
        # A read-only workspace must not turn a Stop signal into a blocked
        # response.  Core processing below remains fail-open as well.
        pass
    if task["area"] == "archive":
        try:
            repaired = finalize_mod.finalize(
                task["task_dir"], task["area"], task["module_dir"], task["archive_dir"]
            )
        except Exception as exc:  # fail-open Stop boundary
            return {"status": "warning", "reason": "archive_verify_error", "message": str(exc), "task": rel}
        if repaired.get("status") == "already_archived":
            clear_binding(docs_root, session_id, harness)
            return {
                "status": "completed",
                "reason": "already_archived",
                "message": repaired.get("message"),
                "task": rel,
                "target": str(task["task_dir"]),
            }
        return {
            "status": "warning",
            "reason": repaired.get("status"),
            "message": repaired.get("message"),
            "task": rel,
        }

    try:
        state_meta, state, _ = current_state(task["task_dir"], task["area"])
        formal = {"status": "noop", "verdict": None, "message": None}
        if state in ("active", "needs_work"):
            report = tasks_mod.report_complete(task["task_dir"], task["area"])
            if report.get("status") == "blocked":
                return {"status": "warning", "reason": "report_blocked", "message": report.get("message"), "task": rel}
            formal = formal_mod.run_formal_review(task["task_dir"], task["area"], automatic=True,
                                                harness=harness if harness in HARNESS_DIRS else None)
        elif state in ("implementation_reported", "formal_review", "review_blocked", "accepted"):
            formal = formal_mod.run_formal_review(task["task_dir"], task["area"], automatic=True,
                                                harness=harness if harness in HARNESS_DIRS else None)
        state_meta, state, _ = current_state(task["task_dir"], task["area"])
    except Exception as exc:  # fail-open Stop boundary
        return {"status": "warning", "reason": "core_error", "message": str(exc), "task": rel}

    if formal.get("status") == "review_requested":
        dispatch = formal["dispatch"]
        message = (formal["message"] + "。" + dispatch["instructions"]
                   + "\n原生 reviewer 提示：" + dispatch["reviewer_prompt"]
                   + "\n真实结果回填参数数组：" + json.dumps(dispatch["completion_argv"], ensure_ascii=False))
        return {"status": "needs_work", "reason": "native_review_required", "message": message,
                "task": rel, "dispatch": dispatch,
                "continuation": {"kind": "native_agent_review", "request_id": dispatch["request_id"]}}
    if formal.get("duplicate_baseline"):
        return {"status": "warning", "reason": "unchanged_material", "message": formal.get("message"), "task": rel}
    if state == "review_blocked":
        return {
            "status": "warning",
            "reason": "review_blocked",
            "message": formal.get("message") or "低成本实现审查返工已达上限或需要人工判断，请人工处理",
            "task": rel,
        }
    if formal.get("verdict") == "fail" or state == "needs_work":
        attempt = None
        try:
            review_path = task["task_dir"] / "reviews" / "formal.json"
            payload = json.loads(review_path.read_text(encoding="utf-8"))
            attempt = int(payload.get("rework_count"))
        except (OSError, ValueError, TypeError, json.JSONDecodeError):
            pass
        return {
            "status": "needs_work",
            "reason": "formal_review_failed",
            "message": formal.get("message") or "低成本实现审查未通过，请修复缺口后再次完成",
            "task": rel,
            "continuation": {
                "kind": "formal_rework",
                "attempt": attempt,
                "max_rounds": 3,
            },
        }
    if state == "substantive_review_pending":
        return {
            "status": "warning",
            "reason": "manual_substantive_review_required",
            "message": formal.get("message") or "显式策略要求人工实质验收；不会启动审查模型",
            "task": rel,
        }
    if state not in ("accepted", "canceled", "superseded"):
        return {"status": "warning", "reason": "state_not_accepted", "message": f"当前状态 {state}，暂不归档", "task": rel}

    try:
        result = finalize_mod.finalize(task["task_dir"], task["area"], task["module_dir"], task["archive_dir"])
    except Exception as exc:  # fail-open Stop boundary
        return {"status": "warning", "reason": "finalize_error", "message": str(exc), "task": rel}
    if result.get("status") in ("archived", "already_archived"):
        clear_binding(docs_root, session_id, harness)
        return {"status": "completed", "reason": result.get("status"), "message": result.get("message"), "task": rel, "target": result.get("target")}
    if result.get("status") == "blocked":
        # Finalizer gates and recovery conflicts are fail-open at the Harness
        # boundary: keep the task active and explain the required action, but
        # do not create a Stop→Stop blocking loop.  Formal-review failures
        # above remain the only structured continuation path.
        return {"status": "warning", "reason": "finalize_blocked", "message": result.get("message"), "task": rel}
    return {"status": "warning", "reason": result.get("status"), "message": result.get("message"), "task": rel}


def _git_closeout(ev: dict, docs_root: Path, binding: dict | None, *, archived: bool = False) -> dict | None:
    text = ev.get("last_assistant_message", "")
    matches = re.findall(r"(?m)^DOCGOV_GIT_CLOSEOUT (\{[^\n]+\})[ \t]*\r?$", text) if isinstance(text, str) else []
    if not matches:
        return None
    if (not _non_recursive(ev) or _has_background_tasks(ev) or ev.get("_completion_problem")
            or ev.get("stop_reason") not in (None, "end_turn", "completed", "stop") or ev.get("aborted") is True):
        return {"status": "warning", "message": "Git 收尾未执行：当前轮或后台工作尚未确认结束，请用手工入口"}
    if not binding or not binding.get("task_path"):
        return {"status": "warning", "message": "Git 收尾未执行：会话没有本端任务绑定"}
    try:
        data = json.loads(matches[0]) if len(matches) == 1 else None
        if not isinstance(data, dict) or set(data) - {"action", "summary", "paths", "include"}:
            raise TaskError("Git 收尾标记必须只有 action、summary、paths 和可选 include")
        related = data.get("include", [])
        paths = data.get("paths")
        for key, value in (("include", related), ("paths", paths)):
            if key in data and (not isinstance(value, list) or any(not isinstance(path, str) for path in value)):
                raise TaskError(f"{key} 必须为字符串数组")
        if not isinstance(data.get("summary"), str):
            raise TaskError("summary 必须为单行文本")
        action = data.get("action")
        if action not in git_docs.ACTIONS:
            raise TaskError("提交需要有效动作")
        result = git_docs.closeout(docs_root, binding["task_path"], "archive" if archived else action,
                                   data["summary"], related, automatic=True, paths=paths)
        preview = result["status"] == "preview"
        return {"status": "completed" if result["status"] in ("committed", "noop") else "warning", "git": result,
                "message": ("项目未启用自动提交，请使用 docgov git-closeout --commit：" if preview else "本地 Git 收尾：")
                + json.dumps(result, ensure_ascii=False)}
    except (TaskError, ValueError, TypeError) as exc:
        return {"status": "warning", "message": f"Git 收尾失败，改动保留：{exc}"}


def _stop_event(ev: dict, docs_root: Path, harness: str) -> dict:
    session = _session_id(ev)
    binding = read_binding(docs_root, session, harness) if session else None
    marker_event = ev
    if harness == "cursor":
        response = (binding or {}).get("response") or {}
        text = response.get("text") if ev.get("turn_id") and response.get("turn_id") == ev["turn_id"] else None
        marker_event = dict(ev, last_assistant_message=text)
    # Stop may finish a review or move the task and clear its binding.
    lifecycle = _stop_result(ev, docs_root, harness)
    closeout = _git_closeout(marker_event, docs_root, binding, archived=lifecycle.get("reason") == "archived")
    if closeout is None:
        return lifecycle
    if not _completion_signal(marker_event):
        return closeout
    if "git" in closeout:
        lifecycle["git"] = closeout["git"]
    if closeout["status"] == "warning" and lifecycle["status"] == "completed":
        lifecycle["status"] = "warning"
    lifecycle["message"] = "\n".join(filter(None, (lifecycle.get("message"), closeout["message"])))
    return lifecycle


def handle_event(ev: dict, docs_root: Path, command: str = "auto", harness: str = "generic",
                 protocol: str = "native", *, resolved_task: Path | None = None) -> dict:
    command = (command or "auto").strip().lower()
    ev, command = normalize(ev, harness, command, protocol)
    if ev.get("_identity_mismatch"):
        return {"status": "warning", "reason": "harness_mismatch",
                "message": f"事件来自 {ev['_identity_mismatch']}，不使用 {harness} 的配置或绑定"}
    if ev.get("_unsupported"):
        return {"status": "warning", "reason": "unsupported_hook",
                "message": f"{harness} 尚无已确认的原生 Hook 入口，请使用 docgov 手工命令"}
    event = _event_name(ev)
    if command == "stop" or (command == "auto" and event in ("stop", "executionstopped", "stopped")):
        return _stop_event(ev, docs_root, harness)
    if command == "response" and harness == "cursor":
        session = _session_id(ev)
        if session and ev.get("turn_id") and isinstance(ev.get("last_assistant_message"), str):
            update_binding_receipt(docs_root, session,
                                   {"response": {"turn_id": ev["turn_id"], "text": ev["last_assistant_message"]}}, harness)
        return {"status": "noop", "reason": "response_recorded"}
    # An explicit CLI command is authoritative; ``auto`` follows the event
    # name supplied by the Harness.  This keeps manual smoke/retry calls from
    # being rerouted merely because their envelope carries a different event.
    if command == "bind":
        return _maybe_bind(ev, docs_root, harness, resolved_task=resolved_task)
    if command == "telemetry":
        return {"status": "noop", "reason": "telemetry_only", "message": "TaskCompleted 仅遥测，不推进任务状态"}
    if event in ("userpromptsubmit", "promptsubmit"):
        return _maybe_bind(ev, docs_root, harness)
    if event == "taskcompleted":
        return {"status": "noop", "reason": "telemetry_only", "message": "TaskCompleted 仅遥测，不推进任务状态"}
    if event in ("stop", "executionstopped", "stopped"):
        return _stop_event(ev, docs_root, harness)
    return {"status": "noop", "reason": "unhandled", "message": f"未处理事件: {event}"}


def handle_workspace_event(ev: dict, *, repo: str | None = None, docs_root: str | None = None,
                           scope: str = "workspace", command: str = "auto",
                           harness: str = "generic", protocol: str = "native") -> dict:
    """Runtime boundary for every adapter, before any receipt or context write."""
    normalized, normalized_command = normalize(ev, harness, command, protocol)
    if normalized.get("_identity_mismatch"):
        return {"status": "noop", "reason": "harness_mismatch"}
    cwd = normalized.get("cwd")
    if not isinstance(cwd, str) or not Path(cwd).is_absolute():
        return {"status": "noop", "reason": "workspace_unknown"}
    if scope == "workspace" and not repo:
        return {"status": "noop", "reason": "workspace_not_configured"}
    session = _session_id(normalized)
    user_input = (normalized_command == "bind" and _non_recursive(normalized)
                  and normalized.get("source") != "extension"
                  and not str(normalized.get("prompt", "")).startswith(CONTINUATION_PREFIX))
    task_ids = _prompt_task_ids(normalized) if user_input else []
    explicit_id = task_ids and "prompt" not in normalized
    check_paths = normalized_command == "bind" and not explicit_id
    active_paths = _task_paths(normalized) if check_paths else []
    archive_paths = _task_paths(normalized, "archive") if check_paths else []
    paths = list(dict.fromkeys(active_paths + archive_paths))
    target = paths[0].rstrip(TRAILING_PATH_PUNCT) if len(paths) == 1 else None
    replacing = session and user_input and (paths or task_ids)
    workspace_options = {
        "workspace_root": Path(repo).resolve() if scope == "workspace" else None,
        "docs_root": docs_root if scope == "workspace" else None,
        "harness": harness,
        "session": session,
    }
    resolved_task = None
    if not task_ids:
        detection = detect_workspace(cwd, task=target, **workspace_options)
    elif len(task_ids) == 1:
        detection = detect_workspace(cwd, task_id=task_ids[0], **workspace_options)
        if detection["status"] == "supported":
            resolved_task = Path(detection["task"]["path"])
            root = Path(detection["docs_root"])
            path_targets = [_candidate_path(raw, root, area, cwd) for area, references in
                            (("active", active_paths), ("archive", archive_paths)) for raw in references]
            if any(candidate is None or candidate[1] != resolved_task for candidate in path_targets):
                detection = {"status": "uncertain", "reason": "任务 ID 与任务包路径不一致"}
    else:
        detection = {"status": "uncertain", "reason": "提示中存在多个任务 ID"}
    if detection["status"] != "supported" or not detection.get("hooks_enabled", True):
        if replacing:
            # A rejected new target must not leave the previous task eligible
            # for Stop. Only invalidate the current session in its verified
            # workspace; never use the rejected target to choose a write root.
            previous = detect_workspace(cwd, bound_only=True, **workspace_options)
            if previous["status"] == "supported" and previous.get("hooks_enabled", True):
                previous_root = Path(previous["docs_root"])
                if not (scope == "global" and docs_root and
                        (Path(previous["workspace_root"]) / docs_root).resolve() != previous_root):
                    clear_binding(previous_root, session, harness)
        return {"status": "noop", "reason": "workspace_skipped", "workspace": detection}
    root = Path(detection["docs_root"])
    if scope == "global" and docs_root and (Path(detection["workspace_root"]) / docs_root).resolve() != root:
        return {"status": "noop", "reason": "docs_root_conflict"}
    binding = read_binding(root, session, harness) if session else None
    if target is None and resolved_task is None and binding and binding.get("task_path"):
        # Revalidate recovered sessions; stale bindings cannot keep an unrelated
        # project active or attach context after the task was removed/archived.
        area = detection.get("task", {}).get("area")
        if area != "active" and not (area == "archive" and normalized_command == "stop"):
            return {"status": "noop", "reason": "invalid_binding"}
    # Pass the original envelope to the lifecycle adapter, not normalized data.
    return handle_event(ev, root, command=command, harness=harness, protocol=protocol, resolved_task=resolved_task)


def _output(result: dict, event: str, harness: str, protocol: str = "native") -> dict | str:
    """Convert the shared business result to the selected host's wire format."""
    return output(result, event, harness, protocol)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="docgov Hook 输入与结果适配")
    parser.add_argument("--docs-root", default=None, help="明确配置的文档根，相对所选工作区解析")
    parser.add_argument("--repo", default=None, help="项目 Hook 的适用工作区，不替代事件 cwd")
    parser.add_argument("--scope", choices=("workspace", "global"), default="workspace",
                        help="默认仅 --repo；显式 global 按每次会话目录检测")
    parser.add_argument("--harness", default="generic", choices=(*HARNESS_DIRS, "generic"))
    parser.add_argument("--protocol", choices=("native", "portable"), default="native")
    parser.add_argument("--owner", default=None, help=argparse.SUPPRESS)
    parser.add_argument("--command", choices=("auto", "bind", "stop", "response", "telemetry"), default="auto")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    try:
        # Claude Code command hooks exchange UTF-8 JSON over pipes. Pin the
        # redirected streams so Windows locale choices cannot corrupt Chinese
        # context or error messages.
        for stream in (sys.stdin, sys.stdout, sys.stderr):
            reconfigure = getattr(stream, "reconfigure", None)
            if callable(reconfigure):
                reconfigure(encoding="utf-8")
        ev = json.load(sys.stdin)
        if not isinstance(ev, dict):
            raise ValueError("Hook stdin 必须是 JSON 对象")
        result = handle_workspace_event(ev, repo=args.repo, docs_root=args.docs_root, scope=args.scope,
                                        command=args.command, harness=args.harness, protocol=args.protocol)
        event = _event_name(ev)
        if args.command == "bind":
            event = "userpromptsubmit"
        elif args.command == "stop":
            event = "stop"
        if result.get("status") == "warning":
            print(result.get("message", "Hook 未执行"), file=sys.stderr)
        encoded = _output(result, event, args.harness, args.protocol)
        if isinstance(encoded, str):
            if encoded:
                print(encoded)
        elif encoded or args.protocol != "portable":
            print(json.dumps(encoded, ensure_ascii=False))
        # The selected wire format requests continuation; exit 0 keeps
        # ordinary hook/runtime errors from blocking the user's conversation.
        return 0
    except (json.JSONDecodeError, ValueError, TaskError, OSError) as exc:
        print(f"documentation-governance Hook 未执行: {exc}", file=sys.stderr)
        if args.protocol != "portable" and args.harness != "kiro":
            print("{}")
        return 0
    except Exception as exc:  # pragma: no cover - defensive fail-open boundary
        # A platform hook must never turn an adapter/runtime bug into a
        # blocked assistant turn.  Keep the task active and surface a warning
        # that the host can display while returning a successful hook exit.
        print(f"documentation-governance Hook 未执行: {exc}", file=sys.stderr)
        if args.protocol != "portable" and args.harness != "kiro":
            print("{}")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
