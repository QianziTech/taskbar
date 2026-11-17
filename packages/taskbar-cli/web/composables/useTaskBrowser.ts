import { computed, onMounted, ref } from 'vue';
import { api } from '../api/client';
import { taskState } from '../utils/format';
import type {
  Task,
  TaskList,
  TaskDetail,
  Selection,
  ProjectSummary,
  ModuleSummary,
  SyncStatus,
} from '../api/types';

export function useTaskBrowser() {
  const initial = new URLSearchParams(location.search);
  const projects = ref<ProjectSummary[]>([]);
  const projectId = ref(initial.get('projectId') ?? '');
  const module = ref('');
  const state = ref('current');
  const syncState = ref('');
  const syncResults = ref<SyncStatus['results']>([]);
  const modules = ref<ModuleSummary[]>([]);
  const overview = ref<Task[]>([]);
  const tasks = ref<Task[]>([]);
  const diagnostics = ref<TaskList['errors']>([]);
  const detail = ref<TaskDetail>();
  const error = ref('');
  const busy = ref(false);
  const reading = ref(false);
  const savingPriority = ref(false);
  const priorityError = ref('');
  const prioritySaved = ref(false);
  const search = ref('');
  let scopeRequest = 0;
  let detailRequest = 0;
  let initialTaskId = initial.get('taskId') ?? undefined;
  const states = computed(() => [...new Set(overview.value.map(taskState))]);
  const visibleTasks = computed(() =>
    tasks.value.filter(
      (task) =>
        (!syncState.value ||
          (syncResults.value.find(
            (result) =>
              result.projectId === task.projectId &&
              result.taskId === task.taskId &&
              result.destination === 'feishu',
          )?.status ?? 'pending') === syncState.value) &&
        (state.value === '' ||
          (state.value === 'current'
            ? taskState(task) !== 'archived'
            : taskState(task) === state.value)) &&
        `${task.title} ${task.taskId}`
          .toLocaleLowerCase()
          .includes(search.value.toLocaleLowerCase()),
    ),
  );
  function selection(): Selection {
    return {
      ...(projectId.value ? { projectId: projectId.value } : {}),
      ...(module.value === '__unclassified'
        ? { unclassified: true }
        : module.value
          ? { module: module.value }
          : {}),
    };
  }

  async function refresh(reset = false) {
    const request = ++scopeRequest;
    ++detailRequest;
    busy.value = true;
    error.value = '';
    const previous = reset ? undefined : detail.value?.task;
    const linkedTask = reset ? undefined : initialTaskId;
    initialTaskId = undefined;
    detail.value = undefined;
    reading.value = false;
    priorityError.value = '';
    prioritySaved.value = false;
    if (reset) {
      module.value = '';
      state.value = 'current';
      syncState.value = '';
      search.value = '';
    }
    try {
      const registered = await api.projects();
      if (request !== scopeRequest) return;
      projects.value = registered.projects;
      const [all, category] = await Promise.all([
        api.tasks(projectId.value ? { projectId: projectId.value } : {}),
        projectId.value
          ? api.modules(projectId.value)
          : Promise.resolve({ modules: [] }),
      ]);
      if (request !== scopeRequest) return;
      overview.value = all.tasks;
      modules.value = category.modules;
      const result = await api.tasks(selection());
      const status = await api.status(
        projectId.value ? { projectId: projectId.value } : {},
      );
      if (request !== scopeRequest) return;
      syncResults.value = status.results;
      tasks.value = result.tasks;
      diagnostics.value = result.errors;
      const chosen = result.tasks.find((task) =>
        previous
          ? task.projectId === previous.projectId &&
            task.taskId === previous.taskId
          : linkedTask === task.taskId &&
            initial.get('projectId') === task.projectId,
      );
      if (chosen && linkedTask && taskState(chosen) === 'archived')
        state.value = '';
      if (
        chosen &&
        visibleTasks.value.some(
          (task) =>
            task.projectId === chosen.projectId &&
            task.taskId === chosen.taskId,
        )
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
        `/?${new URLSearchParams({ projectId: task.projectId, taskId: task.taskId })}`,
      );
    } catch (reason) {
      if (request === detailRequest) error.value = String(reason);
    } finally {
      if (request === detailRequest) reading.value = false;
    }
  }

  async function savePriority(priority: Task['priority']) {
    const selected = detail.value?.task;
    if (!selected || savingPriority.value) return;
    savingPriority.value = true;
    priorityError.value = '';
    prioritySaved.value = false;
    const request = detailRequest;
    try {
      const updated = await api.priority(
        selected.projectId,
        selected.taskId,
        priority,
      );
      for (const list of [tasks, overview])
        list.value = list.value
          .map((task) =>
            task.projectId === updated.projectId &&
            task.taskId === updated.taskId
              ? updated
              : task,
          )
          .sort(
            (a, b) =>
              b.updatedAt.localeCompare(a.updatedAt) ||
              a.projectId.localeCompare(b.projectId) ||
              a.taskId.localeCompare(b.taskId) ||
              a.relativeDirectory.localeCompare(b.relativeDirectory),
          );
      if (request === detailRequest && detail.value) {
        detail.value = { ...detail.value, task: updated };
        prioritySaved.value = true;
      }
    } catch (reason) {
      if (request === detailRequest) priorityError.value = String(reason);
    } finally {
      savingPriority.value = false;
    }
  }

  onMounted(() => {
    void refresh();
  });
  return {
    projects,
    projectId,
    module,
    state,
    syncState,
    modules,
    overview,
    diagnostics,
    detail,
    error,
    busy,
    reading,
    savingPriority,
    priorityError,
    prioritySaved,
    savePriority,
    search,
    states,
    visibleTasks,
    refresh,
    selectTask,
  };
}
