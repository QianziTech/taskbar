import { execFile } from "node:child_process";
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import Schema from "@deepseek-ai/schemastery";

export const name = "taskbar-documentation-governance";
export const inject = ["agents", "workingDirectory"];
export const Config = Schema.object({
  python: Schema.string().required(),
  hookScript: Schema.string().required(),
  scope: Schema.union(["workspace", "global"]).default("workspace"),
  workspaceRoot: Schema.string(),
  docsRoot: Schema.string(),
});

export function apply(ctx, config) {
  if (!config || typeof config.python !== "string" || !config.python.trim()
      || typeof config.hookScript !== "string" || !config.hookScript.trim()) {
    throw new Error("documentation-governance requires python and hookScript in the selected profile");
  }
  if ((config.scope || "workspace") === "workspace" && !config.workspaceRoot) {
    throw new Error("documentation-governance requires workspaceRoot, or explicit scope: global");
  }
  const args = [config.hookScript, "--harness", "dsh", "--scope", config.scope || "workspace"];
  if (config.workspaceRoot) args.push("--repo", config.workspaceRoot);
  if (config.docsRoot) args.push("--docs-root", config.docsRoot);
  const replies = new WeakMap();
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort());
  const run = (event, signal) => new Promise((resolve, reject) => {
    const child = execFile(config.python, args,
      { encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
        signal: AbortSignal.any([signal, lifetime.signal]) },
      (error, stdout, stderr) => {
        if (error) return reject(new Error(stderr || error.message));
        try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
      });
    child.stdin.on("error", reject);
    child.stdin.end(JSON.stringify(event));
  });
  const textOf = (message) => message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
  const contextMessage = (text) => createUserMessage({ content: [{ type: "text", text }],
    source: { kind: "documentation-governance" } });
  ctx.on("session/event", (session, event) => {
    if (event.type === "turn/start" || event.type === "turn/end") replies.delete(session);
    if (event.type === "assistant/message") {
      replies.set(session, { turn: event.data.turn, interrupted: event.data.interrupted,
        text: textOf(event.data.message) });
    }
  });
  ctx.on("agent/pre-step", async ({ agent, messages, turn, signal }, next) => {
    // Honor other listeners' veto before performing a binding or adding context.
    const downstream = await next();
    if (downstream.kind !== "enter" || signal.aborted || agent.session.header.parentSession) return downstream;
    const current = messages.filter((message) => message.source.kind === "user");
    if (!current.length) return downstream;
    try {
      const result = await run({ event: "UserPromptSubmit", session_id: agent.session.header.id,
        turn_id: String(turn), cwd: await ctx.workingDirectory.ensure(agent, signal),
        prompt: current.map(textOf).join("\n") }, signal);
      if (result.additional_context && !signal.aborted) {
        return { ...downstream, messages: [...downstream.messages, contextMessage(result.additional_context)] };
      }
    } catch (error) { if (!signal.aborted) ctx.logger.warn(`documentation-governance: ${error.message}`); }
    return downstream;
  });
  ctx.on("agent/turn-stopping", async ({ agent, turn, signal }) => {
    const current = replies.get(agent.session);
    replies.delete(agent.session);
    if (!current || current.turn !== turn || current.interrupted || signal.aborted
        || agent.session.header.parentSession || agent.inbox.nextStep.length || agent.inbox.nextTurn.length) return;
    try {
      const result = await run({ event: "Stop", session_id: agent.session.header.id,
        turn_id: String(turn), cwd: await ctx.workingDirectory.ensure(agent, signal),
        last_assistant_message: current.text, completion_ready: true, stop_reason: "completed" }, signal);
      // This SDK boundary does not prove child/background jobs have finished.
      // Python therefore keeps the task active and reports the missing evidence.
      if (result.status === "warning") ctx.logger.warn(result.message);
    } catch (error) { if (!signal.aborted) ctx.logger.warn(`documentation-governance: ${error.message}`); }
  });
}
