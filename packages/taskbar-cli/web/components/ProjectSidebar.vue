<script setup lang="ts">
import type { ProjectSummary, ModuleSummary } from '../lib/types';
defineProps<{
  projects: ProjectSummary[];
  modules: ModuleSummary[];
  taskCount: number;
}>();
const projectId = defineModel<string>('projectId', { required: true });
const module = defineModel<string>('module', { required: true });
const emit = defineEmits<{
  projectChange: [];
  moduleChange: [];
  settings: [];
  configureProject: [projectId: string];
}>();
</script>
<template>
  <aside class="sidebar">
    <a class="brand" href="/">TaskBar<span>本地任务看板</span></a>
    <div class="local-label">
      <span class="local-dot"></span> 本机资料 · 按需读取
    </div>
    <label class="control-label" for="project">项目</label>
    <select id="project" v-model="projectId" @change="emit('projectChange')">
      <option value="">全部项目</option>
      <option v-for="project in projects" :key="project.id" :value="project.id">
        {{ project.id }}
      </option>
    </select>
    <button
      v-if="projectId"
      class="project-settings"
      @click="emit('configureProject', projectId)"
    >
      ⚙ 项目目的地设置
    </button>
    <nav class="module-nav" aria-label="模块分类">
      <div class="section-label">模块分类</div>
      <button
        :class="{ chosen: !module }"
        @click="
          module = '';
          emit('moduleChange');
        "
      >
        全部任务 <span>{{ taskCount }}</span>
      </button>
      <button
        v-for="item in modules"
        :key="item.directory ?? '__unclassified'"
        :title="item.description"
        :class="{ chosen: module === (item.directory ?? '__unclassified') }"
        @click="
          module = item.directory ?? '__unclassified';
          emit('moduleChange');
        "
      >
        {{ item.name }} <span>{{ item.taskCount }}</span>
      </button>
      <p v-if="!projectId" class="muted small">
        选择一个项目，查看它的模块分类。
      </p>
    </nav>
    <div class="sidebar-note">
      <strong>正文来自本地任务包</strong>
      <p>修改原文件后，点击刷新即可查看。</p>
      <p>飞书目的地按项目配置，凭据与身份在全局配置里统一维护。</p>
    </div>
    <button class="global-entry" @click="emit('settings')">⚙ 全局配置</button>
  </aside>
</template>

<style scoped>
.sidebar {
  background: #e5edf2;
  padding: 29px 18px 20px;
  border-right: 1px solid #cbd9e2;
  display: flex;
  flex-direction: column;
}
.brand {
  font:
    bold 30px Georgia,
    serif;
  letter-spacing: -1px;
  text-decoration: none;
  color: var(--ink);
}
.brand span {
  font:
    12px 'Segoe UI',
    'Microsoft YaHei UI',
    sans-serif;
  letter-spacing: 2px;
  display: block;
  margin-top: 7px;
}
.local-label {
  font-size: 11px;
  color: var(--muted);
  margin: 24px 0 32px;
}
.local-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  margin-right: 4px;
}
.control-label {
  font-size: 11px;
  color: var(--muted);
  letter-spacing: 1px;
  margin-bottom: 9px;
}
.sidebar select {
  width: 100%;
  background: #f7fafb;
}
.module-nav {
  margin-top: 28px;
}
.module-nav button {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 7px;
  text-align: left;
  background: transparent;
  border: 0;
  padding: 11px 10px;
  font-size: 13px;
  margin: 3px 0;
}
.module-nav button.chosen {
  color: var(--accent);
  background: white;
  font-weight: 600;
  box-shadow: 0 2px 5px #243c4b08;
}
.module-nav button span {
  font:
    11px Consolas,
    monospace;
  color: var(--muted);
}
.sidebar-note {
  margin-top: auto;
  padding-top: 48px;
  font-size: 11px;
  line-height: 1.7;
  color: var(--muted);
}
.sidebar-note strong {
  font-weight: 600;
  color: var(--ink);
}
.project-settings {
  width: 100%;
  margin-top: 9px;
  padding: 7px 9px;
  font-size: 11px;
  text-align: left;
  background: transparent;
  border: 1px dashed #b6c8d4;
  border-radius: 4px;
  color: var(--accent);
  cursor: pointer;
}
.project-settings:hover {
  background: white;
}
.global-entry {
  margin-top: 16px;
  width: 100%;
  padding: 9px 10px;
  font-size: 12px;
  text-align: left;
  background: white;
  border: 1px solid #cbd9e2;
  border-radius: 5px;
  color: var(--ink);
  cursor: pointer;
}
.global-entry:hover {
  border-color: var(--accent);
  color: var(--accent);
}
@media (max-width: 1100px) {
  .sidebar {
    padding: 23px 12px;
  }
}
@media (max-width: 850px) {
  .sidebar {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px 20px;
    padding: 17px 20px;
  }
  .brand {
    font-size: 25px;
    grid-row: span 2;
  }
  .brand span {
    font-size: 10px;
  }
  .control-label {
    display: none;
  }
  .local-label {
    margin: 0;
    grid-column: 2;
    grid-row: 2;
  }
  .module-nav {
    margin: 0;
    grid-column: span 2;
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .module-nav button {
    width: auto;
    font-size: 11px;
    margin: 0;
    gap: 9px;
  }
  .module-nav .section-label,
  .module-nav p,
  .sidebar-note {
    display: none;
  }
  .project-settings,
  .global-entry {
    grid-column: span 2;
    margin: 0;
  }
}
</style>
