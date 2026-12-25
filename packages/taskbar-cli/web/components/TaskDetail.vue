<script setup lang="ts">
import { ref, watch } from 'vue';
import type { Task, TaskDetail } from '../lib/types';
import { stateLabel, taskState, priorityLabel } from '../utils/format';
import TaskTimes from './TaskTimes.vue';
import MaterialReader from './MaterialReader.vue';
import TaskMaterials from './TaskMaterials.vue';
import SyncPreviewPanel from './SyncPreviewPanel.vue';
const props = defineProps<{
  detail: TaskDetail | undefined;
  reading: boolean;
  savingPriority: boolean;
  priorityError: string;
  prioritySaved: boolean;
}>();
const emit = defineEmits<{ priority: [value: Task['priority']] }>();
const priority = ref('');
const tab = ref<'reader' | 'materials' | 'sync'>('reader');
const currentPath = ref('');
watch(
  [() => props.detail?.task.projectId, () => props.detail?.task.readme],
  () => {
    const detail = props.detail;
    tab.value = 'reader';
    currentPath.value = detail?.task.readme ?? '';
    priority.value = detail?.task.priority ?? '';
  },
  { immediate: true },
);
function readMaterial(path: string) {
  currentPath.value = path;
  tab.value = 'reader';
}
</script>
<template>
  <section class="detail-pane" aria-label="任务详情" :aria-busy="reading">
    <template v-if="detail">
      <header class="detail-header">
        <h2 :title="detail.task.title">{{ detail.task.title }}</h2>
        <div class="eyebrow">
          {{ detail.task.projectId }} / {{ detail.task.module }}
        </div>
        <form
          class="priority-editor"
          @submit.prevent="
            emit('priority', (priority || null) as Task['priority'])
          "
        >
          <label
            >优先级
            <select
              v-model="priority"
              :disabled="savingPriority"
              aria-label="修改优先级"
            >
              <option value="">未标注</option>
              <option
                v-for="level in ['P0', 'P1', 'P2', 'P3'] as const"
                :key="level"
                :value="level"
              >
                {{ priorityLabel(level) }}
              </option>
            </select>
          </label>
          <button
            type="submit"
            :disabled="
              savingPriority || (priority || null) === detail.task.priority
            "
          >
            {{ savingPriority ? '保存中…' : '保存优先级' }}
          </button>
          <span
            v-if="prioritySaved && (priority || null) === detail.task.priority"
            role="status"
            >已保存</span
          >
          <p v-if="priorityError" role="alert">{{ priorityError }}</p>
        </form>

        <div class="detail-meta">
          <span class="status">{{ stateLabel(taskState(detail.task)) }}</span
          ><code>{{ detail.task.taskId }}</code
          ><span>原状态：{{ detail.task.rawState ?? '未填写' }}</span>
        </div>
        <TaskTimes :task="detail.task" />
        <details
          v-if="detail.task.warnings.length || detail.task.nextStep"
          :key="detail.task.readme"
        >
          <summary>
            {{ detail.task.nextStep ? '下一步' : '' }}
            {{
              detail.task.warnings.length
                ? '诊断 · ' + detail.task.warnings.length
                : ''
            }}
          </summary>
          <p
            v-for="warning in detail.task.warnings"
            :key="warning"
            class="muted small"
          >
            {{ warning }}
          </p>
          <p v-if="detail.task.nextStep" class="next-step">
            {{ detail.task.nextStep }}
          </p>
        </details>
      </header>
      <div class="tabs" role="tablist" aria-label="详情视图">
        <button
          role="tab"
          :aria-selected="tab === 'reader'"
          @click="tab = 'reader'"
        >
          正文阅读</button
        ><button
          role="tab"
          :aria-selected="tab === 'materials'"
          @click="tab = 'materials'"
        >
          材料 <span>{{ detail.materials.files.length }}</span
          ><span v-if="detail.materials.unresolved.length" class="issue-count">
            · {{ detail.materials.unresolved.length }} 项缺口</span
          ></button
        ><button
          role="tab"
          :aria-selected="tab === 'sync'"
          @click="tab = 'sync'"
        >
          同步预览
        </button>
      </div>
      <div class="content" :key="tab">
        <MaterialReader
          v-if="tab === 'reader'"
          :detail="detail"
          :path="currentPath"
          @select="readMaterial"
        />
        <TaskMaterials
          v-else-if="tab === 'materials'"
          :detail="detail"
          @select="readMaterial"
        />
        <SyncPreviewPanel
          v-else
          :project-id="detail.task.projectId"
          :task-id="detail.task.taskId"
        />
      </div>
    </template>
    <div v-else class="empty reader-empty">
      <div class="document-mark" aria-hidden="true">T<span>↳</span></div>
      <h2>{{ reading ? '正在读取任务' : '从任务开始，查看完整材料' }}</h2>
      <p>选择左侧任务，阅读正文、附件与下一步。</p>
      <p class="small muted">原文件与正式状态保持在本地项目中。</p>
    </div>
  </section>
</template>

<style scoped>
.detail-pane {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: white;
}
.detail-header {
  max-height: 38%;
  flex: none;
  overflow: auto;
  padding: 14px 24px 10px;
  overflow-wrap: anywhere;
}
.detail-header h2 {
  font-size: 18px;
  margin: 0 0 3px;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.detail-header details {
  margin-top: 4px;
  font-size: 12px;
}
.detail-header summary {
  color: var(--accent);
  cursor: pointer;
}
.priority-editor,
.priority-editor label,
.detail-meta {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  font-size: 11px;
}
.priority-editor {
  float: right;
  margin: 4px 0 4px 12px;
}
.priority-editor button,
.priority-editor select {
  padding: 4px 6px;
}
.priority-editor p {
  color: var(--warning);
}
.detail-meta {
  color: var(--muted);
  margin: 6px 0;
}
.content {
  min-height: 0;
  flex: 1;
  overflow: auto;
  overscroll-behavior: contain;
}
.reader-empty {
  overflow: auto;
}
.next-step {
  white-space: pre-line;
  line-height: 1.7;
}
.tabs {
  display: flex;
  gap: 21px;
  padding: 0 24px;
  overflow-x: auto;
  flex: none;
  white-space: nowrap;
  border-bottom: 1px solid var(--line);
}
.tabs button {
  border: 0;
  border-radius: 0;
  border-bottom: 2px solid transparent;
  padding: 9px 0;
  color: var(--muted);
  font-size: 12px;
}
.tabs button[aria-selected='true'] {
  color: var(--accent);
  border-bottom-color: var(--accent);
  font-weight: 600;
}
.tabs button:hover:not(:disabled) {
  background: transparent;
  color: var(--accent);
}
.tabs span {
  font-size: 10px;
}
.reader-empty {
  padding-top: 130px;
}
.reader-empty h2 {
  font-size: 19px;
  margin-top: 26px;
}
.reader-empty p {
  font-size: 13px;
}
.document-mark {
  width: 68px;
  height: 88px;
  margin: auto;
  background: #edf3f6;
  border: 1px solid #bfd1dc;
  border-radius: 3px 18px 3px 3px;
  font:
    36px Georgia,
    serif;
  text-align: left;
  padding: 11px 13px;
  color: #5d8599;
}
.document-mark span {
  display: block;
  font: 23px monospace;
  margin-top: -2px;
}
@media (max-width: 1100px) {
  .detail-header {
    padding-left: 22px;
    padding-right: 22px;
  }
  .tabs {
    padding: 0 22px;
    gap: 15px;
  }
}
@media (max-width: 620px) {
  .detail-header {
    padding: 10px 14px;
  }
  .detail-header h2 {
    font-size: 15px;
  }
  .tabs {
    gap: 12px;
    padding: 0 14px;
  }
  .tabs button {
    font-size: 11px;
  }
  .reader-empty {
    padding: 60px 20px;
  }
}
</style>
