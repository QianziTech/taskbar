"""Native host request/result bridge: explicit model choices cannot silently inherit."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from conftest import VERIFICATION_OK, write_task
from core import provider
from core.evidence import capture
from core.formal import run_formal_review
from core.lifecycle import read_readme, write_readme
from core.paths import TaskError
from core.review import run_substantive
from core.tasks import report_complete
from hook_entry import handle_event, _output

NATIVE_ASSESS = provider.assess


def response(package, verdict="pass"):
    return {"verdict": verdict,
            "criteria": [{"requirement": "原验收条件", "verdict": verdict,
                          "evidence": ["task:verification.md"], "reason": "实际 Agent 结果夹具"}],
            "acceptance_gaps": [] if verdict == "pass" else ["验收条件未满足"],
            "followup_candidates": []}


@pytest.fixture
def native_task(docs, monkeypatch):
    monkeypatch.setattr(provider, "assess", NATIVE_ASSESS)
    task = write_task(docs, "inventory", "2026-09-07-native",
                      extra_files={"verification.md": VERIFICATION_OK})
    report_complete(task, "active")
    return task


def finish(task, request, verdict="pass", agent_id="host-returned-agent"):
    return provider.complete_review(task, "active", request["dispatch"]["request_id"],
                                    response(capture(task), verdict), agent_id=agent_id, harness="test-native")


def test_no_configuration_uses_native_inheritance_without_accepting(native_task):
    task = native_task
    request = run_formal_review(task, "active")
    assert request["status"] == "review_requested" and request["verdict"] is None
    assert request["dispatch"]["model_policy"] == "configured_model_or_user_selection_else_inherit_current"
    assert request["dispatch"]["preference"]["model"] is None
    assert read_readme(task)[0]["state"] == "formal_review"
    assert not (task / "reviews/formal.json").exists()


def test_dispatch_instructions_and_reviewer_prompt_keep_distinct_responsibilities(native_task):
    dispatch = run_formal_review(native_task, "active", harness="codex")["dispatch"]
    instructions = dispatch["instructions"]
    reviewer = dispatch["reviewer_prompt"]
    assert "先核对它与实际宿主会话一致" in instructions
    assert "request_user_input_async" in instructions
    assert "不得改绑请求" in instructions
    assert "不得修改实现" not in instructions
    assert "独立只读审查" in reviewer
    assert "逐项返回 requirement/verdict/evidence/reason" in reviewer
    assert "缺少必要材料用 needs_human" in reviewer
    assert "$defs.assessment" in reviewer
    assert "不得改绑请求" not in reviewer


@pytest.mark.parametrize("content", ["not-json", "[]"])
def test_invalid_configuration_blocks_review(native_task, content):
    config = native_task.parents[2] / ".governance/reviewers.json"
    config.parent.mkdir(parents=True, exist_ok=True)
    config.write_text(content, encoding="utf-8")
    result = run_formal_review(native_task, "active")
    assert result["verdict"] == "error"
    assert read_readme(native_task)[0]["state"] == "review_blocked"
    assert not (native_task / "reviews/formal-request.json").exists()


def test_configured_model_cannot_be_replaced(native_task):
    config = native_task.parents[2] / ".governance/reviewers.json"
    config.parent.mkdir(parents=True, exist_ok=True)
    config.write_text(json.dumps({"formal": {"model": "gpt-6-luna", "provider": "codex"}}), encoding="utf-8")
    request = run_formal_review(native_task, "active")
    for harness, model in [("codex", None), ("codex", "other-model"), ("other-harness", "gpt-6-luna")]:
        result = provider.complete_review(native_task, "active", request["dispatch"]["request_id"],
                                         response(capture(native_task)), agent_id="real-agent", harness=harness, model=model)
        assert result["status"] == "blocked"
        assert not (native_task / "reviews/formal.json").exists()
    result = provider.complete_review(native_task, "active", request["dispatch"]["request_id"],
                                     response(capture(native_task)), agent_id="real-agent", harness="codex", model="gpt-6-luna")
    assert result["verdict"] == "pass"


def test_user_selected_model_refreshes_pending_request(native_task):
    config = native_task.parents[2] / ".governance/reviewers.json"
    config.parent.mkdir(parents=True, exist_ok=True)
    config.write_text(json.dumps({"formal": {"model": "retired-model", "provider": "codex"}}), encoding="utf-8")
    first = run_formal_review(native_task, "active")
    # The host updates this field only after the user's asynchronous answer.
    config.write_text(json.dumps({"formal": {"model": "available-model", "provider": "codex"}}), encoding="utf-8")
    selected = run_formal_review(native_task, "active", recheck=True)
    assert selected["dispatch"]["preference"]["model"] == "available-model"
    assert selected["dispatch"]["request_id"] != first["dispatch"]["request_id"]
    rejected = provider.complete_review(native_task, "active", first["dispatch"]["request_id"],
                                        response(capture(native_task)), agent_id="old-agent", harness="codex", model="retired-model")
    assert rejected["status"] == "blocked"
    result = provider.complete_review(native_task, "active", selected["dispatch"]["request_id"],
                                     response(capture(native_task)), agent_id="selected-agent", harness="codex", model="available-model")
    assert result["verdict"] == "pass"
    record = json.loads((native_task / "reviews/formal.json").read_text(encoding="utf-8"))
    assert record["reviewer"]["model"] == "available-model"


def test_pending_request_reuse_and_result_idempotency(native_task):
    first = run_formal_review(native_task, "active", automatic=True)
    second = run_formal_review(native_task, "active")
    assert first["dispatch"]["request_id"] == second["dispatch"]["request_id"]
    assert second["dispatch"]["reuse_request"]
    assert finish(native_task, second)["verdict"] == "pass"
    assert finish(native_task, second)["status"] == "noop"
    assert finish(native_task, second, "fail")["status"] == "blocked"


def test_agent_failure_keeps_original_scope_for_rework(native_task):
    request = run_formal_review(native_task, "active", automatic=True)
    result = finish(native_task, request, "fail")
    assert result["verdict"] == "fail" and read_readme(native_task)[0]["state"] == "needs_work"
    record = json.loads((native_task / "reviews/formal.json").read_text(encoding="utf-8"))
    assert record["rework_count"] == 1


def test_no_request_or_empty_agent_result_cannot_pass(native_task):
    result = provider.complete_review(native_task, "active", "not-a-request", {}, agent_id="a", harness="h")
    assert result["status"] == "blocked"
    request = run_formal_review(native_task, "active")
    result = provider.complete_review(native_task, "active", request["dispatch"]["request_id"], {}, agent_id="a", harness="h")
    assert result["status"] == "blocked"
    assert not (native_task / "reviews/formal.json").exists()


def test_stale_native_result_is_not_rebound(native_task):
    request = run_formal_review(native_task, "active")
    file = native_task / "verification.md"
    file.write_text(VERIFICATION_OK + "\nnew evidence\n", encoding="utf-8")
    assert finish(native_task, request)["status"] == "blocked"
    assert run_formal_review(native_task, "active")["dispatch"]["request_id"] != request["dispatch"]["request_id"]


def test_substantive_confirmation_then_same_model_fallback(native_task):
    assert finish(native_task, run_formal_review(native_task, "active"))["verdict"] == "pass"
    assert run_substantive(native_task, "active")["status"] == "blocked"
    assert not (native_task / "reviews/substantive-request.json").exists()
    request = run_substantive(native_task, "active", approved=True)
    assert request["status"] == "review_requested"
    assert request["dispatch"]["preference"]["model"] is None
    assert read_readme(native_task)[0]["state"] == "substantive_review_pending"
    assert finish(native_task, request)["verdict"] == "pass"


def test_hook_document_pass_does_not_archive_even_with_completion_marker(native_task):
    from core.governance import write_binding_receipt
    task = native_task
    docs = task.parents[2]
    write_binding_receipt(docs, "native-session", f"inventory/active/{task.name}", "test-native")
    event = {"event": "Stop", "session_id": "native-session", "last_assistant_message": "DOCGOV_COMPLETE"}
    request = handle_event(event, docs)
    assert request["reason"] == "native_review_required"
    envelope = _output(request, "stop", "test-native")
    assert envelope["decision"] == "block" and "原生" in envelope["reason"]
    assert handle_event(event, docs)["reason"] == "duplicate_event"
    assert finish(task, request)["verdict"] == "pass"
    result = handle_event(event, docs)
    assert result["status"] == "warning" and result["reason"] == "finalize_blocked", result
    assert task.is_dir() and not (docs / "inventory/archive" / task.name).exists()


def test_cli_native_result_roundtrip(native_task):
    task = native_task
    cli = Path(__file__).resolve().parents[1] / "scripts/docgov.py"
    args = [sys.executable, "-X", "utf8", str(cli), "--docs-root", str(task.parents[2]), "--json"]
    queued = subprocess.run(args + ["formal-review", "--task", str(task)], capture_output=True, encoding="utf-8")
    assert queued.returncode == 0, queued.stderr
    request = json.loads(queued.stdout)
    output = task / "reviews/agent-output.json"
    output.write_text(json.dumps(response(capture(task))), encoding="utf-8")
    result = subprocess.run(args + ["review-result", "--task", str(task), "--request-id", request["dispatch"]["request_id"],
                                   "--agent-id", "actual-test-agent", "--harness", "test-native", "--json-file", str(output)],
                            capture_output=True, encoding="utf-8")
    assert result.returncode == 0, result.stdout + result.stderr
    assert json.loads(result.stdout)["verdict"] == "pass"


@pytest.mark.parametrize("harness", ["codex", "claude-code"])
def test_hook_delivers_complete_native_dispatch_in_host_envelope(native_task, harness):
    from core.governance import write_binding_receipt
    task = native_task
    docs = task.parents[2]
    config = provider.reviewer_config_path(task, harness)
    config.parent.mkdir(parents=True, exist_ok=True)
    config.write_text(json.dumps({"formal": {"provider": harness, "model": "preferred-test-model"}}), encoding="utf-8")
    write_binding_receipt(docs, "preferred-session", f"inventory/active/{task.name}", harness)
    event = {"event": "Stop", "session_id": "preferred-session", "last_assistant_message": "DOCGOV_COMPLETE"}
    request = handle_event(event, docs, harness=harness)
    envelope = _output(request, "stop", harness)
    assert envelope["decision"] == "block"
    # Native hooks expose only the reason, not the internal dispatch field.
    delivered = json.loads(envelope["reason"].split("\n", 1)[1])
    assert delivered == request["dispatch"]
    assert delivered["preference"] == {"model": "preferred-test-model", "harness": harness}
    assert delivered["config_path"] == str(config.resolve())


def configure(task, harness, **levels):
    path = provider.reviewer_config_path(task, harness)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(levels), encoding="utf-8")
    return path


def test_host_configs_and_pending_requests_do_not_overwrite_each_other(native_task):
    task = native_task
    codex_config = configure(task, "codex", formal={"model": "codex-model"})
    claude_config = configure(task, "claude-code", formal={"model": "claude-model"})
    first = run_formal_review(task, "active", harness="codex")["dispatch"]
    second = run_formal_review(task, "active", harness="claude-code")["dispatch"]
    assert first["preference"] == {"model": "codex-model", "harness": "codex"}
    assert second["preference"] == {"model": "claude-model", "harness": "claude-code"}
    assert first["request_id"] != second["request_id"]
    assert first["input_path"] != second["input_path"]
    configure(task, "claude-code", formal={"model": "new-claude-model"})
    third = run_formal_review(task, "active", harness="claude-code")["dispatch"]
    assert third["request_id"] != second["request_id"]
    assert json.loads(codex_config.read_text(encoding="utf-8"))["formal"]["model"] == "codex-model"
    assert json.loads(claude_config.read_text(encoding="utf-8"))["formal"]["model"] == "new-claude-model"
    assert provider.complete_review(task, "active", first["request_id"], response(capture(task)),
                                    agent_id="codex-agent", harness="codex", model="codex-model")["verdict"] == "pass"
    assert provider.complete_review(task, "active", third["request_id"], response(capture(task)),
                                    agent_id="claude-agent", harness="claude-code", model="new-claude-model")["verdict"] == "pass"


def test_host_config_precedes_legacy_and_other_host_is_ignored(native_task):
    task = native_task
    legacy = task.parents[2] / ".governance/reviewers.json"
    legacy.parent.mkdir(parents=True, exist_ok=True)
    legacy.write_text(json.dumps({"formal": {"provider": "codex", "model": "legacy-model"}}), encoding="utf-8")
    assert provider.preferences(task, "formal", "codex")["model"] == "legacy-model"
    assert provider.preferences(task, "formal", "claude-code") == {"model": None, "harness": "claude-code"}
    configure(task, "codex", formal={"model": "local-model"})
    configure(task, "claude-code", formal={})
    assert provider.preferences(task, "formal", "codex")["model"] == "local-model"
    assert provider.preferences(task, "formal", "claude-code")["model"] is None
    assert json.loads(legacy.read_text(encoding="utf-8"))["formal"]["model"] == "legacy-model"
    with pytest.raises(TaskError, match="--harness"):
        provider.preferences(task, "formal")


@pytest.mark.parametrize("value", ["not-json", "[]", '{"formal": {"provider": "claude-code"}}'])
def test_invalid_local_config_does_not_fall_back(native_task, value):
    config = configure(native_task, "codex", formal={})
    config.write_text(value, encoding="utf-8")
    result = run_formal_review(native_task, "active", harness="codex")
    assert result["verdict"] == "error"
    assert not (native_task / "reviews/formal-codex-request.json").exists()


def test_substantive_uses_current_host_config(native_task):
    task = native_task
    configure(task, "codex", formal={"model": "codex-formal"}, substantive={"model": "codex-substantive"})
    configure(task, "claude-code", substantive={"model": "claude-substantive"})
    first = run_formal_review(task, "active", harness="codex")["dispatch"]
    provider.complete_review(task, "active", first["request_id"], response(capture(task)),
                             agent_id="formal-agent", harness="codex", model="codex-formal")
    from core.review import run_substantive
    request = run_substantive(task, "active", approved=True, harness="claude-code")["dispatch"]
    assert request["preference"] == {"model": "claude-substantive", "harness": "claude-code"}
    assert provider.complete_review(task, "active", request["request_id"], response(capture(task)),
                                    agent_id="substantive-agent", harness="claude-code", model="claude-substantive")["verdict"] == "pass"


@pytest.mark.parametrize("harness", ["codex", "claude-code", "workbuddy"])
def test_cli_selects_host_config(native_task, harness):
    if harness == "workbuddy":
        configure(native_task, "codex", formal={"model": "codex-model"})
        configure(native_task, "codebuddy", formal={"model": "codebuddy-model"})
    config = configure(native_task, harness, formal={"model": "host-model"})
    cli = Path(__file__).resolve().parents[1] / "scripts/docgov.py"
    result = subprocess.run([sys.executable, "-X", "utf8", "-B", str(cli), "--docs-root", str(native_task.parents[2]),
                             "--json", "formal-review", "--harness", harness, "--task", str(native_task)],
                            capture_output=True, encoding="utf-8")
    assert result.returncode == 0, result.stdout + result.stderr
    dispatch = json.loads(result.stdout)["dispatch"]
    assert dispatch["preference"] == {"model": "host-model", "harness": harness}
    assert dispatch["config_path"] == str(config.resolve())
