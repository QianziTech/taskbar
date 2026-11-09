<script setup lang="ts">
import ProjectSidebar from '../components/ProjectSidebar.vue';
import TaskList from '../components/TaskList.vue';
import TaskDetail from '../components/TaskDetail.vue';
import { useTaskBrowser } from '../composables/useTaskBrowser';
const {
  projects,
  projectId,
  module,
  state,
  area,
  modules,
  overview,
  diagnostics,
  detail,
  error,
  busy,
  reading,
  search,
  states,
  visibleTasks,
  refresh,
  selectTask,
} = useTaskBrowser();
</script>
<template>
  <div class="workspace">
    <ProjectSidebar
      v-model:project-id="projectId"
      v-model:module="module"
      :projects="projects"
      :modules="modules"
      :task-count="overview.length"
      @project-change="refresh(true)"
      @module-change="refresh()"
    />
    <main class="main">
      <header class="topbar">
        <div>
          <div class="eyebrow">工作区 / {{ projectId || '全部项目' }}</div>
          <h1>任务与材料</h1>
        </div>
        <div class="toolbar">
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
          v-model:area="area"
          :tasks="visibleTasks"
          :states="states"
          :selected="detail?.task"
          :busy="busy"
          :has-projects="projects.length > 0"
          @filter="refresh()"
          @select="selectTask"
        />
        <TaskDetail :detail="detail" :reading="reading" />
      </div>
    </main>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 12px;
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
