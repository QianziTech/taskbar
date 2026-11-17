<script setup lang="ts">
import { ref, watch } from 'vue';
import { api } from '../api/client';
import type { FeishuSettings } from '../api/types';
import { useOpenDestination, useOpenSettings } from '../utils/navigation';
const props = defineProps<{ projectId: string }>();
const settings = ref<FeishuSettings>();
const error = ref('');
const openSettings = useOpenSettings();
const openDestination = useOpenDestination();
watch(
  () => props.projectId,
  async (id) => {
    error.value = '';
    try {
      const result = await api.feishu(id);
      if (id !== props.projectId) return;
      settings.value = result;
    } catch (reason) {
      error.value = String(reason);
    }
  },
  { immediate: true },
);
</script>
<template>
  <!-- 只反映状态：凭据在全局配置，本项目目的地用弹窗，避免入口再藏进任务详情。 -->
  <div class="connection">
    <div class="line">
      <strong>飞书目的地</strong>
      <span :class="settings?.config?.enabled ? 'ok' : 'muted'">
        {{
          settings?.config
            ? settings.config.enabled
              ? '已启用'
              : '已配置未启用'
            : '未配置'
        }}
      </span>
      <button class="link" @click="openDestination(projectId)">
        配置本项目 →
      </button>
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="settings?.config" class="muted small">
      {{ settings.config.appToken }} / {{ settings.config.tableId }} · 已映射
      {{ Object.keys(settings.config.fieldIds).length }} 个字段 ·
      {{
        settings.identity.kind === 'user'
          ? `用户身份（${settings.identity.user?.name ?? settings.identity.user?.openId ?? '未授权'}）`
          : '应用身份'
      }}
    </p>
    <p v-else class="muted small">
      粘贴多维表格与文件夹链接即可完成配置；凭据在
      <button class="inline-link" @click="openSettings">全局配置</button>
      里填写。
    </p>
  </div>
</template>
<style scoped>
.connection {
  margin: 16px 0;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 12px 14px;
}
.line {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.ok {
  color: #2f6b46;
  font-size: 12px;
}
.muted {
  color: var(--muted);
  font-size: 12px;
}
.link {
  margin-left: auto;
  background: none;
  border: 0;
  color: var(--accent);
  cursor: pointer;
  font-size: 12px;
  padding: 0;
}
.inline-link {
  background: none;
  border: 0;
  color: var(--accent);
  cursor: pointer;
  font-size: inherit;
  padding: 0;
}
</style>
