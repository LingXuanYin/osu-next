// 39h 第一阶段：渲染器的逐列列背景、逐列贴图、列距、`Keys:` 回落、无皮肤不变。
//
// **测的是哪一层**：真实的 `ManiaPlayfieldRenderer`（`create()` → 构造、`render()`），皮肤是真实的 `LegacySkinLayer`
// 经真实的 `parseManiaSkinIni` 装上（`withManiaSkin`）。读数来自测试钩子 `window.__owManiaColumns`，它读的是渲染器
// 写进 Pixi 的列背景矩形与颜色，以及同一套贴图判定的结果。没有 WebGL，不读像素；像素由
// `tests/39h-mania-legacy-skin-columns.spec.ts` 覆盖。
//
// **预期值纪律**：期望值由夹具（皮肤文件名、INI 里的数）与官方规则手写，出处写在各自标题里，不从实现里反推。
//
// **拔线（单测层，副本里做，原文见 .tmp/39h/evidence/seg1/mut-m*.txt）**：
//   m1 列色恒取缺省（`columnBackgroundOf` 恒返回黑）→ 「列色」两条红；
//   m2 逐列贴图恒取第一列（`planFor` 的 `globalColumn` 恒为 0）→ 「逐列贴图」红；
//   m3 中间列不判特殊（`maniaColumnKind` 恒返回 1/2）→ 「逐列贴图：7K 中间列」红；
//   m4 列间距恒为 0（`columnMarginsFromSpacing` 恒返回零）→ 「列距」红。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type ManiaColumnReading, type ManiaPlayfieldRenderer } from './ManiaPlayfieldRenderer.ts'
import { createManiaRenderer, fakePng, installManiaStubs, readColumnsHook, settleTextures, stubRuleset, withManiaSkin } from './maniaRendererTestKit.mts'

const PNG = fakePng()

/** 一组导入皮肤的文件：每个名字一张 PNG（桩只读 IHDR 尺寸，内容无关紧要）。 */
function pngs(...names: string[]): Record<string, Uint8Array> {
  return Object.fromEntries(names.map((n) => [`${n}.png`, PNG]))
}

/** 官方回落名的底图：`mania-note{1|2|S}`、`mania-key{1|2|S}`（`LegacyManiaColumnElement.cs:33-40` 的三种列类型）。 */
const BASE = ['mania-note1', 'mania-note2', 'mania-noteS', 'mania-key1', 'mania-key2', 'mania-keyS']

/**
 * 量一次列：第一次渲染后读钩子，读钩子会让挑中的导入文件开始解码（`planFor` 调 `ensureSkinTexture`）；
 * 等解码完成，再渲染、读钩子。钩子只报告已经解码好的导入文件，所以读数反映的是导入的文件，不是内置图的占位。
 */
async function settledReadings(renderer: ManiaPlayfieldRenderer, keys: number, stageCount: 1 | 2 = 1): Promise<readonly ManiaColumnReading[]> {
  const ruleset = stubRuleset(keys, stageCount)
  renderer.render(ruleset, 0)
  readColumnsHook()
  await settleTextures()
  renderer.render(ruleset, 0)
  return readColumnsHook()
}

const BLACK = { r: 0, g: 0, b: 0, a: 255 }

test('列色：4K 每列取自己的 ColourN，四列各不相同；Pixi alpha 为 A²（官方 LegacySkin.cs:177-179 按局部下标 Colour{i+1}，LegacyStageBackground.cs:104）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE), '[Mania]\nKeys: 4\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.deepEqual(cols.map((c) => c.background), [
    { r: 255, g: 0, b: 0, a: 255 },
    { r: 0, g: 255, b: 0, a: 255 },
    { r: 0, g: 0, b: 255, a: 255 },
    { r: 255, g: 255, b: 0, a: 255 },
  ])
  // 满不透明：A/255 的平方（官方 ApplyWithDoubledAlpha，framework Drawable.cs:1651 的 MultiplyAlpha）。
  assert.deepEqual(cols.map((c) => c.backgroundAlpha), [1, 1, 1, 1])
})

test('列色：没声明的列取官方缺省 Color4.Black（LegacyStageBackground.cs:104 的 ?? Color4.Black）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE), '[Mania]\nKeys: 4\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.deepEqual(cols[3]!.background, BLACK)
  assert.equal(cols[3]!.backgroundAlpha, 1)
  assert.deepEqual(cols[0]!.background, { r: 255, g: 0, b: 0, a: 255 })
})

test('列色：半透明的 Colour{N}（R,G,B,A）按官方 ApplyWithDoubledAlpha 画，Pixi alpha 为 (A/255)²（LegacyColourCompatibility.cs:38-44，LegacyStageBackground.cs:104-108）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE), '[Mania]\nKeys: 4\nColour1: 255,0,0,128\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.deepEqual(cols[0]!.background, { r: 255, g: 0, b: 0, a: 128 })
  // 官方：`Drawable.Alpha = colour.A`（128/255），颜色本身再带一次 A，有效不透明度是 A²。
  assert.ok(Math.abs(cols[0]!.backgroundAlpha - (128 / 255) ** 2) < 1e-9, `列 0 的 Pixi alpha 应为 (128/255)²，实际 ${cols[0]!.backgroundAlpha}`)
  assert.equal(cols[1]!.backgroundAlpha, 1)
})

test('整块退回（本仓判据，未核官方默认皮肤是否也有 mania-key1，见交付报告）：导入皮肤没有 mania-key1 时，列背景不画、音符不取导入的 mania-note1', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs('mania-note1', 'mania-note2'), '[Mania]\nKeys: 4\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.deepEqual(
    cols.map((c) => c.background),
    [null, null, null, null],
  )
  assert.deepEqual(
    cols.map((c) => c.backgroundAlpha),
    [0, 0, 0, 0],
  )
  assert.deepEqual(
    cols.map((c) => c.note),
    ['mania-note-normal', 'mania-note-normal', 'mania-note-normal', 'mania-note-normal'],
  )
})

test('逐列贴图：4K 每列的音符取自己的 NoteImageN，四列各不相同（官方 LegacyNotePiece.cs:84-102，GetColumnSkinConfig 按全局列下标）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(
    onCleanup,
    pngs(...BASE, 'custom0', 'custom1', 'custom2', 'custom3'),
    '[Mania]\nKeys: 4\nNoteImage0: custom0\nNoteImage1: custom1\nNoteImage2: custom2\nNoteImage3: custom3\n',
  )
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.deepEqual(
    cols.map((c) => c.note),
    ['custom0', 'custom1', 'custom2', 'custom3'],
  )
  assert.equal(new Set(cols.map((c) => c.note)).size, 4)
})

test('逐列贴图：4K 没声明时按列类型回落 1、2、2、1，音符取 mania-note{F}、按键取 mania-key{F}、按下态取 mania-key{F}D（官方 LegacyManiaColumnElement.cs:33-40，LegacyNotePiece.cs:82，LegacyKeyArea.cs:38-42）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE, 'mania-key1D', 'mania-key2D'), '[Mania]\nKeys: 4\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.deepEqual(
    cols.map((c) => c.kind),
    ['1', '2', '2', '1'],
  )
  assert.deepEqual(
    cols.map((c) => c.note),
    ['mania-note1', 'mania-note2', 'mania-note2', 'mania-note1'],
  )
  assert.deepEqual(
    cols.map((c) => c.keyUp),
    ['mania-key1', 'mania-key2', 'mania-key2', 'mania-key1'],
  )
  assert.deepEqual(
    cols.map((c) => c.keyDown),
    ['mania-key1D', 'mania-key2D', 'mania-key2D', 'mania-key1D'],
  )
})

test('逐列贴图：7K 中间列（局部下标 3）是特殊列 S，取 mania-noteS / mania-keyS / mania-keySD；其余 1、2、1、_、1、2、1（官方 StageDefinition.cs:32，LegacyManiaColumnElement.cs:33-40）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE, 'mania-keySD'), '[Mania]\nKeys: 7\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 7)
  assert.deepEqual(
    cols.map((c) => c.kind),
    ['1', '2', '1', 'S', '1', '2', '1'],
  )
  assert.deepEqual(
    cols.map((c) => c.note),
    ['mania-note1', 'mania-note2', 'mania-note1', 'mania-noteS', 'mania-note1', 'mania-note2', 'mania-note1'],
  )
  assert.equal(cols[3]!.keyUp, 'mania-keyS')
  assert.equal(cols[3]!.keyDown, 'mania-keySD')
})

test('逐列贴图：NoteImageN 声明了但文件缺失，该列画官方的空（note 为 null），不回落到 mania-note{F}（官方 GetAnimationFromLookup 的 ?? 只看声明）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE), '[Mania]\nKeys: 4\nNoteImage1: nofile\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.equal(cols[1]!.note, null)
  assert.equal(cols[0]!.note, 'mania-note1')
  assert.equal(cols[2]!.note, 'mania-note2')
})

test('逐列贴图：长条头、尾、身按官方回落链取图（LegacyHoldNoteHeadPiece.cs:46-50，LegacyHoldNoteTailPiece.cs:55-60，LegacyBodyPiece.cs:45-46）；链上全缺时用内置图', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs('mania-note1H', 'mania-note2', 'mania-note1L', 'mania-key1', 'mania-key2'), '[Mania]\nKeys: 4\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  // 头：先 mania-note{F}H，缺了退到 mania-note{F}。
  assert.deepEqual(
    cols.map((c) => c.holdHead),
    ['mania-note1H', 'mania-note2', 'mania-note2', 'mania-note1H'],
  )
  // 尾：先 mania-note{F}T（缺），再 mania-note{F}H，再 mania-note{F}。
  assert.deepEqual(
    cols.map((c) => c.holdTail),
    ['mania-note1H', 'mania-note2', 'mania-note2', 'mania-note1H'],
  )
  // 身：mania-note{F}L；2 号列的 mania-note2L 缺，链上没有别的，用内置图。
  assert.deepEqual(
    cols.map((c) => c.holdBody),
    ['mania-note1L', 'mania-note-body', 'mania-note-body', 'mania-note1L'],
  )
})

test('Keys 回落：5K 谱面遇到只写了 4K、7K 两段的皮肤，两段都不生效（5K 列背景为官方缺省黑，音符取回落名）；7K 段照常生效作对照（官方 LegacySkin.cs:136-139）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(
    onCleanup,
    pngs(...BASE, 'custom4', 'custom7'),
    '[Mania]\nKeys: 4\nColour1: 255,0,0\nNoteImage0: custom4\n[Mania]\nKeys: 7\nColour1: 0,255,0\nNoteImage0: custom7\n',
  )
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const five = await settledReadings(renderer, 5)
  assert.deepEqual(
    five.map((c) => c.background),
    [BLACK, BLACK, BLACK, BLACK, BLACK],
  )
  assert.deepEqual(
    five.map((c) => c.note),
    ['mania-note1', 'mania-note2', 'mania-noteS', 'mania-note2', 'mania-note1'],
  )
  // 对照：同一个渲染器切到 7K，7K 段的 Colour1 与 NoteImage0 生效。
  const seven = await settledReadings(renderer, 7)
  assert.deepEqual(seven[0]!.background, { r: 0, g: 255, b: 0, a: 255 })
  assert.equal(seven[0]!.note, 'custom7')
})

test('列距：4K 的 ColumnSpacing 进版式，相邻列空隙 = 列宽 × 列距 ÷ 列宽声明，x 位置是列宽与间距的累加（官方 ColumnFlow.cs:125-146，LegacySkin.cs:263-275）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE), '[Mania]\nKeys: 4\nColumnWidth: 30,30,30,30\nColumnSpacing: 10,20,30\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  const w = cols[0]!.width
  for (const c of cols) assert.ok(Math.abs(c.width - w) < 1e-9, `列宽应当一致，列 ${c.column} 是 ${c.width}`)
  // 列距声明 10、20、30，列宽声明 30：空隙比例 1/3、2/3、1（两边都乘了 POSITION_SCALE_FACTOR，比例不变）。
  const ratios = [10 / 30, 20 / 30, 30 / 30]
  let accumulated = 0
  for (let i = 0; i < 3; i++) {
    const gap = cols[i + 1]!.x - (cols[i]!.x + cols[i]!.width)
    assert.ok(Math.abs(gap / w - ratios[i]!) < 1e-9, `列 ${i} 与列 ${i + 1} 的空隙比例应为 ${ratios[i]}，实际 ${gap / w}`)
    accumulated += w + gap
    assert.ok(Math.abs(cols[i + 1]!.x - cols[0]!.x - accumulated) < 1e-6, `列 ${i + 1} 的 x 应当是前面各列（宽+空隙）的累加`)
  }
})

test('没导入皮肤：版式与贴图与改之前一样（列背景不画，列之间没有空隙，音符与按键取内置图；中间列也是 mania-note-normal，改之前就是这样）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 7)
  assert.deepEqual(
    cols.map((c) => c.background),
    [null, null, null, null, null, null, null],
  )
  assert.deepEqual(
    cols.map((c) => c.kind),
    ['1', '2', '1', 'S', '1', '2', '1'],
  )
  assert.deepEqual(
    cols.map((c) => c.note),
    ['mania-note-normal', 'mania-note-normal', 'mania-note-normal', 'mania-note-normal', 'mania-note-normal', 'mania-note-normal', 'mania-note-normal'],
  )
  assert.ok(cols.every((c) => c.keyUp === 'mania-key' && c.keyDown === 'mania-key-pressed'))
  assert.ok(cols.every((c) => c.holdHead === 'mania-note-head' && c.holdBody === 'mania-note-body' && c.holdTail === 'mania-note-tail'))
  // 列之间没有空隙：x_{i+1} = x_i + 宽。
  for (let i = 0; i < 6; i++) {
    assert.ok(Math.abs(cols[i + 1]!.x - (cols[i]!.x + cols[i]!.width)) < 1e-6, `无皮肤时列 ${i} 与列 ${i + 1} 之间不应有空隙`)
  }
})
