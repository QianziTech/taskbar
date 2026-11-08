"""Generic Harness 适配器（薄层）。

职责：把平台事件/包装器调用转成统一事件并交给可移植核心；不在适配器中复制业务规则。
状态机、审查门禁、归档判断与后继任务规则全部在 core/ 中。

本文件是等级 3/4 接入的最小实现；原生 Hook（Codex/Claude Code）按同一事件形状调用核心命令即可。
"""
from __future__ import annotations

from dataclasses import dataclass, field

# 统一事件字段（与 references/harness-adapters.md 同步）
EVENT_FIELDS = (
    "protocol_version",
    "event",
    "harness",
    "run_id",
    "cwd",
    "task_path",
    "last_message",
    "capabilities",
)


@dataclass
class Capabilities:
    stop_can_block: bool = False
    supports_prompt_hook: bool = False
    supports_agent_hook: bool = False
    supports_structured_output: bool = False
    supports_read_only: bool = False
    supports_user_approval: bool = False
    supports_session_context: bool = False


@dataclass
class HarnessEvent:
    event: str
    harness: str
    task_path: str | None = None
    run_id: str | None = None
    cwd: str | None = None
    last_message: str | None = None
    capabilities: Capabilities = field(default_factory=Capabilities)

    def to_dict(self) -> dict:
        return {
            "protocol_version": "1",
            "event": self.event,
            "harness": self.harness,
            "run_id": self.run_id,
            "cwd": self.cwd,
            "task_path": self.task_path,
            "last_message": self.last_message,
            "capabilities": {
                "stop_can_block": self.capabilities.stop_can_block,
                "supports_prompt_hook": self.capabilities.supports_prompt_hook,
                "supports_agent_hook": self.capabilities.supports_agent_hook,
                "supports_structured_output": self.capabilities.supports_structured_output,
                "supports_read_only": self.capabilities.supports_read_only,
                "supports_user_approval": self.capabilities.supports_user_approval,
                "supports_session_context": self.capabilities.supports_session_context,
            },
        }


def parse_event(payload: dict) -> HarnessEvent:
    """把外部 JSON 事件解析为 HarnessEvent（未知字段忽略，便于协议演进）。"""
    caps_raw = payload.get("capabilities") or {}
    caps = Capabilities(
        stop_can_block=bool(caps_raw.get("stop_can_block")),
        supports_prompt_hook=bool(caps_raw.get("supports_prompt_hook")),
        supports_agent_hook=bool(caps_raw.get("supports_agent_hook")),
        supports_structured_output=bool(caps_raw.get("supports_structured_output")),
        supports_read_only=bool(caps_raw.get("supports_read_only")),
        supports_user_approval=bool(caps_raw.get("supports_user_approval")),
        supports_session_context=bool(caps_raw.get("supports_session_context")),
    )
    return HarnessEvent(
        event=payload.get("event", ""),
        harness=payload.get("harness", "generic"),
        task_path=payload.get("task_path"),
        run_id=payload.get("run_id"),
        cwd=payload.get("cwd"),
        last_message=payload.get("last_message"),
        capabilities=caps,
    )


def route_event(event: HarnessEvent, call_core) -> dict:
    """把事件路由到核心命令。call_core 接收 (command, task_path, extras) 并返回核心结果 dict。

    设计契约：execution_stopped / stop 只代表"候选完成"，绝不能直接归档；
    是否允许继续/归档由后续 formal-review 与门禁决定。
    """
    command = (event.event or "").strip().lower().replace("-", "_")
    if command in ("execution_stopped", "stop"):
        # Stop is only a candidate-completion signal; the core performs the
        # formal review/finalize gates after report-complete.
        command = "report-complete"
    elif command == "task_completed":
        # Harness task registries are telemetry, not docs acceptance.
        command = "telemetry"
    if event.task_path is None:
        if command == "telemetry":
            return call_core(command, None, {"run_id": event.run_id, "harness": event.harness})
        return {"status": "blocked", "message": "事件缺少 task_path，无法绑定任务；请显式运行 docgov"}
    return call_core(command, event.task_path, {"run_id": event.run_id, "harness": event.harness})
