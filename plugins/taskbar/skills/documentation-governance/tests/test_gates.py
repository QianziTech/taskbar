"""新增安全门禁与 Hook 级集成测试（对应硬约束）。

覆盖：
- record-review 只接受实质审查、禁空 evidence、禁 formal 绕过；
- formal pass 必须有验证证据（缺失→fail）；
- 返工上限 3 次 → review_blocked；
- finalize 只接受 pass（needs_human 不能归档）+ schema/task_id 绑定校验；
- TaskLock 并发互斥（O_EXCL）；
- hook_entry：completion 门禁、后台任务阻断、TaskCompleted 仅遥测、递归保护；
- bind/receipt + classify --create 门禁 + paths 3 段。
"""
from __future__ import annotations

import io
import sys
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from conftest import VERIFICATION_OK, write_task  # noqa: E402


def run(docs: Path, *argv: str, json_out: bool = False) -> tuple[int, str]:
    import contextlib

    from docgov import main

    buf = io.StringIO()
    argv = list(argv)
    if json_out:
        argv.append("--json")
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        code = main(["--docs-root", str(docs), *argv])
    return code, buf.getvalue()


def read_state(task: Path) -> str:
    from core.lifecycle import read_readme

    meta, _ = read_readme(task)
    return str(meta.get("state"))


def review_doc(docs: Path) -> Path:
    """构造已 accepted（带通过 formal）的任务目录。"""
    task = write_task(docs, "inventory", "2026-09-04-安全任务",
                      extra_files={"verification.md": VERIFICATION_OK})
    run(docs, "report-complete", "--task", str(task))
    run(docs, "formal-review", "--task", str(task))
    run(docs, "record-refinements", "--task", str(task),
        "--none", "--reason", "测试任务无稳定提炼")
    return task


# ---------------- record-review 安全 ----------------
def test_record_review_rejects_empty_evidence_pass(docs: Path) -> None:
    task = write_task(
        docs, "wf", "2026-09-04-复杂绕过",
        frontmatter={"state": "active", "complexity": "complex",
                     "review_policy": "substantive-on-complex"},
        extra_files={"verification.md": VERIFICATION_OK},
    )
    run(docs, "report-complete", "--task", str(task))
    run(docs, "formal-review", "--task", str(task))
    # 空 evidence 直接 pass → 拒绝
    code, out = run(docs, "record-review", "--task", str(task), "--verdict", "pass")
    assert code == 2 and "evidence" in out
    assert read_state(task) == "substantive_review_pending"


def test_record_review_rejects_formal_kind(docs: Path) -> None:
    # 在非终态任务上：record-review 只接受 substantive；formal 必须走 formal-review
    task = write_task(docs, "wf", "2026-09-04-拒绝formal",
                      frontmatter={"state": "active", "complexity": "complex",
                                   "review_policy": "substantive-on-complex"},
                      extra_files={"verification.md": VERIFICATION_OK})
    run(docs, "report-complete", "--task", str(task))
    payload = ('{"protocol_version":"1","review_kind":"formal","verdict":"pass",'
               '"acceptance_gaps":[],"evidence":["x"],"followup_candidates":[],'
               '"reviewer":{"harness":"h","model":"m","run_id":"r"}}')
    code, out = run(docs, "record-review", "--task", str(task), "--payload", payload)
    assert code == 2 and "低成本实现审查" in out
    # 状态未被推进（仍 implementation_reported，未 accepted）
    assert read_state(task) == "implementation_reported"


def test_record_review_requires_state_gate(docs: Path) -> None:
    # 未 report/formal 的 active 任务不能直接 record-review substantive pass
    task = write_task(docs, "wf", "2026-09-04-未走流程",
                      frontmatter={"state": "active", "complexity": "complex",
                                   "review_policy": "substantive-on-complex"})
    code, out = run(docs, "record-review", "--task", str(task),
                    "--verdict", "pass", "--evidence", "ev")
    assert code == 2 and read_state(task) == "active"


def test_record_review_rejects_non_object_payload(docs: Path) -> None:
    task = write_task(docs, "wf", "2026-09-04-非法审查JSON")
    code, out = run(docs, "record-review", "--task", str(task), "--payload", "[]")
    assert code == 2 and "JSON 对象" in out


# ---------------- 低成本实现审查证据门禁 ----------------
def test_formal_review_fails_without_evidence(docs: Path) -> None:
    # 没有 verification.md 也没有 README 内证据 → formal fail → needs_work
    task = write_task(docs, "inventory", "2026-09-04-无证据任务")
    run(docs, "report-complete", "--task", str(task))
    code, out = run(docs, "formal-review", "--task", str(task))
    assert code == 2 and "needs_work" in out
    assert read_state(task) == "needs_work"


def test_formal_automatic_rework_limit_blocks(docs: Path) -> None:
    from core.formal import _load_or_new, run_formal_review

    task = write_task(docs, "inventory", "2026-09-04-返工上限")
    # 上限约束自动返工循环：只有材料变化后的再次失败才消耗次数（重复投递不计数）。
    for index in range(3):
        run(docs, "report-complete", "--task", str(task))
        readme = task / "README.md"
        readme.write_text(
            readme.read_text(encoding="utf-8") + f"\n<!-- 返工材料 {index} -->\n", encoding="utf-8"
        )
        result = run_formal_review(task, "active", automatic=True)
        assert result["verdict"] == "fail"
    assert read_state(task) == "review_blocked"
    assert _load_or_new(task / "reviews" / "formal.json").get("rework_count") == 3

    # 未修复材料的重复自动投递：noop，不消耗次数也不解锁。
    result = run_formal_review(task, "active", automatic=True)
    assert result["status"] == "noop"
    assert read_state(task) == "review_blocked"

    # 人工 --recheck 是正式恢复入口：材料未变也允许显式重审（记录新结果）。
    result = run_formal_review(task, "active", recheck=True)
    assert result["verdict"] == "fail"
    assert read_state(task) == "needs_work"


def test_formal_duplicate_failure_does_not_consume_rework(docs: Path) -> None:
    """同一基线的重复自动失败是重复事件，不消耗返工次数。"""
    from core.formal import _load_or_new, run_formal_review

    task = write_task(docs, "inventory", "2026-09-05-重复失败")
    run(docs, "report-complete", "--task", str(task))
    assert run_formal_review(task, "active", automatic=True)["verdict"] == "fail"
    assert _load_or_new(task / "reviews" / "formal.json").get("rework_count") == 1
    # 材料未变时再次 report + 自动低成本实现审查 → 幂等跳过
    run(docs, "report-complete", "--task", str(task))
    result = run_formal_review(task, "active", automatic=True)
    assert result["status"] == "noop" and result.get("duplicate_baseline")
    assert _load_or_new(task / "reviews" / "formal.json").get("rework_count") == 1
    assert read_state(task) == "needs_work"


def test_record_review_rejects_stale_baseline(docs: Path) -> None:
    """旧结果不得重绑定到当前版本；重审后才可记录（评审回归）。"""
    import json

    from core.lifecycle import current_state, effective_task_id
    from core.review import current_baseline

    task = write_task(
        docs, "wf", "2026-09-05-过期基线",
        frontmatter={"state": "active", "complexity": "complex",
                     "review_policy": "substantive-on-complex"},
        extra_files={"verification.md": VERIFICATION_OK},
    )
    run(docs, "report-complete", "--task", str(task))
    run(docs, "formal-review", "--task", str(task))
    stale = current_baseline(task)
    # 录入前任务材料被修改：携带旧基线的结果必须被拒绝
    (task / "verification.md").write_text(VERIFICATION_OK + "\n事后追加内容\n", encoding="utf-8")
    meta, _state, _body = current_state(task, "active")
    payload = json.dumps({
        "protocol_version": "2",
        "task_id": effective_task_id(task, meta),
        "review_kind": "substantive", "verdict": "pass",
        "criteria": [{"requirement": "验收条件", "verdict": "pass", "evidence": ["task:verification.md"], "reason": "通过"}],
        "acceptance_gaps": [], "evidence": ["task:verification.md"], "followup_candidates": [],
        "reviewer": {"harness": "h", "model": "m", "run_id": "r"},
        "reviewed_baseline": stale,
    }, ensure_ascii=False)
    code, out = run(docs, "record-review", "--task", str(task), "--payload", payload)
    assert code == 2 and "基线" in out
    assert read_state(task) == "substantive_review_pending"

    # 显式重审当前基线后，验收可正常记录
    run(docs, "formal-review", "--task", str(task), "--recheck")
    code, out = run(docs, "record-review", "--task", str(task),
                    "--verdict", "pass", "--evidence", "重审后人工验收通过")
    assert code == 0 and "accepted" in out


# ---------------- 归档门禁只接受 pass ----------------
def test_finalize_rejects_needs_human_and_unbound(docs: Path) -> None:
    task = write_task(docs, "inventory", "2026-09-04-门禁任务",
                      extra_files={"verification.md": VERIFICATION_OK})
    run(docs, "report-complete", "--task", str(task))
    # 手工把 formal.json 写成 needs_human + 无基线 → finalize 必须拒绝
    formal = task / "reviews" / "formal.json"
    import json

    formal.parent.mkdir(exist_ok=True)
    formal.write_text(json.dumps({
        "protocol_version": "1", "review_kind": "formal", "verdict": "needs_human",
        "acceptance_gaps": [], "evidence": [], "followup_candidates": [],
        "reviewer": {"harness": "h", "model": "m", "run_id": None},
    }, ensure_ascii=False), encoding="utf-8")
    from core.lifecycle import set_state

    set_state(task, "active", "accepted")
    code, out = run(docs, "finalize", "--task", str(task))
    assert code == 2
    assert "needs_human" in out or "基线" in out or "doc_sha" in out or "不合法" in out
    assert task.exists()


# ---------------- TaskLock ----------------
def test_task_lock_mutual_exclusion(docs: Path, tmp_path: Path) -> None:
    from core.finalize import TaskLock

    # 1) 正常持锁时第二把在短超时内拿不到（非 stale）
    task = write_task(docs, "inventory", "2026-09-04-锁任务")
    a = TaskLock(task, ttl_seconds=3600)
    b = TaskLock(task, ttl_seconds=3600)
    a.acquire()
    raised = False
    try:
        b.acquire()
    except Exception as exc:
        raised = "无法获取任务锁" in str(exc)
    a.release()
    assert raised, "非 stale 持锁时第二把不应获得"

    # 2) 崩溃残留锁（无进程句柄）可被接管：先释放进程内锁再创建残留文件
    import time as _time

    task2 = write_task(docs, "inventory", "2026-09-04-锁任务2")
    lock1 = TaskLock(task2, ttl_seconds=1)
    lock1.acquire()
    lock1.release()  # 释放句柄 → 锁文件此时可删
    # 模拟崩溃残留：手工留下一个无句柄的锁文件并让 mtime 变旧
    lock1.path.write_text("dead", encoding="utf-8")
    _time.sleep(1.1)
    lock2 = TaskLock(task2, ttl_seconds=1)
    lock2.acquire()  # 应能接管残留锁
    lock2.release()


def test_task_lock_release_does_not_delete_replacement(docs: Path) -> None:
    from core.finalize import TaskLock

    task = write_task(docs, "inventory", "2026-09-04-锁所有权")
    lock = TaskLock(task)
    lock.acquire()
    # Simulate the original descriptor being closed while a replacement owner
    # has already installed a new token at the same path.
    if lock._fd is not None:
        import os

        os.close(lock._fd)
        lock._fd = None
    lock.path.write_text('{"pid": 1, "token": "replacement"}', encoding="utf-8")
    lock.release()
    assert lock.path.is_file()
    lock.path.unlink()


# ---------------- hook_entry ----------------
def test_hook_no_completion_signal_is_noop(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-锁任务",
                      extra_files={"verification.md": VERIFICATION_OK})
    gov.write_binding_receipt(docs, "s1", "inventory/active/2026-09-04-锁任务", "test")
    # 已绑定但 Stop 无完成信号（中间轮回复）→ 普通结束放行
    ev = {"event": "Stop", "session_id": "s1", "run_id": "s1",
          "task_path": "docs/inventory/active/2026-09-04-锁任务", "message": "我先查一下方案"}
    res = handle_event(ev, docs)
    assert res["status"] == "noop" and res["reason"] == "no_completion_signal"
    assert read_state(task) == "active"


def test_hook_prompt_binds_from_stdin_prompt(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-自动绑定")
    ev = {
        "hook_event_name": "UserPromptSubmit",
        "session_id": "prompt-session",
        "cwd": str(docs.parent),
        "prompt": f"请继续处理 docs/inventory/active/{task.name}",
    }
    result = handle_event(ev, docs, harness="codex")
    assert result["status"] == "bound"
    receipt = gov.read_binding(docs, "prompt-session", "codex")
    assert receipt and receipt["task_path"] == f"inventory/active/{task.name}"
    assert "DOCGOV_COMPLETE" in result["additional_context"]
    assert "原始需求" in result["additional_context"]


def test_hook_binding_prompt_uses_candidate_completion_boundary(docs: Path) -> None:
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-候选完成提示")
    result = handle_event({
        "hook_event_name": "UserPromptSubmit",
        "session_id": "candidate-prompt-session",
        "cwd": str(docs.parent),
        "prompt": f"请继续处理 docs/inventory/active/{task.name}",
    }, docs, harness="codex")
    context = result["additional_context"]
    assert "实现 diff 和验证材料就绪" in context
    assert "候选完成" in context
    assert "发出标记不要求 diff 已审查" in context
    assert "普通 Stop 不推进状态" in context
    assert "有已审查的实现 diff 时" not in context


def test_hook_current_prompt_wins_over_adapter_and_tool_history(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    current = write_task(docs, "inventory", "2026-09-04-当前意图")
    historical = write_task(docs, "wf", "2026-09-04-历史路径")
    result = handle_event({
        "event": "UserPromptSubmit",
        "session_id": "original-intent-session",
        "prompt": f"请处理 docs/inventory/active/{current.name}",
        "task_path": f"docs/wf/active/{historical.name}",
        "tool_input": {"old_request": f"docs/wf/active/{historical.name}"},
    }, docs)
    assert result["status"] == "bound"
    assert gov.read_binding(docs, "original-intent-session")["task_path"] == (
        f"inventory/active/{current.name}"
    )


def test_hook_prompt_without_path_does_not_bind_tool_history(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    historical = write_task(docs, "wf", "2026-09-04-工具历史")
    result = handle_event({
        "event": "UserPromptSubmit",
        "session_id": "ignore-tool-history-session",
        "prompt": "请继续用户当前需求",
        "tool_input": {"path": f"docs/wf/active/{historical.name}"},
    }, docs)
    assert result["reason"] == "no_task_path"
    assert gov.read_binding(docs, "ignore-tool-history-session") is None


def test_hook_prompt_binds_short_relative_path(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-短路径")
    result = handle_event({
        "hook_event_name": "UserPromptSubmit",
        "session_id": "short-path-session",
        "prompt": f"继续 inventory/active/{task.name}",
    }, docs)
    assert result["status"] == "bound"
    assert gov.read_binding(docs, "short-path-session")["task_path"] == f"inventory/active/{task.name}"


def test_hook_prompt_binds_quoted_path_with_spaces(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-quoted task")
    result = handle_event({
        "hook_event_name": "UserPromptSubmit",
        "session_id": "quoted-path-session",
        "prompt": f"继续处理 'inventory/active/{task.name}'",
    }, docs)
    assert result["status"] == "bound"
    assert gov.read_binding(docs, "quoted-path-session")["task_path"] == f"inventory/active/{task.name}"


def test_hook_prompt_ambiguous_does_not_guess(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    first = write_task(docs, "inventory", "2026-09-04-绑定一")
    second = write_task(docs, "wf", "2026-09-04-绑定二")
    gov.write_binding_receipt(docs, "ambiguous-session", f"inventory/active/{first.name}", "claude-code")
    ev = {
        "event": "UserPromptSubmit",
        "session_id": "ambiguous-session",
        "prompt": f"处理 docs/inventory/active/{first.name} 和 docs/wf/active/{second.name}",
    }
    result = handle_event(ev, docs, harness="claude-code")
    assert result["reason"] == "ambiguous_task"
    assert gov.read_binding(docs, "ambiguous-session", "claude-code") is None
    stopped = handle_event({
        "event": "Stop", "session_id": "ambiguous-session",
        "last_assistant_message": "完成\nDOCGOV_COMPLETE",
    }, docs)
    assert stopped["reason"] == "no_binding"
    assert read_state(first) == "active"


def test_hook_marker_must_be_standalone(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-严格标记")
    gov.write_binding_receipt(docs, "strict-session", f"inventory/active/{task.name}", "test")
    result = handle_event({
        "event": "Stop",
        "session_id": "strict-session",
        "last_assistant_message": "说明 DOCGOV_COMPLETE 只是示例",
    }, docs)
    assert result["status"] == "noop"
    assert read_state(task) == "active"


def test_hook_requires_last_assistant_message_for_completion(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-严格字段")
    gov.write_binding_receipt(docs, "field-session", f"inventory/active/{task.name}", "test")
    result = handle_event({
        "event": "Stop",
        "session_id": "field-session",
        "message": "DOCGOV_COMPLETE",
    }, docs)
    assert result["status"] == "noop" and result["reason"] == "no_completion_signal"


def test_hook_duplicate_stop_is_noop_after_formal_failure(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-重复停止")
    gov.write_binding_receipt(docs, "duplicate-session", f"inventory/active/{task.name}", "test")
    event = {
        "event": "Stop",
        "session_id": "duplicate-session",
        "last_assistant_message": "完成\nDOCGOV_COMPLETE",
    }
    first = handle_event(event, docs)
    second = handle_event(event, docs)
    assert first["status"] == "needs_work"
    assert second["status"] == "noop" and second["reason"] == "duplicate_event"


def test_hook_retained_binding_does_not_rearm_same_stop_event(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-续跑去重")
    session = "retained-loop-session"
    gov.write_binding_receipt(docs, session, f"inventory/active/{task.name}", "test")
    stop = {
        "event": "Stop",
        "session_id": session,
        "event_id": "same-stop-event",
        "last_assistant_message": "完成\nDOCGOV_COMPLETE",
    }
    first = handle_event(stop, docs)
    assert first["status"] == "needs_work"

    retained = handle_event({
        "event": "UserPromptSubmit",
        "session_id": session,
        "prompt": "继续处理",
    }, docs)
    assert retained["reason"] == "retained"

    repeated = handle_event(stop, docs)
    assert repeated["status"] == "noop"
    assert repeated["reason"] == "duplicate_event"


def test_hook_stop_warns_after_formal_rework_limit(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-停止返工上限")
    session = "rework-stop-session"
    gov.write_binding_receipt(docs, session, f"inventory/active/{task.name}", "test")
    event = {
        "event": "Stop",
        "session_id": session,
        "turn_id": "turn-1",
        "last_assistant_message": "完成\nDOCGOV_COMPLETE",
    }
    for index in range(3):
        event["turn_id"] = f"turn-{index}"
        event["stop_hook_active"] = index > 0
        # 每轮先修改任务材料（模拟一次未成功的返工）；新材料的失败才计入上限。
        readme = task / "README.md"
        readme.write_text(
            readme.read_text(encoding="utf-8") + f"\n<!-- 返工 {index} -->\n", encoding="utf-8"
        )
        result = handle_event(event, docs)
        if index < 2:
            assert result["status"] == "needs_work"
        else:
            assert result["status"] == "warning"
            assert result["reason"] == "review_blocked"
    from core.lifecycle import read_readme

    assert read_readme(task)[0]["state"] == "review_blocked"


def test_hook_archive_path_is_not_bound(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-归档提示")
    archive = docs / "inventory" / "archive" / task.name
    archive.parent.mkdir(parents=True, exist_ok=True)
    task.rename(archive)
    previous = write_task(docs, "inventory", "2026-09-04-此前绑定任务")
    gov.write_binding_receipt(docs, "archive-session", f"inventory/active/{previous.name}", "test")
    result = handle_event({
        "event": "UserPromptSubmit",
        "session_id": "archive-session",
        "prompt": f"检查 docs/inventory/archive/{task.name}",
    }, docs)
    assert result["reason"] == "archive_path"
    assert gov.read_binding(docs, "archive-session") is None
    stopped = handle_event({
        "event": "Stop", "session_id": "archive-session",
        "last_assistant_message": "完成\nDOCGOV_COMPLETE",
    }, docs)
    assert stopped["reason"] == "no_binding"
    assert read_state(previous) == "active"


def test_hook_stop_hook_active_still_requires_binding(docs: Path) -> None:
    from hook_entry import handle_event

    result = handle_event({
        "event": "Stop",
        "session_id": "loop-session",
        "stop_hook_active": True,
        "last_assistant_message": "完成\nDOCGOV_COMPLETE",
    }, docs)
    assert result["status"] == "noop" and result["reason"] == "no_binding"


@pytest.mark.parametrize("turn_id", [None, "same-user-turn"])
def test_hook_continued_stop_rechecks_repaired_material_without_event_id(docs: Path, turn_id: str | None) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-05-同文案返工")
    session = "repaired-material-session"
    gov.write_binding_receipt(docs, session, f"inventory/active/{task.name}", "test")
    run(docs, "record-refinements", "--task", str(task),
        "--none", "--reason", "无稳定提炼内容")
    stop = {
        "event": "Stop", "session_id": session, "turn_id": turn_id,
        "last_assistant_message": "完成\nDOCGOV_COMPLETE",
    }
    assert handle_event(stop, docs)["status"] == "needs_work"
    continued = {**stop, "stop_hook_active": True}
    assert handle_event(continued, docs)["reason"] == "duplicate_event"

    # Claude-style envelopes need not have an event ID or different final text.
    # State/review writes do not rearm Stop, but genuinely repaired evidence does.
    (task / "verification.md").write_text(VERIFICATION_OK, encoding="utf-8")
    result = handle_event(continued, docs)
    assert result["status"] == "warning" and result["reason"] == "finalize_blocked"
    assert read_state(task) == "accepted"  # New evidence is reviewed, but documents alone cannot close the task.
    assert not (docs / "inventory" / "archive" / task.name).exists()


def test_hook_explicit_duplicate_stays_duplicate_until_new_rework_event(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-05-显式返工事件")
    session = "rework-event-session"
    gov.write_binding_receipt(docs, session, f"inventory/active/{task.name}", "test")
    run(docs, "record-refinements", "--task", str(task),
        "--none", "--reason", "无稳定提炼内容")
    first = {
        "event": "Stop", "session_id": session, "event_id": "stop-before-repair",
        "last_assistant_message": "完成\nDOCGOV_COMPLETE",
    }
    assert handle_event(first, docs)["status"] == "needs_work"
    (task / "verification.md").write_text(VERIFICATION_OK, encoding="utf-8")
    repeated = {**first, "stop_hook_active": True}
    assert handle_event(repeated, docs)["reason"] == "duplicate_event"
    assert read_state(task) == "needs_work"

    result = handle_event({**repeated, "event_id": "stop-after-repair"}, docs)
    assert result["status"] == "warning" and result["reason"] == "finalize_blocked"
    assert read_state(task) == "accepted"
    assert not (docs / "inventory" / "archive" / task.name).exists()


def test_hook_rejects_traversal_path(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-路径安全")
    result = handle_event({
        "event": "UserPromptSubmit",
        "session_id": "traversal-session",
        "prompt": f"处理 docs/inventory/active/../active/{task.name}",
    }, docs)
    assert result["reason"] == "no_task_path"
    assert gov.read_binding(docs, "traversal-session") is None


def test_hook_rejects_cross_project_absolute_path_suffix(docs: Path, tmp_path: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    other = tmp_path / "other-project" / "docs" / "inventory" / "active" / "2026-09-04-外部任务"
    other.mkdir(parents=True)
    (other / "README.md").write_text("# 外部任务\n", encoding="utf-8")
    result = handle_event({
        "event": "UserPromptSubmit",
        "session_id": "cross-project-session",
        "prompt": f"处理 {other}",
    }, docs)
    assert result["reason"] == "no_task_path"
    assert gov.read_binding(docs, "cross-project-session") is None


def test_finalize_does_not_require_noop_refinement_receipt(docs: Path) -> None:
    task = review_doc(docs)
    (task / "reviews" / "refinements.json").unlink()
    result = run(docs, "finalize", "--task", str(task), "--user-request", "请归档这个已验收的文档任务")
    assert result[0] == 0
    assert (docs / "inventory" / "archive" / task.name).is_dir()


def test_finalize_rolls_back_when_module_sync_fails(docs: Path, monkeypatch) -> None:
    """A post-move module README failure must not lose the active task."""
    task = review_doc(docs)
    from core import finalize as finalize_mod

    def fail_sync(_module_dir):
        raise OSError("simulated module README failure")

    monkeypatch.setattr("core.governance.sync_module_readme", fail_sync)
    result = finalize_mod.finalize(
        task,
        "active",
        docs / "inventory",
        docs / "inventory" / "archive",
        user_request="请归档这个已验收的文档任务",
    )
    assert result["status"] == "blocked"
    assert "simulated module README failure" in result["message"]
    assert task.is_dir()
    assert not (docs / "inventory" / "archive" / task.name).exists()


def test_record_refinements_cli_supports_none(docs: Path) -> None:
    task = write_task(docs, "inventory", "2026-09-04-无提炼声明")
    code, out = run(docs, "record-refinements", "--task", str(task), "--none", "--reason", "无稳定知识")
    assert code == 0 and "提炼收据" in out
    import json

    payload = json.loads((task / "reviews" / "refinements.json").read_text(encoding="utf-8"))
    assert payload["moved"] == {"SOP": [], "reference": []}
    assert payload["note"] == "无稳定知识"


def test_record_refinements_none_reason_is_optional(docs: Path) -> None:
    task = write_task(docs, "inventory", "2026-09-04-提炼原因")
    code, out = run(docs, "record-refinements", "--task", str(task), "--none")
    assert code == 0


def test_record_refinements_accepts_module_relative_path(docs: Path) -> None:
    task = write_task(docs, "inventory", "2026-09-04-提炼路径")
    target = docs / "inventory" / "SOP" / "archive-task.md"
    target.write_text("# SOP\n", encoding="utf-8")
    code, out = run(docs, "record-refinements", "--task", str(task),
                    "--sop", "SOP/archive-task.md")
    assert code == 0 and "提炼收据" in out
    from core.finalize import _verify_refinements

    assert _verify_refinements(task) == []


def test_hook_background_task_blocks(docs: Path) -> None:
    from hook_entry import handle_event

    ev = {"event": "Stop", "session_id": "s2", "run_id": "s2", "background_task": [{"id": 1}],
          "task_path": "docs/inventory/active/2026-09-04-锁任务", "message": "[DOCGOV_COMPLETE]"}
    res = handle_event(ev, docs)
    assert res["status"] == "noop" and res["reason"] == "background_tasks_active"


def test_hook_task_completed_is_telemetry_only(docs: Path) -> None:
    from hook_entry import handle_event

    ev = {"event": "TaskCompleted", "session_id": "s3",
          "task_path": "docs/inventory/active/2026-09-04-锁任务"}
    res = handle_event(ev, docs)
    assert res["reason"] == "telemetry_only"
    assert "不推进" in res["message"]


def test_hook_document_completion_advances_review_but_keeps_active(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-钩子任务",
                      extra_files={"verification.md": VERIFICATION_OK})
    gov.write_binding_receipt(docs, "session-xyz", "inventory/active/2026-09-04-钩子任务", "test")
    run(docs, "record-refinements", "--task", str(task),
        "--none", "--reason", "钩子测试无稳定提炼")
    ev = {"event": "Stop", "session_id": "session-xyz", "run_id": "session-xyz",
          "last_assistant_message": "准备完成\nDOCGOV_COMPLETE"}
    res = handle_event(ev, docs)
    assert res["status"] == "warning" and res["reason"] == "finalize_blocked"
    archive = docs / "inventory" / "archive" / task.name
    assert not archive.exists()
    assert read_state(task) == "accepted"


def test_hook_finalize_gate_warns_without_block_loop(docs: Path) -> None:
    from core import governance as gov
    from hook_entry import handle_event

    task = write_task(docs, "inventory", "2026-09-04-钩子门禁告警",
                      extra_files={"verification.md": VERIFICATION_OK})
    run(docs, "report-complete", "--task", str(task))
    run(docs, "formal-review", "--task", str(task))
    (docs / "inventory" / "archive" / task.name).mkdir()  # Real target conflict, not a missing no-op receipt.
    gov.write_binding_receipt(docs, "finalize-gate-session", f"inventory/active/{task.name}", "test")
    result = handle_event({
        "event": "Stop",
        "session_id": "finalize-gate-session",
        "last_assistant_message": "完成\nDOCGOV_COMPLETE",
    }, docs)
    assert result["status"] == "warning" and result["reason"] == "finalize_blocked"
    assert task.is_dir()


def test_hook_recursive_skips(docs: Path) -> None:
    import os

    from hook_entry import handle_event

    os.environ["DOCGOV_INTERNAL_REVIEW"] = "1"
    try:
        ev = {"event": "Stop", "session_id": "s4", "task_path": "docs/inventory/active/x",
              "message": "[DOCGOV_COMPLETE]"}
        res = handle_event(ev, docs)
        assert res["reason"] == "recursive"
    finally:
        os.environ.pop("DOCGOV_INTERNAL_REVIEW", None)
