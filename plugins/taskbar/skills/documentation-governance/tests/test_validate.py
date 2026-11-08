"""向后兼容：旧任务（无 frontmatter）与校验脚本行为。"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from conftest import VERIFICATION_OK, write_task

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"


def validate(docs: Path, *extra: str) -> tuple[int, str]:
    import os

    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    proc = subprocess.run(
        [sys.executable, str(SCRIPTS / "validate_docs_structure.py"),
         "--docs-root", str(docs), *extra],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
        env=env,
    )
    return proc.returncode, (proc.stdout or "") + (proc.stderr or "")


def test_legacy_task_without_frontmatter(docs: Path) -> None:
    # 旧 README：只有正文 状态：进行中，没有 frontmatter
    task = docs / "inventory" / "active" / "2026-08-01-遗留任务"
    task.mkdir(parents=True)
    (task / "README.md").write_text(
        "# 任务概要\n\n> 状态：进行中\n\n## 目标\n\n遗留目标\n\n## 依据\n\n- 依据：历史提交\n\n## 下一步\n\n- x\n",
        encoding="utf-8",
    )
    code, out = validate(docs)
    assert code == 0, out

    # docgov 状态回退推导 → active；adopt 一次性初始化 frontmatter
    from docgov import main

    import contextlib
    import io

    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        main(["--docs-root", str(docs), "inspect", "--task", str(task)])
    assert "state: active" in buf.getvalue()

    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        main(["--docs-root", str(docs), "adopt", "--task", str(task)])
    assert "state=active" in buf.getvalue()
    text = (task / "README.md").read_text(encoding="utf-8")
    assert text.startswith("---")
    assert "state: active" in text
    # 正文语义未改
    assert "> 状态：进行中" in text


def test_legacy_archived_task_passes(docs: Path) -> None:
    old = write_task(docs, "inventory", "2026-07-01-已归档旧任务",
                     body_status="已完成", frontmatter=None)
    # 没有 frontmatter → 移到 archive（模拟历史归档），校验仍通过
    dest = docs / "inventory" / "archive" / old.name
    old.rename(dest)
    code, out = validate(docs)
    assert code == 0, out


def test_invalid_state_rejected(docs: Path) -> None:
    write_task(docs, "inventory", "2026-09-04-坏状态任务",
               frontmatter={"state": "not-a-state"})
    code, out = validate(docs)
    assert code == 1
    assert "frontmatter state 非法" in out


def test_descriptive_body_status_and_bullet_passes(docs: Path) -> None:
    # 真实项目旧 README 常见形态：自由描述状态（非枚举）+ `> 状态：` / `- 状态：`
    task = docs / "inventory" / "active" / "2026-09-04-真实形态旧任务"
    task.mkdir(parents=True)
    (task / "README.md").write_text(
        "# 任务概要\n\n> 状态：代码实施完成，待打包验收\n> 立项日期：2026-09-04\n\n"
        "## 目标\n\n目标\n\n## 依据\n\n- 依据：历史\n\n## 下一步\n\n- x\n",
        encoding="utf-8",
    )
    code, out = validate(docs)
    assert code == 0, out

    task2 = docs / "inventory" / "active" / "2026-09-04-列表写法任务"
    task2.mkdir(parents=True)
    (task2 / "README.md").write_text(
        "# 任务概要\n\n- 状态：计划中\n- 立项日期：2026-09-04\n\n"
        "## 目标\n\n目标\n\n## 依据\n\n- 依据：历史\n\n## 下一步\n\n- x\n",
        encoding="utf-8",
    )
    code, out = validate(docs)
    assert code == 0, out


def test_docgov_descriptive_status_requires_adopt(docs: Path) -> None:
    from docgov import main

    import contextlib
    import io

    task = docs / "inventory" / "active" / "2026-09-04-待初始化任务"
    task.mkdir(parents=True)
    (task / "README.md").write_text(
        "# 任务概要\n\n> 状态：实现完成（待新批次验收）\n\n"
        "## 目标\n\n目标\n\n## 依据\n\n- 依据：历史\n\n## 下一步\n\n- x\n",
        encoding="utf-8",
    )
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        code = main(["--docs-root", str(docs), "inspect", "--task", str(task)])
    # 无法从自由描述回退机器状态 → 提示 adopt
    assert code == 2
    assert "adopt" in buf.getvalue()

    before = (task / "README.md").read_text(encoding="utf-8")
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        code = main(["--docs-root", str(docs), "adopt", "--task", str(task)])
    assert code == 2
    assert (task / "README.md").read_text(encoding="utf-8") == before
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = main(["--docs-root", str(docs), "adopt", "--task", str(task), "--state", "active"])
    assert code == 0
    assert "state=active" in buf.getvalue()
    # 正文自由描述保留
    assert "实现完成（待新批次验收）" in (task / "README.md").read_text(encoding="utf-8")


def test_reviews_dir_allowed_and_json_ignored_for_links(docs: Path) -> None:
    task = write_task(docs, "inventory", "2026-09-04-带审查任务",
                      extra_files={"verification.md": VERIFICATION_OK})
    (task / "reviews").mkdir()
    (task / "reviews" / "formal.json").write_text('{"verdict":"pass"}', encoding="utf-8")
    code, out = validate(docs)
    assert code == 0, out
