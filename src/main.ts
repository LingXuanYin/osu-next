import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import { bindPersistence } from './settings/store.ts'
import { createIdbStore } from './storage/kvStore.ts'

// 设置的持久化桥接：32 号票交付了 `bindPersistence()`，但在 2026-09-13 之前**从来没人调用过**——
// 所有设置（包括改键）刷新页面即丢，改键端到端能过只是因为它经测试写钩子绕开了持久化。
//
// **先灌入、再挂载**：`bindPersistence` 先把 IndexedDB 里已存的值读进设置单例，再订阅后续变更写回。
// 若先挂载，组件第一次读到的是编译期默认值，只有订阅了变更的地方才会跟上，一次性读取的地方会
// 永远停在默认值上。不用顶层 `await`——Vite 默认构建目标不支持；读失败（隐私模式、配额满）时
// 照样挂载，设置退回默认值，不能因为存储不可用就白屏。
void bindPersistence(createIdbStore<unknown>('settings', 'kv'))
  .catch((err: unknown) => {
    console.warn('设置持久化不可用，本次会话使用默认设置：', err)
  })
  .finally(() => {
    mount(App, { target: document.getElementById('app')! })
  })
