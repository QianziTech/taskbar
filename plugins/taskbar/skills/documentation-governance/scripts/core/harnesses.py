"""Docgov identities and configuration locations, not host capability claims.

Entries without an automatic Hook still support explicit CLI review requests.
These reviewer files belong to docgov, not to the host's native settings.
"""

import json
from functools import cache
from pathlib import Path

HARNESS_DIRS = {
    "codex": ".codex",
    "claude-code": ".claude",
    "pi": ".pi",
    "workbuddy": ".workbuddy",
    "codebuddy": ".codebuddy",
    "dsh": ".dsh",
    "gemini": ".gemini",
    "cursor": ".cursor",
    "copilot": ".github/copilot",
    "qwen": ".qwen",
    "opencode": ".opencode",
    "cline": ".cline",
    "kiro": ".kiro",
    "windsurf": ".windsurf",
    "devin": ".devin",
}

# Preserve the historical meaning of --harness all. New installations are opt-in.
LEGACY_HARNESSES = ("codex", "claude-code")

HOOKS_DIR = Path(__file__).resolve().parents[2] / "hooks"


@cache
def hook_adapter(harness: str) -> dict | None:
    """Read this skill's adapter definition; absent means manual CLI only.

    This is local installation metadata, not a host capability registry or a
    plugin loader. Copilot Cloud is an installation target of the same adapter.
    """
    name = "copilot" if harness == "copilot-cloud" else harness
    if name not in HARNESS_DIRS:
        return None
    path = HOOKS_DIR / name / "adapter.json"
    if not path.is_file():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    if harness == "copilot-cloud":
        return {**data, "launch": "cloud-bash"}
    return data
