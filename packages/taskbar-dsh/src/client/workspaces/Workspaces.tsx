import { useEffect, useRef, useState } from 'react';
import type {
  Call,
  Workspace,
  WorkspaceInput,
  WorkspaceList,
} from '../../contracts.js';
import { useQuery } from '../shared/useQuery.js';
import { Notice } from '../shared/Feedback.js';
import { errorText } from '../shared/request.js';
import { WorkspaceEditor } from './WorkspaceEditor.js';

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

export function Workspaces({ call }: { call: Call }) {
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
