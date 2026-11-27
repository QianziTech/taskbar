"""状态机收敛：文档型归档依据、门禁语义、验收入口与重开。"""
from __future__ import annotations

import json

from conftest import VERIFICATION_OK, write_task
from core.finalize import finalize, gate_review, finalize as finalize_mod, reopen
from core.lifecycle import BODY_TO_STATE, STATES, body_status, read_readme, set_state
from core.review import record_acceptance
from core.tasks import inspect, report_complete


def doc_task(docs, name: str, *, with_verification: bool = True):
    extra = {"verification.md": VERIFICATION_OK} if with_verification else None
    task = write_task(docs, "inventory", name, extra_files=extra)
    assert read_readme(task)[0]["review_scope"] == []
    return task


def archive_dirs(task):
    return task.parents[1], task.parents[1] / "archive"


def test_doc_task_archives_with_materials_and_confirmation(docs):
    task = doc_task(docs, "2026-11-27-文档交付")
    recorded = record_acceptance(task, "active", user_confirmation="文档核对完毕，可以归档",
                                 evidence=["逐节核对 research/plan；结论一致"])
    assert recorded["status"] == "recorded"
    module, archive = archive_dirs(task)
    assert gate_review(task, read_readme(task)[0]) == []
    assert inspect(task, "active", docs)["next_action"].startswith("docgov finalize --task ")
    result = finalize(task, "active", module, archive)
    assert result["status"] == "archived", result
    archived = archive / task.name
    assert read_readme(archived)[0]["state"] == "archived"


def test_doc_task_without_record_material_is_rejected(docs):
    task = doc_task(docs, "2026-11-27-缺核对记录", with_verification=False)
    report_complete(task, "active")
    record_acceptance(task, "active", user_confirmation="确认通过", evidence=["口头核对"])
    problems = gate_review(task, read_readme(task)[0])
    assert any("材料不完整" in p for p in problems)


def test_doc_task_requires_user_confirmation(docs):
    task = doc_task(docs, "2026-11-27-无确认")
    set_state(task, "active", "accepted")
    problems = gate_review(task, read_readme(task)[0])
    assert any("record-acceptance" in p for p in problems)
    module, archive = archive_dirs(task)
    assert finalize(task, "active", module, archive)["status"] == "blocked"


def test_doc_task_archive_request_needs_current_review(docs):
    task = doc_task(docs, "2026-11-27-仅归档要求", with_verification=False)
    set_state(task, "active", "accepted")
    module, archive = archive_dirs(task)
    result = finalize(task, "active", module, archive, user_request="请归档这个文档任务")
    assert result["status"] == "blocked"
    assert "材料不完整" in result["message"]


def test_report_complete_only_declares_candidate_completion(docs, reviewer_stub):
    task = doc_task(docs, "2026-11-27-候选完成", with_verification=False)
    assert report_complete(task, "active")["status"] == "reported"
    assert read_readme(task)[0]["state"] == "implementation_reported"
    assert not reviewer_stub
    assert not (task / "reviews").exists()
    assert report_complete(task, "active")["status"] == "noop"


def test_inspect_skips_gate_outside_archive_states(docs):
    task = doc_task(docs, "2026-11-27-进行中")
    data = inspect(task, "active", docs)
    assert data["gate_applicable"] is False
    assert data["gate_ready"] is None
    assert "report-complete" in data["next_action"]
    assert data["gate_problems"] == []
    assert data["state_since"] is None  # 未经状态转换的任务不编造时间
    report_complete(task, "active")
    assert inspect(task, "active", docs)["state_since"]


def test_cancel_requires_reason(docs):
    from core.finalize import cancel

    task = doc_task(docs, "2026-11-27-取消")
    assert cancel(task, "active", None)["status"] == "blocked"
    assert cancel(task, "active", "范围撤销")["status"] == "canceled"


def test_reopen_revokes_acceptance_and_blocks_archive(docs):
    task = doc_task(docs, "2026-11-27-重开")
    report_complete(task, "active")
    record_acceptance(task, "active", user_confirmation="通过", evidence=["现场核对"])
    assert reopen(task, "active", to="active", reason="发现漏项")["status"] == "reopened"
    assert read_readme(task)[0]["state"] == "active"
    record = json.loads((task / "reviews/acceptance.json").read_text(encoding="utf-8"))
    assert record["revoked_on"] and record["revoke_reason"] == "发现漏项"
    assert any("撤销" in p for p in gate_review(task, read_readme(task)[0]))


def test_reopen_rejects_archived_and_missing_reason(docs):
    task = doc_task(docs, "2026-11-27-已归档")
    assert reopen(task, "archive", to="active", reason="x")["status"] == "blocked"
    set_state(task, "active", "accepted")
    assert reopen(task, "active", to="active", reason=" ")["status"] == "error"


def test_body_status_round_trips_for_live_states(docs):
    task = doc_task(docs, "2026-11-27-正文状态")
    for state in STATES:
        if state == "archived":
            continue  # 归档目录由 area 判定，正文统一写“已完成”
        set_state(task, "active", state)
        _, body = read_readme(task)
        assert BODY_TO_STATE[body_status(body)] == state
