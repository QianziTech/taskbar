import { useEffect, useRef, useState } from 'react';
import type { Call, Task, Detail } from '../../contracts.js';
import { useQuery } from '../shared/useQuery.js';
import { Notice, Issues } from '../shared/Feedback.js';
import { errorText } from '../shared/request.js';
import { MaterialContent } from './MaterialContent.js';
import {
  materialLabel,
  resolveMaterial,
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
  task,
  refresh,
  close,
  startTask,
}: {
  call: Call;
  task: Task;
  refresh: number;
  close: () => void;
  startTask?: ((task: Task) => Promise<void>) | undefined;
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
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    reader.current?.scrollTo(0, 0);
  }, [file]);
  const selectFile = (target: string) => {
    const resolved = resolveMaterial(file, target);
    if (resolved && detail.data?.materials.files.includes(resolved)) {
      setFile(resolved);
      setOpenError('');
    } else setOpenError(`材料不在当前任务允许清单内：${target}`);
  };
  return (
    <aside className="tb-detail">
      <div className="tb-section-title">
        <div>
          <code>{task.taskId}</code>
          <h2>{task.title}</h2>
          <p>
            {task.priority ?? '未定级'} ·{' '}
            {stateNames[taskState(task)] ?? '待确认'} ·{' '}
            {task.updatedAt.slice(0, 10)}
          </p>
        </div>
        <button onClick={close} aria-label="关闭详情">
          关闭
        </button>
      </div>
      {startTask && detail.data && taskPrompt(detail.data.task) && (
        <button
          className="tb-primary"
          disabled={starting}
          onClick={() => {
            setStarting(true);
            setOpenError('');
            void startTask(detail.data!.task)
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
                  setFile(event.target.value);
                  setOpenError('');
                }}
              >
                {detail.data.materials.files.map((path) => (
                  <option key={path} value={path}>
                    {materialLabel(path, task.readme)}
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
          <Notice error={openError} />
          <div className="tb-reader" ref={reader}>
            <MaterialContent
              key={file}
              call={call}
              project={task.projectId}
              task={task.taskId}
              file={file}
              files={detail.data.materials.files}
              refresh={refresh}
              onSelect={selectFile}
            />
          </div>
        </>
      )}
    </aside>
  );
}
