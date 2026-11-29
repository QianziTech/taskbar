import type { Diagnostic } from '../../contracts.js';
import { useRef } from 'react';

export function Notice({ error }: { error?: string }) {
  return error ? (
    <div className="tb-error" role="alert">
      {error}
    </div>
  ) : null;
}
export function Issues({
  items,
  label = '诊断信息',
}: {
  items: Diagnostic[];
  label?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return items.length ? (
    <div className="tb-issues">
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        aria-haspopup="dialog"
      >
        {label} · {items.length} 项 · 查看详情
      </button>
      <dialog
        ref={dialog}
        className="tb-dialog"
        aria-label={label}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div className="tb-section-title">
          <h2>
            {label} · {items.length} 项
          </h2>
          <button autoFocus onClick={() => dialog.current?.close()}>
            关闭
          </button>
        </div>
        <div className="tb-dialog-content">
          {items.map((item, i) => (
            <div className="tb-issue" key={i}>
              {item.path && <code>{item.path}</code>}
              <p>{item.message ?? item.reason}</p>
            </div>
          ))}
        </div>
      </dialog>
    </div>
  ) : null;
}
