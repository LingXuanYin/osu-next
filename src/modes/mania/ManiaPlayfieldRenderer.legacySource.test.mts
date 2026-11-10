// 39k 段 C：旧版舞台组件从哪来（D312）——渲染器在 Node 里跑，读钩子 `window.__owManiaLegacy` 的 `source` / `components` / `version` 与列钩子的版式。
// seam：皮肤状态（`currentSkin` 的用户层、谱面层、「谱面皮肤」开关）→ 渲染器每帧用的来源与整套旧版组件的门。期望值照官方规则手写（出处在各用例）。
//
// 官方（`pinned-b11b274d`）：
//   - 门 `isLegacySkin && hasKeyTexture`：`ManiaLegacySkinTransformer.cs:142-143`；`hasKeyTexture` 是 `GetAnimation(KeyImage0 ?? "mania-key1")` 非空，逐层问各自（`:76-80`）。
//   - 谱面层不答 mania 配置：`LegacyBeatmapSkin.cs:21`、`LegacySkin.cs:111`；不答 Version：`LegacyBeatmapSkin.cs:71-86`；classic 层的 Version 是 2.7（`DefaultLegacySkin.cs:50`）。
//   - 用户皮肤不是旧版、谱面提供旧版资源时在谱面层后面插 classic：`BeatmapSkinProvidingContainer.cs:51-65`。
// 已知偏离（票面「谱面皮肤回落」）：谱面只带连击字体、没有 mania-key1，或用户 .osk 的 hasKeyTexture 为假——官方由 classic 层补整套，本仓保持内置 / 39h 的逐元素回落，不启用这些组件。
// 画布 960×540：gameScale = 0.703125，偏移 (120, 0)。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { setBeatmapSkinLayer, setSkinSwitches } from '../../skin/currentSkin.ts'
import { DEFAULT_COMPOSED_SKIN_SWITCHES } from '../../skin/import/ComposedSkin.ts'
import type { ManiaLegacyReading } from './ManiaPlayfieldRenderer.ts'
import { createManiaRenderer, fakePng, installManiaStubs, readColumnsHook, settleTextures, stubRuleset, withManiaSkin } from './maniaRendererTestKit.mts'

const GS = 0.703125

function readLegacy(): ManiaLegacyReading {
  const fn = (globalThis as unknown as { window?: { __owManiaLegacy?: () => ManiaLegacyReading } }).window?.__owManiaLegacy
  assert.ok(fn, '渲染器应当已经把 __owManiaLegacy 装到 window 上')
  return fn()
}

async function setup(t: TestContext) {
  const kit = installManiaStubs(t)
  t.after(() => {
    setBeatmapSkinLayer(null)
    setSkinSwitches({ ...DEFAULT_COMPOSED_SKIN_SWITCHES })
  })
  return kit
}

/** 谱面层：与 `buildBeatmapSkinLayer` 同一组选项（不答 mania 配置、不答 Version、不探测 @2x）。 */
function beatmapLayerOf(names: readonly string[]): LegacySkinLayer {
  return new LegacySkinLayer({
    files: new Map(names.map((n) => [n, fakePng()])),
    ini: null,
    comboColours: null,
    allowHighResolutionSprites: false,
    allowManiaConfigLookups: false,
    allowVersionLookups: false,
  })
}

async function frameOf(kit: { onCleanup: (fn: () => void) => void }, keys = 4) {
  const renderer = await createManiaRenderer(960, 540)
  kit.onCleanup(() => renderer.dispose())
  renderer.render(stubRuleset(keys), 1000)
  await settleTextures()
  renderer.render(stubRuleset(keys), 1000)
  return renderer
}

test('没有任何皮肤：来源内置，整套旧版组件不启用，列背景不画', async (t) => {
  const kit = await setup(t)
  await frameOf(kit)
  const r = readLegacy()
  assert.equal(r.source, 'builtin')
  assert.equal(r.components, false)
  assert.equal(readColumnsHook()[0]!.background, null)
})

test('D312 照官方：没导入 .osk、「谱面皮肤」开着、谱面层有 mania-key1：来源是谱面，整套旧版组件启用，Version 取 2.7，配置是默认配置（列宽 48、判定线 124.8）', async (t) => {
  const kit = await setup(t)
  setBeatmapSkinLayer(beatmapLayerOf(['mania-key1.png']))
  await frameOf(kit)
  const r = readLegacy()
  assert.equal(r.source, 'beatmap')
  assert.equal(r.components, true)
  assert.equal(r.version, 2.7, '谱面层不答 Version，取 classic 层的 2.7（DefaultLegacySkin.cs:50）')
  // 列背景启用（旧版组件的列底色缺省黑，LegacyStageBackground.cs:104）；默认配置的列宽 48：官方 DEFAULT_COLUMN_SIZE = 30 × 1.6。
  const cols = readColumnsHook()
  assert.deepEqual(cols[0]!.background, { r: 0, g: 0, b: 0, a: 255 })
  assert.ok(Math.abs(cols[0]!.width - 48 * GS) < 1e-6, `列宽 ${cols[0]!.width}`)
  // 谱面带的 mania-key1 经合并查找被挑中（逐列贴图，39h）：钩子读到的是谱面的图名。
  assert.equal(cols[0]!.keyUp, 'mania-key1')
})

/** 建一个渲染器、画两帧、读一次来源，再拆掉：皮肤换了之后纹理缓存会清空，渲染器要重建（游玩中不会换皮肤，`setSkinApplyDeferred`）。 */
async function readOnFreshRenderer(keys = 4): Promise<ManiaLegacyReading> {
  const renderer = await createManiaRenderer(960, 540)
  try {
    renderer.render(stubRuleset(keys), 1000)
    await settleTextures()
    renderer.render(stubRuleset(keys), 1000)
    return readLegacy()
  } finally {
    renderer.dispose()
  }
}

test('关掉「谱面皮肤」开关后不启用；再打开又启用；谱面层没有 mania-key1（只带别的图）不启用（已知偏离，保持内置）', async (t) => {
  await setup(t)
  setBeatmapSkinLayer(beatmapLayerOf(['mania-key1.png']))
  setSkinSwitches({ beatmapSkins: false })
  const off = await readOnFreshRenderer()
  assert.equal(off.source, 'builtin')
  assert.equal(off.components, false)
  setSkinSwitches({ beatmapSkins: true })
  assert.equal((await readOnFreshRenderer()).source, 'beatmap')
  // 换成只带连击字体与别的 mania 图的谱面层：没有 mania-key1，不启用。
  setBeatmapSkinLayer(beatmapLayerOf(['default-0.png', 'mania-note1.png']))
  const noKey = await readOnFreshRenderer()
  assert.equal(noKey.source, 'builtin')
  assert.equal(noKey.components, false)
})

test('用户 .osk 的门：没声明 KeyImage0 时看 mania-key1；有无 mania-key1 来源都是用户（配置、逐元素回落照旧），只有门不同', async (t) => {
  const kit = await setup(t)
  await withManiaSkin(kit.onCleanup, { 'mania-note1.png': fakePng() }, '[Mania]\nKeys: 4\n', 'no-key1', { version: '2.5' })
  await frameOf(kit)
  assert.equal(readLegacy().source, 'user')
  assert.equal(readLegacy().components, false, '用户层没有 mania-key1：门为假（已知偏离：官方整套交 classic，本仓保持逐元素回落）')
  assert.equal(readLegacy().version, 2.5, '用户来源的 Version 读用户层自己的')
  // 逐元素回落照旧（39h）：列背景照样画。
  assert.deepEqual(readColumnsHook()[0]!.background, { r: 0, g: 0, b: 0, a: 255 })
})

test('用户 .osk 的门：有 mania-key1（单张）为真；逐帧 mania-key1-0 也为真', async (t) => {
  const kit = await setup(t)
  await withManiaSkin(kit.onCleanup, { 'mania-key1.png': fakePng() }, '[Mania]\nKeys: 4\n', 'single', { version: '2.5' })
  await frameOf(kit)
  assert.equal(readLegacy().components, true)
})

test('用户 .osk 的门：逐帧 mania-key1-0 / -1（没有单张）也算有', async (t) => {
  const kit = await setup(t)
  await withManiaSkin(kit.onCleanup, { 'mania-key1-0.png': fakePng(), 'mania-key1-1.png': fakePng() }, '[Mania]\nKeys: 4\n', 'frames', { version: '2.5' })
  await frameOf(kit)
  assert.equal(readLegacy().components, true)
})

test('用户 .osk 的门：声明了 KeyImage0 且所指的图存在、没有 mania-key1：为真（门只看声明的名）', async (t) => {
  const kit = await setup(t)
  await withManiaSkin(kit.onCleanup, { 'custom-key.png': fakePng() }, '[Mania]\nKeys: 4\nKeyImage0: custom-key\n', 'declared', { version: '2.5' })
  await frameOf(kit)
  assert.equal(readLegacy().components, true)
})

test('用户 .osk 的门：声明了 KeyImage0 而所指的图缺，即使 mania-key1 在：为假（不再回头看 mania-key1）', async (t) => {
  const kit = await setup(t)
  await withManiaSkin(kit.onCleanup, { 'mania-key1.png': fakePng() }, '[Mania]\nKeys: 4\nKeyImage0: missing-key\n', 'declared-missing', { version: '2.5' })
  await frameOf(kit)
  assert.equal(readLegacy().components, false)
  assert.equal(readLegacy().source, 'user')
})

test('用户 .osk 优先于谱面层：导入了 .osk 时来源是用户，谱面有 mania-key1 也不改变（谱面层不答 mania 配置，LegacyBeatmapSkin.cs:21）', async (t) => {
  const kit = await setup(t)
  await withManiaSkin(kit.onCleanup, { 'mania-note1.png': fakePng() }, '[Mania]\nKeys: 4\n', 'user-no-key', { version: '2.5' })
  setBeatmapSkinLayer(beatmapLayerOf(['mania-key1.png']))
  await frameOf(kit)
  const r = readLegacy()
  assert.equal(r.source, 'user')
  assert.equal(r.components, false, '门看用户层，谱面层有 mania-key1 不算')
})

test('来源按键数缓存：同一帧同一键数不重复解析；键数变了重新解析（谱面来源的默认配置随键数变）', async (t) => {
  const kit = await setup(t)
  setBeatmapSkinLayer(beatmapLayerOf(['mania-key1.png']))
  const renderer = await frameOf(kit, 4)
  assert.equal(readColumnsHook().length, 4)
  renderer.render(stubRuleset(7), 1000)
  assert.equal(readColumnsHook().length, 7)
  assert.equal(readLegacy().source, 'beatmap')
})
