"""Generic 适配器薄层：事件解析与路由（stop ≠ 归档）。"""
from __future__ import annotations

import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from adapters.generic import Capabilities, HarnessEvent, parse_event, route_event  # noqa: E402


def test_parse_event_defaults():
    payload = {
        "protocol_version": "1",
        "event": "execution_stopped",
        "harness": "codex",
        "run_id": "opaque-run-id",
        "task_path": "docs/inventory/active/2026-09-04-task",
    }
    ev = parse_event(payload)
    assert ev.event == "execution_stopped"
    assert not ev.capabilities.stop_can_block


def test_route_stop_to_report_complete():
    calls: list[tuple] = []

    def call_core(command, task_path, extras):
        calls.append((command, task_path, extras))
        return {"status": "reported"}

    ev = HarnessEvent(event="execution_stopped", harness="codex",
                      task_path="docs/inventory/active/2026-09-04-task",
                      run_id="opaque-run-id",
                      capabilities=Capabilities(stop_can_block=False))
    result = route_event(ev, call_core)
    assert result["status"] == "reported"
    assert calls[0][0] == "report-complete"
    # run_id 作为运行凭据透传，不解释内部格式
    assert calls[0][2]["run_id"] == "opaque-run-id"


def test_task_completed_is_telemetry_only():
    # TaskCompleted 只记遥测，不等同 docs 验收完成
    ev = HarnessEvent(event="task_completed", harness="claude_code",
                      task_path="docs/wf/active/2026-09-04-x")
    out = route_event(ev, lambda *a: {"command": a[0]})
    assert out == {"command": "telemetry"}


def test_missing_task_path_blocks():
    ev = HarnessEvent(event="execution_stopped", harness="generic", task_path=None)
    out = route_event(ev, lambda *a: {})
    assert out["status"] == "blocked"
