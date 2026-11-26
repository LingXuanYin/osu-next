// 339：内置皮肤的 taiko 打击音符改画 Argon 彩色贴图（`taiko-argon-don` / `taiko-argon-kat`，颜色烘在贴图里），精灵不再被 ruleset 的 tint 相乘：
// 读数 `tint` 是 0xffffff。大音符用同一张贴图放大，同样不 tint。
//
// 真实渲染器（`create()` → `render()` → 钩子 `__owTaikoEffects`）上的单测；读数是 Pixi 精灵的真实 tint，不是公式副本。
// 导入皮肤（39j 路径）不在这里测：它的音符圈仍是 `DON_TINT` / `KAT_TINT` 染色的旧贴图，见 39j 的 spec。
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { resetSettingsStoreForTest } from '../../settings/store.ts'
import type { TaikoEffectsHitReading, TaikoEffectsSnapshot } from './effectsHook.ts'
import { createRenderer, hitState, installBrowserStubs, rulesetOf } from './taikoRendererTestKit.mts'

const W = 1280
const H = 720
const S = 2000
/** 烘好颜色的贴图不 tint：精灵的 tint 是白（`0xffffff`）。 */
const NO_TINT = 0xffffff

function hitReading(snap: TaikoEffectsSnapshot, index: number): TaikoEffectsHitReading {
  const r = snap.hits.find((h) => h.key === `hit:${index}`)
  assert.ok(r, `应有 hit:${index} 的读数（现有 ${snap.hits.map((h) => h.key).join(',')}）`)
  return r
}

async function readNote(t: TestContext, overrides: Parameters<typeof hitState>[3]): Promise<TaikoEffectsHitReading> {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  const { readEffects } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  // 物件正在判定线上（未判定，还在活跃窗口内）。
  renderer.render(rulesetOf([hitState(S, 0, 0.1, overrides)]), S)
  return hitReading(readEffects(), 0)
}

test('339 内置 don（centre）：精灵是 Argon 彩色贴图，不 tint（tint = 0xffffff），贴图是 taiko-argon-don', async (t) => {
  const r = await readNote(t, { hitType: 'centre' })
  assert.equal(r.hitType, 'centre')
  assert.equal(r.tint, NO_TINT, `内置 don 应不 tint，实际 0x${r.tint.toString(16)}`)
  assert.equal(r.texture, 'taiko-argon-don', `内置 don 应拿 taiko-argon-don 贴图，实际 ${r.texture}`)
})

test('339 内置 kat（rim）：精灵是 Argon 彩色贴图，不 tint（tint = 0xffffff），贴图是 taiko-argon-kat', async (t) => {
  const r = await readNote(t, { hitType: 'rim' })
  assert.equal(r.hitType, 'rim')
  assert.equal(r.tint, NO_TINT, `内置 kat 应不 tint，实际 0x${r.tint.toString(16)}`)
  assert.equal(r.texture, 'taiko-argon-kat', `内置 kat 应拿 taiko-argon-kat 贴图，实际 ${r.texture}`)
})

test('339 内置大音符（strong）：同一张贴图放大，同样不 tint；don / kat 的类型与贴图不变', async (t) => {
  const centre = await readNote(t, { hitType: 'centre', isStrong: true })
  assert.equal(centre.isStrong, true)
  assert.equal(centre.hitType, 'centre')
  assert.equal(centre.tint, NO_TINT, `内置大 don 应不 tint，实际 0x${centre.tint.toString(16)}`)
  assert.equal(centre.texture, 'taiko-argon-don', `内置大 don 应拿 taiko-argon-don 贴图，实际 ${centre.texture}`)
  const rim = await readNote(t, { hitType: 'rim', isStrong: true })
  assert.equal(rim.hitType, 'rim')
  assert.equal(rim.tint, NO_TINT, `内置大 kat 应不 tint，实际 0x${rim.tint.toString(16)}`)
  assert.equal(rim.texture, 'taiko-argon-kat', `内置大 kat 应拿 taiko-argon-kat 贴图，实际 ${rim.texture}`)
})
