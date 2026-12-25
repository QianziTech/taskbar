<script setup lang="ts">
import type { Task } from '../lib/types';
import { timeLabel, updatedLabel } from '../utils/format';
defineProps<{ task: Task }>();
</script>
<template>
  <div class="times">
    <span
      >立项 {{ task.createdAt ?? '未记录'
      }}{{ task.createdAtSource === 'directory' ? '（目录）' : '' }}</span
    >
    <span
      >更新 {{ updatedLabel(task)
      }}{{ task.updatedAtSource === 'file' ? '（文件）' : '' }}</span
    >
    <span
      >执行 {{ timeLabel(task.executedAt, task.executedAtPrecision)
      }}{{
        task.executedAtSource === 'occurrence'
          ? '（发生）'
          : task.executedAtSource === 'finish'
            ? '（结束）'
            : ''
      }}</span
    >
  </div>
</template>
<style scoped>
.times {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 14px;
  font-size: 11px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  line-height: 1.6;
}
</style>
