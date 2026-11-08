"""复杂任务：formal pass → substantive_review_pending → record-review pass → finalize。"""
from __future__ import annotations

from pathlib import Path

from conftest import VERIFICATION_OK, write_task


def run(docs: Path, *argv: str) -> tuple[int, str]:
    from docgov import main

    import contextlib
    import io

    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        code = main(["--docs-root", str(docs), *argv])
    return code, out.getvalue()


def read_state(task: Path) -> str:
    from core.lifecycle import read_readme

    meta, _ = read_readme(task)
    return str(meta.get("state"))


def test_complex_task_needs_substantive(docs: Path) -> None:
    task = write_task(
        docs, "wf", "2026-09-04-复杂流程",
        frontmatter={"state": "active", "complexity": "complex",
                     "review_policy": "substantive-on-complex"},
        extra_files={"verification.md": VERIFICATION_OK},
    )
    run(docs, "report-complete", "--task", str(task))
    code, out = run(docs, "formal-review", "--task", str(task))
    assert code == 0
    assert "substantive_review_pending" in out
    assert read_state(task) == "substantive_review_pending"

    # 未授权实质审查：状态保持 pending（finalize 被门禁阻止）
    code, out = run(docs, "finalize", "--task", str(task))
    assert code == 2 and "实质审查" in out

    # 用户授权后实质审查通过 → accepted（pass 必须带 evidence）
    code, out = run(docs, "record-review", "--task", str(task),
                    "--verdict", "pass", "--evidence", "reviewer@abc123 验收通过：导出字段齐全")
    assert code == 0 and "accepted" in out
    assert read_state(task) == "accepted"
    assert (task / "reviews" / "substantive.json").is_file()

    # 幂等重复同一结果（同基线同内容）→ noop，不重复推进
    code, out = run(docs, "record-review", "--task", str(task),
                    "--verdict", "pass", "--evidence", "reviewer@abc123 验收通过：导出字段齐全")
    assert code == 0 and "幂等" in out

    run(docs, "record-refinements", "--task", str(task),
        "--none", "--reason", "复杂示例无稳定提炼")
    code, out = run(docs, "finalize", "--task", str(task), "--user-request", "请归档这个已验收的文档任务")
    assert code == 0 and "已归档" in out


def test_substantive_fail_goes_needs_work(docs: Path) -> None:
    task = write_task(
        docs, "wf", "2026-09-04-复杂失败",
        frontmatter={"state": "active", "complexity": "complex",
                     "review_policy": "substantive-on-complex"},
        extra_files={"verification.md": VERIFICATION_OK},
    )
    run(docs, "report-complete", "--task", str(task))
    run(docs, "formal-review", "--task", str(task))
    assert read_state(task) == "substantive_review_pending"

    # 外部结果必须回传 prepare-review 的 task_id 与审查基线（录入时不得重绑定）
    import json

    from core.lifecycle import current_state, effective_task_id
    from core.review import current_baseline

    meta, _state, _body = current_state(task, "active")
    payload = json.dumps({
        "protocol_version": "2",
        "task_id": effective_task_id(task, meta),
        "review_kind": "substantive",
        "verdict": "fail",
        "acceptance_gaps": ["验收项A未达成：导出结果缺字段X"],
        "criteria": [{"requirement": "字段X", "verdict": "fail", "evidence": ["task:verification.md"], "reason": "缺字段"}],
        "evidence": ["task:verification.md"],
        "followup_candidates": [],
        "reviewer": {"harness": "docgov-cli", "model": "manual", "run_id": "r1"},
        "reviewed_baseline": current_baseline(task),
    }, ensure_ascii=False)
    code, out = run(docs, "record-review", "--task", str(task), "--payload", payload)
    assert code == 0 and "needs_work" in out
    assert read_state(task) == "needs_work"

    # needs_work 可再次 report-complete → 返工
    code, out = run(docs, "report-complete", "--task", str(task))
    assert code == 0 and "reported" in out
    assert read_state(task) == "implementation_reported"

    # 后续实质通过后再归档（pass 必须带 evidence）
    run(docs, "formal-review", "--task", str(task))
    code, out = run(docs, "record-review", "--task", str(task),
                    "--verdict", "pass", "--evidence", "二次修复后验收通过")
    assert code == 0
    run(docs, "record-refinements", "--task", str(task),
        "--none", "--reason", "修复任务无稳定提炼")
    code, out = run(docs, "finalize", "--task", str(task), "--user-request", "请归档这个已验收的文档任务")
    assert code == 0
