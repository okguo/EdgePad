<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const props = defineProps<{ docId: string; token: string; password?: string }>();

const canvas = ref<HTMLCanvasElement>();
const loading = ref(true);
const rendering = ref(false);
const error = ref('');
const pageNum = ref(1);
const numPages = ref(0);
const zoom = ref(1);
const liveScale = ref(1);

const fileUrl = computed(() => {
  const base = `/api/public/files/${props.docId}?token=${encodeURIComponent(props.token)}`;
  return props.password ? `${base}&password=${encodeURIComponent(props.password)}` : base;
});

let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
let renderSeq = 0;

async function renderPage() {
  if (!pdfDoc || !canvas.value) return;
  const seq = ++renderSeq;
  rendering.value = true;
  try {
    const page = await pdfDoc.getPage(pageNum.value);
    const viewport = page.getViewport({ scale: 1.5 * zoom.value });
    const el = canvas.value;
    el.width = viewport.width;
    el.height = viewport.height;
    await page.render({ canvasContext: el.getContext('2d')!, viewport }).promise;
  } catch (e) {
    if (seq === renderSeq) error.value = e instanceof Error ? e.message : '渲染失败';
  } finally {
    if (seq === renderSeq) rendering.value = false;
  }
}

function goToPage(n: number) {
  if (n < 1 || n > numPages.value || n === pageNum.value) return;
  pageNum.value = n;
  void renderPage();
}

function setZoom(z: number) {
  const next = Math.min(4, Math.max(0.5, z));
  if (next === zoom.value) return;
  zoom.value = next;
  void renderPage();
}

// ---------- 双指缩放（手势中用 CSS transform 过渡，结束时按新 zoom 重渲染） ----------
const pointers = new Map<number, { x: number; y: number }>();
let pinchStartDist = 0;
let pinchStartZoom = 1;

function distance(): number {
  const [a, b] = [...pointers.values()];
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function onPointerDown(e: PointerEvent) {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    pinchStartDist = distance();
    pinchStartZoom = zoom.value;
  }
}

function onPointerMove(e: PointerEvent) {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2 && pinchStartDist > 0) {
    const target = Math.min(4, Math.max(0.5, (pinchStartZoom * distance()) / pinchStartDist));
    liveScale.value = target / zoom.value;
  }
}

function onPointerEnd(e: PointerEvent) {
  if (pointers.size === 2 && liveScale.value !== 1) {
    setZoom(zoom.value * liveScale.value);
  }
  pointers.delete(e.pointerId);
  if (pointers.size < 2) {
    pinchStartDist = 0;
    liveScale.value = 1;
  }
}

onMounted(async () => {
  try {
    const res = await fetch(fileUrl.value);
    if (!res.ok) throw new Error(res.status === 403 ? '链接无效或已过期' : `加载失败（HTTP ${res.status}）`);
    const data = await res.arrayBuffer();
    pdfDoc = await pdfjsLib.getDocument({ data }).promise;
    numPages.value = pdfDoc.numPages;
    await renderPage();
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'PDF 加载失败';
  } finally {
    loading.value = false;
  }
});

onBeforeUnmount(() => {
  void pdfDoc?.destroy();
});
</script>

<template>
  <div class="rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
    <div class="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2 text-sm dark:border-slate-700">
      <span class="text-xs text-slate-400">PDF 预览</span>
      <div class="ml-auto flex items-center gap-1">
        <button class="rounded px-2 py-1 text-xs hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800" :disabled="pageNum <= 1" @click="goToPage(pageNum - 1)">上一页</button>
        <span class="px-1 text-xs text-slate-500">{{ pageNum }} / {{ numPages || '–' }}</span>
        <button class="rounded px-2 py-1 text-xs hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800" :disabled="pageNum >= numPages" @click="goToPage(pageNum + 1)">下一页</button>
        <span class="mx-1 h-4 w-px bg-slate-200"></span>
        <button class="rounded px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800" title="缩小" @click="setZoom(zoom - 0.25)">−</button>
        <span class="w-10 text-center text-xs text-slate-500">{{ Math.round(zoom * 100) }}%</span>
        <button class="rounded px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800" title="放大" @click="setZoom(zoom + 0.25)">+</button>
        <span class="mx-1 h-4 w-px bg-slate-200"></span>
        <a
          :href="`${fileUrl}&download=1`"
          class="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          下载原文件
        </a>
      </div>
    </div>

    <p v-if="loading" class="py-16 text-center text-sm text-slate-400">加载中…</p>
    <p v-else-if="error" class="py-16 text-center text-sm text-red-600">{{ error }}</p>

    <div
      v-show="!loading && !error"
      class="max-h-[75vh] overflow-auto bg-slate-100 p-4 text-center dark:bg-slate-800"
      style="touch-action: pan-x pan-y"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerEnd"
      @pointercancel="onPointerEnd"
    >
      <canvas
        ref="canvas"
        class="inline-block bg-white shadow"
        :class="{ 'opacity-60': rendering }"
        :style="{ transform: `scale(${liveScale})`, transformOrigin: 'top center' }"
      ></canvas>
    </div>
  </div>
</template>
