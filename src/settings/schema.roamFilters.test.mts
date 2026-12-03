// #87：漫游过滤条件是设置单例里的一个对象键（不拆成数值键：数值键要求官方精度，这里没有官方对应物）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SCHEMA } from './schema.ts'
import { bindPersistence, getSetting, resetSettingsStoreForTest, setSetting } from './store.ts'
import { DEFAULT_ROAM_FILTERS, sanitizeRoamFilters } from '../roam/types.ts'

test('roamFilters：缺省是漫游引擎的缺省对象，单例桥接、不在 tracked 白名单', () => {
  assert.equal(SETTINGS_SCHEMA.roamFilters.default, DEFAULT_ROAM_FILTERS)
  assert.equal(SETTINGS_SCHEMA.roamFilters.bridge, 'singleton')
  assert.equal(SETTINGS_SCHEMA.roamFilters.tracked, false)
  resetSettingsStoreForTest()
  assert.equal(getSetting(SETTINGS_SCHEMA.roamFilters), DEFAULT_ROAM_FILTERS)
})

test('roamFilters：持久化写回去、读回来；读回来的坏值由 sanitizeRoamFilters 兜住', async () => {
  resetSettingsStoreForTest()
  const stored = new Map<string, unknown>([[SETTINGS_SCHEMA.roamFilters.key, { mode: 'mania', maniaKeys: 99, exploration: 5 }]])
  const timers: (() => void)[] = []
  await bindPersistence(
    { get: async (k) => stored.get(k), set: async (k, v) => void stored.set(k, v) },
    { schedule: (run) => (timers.push(run), { cancel() {} }), subscribePageHide: () => () => {} },
  )
  const raw = getSetting(SETTINGS_SCHEMA.roamFilters)
  const clean = sanitizeRoamFilters(raw)
  assert.equal(clean.mode, 'mania')
  assert.equal(clean.maniaKeys, null)
  assert.equal(clean.exploration, 1)
  setSetting(SETTINGS_SCHEMA.roamFilters, { ...clean, listSize: 9 })
  for (const run of timers) run()
  await Promise.resolve()
  assert.equal((stored.get(SETTINGS_SCHEMA.roamFilters.key) as { listSize: number }).listSize, 9)
})
