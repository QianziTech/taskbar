import { invoke as runCore } from "../run-core.mjs";

const invoke = (config, event, signal) => runCore(config, "pi", event, signal);

export default function create(pi, config) {
  let latest;
  let bindingContext;
  let lifetime = new AbortController();
  const signalFor = (ctx) => ctx.signal ? AbortSignal.any([ctx.signal, lifetime.signal]) : lifetime.signal;
  const envelope = (ctx) => ({ session_id: ctx.sessionManager.getSessionId(), cwd: ctx.cwd });
  const warn = (ctx, error) => ctx.ui.notify(`documentation-governance: ${error.message || error}`, "warning");
  pi.on("session_start", () => {
    latest = undefined;
    bindingContext = undefined;
    if (lifetime.signal.aborted) lifetime = new AbortController();
  });
  pi.on("input", async (event, ctx) => {
    if (event.source === "extension") return;
    latest = undefined;
    bindingContext = undefined;
    try {
      const result = await invoke(config, { ...envelope(ctx), event: "input", text: event.text, source: event.source }, signalFor(ctx));
      bindingContext = result.additional_context;
    } catch (error) { warn(ctx, error); }
  });
  pi.on("before_agent_start", () => {
    if (!bindingContext) return;
    const content = bindingContext;
    bindingContext = undefined;
    return { message: { customType: "documentation-governance", content, display: false } };
  });
  pi.on("agent_start", () => { latest = undefined; });
  pi.on("message_end", (event, ctx) => {
    if (event.message.role === "assistant") latest = { session: ctx.sessionManager.getSessionId(), message: event.message };
  });
  pi.on("agent_before_settle", async (event, ctx) => {
    const current = latest;
    latest = undefined;
    if (!current || current.session !== ctx.sessionManager.getSessionId() || event.outcome !== "completed"
      || !event.context.canContinue || event.continue || event.context.pendingMessages.length
      || ctx.hasPendingMessages() || ctx.signal?.aborted || current.message.stopReason !== "stop") return;
    // Use the boundary's projected reply, including any later message transforms.
    const reply = event.context.contextMessages.at(-1);
    if (reply?.role !== "assistant" || reply.timestamp !== current.message.timestamp) return;
    const text = reply.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
    try {
      const result = await invoke(config, { ...envelope(ctx), event: "agent_before_settle",
        last_assistant_message: text, stop_reason: "completed", completion_ready: true }, signalFor(ctx));
      // Pi's boundary proves its own queue/retry settled, but exposes no inventory
      // of background work started by other extensions. Do not invent an empty one.
      if (result.status === "warning") warn(ctx, result.message);
      if (ctx.signal?.aborted || ctx.hasPendingMessages() || result.status !== "needs_work") return;
      return { entries: [...event.entries, { type: "custom_message", customType: "documentation-governance",
        content: result.message, display: false }], continue: true };
    } catch (error) { if (!ctx.signal?.aborted) warn(ctx, error); }
  });
  pi.on("session_shutdown", () => { lifetime.abort(); latest = undefined; bindingContext = undefined; });
  pi.on("agent_settled", () => { latest = undefined; });
}
