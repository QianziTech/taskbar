from conftest import write_task
from core.governance import read_binding
from core.workspace import search_tasks
from hook_entry import handle_workspace_event
from test_cli_subprocess import run_cli


def record(task, *args):
    return run_cli(task.parents[2], "record-execution", "--task", str(task), *args)


def bind(task, harness, **source):
    root = task.parents[3]
    return handle_workspace_event(
        {"hook_event_name": "UserPromptSubmit", "cwd": str(root), "prompt": str(task), **source},
        repo=str(root), harness=harness,
    )


def test_hook_sources_and_manual_handoff_share_the_existing_log(docs):
    task = write_task(docs, "work", "change", frontmatter={"state": "active", "task_id": "TASK-1"})
    readme = (task / "README.md").read_bytes()
    log = task / "prior-execution.md"
    log_args = ("--log", log.name)
    original = b"# Existing log\r\n\r\nPrevious notes.\r\n"
    log.write_bytes(original)
    for harness, session, fields in (
        ("codex", "thread-1", {"turn_id": "turn-1", "message_id": "message-1", "session_link": "https://example.test/session"}),
        ("claude-code", "thread-2", {"transcript_path": "/private/thread-2.jsonl", "permission_mode": "default",
                                     "prompt_id": "claude-prompt-1"}),
    ):
        result = bind(task, harness, session_id=session, **fields)
        assert result["status"] == "bound"
        assert f'--binding "{session}"' in result["additional_context"]
        assert "原生会话 ID" not in log.read_text(encoding="utf-8")
    codex = ("--harness", "codex", "--binding", "thread-1", *log_args)
    assert record(task, *codex, "--summary", "Ran build", "--evidence", "verification.md")[0] == 0
    before = log.read_bytes()
    assert record(task, *codex, "--summary", "Ran build")[0] == 0
    assert log.read_bytes() == before
    assert record(task, *codex, "--summary", "Build passed")[0] == 0
    assert record(task, *log_args, "--harness", "claude-code", "--binding", "thread-2",
                  "--summary", "Reviewed output")[0] == 0
    target = search_tasks(docs, "TASK-1")["matches"][0]["path"]
    assert target == str(task)
    text = log.read_text(encoding="utf-8")
    assert log.read_bytes().startswith(original)
    assert text.count("## 执行记录") == 2
    for value in ("thread-1", "turn-1", "message-1", "https://example.test/session",
                  "thread-2", "claude-prompt-1", "Build passed", "verification.md", "Reviewed output"):
        assert value in text
    assert "Ran build" not in text and "/private/" not in text
    assert (task / "README.md").read_bytes() == readme
    assert not (task / "reviews").exists()


def test_task_switch_and_run_only_binding(docs):
    first = write_task(docs, "work", "first")
    second = write_task(docs, "work", "second")
    cli = ("--harness", "codex", "--binding", "run-1", "--summary", "Checked output")
    assert bind(first, "codex", run_id="run-1", turn_id="1")["status"] == "bound"
    assert record(first, *cli)[0] == 0
    assert bind(second, "codex", run_id="run-1", turn_id="2")["status"] == "bound"
    assert record(first, *cli)[0] == 2
    assert record(second, *cli)[0] == 0
    for task, turn in ((first, "1"), (second, "2")):
        text = (task / "execution-log.md").read_text(encoding="utf-8")
        assert "**原生会话 ID** 未取得" in text
        assert "**运行 ID** run-1" in text
        assert f"**轮次 ID** {turn}" in text


def test_manual_summary_and_export_survive_archive(docs):
    task = write_task(docs, "work", "history")
    manual = ("--harness", "claude-code", "--entry", "prior-build", "--source", "user-provided notes")
    assert record(task, *manual, "--summary", "Build output was verified")[0] == 0
    log = task / "execution-log.md"
    assert "**原对话可读范围** 仅有摘要" in log.read_text(encoding="utf-8")
    assert record(task, *manual, "--summary", "Build output was verified",
                  "--visibility", "full", "--reference", "assets/export.json")[0] == 0
    text = log.read_text(encoding="utf-8")
    assert text.count("## 执行记录") == 1
    assert "**原对话可读范围** 可读完整可见导出" in text
    assert "assets/export.json" in text
    archived = task.parent.parent / "archive" / task.name
    archived.parent.mkdir(exist_ok=True)
    task.rename(archived)
    assert (archived / log.name).read_text(encoding="utf-8") == text
    assert record(archived, *manual, "--summary", "Late edit")[0] == 2


def test_read_only_invalid_disabled_and_stop_do_not_create_logs(docs):
    task = write_task(docs, "work", "read-only")
    root = docs.parent
    assert bind(task, "codex", session_id="reader")["status"] == "bound"
    stopped = handle_workspace_event(
        {"hook_event_name": "Stop", "cwd": str(root), "session_id": "reader",
         "last_assistant_message": "Here is a summary of the task."},
        repo=str(root), harness="codex",
    )
    assert stopped["reason"] == "no_completion_signal"
    assert bind(task.with_name("missing"), "codex", session_id="reader")["status"] == "noop"
    assert read_binding(docs, "reader", "codex") is None
    (root / "AGENTS.md").write_text("---\ndocgov:\n  hooks: false\n---\n", encoding="utf-8")
    assert bind(task, "codex", session_id="disabled")["reason"] == "workspace_skipped"
    assert read_binding(docs, "disabled", "codex") is None
    assert not (task / "execution-log.md").exists()


def test_finish_is_idempotent_across_replay_and_concurrent_writes(docs):
    from concurrent.futures import ThreadPoolExecutor

    task = write_task(docs, "work", "main", frontmatter={"state": "active", "execution_log": "notes.md"})
    log = task / "notes.md"
    log.write_text("# Existing\n", encoding="utf-8")
    args = ("--harness", "codex", "--entry", "turn", "--source", "manual", "--summary", "work")
    start = "2026-12-24T14:20:00-08:00"
    end = "2026-12-24T14:40:00-08:00"
    assert record(task, *args, "--at", start)[0] == 0
    before = log.read_bytes()
    for invalid in ("2026-12-24", "2026-12-24T14:10:00-08:00"):
        assert record(task, *args, "--finished-at", invalid)[0] == 2
        assert log.read_bytes() == before
    with ThreadPoolExecutor(2) as workers:
        jobs = [workers.submit(record, task, *args, *extra) for extra in
                (("--finished-at", end), ("--evidence", "verified"))]
        assert all(job.result()[0] == 0 for job in jobs)
    text = log.read_text(encoding="utf-8")
    assert text.count("## 执行记录") == 1
    assert start in text and end in text and "verified" in text
    assert record(task, *args, "--at", end, "--finished-at", "now")[0] == 0
    assert log.read_text(encoding="utf-8") == text
