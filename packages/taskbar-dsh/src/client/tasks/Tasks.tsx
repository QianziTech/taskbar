import { useState } from 'react';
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

const taskState = (task: Task) =>
  task.area === 'archive' ? 'archived' : (task.state ?? 'unknown');

export function Tasks({ call }: { call: Call }) {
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
