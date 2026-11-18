<script setup lang="ts">
import type { TaskDetail } from '../lib/types';
import { filename } from '../utils/format';
import MaterialIssues from './MaterialIssues.vue';
defineProps<{ detail: TaskDetail }>();
const emit = defineEmits<{ select: [path: string] }>();
</script>
<template>
  <div class="materials-panel">
    <p class="muted">
      任务包内文件与显式选定材料。普通文档引用单列提示，必要材料缺失或越界才计入缺口。
    </p>
    <ul class="material-list">
      <li v-for="file in detail.materials.files" :key="file">
        <button @click="emit('select', file)">
          {{ filename(file) }}</button
        ><code>{{ file }}</code>
      </li>
    </ul>
    <h3>材料缺口</h3>
    <p v-if="!detail.materials.unresolved.length">
      当前选定材料没有已识别的必要材料缺口；这不代表已备份。
    </p>
    <MaterialIssues :issues="detail.materials.unresolved" />
    <h3>引用提示 · {{ detail.materials.references.length }}</h3>
    <p class="muted">
      这些普通文档或源码引用不在选定材料中，不影响材料完整性。需要随任务交付时再加入
      materials。
    </p>
    <MaterialIssues :issues="detail.materials.references" informational />
    <details v-if="detail.materials.excluded.length">
      <summary>
        已排除
        {{ detail.materials.excluded.length }} 项本机配置或运行产物
      </summary>
      <p v-for="(issue, i) in detail.materials.excluded" :key="i">
        {{ issue.path }} · {{ issue.reason }}
      </p>
    </details>
    <p v-for="warning in detail.task.warnings" :key="warning" class="alert">
      {{ warning }}
    </p>
  </div>
</template>

<style scoped>
.materials-panel {
  padding: 20px 32px 45px;
  font-size: 13px;
  line-height: 1.7;
}
.material-list {
  list-style: none;
  padding: 0;
}
.material-list li {
  border-bottom: 1px solid var(--line);
  padding: 12px 0;
}
.material-list button {
  border: 0;
  padding: 0;
  color: var(--accent);
}
.material-list code {
  display: block;
  color: var(--muted);
  font-size: 10px;
  margin-top: 5px;
  overflow-wrap: anywhere;
}
@media (max-width: 1100px) {
  .materials-panel {
    padding-left: 22px;
    padding-right: 22px;
  }
}
</style>
