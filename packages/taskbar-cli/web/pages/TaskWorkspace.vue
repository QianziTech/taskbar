<script setup lang="ts">
import { provide, ref, computed, onMounted, onUnmounted, watch } from 'vue';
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
  filters,
  selected,
  modules,
  diagnostics,
  detail,
  error,
  busy,
  reading,
  savingPriority,
  priorityError,
  prioritySaved,
  savePriority,
  states,
  visibleTasks,
  refresh,
  selectTask,
} = useTaskBrowser();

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

const panes = ref<HTMLElement>();
const paneWidth = ref(0);
const widthKey = 'taskbar.listWidth';
const preferred = ref(0);
const compact = computed(() => paneWidth.value < 770);
const showReader = ref(false);
const maximum = computed(() => paneWidth.value - 490);
function clamp(width: number) {
  return Math.max(280, Math.min(maximum.value, Math.round(width)));
}
const listWidth = computed(() =>
  clamp(preferred.value || paneWidth.value * 0.3),
);
const resize = new ResizeObserver((entries) => {
  const width = entries[0]?.contentRect.width;
  if (width) paneWidth.value = width;
});
onMounted(() => {
  if (panes.value) resize.observe(panes.value);
  try {
    preferred.value = Number(localStorage.getItem(widthKey)) || 0;
  } catch {
    /* Local storage may be disabled. */
  }
});
onUnmounted(() => resize.disconnect());
watch(selected, (task) => {
  showReader.value = !!task;
});
function persist(width: number) {
  preferred.value = width;
  try {
    if (width) localStorage.setItem(widthKey, String(width));
    else localStorage.removeItem(widthKey);
  } catch {
    /* Keep the session width when storage is unavailable. */
  }
}
let offset = 0;
function startDrag(event: PointerEvent) {
  if (event.button !== 0) return;
  const bar = event.currentTarget as HTMLElement;
  offset = event.clientX - listWidth.value;
  bar.setPointerCapture(event.pointerId);
}
function drag(event: PointerEvent) {
  if ((event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId))
    preferred.value = clamp(event.clientX - offset);
}
</script>
<template>
  <div class="workspace">
    <header class="topbar">
      <a class="brand" href="/">TaskBar</a>
      <select
        id="project"
        v-model="projectId"
        aria-label="项目"
        @change="refresh(true)"
      >
        <option value="">全部项目</option>
        <option
          v-for="project in projects"
          :key="project.id"
          :value="project.id"
        >
          {{ project.id }}
        </option>
      </select>
      <button :disabled="!projectId" @click="openDestination(projectId)">
        项目设置
      </button>
      <button @click="openSettings">全局设置</button>
      <div class="toolbar">
        <button @click="openProgress()">上传进度</button>
        <button
          :disabled="!projectId || busy"
          :title="projectId ? '上传该项目全部任务' : '先选择一个项目'"
          @click="syncProject = projectId"
        >
          上传整项目
        </button>
        <a href="/api-docs" target="_blank" rel="noopener">API 文档 ↗</a>
        <button class="primary" :disabled="busy" @click="refresh()">
          {{ busy ? '读取中…' : '↻ 刷新' }}
        </button>
      </div>
    </header>
    <main v-if="view === 'settings'" class="settings-view">
      <button @click="view = 'tasks'">← 返回任务</button>
      <GlobalSettings @configure-project="openDestination" />
    </main>
    <main v-show="view === 'tasks'" class="main" :aria-busy="busy">
      <div v-if="error" role="alert" class="alert">{{ error }}</div>
      <details v-if="diagnostics.length" class="diagnostics">
        <summary>{{ diagnostics.length }} 项读取诊断</summary>
        <p v-for="(item, i) in diagnostics" :key="i">
          {{ item.projectId }} / {{ item.path }}：{{ item.message }}
        </p>
      </details>
      <button
        v-if="compact && showReader"
        class="back"
        @click="showReader = false"
      >
        ← 返回任务列表
      </button>
      <div
        ref="panes"
        class="panes"
        :style="{
          gridTemplateColumns: compact
            ? 'minmax(0,1fr)'
            : listWidth + 'px 10px minmax(480px,1fr)',
        }"
      >
        <TaskList
          v-show="!compact || !showReader"
          :key="projectId"
          v-model:filters="filters"
          :tasks="visibleTasks"
          :states="states"
          :modules="modules"
          :selected="selected"
          :busy="busy"
          :inert="busy"
          :has-projects="projects.length > 0"
          @select="
            showReader = true;
            selectTask($event);
          "
        />
        <div
          v-if="!compact"
          class="divider"
          role="separator"
          aria-label="调整列表宽度"
          aria-orientation="vertical"
          title="拖动调整宽度，双击复位"
          tabindex="0"
          :aria-valuenow="listWidth"
          :aria-valuemin="280"
          :aria-valuemax="maximum"
          @pointerdown="startDrag"
          @pointermove="drag"
          @lostpointercapture="persist(preferred)"
          @dblclick="persist(0)"
          @keydown.left.prevent="persist(clamp(listWidth - 20))"
          @keydown.right.prevent="persist(clamp(listWidth + 20))"
          @keydown.home.prevent="persist(0)"
        ></div>
        <TaskDetail
          v-show="!compact || showReader"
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
  </div>
</template>
<style scoped>
.workspace,
.main {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.workspace {
  height: 100dvh;
  overflow: hidden;
}
.main,
.panes,
.settings-view {
  flex: 1;
}
.topbar,
.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.topbar {
  padding: 12px 18px;
  border-bottom: 1px solid var(--line);
  background: white;
  font-size: 12px;
  max-height: 32dvh;
  overflow: auto;
  flex: none;
}
.brand {
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.6px;
  margin-right: 10px;
  text-decoration: none;
}
.topbar select {
  background: #f4f8fa;
  min-width: 110px;
  max-width: 200px;
}
.toolbar {
  margin-left: auto;
}
.toolbar a {
  margin: 0 6px;
  text-decoration: none;
}
.topbar button,
.topbar select {
  padding: 7px 10px;
}
.settings-view {
  background: white;
  overflow: auto;
  padding: 14px;
}
.alert,
.diagnostics {
  max-height: 18dvh;
  overflow: auto;
  padding: 6px 16px;
  flex: none;
}
.panes {
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  min-height: 0;
  min-width: 0;
}
.divider {
  background: #edf3f6;
  cursor: col-resize;
  touch-action: none;
  user-select: none;
  display: grid;
  place-items: center;
  border-inline: 1px solid var(--line);
}
.divider::after {
  content: '';
  height: 38px;
  width: 3px;
  border-radius: 3px;
  background: #abc0cb;
}
.divider:hover::after,
.divider:active::after {
  background: var(--accent);
}
.back {
  text-align: left;
  border: none;
  border-radius: 0;
  font-size: 12px;
  color: var(--accent);
}
@media (max-width: 850px) {
  .topbar {
    padding: 8px;
    gap: 6px;
    font-size: 11px;
  }
  .topbar button,
  .topbar select {
    padding: 6px;
  }
  .brand {
    margin-right: 2px;
    font-size: 17px;
  }
  .toolbar {
    gap: 5px;
  }
}
@media (max-width: 660px) {
  .topbar select {
    flex: 1;
    min-width: 70px;
  }
  .toolbar {
    width: 100%;
    justify-content: space-between;
  }
}
</style>
