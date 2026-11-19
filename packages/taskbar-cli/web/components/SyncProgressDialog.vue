<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import BaseDialog from './BaseDialog.vue';
import { api } from '../lib/client';
import type { SyncRun, SyncTaskProgress } from '../lib/types';
// 进度来自最近一次运行快照：不区分谁触发（单任务、整项目、CLI、定时），
// 只回答「现在传到哪、哪个文件、还剩多少」。
const props = defineProps<{
  focus?: { projectId?: string; taskId?: string } | undefined;
}>();
const emit = defineEmits<{ close: [] }>();
const run = ref<SyncRun | null>(null);
const error = ref('');
const loading = ref(true);
const expanded = ref<string[]>([]);
let timer: ReturnType<typeof setTimeout> | undefined;
let active = true;
let attempts = 0;
let pinned = false;
let lastRunning = '';

const phases: Record<string, string> = {
  discover: '扫描任务',
  prepare: '上传字段与附件',
  body: '写入正文',
  done: '已结束',
};
const taskLabels: Record<string, string> = {
  pending: '排队',
  running: '进行中',
  success: '成功',
  partial: '部分完成',
  failed: '失败',
};
const runLabels: Record<string, string> = {
  running: '进行中',
  success: '成功',
  partial: '部分完成',
  failed: '失败',
};
const fileLabels: Record<string, string> = {
  pending: '待上传',
  uploading: '上传中',
  success: '已上传',
  failed: '失败',
};
const key = (task: SyncTaskProgress) => `${task.projectId}/${task.taskId}`;
const isOpen = (task: SyncTaskProgress) => expanded.value.includes(key(task));
const focused = (task: SyncTaskProgress) =>
  Boolean(props.focus?.projectId) &&
  task.projectId === props.focus?.projectId &&
  (!props.focus?.taskId || task.taskId === props.focus?.taskId);
function toggle(task: SyncTaskProgress) {
  const id = key(task);
  expanded.value = isOpen(task)
    ? expanded.value.filter((item) => item !== id)
    : [...expanded.value, id];
}
function expand(task: SyncTaskProgress) {
  if (!isOpen(task)) expanded.value = [...expanded.value, key(task)];
}
const counts = computed(() => run.value?.counts ?? null);
const taskPercent = computed(() => {
  const value = counts.value;
  if (!value?.tasks) return 0;
  return Math.round((value.done / value.tasks) * 100);
});
const filePercent = computed(() => {
  const value = counts.value;
  if (!value?.files) return 0;
  return Math.round(
    ((value.filesDone + value.filesFailed) / value.files) * 100,
  );
});
const current = computed(
  () => run.value?.tasks.find((task) => task.status === 'running') ?? null,
);
const headline = computed(() => {
  const value = run.value;
  if (!value) return '';
  if (value.status === 'running') {
    const phase = phases[value.phase] ?? value.phase;
    const file = current.value?.currentFile;
    return file ? `${phase} · 正在处理 ${file}` : phase;
  }
  return `${runLabels[value.status] ?? value.status} · 已结束`;
});
function size(value: number): string {
  if (!value) return '—';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}
function apply(result: SyncRun | null) {
  run.value = result;
  if (!result) return;
  if (!pinned) {
    const target = result.tasks.find(focused);
    if (target) {
      expand(target);
      pinned = true;
    }
  }
  const running = result.tasks.find((task) => task.status === 'running');
  if (running && key(running) !== lastRunning) {
    lastRunning = key(running);
    expand(running);
  }
}
async function poll() {
  if (timer) clearTimeout(timer);
  try {
    const result = await api.progress();
    if (!active) return;
    error.value = '';
    loading.value = false;
    apply(result.run);
    // 刚点完上传时 run 可能还没落库，先多等几次再判定为空。
    const waiting = result.run === null && attempts < 15;
    if (waiting) attempts += 1;
    if (result.run?.status === 'running' || waiting)
      timer = setTimeout(() => void poll(), waiting ? 600 : 1000);
  } catch (reason) {
    if (!active) return;
    error.value = String(reason);
    loading.value = false;
  }
}
async function refresh() {
  attempts = 0;
  await poll();
}
onMounted(() => void poll());
onUnmounted(() => {
  active = false;
  if (timer) clearTimeout(timer);
});
</script>
<template>
  <BaseDialog
    title="上传进度"
    eyebrow="同步"
    width="820px"
    @close="emit('close')"
  >
    <div v-if="error" class="alert" role="alert">{{ error }}</div>
    <p v-if="loading && !run" class="muted">正在读取进度…</p>
    <div v-else-if="!run" class="empty">
      <p>还没有同步记录。</p>
      <p class="muted small">
        在任务详情或顶栏发起上传后，这里会显示逐任务、逐文件的上传进度。
      </p>
    </div>
    <div v-else class="progress">
      <div class="summary">
        <span class="badge" :data-status="run.status">{{
          runLabels[run.status] ?? run.status
        }}</span>
        <span class="scope">
          {{ run.scope.projectId ?? '全部项目' }} ·
          {{ run.scope.taskId ?? '项目内全部任务' }} ·
          {{
            run.scope.destination === 'all'
              ? 'Git 与飞书'
              : run.scope.destination
          }}
        </span>
        <time :datetime="run.updatedAt"
          >更新 {{ new Date(run.updatedAt).toLocaleTimeString() }}</time
        >
      </div>
      <p class="headline">{{ headline }}</p>
      <div class="meters">
        <div class="meter">
          <span>任务 {{ counts?.done ?? 0 }}/{{ counts?.tasks ?? 0 }}</span>
          <div class="bar"><i :style="{ width: `${taskPercent}%` }" /></div>
        </div>
        <div class="meter">
          <span
            >文件 {{ counts?.filesDone ?? 0 }}/{{ counts?.files ?? 0
            }}<template v-if="counts?.filesFailed">
              · 失败 {{ counts.filesFailed }}</template
            ></span
          >
          <div class="bar"><i :style="{ width: `${filePercent}%` }" /></div>
        </div>
      </div>
      <p v-if="run.message" class="muted small">{{ run.message }}</p>
      <ul class="tasks">
        <li
          v-for="task in run.tasks"
          :key="key(task)"
          :class="{ focused: focused(task) }"
        >
          <button
            class="row"
            :aria-expanded="isOpen(task)"
            @click="toggle(task)"
          >
            <span class="caret" aria-hidden="true">{{
              isOpen(task) ? '▾' : '▸'
            }}</span>
            <span class="title">{{ task.title }}</span>
            <span class="id">{{ task.taskId }}</span>
            <span class="state" :data-status="task.status">{{
              taskLabels[task.status] ?? task.status
            }}</span>
            <span class="files"
              >{{
                task.files.filter((file) => file.status === 'success').length
              }}/{{ task.files.length }}</span
            >
            <span v-if="task.status === 'running'" class="phase">{{
              phases[task.phase] ?? task.phase
            }}</span>
          </button>
          <p v-if="task.currentFile" class="current">
            正在处理 <code>{{ task.currentFile }}</code>
          </p>
          <p v-else-if="task.message" class="muted small">{{ task.message }}</p>
          <ul v-if="isOpen(task)" class="files-list">
            <li v-for="file in task.files" :key="file.path">
              <span class="file-path">{{ file.path }}</span>
              <span class="file-size">{{ size(file.bytes) }}</span>
              <span class="file-state" :data-status="file.status">{{
                fileLabels[file.status] ?? file.status
              }}</span>
              <span v-if="file.message" class="file-message">{{
                file.message
              }}</span>
            </li>
            <li v-if="!task.files.length" class="muted small">
              该任务没有需要上传的文件
            </li>
          </ul>
        </li>
      </ul>
    </div>
    <template #footer>
      <button :disabled="loading" @click="refresh">
        {{ loading ? '读取中…' : '刷新' }}
      </button>
      <button class="primary" @click="emit('close')">关闭</button>
      <span v-if="run?.finishedAt" class="muted small"
        >结束于 {{ new Date(run.finishedAt).toLocaleString() }}</span
      >
    </template>
  </BaseDialog>
</template>
<style scoped>
.empty {
  padding: 18px 0 8px;
}
.summary {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 12px;
}
.scope,
.summary time {
  color: var(--muted);
}
.badge,
.state,
.file-state {
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 10px;
  border: 1px solid var(--line);
}
.badge[data-status='running'],
.state[data-status='running'],
.file-state[data-status='uploading'] {
  color: var(--accent);
  border-color: var(--accent);
}
.badge[data-status='success'],
.state[data-status='success'],
.file-state[data-status='success'] {
  color: #2f7d55;
  border-color: #2f7d5533;
}
.badge[data-status='failed'],
.state[data-status='failed'],
.file-state[data-status='failed'] {
  color: var(--warning);
  border-color: #b4530933;
}
.badge[data-status='partial'],
.state[data-status='partial'] {
  color: var(--warning);
  border-color: #b4530933;
}
.headline {
  margin: 16px 0 10px;
  font-size: 14px;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.meters {
  display: grid;
  gap: 10px;
  margin-bottom: 14px;
}
.meter span {
  display: block;
  font-size: 11px;
  color: var(--muted);
  margin-bottom: 5px;
}
.bar {
  height: 6px;
  background: #e8eef2;
  border-radius: 3px;
  overflow: hidden;
}
.bar i {
  display: block;
  height: 100%;
  background: var(--accent);
  transition: width 0.4s ease;
}
@media (prefers-reduced-motion: reduce) {
  .bar i {
    transition: none;
  }
}
.tasks {
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
  border-top: 1px solid var(--line);
}
.tasks > li {
  border-bottom: 1px solid var(--line);
  padding: 4px 0;
}
.tasks > li.focused {
  background: #f0f6fa;
}
.row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  border: 0;
  background: none;
  padding: 8px 6px;
  text-align: left;
  font-size: 12px;
  cursor: pointer;
}
.row:hover {
  background: #f5f8fa;
}
.caret {
  color: var(--muted);
  width: 10px;
}
.title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.id {
  font-family: Consolas, monospace;
  font-size: 11px;
  color: var(--muted);
}
.files {
  font-size: 11px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.phase {
  font-size: 11px;
  color: var(--accent);
}
.current {
  margin: 0 6px 8px 26px;
  font-size: 11px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.current code {
  font-size: 11px;
}
.files-list {
  list-style: none;
  margin: 0 6px 10px 26px;
  padding: 0;
}
.files-list li {
  display: flex;
  gap: 10px;
  align-items: baseline;
  font-size: 11px;
  padding: 3px 0;
  border-top: 1px dotted #dfe8ee;
}
.file-path {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.file-size {
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.file-message {
  color: var(--warning);
  overflow-wrap: anywhere;
}
</style>
