// 32e 号追加票的源码形状守卫：`KeybindsPanel.svelte` 里写进设置单例的三处状态必须是 `$state.raw`。
//
// 为什么要守：`$state` 会深代理数组与对象。代理经 `{ ...overrides, [key]: slots }` 或 `[...slots]` 流进
// `setSetting()`，`bindPersistence()` 落盘时 IndexedDB 做结构化克隆，代理不可克隆（DataCloneError），改键只在内存里生效。
// 机制与探针证据见票 `.scratch/rebuild/issues/32e-keybind-override-clone-error.md`。
//
// 为什么只做源码形状：Svelte 组件挂载需要浏览器，`node --test` 下没有运行时。行为层的回归由
// `tests/32e-keybind-override-persist.spec.ts` 端到端负责；这里只拦「有人把这三处改回 `$state`」这一种回退，
// 与 `noBareStringKeys.test.mts` 的机械核对是同一类手段。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const panelSource = readFileSync(fileURLToPath(new URL('./KeybindsPanel.svelte', import.meta.url)), 'utf8')

// 两份覆盖表（整个值交给 `setSetting()`）与冲突弹窗（其中的 `newSlot` 原样写进覆盖表）。
const MUST_BE_RAW = ['let rulesetOverrides = $state.raw<', 'let globalOverrides = $state.raw<', 'let conflictDialog = $state.raw<']

test('KeybindsPanel：写入设置单例的三处状态声明为 $state.raw，不是深代理 $state', () => {
  const missing = MUST_BE_RAW.filter((prefix) => !panelSource.includes(prefix))
  assert.deepEqual(missing, [], '以下声明必须是 $state.raw：改回 $state 会让深代理流进 IndexedDB 写入（票 32e）')
})
