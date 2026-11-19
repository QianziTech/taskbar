<script setup lang="ts">
import { provide, ref } from 'vue';
import ProjectSidebar from '../components/ProjectSidebar.vue';
import TaskList from '../components/TaskList.vue';
import TaskDetail from '../components/TaskDetail.vue';
import GlobalSettings from '../components/GlobalSettings.vue';
import ProjectDestinationDialog from '../components/ProjectDestinationDialog.vue';
import ProjectSyncDialog from '../components/ProjectSyncDialog.vue';
import SyncProgressDialog from '../components/SyncProgressDialog.vue';
import { useTaskBrowser } from '../composables/useTaskBrowser';
import {
  openDestinationKey,
  openProgressKey,
  openSettingsKey,
  type SyncFocus,
} from '../utils/navigation';
const {
  projects,
  projectId,
  module,
  state,
  syncState,
  modules,
  overview,
  diagnostics,
  detail,
  error,
  busy,
  reading,
  savingPriority,
  priorityError,
  prioritySaved,
  savePriority,
  search,
  states,
  visibleTasks,
  refresh,
  selectTask,
} = useTaskBrowser();

// 全局配置在侧栏底部，项目目的地在选中项目后以弹窗打开；
// 任务详情里的飞书卡片通过 inject 调用同一入口，不再自建表单。
const view = ref<'tasks' | 'settings'>('tasks');
const destinationProject = ref('');
const syncProject = ref('');
const progressOpen = ref(false);
const progressFocus = ref<SyncFocus>();
function openSettings() {
  view.value = 'settings';
}
function openDestination(id: string) {
  destinationProject.value = id;
}
function openProgress(focus?: SyncFocus) {
  progressFocus.value = focus;
  progressOpen.value = true;
}
provide(openSettingsKey, openSettings);
provide(openDestinationKey, openDestination);
provide(openProgressKey, openProgress);
</script>
<template>
  <div class="workspace" :aria-busy="busy">
    <ProjectSidebar
      :inert="busy"
      v-model:project-id="projectId"
      v-model:module="module"
      :projects="projects"
      :modules="modules"
      :task-count="overview.length"
      @project-change="refresh(true)"
      @module-change="refresh()"
      @settings="openSettings"
      @configure-project="openDestination"
    />
    <main v-if="view === 'settings'" class="main">
      <div class="settings-bar">
        <button @click="view = 'tasks'">← 返回任务</button>
      </div>
      <GlobalSettings @configure-project="openDestination" />
    </main>
    <main v-else class="main" :inert="busy">
      <header class="topbar">
        <div>
          <div class="eyebrow">工作区 / {{ projectId || '全部项目' }}</div>
          <h1>任务与材料</h1>
        </div>
        <div class="toolbar">
          <button @click="openProgress()">上传进度</button
          ><button
            :disabled="!projectId || busy"
            :title="projectId ? '上传该项目全部任务' : '先选择一个项目'"
            @click="syncProject = projectId"
          >
            上传整项目
          </button>
          <a href="/api-docs" target="_blank" rel="noopener">API 文档 ↗</a
          ><button class="refresh" :disabled="busy" @click="refresh()">
            {{ busy ? '读取中…' : '↻ 刷新' }}
          </button>
        </div>
      </header>
      <div v-if="error" role="alert" class="alert">{{ error }}</div>
      <details v-if="diagnostics.length" class="diagnostics">
        <summary>{{ diagnostics.length }} 项读取诊断</summary>
        <p v-for="(item, i) in diagnostics" :key="i">
          {{ item.projectId }} / {{ item.path }}：{{ item.message }}
        </p>
      </details>
      <div class="panes">
        <TaskList
          v-model:search="search"
          v-model:state="state"
          v-model:sync-state="syncState"
          :tasks="visibleTasks"
          :states="states"
          :selected="detail?.task"
          :busy="busy"
          :has-projects="projects.length > 0"
          @filter="refresh()"
          @select="selectTask"
        />
        <TaskDetail
          :detail="detail"
          :reading="reading"
          :saving-priority="savingPriority"
          :priority-error="priorityError"
          :priority-saved="prioritySaved"
          @priority="savePriority"
        />
      </div>
    </main>
    <ProjectDestinationDialog
      v-if="destinationProject"
      :project-id="destinationProject"
      @close="destinationProject = ''"
      @saved="refresh()"
    />
    <ProjectSyncDialog
      v-if="syncProject"
      :project-id="syncProject"
      @close="syncProject = ''"
    />
    <SyncProgressDialog
      v-if="progressOpen"
      :focus="progressFocus"
      @close="progressOpen = false"
    />
    <div v-if="busy" class="loading-overlay" role="status" aria-live="polite">
      <div class="loading-message">
        <span class="spinner" aria-hidden="true"></span>正在加载任务…
      </div>
    </div>
  </div>
</template>

<style scoped>
.loading-overlay {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: grid;
  place-items: center;
  background: rgb(245 248 250 / 75%);
  cursor: progress;
}
.loading-message {
  display: flex;
  align-items: center;
  gap: 12px;
  background: white;
  padding: 20px 28px;
  border: 1px solid var(--line);
  border-radius: 8px;
  box-shadow: 0 6px 24px #20374418;
}
.spinner {
  width: 20px;
  height: 20px;
  border: 2px solid var(--line);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation: none;
  }
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 12px;
}
.settings-bar {
  padding: 14px 32px 0;
}
.workspace {
  display: grid;
  grid-template-columns: 214px minmax(0, 1fr);
  min-height: 100vh;
}
.main {
  min-width: 0;
}
.topbar {
  min-height: 113px;
  padding: 25px 32px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  background: #f5f8fa;
  border-bottom: 1px solid var(--line);
}
.refresh {
  font-size: 13px;
}
.panes {
  display: grid;
  grid-template-columns: 318px minmax(0, 1fr);
  min-height: calc(100vh - 113px);
}
@media (min-width: 1550px) {
  .panes {
    grid-template-columns: 360px minmax(0, 1fr);
  }
}
@media (max-width: 1100px) {
  .workspace {
    grid-template-columns: 175px minmax(0, 1fr);
  }
  .panes {
    grid-template-columns: 265px minmax(0, 1fr);
  }
}
@media (max-width: 850px) {
  .workspace {
    display: block;
  }
  .topbar {
    padding: 18px 22px;
    min-height: 85px;
  }
  .panes {
    grid-template-columns: 255px minmax(0, 1fr);
  }
}
@media (max-width: 620px) {
  .panes {
    display: block;
  }
}
</style>
