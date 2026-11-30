import { invoke } from "../run-core.mjs";

// SDK/Core plugin. Desktop/VS Code must expose this loader before claiming support.
// beforeRun only exposes a history snapshot, so binding uses an explicit command.
export default function create(config) {
  let host;
  let controller;
  let context;
  const envelope = () => ({ session_id: host?.session?.sessionId,
    cwd: host?.cwd || host?.workspaceInfo?.rootPath });
  return {
    name: "documentation-governance",
    manifest: { capabilities: ["commands", "hooks"] },
    setup(api, ctx) {
      host = ctx;
      controller = new AbortController();
      ctx.onDispose?.(() => controller.abort());
      api.registerCommand({
        name: "docgov-bind", description: "Bind an active task by ID or path to this session",
        async handler(taskReference) {
          if (!envelope().session_id || !envelope().cwd) return "当前客户端未提供 session/cwd；请用 docgov bind 手工绑定";
          const result = await invoke(config, "cline", { ...envelope(), event: "UserPromptSubmit",
            task_path: taskReference }, controller.signal);
          context = result.additional_context;
          return result.message || "未绑定任务";
        },
      });
    },
    hooks: {
      async beforeRun() {
        // Session/workspace changes and local opt-outs invalidate cached context.
        if (!context || controller?.signal.aborted) return;
        try {
          const result = await invoke(config, "cline", { ...envelope(), event: "UserPromptSubmit", prompt: "" }, controller.signal);
          context = result.additional_context;
        } catch (error) {
          context = undefined;
          console.warn(`documentation-governance: ${error.message}`);
        }
        if (context) return { appendContext: context };
      },
      async afterRun({ result }) {
        if (result.status !== "completed" || controller?.signal.aborted || !envelope().session_id || !envelope().cwd) return;
        // afterRun cannot veto stopping and has no complete background-work view.
        // Observe the supplied current output only; do not start another agent.
        try {
          const outcome = await invoke(config, "cline", { ...envelope(), event: "Stop",
            turn_id: result.runId, last_assistant_message: result.outputText,
            stop_reason: "completed" }, controller.signal);
          if (outcome.status === "warning") console.warn(outcome.message);
        } catch (error) { if (!controller.signal.aborted) console.warn(`documentation-governance: ${error.message}`); }
      },
    },
  };
}
