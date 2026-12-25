// Shared by task discovery and the browser. A calendar day has no UTC offset.
export type Precision = 'day' | 'minute' | 'instant';
export interface TaskTime {
  value: string;
  precision: Precision;
}

export function localDay(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

export function dayOf(time: TaskTime) {
  return time.precision === 'day'
    ? time.value.slice(0, 10)
    : localDay(new Date(time.value));
}

export function parseTime(raw: unknown): TaskTime | undefined {
  if (typeof raw !== 'string') return;
  const match =
    /^(\d{4}-\d{2}-\d{2})(?:[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(
      raw,
    );
  if (!match) return;
  const [, day, hour, , second, zone] = match;
  const date = new Date(raw.replace(' ', 'T'));
  if (
    !Number.isFinite(date.getTime()) ||
    !day ||
    new Date(day).toISOString().slice(0, 10) !== day
  )
    return;
  if (
    hour &&
    !zone &&
    (localDay(date) !== day || date.getHours() !== Number(hour))
  )
    return;
  return {
    value: date.toISOString(),
    precision: !hour ? 'day' : second ? 'instant' : 'minute',
  };
}

interface TimedTask {
  projectId: string;
  taskId: string;
  relativeDirectory: string;
  updatedAt: string;
  updatedAtPrecision: Precision;
  executedAt: string | null;
  executedAtPrecision: Precision | null;
  createdAt: string | null;
  priority: string | null;
  title: string;
}

export function compareTime(a: TaskTime, b: TaskTime) {
  if (a.precision === 'day' || b.precision === 'day')
    return (
      dayOf(a).localeCompare(dayOf(b)) ||
      Number(b.precision === 'day') - Number(a.precision === 'day')
    );
  return (
    a.value.localeCompare(b.value) ||
    Number(a.precision === 'instant') - Number(b.precision === 'instant')
  );
}

export type DateField = 'createdAt' | 'updatedAt' | 'executedAt';
export type SortField =
  | DateField
  | 'activity'
  | 'priority'
  | 'title'
  | 'taskId';

export function taskTime(
  task: TimedTask,
  field: DateField | 'activity',
): TaskTime | null {
  if (field === 'createdAt')
    return task.createdAt ? { value: task.createdAt, precision: 'day' } : null;
  const update = { value: task.updatedAt, precision: task.updatedAtPrecision };
  if (field === 'updatedAt') return update;
  const execution =
    task.executedAt && task.executedAtPrecision
      ? { value: task.executedAt, precision: task.executedAtPrecision }
      : null;
  if (field === 'executedAt') return execution;
  return execution && compareTime(execution, update) > 0 ? execution : update;
}

const natural = new Intl.Collator('zh-CN', { numeric: true });
export function taskOrder(field: SortField = 'activity', ascending = false) {
  const direction = ascending ? 1 : -1;
  function compare(a: TimedTask, b: TimedTask): number {
    if (field === 'taskId' || field === 'title')
      return direction * natural.compare(a[field], b[field]);
    if (field === 'priority' && a.priority !== b.priority) {
      if (!a.priority || !b.priority) return a.priority ? -1 : 1;
      return direction * a.priority.localeCompare(b.priority);
    }
    const key = field === 'priority' ? 'activity' : field;
    const left = taskTime(a, key);
    const right = taskTime(b, key);
    if (!left || !right) return Number(!!right) - Number(!!left);
    return (field === 'priority' ? -1 : direction) * compareTime(left, right);
  }
  return (a: TimedTask, b: TimedTask) =>
    compare(a, b) ||
    a.projectId.localeCompare(b.projectId) ||
    a.taskId.localeCompare(b.taskId) ||
    a.relativeDirectory.localeCompare(b.relativeDirectory);
}
