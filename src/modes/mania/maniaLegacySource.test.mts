import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDefaultManiaConfig } from '../../skin/ini/legacyManiaSkinDecoder.ts'
import { resolveManiaLegacySource } from './maniaLegacySource.ts'

// 期望值一律写成字面量，手算过程写在注释里。
// 来源判据：导入了 .osk 时是用户（LegacyBeatmapSkin.cs:21，谱面层不答 mania 配置）；
// 没导入、开关开着、谱面有 mania-key1 时是谱面，Version 2.7（ManiaLegacySkinTransformer.cs:76-80、DefaultLegacySkin.cs:50）；其余内置。

const USER_CONFIG = createDefaultManiaConfig(4)

test('导入了 .osk，谱面没有 mania-key1：来源是用户，配置是传进来的那份，不覆盖 Version', () => {
  // 手算：userConfig 非 null，直接是用户来源，谱面的 mania-key1 与开关都不看。
  const got = resolveManiaLegacySource({ keys: 4, userConfig: USER_CONFIG, userHasKeyTexture: true, beatmapHasKeyTexture: false, beatmapSkinEnabled: true })
  assert.equal(got.source, 'user')
  assert.equal(got.config, USER_CONFIG)
  assert.equal(got.versionOverride, null)
})

test('导入了 .osk，谱面也有 mania-key1：仍是用户来源', () => {
  // 手算：有用户配置就是用户，谱面有 mania-key1 也不改变来源。
  const got = resolveManiaLegacySource({ keys: 4, userConfig: USER_CONFIG, userHasKeyTexture: true, beatmapHasKeyTexture: true, beatmapSkinEnabled: true })
  assert.equal(got.source, 'user')
  assert.equal(got.config, USER_CONFIG)
  assert.equal(got.versionOverride, null)
})

test('没导入 .osk，开关开着，谱面有 mania-key1：来源是谱面，配置是 4 键默认配置，Version 2.7', () => {
  // 手算：userConfig 为 null，谱面有 mania-key1 且开关开着 → 谱面来源。
  // 配置取 createDefaultManiaConfig(4)：keys 为 4，columnWidth 为 4 个 48，hitPosition 为 124.8。
  const got = resolveManiaLegacySource({ keys: 4, userConfig: null, userHasKeyTexture: true, beatmapHasKeyTexture: true, beatmapSkinEnabled: true })
  assert.equal(got.source, 'beatmap')
  assert.equal(got.versionOverride, 2.7)
  assert.ok(got.config !== null)
  assert.equal(got.config.keys, 4)
  assert.deepEqual(got.config.columnWidth, [48, 48, 48, 48])
  // 手算：(480 − 402) × 1.6 = 78 × 1.6 = 124.8（浮点只要求到 1e-9）。
  assert.ok(Math.abs(got.config.hitPosition - 124.8) < 1e-9, `hitPosition ${got.config.hitPosition}`)
})

test('没导入 .osk，开关关掉，谱面有 mania-key1：内置，不启用谱面来源', () => {
  // 手算：开关关掉，谱面来源不成立，落到内置。
  const got = resolveManiaLegacySource({ keys: 4, userConfig: null, userHasKeyTexture: true, beatmapHasKeyTexture: true, beatmapSkinEnabled: false })
  assert.equal(got.source, 'builtin')
  assert.equal(got.config, null)
  assert.equal(got.versionOverride, null)
})

test('没导入 .osk，开关开着，谱面没有 mania-key1：内置（票面裁定 1 的偏离：保持内置）', () => {
  // 手算：谱面没有 mania-key1，不满足谱面来源，落到内置。官方此时由 classic 层答出整套，本仓保持内置。
  const got = resolveManiaLegacySource({ keys: 4, userConfig: null, userHasKeyTexture: true, beatmapHasKeyTexture: false, beatmapSkinEnabled: true })
  assert.equal(got.source, 'builtin')
  assert.equal(got.config, null)
  assert.equal(got.versionOverride, null)
})

test('谱面来源的配置随键数变：7 键时 columnWidth 为 7 个 48，Version 仍为 2.7', () => {
  // 手算：createDefaultManiaConfig(7) 的 columnWidth 长度为 7，每个为 48。
  const got = resolveManiaLegacySource({ keys: 7, userConfig: null, userHasKeyTexture: true, beatmapHasKeyTexture: true, beatmapSkinEnabled: true })
  assert.equal(got.source, 'beatmap')
  assert.equal(got.config?.keys, 7)
  assert.equal(got.config?.columnWidth.length, 7)
  assert.equal(got.versionOverride, 2.7)
})

// 旧版舞台组件的门（`components`）：官方 `ManiaLegacySkinTransformer.cs:142-143` 的 `isLegacySkin && hasKeyTexture`。
// 用户来源的门是 `userHasKeyTexture`（用户层的 hasKeyTexture，`:76-80`：声明了 KeyImage0 看它，没声明看 mania-key1）；
// 谱面来源本身就是由「谱面层有 mania-key1」成立的，门恒为真；内置恒为假。
test('用户来源的门看用户层的 hasKeyTexture：为真启用，为假不启用（已知偏离：本仓保持逐元素回落）', () => {
  const on = resolveManiaLegacySource({ keys: 4, userConfig: USER_CONFIG, userHasKeyTexture: true, beatmapHasKeyTexture: false, beatmapSkinEnabled: true })
  assert.equal(on.source, 'user')
  assert.equal(on.components, true)
  const off = resolveManiaLegacySource({ keys: 4, userConfig: USER_CONFIG, userHasKeyTexture: false, beatmapHasKeyTexture: true, beatmapSkinEnabled: true })
  // 来源仍是用户（配置、逐元素回落都照旧），只是整套旧版舞台组件不启用；谱面有 mania-key1 也不改变（用户层优先）。
  assert.equal(off.source, 'user')
  assert.equal(off.config, USER_CONFIG)
  assert.equal(off.components, false)
})

test('谱面来源的门恒为真，内置的门恒为假', () => {
  const beatmap = resolveManiaLegacySource({ keys: 4, userConfig: null, userHasKeyTexture: false, beatmapHasKeyTexture: true, beatmapSkinEnabled: true })
  assert.equal(beatmap.source, 'beatmap')
  assert.equal(beatmap.components, true)
  const builtin = resolveManiaLegacySource({ keys: 4, userConfig: null, userHasKeyTexture: false, beatmapHasKeyTexture: false, beatmapSkinEnabled: true })
  assert.equal(builtin.source, 'builtin')
  assert.equal(builtin.components, false)
})
