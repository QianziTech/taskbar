import { localDay } from '../../src/shared/activity.ts';
const labels: Record<string, string> = {
  active: '进行中',
  implementation_reported: '待审查',
  formal_review: '审查中',
  needs_work: '待返工',
  substantive_review_pending: '待复检',
  review_blocked: '审查阻塞',
  accepted: '已验收',
  canceled: '已取消',
  superseded: '已替代',
  archived: '已归档',
  unknown: '待确认',
};
export const stateLabel = (value: string | null) =>
  labels[value ?? 'unknown'] ?? value;
export const filename = (value: string) => value.split('/').at(-1) ?? value;
import type { Task } from '../lib/types';

export const taskState = (task: Pick<Task, 'area' | 'state'>) =>
  task.area === 'archive' ? 'archived' : (task.state ?? 'unknown');
const two = (value: number) => String(value).padStart(2, '0');
export function timeLabel(
  value: string | null,
  precision: Task['executedAtPrecision'],
) {
  if (!value) return '未记录';
  if (precision === 'day') return value.slice(0, 10);
  const date = new Date(value);
  return (
    localDay(date) + ' ' + two(date.getHours()) + ':' + two(date.getMinutes())
  );
}
export const updatedLabel = (
  task: Pick<Task, 'updatedAt' | 'updatedAtPrecision'>,
) => timeLabel(task.updatedAt, task.updatedAtPrecision);
export const priorityLabel = (value: Task['priority']) =>
  value
    ? `${value} · ${{ P0: '紧急', P1: '高', P2: '普通', P3: '低' }[value]}`
    : '未标注优先级';
