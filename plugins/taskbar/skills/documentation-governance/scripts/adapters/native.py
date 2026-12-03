"""Only the input and output differences needed by docgov's two events.

No transcript search: a host must supply the current reply and end conditions.
Portable Hooks has no such fields; it can bind, but cannot auto-complete alone.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

from core.harnesses import HARNESS_DIRS, LEGACY_HARNESSES, hook_adapter

CONTINUATION_PREFIX = "[documentation-governance continuation]"
COMMAND_HARNESSES = tuple(name for name in HARNESS_DIRS
                          if (hook_adapter(name) or {}).get("kind") == "command")
BRIDGE_HARNESSES = tuple(name for name in HARNESS_DIRS
                         if (hook_adapter(name) or {}).get("output") == "internal")


def event_name(ev: dict) -> str:
    return re.sub(r"[_\-]", "", str(ev.get("hook_event_name") or ev.get("event") or "")).lower()


EVENT_COMMANDS = {
    event_name({"event": event}): command
    for harness in HARNESS_DIRS
    for event, command in (hook_adapter(harness) or {}).get("events", {}).items()
}
# Historical aliases accepted by the generic/CLI entry.
EVENT_COMMANDS.update(promptsubmit="bind", executionstopped="stop", stopped="stop", taskcompleted="telemetry")


def normalize(ev: dict, harness: str, command: str, protocol: str = "native") -> tuple[dict, str]:
    data = dict(ev)
    observed = ev.get("harness")
    if ev.get("cursor_version"):
        observed = "cursor"
    elif ev.get("prompt_id") and harness in LEGACY_HARNESSES:
        # Claude Code also publishes prompt_id with its shared hook fields.
        observed = observed or (
            "claude-code" if "transcript_path" in ev and "permission_mode" in ev else "devin"
        )
    elif ev.get("generation_id") and harness in LEGACY_HARNESSES:
        observed = "codebuddy/workbuddy"
    elif ev.get("sessionId") and harness != "copilot":
        observed = "copilot"
    elif "timestamp" in ev and harness in LEGACY_HARNESSES:
        # Copilot's imported PascalCase hooks retain timestamp, unlike the
        # documented legacy payload. Do not bind it under the imported identity.
        observed = "unconfirmed-cross-tool"
    if observed and observed != harness:
        data["_identity_mismatch"] = observed
    name = event_name(ev)
    if command == "auto":
        command = EVENT_COMMANDS.get(name, "auto")
    if protocol == "portable":
        # Draft 1.1 does not promise final text or completion of background work.
        data = {key: value for key, value in data.items()
                if key in ("hook_event_name", "session_id", "cwd", "prompt", "continuation_active", "_identity_mismatch")}
        data["_completion_problem"] = "Portable Stop 没有最终回复和后台状态；请使用显式手工验收入口"
    elif harness == "cursor":
        roots = ev.get("workspace_roots")
        if roots is not None:
            data["cwd"] = None
            if isinstance(roots, list) and roots and all(isinstance(root, str) and Path(root).is_absolute() for root in roots):
                roots = list(dict.fromkeys(Path(root).resolve() for root in roots))
                current = ev.get("cwd")
                if isinstance(current, str) and Path(current).is_absolute():
                    selected = [root for root in roots if Path(current).resolve().is_relative_to(root)]
                    if len(selected) == 1:
                        data["cwd"] = current
                elif len(roots) == 1:
                    data["cwd"] = str(roots[0])
                else:
                    prompt = str(ev.get("prompt", "")).replace("\\", "/")
                    selected = [root for root in roots if root.as_posix() + "/" in prompt]
                    if len(selected) == 1:
                        data["cwd"] = str(selected[0])
        data["session_id"] = ev.get("conversation_id")
        data["turn_id"] = ev.get("generation_id")
        if command == "response":
            data["last_assistant_message"] = ev.get("text")
        if command == "stop":
            data["stop_reason"] = ev.get("status")
    elif harness == "copilot":
        data["session_id"] = ev.get("sessionId") or ev.get("session_id")
        data["stop_reason"] = ev.get("stopReason") or ev.get("stop_reason")
    elif harness == "gemini":
        data["last_assistant_message"] = ev.get("prompt_response")
    elif harness == "pi":
        data["prompt"] = ev.get("prompt", ev.get("text"))
    elif harness in ("claude-code", "devin"):
        data["turn_id"] = ev.get("turn_id") or ev.get("prompt_id")
    elif harness == "kiro":
        if command == "bind" and "prompt" not in ev and "USER_PROMPT" in os.environ:
            data["prompt"] = os.environ["USER_PROMPT"]
        if command == "stop":
            data["_completion_problem"] = "Kiro 主 Stop 的最终回复、后台状态与安全接续尚待客户端确认；使用手工入口"
    elif harness not in (*COMMAND_HARNESSES, *BRIDGE_HARNESSES, "workbuddy", "generic"):
        data["_unsupported"] = True

    if harness == "qwen":
        data["session_crons"] = ev.get("crons")
    if harness in ("codebuddy", "workbuddy"):
        data["turn_id"] = ev.get("generation_id")
        if command == "stop" and ev.get("stop_reason") not in ("completed", "end_turn", "stop"):
            data["_completion_problem"] = "当前 Stop 未公开正常结束/取消原因，不能仅凭回复标记自动推进；使用手工入口"
    if command == "stop" and harness not in (*LEGACY_HARNESSES, "generic"):
        if data.get("background_tasks") is None:
            data["_completion_problem"] = "宿主未提供可确认的后台工作状态；请核对后使用手工验收入口"
        if harness in BRIDGE_HARNESSES and data.get("completion_ready") is not True:
            data["_completion_problem"] = "扩展未确认当前轮正常结束，跳过自动验收"
    return data, command


def output(result: dict, event: str, harness: str, protocol: str = "native") -> dict | str:
    style = (hook_adapter(harness) or {}).get("output", "block-json")
    if style == "text" and protocol == "native":
        return result.get("additional_context", "")
    if style == "internal" and protocol == "native":
        return result
    context = result.get("additional_context")
    reason = result.get("message") or "请完成任务验收后再结束"
    if isinstance(result.get("dispatch"), dict):
        reason = reason.splitlines()[0] + "\n" + json.dumps(result["dispatch"], ensure_ascii=False)
    if result.get("status") == "needs_work":
        reason = CONTINUATION_PREFIX + " " + reason
        if protocol == "portable":
            return {"decision": "continue", "reason": reason}
        if style == "codebuddy":
            return {"continue": False, "reason": reason}
        if style == "gemini":
            return {"decision": "deny", "reason": reason}
        if style == "cursor":
            return {"followup_message": reason}
        return {"decision": "block", "reason": reason}
    if context:
        if protocol == "portable":
            return {"additional_context": context}
        if style == "copilot":
            # Command userPromptSubmitted output is ignored by the host.
            return {}
        if style == "cursor":
            # beforeSubmitPrompt only accepts continue/user_message; no context injection.
            return {}
        name = "BeforeAgent" if style == "gemini" else "UserPromptSubmit"
        return {"hookSpecificOutput": {"hookEventName": name, "additionalContext": context}}
    if result.get("status") in ("warning", "completed"):
        if protocol == "portable" or style == "cursor":
            return {}
        return {"systemMessage": reason}
    return {}
