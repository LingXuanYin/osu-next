import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { KvStore } from '../storage/kvStore.ts'
import { DEFAULT_MOD_PANEL_SETTINGS, loadModPanelSettings, setHotkeyStyle, setTextSearchStartsActive, type HotkeyStyle } from './panelSettings.ts'

function fakeStore(): KvStore<HotkeyStyle | boolean> {
  const map = new Map<string, HotkeyStyle | boolean>()
  return {
    get: async (key) => map.get(key),
    set: async (key, value) => void map.set(key, value),
    del: async (key) => void map.delete(key),
    keys: async () => [...map.keys()],
    values: async () => [...map.values()],
  }
}

test('未写入任何设置时回退到官方默认值（Sequential + 搜索框默认展开）', async () => {
  const store = fakeStore()
  const settings = await loadModPanelSettings(store)
  assert.deepEqual(settings, DEFAULT_MOD_PANEL_SETTINGS)
})

test('setHotkeyStyle 落盘后 load 能读回', async () => {
  const store = fakeStore()
  await setHotkeyStyle(store, 'classic')
  const settings = await loadModPanelSettings(store)
  assert.equal(settings.hotkeyStyle, 'classic')
})

test('setTextSearchStartsActive 落盘后 load 能读回', async () => {
  const store = fakeStore()
  await setTextSearchStartsActive(store, false)
  const settings = await loadModPanelSettings(store)
  assert.equal(settings.textSearchStartsActive, false)
})

test('两项设置互不干扰', async () => {
  const store = fakeStore()
  await setHotkeyStyle(store, 'classic')
  await setTextSearchStartsActive(store, false)
  const settings = await loadModPanelSettings(store)
  assert.deepEqual(settings, { hotkeyStyle: 'classic', textSearchStartsActive: false })
})
