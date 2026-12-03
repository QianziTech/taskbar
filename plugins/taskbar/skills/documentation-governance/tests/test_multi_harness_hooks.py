"""Host contracts, source isolation, and real Python transport (no model calls)."""
from __future__ import annotations

import json
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from conftest import VERIFICATION_OK, write_task
from core import governance, provider
from core.evidence import capture
from core.harnesses import HARNESS_DIRS
from core.lifecycle import read_readme
from hook_entry import handle_event, _output
import install_hooks

NATIVE_ASSESS = provider.assess
SCRIPT = Path(install_hooks.__file__).with_name("hook_entry.py")


def bind(docs, task, harness, session="shared"):
    governance.write_binding_receipt(docs, session, task.relative_to(docs).as_posix(), harness)


def test_same_session_id_keeps_hosts_independent_and_migrates_legacy(docs):
    task = write_task(docs, "inventory", "host-a")
    other = write_task(docs, "wf", "host-b")
    bind(docs, task, "codex")
    bind(docs, other, "pi")
    assert governance.read_binding(docs, "shared", "codex")["task_path"].endswith("host-a")
    assert governance.read_binding(docs, "shared", "pi")["task_path"].endswith("host-b")
    governance.clear_binding(docs, "shared", "pi")
    assert governance.read_binding(docs, "shared", "codex")
    assert governance.read_binding(docs, "shared", "pi") is None
    store = governance.binding_store(docs)
    old = store / f"{governance._binding_key('old')}.json"
    old.write_text(json.dumps({"session_id": "old", "task_path": "inventory/active/host-a", "harness": "claude-code"}), encoding="utf-8")
    assert governance.read_binding(docs, "old", "claude-code") is None
    assert governance.read_binding(docs, "old", "codex") is None
    governance.clear_binding(docs, "old", "codex")
    assert old.exists()
    assert governance.migrate_bindings(docs, "codex") == 0
    assert governance.migrate_bindings(docs, "claude-code") == 1
    assert governance.read_binding(docs, "old", "claude-code")
    assert not old.exists()
    assert governance.migrate_bindings(docs, "claude-code") == 0


@pytest.mark.parametrize("harness", HARNESS_DIRS)
def test_review_request_and_result_find_each_identity(docs, monkeypatch, harness):
    monkeypatch.setattr(provider, "assess", NATIVE_ASSESS)
    task = write_task(docs, "inventory", "review", extra_files={"verification.md": VERIFICATION_OK})
    config = provider.reviewer_config_path(task, harness)
    config.parent.mkdir(parents=True, exist_ok=True)
    config.write_text(json.dumps({"formal": {"provider": harness, "model": "configured"}}), encoding="utf-8")
    request = provider.request_review(task, capture(task), "formal", harness=harness)
    assert (task / f"reviews/formal-{harness}-request.json").exists()
    assert (task / f"reviews/formal-{harness}-input.json").exists()
    instructions = request["dispatch"]["instructions"]
    assert instructions.startswith(f"此请求声明的 Harness 为 `{harness}`")
    assert instructions.index("先核对") < instructions.index("使用当前 Harness 原生 Agent")
    if harness != "codex":
        assert "request_user_input_async" not in instructions
        assert "fork_turns" not in instructions
    assessment = {"verdict": "fail", "criteria": [], "acceptance_gaps": ["fixture gap"], "followup_candidates": []}
    rejected = provider.complete_review(task, "active", request["dispatch"]["request_id"], assessment,
                                        agent_id="fixture", harness="other", model="configured")
    assert rejected["status"] == "blocked"
    accepted = provider.complete_review(task, "active", request["dispatch"]["request_id"], assessment,
                                        agent_id="fixture", harness=harness, model="configured")
    assert accepted["verdict"] == "fail"
    assert read_readme(task)[0]["state"] == "needs_work"


@pytest.mark.parametrize("harness,expected", [
    ("codebuddy", {"continue": False}), ("gemini", {"decision": "deny"}),
    ("qwen", {"decision": "block"}), ("cursor", {}), ("copilot", {"decision": "block"}),
    ("devin", {"decision": "block"}),
])
def test_continuation_semantics(harness, expected):
    result = _output({"status": "needs_work", "message": "continue once"}, "stop", harness)
    for key, value in expected.items():
        assert result[key] == value
    assert ("followup_message" in result) == (harness == "cursor")
    portable = _output({"status": "needs_work", "message": "continue once"}, "stop", harness, "portable")
    assert portable["decision"] == "continue" and "continue" not in portable


def test_qwen_stop_guards_and_isolated_native_request(docs, monkeypatch):
    monkeypatch.setattr(provider, "assess", NATIVE_ASSESS)
    task = write_task(docs, "inventory", "qwen", extra_files={"verification.md": VERIFICATION_OK})
    bind(docs, task, "qwen")
    event = {"event": "Stop", "session_id": "shared", "last_assistant_message": "DOCGOV_COMPLETE"}
    for fields, reason in [({}, "completion_unverified"), ({"background_tasks": None}, "completion_unverified"),
                           ({"background_tasks": ["running"]}, "background_tasks_active"),
                           ({"background_tasks": [], "crons": ["running"]}, "background_tasks_active"),
                           ({"background_tasks": [], "stop_reason": "aborted"}, "abnormal_stop")]:
        assert handle_event(dict(event, **fields), docs, harness="qwen")["reason"] == reason
        assert read_readme(task)[0]["state"] == "active"
    good = dict(event, background_tasks=[], crons=[])
    result = handle_event(good, docs, harness="qwen")
    assert result["dispatch"]["preference"]["harness"] == "qwen"
    assert handle_event(good, docs, harness="qwen")["reason"] == "duplicate_event"


def test_cursor_correlates_response_and_never_reuses_old_marker(docs):
    task = write_task(docs, "inventory", "cursor")
    common = {"conversation_id": "s", "generation_id": "1"}
    result = handle_event(dict(common, event="beforeSubmitPrompt", prompt=f"docs/inventory/active/{task.name}"), docs, harness="cursor")
    assert result["status"] == "bound"
    handle_event(dict(common, event="afterAgentResponse", text="DOCGOV_COMPLETE"), docs, harness="cursor")
    assert handle_event(dict(common, event="stop", status="completed", generation_id="2"), docs, harness="cursor")["reason"] == "missing_current_response"
    assert handle_event(dict(common, event="stop", status="completed"), docs, harness="cursor")["reason"] == "completion_unverified"
    assert handle_event(dict(common, event="stop", status="completed"), docs, harness="cursor")["reason"] == "missing_current_response"
    handle_event(dict(common, event="afterAgentResponse", text="DOCGOV_COMPLETE"), docs, harness="cursor")
    handle_event(dict(common, event="beforeSubmitPrompt", prompt="ordinary input"), docs, harness="cursor")
    assert handle_event(dict(common, event="stop", status="completed"), docs, harness="cursor")["reason"] == "missing_current_response"
    assert read_readme(task)[0]["state"] == "active"


def test_imported_hook_does_not_claim_other_harness(docs):
    task = write_task(docs, "inventory", "identity")
    for extra in ({"cursor_version": "test", "conversation_id": "s"}, {"sessionId": "s"}, {"harness": "dsh"},
                  {"generation_id": "workbuddy-turn"}, {"prompt_id": "devin-turn"},
                  {"timestamp": "2026-11-27T12:00:00Z"}):
        result = handle_event({"event": "UserPromptSubmit", "session_id": "s", "prompt": str(task), **extra}, docs, harness="claude-code")
        assert result["reason"] == "harness_mismatch"
    assert not governance.binding_store(docs).exists()


def test_generated_followup_and_extension_input_do_not_rebind(docs):
    from adapters.native import CONTINUATION_PREFIX
    task = write_task(docs, "inventory", "followup")
    for harness, fields in [("codex", {"prompt": CONTINUATION_PREFIX + " " + str(task)}),
                            ("pi", {"text": str(task), "source": "extension"})]:
        assert handle_event({"event": "UserPromptSubmit", "session_id": "s", **fields}, docs, harness=harness)["reason"] == "extension_input"
    assert not governance.binding_store(docs).exists()


def test_portable_cwd_and_no_op_result(tmp_path, docs):
    task = write_task(docs, "inventory", "中文 路径")
    argv = [sys.executable, str(SCRIPT), "--harness", "pi", "--protocol", "portable", "--scope", "global"]
    event = {"hook_event_name": "UserPromptSubmit", "session_id": "portable", "cwd": str(docs.parent), "prompt": f'执行 "{task}"'}
    proc = subprocess.run(argv, input=json.dumps(event), cwd=tmp_path, capture_output=True, encoding="utf-8")
    assert proc.returncode == 0
    assert "additional_context" in json.loads(proc.stdout)
    event.update(hook_event_name="Stop", continuation_active=False, last_assistant_message="DOCGOV_COMPLETE", background_tasks=[])
    proc = subprocess.run(argv, input=json.dumps(event), cwd=tmp_path, capture_output=True, encoding="utf-8")
    assert proc.returncode == 0 and not proc.stdout.strip()
    assert read_readme(task)[0]["state"] == "active"


@pytest.mark.parametrize("harness", ["codebuddy", "gemini", "qwen", "cursor", "copilot", "devin"])
def test_installer_roundtrip_keeps_user_hooks(tmp_path, harness):
    repo = tmp_path / "中文 project"
    repo.mkdir()
    _, path = install_hooks._install(repo, harness, True)
    first = path.read_text(encoding="utf-8")
    assert "--harness" in first and harness in first
    assert "无变化" in install_hooks._install(repo, harness, True)[0][0]
    data = json.loads(first)
    hooks = data if harness == "devin" else data["hooks"]
    event = install_hooks._events(harness)[0]
    user = {"command": "echo user"} if harness in ("cursor", "copilot") else {"hooks": [{"command": "echo user"}]}
    hooks[event].insert(0, user)
    path.write_text(json.dumps(data), encoding="utf-8")
    install_hooks._install(repo, harness, True)
    install_hooks._uninstall(repo, harness, True)
    final = json.loads(path.read_text(encoding="utf-8"))
    assert (final if harness == "devin" else final["hooks"])[event] == [user]
    assert "documentation-governance" not in path.read_text(encoding="utf-8")


def test_cloud_uses_checkout_relative_paths_and_explicit_identity(tmp_path, monkeypatch):
    repo = tmp_path / "cloud"
    repo.mkdir()
    script = repo / "plugins/skill/scripts/hook_entry.py"
    monkeypatch.setattr(install_hooks, "_script_path", lambda: script)
    _, path = install_hooks._install(repo, "copilot-cloud", True)
    data = json.loads(path.read_text(encoding="utf-8"))
    command = data["hooks"]["userPromptSubmitted"][0]["bash"]
    assert shlex.split(command)[:2] == ["python3", "plugins/skill/scripts/hook_entry.py"]
    assert str(repo) not in command
    assert shlex.split(command)[shlex.split(command).index("--repo") + 1] == "."
    assert shlex.split(command)[shlex.split(command).index("--harness") + 1] == "copilot"


def test_pi_install_is_explicit_and_preserves_user_file(tmp_path):
    _, path = install_hooks._install(tmp_path, "pi", False)
    assert not path.exists()
    install_hooks._install(tmp_path, "pi", True)
    assert "无变化" in install_hooks._install(tmp_path, "pi", True)[0][0]
    install_hooks._uninstall(tmp_path, "pi", True)
    path.write_text("// user extension", encoding="utf-8")
    with pytest.raises(install_hooks.InstallError):
        install_hooks._install(tmp_path, "pi", True)
    with pytest.raises(install_hooks.InstallError):
        install_hooks._uninstall(tmp_path, "pi", True)


def test_unknown_install_contract_does_not_write(tmp_path):
    for harness in ("workbuddy", "windsurf"):
        with pytest.raises(install_hooks.InstallError):
            install_hooks._install(tmp_path, harness, True)
    assert not list(tmp_path.iterdir())


def test_kiro_roundtrip_keeps_other_actions(tmp_path):
    _, path = install_hooks._install(tmp_path, "kiro", True)
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["version"] == "v1"
    assert {h["trigger"] for h in data["hooks"]} == {"UserPromptSubmit", "Stop"}
    user = {"name": "user", "trigger": "Stop", "action": {"type": "command", "command": "echo user"}}
    data["hooks"].append(user)
    path.write_text(json.dumps(data), encoding="utf-8")
    install_hooks._install(tmp_path, "kiro", True)
    install_hooks._uninstall(tmp_path, "kiro", True)
    assert json.loads(path.read_text(encoding="utf-8"))["hooks"] == [user]


def test_workbuddy_exports_observed_plugin_format_without_enabling(tmp_path):
    target = tmp_path / "local-plugin"
    install_hooks._workbuddy_plugin(tmp_path, target, False, False)
    assert not target.exists()
    install_hooks._workbuddy_plugin(tmp_path, target, True, False)
    assert "无变化" in install_hooks._workbuddy_plugin(tmp_path, target, True, False)[0][0]
    manifest = json.loads((target / ".codebuddy-plugin/plugin.json").read_text(encoding="utf-8"))
    hooks = json.loads((target / manifest["hooks"]).read_text(encoding="utf-8"))
    assert "--harness workbuddy" in hooks["hooks"]["Stop"][0]["hooks"][0]["command"]
    install_hooks._workbuddy_plugin(tmp_path, target, True, True)
    assert not json.loads((target / manifest["hooks"]).read_text(encoding="utf-8"))["hooks"]["Stop"]


def test_installed_pi_loader_and_boundary_dispatch(docs):
    executable = shutil.which("pi")
    if not executable:
        pytest.skip("Pi 未安装；需要单独执行真实加载验证")
    package = Path(executable).parent / "node_modules/@earendil-works/pi-coding-agent"
    if not (package / "dist/core/extensions/loader.js").exists():
        pytest.skip("当前 Pi 安装未暴露此版本扩展加载器")
    task_id = "PI-LOADER-001"
    task = write_task(docs, "inventory", "pi 中文 task", frontmatter={"task_id": task_id, "state": "active"},
                      extra_files={"verification.md": VERIFICATION_OK})
    _, extension = install_hooks._install(docs.parent, "pi", True)
    proc = subprocess.run(["node", str(Path(__file__).with_name("pi_hook_flow.mjs")), str(package),
                           str(docs.parent), str(extension), str(task), task_id],
                          capture_output=True, encoding="utf-8", timeout=45)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "no model invoked" in proc.stdout


def test_workbuddy_unknown_stop_reason_cannot_report_complete(docs):
    task = write_task(docs, "inventory", "workbuddy")
    event = {"event": "UserPromptSubmit", "session_id": "shared", "generation_id": "current"}
    first = handle_event(dict(event, prompt=str(task)), docs, harness="workbuddy")
    retained = handle_event(dict(event, prompt="继续"), docs, harness="workbuddy")
    for bound in (first, retained):
        context = _output(bound, "userpromptsubmit", "workbuddy")["hookSpecificOutput"]["additionalContext"]
        assert "当前 Hook 声明的 Harness 为 `workbuddy`" in context
        assert "--harness workbuddy" in context
        assert "先核对 preference.harness" in context
        assert "--harness codex" not in context
    assert governance.read_binding(docs, "shared", "codex") is None
    result = handle_event({"event": "Stop", "session_id": "shared", "generation_id": "current",
                           "last_assistant_message": "DOCGOV_COMPLETE", "background_tasks": [], "session_crons": []},
                          docs, harness="workbuddy")
    assert result["reason"] == "completion_unverified"
    assert read_readme(task)[0]["state"] == "active"


def test_cline_opencode_callbacks_and_python_transport(docs):
    task_id = "PLUGIN-FIXTURE-001"
    task = write_task(docs, "inventory", "plugins 中文", frontmatter={"task_id": task_id, "state": "active"})
    proc = subprocess.run(["node", str(Path(__file__).with_name("plugin_hook_flow.mjs")), str(SCRIPT.parents[1]),
                           str(docs.parent), sys.executable, str(task), task_id],
                          capture_output=True, encoding="utf-8", timeout=30)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "no client or model invoked" in proc.stdout


@pytest.mark.parametrize("harness", ["cline", "opencode"])
def test_plugin_entry_install_and_uninstall(tmp_path, harness):
    _, path = install_hooks._install(tmp_path, harness, True)
    assert path.exists()
    assert "无变化" in install_hooks._install(tmp_path, harness, True)[0][0]
    install_hooks._uninstall(tmp_path, harness, True)
    assert not path.exists()


def test_bash_command_preserves_chinese_spaces_and_stdin(docs):
    git = shutil.which("git")
    bash = Path(git).parent.parent / "bin/bash.exe" if git else Path("missing-bash")
    if not bash.exists():
        pytest.skip("此验证需要本机 Git Bash")
    task = write_task(docs, "inventory", "带 空格")
    command = install_hooks._command("UserPromptSubmit", "codebuddy", docs.parent)
    event = {"session_id": "bash-fixture", "cwd": str(docs.parent), "prompt": f'执行 "{task}"\n保留“引号”'}
    proc = subprocess.run([str(bash), "-c", command], input=json.dumps(event, ensure_ascii=False),
                          capture_output=True, encoding="utf-8", timeout=15)
    assert proc.returncode == 0, proc.stderr
    assert "带 空格" in json.loads(proc.stdout)["hookSpecificOutput"]["additionalContext"]
    assert governance.read_binding(docs, "bash-fixture", "codebuddy")["task_path"].endswith("带 空格")


def test_all_installs_both_legacy_hosts_and_no_new_host(tmp_path):
    proc = subprocess.run([sys.executable, str(install_hooks.__file__), "--harness", "all", "--repo", str(tmp_path), "--apply"],
                          capture_output=True, encoding="utf-8", timeout=15)
    assert proc.returncode == 0, proc.stderr
    assert (tmp_path / ".codex/hooks.json").exists()
    assert (tmp_path / ".claude/settings.local.json").exists()
    assert {p.name for p in tmp_path.iterdir()} == {".codex", ".claude"}
