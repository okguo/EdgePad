import { createRouter, createWebHistory } from 'vue-router';

const DocListView = () => import('./views/DocListView.vue');
const EditorView = () => import('./views/EditorView.vue');

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: DocListView },
    { path: '/doc/:id', name: 'doc', component: EditorView },
  ],
});
