import { useEffect, useRef, useState } from 'react';
import type { Call, Detection, WorkspaceInput } from '../../contracts.js';
import { Notice } from '../shared/Feedback.js';
import { errorText } from '../shared/request.js';

export function WorkspaceEditor({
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
  const controller = useRef<AbortController | undefined>(undefined);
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
