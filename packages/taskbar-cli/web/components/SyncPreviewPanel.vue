<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import type { SyncPreview, SyncStatus } from '../lib/types';
import FeishuConnection from './FeishuConnection.vue';
import { api } from '../lib/client';
import { useOpenProgress } from '../utils/navigation';
// 同一个面板同时服务「单任务上传」和「整项目上传」：给 taskId 就是单任务，
// 不给就是该项目全部任务；预览与执行共用同一份 selection。
const props = defineProps<{ projectId: string; taskId?: string }>();
const openProgress = useOpenProgress();
const destination = ref<'all' | 'git' | 'feishu'>('feishu');
const previewing = ref(false);
const preview = ref<SyncPreview>();
const showAll = ref(false);
const error = ref('');
const labels: Record<string, string> = {
  not_configured: '未启用',
  pending: '待处理',
  pending_commit: '待提交',
  pending_push: '待推送',
  outdated: '远端有更新',
  source_missing: '路径缺失',
  running: '同步中',
  success: '成功',
  partial: '部分完成',
  failed: '失败',
};
// pending 对 Git 是待备份、对飞书是待发布，按目的地显示。
function label(item: { destination: string; status: string }) {
  if (item.status === 'pending')
    return item.destination === 'git' ? '待备份' : '待发布';
  return labels[item.status] ?? item.status;
}
const status = ref<SyncStatus>();
const gitState = computed(() =>
  status.value?.destinations.find((item) => item.destination === 'git'),
);
const feishuState = computed(() =>
  status.value?.destinations.find((item) => item.destination === 'feishu'),
);
const starting = ref(false);
const note = ref('');
let timer: ReturnType<typeof setTimeout> | undefined;
let active = true;
let attempts = 0;
let submittedSignature: string | undefined;
const selection = () => ({
  projectId: props.projectId,
  ...(props.taskId ? { taskId: props.taskId } : {}),
  destination: destination.value,
});
const plans = computed(() => {
  const list = preview.value?.plans ?? [];
  return showAll.value ? list : list.slice(0, 5);
});
// 目的地卡片本身不带 lastAttemptAt（运行时带，契约里没有），
// 因此用 results 与 destinations 的并集比较，任一处更新都能感知。
type StatusRow = {
  destination: string;
  status: string;
  lastAttemptAt?: string;
};
const signature = (result: SyncStatus) =>
  ([...result.results, ...result.destinations] as StatusRow[])
    .map(
      (item) =>
        `${item.destination}:${item.status}:${item.lastAttemptAt ?? ''}`,
    )
    .join('|');
function summary(result: SyncStatus) {
  const scope = result.destinations.filter(
    (item) =>
      destination.value === 'all' || item.destination === destination.value,
  );
  const text = scope
    .map(
      (item) => `${item.destination === 'git' ? 'Git' : '飞书'} ${label(item)}`,
    )
    .join(' · ');
  const detail = scope.find(
    (item) => item.status !== 'success' && item.message,
  );
  return `同步结束 — ${text}${detail ? `：${detail.message}` : ''}`;
}
async function poll(waitForChange = false) {
  if (timer) clearTimeout(timer);
  try {
    const result = await api.status(selection());
    if (!active) return;
    status.value = result;
    const changed =
      submittedSignature !== undefined &&
      signature(result) !== submittedSignature;
    if (result.running || (waitForChange && !changed && attempts < 30)) {
      attempts += 1;
      timer = setTimeout(() => void poll(waitForChange), 900);
      return;
    }
    if (waitForChange)
      note.value = changed
        ? summary(result)
        : '未收到本次同步的新结果，请查看上传进度；上次结果不代表本次成功';
  } catch (reason) {
    error.value = String(reason);
  }
}
async function execute() {
  starting.value = true;
  error.value = '';
  note.value = '已提交同步请求，正在等待结果…';
  attempts = 0;
  submittedSignature = status.value ? signature(status.value) : '';
  try {
    await api.sync(selection());
    // 执行是后台任务：立刻打开进度面板，让上传过程可见。
    openProgress({
      projectId: props.projectId,
      ...(props.taskId ? { taskId: props.taskId } : {}),
    });
    await poll(true);
  } catch (reason) {
    error.value = String(reason);
    note.value = '';
  } finally {
    starting.value = false;
  }
}
watch(destination, () => {
  preview.value = undefined;
  showAll.value = false;
  note.value = '';
  attempts = 0;
  void poll();
});
const blockReason = computed(() => {
  if (starting.value) return '正在提交同步请求…';
  if (status.value?.running) return '同步进行中，完成后可再次执行';
  if (!status.value?.available)
    return '尚未配置目的地：请接入飞书，或在项目配置中添加 destinations.git';
  if (
    destination.value === 'git' &&
    gitState.value?.status === 'not_configured'
  )
    return 'Git 目的地未配置：在项目配置添加 destinations.git（workdir、remote、branch）';
  if (
    destination.value === 'feishu' &&
    feishuState.value?.status === 'not_configured'
  )
    return '飞书目的地未启用，请先在下方完成接入';
  if (!preview.value) return '请先点「生成同步预览」，确认本次范围后才可执行';
  if (!preview.value.plans.length) return '该范围内没有可同步的任务';
  return '';
});
onMounted(() => void poll());
onUnmounted(() => {
  active = false;
  if (timer) clearTimeout(timer);
});
async function makePreview() {
  previewing.value = true;
  error.value = '';
  try {
    preview.value = await api.preview(selection());
  } catch (reason) {
    error.value = String(reason);
  } finally {
    previewing.value = false;
  }
}
</script>
<template>
  <div class="sync-panel">
    <h3>确认本次预览范围</h3>
    <div v-if="error" class="alert" role="alert">{{ error }}</div>
    <p>{{ projectId }} / {{ taskId ?? '项目内全部任务' }}</p>
    <FeishuConnection
      :project-id="projectId"
      @saved="
        preview = undefined;
        poll();
      "
    />
    <label class="destination-label"
      >目的地<select v-model="destination">
        <option value="all">所有已接入目的地</option>
        <option value="git">Git 原件备份（存档仓）</option>
        <option value="feishu">飞书阅读副本</option>
      </select></label
    ><button class="primary" :disabled="previewing" @click="makePreview">
      {{ previewing ? '检查中…' : '生成同步预览' }}
    </button>
    <p class="muted small">预览检查字段与材料，不执行上传。</p>
    <div class="destination-grid">
      <div
        v-for="item in status?.destinations ?? []"
        :key="item.destination"
        class="destination-card"
      >
        <strong>{{
          item.destination === 'git' ? 'Git 原件备份' : '飞书阅读副本'
        }}</strong
        ><span>{{ label(item) }}</span>
        <p>{{ item.message }}</p>
        <small v-if="item.version">版本：{{ item.version.slice(0, 7) }}</small>
        <small>{{
          item.lastSuccessAt
            ? `最近成功：${new Date(item.lastSuccessAt).toLocaleString()}`
            : '尚无成功记录'
        }}</small>
        <p v-if="item.url">
          <a :href="item.url" target="_blank" rel="noopener noreferrer"
            >查看已发布材料 ↗</a
          >
        </p>
      </div>
    </div>
    <div v-if="preview" class="preview-result">
      <h3>{{ preview.ok ? '预览完成' : '预览发现待处理项' }}</h3>
      <p v-if="!taskId" class="muted small">
        本次范围共 {{ preview.plans.length }} 个任务、
        {{
          preview.plans.reduce(
            (sum, plan) => sum + plan.materials.files.length,
            0,
          )
        }}
        个文件。
      </p>
      <div v-for="plan in plans" :key="plan.task.taskId">
        <p>
          {{ plan.task.taskId }} · {{ plan.task.title }} ·
          {{ plan.materials.files.length }} 个选定文件 ·
          {{ plan.materials.unresolved.length }} 项材料缺口 ·
          {{ plan.materials.references.length }} 项引用提示
        </p>
        <dl>
          <template v-for="(value, key) in plan.fields" :key="key"
            ><dt>{{ key }}</dt>
            <dd>{{ value ?? '未填写' }}</dd></template
          >
        </dl>
        <p
          v-for="(issue, i) in plan.materials.unresolved"
          :key="i"
          class="preview-issue"
        >
          {{ issue.path }}：{{ issue.reason }}
        </p>
      </div>
      <button
        v-if="preview.plans.length > 5"
        class="link"
        @click="showAll = !showAll"
      >
        {{ showAll ? '收起' : `展开其余 ${preview.plans.length - 5} 个任务` }}
      </button>
    </div>
    <div
      v-for="result in status?.results"
      :key="`${result.projectId}/${result.taskId}/${result.destination}`"
    >
      <p>
        {{ result.destination }}：字段
        {{ labels[result.parts.fields] ?? result.parts.fields }} · 正文
        {{ labels[result.parts.body] ?? result.parts.body }} · 附件
        {{ labels[result.parts.attachments] ?? result.parts.attachments }}
      </p>
      <p
        v-for="file in result.files.filter((item) => item.status !== 'success')"
        :key="file.path"
        class="preview-issue"
      >
        {{ file.path }}：{{ file.message }}
      </p>
    </div>
    <div class="actions">
      <button
        class="primary"
        :disabled="
          !preview ||
          !status?.available ||
          status.running ||
          starting ||
          !!blockReason
        "
        @click="execute"
      >
        {{
          starting
            ? '正在提交…'
            : status?.running
              ? '正在同步…'
              : taskId
                ? '执行本次同步'
                : '上传整项目'
        }}
      </button>
      <button class="link" @click="openProgress()">查看上传进度</button>
    </div>
    <p v-if="blockReason" class="muted small">{{ blockReason }}</p>
    <p v-if="note" class="muted small" role="status">{{ note }}</p>
  </div>
</template>

<style scoped>
.sync-panel {
  padding: 20px 32px 45px;
  font-size: 13px;
  line-height: 1.7;
}
.destination-label {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 20px 0;
}
.destination-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  margin: 24px 0;
}
.destination-card {
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 17px;
}
.destination-card strong,
.destination-card span {
  display: block;
}
.destination-card span {
  margin-top: 8px;
  font-size: 11px;
  color: var(--muted);
}
.destination-card p {
  font-size: 12px;
}
.destination-card small {
  color: var(--muted);
}
.actions {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  margin-top: 8px;
}
.preview-result {
  background: #f5f8fa;
  padding: 18px;
  margin: 20px 0;
}
.preview-result dl {
  display: grid;
  grid-template-columns: 105px minmax(0, 1fr);
  gap: 9px;
  font-size: 12px;
}
.preview-result dt {
  font-family: Consolas, monospace;
  color: var(--muted);
}
.preview-result dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.preview-issue {
  overflow-wrap: anywhere;
  color: var(--warning);
  font-size: 11px;
}
@media (max-width: 1100px) {
  .sync-panel {
    padding-left: 22px;
    padding-right: 22px;
  }
}
@media (max-width: 850px) {
  .destination-grid {
    grid-template-columns: 1fr;
  }
}
</style>
