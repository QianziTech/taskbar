import {
  dayOf,
  localDay,
  taskTime,
  type DateField,
  type SortField,
} from '../../src/shared/activity.ts';
import type { Task } from '../lib/types';
import { taskState } from './format.ts';

export const dateLabels = {
  createdAt: '立项日期',
  updatedAt: '最后更新',
  executedAt: '最后执行',
};
export const sortLabels = {
  activity: '最近活动',
  executedAt: '最后执行',
  updatedAt: '最后更新',
  createdAt: '立项日期',
  priority: '优先级',
  title: '标题',
  taskId: '任务 ID',
};
export const dateFields = Object.keys(dateLabels) as DateField[];
export const taskKey = (task: Pick<Task, 'projectId' | 'taskId'>) =>
  JSON.stringify([task.projectId, task.taskId]);
export const moduleKey = (task: Pick<Task, 'projectId' | 'module'>) =>
  JSON.stringify([task.projectId, task.module]);
export function dateRange(preset = '', today = new Date()) {
  const end = preset && preset !== 'custom' ? localDay(today) : '';
  const start = new Date(today);
  if (end) start.setDate(start.getDate() - Number(preset) + 1);
  return { preset, from: end ? localDay(start) : '', to: end };
}
export function defaultFilters() {
  return {
    search: '',
    modules: [] as string[],
    states: ['current'],
    priorities: [] as string[],
    syncState: '',
    dates: {
      createdAt: dateRange(),
      updatedAt: dateRange(),
      executedAt: dateRange(),
    },
    sort: 'activity' as SortField,
    ascending: false,
  };
}
export type Filters = ReturnType<typeof defaultFilters>;

export function matches(task: Task, filters: Filters, status: string) {
  const { search, modules, states, priorities, syncState, dates } = filters;
  const state = taskState(task);
  const needle = search.trim().toLocaleLowerCase();
  if (
    needle &&
    ![task.title, task.taskId].some((value) =>
      value.toLocaleLowerCase().includes(needle),
    )
  )
    return false;
  if (modules.length && !modules.includes(moduleKey(task))) return false;
  if (
    states.length &&
    !states.includes(state) &&
    !(states.includes('current') && state !== 'archived')
  )
    return false;
  if (priorities.length && !priorities.includes(task.priority ?? 'none'))
    return false;
  if (syncState && syncState !== status) return false;
  return dateFields.every((field) => {
    const { from, to } = dates[field];
    if (!from && !to) return true;
    const time = taskTime(task, field);
    if (!time) return false;
    const day = dayOf(time);
    return (!from || day >= from) && (!to || day <= to);
  });
}
