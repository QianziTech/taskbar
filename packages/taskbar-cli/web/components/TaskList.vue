<script setup lang="ts">
import type { Task } from '../api/types';
import {
  stateLabel,
  taskState,
  priorityLabel,
  updatedLabel,
} from '../utils/format';
defineProps<{
  tasks: Task[];
  states: string[];
  selected: Task | undefined;
  busy: boolean;
  hasProjects: boolean;
}>();
const search = defineModel<string>('search', { required: true });
const state = defineModel<string>('state', { required: true });
const syncState = defineModel<string>('syncState', { required: true });
const emit = defineEmits<{ filter: []; select: [task: Task] }>();
</script>
<template>
  <section class="task-pane" aria-label="任务列表">
    <div class="filters">
      <input
        v-model="search"
        aria-label="搜索标题或任务 ID"
        placeholder="搜索标题或任务 ID"
        type="search"
      />
      <div class="filter-row">
        <select v-model="state" aria-label="任务状态" @change="emit('filter')">
          <option value="current">未归档（默认）</option>
          <option value="">全部状态</option>
          <option v-for="item in states" :key="item" :value="item">
            {{ stateLabel(item) }}
          </option>
        </select>
      </div>
      <label class="sync-filter"
        >飞书最近结果<select
          v-model="syncState"
          aria-label="同步结果"
          @change="emit('filter')"
        >
          <option value="">全部结果</option>
          <option value="success">上次成功</option>
          <option value="partial">部分完成</option>
          <option value="failed">失败</option>
          <option value="pending">未发布</option>
        </select></label
      >
    </div>
    <div class="list-caption">
      <span>{{ tasks.length }} 个任务</span><span>按更新时间倒序</span>
    </div>
    <div class="task-list">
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
        <time
          class="updated"
          :datetime="task.updatedAt"
          :title="
            task.updatedAtSource === 'file'
              ? '使用 README 文件修改时间'
              : '使用任务声明的更新时间'
          "
          >更新 {{ updatedLabel(task) }}</time
        >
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
  border-right: 1px solid var(--line);
  background: #f8fafb;
  min-width: 0;
}
.filters {
  padding: 20px 17px 14px;
}
.filters input {
  width: 100%;
  font-size: 12px;
}
.filter-row {
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px;
  margin-top: 10px;
}
.filter-row select {
  font-size: 12px;
  padding: 7px;
}
.sync-filter {
  display: flex;
  gap: 8px;
  align-items: center;
  color: var(--muted);
  font-size: 11px;
  margin-top: 10px;
}
.sync-filter select {
  border: 0;
  font-size: 11px;
  background: transparent;
  padding: 4px;
}
.list-caption {
  padding: 0 18px 13px;
  display: flex;
  justify-content: space-between;
  color: var(--muted);
  font-size: 10px;
  border-bottom: 1px solid var(--line);
}
.task-list {
  max-height: calc(100vh - 303px);
  overflow: auto;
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
  gap: 9px;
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
    10px Consolas,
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
  font-size: 10px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.conflict {
  color: var(--warning);
  font-size: 11px;
}
.updated {
  font-size: 10px;
  color: var(--muted);
}
.priority.p0 {
  color: #a52d38;
  font-weight: 600;
}
.priority.p1 {
  color: #995c10;
  font-weight: 600;
}
@media (max-width: 620px) {
  .task-pane {
    border-right: 0;
    border-bottom: 1px solid var(--line);
  }
  .task-list {
    max-height: 300px;
  }
  .task-card {
    padding: 14px 20px;
  }
  .task-card strong {
    font-size: 13px;
  }
  .task-id,
  .task-classification {
    display: none;
  }
  .filters {
    padding: 14px 20px 10px;
  }
  .sync-filter {
    display: none;
  }
  .list-caption {
    padding: 0 20px 10px;
  }
}
</style>
