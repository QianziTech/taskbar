<script setup lang="ts">
import { ref } from 'vue';
import type { TaskDetail, SyncPreview } from '../api/types';
import { api } from '../api/client';
const props = defineProps<{ detail: TaskDetail }>();
const destination = ref<'all' | 'git' | 'feishu'>('all');
const previewing = ref(false);
const preview = ref<SyncPreview>();
const error = ref('');
async function makePreview() {
  previewing.value = true;
  error.value = '';
  try {
    preview.value = await api.preview({
      projectId: props.detail.task.projectId,
      taskId: props.detail.task.taskId,
      destination: destination.value,
    });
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
    <p>{{ detail.task.projectId }} / {{ detail.task.taskId }}</p>
    <label class="destination-label"
      >目的地<select v-model="destination">
        <option value="all">Git 与飞书</option>
        <option value="git">Git 原件备份</option>
        <option value="feishu">飞书阅读副本</option>
      </select></label
    ><button class="primary" :disabled="previewing" @click="makePreview">
      {{ previewing ? '检查中…' : '生成同步预览' }}
    </button>
    <p class="muted small">预览检查字段与材料，不执行上传。</p>
    <div class="destination-grid">
      <div
        v-for="item in detail.destinations"
        :key="item.destination"
        class="destination-card"
      >
        <strong>{{
          item.destination === 'git' ? 'Git 原件备份' : '飞书阅读副本'
        }}</strong
        ><span>尚未配置</span>
        <p>{{ item.message }}</p>
        <small>尚无成功记录</small>
      </div>
    </div>
    <div v-if="preview" class="preview-result">
      <h3>{{ preview.ok ? '预览完成' : '预览发现待处理项' }}</h3>
      <div v-for="plan in preview.plans" :key="plan.task.taskId">
        <p>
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
    </div>
    <button disabled class="disabled-sync">执行同步 · 尚未接入</button>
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
