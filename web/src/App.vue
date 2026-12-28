<script setup lang="ts">
import { RouterView } from 'vue-router';
</script>

<template>
  <div class="min-h-screen bg-slate-50 text-slate-900">
    <header class="no-print border-b border-slate-200 bg-white">
      <div class="mx-auto flex max-w-5xl items-center gap-2 px-4 py-3">
        <router-link to="/" class="text-lg font-semibold tracking-tight">
          Edge<span class="text-sky-600">Pad</span>
        </router-link>
        <span class="text-xs text-slate-400">Cloudflare Serverless 协作文档</span>
      </div>
    </header>
    <main class="mx-auto max-w-5xl px-4 py-6">
      <RouterView />
    </main>
  </div>
</template>
