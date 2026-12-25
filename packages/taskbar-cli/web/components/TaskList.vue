<script setup lang="ts">
import { ref, watch } from 'vue';
import type { Task } from '../lib/types';
import { stateLabel, taskState, priorityLabel } from '../utils/format';
import {
  dateFields,
  dateLabels,
  dateRange,
  defaultFilters,
  sortLabels,
  type Filters,
} from '../utils/filters';
import TaskTimes from './TaskTimes.vue';
const props = defineProps<{
  tasks: Task[];
  states: string[];
  modules: { key: string; label: string; count: number }[];
  selected: Task | undefined;
  busy: boolean;
  hasProjects: boolean;
}>();
const filters = defineModel<Filters>('filters', { required: true });
const emit = defineEmits<{ select: [task: Task] }>();
const panel = ref('');
const moduleQuery = ref('');
const list = ref<HTMLElement>();
const priorities = ['P0', 'P1', 'P2', 'P3', null] as const;
function reset() {
  filters.value = defaultFilters();
  moduleQuery.value = '';
  panel.value = '';
}
function changeSort() {
  filters.value.ascending = ['priority', 'title', 'taskId'].includes(
    filters.value.sort,
  );
}
watch(
  () => props.tasks,
  () => {
    const element = list.value;
    const selected = element?.querySelector('.selected');
    if (selected) selected.scrollIntoView({ block: 'nearest' });
    else if (element) element.scrollTop = 0;
  },
  { flush: 'post' },
);
</script>
<template>
  <section class="task-pane" aria-label="任务列表">
    <div class="filters" @keydown.esc="panel = ''">
      <div class="row">
        <input
          v-model="filters.search"
          aria-label="搜索标题或任务 ID"
          placeholder="搜索标题或任务 ID"
          type="search"
        />
        <button class="clear" @click="reset">重置</button>
      </div>
      <div class="choices">
        <button
          v-for="(label, key) in {
            modules: '模块',
            states: '状态',
            priorities: '优先级',
            more: '更多',
          }"
          :key="key"
          :aria-expanded="panel === key"
          :class="{
            active:
              key === 'more'
                ? filters.syncState ||
                  dateFields.some((field) => filters.dates[field].preset)
                : filters[key].length,
          }"
          @click="panel = panel === key ? '' : key"
        >
          {{
            key === 'states' && filters.states.includes('current')
              ? '未归档'
              : label
          }}<template
            v-if="
              key !== 'more' &&
              filters[key].length &&
              !(key === 'states' && filters.states.includes('current'))
            "
          >
            {{ filters[key].length }}</template
          >
          {{ panel === key ? '▴' : '▾' }}
        </button>
      </div>
      <div v-if="panel" class="options">
        <template v-if="panel === 'modules'">
          <input
            v-model="moduleQuery"
            type="search"
            placeholder="查找项目或模块"
            aria-label="搜索模块"
          />
          <label
            v-for="item in modules.filter(
              (item) =>
                item.label
                  .toLowerCase()
                  .includes(moduleQuery.trim().toLowerCase()) ||
                filters.modules.includes(item.key),
            )"
            :key="item.key"
          >
            <input
              v-model="filters.modules"
              type="checkbox"
              :value="item.key"
            />
            {{ item.label }} <span>{{ item.count }}</span>
          </label>
        </template>
        <template v-else-if="panel === 'states'">
          <div class="row">
            <button
              :aria-pressed="!filters.states.length"
              @click="filters.states = []"
            >
              全部状态
            </button>
            <button
              :aria-pressed="filters.states.includes('current')"
              @click="filters.states = ['current']"
            >
              未归档
            </button>
          </div>
          <label v-for="item in states" :key="item"
            ><input
              v-model="filters.states"
              type="checkbox"
              :value="item"
              @change="
                filters.states = filters.states.filter(
                  (value) => value !== 'current',
                )
              "
            />
            {{ stateLabel(item) }}</label
          >
        </template>
        <template v-else-if="panel === 'priorities'">
          <label v-for="level in priorities" :key="level ?? 'none'"
            ><input
              v-model="filters.priorities"
              type="checkbox"
              :value="level ?? 'none'"
            />
            {{ priorityLabel(level) }}</label
          >
        </template>
        <template v-else>
          <div v-for="field in dateFields" :key="field">
            <label
              >{{ dateLabels[field]
              }}<select
                :value="filters.dates[field].preset"
                @change="
                  filters.dates[field] = dateRange(
                    ($event.target as HTMLSelectElement).value,
                  )
                "
              >
                <option value="">不限</option>
                <option value="1">今天</option>
                <option value="7">近 7 天</option>
                <option value="30">近 30 天</option>
                <option value="custom">自定义</option>
              </select></label
            >
            <div v-if="filters.dates[field].preset === 'custom'" class="row">
              <input
                v-model="filters.dates[field].from"
                type="date"
                :aria-label="dateLabels[field] + '起始日'"
              />至
              <input
                v-model="filters.dates[field].to"
                type="date"
                :aria-label="dateLabels[field] + '截止日'"
              />
            </div>
          </div>
          <label
            >飞书最近结果<select
              v-model="filters.syncState"
              aria-label="同步结果"
            >
              <option value="">全部结果</option>
              <option value="success">上次成功</option>
              <option value="partial">部分完成</option>
              <option value="failed">失败</option>
              <option value="pending">未发布</option>
              <option value="running">同步中</option>
              <option value="not_configured">未启用</option>
            </select></label
          >
        </template>
      </div>
    </div>
    <div class="list-caption row">
      <span>{{ tasks.length }} 个任务</span>
      <select v-model="filters.sort" aria-label="排序依据" @change="changeSort">
        <option v-for="(label, key) in sortLabels" :key="key" :value="key">
          {{ label }}
        </option>
      </select>
      <button
        aria-label="切换排序方向"
        @click="filters.ascending = !filters.ascending"
      >
        {{ filters.ascending ? '↑ 升序' : '↓ 降序' }}
      </button>
    </div>
    <div ref="list" class="task-list">
      <button
        v-for="task in tasks"
        :key="`${task.projectId}/${task.taskId}/${task.relativeDirectory}`"
        class="task-card"
        :class="{
          selected:
            selected?.projectId === task.projectId &&
            selected.taskId === task.taskId,
        }"
        @click="emit('select', task)"
      >
        <span class="task-meta"
          ><span
            class="status"
            :class="{
              complete: ['accepted', 'archived'].includes(taskState(task)),
            }"
            >{{ stateLabel(taskState(task)) }}</span
          ><span class="priority" :class="task.priority?.toLowerCase()">{{
            priorityLabel(task.priority)
          }}</span></span
        ><strong>{{ task.title }}</strong
        ><span class="task-id">{{ task.taskId }}</span
        ><span class="task-classification"
          >{{ task.projectId }} / {{ task.classification ?? '未分类'
          }}<span v-if="!task.classification"> · {{ task.module }}</span></span
        ><span v-if="task.conflicts.length" class="conflict"
          >身份冲突 · 请检查源任务</span
        >
        <TaskTimes :task="task" />
      </button>
      <div v-if="!busy && !tasks.length" class="empty small">
        <strong>此范围暂无任务</strong>
        <p>
          {{
            hasProjects
              ? '调整状态或分类，或刷新已更新的任务包。'
              : '先在项目目录运行 taskbar init，再刷新页面。'
          }}
        </p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.task-id {
  font-family: Consolas, 'Cascadia Code', monospace;
}

.task-pane {
  background: #f8fafb;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  font-size: 12px;
}
.filters {
  padding: 14px 14px 0;
  max-height: 55%;
  overflow: auto;
  flex-shrink: 0;
}
.row,
.choices,
.options label {
  display: flex;
  align-items: center;
  gap: 6px;
}
.row input,
.options input[type='search'] {
  width: 100%;
}
.choices {
  margin-top: 10px;
  gap: 4px;
  flex-wrap: wrap;
}
.choices button,
.list-caption button,
.options button,
.clear,
.options select,
.list-caption select {
  padding: 6px;
  white-space: nowrap;
  font-size: 11px;
}
.choices button.active,
.choices button[aria-expanded='true'],
.options button[aria-pressed='true'] {
  background: #e4f1f5;
  color: #14596d;
  border-color: #b3d4df;
}
.choices button[aria-expanded='true'] {
  border-color: var(--accent);
}
.options {
  padding: 10px;
  margin-top: 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: white;
  display: grid;
  gap: 6px;
  grid-template-columns: minmax(0, 1fr);
}
.options label {
  cursor: pointer;
  overflow-wrap: anywhere;
  padding: 3px 0;
}
.options input[type='checkbox'] {
  accent-color: var(--accent);
  flex: none;
}
.options span,
.options select,
.list-caption select {
  margin-left: auto;
}
.options input[type='date'] {
  padding: 6px 2px;
  font-size: 11px;
}
.list-caption {
  padding: 8px 14px;
  color: var(--muted);
  border-bottom: 1px solid var(--line);
  font-size: 11px;
}
.list-caption select,
.list-caption button,
.clear {
  background: transparent;
  border: 0;
  color: var(--accent);
}
.task-list {
  overflow: auto;
  min-height: 0;
  flex: 1;
  overscroll-behavior: contain;
}
.task-card {
  display: flex;
  flex-direction: column;
  text-align: left;
  width: 100%;
  border: 0;
  border-bottom: 1px solid var(--line);
  border-left: 3px solid transparent;
  border-radius: 0;
  padding: 17px 17px 18px 15px;
  background: transparent;
  gap: 5px;
}
.task-card.selected {
  background: white;
  border-left-color: var(--accent);
}
.task-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font:
    11px Consolas,
    monospace;
  color: var(--muted);
}
.task-card strong {
  font-size: 14px;
  line-height: 1.6;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.task-id {
  color: var(--muted);
  font-size: 11px;
  overflow-wrap: anywhere;
}
.task-classification {
  font-size: 11px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.conflict {
  color: var(--warning);
  font-size: 11px;
}
.priority.p0 {
  color: #a52d38;
  font-weight: 600;
}
.priority.p1 {
  color: #995c10;
  font-weight: 600;
}

.task-card strong {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
