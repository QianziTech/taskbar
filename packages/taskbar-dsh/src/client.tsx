import { useEffect, useRef, useState } from 'react';
import type { Context } from '@deepseek-ai/cordis';
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client';
import type {} from '@deepseek-ai/dsh-client-ui-layout/client';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client';
import type {} from '@deepseek-ai/dsh-client-ui-slots';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import {
  MarkdownText,
  MarkdownDelegateProvider,
  IconClockOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives';
import type {
  Call,
  Project,
  Task,
  TaskList,
  Detail,
  Diagnostic,
  Detection,
  Workspace,
  WorkspaceInput,
  WorkspaceList,
} from './contracts.js';
import styles from './style.css';

export const inject = ['slots', 'connection'];
const labels = {
  code: { copyLabel: '复制', copiedLabel: '已复制' },
  footnotes: '注释',
};
const phaseNames: Record<string, string> = {
  active: '宿主已加载',
  disabled: '已停用',
  'reload-required': '需要重载',
  pending: '等待依赖',
  loading: '正在加载',
  failed: '加载失败',
  disposed: '已卸载',
  unloading: '正在卸载',
};
const stateNames: Record<string, string> = {
  active: '进行中',
  implementation_reported: '待审查',
  needs_work: '待返工',
  formal_review: '审查中',
  substantive_review_pending: '待复检',
  review_blocked: '审查阻塞',
  accepted: '已验收',
  canceled: '已取消',
  superseded: '已替代',
  archived: '已归档',
};
const syncNames: Record<string, string> = {
  not_configured: '未配置',
  pending: '待同步',
  running: '同步中',
  success: '同步成功',
  failed: '同步失败',
  skipped: '已跳过',
};
const taskState = (task: Task) =>
  task.area === 'archive' ? 'archived' : (task.state ?? 'unknown');
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export function apply(ctx: Context & { connection: ConnectionHandle }) {
  const call: Call = async <T,>(
    operation: string,
    input: object = {},
    signal?: AbortSignal,
  ): Promise<T> => {
    const result = await ctx.connection.rpc.call(
      '/api',
      `taskbar/${operation}`,
      input,
      signal,
    );
    if (!result.ok) throw new Error(result.error.message);
    return result.value as T;
  };
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      { name: 'main', key: 'taskbar', inject: () => ({ call }) },
      Panel,
    ),
  );
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: 'taskbar',
        order: 15,
        label: () => 'TaskBar',
      },
      IconClockOutlineRegular,
    ),
  );
}

function useQuery<T>(
  call: Call,
  operation: string,
  input: object,
  refresh = 0,
  enabled = true,
) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const serialized = JSON.stringify(input);
  useEffect(() => {
    setData(undefined);
    setError('');
    if (!enabled) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    void call<T>(operation, JSON.parse(serialized) as object, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(errorText(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [call, operation, serialized, refresh, enabled]);
  return { data, error, loading };
}

function Notice({ error }: { error?: string }) {
  return error ? (
    <div className="tb-error" role="alert">
      {error}
    </div>
  ) : null;
}
function Issues({ items }: { items: Diagnostic[] }) {
  return items.length ? (
    <div className="tb-issues" role="status">
      {items.map((item, i) => (
        <div key={i}>
          {item.path} {item.message ?? item.reason}
        </div>
      ))}
    </div>
  ) : null;
}

function Panel({ call }: { call: Call }) {
  const [tab, setTab] = useState('tasks');
  return (
    <section className="tb-panel">
      <style>{styles}</style>
      <header className="tb-header">
        <div>
          <h1>TaskBar</h1>
          <p>任务材料与 Hook 工作区</p>
        </div>
        <span className="tb-readonly">任务只读</span>
      </header>
      <nav className="tb-tabs" aria-label="TaskBar 页面">
        <button aria-pressed={tab === 'tasks'} onClick={() => setTab('tasks')}>
          任务看板
        </button>
        <button
          aria-pressed={tab === 'workspaces'}
          onClick={() => setTab('workspaces')}
        >
          Hook 工作区
        </button>
      </nav>
      {tab === 'tasks' ? <Tasks call={call} /> : <Workspaces call={call} />}
    </section>
  );
}

function Tasks({ call }: { call: Call }) {
  const [refresh, setRefresh] = useState(0);
  const projects = useQuery<{ projects: Project[] }>(
    call,
    'projects',
    {},
    refresh,
  );
  const [project, setProject] = useState('');
  const [module, setModule] = useState('');
  const [state, setState] = useState('');
  const [archive, setArchive] = useState(false);
  const [selected, setSelected] = useState<Task>();
  const currentProject = project || projects.data?.projects[0]?.id || '';
  const modules = useQuery<{
    modules: { directory: string | null; name: string }[];
    errors: Diagnostic[];
  }>(call, 'modules', { project: currentProject }, refresh, !!currentProject);
  const tasks = useQuery<TaskList>(
    call,
    'tasks',
    {
      project: currentProject,
      ...(module ? { module } : {}),
    },
    refresh,
    !!currentProject,
  );
  const visible = tasks.data?.tasks.filter(
    (task) =>
      (archive || taskState(task) !== 'archived') &&
      (!state || taskState(task) === state),
  );
  return (
    <>
      <div className="tb-toolbar">
        <label>
          项目
          <select
            aria-label="项目"
            value={currentProject}
            onChange={(event) => {
              setProject(event.target.value);
              setModule('');
              setSelected(undefined);
            }}
          >
            <option value="" disabled>
              选择项目
            </option>
            {projects.data?.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name || p.id}
              </option>
            ))}
          </select>
        </label>
        <label>
          模块
          <select
            aria-label="模块"
            value={module}
            onChange={(event) => {
              setModule(event.target.value);
              setSelected(undefined);
            }}
          >
            <option value="">全部模块</option>
            {modules.data?.modules
              .filter((m) => m.directory)
              .map((m) => (
                <option key={m.directory} value={m.directory!}>
                  {m.name || m.directory}
                </option>
              ))}
          </select>
        </label>
        <label>
          状态
          <select
            aria-label="状态"
            value={state}
            onChange={(event) => {
              setState(event.target.value);
              if (event.target.value === 'archived') setArchive(true);
              setSelected(undefined);
            }}
          >
            <option value="">全部状态</option>
            {Object.entries(stateNames).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
            <option value="unknown">待确认</option>
          </select>
        </label>
        <label className="tb-check">
          <input
            type="checkbox"
            checked={archive}
            onChange={(event) => {
              setArchive(event.target.checked);
              if (!event.target.checked && state === 'archived') setState('');
              setSelected(undefined);
            }}
          />
          显示归档
        </label>
        <button onClick={() => setRefresh((x) => x + 1)}>刷新任务</button>
      </div>
      <Notice error={projects.error || tasks.error || modules.error} />
      {projects.loading && <p role="status">正在读取项目…</p>}
      {projects.data?.projects.length === 0 && (
        <p className="tb-empty">
          尚未登记项目。请在项目目录运行 taskbar init，再刷新。
        </p>
      )}
      <Issues items={tasks.data?.errors ?? []} />
      <div className={`tb-columns ${selected ? 'tb-has-detail' : ''}`}>
        <div className="tb-task-list" aria-label="任务列表">
          {tasks.loading ? (
            <p role="status">正在读取任务…</p>
          ) : visible?.length === 0 ? (
            <p className="tb-empty">当前筛选下没有任务。</p>
          ) : (
            visible?.map((task) => (
              <button
                className="tb-task"
                aria-pressed={selected?.taskId === task.taskId}
                key={task.taskId + task.readme}
                onClick={() => setSelected(task)}
              >
                <span className="tb-task-meta">
                  <code>{task.taskId}</code>
                  <span>{task.priority ?? '未标注'}</span>
                </span>
                <strong>{task.title}</strong>
                <span className="tb-task-meta">
                  <span>
                    {task.classification ?? task.module} ·{' '}
                    {stateNames[taskState(task)] ?? '待确认'}
                  </span>
                  <time>{task.updatedAt.slice(0, 10)}</time>
                </span>
                {task.conflicts.length > 0 && (
                  <span className="tb-error">身份冲突</span>
                )}
              </button>
            ))
          )}
        </div>
        {selected && (
          <TaskDetail
            key={`${selected.projectId}/${selected.taskId}`}
            call={call}
            task={selected}
            refresh={refresh}
            close={() => setSelected(undefined)}
          />
        )}
      </div>
    </>
  );
}

function TaskDetail({
  call,
  task,
  refresh,
  close,
}: {
  call: Call;
  task: Task;
  refresh: number;
  close: () => void;
}) {
  const detail = useQuery<Detail>(
    call,
    'detail',
    { project: task.projectId, task: task.taskId },
    refresh,
  );
  const [file, setFile] = useState(task.readme);
  const [openError, setOpenError] = useState('');
  const controller = useRef(new AbortController());
  const reader = useRef<HTMLDivElement>(null);
  useEffect(() => () => controller.current.abort(), []);
  const material = useQuery<{ text: string }>(
    call,
    'read',
    { project: task.projectId, task: task.taskId, path: file },
    refresh,
    !!detail.data?.materials.files.includes(file),
  );
  useEffect(() => {
    reader.current?.scrollTo(0, 0);
  }, [file]);
  const selectFile = (target: string) => {
    const parts = file.replaceAll('\\', '/').split('/');
    parts.pop();
    for (const part of target
      .replaceAll('\\', '/')
      .split(/[?#]/)[0]
      .split('/')) {
      if (part === '..') parts.pop();
      else if (part && part !== '.') parts.push(part);
    }
    const resolved = parts.join('/');
    if (detail.data?.materials.files.includes(resolved)) {
      setFile(resolved);
      setOpenError('');
    } else setOpenError(`材料不在当前任务允许清单内：${target}`);
  };
  return (
    <aside className="tb-detail">
      <div className="tb-section-title">
        <h2>{task.title}</h2>
        <button onClick={close} aria-label="关闭详情">
          关闭
        </button>
      </div>
      <Notice error={detail.error} />
      {detail.loading && <p role="status">正在读取详情…</p>}
      {detail.data && (
        <>
          <div className="tb-sync">
            {detail.data.destinations.map((d) => (
              <span key={d.destination} title={d.message}>
                {d.destination === 'feishu' ? '飞书' : 'Git'} ·{' '}
                {syncNames[d.status] ?? d.status}
              </span>
            ))}
          </div>
          <Issues
            items={[
              ...detail.data.errors,
              ...detail.data.materials.unresolved,
              ...detail.data.materials.references,
            ]}
          />
          <div className="tb-material-tools">
            <label>
              材料
              <select
                aria-label="材料"
                value={file}
                onChange={(event) => {
                  setFile(event.target.value);
                  setOpenError('');
                }}
              >
                {detail.data.materials.files.map((path) => (
                  <option key={path} value={path}>
                    {path}
                  </option>
                ))}
              </select>
            </label>
            <button
              onClick={() => {
                setOpenError('');
                void call(
                  'open',
                  { project: task.projectId, task: task.taskId, path: file },
                  controller.current.signal,
                ).catch((error) => {
                  if (!controller.current.signal.aborted)
                    setOpenError(errorText(error));
                });
              }}
            >
              本机打开
            </button>
          </div>
          <Notice error={material.error || openError} />
          {material.loading && <p role="status">正在读取材料…</p>}
          <div className="tb-reader" ref={reader}>
            {material.data && (
              <MarkdownDelegateProvider openFile={selectFile}>
                <MarkdownText
                  text={material.data.text.replace(
                    /^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/,
                    '',
                  )}
                  labels={labels}
                />
              </MarkdownDelegateProvider>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

function Workspaces({ call }: { call: Call }) {
  const [refresh, setRefresh] = useState(0);
  const list = useQuery<WorkspaceList>(call, 'workspaces', {}, refresh);
  const [editing, setEditing] = useState<WorkspaceInput>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState('');
  const controller = useRef(new AbortController());
  useEffect(() => () => controller.current.abort(), []);
  async function mutate(operation: string, input: object) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await call<
        WorkspaceList & {
          saved: boolean;
          reloaded: boolean;
          reloadError?: string;
        }
      >(operation, input, controller.current.signal);
      if (controller.current.signal.aborted) return;
      setNotice(
        result.reloaded
          ? '已保存，宿主已重载。'
          : `已保存，需要重载。${result.reloadError ?? ''}`,
      );
      setEditing(undefined);
      setRemoving('');
      setRefresh((x) => x + 1);
    } catch (error) {
      if (!controller.current.signal.aborted) setError(errorText(error));
    } finally {
      if (!controller.current.signal.aborted) setBusy(false);
    }
  }
  const editable = (w: Workspace): WorkspaceInput => ({
    id: w.id,
    workspaceRoot: w.workspaceRoot,
    docsRoot: w.docsRoot,
    scope: w.scope,
    enabled: w.enabled,
  });
  return (
    <div className="tb-workspaces">
      <div className="tb-section-title">
        <div>
          <h2>Hook 工作区</h2>
          <p>允许 Hook 处理明确任务的范围。检测支持与启用状态分别显示。</p>
        </div>
        <div className="tb-actions">
          <button onClick={() => setRefresh((x) => x + 1)}>刷新配置</button>
          <button
            className="tb-primary"
            disabled={busy}
            onClick={() =>
              setEditing({
                workspaceRoot: '',
                docsRoot: '',
                scope: 'workspace',
                enabled: true,
              })
            }
          >
            新增工作区
          </button>
        </div>
      </div>
      {list.data && (
        <p className="tb-profile">
          当前 profile：<strong>{list.data.profile}</strong>
          <br />
          <code>{list.data.documentPath}</code>
        </p>
      )}
      <Notice error={list.error || error} />
      {notice && (
        <p className="tb-success" role="status">
          {notice}
        </p>
      )}
      {list.loading && <p role="status">正在读取配置…</p>}
      {editing && (
        <WorkspaceEditor
          key={editing.id ?? 'new'}
          call={call}
          input={editing}
          busy={busy}
          save={(value) => void mutate('workspace-save', value)}
          cancel={() => setEditing(undefined)}
        />
      )}
      {list.data?.workspaces.length === 0 && !editing && (
        <p className="tb-empty">
          尚未配置 Hook 工作区。新增后可检测任务包支持情况。
        </p>
      )}
      {list.data?.workspaces.map((workspace) => (
        <article className="tb-workspace" key={workspace.id}>
          <div className="tb-section-title">
            <div>
              <h3>{workspace.workspaceRoot || '全局检测'}</h3>
              <p>
                {workspace.scope === 'global' ? '全局逐会话检测' : '指定工作区'}{' '}
                · {workspace.enabled ? '配置已启用' : '配置已停用'} ·{' '}
                <strong>
                  {phaseNames[workspace.phase] ?? workspace.phase}
                </strong>
              </p>
              <p>文档根：{workspace.docsRoot || '自动发现'}</p>
            </div>
            <div className="tb-actions">
              <button
                disabled={busy}
                onClick={() => setEditing(editable(workspace))}
              >
                编辑与检测
              </button>
              <button
                disabled={busy}
                onClick={() =>
                  void mutate('workspace-save', {
                    ...editable(workspace),
                    enabled: !workspace.enabled,
                  })
                }
              >
                {workspace.enabled ? '停用' : '启用'}
              </button>
              <button disabled={busy} onClick={() => setRemoving(workspace.id)}>
                移除
              </button>
            </div>
          </div>
          {removing === workspace.id && (
            <div className="tb-confirm">
              仅移除此 Hook 配置条目。
              <button
                disabled={busy}
                onClick={() =>
                  void mutate('workspace-remove', { id: workspace.id })
                }
              >
                确认移除
              </button>
              <button onClick={() => setRemoving('')}>取消</button>
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

function WorkspaceEditor({
  call,
  input,
  busy,
  save,
  cancel,
}: {
  call: Call;
  input: WorkspaceInput;
  busy: boolean;
  save: (value: WorkspaceInput) => void;
  cancel: () => void;
}) {
  const [value, setValue] = useState(input);
  const [result, setResult] = useState<Detection>();
  const [error, setError] = useState('');
  const [detecting, setDetecting] = useState(false);
  const controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), []);
  const update = (change: Partial<WorkspaceInput>) => {
    controller.current?.abort();
    setDetecting(false);
    setResult(undefined);
    setError('');
    setValue((v) => ({ ...v, ...change }));
  };
  return (
    <form
      className="tb-editor"
      onSubmit={(event) => {
        event.preventDefault();
        save(value);
      }}
    >
      <h3>{value.id ? '编辑工作区' : '新增工作区'}</h3>
      <label>
        工作区绝对路径
        <input
          required
          value={value.workspaceRoot}
          onChange={(event) => update({ workspaceRoot: event.target.value })}
          placeholder="D:/Programing/MyProject"
        />
      </label>
      <label>
        文档根（可选）
        <input
          value={value.docsRoot}
          onChange={(event) => update({ docsRoot: event.target.value })}
          placeholder="留空时自动发现"
        />
      </label>
      <label className="tb-check">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(event) => update({ enabled: event.target.checked })}
        />
        启用此 Hook 范围
      </label>
      <label className="tb-check">
        <input
          type="checkbox"
          checked={value.scope === 'global'}
          onChange={(event) =>
            update({ scope: event.target.checked ? 'global' : 'workspace' })
          }
        />
        全局模式：逐会话检测其他工作区
      </label>
      {value.scope === 'global' && (
        <p className="tb-issues">
          全局模式会检查每个会话的实际工作目录；项目或端明确禁用仍优先。请停用其他
          Hook 条目以避免范围重叠。
        </p>
      )}
      <Notice error={error} />
      {result !== undefined && (
        <div className="tb-detection" role="status">
          <strong>
            只读检测结果：
            {
              {
                supported: '支持任务包',
                unsupported: '不支持',
                uncertain: '关系待确认',
              }[result.status]
            }
          </strong>
          <p>{result.reason}</p>
          {result.docs_root && <p>实际文档根：{result.docs_root}</p>}
          {result.hooks_enabled !== undefined && (
            <p>
              项目 / DSH 声明：
              {result.hooks_enabled ? '允许 Hook' : '明确禁用 Hook'}
            </p>
          )}
        </div>
      )}
      <div className="tb-actions">
        <button
          type="button"
          disabled={busy || detecting || !value.workspaceRoot}
          onClick={() => {
            controller.current?.abort();
            const current = new AbortController();
            controller.current = current;
            setDetecting(true);
            setError('');
            void call<Detection>('workspace-detect', value, current.signal)
              .then((result) => {
                if (!current.signal.aborted) setResult(result);
              })
              .catch((error) => {
                if (!current.signal.aborted) setError(errorText(error));
              })
              .finally(() => {
                if (!current.signal.aborted) setDetecting(false);
              });
          }}
        >
          {detecting ? '正在检测…' : '检测工作区'}
        </button>
        <button className="tb-primary" disabled={busy} type="submit">
          {busy ? '正在保存…' : '保存工作区'}
        </button>
        <button type="button" disabled={busy} onClick={cancel}>
          取消编辑
        </button>
      </div>
    </form>
  );
}
