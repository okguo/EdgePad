<script setup lang="ts">
import { ref } from 'vue';
import { RouterView } from 'vue-router';

// 主题初始值由 index.html 内联脚本预置在 <html class> 上
const theme = ref<'light' | 'dark'>(
  document.documentElement.classList.contains('dark') ? 'dark' : 'light',
);

function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark';
  document.documentElement.classList.toggle('dark', theme.value === 'dark');
  localStorage.setItem('edgepad.theme', theme.value);
}
</script>

<template>
  <div class="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
    <header class="no-print border-b border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      <div class="mx-auto flex max-w-5xl items-center gap-2 px-4 py-3">
        <router-link to="/" class="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <img src="/favicon.svg" alt="EdgePad" class="h-6 w-6" />
          <span>Edge<span class="text-sky-600 dark:text-sky-400">Pad</span></span>
        </router-link>
        <span class="text-xs text-slate-400">Cloudflare Serverless 协作文档</span>
        <button
          class="ml-auto rounded-md px-2 py-1 text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
          :title="theme === 'dark' ? '切换为亮色模式' : '切换为暗色模式'"
          @click="toggleTheme"
        >
          {{ theme === 'dark' ? '☀️' : '🌙' }}
        </button>
      </div>
    </header>
    <main class="mx-auto max-w-5xl px-4 py-6">
      <RouterView />
    </main>
  </div>
</template>
