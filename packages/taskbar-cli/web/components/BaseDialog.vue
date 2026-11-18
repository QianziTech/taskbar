<script lang="ts">
// 每个实例一个稳定 id，供 aria-labelledby 引用；用自增计数避免 useId 的版本依赖。
let nextId = 0;
</script>
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';

// 弹窗外壳：遮罩、标题栏、关闭、Esc、页面滚动锁与底部操作区。
// 只负责"框"，内容样式留在各弹窗自己的 scoped 样式里。
const props = withDefaults(
  defineProps<{ title: string; eyebrow?: string; width?: string }>(),
  { eyebrow: '', width: '760px' },
);
const emit = defineEmits<{ close: [] }>();

const id = `dialog-title-${++nextId}`;
const box = ref<HTMLElement>();
let previousOverflow = '';

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close');
}

onMounted(() => {
  previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', onKey);
  // 键盘用户打开弹窗后能直接操作，不必先 Tab 穿过侧栏。
  box.value?.focus();
});
onUnmounted(() => {
  document.body.style.overflow = previousOverflow;
  document.removeEventListener('keydown', onKey);
});
</script>
<template>
  <div class="backdrop" role="presentation" @click.self="emit('close')">
    <div
      ref="box"
      class="dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="id"
      :style="{ width: `min(${props.width}, 100%)` }"
      tabindex="-1"
    >
      <header>
        <div>
          <div v-if="props.eyebrow" class="eyebrow">{{ props.eyebrow }}</div>
          <h2 :id="id">{{ props.title }}</h2>
        </div>
        <button class="close" aria-label="关闭" @click="emit('close')">
          ✕
        </button>
      </header>
      <slot />
      <footer v-if="$slots.footer">
        <slot name="footer" />
      </footer>
    </div>
  </div>
</template>
<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 30;
  background: rgb(32 55 68 / 42%);
  display: grid;
  place-items: center;
  padding: 24px;
}
.dialog {
  background: white;
  border-radius: 10px;
  max-height: calc(100vh - 48px);
  overflow: auto;
  padding: 22px 24px 18px;
  box-shadow: 0 18px 60px #16232b40;
}
.dialog:focus {
  outline: none;
}
header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
header h2 {
  font-size: 18px;
  margin-top: 4px;
}
.eyebrow {
  font-size: 11px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}
.close {
  border: 0;
  background: none;
  font-size: 16px;
  cursor: pointer;
  color: var(--muted);
}
footer {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}
@media (max-width: 760px) {
  .backdrop {
    padding: 12px;
  }
}
</style>
