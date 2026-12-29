<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { adminApi, type StatsResponse } from '../api';

const data = ref<StatsResponse | null>(null);
const loading = ref(false);
const error = ref('');

interface Row {
  label: string;
  used: string;
  quota: string;
  percent: number;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatCount(n: number): string {
  return n >= 10_000 ? n.toLocaleString('zh-CN') : String(n);
}

function rows(): Row[] {
  if (!data.value || !data.value.configured) return [];
  const { stats: s, quota: q } = data.value;
  return [
    {
      label: '请求（今日）',
      used: formatCount(s.requestsToday),
      quota: formatCount(q.requestsPerDay),
      percent: (s.requestsToday / q.requestsPerDay) * 100,
    },
    {
      label: 'D1 存储',
      used: formatBytes(s.d1StorageBytes),
      quota: formatBytes(q.d1StorageBytes),
      percent: (s.d1StorageBytes / q.d1StorageBytes) * 100,
    },
    {
      label: 'D1 行读（今日）',
      used: formatCount(s.d1RowsReadToday),
      quota: formatCount(q.d1RowsReadPerDay),
      percent: (s.d1RowsReadToday / q.d1RowsReadPerDay) * 100,
    },
    {
      label: 'D1 行写（今日）',
      used: formatCount(s.d1RowsWrittenToday),
      quota: formatCount(q.d1RowsWrittenPerDay),
      percent: (s.d1RowsWrittenToday / q.d1RowsWrittenPerDay) * 100,
    },
    {
      label: 'R2 存储',
      used: formatBytes(s.r2StorageBytes),
      quota: formatBytes(q.r2StorageBytes),
      percent: (s.r2StorageBytes / q.r2StorageBytes) * 100,
    },
    {
      label: 'R2 对象数',
      used: formatCount(s.r2ObjectCount),
      quota: '–',
      percent: 0,
    },
  ];
}

async function refresh() {
  loading.value = true;
  error.value = '';
  try {
    data.value = await adminApi.getStats();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

let timer: ReturnType<typeof setInterval> | undefined;

onMounted(() => {
  void refresh();
  timer = setInterval(() => void refresh(), 5 * 60 * 1000);
});

onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <div class="border-t border-slate-100 px-3 pt-3 pb-1 dark:border-slate-700">
    <div class="mb-2 flex items-center">
      <p class="text-xs font-semibold tracking-wide text-slate-400">用量统计（免费额度）</p>
      <button
        class="ml-auto rounded px-1 text-xs text-slate-400 hover:text-sky-600 disabled:opacity-40"
        title="刷新"
        :disabled="loading"
        @click="refresh"
      >
        {{ loading ? '…' : '⟳' }}
      </button>
    </div>

    <p v-if="error" class="text-xs text-red-600">{{ error }}</p>

    <div v-else-if="data && !data.configured" class="text-xs text-slate-400">
      <p class="mb-1">配置 Cloudflare API Token 后显示官方用量：</p>
      <p class="leading-5">
        ① Dashboard → API 令牌（权限：Account Analytics Read + D1 Read）<br />
        ② <code class="rounded bg-slate-100 px-1 dark:bg-slate-800">wrangler secret put CF_API_TOKEN</code>
      </p>
    </div>

    <ul v-else-if="data" class="space-y-2">
      <li v-for="row in rows()" :key="row.label">
        <div class="flex items-baseline justify-between text-xs">
          <span class="text-slate-500 dark:text-slate-400">{{ row.label }}</span>
          <span class="text-slate-600 dark:text-slate-300">{{ row.used }} / {{ row.quota }}</span>
        </div>
        <div v-if="row.percent > 0" class="mt-0.5 h-1 overflow-hidden rounded bg-slate-100 dark:bg-slate-800">
          <div
            class="h-full rounded"
            :class="row.percent >= 90 ? 'bg-red-500' : row.percent >= 70 ? 'bg-amber-500' : 'bg-sky-500'"
            :style="{ width: `${Math.min(100, row.percent)}%` }"
          ></div>
        </div>
      </li>
    </ul>
  </div>
</template>
