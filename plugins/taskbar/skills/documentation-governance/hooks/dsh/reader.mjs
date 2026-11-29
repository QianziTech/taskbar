import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { clientRequestSchema } from "@deepseek-ai/dsh-client-connection";

export const name = "taskbar-docgov-reader";
export const inject = ["connection", "loader", "sessionQuery"];

export function runContext(config, input, signal) {
  const args = [join(dirname(config.hookScript), "dsh_context.py")];
  if ((config.scope || "workspace") === "workspace") {
    if (!config.workspaceRoot) throw new Error("Hook 缺少 workspaceRoot");
    args.push("--workspace-root", config.workspaceRoot);
  }
  if (config.docsRoot) args.push("--docs-root", config.docsRoot);
  return new Promise((resolve, reject) => {
    const child = execFile(config.python, args, {
      encoding: "utf8", windowsHide: true, timeout: 30000,
      maxBuffer: 8 * 1024 * 1024, signal,
    }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr.trim() || error.message));
      try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
    });
    child.stdin.on("error", reject);
    child.stdin.end(JSON.stringify(input));
  });
}

export function apply(ctx) {
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort());
  ctx.effect(() => ctx.connection.fetch.register({
    path: "/api/docgov/context", methods: ["POST"], requestBody: "buffered",
    async fetch(request) {
      let parsed;
      try { parsed = clientRequestSchema.safeParse(await request.json()); }
      catch { return Response.json({ error: "Request body must be JSON" }, { status: 400 }); }
      if (!parsed.success || parsed.data.method !== "docgov/context")
        return Response.json({ error: "Invalid RPC request" }, { status: 400 });
      const { rpcId, payload } = parsed.data;
      const reply = (result) => Response.json({ type: "server-response", rpcId, result });
      try {
        if (!payload || typeof payload.sessionId !== "string" || !payload.sessionId
            || (payload.task !== undefined && typeof payload.task !== "string")
            || (payload.file !== undefined && typeof payload.file !== "string"))
          throw new Error("需要有效的会话与任务选择");
        const signal = AbortSignal.any([request.signal, lifetime.signal]);
        signal.throwIfAborted();
        const observation = await ctx.sessionQuery.observeSession(payload.sessionId, { signal });
        let cwd;
        try { cwd = observation.projections?.values.workingDirectory ?? observation.header.cwd; }
        finally { observation[Symbol.dispose](); }
        if (!cwd) throw new Error("当前会话没有工作目录");
        const hooks = [...ctx.loader.entries()].filter((entry) =>
          entry.options.name === "taskbar-docgov-dsh" && !entry.disabled && entry.fiber?.state === 2);
        const matches = [];
        const errors = [];
        for (const hook of hooks) {
          try {
            const result = await runContext(hook.options.config,
              { cwd, session_id: payload.sessionId, task: payload.task, file: payload.file }, signal);
            if (result.status === "supported" && result.hooks_enabled !== false) matches.push(result);
          } catch (error) {
            signal.throwIfAborted();
            errors.push(error.message);
          }
        }
        if (matches.length > 1) throw new Error("多个 Hook 同时匹配此工作区，请检查工作区范围配置");
        if (!matches.length && errors.length) throw new Error(errors.join("\n"));
        return reply({ ok: true, value: matches[0] ?? {
          status: "unsupported", reason: "此工作区未启用任务包 Hook，或项目已停用 Hook。", tasks: [], task: null,
        } });
      } catch (error) {
        return reply({ ok: false, error: { code: "docgov/context", message: error.message, details: {} } });
      }
    },
  }), "docgov: read-only session task context");
}
