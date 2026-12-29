<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { renderAsync } from 'docx-preview';

const props = defineProps<{ docId: string; token: string; password?: string }>();

const container = ref<HTMLElement>();
const loading = ref(true);
const error = ref('');

const fileUrl = computed(() => {
  const base = `/api/public/files/${props.docId}?token=${encodeURIComponent(props.token)}`;
  return props.password ? `${base}&password=${encodeURIComponent(props.password)}` : base;
});

onMounted(async () => {
  try {
    const res = await fetch(fileUrl.value);
    if (!res.ok) throw new Error(res.status === 403 ? '链接无效或已过期' : `加载失败（HTTP ${res.status}）`);
    const buffer = await res.arrayBuffer();
    await renderAsync(buffer, container.value!, undefined, {
      // 渲染段落/表格/基础样式；忽略页眉页脚以保持阅读流
      ignoreWidth: false,
      experimental: false,
    });
  } catch (e) {
    error.value = e instanceof Error ? e.message : '文档渲染失败';
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
    <div class="flex items-center gap-2 border-b border-slate-200 px-4 py-2 dark:border-slate-700">
      <span class="text-xs text-slate-400">Word 预览</span>
      <a
        :href="`${fileUrl}&download=1`"
        class="ml-auto rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
      >
        下载原文件
      </a>
    </div>
    <p v-if="loading" class="py-16 text-center text-sm text-slate-400">渲染中…</p>
    <p v-else-if="error" class="py-16 text-center text-sm text-red-600">{{ error }}</p>
    <div v-show="!loading && !error" ref="container" class="docx-container overflow-x-auto p-4"></div>
  </div>
</template>

<style scoped>
/* docx-preview 生成的内容宽度随容器，保证移动端可横向滚动阅读 */
.docx-container :deep(.docx-wrapper) {
  background: transparent;
  padding: 0;
}
.docx-container :deep(.docx-wrapper > section.docx) {
  margin: 0 auto;
  box-shadow: none;
}
</style>
