import type { Diagnostic } from '../../contracts.js';

export function Notice({ error }: { error?: string }) {
  return error ? (
    <div className="tb-error" role="alert">
      {error}
    </div>
  ) : null;
}
export function Issues({ items }: { items: Diagnostic[] }) {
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
