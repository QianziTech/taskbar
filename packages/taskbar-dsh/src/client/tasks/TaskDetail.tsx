import { useEffect, useRef, useState } from 'react';
import {
  MarkdownText,
  MarkdownDelegateProvider,
} from '@deepseek-ai/dsh-client-ui-primitives';
import type { Call, Task, Detail } from '../../contracts.js';
import { useQuery } from '../shared/useQuery.js';
import { Notice, Issues } from '../shared/Feedback.js';
import { errorText } from '../shared/request.js';

const labels = {
  code: { copyLabel: '复制', copiedLabel: '已复制' },
  footnotes: '注释',
};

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
