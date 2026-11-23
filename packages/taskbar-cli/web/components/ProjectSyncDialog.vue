<script setup lang="ts">
import BaseDialog from './BaseDialog.vue';
import SyncPreviewPanel from './SyncPreviewPanel.vue';
// 整项目上传复用单任务面板：不传 taskId 即项目内全部任务，
// 预览、目的地和占用检查都走同一套逻辑。
defineProps<{ projectId: string }>();
const emit = defineEmits<{ close: [] }>();
</script>
<template>
  <BaseDialog
    :title="`上传整项目 · ${projectId}`"
    eyebrow="飞书阅读副本"
    width="900px"
    @close="emit('close')"
  >
    <p class="hint">
      本次范围是该项目的全部任务；先生成预览确认文件与材料缺口，再执行上传。上传在后台进行，进度可在「上传进度」中逐任务、逐文件查看。
    </p>
    <SyncPreviewPanel :project-id="projectId" />
  </BaseDialog>
</template>
<style scoped>
.hint {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.8;
  color: var(--muted);
}
</style>
