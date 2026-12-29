<script setup lang="ts">
defineProps<{ open: boolean }>();

const emit = defineEmits<{
  refresh: [];
  copy: [];
  close: [];
}>();
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4"
    @click.self="emit('close')"
  >
    <div class="w-full max-w-sm rounded-lg bg-white p-5 shadow-xl dark:bg-slate-900">
      <h2 class="mb-2 text-base font-semibold text-slate-900 dark:text-slate-100">保存冲突</h2>
      <p class="mb-4 text-sm text-slate-600 dark:text-slate-300">
        这篇文档已被其他人（或另一窗口）修改。请选择如何处理你的本地修改：
      </p>
      <div class="flex flex-col gap-2">
        <button
          class="rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-700"
          @click="emit('refresh')"
        >
          刷新拉取最新（放弃本地未保存修改）
        </button>
        <button
          class="rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
          @click="emit('copy')"
        >
          另存为副本（保留我的修改到新文档）
        </button>
        <button class="rounded-md px-3 py-2 text-sm text-slate-400 hover:bg-slate-100" @click="emit('close')">
          暂不处理
        </button>
      </div>
    </div>
  </div>
</template>
