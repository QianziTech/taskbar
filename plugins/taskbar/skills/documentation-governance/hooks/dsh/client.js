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
.docgov-entry{border:1px solid var(--dsw-alias-border-main);border-radius:8px;padding:6px 12px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit}
.docgov-context button{
  border:1px solid color-mix(in srgb,currentColor 70%,transparent);border-radius:8px;
  min-height:44px;min-width:44px;padding:8px 14px;background:color-mix(in srgb,currentColor 8%,transparent);
  color:var(--dsw-alias-label-primary,inherit);cursor:pointer;font:inherit;font-weight:600
}
.docgov-context button:hover:enabled{background:color-mix(in srgb,currentColor 16%,transparent);border-color:currentColor}
.docgov-context button.docgov-read{background:#1b52b1;color:#fff;border-color:#81aaff}
.docgov-context button.docgov-read:hover:enabled{background:#123d89;border-color:#a8c5ff}
.docgov-context button:active:enabled{transform:translateY(1px)}
.docgov-context button:disabled{opacity:.6;cursor:default}
.docgov-context :is(button,input,select,summary):focus-visible,.docgov-entry:focus-visible{
  outline:3px solid var(--dsw-alias-label-primary,#337bdb);outline-offset:3px
}
@media (forced-colors:active){
  .docgov-context button,.docgov-context button.docgov-read{border:2px solid ButtonText}
  .docgov-context :focus-visible,.docgov-entry:focus-visible{outline-color:Highlight}
}
.docgov-context select{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);padding:6px;border:1px solid currentColor;border-radius:6px}
.docgov-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:12px 0}
.docgov-actions>strong{margin-right:auto}.docgov-list{display:grid;grid-template-columns:minmax(0,1fr);max-height:55vh;overflow:auto;scroll-padding-block:8px}
.docgov-filters{display:flex;gap:12px;align-items:end;flex-wrap:wrap;margin:12px 0}.docgov-filters label{display:grid;gap:4px;font-size:13px}.docgov-filters label:first-child{flex:1;min-width:160px}
.docgov-filters input{font:inherit;color:inherit;min-width:0;min-height:44px;box-sizing:border-box;background:var(--dsw-alias-bg-base);border:1px solid color-mix(in srgb,currentColor 65%,transparent);border-radius:8px;padding:7px 10px;color-scheme:light dark}
.docgov-list strong{display:block;font-size:15px}
.docgov-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px 16px;border-bottom:1px solid color-mix(in srgb,currentColor 22%,transparent);padding:14px 8px}
.docgov-title{flex:1 1 280px;min-width:0;overflow-wrap:anywhere;user-select:text;cursor:text}
.docgov-title span{display:block;margin-top:3px;font-size:13px}
.docgov-row .docgov-actions{margin:0 0 0 auto;gap:12px;justify-content:flex-end}.docgov-row .docgov-actions button{white-space:nowrap}
.docgov-preview{width:100%;min-width:0;overflow-wrap:anywhere}.docgov-preview select{max-width:100%;margin-bottom:8px}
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

  function canPrepare(task) {
    return task.area === "active" && !["canceled", "superseded", "formal_review"].includes(task.state);
  }

  function Materials({ selected, setFile, disabled }) {
    return h(React.Fragment, null,
      h("select", { "aria-label": "任务包材料", value: selected.file, disabled, onChange: (event) => setFile(event.target.value) },
        ...selected.files.map((name) => h("option", { key: name, value: name }, name))),
      h("article", null, h(MarkdownText, {
        text: selected.text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, ""), labels,
      })));
  }

  function InlinePreview({ context, path }) {
    const [file, setFile] = useState();
    const { data, loading, error } = useContext(context, path, file, 0);
    return h("div", { className: "docgov-preview" },
      loading && h("p", { role: "status" }, "正在读取任务包…"),
      error && h("p", { role: "alert", className: "docgov-error" }, error),
      data?.task && h(Materials, { selected: data.task, setFile }));
  }

  function TaskList({ data, context, reader, openReader, opening, prepare }) {
    const [filters, setFilters] = useState({ query: "", from: "", to: "" });
    const [preview, setPreview] = useState();
    const words = filters.query.trim().toLowerCase().split(/\s+/);
    const tasks = data.tasks.map((item) => {
      const parts = item.path.split(/[\\/]/);
      const date = parts.at(-1).match(/^\d{4}-\d{2}-\d{2}/)?.[0] || "";
      return { ...item, date, module: parts.at(-3), area: parts.at(-2) };
    }).filter((item) => {
      const text = [item.task_id, item.title, item.module, item.date].join(" ").toLowerCase();
      return words.every((word) => text.includes(word))
        && (!filters.from || item.date >= filters.from)
        && (!filters.to || (item.date && item.date <= filters.to));
    }).sort((a,b) => b.date.localeCompare(a.date));
    const field = (key, label, type, placeholder) => h("label", null, label,
      h("input", { type, placeholder, value: filters[key], autoFocus: key === "query" && !!context.close,
        onChange: (event) => setFilters({ ...filters, [key]: event.target.value }) }));
    return h(React.Fragment, null,
      h("div", { className: "docgov-filters" },
        field("query", "搜索任务", "search", "任务名称、ID 或模块"),
        field("from", "建包起始日期", "date"), field("to", "建包结束日期", "date"),
        h("button", { onClick: () => setFilters({ query: "", from: "", to: "" }) }, "重置")),
      h("p", { className: "docgov-muted", role: "status", "aria-atomic": true }, filters.from && filters.to && filters.from > filters.to
        ? "开始日期不能晚于结束日期。" : `共 ${tasks.length} 项`),
      h("div", { className: "docgov-list" }, tasks.map((item) => {
        const expanded = preview === item.path;
        const read = () => {
          if (expanded) setPreview(undefined);
          else if (reader) openReader(item, () => setPreview(item.path));
          else setPreview(item.path);
        };
        const readLabel = expanded ? "收起预览" : reader ? "侧栏阅读" : "预览材料";
        const taskLabel = [item.title, item.task_id || item.module].join(" · ");
        return h("div", { key: item.path, className: "docgov-row", role: "group", "aria-label": item.title },
          h("div", { className: "docgov-title" },
            h("strong", null, item.title),
            h("span", { className: "docgov-muted" }, [item.task_id || "未声明 ID", item.module,
              stateNames[item.state] || item.state, item.date || "日期未知"].join(" · "))),
          h("div", { className: "docgov-actions" },
            h("button", { className: "docgov-read", disabled: !!opening, onClick: read,
              "aria-label": `${readLabel} · ${taskLabel}`, "aria-busy": opening === item.path,
              "aria-expanded": !reader || expanded ? expanded : undefined }, readLabel),
            canPrepare(item) && h("button", { disabled: !!opening, onClick: () => prepare(item),
              "aria-label": `填入提示词 · ${taskLabel}` }, "填入提示词")),
          expanded && h(InlinePreview, { context, path: item.path }));
      })),
      !tasks.length && h("p", null, data.tasks.length ? "没有符合条件的任务。" : "当前没有进行中的任务包。"),
      data.errors?.length > 0 && h("details", null, h("summary", null, `读取诊断 · ${data.errors.length} 项`),
        ...data.errors.map((issue, index) => h("p", { key: index }, `${issue.readme}: ${issue.reason}`))));
  }

  function useTaskView(props) {
    const [file, setFile] = useState();
    const [refresh, setRefresh] = useState(0);
    const result = useContext(props, undefined, file, refresh);
    return { ...result, setFile, refresh: () => setRefresh((value) => value + 1) };
  }

  function ContextView(props) {
    const [message, setMessage] = useState("");
    const [opening, setOpening] = useState();
    const navigation = useRef(null);
    useEffect(() => () => navigation.current?.abort(), []);
    const { data, loading, error, setFile, refresh } = props.view;
    const selected = data?.task;
    const reader = props.getReader();
    const prepare = (item) => {
      try {
        props.prepare(item, data.workspace_root);
        setMessage("");
        props.close?.();
      } catch (reason) { setMessage(reason.message); }
    };
    const openReader = async (item, fallback) => {
      const controller = new AbortController();
      navigation.current = controller;
      setOpening(item.path);
      setMessage("");
      try {
        await reader.open(data.workspace_root, item.readme, item.file || "README.md", controller.signal);
        props.close?.();
      } catch (reason) {
        if (!controller.signal.aborted) {
          setMessage(reason.message);
          fallback?.();
        }
      } finally {
        if (!controller.signal.aborted) setOpening(undefined);
      }
    };
    return h("section", { className: "docgov-context", "aria-label": "会话任务包" },
      h("style", null, style),
      h("div", { className: "docgov-actions" }, h("strong", null, "TaskBar · 任务包"),
        h("button", { disabled: !!opening || loading, onClick: () => { setMessage(""); refresh(); } }, "刷新任务信息"),
        props.close && h("button", { onClick: props.close }, "关闭")),
      loading && !props.close && h("p", { role: "status" }, "正在读取任务包…"),
      (error || message) && h("p", { role: "alert", className: "docgov-error" }, error || message),
      data?.status !== "supported" && !loading && !error && h("p", null, data?.reason),
      data?.status === "supported" && !selected && h(TaskList, { data, context: props, reader, openReader, opening, prepare }),
      selected && h(React.Fragment, null,
        h("code", null, selected.task_id || "此任务未声明 task_id"),
        h("h2", null, selected.title),
        h("p", { className: "docgov-muted" }, `${stateNames[selected.state] || selected.state} · ${selected.bound ? "当前会话关联任务" : "预览任务，尚未绑定"}`),
        h("div", { className: "docgov-actions" },
          reader && h("button", { disabled: !!opening, onClick: () => openReader(selected) }, opening ? "正在打开…" : "在 TaskBar 侧栏阅读"),
          canPrepare(selected) && h("button", { disabled: !!opening, onClick: () => prepare(selected) }, "填入对话提示词")),
        h(Materials, { selected, setFile, disabled: !!opening }))
    );
  }

  function HeroEntry(props) {
    const result = useTaskView(props);
    const dialog = useRef(null);
    const [open, setOpen] = useState(false);
    if (!open && (result.loading || (!result.error && result.data?.status !== "supported"))) return null;
    return h(React.Fragment, null,
      h("style", null, style),
      h("button", { className: "docgov-entry", onClick: () => { setOpen(true); dialog.current?.showModal(); }, "aria-haspopup": "dialog" }, result.error ? "任务包读取失败" : "查看工作区任务"),
      h("dialog", { ref: dialog, className: "docgov-dialog", "aria-label": "工作区任务包",
        onClose: () => setOpen(false),
        onClick: (event) => { if (event.target === event.currentTarget) dialog.current.close(); } },
        open && h(ContextView, { ...props, view: result, key: props.sessionId, close: () => dialog.current?.close() })));
  }

  function SessionView(props) {
    return h(ContextView, { ...props, view: useTaskView(props) });
  }

  return {
    inject: ["slots", "connection", "sessions", "conversation", "uiWorkspace", "workspaces"],
    apply(ctx) {
      const call = async (input, signal) => {
        const result = await ctx.connection.rpc.call("/api", "docgov/context", input, signal);
        if (!result.ok) throw new Error(result.error.message);
        return result.value;
      };
      const inject = (sessionId) => ({ call, getReader: () => ctx.get("taskbarReader"), prepare(task, workspaceRoot) {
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
      }, (props) => h(SessionView, { ...props, key: props.sessionId })));
    },
  };
} });
