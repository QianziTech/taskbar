<script setup lang="ts">
import type { MaterialIssue } from '../api/types';
defineProps<{ issues: MaterialIssue[]; informational?: boolean }>();
</script>
<template>
  <ul class="issue-list" :class="{ informational }">
    <li v-for="issue in issues" :key="issue.path">
      <strong>{{ issue.path }}</strong>
      <p>{{ issue.reason }}</p>
      <details v-if="issue.referencedByAll?.length">
        <summary>{{ issue.referencedByAll.length }} 个引用位置</summary>
        <small v-for="source in issue.referencedByAll" :key="source">{{
          source
        }}</small>
      </details>
      <small v-else-if="issue.referencedBy"
        >引用于 {{ issue.referencedBy }}</small
      >
    </li>
  </ul>
</template>
<style scoped>
.informational strong {
  color: var(--muted);
}
small {
  display: block;
}
.issue-list {
  padding-left: 17px;
}
.issue-list li {
  margin: 16px 0;
  overflow-wrap: anywhere;
}
.issue-list strong {
  font-weight: 500;
  color: var(--warning);
}
.issue-list p {
  margin: 3px 0;
}
.issue-list small {
  color: var(--muted);
}
</style>
