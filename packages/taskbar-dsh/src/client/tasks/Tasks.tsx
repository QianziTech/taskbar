import { useState } from 'react';
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client';
import type {
  Call,
  Project,
  Task,
  TaskList,
  Diagnostic,
} from '../../contracts.js';
import { useQuery } from '../shared/useQuery.js';
import { Notice, Issues } from '../shared/Feedback.js';
import { TaskDetail } from './TaskDetail.js';
import {
  sortTasks,
  stateNames,
  taskState,
  workspacePath,
  type Reading,
} from './presentation.js';

export function Tasks({
  call,
  startTask,
  workspaces,
  initial,
}: {
  initial?: Reading;
  call: Call;
  startTask: (task: Task, root: string, workspaceId: string) => Promise<void>;
  workspaces: WorkspaceSnapshot['items'];
}) {
  const [refresh, setRefresh] = useState(0);
  const projects = useQuery<{ projects: Project[] }>(
    call,
    'projects',
    {},
    refresh,
  );
  const [project, setProject] = useState(initial?.task.projectId ?? '');
  const [module, setModule] = useState('');
  const [state, setState] = useState('');
  const [archive, setArchive] = useState(false);
  const [selected, setSelected] = useState<Reading | undefined>(initial);
  const [history, setHistory] = useState<Reading[]>([]);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const pageSize = 10;
  const currentProject = project || projects.data?.projects[0]?.id || '';
  const modules = useQuery<{
    modules: { directory: string | null; name: string }[];
    errors: Diagnostic[];
  }>(call, 'modules', { project: currentProject }, refresh, !!currentProject);
  const tasks = useQuery<TaskList>(
    call,
    'tasks',
    { project: currentProject },
    refresh,
    !!currentProject,
  );
  const visible = sortTasks(
    (tasks.data?.tasks ?? []).filter(
      (task) =>
        (!module ||
          (module === '__unclassified'
            ? task.classification === null
            : task.module === module)) &&
        (archive || taskState(task) !== 'archived') &&
        (!state || taskState(task) === state) &&
        `${task.title} ${task.taskId}`
          .toLocaleLowerCase()
          .includes(search.toLocaleLowerCase()),
    ),
  );
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pages);
  const projectRoot =
    projects.data?.projects.find((p) => p.id === currentProject)?.root ?? '';
  const targets = workspaces.filter(
    (item) =>
      projectRoot && workspacePath(item.path) === workspacePath(projectRoot),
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
              setPage(1);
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
              setPage(1);
            }}
          >
            <option value="">全部模块</option>
            <option value="__unclassified">未分类</option>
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
              setPage(1);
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
              setPage(1);
            }}
          />
          显示归档
        </label>
        <label>
          搜索
          <input
            aria-label="搜索任务"
            value={search}
            placeholder="任务名称或 ID"
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
              setSelected(undefined);
            }}
          />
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
      <Issues
        items={[...(tasks.data?.errors ?? []), ...(modules.data?.errors ?? [])]}
        label="读取诊断"
      />
      <div className={`tb-columns ${selected ? 'tb-has-detail' : ''}`}>
        <div className="tb-task-list" aria-label="任务列表">
          <p className="tb-list-order">
            优先级 P0 → 未定级 · 同级按更新日期倒序
          </p>
          <div className="tb-task-items">
            {tasks.loading ? (
              <p role="status">正在读取任务…</p>
            ) : visible?.length === 0 ? (
              <p className="tb-empty">当前筛选下没有任务。</p>
            ) : (
              visible
                .slice((currentPage - 1) * pageSize, currentPage * pageSize)
                .map((task) => (
                  <button
                    className="tb-task"
                    aria-pressed={selected?.task.taskId === task.taskId}
                    key={task.taskId + task.readme}
                    onClick={() => {
                      setHistory([]);
                      setSelected({ task, file: task.readme, anchor: '' });
                    }}
                  >
                    <span className="tb-task-meta">
                      <code>{task.taskId}</code>
                      <span>{task.priority ?? '未定级'}</span>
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
          <nav className="tb-pagination" aria-label="任务分页">
            <button
              disabled={currentPage === 1 || tasks.loading}
              onClick={() => setPage(currentPage - 1)}
            >
              上一页
            </button>
            <span>
              第 {currentPage} / {pages} 页 · {visible.length} 项
            </span>
            <button
              disabled={currentPage === pages || tasks.loading}
              onClick={() => setPage(currentPage + 1)}
            >
              下一页
            </button>
          </nav>
        </div>
        {selected && (
          <TaskDetail
            key={`${selected.task.projectId}/${selected.task.taskId}`}
            call={call}
            reading={selected}
            tasks={tasks.data?.tasks ?? []}
            navigate={(next, scrollTop) => {
              setHistory([...history, { ...selected, scrollTop }]);
              setSelected(next);
            }}
            back={
              history.length
                ? () => {
                    setSelected(history.at(-1));
                    setHistory(history.slice(0, -1));
                  }
                : undefined
            }
            refresh={refresh}
            close={() => setSelected(undefined)}
            workspaces={targets}
            startTask={(task, id) => startTask(task, projectRoot, id)}
          />
        )}
      </div>
    </>
  );
}
