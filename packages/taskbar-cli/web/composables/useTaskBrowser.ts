import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../lib/client';
import { taskState } from '../utils/format';
import { defaultFilters, matches, moduleKey, taskKey } from '../utils/filters';
import { taskOrder } from '../../src/shared/activity';
import type {
  Task,
  TaskList,
  TaskDetail,
  ProjectSummary,
  ModuleSummary,
} from '../lib/types';

export function useTaskBrowser() {
  const initial = new URLSearchParams(location.search);
  const projects = ref<ProjectSummary[]>([]);
  const projectId = ref(initial.get('projectId') ?? '');
  const filters = ref(defaultFilters());
  const syncResults = ref(new Map<string, string>());
  const tasks = ref<Task[]>([]);
  const registeredModules = ref<ModuleSummary[]>([]);
  const diagnostics = ref<TaskList['errors']>([]);
  const selected = ref<Task>();
  const detail = ref<TaskDetail>();
  const error = ref('');
  const busy = ref(false);
  const reading = ref(false);
  const savingPriority = ref(false);
  const priorityError = ref('');
  const prioritySaved = ref(false);
  let scopeRequest = 0;
  let detailRequest = 0;
  const states = computed(() => [...new Set(tasks.value.map(taskState))]);
  const modules = computed(() => {
    const choices = new Map<
      string,
      { key: string; label: string; count: number }
    >();
    for (const item of registeredModules.value) {
      if (!item.directory) continue;
      const key = moduleKey({
        projectId: projectId.value,
        module: item.directory,
      });
      const label = [
        projectId.value,
        item.name,
        item.directory === item.name ? '' : item.directory,
      ]
        .filter(Boolean)
        .join(' / ');
      choices.set(key, { key, label, count: 0 });
    }
    for (const task of tasks.value) {
      const key = moduleKey(task);
      const name = task.classification ?? '未分类';
      const label = [
        task.projectId,
        name,
        task.module === name ? '' : task.module,
      ]
        .filter(Boolean)
        .join(' / ');
      const item = choices.get(key) ?? { key, label, count: 0 };
      item.count++;
      choices.set(key, item);
    }
    return [...choices.values()].sort((a, b) => a.label.localeCompare(b.label));
  });
  const visibleTasks = computed(() =>
    tasks.value
      .filter((task) =>
        matches(
          task,
          filters.value,
          syncResults.value.get(taskKey(task)) ?? 'pending',
        ),
      )
      .sort(taskOrder(filters.value.sort, filters.value.ascending)),
  );

  function clearSelection() {
    ++detailRequest;
    detail.value = undefined;
    selected.value = undefined;
    reading.value = false;
    priorityError.value = '';
    prioritySaved.value = false;
    const query = new URLSearchParams();
    if (projectId.value) query.set('projectId', projectId.value);
    history.replaceState(null, '', query.size ? '/?' + query : '/');
  }

  watch(visibleTasks, (items) => {
    const current = selected.value;
    if (current && !items.some((task) => taskKey(task) === taskKey(current)))
      clearSelection();
  });

  async function refresh(reset = false, linkedTask?: string) {
    const request = ++scopeRequest;
    const previous = reset ? undefined : selected.value;
    clearSelection();
    busy.value = true;
    error.value = '';
    if (reset) {
      filters.value = defaultFilters();
      tasks.value = [];
      registeredModules.value = [];
      diagnostics.value = [];
    }
    const scope = projectId.value ? { projectId: projectId.value } : {};
    try {
      const [registered, result, status] = await Promise.all([
        api.projects(),
        scope.projectId
          ? api.modules(scope.projectId)
          : api.tasks(scope).then((list) => ({ ...list, modules: [] })),
        api.status(scope),
      ]);
      if (request !== scopeRequest) return;
      projects.value = registered.projects;
      syncResults.value = new Map(
        status.results
          .filter((row) => row.destination === 'feishu')
          .map((row) => [taskKey(row), row.status]),
      );
      registeredModules.value = result.modules;
      tasks.value = result.tasks;
      diagnostics.value = result.errors;
      const chosen = result.tasks.find((task) =>
        previous
          ? taskKey(task) === taskKey(previous)
          : linkedTask === task.taskId && projectId.value === task.projectId,
      );
      if (chosen && linkedTask && taskState(chosen) === 'archived')
        filters.value.states = [];
      if (
        chosen &&
        visibleTasks.value.some((task) => taskKey(task) === taskKey(chosen))
      )
        await selectTask(chosen);
      else if (linkedTask) error.value = '链接中的任务不存在或已不在所选范围。';
    } catch (reason) {
      if (request === scopeRequest) {
        error.value = String(reason);
        tasks.value = [];
      }
    } finally {
      if (request === scopeRequest) busy.value = false;
    }
  }

  async function selectTask(task: Task) {
    const request = ++detailRequest;
    selected.value = task;
    detail.value = undefined;
    error.value = '';
    reading.value = true;
    priorityError.value = '';
    prioritySaved.value = false;
    try {
      const result = await api.task(task.projectId, task.taskId);
      if (request !== detailRequest) return;
      detail.value = result;
      history.replaceState(
        null,
        '',
        '/?' +
          new URLSearchParams({
            projectId: task.projectId,
            taskId: task.taskId,
          }),
      );
    } catch (reason) {
      if (request === detailRequest) {
        clearSelection();
        error.value = String(reason);
      }
    } finally {
      if (request === detailRequest) reading.value = false;
    }
  }

  async function savePriority(priority: Task['priority']) {
    const current = detail.value?.task;
    if (!current || savingPriority.value) return;
    savingPriority.value = true;
    priorityError.value = '';
    prioritySaved.value = false;
    const scope = scopeRequest;
    try {
      const updated = await api.priority(
        current.projectId,
        current.taskId,
        priority,
      );
      if (scope !== scopeRequest) return;
      tasks.value = tasks.value.map((task) =>
        taskKey(task) === taskKey(updated) ? updated : task,
      );
      if (detail.value && taskKey(detail.value.task) === taskKey(updated)) {
        detail.value = { ...detail.value, task: updated };
        selected.value = updated;
        prioritySaved.value = true;
      }
    } catch (reason) {
      if (detail.value && taskKey(detail.value.task) === taskKey(current))
        priorityError.value = String(reason);
    } finally {
      savingPriority.value = false;
    }
  }
  onMounted(() => void refresh(false, initial.get('taskId') ?? undefined));
  return {
    projects,
    projectId,
    filters,
    modules,
    diagnostics,
    selected,
    detail,
    error,
    busy,
    reading,
    savingPriority,
    priorityError,
    prioritySaved,
    savePriority,
    states,
    visibleTasks,
    refresh,
    selectTask,
  };
}
