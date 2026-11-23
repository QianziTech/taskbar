<script setup lang="ts">
import { ref, watch } from 'vue';
import type { Task, TaskDetail } from '../lib/types';
import {
  stateLabel,
  taskState,
  priorityLabel,
  updatedLabel,
} from '../utils/format';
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
  () => props.detail,
  (detail) => {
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
        <h2>{{ detail.task.title }}</h2>
        <div class="detail-meta">
          <span class="status">{{ stateLabel(taskState(detail.task)) }}</span
          ><code>{{ detail.task.taskId }}</code
          ><span>{{ priorityLabel(detail.task.priority) }}</span
          ><time :datetime="detail.task.updatedAt"
            >更新 {{ updatedLabel(detail.task) }}</time
          ><span>原状态：{{ detail.task.rawState ?? '未填写' }}</span>
        </div>
        <p
          v-for="warning in detail.task.warnings"
          :key="warning"
          class="muted small"
        >
          {{ warning }}
        </p>
        <p v-if="detail.task.nextStep" class="next-step">
          <span>下一步</span>{{ detail.task.nextStep }}
        </p>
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
.priority-editor {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 15px;
  font-size: 12px;
}
.priority-editor label {
  display: flex;
  align-items: center;
  gap: 8px;
}
.priority-editor select,
.priority-editor button {
  font-size: 12px;
}
.priority-editor p {
  width: 100%;
  color: var(--warning);
  margin: 0;
}
.detail-pane {
  background: var(--paper);
  min-width: 0;
}
.detail-header {
  padding: 27px 32px 22px;
}
.detail-meta {
  display: flex;
  align-items: center;
  gap: 13px;
  flex-wrap: wrap;
  color: var(--muted);
  font-size: 11px;
}
.next-step {
  margin: 19px 0 0;
  padding: 11px 13px;
  background: #f5f8fa;
  font-size: 12px;
  line-height: 1.8;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.next-step span {
  display: block;
  font-size: 10px;
  color: var(--accent);
  font-weight: 600;
  margin-bottom: 4px;
}
.tabs {
  display: flex;
  gap: 21px;
  padding: 0 32px;
  border-bottom: 1px solid var(--line);
}
.tabs button {
  border: 0;
  border-radius: 0;
  border-bottom: 2px solid transparent;
  padding: 12px 0;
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
    padding-top: 24px;
  }
  .detail-header h2 {
    font-size: 20px;
  }
  .tabs {
    gap: 18px;
  }
  .tabs button {
    font-size: 11px;
  }
  .reader-empty {
    padding: 60px 20px;
  }
}
</style>
