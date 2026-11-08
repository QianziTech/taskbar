"""简单任务完整闭环：report-complete → formal-review(pass) → accepted → finalize 归档。"""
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


def test_simple_task_full_flow(docs: Path) -> None:
    task = write_task(
        docs, "inventory", "2026-09-04-示例任务",
        extra_files={"verification.md": VERIFICATION_OK},
    )
    # inspect 初始状态
    code, out = run(docs, "inspect", "--task", str(task))
    assert code == 0
    assert "state: active" in out

    # report-complete → implementation_reported
    code, out = run(docs, "report-complete", "--task", str(task))
    assert code == 0 and "implementation_reported" in out
    assert read_state(task) == "implementation_reported"

    # 幂等：重复 report-complete
    code, out = run(docs, "report-complete", "--task", str(task))
    assert code == 0 and "幂等" in out

    # formal-review（simple 无需实质审查）→ accepted
    code, out = run(docs, "formal-review", "--task", str(task))
    assert code == 0 and "accepted" in out
    assert read_state(task) == "accepted"
    assert (task / "reviews" / "formal.json").is_file()

    code, out = run(docs, "record-refinements", "--task", str(task),
                    "--none", "--reason", "示例任务无稳定 SOP/reference")
    assert code == 0

    # 纯文档审查通过仍不构成归档依据。
    code, out = run(docs, "inspect", "--task", str(task))
    assert "gate_ready: False" in out

    # finalize → 归档
    archive_target = docs / "inventory" / "archive" / task.name
    assert not archive_target.exists()
    code, out = run(docs, "finalize", "--task", str(task), "--user-request", "请归档这个已验收的文档任务")
    assert code == 0 and "已归档" in out
    assert not task.exists()
    assert archive_target.is_dir()
    # 归档 README 状态 archived
    assert read_state(archive_target) == "archived"

    # 再次指向 archive 路径 finalize → already_archived（幂等）
    code, out = run(docs, "finalize", "--task", str(archive_target))
    assert code == 0 and "已在 archive" in out


def test_finalize_blocked_before_review(docs: Path) -> None:
    task = write_task(docs, "inventory", "2026-09-04-未审查任务")
    code, out = run(docs, "finalize", "--task", str(task))
    assert code == 2
    assert "归档门禁未通过" in out or "finalize 仅在状态" in out
    assert task.exists()


def test_cancel_then_finalize(docs: Path) -> None:
    task = write_task(docs, "inventory", "2026-09-04-取消任务")
    code, out = run(docs, "cancel", "--task", str(task), "--reason", "范围撤销")
    assert code == 0 and "canceled" in out
    run(docs, "record-refinements", "--task", str(task),
        "--none", "--reason", "取消任务无提炼")
    code, out = run(docs, "finalize", "--task", str(task))
    assert code == 0 and "已归档" in out
    archive = docs / "inventory" / "archive" / task.name
    assert read_state(archive) == "archived"
    # Rechecking an already archived canceled task does not require a review
    # receipt that was intentionally bypassed by cancel.
    code, out = run(docs, "finalize", "--task", str(archive))
    assert code == 0 and "已在 archive" in out
