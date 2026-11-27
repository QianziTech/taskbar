"""低成本实现审查与后继任务路由。"""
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


def test_review_failure_then_repair(docs: Path) -> None:
    task = write_task(
        docs, "inventory", "2026-09-04-有遗留计划",
        extra_files={
            "plan.md": "# 实施计划\n\n## 范围\n\n## 非目标\n\n## 实施步骤\n\n- [ ] 未完成的步骤\n\n## 验收标准\n",
        },
    )
    run(docs, "report-complete", "--task", str(task))
    code, out = run(docs, "formal-review", "--task", str(task))
    assert code == 2 and "needs_work" in out
    assert read_state(task) == "needs_work"
    # 修复计划与验证证据后再走通（无 verification → formal 缺证据；补 verification.md）
    (task / "plan.md").write_text(
        "# 实施计划\n\n## 实施步骤\n\n- [x] 已完成步骤\n\n## 验收标准\n", encoding="utf-8"
    )
    (task / "verification.md").write_text(
        "# 验证记录\n\n## 结果\n全部通过。\n\n## 命令与输出摘要\npython -m pytest -> 3 passed\n\n## 代码与提交依据\nrepo@abc123\n",
        encoding="utf-8",
    )
    run(docs, "report-complete", "--task", str(task))
    code, out = run(docs, "formal-review", "--task", str(task))
    assert code == 0 and "accepted" in out


def test_formal_noop_when_already_accepted(docs: Path) -> None:
    task = write_task(docs, "inventory", "2026-09-04-已接受任务",
                      extra_files={"verification.md": VERIFICATION_OK})
    run(docs, "report-complete", "--task", str(task))
    run(docs, "formal-review", "--task", str(task))
    assert read_state(task) == "accepted"
    # 重复 formal-review → noop，不重置状态
    code, out = run(docs, "formal-review", "--task", str(task))
    assert code == 0 and "幂等" in out
    assert read_state(task) == "accepted"


def test_classify_followup_terminal(docs: Path) -> None:
    old = write_task(docs, "inventory", "2026-08-20-旧任务",
                     body_status="已完成",
                     frontmatter={"state": "accepted", "complexity": "simple"})
    code, out = run(docs, "classify-followup", "--task", str(old),
                    "--request", "对旧任务做交付后优化")
    assert code == 0 and "create_successor_and_link" in out

    # --create 新建后继任务并关联旧任务
    code, out = run(docs, "classify-followup", "--task", str(old),
                    "--request", "对旧任务做交付后优化",
                    "--create", "--name", "2026-09-04-交付后优化", "--today", "2026-09-04")
    assert code == 0 and "2026-09-04-交付后优化" in out
    succ = docs / "inventory" / "active" / "2026-09-04-交付后优化"
    assert succ.is_dir()
    # 旧任务被加反向 backlinks
    from core.lifecycle import read_readme

    meta, body = read_readme(old)
    assert any("2026-09-04-交付后优化" in b for b in (meta.get("backlinks") or []))
    assert "后继任务" in body


def test_classify_needs_work_continue(docs: Path) -> None:
    task = write_task(
        docs, "inventory", "2026-09-04-返工任务",
        extra_files={"plan.md": "# 实施计划\n\n## 实施步骤\n\n- [ ] 未完成\n\n## 验收标准\n"},
    )
    run(docs, "report-complete", "--task", str(task))
    run(docs, "formal-review", "--task", str(task))
    assert read_state(task) == "needs_work"
    code, out = run(docs, "classify-followup", "--task", str(task), "--request", "接着修")
    assert code == 0 and "continue_current" in out


def test_supersede_links(docs: Path) -> None:
    old = write_task(docs, "wf", "2026-08-01-被替代任务")
    run(docs, "supersede", "--task", str(old),
        "--predecessor", "wf/active/2026-09-04-新任务", "--reason", "改用新方案")
    assert read_state(old) == "superseded"
    run(docs, "record-refinements", "--task", str(old),
        "--none", "--reason", "被后继替代，无需提炼")
    code, out = run(docs, "finalize", "--task", str(old))
    assert code == 0 and "已归档" in out
