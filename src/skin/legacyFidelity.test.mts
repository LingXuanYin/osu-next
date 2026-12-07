// #198：导入的旧版皮肤「对齐 lazer / 对齐 stable」开关。接缝：`createLegacyFidelity`（注入皮肤来源）与生产单例（接 `currentSkin`）。
// 所有者裁定：缺省 stable；改了立即生效并持久化（设置单例）；只对导入的 `.osk` 起作用，内置皮肤下恒为 false。

import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { get } from 'svelte/store'
import { SETTINGS_SCHEMA, TRACKED_SETTING_KEYS } from '../settings/schema.ts'
import { getSetting, resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import { LegacySkinLayer } from './import/LegacySkinLayer.ts'
import { applyImportedSkin, clearImportedSkin } from './currentSkin.ts'
import {
  activeStableLegacyLayer,
  createLegacyFidelity,
  isStableLegacyActive,
  legacySkinFidelity,
  readStoredFidelity,
  setLegacySkinFidelity,
  stableLegacyActive,
} from './legacyFidelity.ts'

beforeEach(() => {
  resetSettingsStoreForTest()
  clearImportedSkin()
})

function layer(): LegacySkinLayer {
  return new LegacySkinLayer({ files: new Map([['skin.ini', new Uint8Array()]]), ini: null, comboColours: null })
}

/** 可手动换皮肤的假来源。 */
function fakeSource(initial: LegacySkinLayer | null) {
  let current = initial
  const listeners = new Set<() => void>()
  return {
    source: {
      userLegacyLayer: () => current,
      onSkinChanged(listener: () => void) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    swap(next: LegacySkinLayer | null) {
      current = next
      for (const l of listeners) l()
    },
    listenerCount: () => listeners.size,
  }
}

test('设置项：缺省 stable，不弹 OSD，单例桥接', () => {
  const def = SETTINGS_SCHEMA.legacySkinFidelity
  assert.equal(def.default, 'stable')
  assert.equal(def.bridge, 'singleton')
  assert.equal(def.tracked, false)
  assert.ok(!TRACKED_SETTING_KEYS.some((k) => k === def.key))
  assert.equal(get(legacySkinFidelity), 'stable')
})

test('readStoredFidelity：两个合法值原样返回，其余按缺省 stable', () => {
  assert.equal(readStoredFidelity('lazer'), 'lazer')
  assert.equal(readStoredFidelity('stable'), 'stable')
  for (const bad of [undefined, null, '', 'Lazer', 'STABLE', 0, true, {}]) assert.equal(readStoredFidelity(bad), 'stable')
})

test('setLegacySkinFidelity 写进设置单例（持久化走设置桥），订阅者立即看到新值', () => {
  const seen: string[] = []
  const unsub = legacySkinFidelity.subscribe((v) => seen.push(v))
  setLegacySkinFidelity('lazer')
  assert.equal(getSetting(SETTINGS_SCHEMA.legacySkinFidelity), 'lazer')
  setLegacySkinFidelity('stable')
  unsub()
  assert.deepEqual(seen, ['stable', 'lazer', 'stable'])
})

test('导入的旧皮肤 + 缺省 stable：stableLegacyActive 为 true，切 lazer 后同步变 false，切回又是 true', () => {
  const l = layer()
  const f = fakeSource(l)
  const fid = createLegacyFidelity(f.source)
  const seen: boolean[] = []
  const unsub = fid.stableLegacyActive.subscribe((v) => seen.push(v))
  assert.equal(fid.isStableLegacyActive(), true)
  assert.equal(fid.activeStableLegacyLayer(), l)
  setLegacySkinFidelity('lazer')
  assert.equal(fid.isStableLegacyActive(), false)
  assert.equal(fid.activeStableLegacyLayer(), null)
  setLegacySkinFidelity('stable')
  assert.equal(fid.isStableLegacyActive(), true)
  unsub()
  assert.deepEqual(seen, [true, false, true])
  assert.equal(f.listenerCount(), 0, '最后一个订阅者退订后不再挂着皮肤监听')
})

test('内置皮肤下恒为 false（两种设置都是）', () => {
  const f = fakeSource(null)
  const fid = createLegacyFidelity(f.source)
  const seen: boolean[] = []
  const unsub = fid.stableLegacyActive.subscribe((v) => seen.push(v))
  for (const mode of ['stable', 'lazer', 'stable'] as const) {
    setLegacySkinFidelity(mode)
    assert.equal(fid.isStableLegacyActive(), false, mode)
    assert.equal(fid.activeStableLegacyLayer(), null, mode)
  }
  unsub()
  assert.deepEqual(seen, [false])
})

test('换皮肤即时生效：内置 → 导入 → 内置', () => {
  const f = fakeSource(null)
  const fid = createLegacyFidelity(f.source)
  const seen: boolean[] = []
  const unsub = fid.stableLegacyActive.subscribe((v) => seen.push(v))
  f.swap(layer())
  assert.equal(fid.isStableLegacyActive(), true)
  f.swap(null)
  assert.equal(fid.isStableLegacyActive(), false)
  unsub()
  assert.deepEqual(seen, [false, true, false])
})

test('设置里存了非法值时按 stable 算', () => {
  const fid = createLegacyFidelity(fakeSource(layer()).source)
  setSetting(SETTINGS_SCHEMA.legacySkinFidelity, 'bogus' as unknown as 'stable')
  assert.equal(get(legacySkinFidelity), 'stable')
  assert.equal(fid.isStableLegacyActive(), true)
})

test('生产单例接的是 currentSkin 的玩家层：导入后为 true，清掉回内置为 false', async () => {
  const seen: boolean[] = []
  const unsub = stableLegacyActive.subscribe((v) => seen.push(v))
  assert.equal(isStableLegacyActive(), false)
  const l = layer()
  await applyImportedSkin(l, 'Fixture')
  assert.equal(isStableLegacyActive(), true)
  assert.equal(activeStableLegacyLayer(), l)
  setLegacySkinFidelity('lazer')
  assert.equal(isStableLegacyActive(), false)
  setLegacySkinFidelity('stable')
  clearImportedSkin()
  assert.equal(isStableLegacyActive(), false)
  unsub()
  assert.deepEqual(seen, [false, true, false, true, false])
})
