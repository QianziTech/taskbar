window.__ModuleLoader__.load({ id: "taskbar-docgov-dsh", factory: (require) => {
  const React = require("react");
  const { MarkdownText } = require("@deepseek-ai/dsh-client-ui-primitives");
  const h = React.createElement;
  const { useEffect, useRef, useState } = React;
  const labels = { code: { copyLabel: "复制", copiedLabel: "已复制" }, footnotes: "注释" };
  const stateNames = { active: "进行中", needs_work: "待返工", implementation_reported: "待审查",
    formal_review: "审查中", substantive_review_pending: "待复检", review_blocked: "审查阻塞",
    accepted: "已验收", archived: "已归档", canceled: "已取消", superseded: "已替代" };
  const style = `.docgov-context{color:var(--dsw-alias-label-primary);font:14px/1.6 system-ui,sans-serif;padding:20px;overflow:auto;max-height:75vh}
.docgov-context h2{font-size:18px;margin:6px 0}.docgov-context p{margin:8px 0}.docgov-context code{overflow-wrap:anywhere}
.docgov-context button,.docgov-entry{border:1px solid var(--dsw-alias-border-main);border-radius:8px;padding:6px 12px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit}
.docgov-context button:disabled{opacity:.5;cursor:default}.docgov-context select{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);padding:6px;border:1px solid var(--dsw-alias-border-main);border-radius:6px}
.docgov-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:12px 0}.docgov-list{display:grid;gap:8px;max-height:55vh;overflow:auto}.docgov-list button{text-align:left}
.docgov-context article{border-top:1px solid var(--dsw-alias-border-main);padding-top:12px}.docgov-dialog{border:1px solid var(--dsw-alias-border-main);border-radius:12px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);width:min(880px,92vw);max-height:85vh}.docgov-dialog::backdrop{background:rgb(0 0 0 / 45%)}
.docgov-error{color:var(--dsw-alias-state-error-primary,#c64d43);white-space:pre-wrap}.docgov-muted{color:var(--dsw-alias-label-secondary)}`;

  function useContext(props, task, file, refresh) {
    const running = props.useSession((value) => value.running);
    const directory = props.useSessions((value) =>
      value.projectionsBySession[props.sessionId]?.values?.workingDirectory
      ?? value.byId[props.sessionId]?.projectionValues?.workingDirectory
      ?? value.byId[props.sessionId]?.cwd);
    const [result, setResult] = useState({ loading: true });
    useEffect(() => {
      const controller = new AbortController();
      setResult({ loading: true });
      props.call({ sessionId: props.sessionId, ...(task ? { task } : {}), ...(file ? { file } : {}) }, controller.signal)
        .then((data) => { if (!controller.signal.aborted) setResult({ data, loading: false }); })
        .catch((error) => { if (!controller.signal.aborted) setResult({ error: error.message, loading: false }); });
      return () => controller.abort();
    }, [props.call, props.sessionId, directory, running, task, file, refresh]);
    return result;
  }

  function ContextView(props) {
    const [task, setTask] = useState();
    const [file, setFile] = useState();
    const [refresh, setRefresh] = useState(0);
    const [message, setMessage] = useState("");
    const { data, loading, error } = useContext(props, task, file, refresh);
    const selected = data?.task;
    return h("section", { className: "docgov-context", "aria-label": "会话任务包" },
      h("style", null, style),
      h("div", { className: "docgov-actions" }, h("strong", null, "TaskBar · 任务包"),
        h("button", { onClick: () => setRefresh((value) => value + 1) }, "刷新任务信息"),
        props.close && h("button", { onClick: props.close, autoFocus: true }, "关闭")),
      loading && h("p", { role: "status" }, "正在读取任务包…"),
      (error || message) && h("p", { role: "alert", className: "docgov-error" }, error || message),
      data?.status !== "supported" && !loading && !error && h("p", null, data?.reason),
      data?.status === "supported" && !selected && h(React.Fragment, null,
        h("p", { className: "docgov-muted" }, "此会话尚未关联任务。选择任务可阅读材料并填入启动提示词，确认发送后执行。"),
        h("div", { className: "docgov-list" }, ...data.tasks.map((item) => h("button", {
          key: item.path, onClick: () => { setTask(item.path); setFile(undefined); },
        }, `${item.task_id || "未声明 ID"} · ${item.title} · ${stateNames[item.state] || item.state}`))),
        data.tasks.length === 0 && h("p", null, "当前没有进行中的任务包。"),
        data.errors?.length > 0 && h("details", null, h("summary", null, `读取诊断 · ${data.errors.length} 项`),
          ...data.errors.map((issue, index) => h("p", { key: index }, `${issue.readme}: ${issue.reason}`)))),
      selected && h(React.Fragment, null,
        h("code", null, selected.task_id || "此任务未声明 task_id"),
        h("h2", null, selected.title),
        h("p", { className: "docgov-muted" }, `${stateNames[selected.state] || selected.state} · ${selected.bound ? "当前会话关联任务" : "预览任务，尚未绑定"}`),
        h("div", { className: "docgov-actions" },
          h("select", { "aria-label": "任务包材料", value: selected.file, onChange: (event) => setFile(event.target.value) },
            ...selected.files.map((name) => h("option", { key: name, value: name }, name))),
          selected.area === "active" && !["canceled", "superseded", "formal_review"].includes(selected.state)
            && h("button", { onClick: () => {
              try {
                props.prepare(selected, data.workspace_root);
                setMessage("");
                props.close?.();
              } catch (error) { setMessage(error.message); }
            } }, "填入对话提示词")),
        h("article", null, h(MarkdownText, {
          text: selected.text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, ""), labels,
        })))
    );
  }

  function HeroEntry(props) {
    const result = useContext(props, undefined, undefined, 0);
    const dialog = useRef(null);
    if (result.loading || (!result.error && result.data?.status !== "supported")) return null;
    return h(React.Fragment, null,
      h("style", null, style),
      h("button", { className: "docgov-entry", onClick: () => dialog.current?.showModal(), "aria-haspopup": "dialog" }, result.error ? "任务包读取失败" : "查看工作区任务"),
      h("dialog", { ref: dialog, className: "docgov-dialog", "aria-label": "工作区任务包",
        onClick: (event) => { if (event.target === event.currentTarget) dialog.current.close(); } },
        h(ContextView, { ...props, key: props.sessionId, close: () => dialog.current.close() })));
  }

  return {
    inject: ["slots", "connection", "sessions", "conversation", "uiWorkspace", "workspaces"],
    apply(ctx) {
      const call = async (input, signal) => {
        const result = await ctx.connection.rpc.call("/api", "docgov/context", input, signal);
        if (!result.ok) throw new Error(result.error.message);
        return result.value;
      };
      const inject = (sessionId) => ({ call, prepare(task, workspaceRoot) {
        const prompt = `请使用 documentation-governance 处理任务包「${task.title}」（${task.task_id || "旧任务包"}）。\n任务路径：${task.readme}\n当前状态：${task.state}\n先读取目标、计划、当前结论和已有审查反馈，按当前状态及已批准范围继续处理。仅授权调研的任务不自行实施；高级复检需要已有明确授权。`;
        const binding = ctx.sessions.binding(sessionId);
        if (binding?.session.getSnapshot().blank) {
          const result = ctx.conversation.input.requestDraftInitialization(binding, { prompt, whenDraftExists: "append" });
          if (result === "blocked") throw new Error("当前输入正在提交，请稍后再试。");
          return;
        }
        const items = ctx.workspaces.list.getSnapshot().items;
        // DSH 0.4 allows multiple workspaces to have the same main directory.
        let workspace = items.find((item) => item.sessionIds.includes(sessionId));
        if (!workspace && workspaceRoot) {
          const normalize = (path) => /^(?:[a-z]:[\\/]|\\\\)/i.test(path)
            ? path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase()
            : path.replace(/\/+$/, "") || "/";
          const root = normalize(workspaceRoot);
          const matches = items.filter((item) => normalize(item.path) === root);
          if (matches.length > 1) throw new Error("多个工作区使用此目录，请在目标工作区的新对话中填入提示词。");
          workspace = matches[0];
        }
        if (!workspace) throw new Error("此会话没有可用于新对话的工作区。");
        ctx.uiWorkspace.startSession(workspace.workspaceId, { prompt, whenDraftExists: "append" });
      } });
      ctx.slots.inject("conversation.hero.options", () => ctx.slots.register({
        name: "conversation.hero.options", id: "docgov-tasks", order: 30, inject,
      }, HeroEntry));
      ctx.slots.inject("conversation.view", () => ctx.slots.register({
        name: "conversation.view", id: "taskbar", label: () => "TaskBar", order: 35, inject,
      }, (props) => h(ContextView, { ...props, key: props.sessionId })));
    },
  };
} });
