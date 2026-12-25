import { useEffect, useRef, useState } from 'react';
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client';
import type { Call, Task, Detail } from '../../contracts.js';
import { useQuery } from '../shared/useQuery.js';
import { Notice, Issues } from '../shared/Feedback.js';
import { errorText } from '../shared/request.js';
import { MaterialContent } from './MaterialContent.js';
import {
  materialLabel,
  resolveTaskLink,
  type Reading,
  taskPrompt,
  stateNames,
  taskState,
} from './presentation.js';

const syncNames: Record<string, string> = {
  not_configured: '未配置',
  pending: '待同步',
  running: '同步中',
  success: '同步成功',
  failed: '同步失败',
  skipped: '已跳过',
};

export function TaskDetail({
  call,
  reading,
  tasks,
  navigate,
  back,
  refresh,
  close,
  startTask,
  workspaces,
}: {
  call: Call;
  reading: Reading;
  tasks: Task[];
  navigate: (next: Reading, scrollTop: number) => void;
  back?: () => void;
  refresh: number;
  close: () => void;
  startTask: (task: Task, workspaceId: string) => Promise<void>;
  workspaces: WorkspaceSnapshot['items'];
}) {
  const { task, file } = reading;
  const detail = useQuery<Detail>(
    call,
    'detail',
    { project: task.projectId, task: task.taskId },
    refresh,
  );
  const [openError, setOpenError] = useState('');
  const controller = useRef(new AbortController());
  const reader = useRef<HTMLDivElement>(null);
  useEffect(() => () => controller.current.abort(), []);
  const [starting, setStarting] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  // A removed selection must not silently redirect a draft to the remaining workspace.
  const target = selectedId
    ? workspaces.find((item) => item.workspaceId === selectedId)
    : workspaces.length === 1
      ? workspaces[0]
      : undefined;
  useEffect(() => {
    setOpenError('');
  }, [reading]);
  const selectFile = (target: string) => {
    const next = resolveTaskLink(
      task,
      file,
      detail.data!.materials.files,
      tasks,
      target,
    );
    if (next) navigate(next, reader.current?.scrollTop ?? 0);
    else setOpenError(`找不到可读取的任务包或材料：${target}`);
  };
  const allowed = detail.data?.materials.files.includes(file);
  return (
    <aside className="tb-detail">
      <div className="tb-section-title">
        <div className="tb-task-heading">
          <code>{task.taskId}</code>
          <h2>{task.title}</h2>
          <p>
            {task.priority ?? '未定级'} ·{' '}
            {stateNames[taskState(task)] ?? '待确认'} ·{' '}
            {task.updatedAt.slice(0, 10)}
          </p>
        </div>
        <div className="tb-actions">
          {back && <button onClick={back}>返回上一处</button>}
          <button onClick={close} aria-label="关闭详情">
            关闭
          </button>
        </div>
      </div>
      {workspaces.length > 0 && detail.data && taskPrompt(detail.data.task) && (
        <>
          {(workspaces.length > 1 || !target) && (
            <select
              aria-label="目标工作区"
              value={target?.workspaceId ?? ''}
              onChange={(event) => setSelectedId(event.target.value)}
            >
              <option value="" disabled>
                请选择目标工作区
              </option>
              {workspaces.map(({ workspaceId, title }) => (
                <option key={workspaceId} value={workspaceId}>
                  {title} · {workspaceId}
                </option>
              ))}
            </select>
          )}
          <button
            className="tb-primary"
            disabled={starting || !target}
            onClick={() => {
              if (!target) return;
              setStarting(true);
              setOpenError('');
              void startTask(detail.data!.task, target.workspaceId)
                .catch((error) => {
                  if (!controller.current.signal.aborted)
                    setOpenError(errorText(error));
                })
                .finally(() => {
                  if (!controller.current.signal.aborted) setStarting(false);
                });
            }}
          >
            {starting ? '正在前往对话…' : '在本工作区开启任务'}
          </button>
        </>
      )}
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
          <div className="tb-diagnostics">
            <Issues items={detail.data.errors} label="读取诊断" />
            <Issues items={detail.data.materials.unresolved} label="材料缺口" />
            <Issues items={detail.data.materials.references} label="引用提示" />
          </div>
          <div className="tb-material-tools">
            <label>
              材料
              <select
                aria-label="材料"
                value={file}
                onChange={(event) => {
                  navigate(
                    { task, file: event.target.value, anchor: '' },
                    reader.current?.scrollTop ?? 0,
                  );
                }}
              >
                {!allowed && (
                  <option disabled value={file}>
                    {materialLabel(file, task.readme)}
                  </option>
                )}
                {detail.data.materials.files.map((path) => (
                  <option key={path} value={path}>
                    {materialLabel(path, task.readme)}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={!allowed}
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
          <Notice
            error={allowed ? openError : `目标任务未列入此材料：${file}`}
          />
          <div className="tb-reader" ref={reader}>
            {allowed && (
              <MaterialContent
                key={file}
                reading={reading}
                reader={reader}
                call={call}
                files={detail.data.materials.files}
                refresh={refresh}
                onSelect={selectFile}
              />
            )}
          </div>
        </>
      )}
    </aside>
  );
}
