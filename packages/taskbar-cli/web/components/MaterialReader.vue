<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import '../styles/markdown.css';
import type { TaskDetail } from '../lib/types';
import { api } from '../lib/client';
import { materialUrl, renderMarkdown } from '../markdown';
import { renderDiagrams } from '../diagrams';
import { filename } from '../utils/format';
const props = defineProps<{ detail: TaskDetail; path: string }>();
const emit = defineEmits<{ select: [path: string] }>();
const content = ref('');
const materialError = ref('');
const reading = ref(false);
const article = ref<HTMLElement | null>(null);
let requestId = 0;
const currentPath = computed(() => props.path);
const isMarkdown = computed(() => /\.md$/i.test(props.path));
const isText = computed(() => /\.(md|txt)$/i.test(props.path));
const isImage = computed(() =>
  /\.(png|jpe?g|gif|webp|avif)$/i.test(props.path),
);
const selectedUrl = computed(() =>
  materialUrl(
    props.detail.task.projectId,
    props.detail.task.taskId,
    props.path,
  ),
);
const html = computed(() =>
  isMarkdown.value
    ? renderMarkdown(
        content.value,
        props.path,
        props.detail.materials.files,
        props.detail.task.projectId,
        props.detail.task.taskId,
      )
    : '',
);
const readMaterial = (path: string) => emit('select', path);
watch(
  [html, article],
  async ([, container], _, onCleanup) => {
    let current = true;
    onCleanup(() => {
      current = false;
    });
    if (container) await renderDiagrams(container, () => current);
  },
  { flush: 'post' },
);
watch(
  () => [props.detail.task.projectId, props.detail.task.taskId, props.path],
  async () => {
    const request = ++requestId;
    content.value = '';
    materialError.value = '';
    reading.value = false;
    if (!isText.value) return;
    reading.value = true;
    try {
      const text = await api.material(
        props.detail.task.projectId,
        props.detail.task.taskId,
        props.path,
      );
      if (request === requestId) content.value = text;
    } catch (error) {
      if (request === requestId) materialError.value = String(error);
    } finally {
      if (request === requestId) reading.value = false;
    }
  },
  { immediate: true },
);
function followMaterial(event: MouseEvent) {
  const link = (event.target as HTMLElement).closest('a');
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const url = new URL(link.href, location.origin);
  const path = url.searchParams.get('path');
  if (
    url.origin === location.origin &&
    url.pathname === '/api/material' &&
    path &&
    props.detail.materials.files.includes(path)
  ) {
    event.preventDefault();
    readMaterial(path);
  }
}
</script>
<template>
  <div :key="currentPath" class="reader-panel">
    <div class="file-bar">
      <select
        :value="currentPath"
        aria-label="阅读文件"
        @change="readMaterial(($event.target as HTMLSelectElement).value)"
      >
        <option
          v-for="file in detail.materials.files"
          :key="file"
          :value="file"
        >
          {{
            file.startsWith(detail.task.relativeDirectory + '/')
              ? file.slice(detail.task.relativeDirectory.length + 1)
              : file
          }}
        </option></select
      ><a :href="selectedUrl" :download="filename(currentPath)">下载原件 ↗</a>
    </div>
    <div v-if="materialError" class="alert" role="alert">
      {{ materialError }}
    </div>
    <p v-else-if="reading" class="empty">正在读取材料…</p>
    <!-- html:false and scoped link/image rendering in markdown.ts keep source HTML inert. -->
    <!-- eslint-disable-next-line vue/no-v-html -->
    <article
      v-else-if="isMarkdown"
      ref="article"
      class="markdown"
      @click="followMaterial"
      v-html="html"
    ></article>
    <pre v-else-if="isText" class="plain-text">{{ content }}</pre>
    <div v-else-if="isImage" class="image-preview">
      <img :src="selectedUrl" :alt="filename(currentPath)" />
    </div>
    <div v-else class="empty">
      <strong>{{ filename(currentPath) }}</strong>
      <p>此附件可下载后使用本机应用阅读。</p>
      <a
        class="primary-link"
        :href="selectedUrl"
        :download="filename(currentPath)"
        >下载原件</a
      >
    </div>
  </div>
</template>

<style scoped>
.reader-panel {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.reader-panel > :not(.file-bar) {
  overflow: auto;
  min-height: 0;
}
.file-bar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 7px 24px;
  background: #f8fafb;
  border-bottom: 1px solid var(--line);
}
.file-bar select {
  border: 0;
  background: transparent;
  padding: 5px 0;
  font:
    11px Consolas,
    'Microsoft YaHei UI',
    monospace;
  flex: 1;
}
.file-bar a {
  white-space: nowrap;
  font-size: 11px;
  text-decoration: none;
}
.plain-text {
  background: #f2f6f8;
  padding: 17px;
  font-size: 12px;
  line-height: 1.7;
  overflow: auto;
}
.image-preview img {
  max-width: 100%;
  height: auto;
}
.image-preview {
  padding: 28px;
  text-align: center;
}
.plain-text {
  margin: 24px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
@media (max-width: 1100px) {
  .file-bar {
    padding: 12px 22px;
  }
}
@media (max-width: 620px) {
  .file-bar {
    gap: 9px;
  }
}
</style>
