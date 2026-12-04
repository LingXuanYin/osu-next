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
import { Container, Graphics, Sprite } from 'pixi.js'
import { clearImportedSkin } from '../../skin/currentSkin.ts'
import { columnPlanPickCount, type ManiaColumnReading, type ManiaPlayfieldRenderer } from './ManiaPlayfieldRenderer.ts'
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

test('导入皮肤缺 mania-key1 时照样走逐列路径（39h 修复轮 1 R1）：列背景取 ColourN，音符取导入的 mania-note1/2，不退回内置图；官方 SkinManager.cs:329-345 的 classic 回落自带 mania-key1，ManiaLegacySkinTransformer.cs:142-143 的门对它成立', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs('mania-note1', 'mania-note2'), '[Mania]\nKeys: 4\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.deepEqual(
    cols.map((c) => c.background),
    [
      { r: 255, g: 0, b: 0, a: 255 },
      { r: 0, g: 255, b: 0, a: 255 },
      { r: 0, g: 0, b: 255, a: 255 },
      { r: 255, g: 255, b: 0, a: 255 },
    ],
  )
  assert.deepEqual(
    cols.map((c) => c.note),
    ['mania-note1', 'mania-note2', 'mania-note2', 'mania-note1'],
  )
})

test('R1 的单测层守卫：缺 mania-key1 的导入皮肤仍有列背景（官方 classic 回落自带 mania-key1）。把门改回「查 mania-key1」时本条与上一条一起红', async (t) => {
  // 本条是门本身的守卫：只断言列背景非空。副本里把 `legacyColumnsActive()` 改回 `hasSkinTexture(... ?? 'mania-key1')`，
  // 缺 `mania-key1` 的皮肤返回 `false`，列背景为 `null`，本条红。拔线输出见 .tmp/39h/evidence/fix1/mut-m5.txt。
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs('mania-note1', 'mania-note2'), '[Mania]\nKeys: 4\nColour1: 255,0,0\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.ok(cols[0]!.background !== null, '缺 mania-key1 的导入皮肤仍应有列背景（官方 classic 回落自带 mania-key1）')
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

// 48s：图名来自用户的 skin.ini，和 `Object.prototype` 成员同名（`constructor` 等）只是普通的缺图名：皮肤里没有这个文件，装配不抛，该列按「声明了但文件缺失」画官方的空。
// 官方按名查文件存储（`LegacySkin.cs:545-582`），没有任何名字是特殊的。
test('逐列贴图：NoteImage0 写 constructor（皮肤里没有这个文件）：渲染器装配与渲染不抛，该列按缺图回落（声明了但缺失，画空），其余列不受影响（48s）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(
    onCleanup,
    pngs(...BASE),
    '[Mania]\nKeys: 4\nNoteImage0: constructor\nNoteImage1: __proto__\nKeyImage2: toString\n',
  )
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.equal(cols[0]!.note, null, 'NoteImage0 声明了 constructor 但皮肤里没有这个文件：画空，不回落')
  assert.equal(cols[1]!.note, null, 'NoteImage1: __proto__ 同理')
  assert.equal(cols[2]!.note, 'mania-note2', '没声明的列照常取回落名')
  assert.equal(cols[2]!.keyUp, null, 'KeyImage2: toString 声明了但缺失：画空')
  assert.equal(cols[3]!.note, 'mania-note1')
})

test('逐列贴图：NoteImage0 写 constructor 且皮肤里真有 constructor.png：该列取它（48s）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE, 'constructor'), '[Mania]\nKeys: 4\nNoteImage0: constructor\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.equal(cols[0]!.note, 'constructor')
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

test('没导入皮肤（内置外观 Argon）：皮肤列背景不画，列宽 60（特殊列 120）、相邻两列间隔 2；皮肤贴图名的读数仍是内置图名（逐列贴图的挑选路径不变）', async (t) => {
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
  // 官方 Argon 的列宽 60（序号 3 的特殊列 ×2）、每列左右各留 1（`ManiaArgonSkinTransformer.cs:142-155`）：x_{i+1} = x_i + 宽 + 2，再乘画布缩放 min(800/1024, 600/768) = 0.78125。
  const scale = 0.78125
  assert.deepEqual(
    cols.map((c) => c.width / scale),
    [60, 60, 60, 120, 60, 60, 60],
  )
  for (let i = 0; i < 6; i++) {
    assert.ok(Math.abs(cols[i + 1]!.x - (cols[i]!.x + cols[i]!.width + 2 * scale)) < 1e-6, `无皮肤时列 ${i} 与列 ${i + 1} 之间应隔 2 个逻辑单位`)
  }
})

// ---- 39h 修复轮 1 R2：列线（官方 LegacyStageBackground.ColumnBackground，LegacyStageBackground.cs:81-153）----

/** 列线的像素宽：官方 `Scale.X = 0.740`（`:121`、`:134`）乘线宽，线宽不乘 1.6（`LegacyManiaSkinDecoder.cs:77-78`）；再乘 `gameScale`。 */
function lineWidthPx(logicalWidth: number, gameScale: number): number {
  return logicalWidth * 0.74 * gameScale
}

test('列线（R2 缺省）：没声明 ColumnLineWidth 时解码器填 2（LegacyManiaSkinDecoder.cs 缺省）；左线白、宽 2×0.74×gameScale；只有最后一列有右线（:101 的 Version 缺省 1.0 < 2.4）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE), '[Mania]\nKeys: 4\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  const scale = Math.min(800 / 1024, 600 / 768)
  for (const c of cols) {
    assert.equal(c.leftLine.visible, true, `列 ${c.column} 左线应当画出（宽 2 > 0）`)
    assert.deepEqual(c.leftLine.colour, { r: 255, g: 255, b: 255, a: 255 }, `列 ${c.column} 左线缺省白（LegacyStageBackground.cs:103）`)
    assert.ok(Math.abs(c.leftLine.width - lineWidthPx(2, scale)) < 1e-6, `列 ${c.column} 左线宽应为 2×0.74×gameScale，实际 ${c.leftLine.width}`)
    assert.equal(c.leftLine.alpha, 1, `列 ${c.column} 线色满不透明，Pixi alpha 为 1（ApplyWithDoubledAlpha）`)
  }
  // 右线：Version 缺省时只有最后一列画（LegacyStageBackground.cs:101 的 `|| isLastColumn`）。
  assert.deepEqual(
    cols.map((c) => c.rightLine.visible),
    [false, false, false, true],
  )
  // 最后一列右线左移 0.16 逻辑单位（LegacyStageBackground.cs:130）：它的左缘比列的右缘还靠左。
  const last = cols[3]!
  const rightEdge = last.x + last.width
  assert.ok(last.rightLine.x < rightEdge, `最后一列右线应当左移，x=${last.rightLine.x} 右缘=${rightEdge}`)
})

test('列线（R2）：声明了 ColumnLineWidth 与 ColourColumnLine，逐列取各自的线宽（左 [i]、右 [i+1]，LegacySkin.cs:279、:283）与线色（LegacySkin.cs:171-172）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(
    onCleanup,
    pngs(...BASE),
    '[Mania]\nKeys: 4\nColumnLineWidth: 1,2,3,4,5\nColourColumnLine: 10,20,30,128\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n',
  )
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  const scale = Math.min(800 / 1024, 600 / 768)
  // 列 i：左线宽 = ColumnLineWidth[i]，右线宽 = ColumnLineWidth[i+1]（= 列 i+1 的左线宽）。
  assert.deepEqual(
    cols.map((c) => Math.round(c.leftLine.width / (0.74 * scale))),
    [1, 2, 3, 4],
  )
  assert.ok(Math.abs(cols[0]!.leftLine.width - lineWidthPx(1, scale)) < 1e-6)
  assert.ok(Math.abs(cols[2]!.leftLine.width - lineWidthPx(3, scale)) < 1e-6)
  // 线色：声明的 (10,20,30,128)，Pixi alpha 为 (128/255)²（官方 ApplyWithDoubledAlpha，LegacyColourCompatibility.cs:38-44）。
  assert.deepEqual(cols[1]!.leftLine.colour, { r: 10, g: 20, b: 30, a: 128 })
  assert.ok(Math.abs(cols[1]!.leftLine.alpha - (128 / 255) ** 2) < 1e-9, `线 alpha 应为 (128/255)²，实际 ${cols[1]!.leftLine.alpha}`)
})

test('列线（R2）：Version 2.5 时每列都有右线（LegacyStageBackground.cs:101，Version >= 2.4）；没写 Version 的同一份皮肤只有最后一列有右线（LegacySkinDecoder.cs:69 缺省 1.0）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  const ini = '[Mania]\nKeys: 4\nColumnLineWidth: 2,2,2,2,2\n'
  // 没有 Version：`[General]` 段缺省 1.0（`LegacySkinDecoder.cs:69`）。
  await withManiaSkin(onCleanup, pngs(...BASE), ini, 'no-version')
  const noVersion = await createManiaRenderer(800, 600)
  onCleanup(() => noVersion.dispose())
  const without = await settledReadings(noVersion, 4)
  assert.deepEqual(without.map((c) => c.rightLine.visible), [false, false, false, true])
  noVersion.dispose()
  clearImportedSkin()
  // Version 2.5：每列都有右线。
  await withManiaSkin(onCleanup, pngs(...BASE), ini, 'version-2-5', { version: '2.5' })
  const withVersion = await createManiaRenderer(800, 600)
  onCleanup(() => withVersion.dispose())
  const withV = await settledReadings(withVersion, 4)
  assert.deepEqual(withV.map((c) => c.rightLine.visible), [true, true, true, true])
})

test('列线（R2）：左线宽为 0 时不画左线（LegacyStageBackground.cs:100、:122），右线照常', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE), '[Mania]\nKeys: 4\nColumnLineWidth: 0,2,2,2,2\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.equal(cols[0]!.leftLine.visible, false, '列 0 的左线宽 0，不画')
  assert.equal(cols[1]!.leftLine.visible, true, '列 1 的左线宽 2，画')
})

test('列线（R2）：两条线的下端在判定线处（HitTargetInsetContainer.cs:41-43，底部内边距 = HitPosition）；线顶从舞台顶开始', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE), '[Mania]\nKeys: 4\nHitPosition: 300\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  // 官方 `HitPosition` 解码：(480 - clamp(300, 240, 480)) × 1.6 = 180 × 1.6 = 288（LegacyManiaSkinDecoder.cs:94）。
  // 判定线的 y = 768 - 288 = 480（逻辑单位，`createLayout` 的 `hitLineYLogical`）。画布像素 = 480 × gameScale + gameOffsetY。
  const scale = Math.min(800 / 1024, 600 / 768)
  const offsetY = (600 - 768 * scale) / 2
  const expectedBottom = offsetY + 480 * scale
  for (const c of cols) {
    assert.ok(Math.abs(c.lineBottomY - expectedBottom) < 1e-6, `列 ${c.column} 的线底应在判定线 ${expectedBottom}，实际 ${c.lineBottomY}`)
  }
})


// ---- 39h 修复轮 1 R3：稳态每帧零新分配（文件头「稳态每帧零新分配」不变量）----

/**
 * 渲染器的 Pixi 对象计数：遍历它的舞台树，数出每个 `Graphics` 与 `Sprite` 的对象标识。只读，不改产品代码。
 * 「第二次绘制不新建」的意思是：第二次 `render` 之后，树里的对象标识集合与第一次之后逐个相同（没有新对象进来，也没有旧对象被换掉）。
 */
function pixiObjectIds(root: Container): { graphics: Set<unknown>; sprites: Set<unknown> } {
  const graphics = new Set<unknown>()
  const sprites = new Set<unknown>()
  const walk = (node: Container): void => {
    if (node instanceof Graphics) graphics.add(node)
    if (node instanceof Sprite) sprites.add(node)
    for (const child of node.children) walk(child as Container)
  }
  walk(root)
  return { graphics, sprites }
}

test('稳态零新分配（R3）：同一帧连画两次，第二次不新建任何 Graphics 或 Sprite，且 planFor 的挑选次数为 0（文件头不变量；官方 LegacyStageBackground.cs:81-153 的列背景是一次性建好的 Box，每帧只改值）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE), '[Mania]\nKeys: 4\nColumnLineWidth: 2,2,2,2,2\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const ruleset = stubRuleset(4)
  renderer.render(ruleset, 0)
  readColumnsHook()
  await settleTextures()
  renderer.render(ruleset, 0)
  // 第二次之前的树：这时对象都已经建好。
  const before = pixiObjectIds(renderer.stageForTest())
  const picksBefore = columnPlanPickCount()
  renderer.render(ruleset, 0)
  const after = pixiObjectIds(renderer.stageForTest())
  assert.equal(after.graphics.size, before.graphics.size, `第二次绘制新建了 Graphics：${after.graphics.size - before.graphics.size}`)
  assert.equal(after.sprites.size, before.sprites.size, `第二次绘制新建了 Sprite：${after.sprites.size - before.sprites.size}`)
  for (const g of after.graphics) assert.ok(before.graphics.has(g), '第二次绘制换掉了一个已有的 Graphics')
  assert.equal(columnPlanPickCount() - picksBefore, 0, '稳态下 planFor 不应再挑选（缓存命中）')
})

test('稳态零新分配（R3）：钩子读数每次调用现拼——改一次读数对象不影响渲染器的下一次读数（读数不是渲染器内部记录的别名）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE), '[Mania]\nKeys: 4\nColour1: 255,0,0\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  const firstWidth = cols[0]!.leftLine.width
  // 读数对象是只读类型；这里故意绕过类型去改，验证渲染器内部记录没有被这条引用牵连。
  ;(cols[0]!.leftLine as { width: number }).width = -999
  const again = readColumnsHook()
  assert.equal(again[0]!.leftLine.width, firstWidth, '改读数对象不应影响渲染器的下一次读数（每次调用现拼，不是内部记录的别名）')
})

// 导入皮肤的 `[Mania]` 图名指向子目录：官方按完整相对路径查（`RealmBackedResourceStore.cs:48-75`），查找名的 `\` 换成 `/`（`:52`）。
test('逐列贴图：4K 的 NoteImageN / KeyImageN 指向子目录（含反斜杠写法）时取到导入的图，不是空也不是内置图（LegacyNotePiece.cs:99-102，LegacyKeyArea.cs:38-42）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(
    onCleanup,
    // 带上根目录的回落图：否则全部文件共有 `mania/` 前缀，会被当成包装文件夹剥掉（官方同样如此，`RealmArchiveModelImporter.cs:517-525`）。
    pngs(...BASE, 'mania/lanes/n0', 'mania/lanes/n1', 'mania/lanes/n2', 'mania/lanes/n3', 'mania/keys/k0', 'mania/keys/k1', 'mania/keys/k2', 'mania/keys/k3'),
    [
      '[Mania]',
      'Keys: 4',
      'NoteImage0: mania/lanes/n0',
      'NoteImage1: mania\\lanes\\n1',
      'NoteImage2: mania/lanes/n2',
      'NoteImage3: mania/lanes/n3',
      'KeyImage0: mania/keys/k0',
      'KeyImage1: mania\\keys\\k1',
      'KeyImage2: mania/keys/k2',
      'KeyImage3: mania/keys/k3',
      '',
    ].join('\n'),
  )
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.deepEqual(
    cols.map((c) => c.note),
    ['mania/lanes/n0', 'mania\\lanes\\n1', 'mania/lanes/n2', 'mania/lanes/n3'],
  )
  assert.deepEqual(
    cols.map((c) => c.keyUp),
    ['mania/keys/k0', 'mania\\keys\\k1', 'mania/keys/k2', 'mania/keys/k3'],
  )
})

// 音符、长条头尾与长条体是 `GetAnimation(…, animatable: true)`（`LegacyNotePiece.cs:102`、`LegacyBodyPiece.cs:85`）：先找帧序列 `name-0`，找到就用帧，
// 没有才退单张（`LegacySkinExtensions.cs:58-79`）。本仓只画第 0 帧。按键是 `GetTexture`（`LegacyKeyArea.cs:54,61`），只认单张。
test('逐列贴图：只有帧序列（name-0、name-1，没有单张）的音符与长条不当成缺图，画第 0 帧；有帧时帧优先于单张（LegacySkinExtensions.cs:58-79）', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(
    onCleanup,
    pngs('mania/n-0', 'mania/n-1', 'mania-note2-0', 'mania-note2-1', 'mania-note1', 'mania-note1-0', 'mania-note1L-0', 'mania-key1', 'mania-key2'),
    '[Mania]\nKeys: 4\nNoteImage0: mania/n\n',
  )
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.deepEqual(
    cols.map((c) => c.note),
    ['mania/n-0', 'mania-note2-0', 'mania-note2-0', 'mania-note1-0'],
  )
  assert.equal(cols[3]!.holdBody, 'mania-note1L-0')
  assert.equal(cols[0]!.holdHead, 'mania/n-0', '长条头没声明时回落到 NoteImage0，同样认帧序列')
})

test('逐列贴图：按键只认单张（LegacyKeyArea.cs:54,61 的 GetTexture）——声明的 KeyImage 只有帧序列时是空，不画第 0 帧', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  await withManiaSkin(onCleanup, pngs(...BASE, 'mania/k-0', 'mania/k-1'), '[Mania]\nKeys: 4\nKeyImage0: mania/k\n')
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const cols = await settledReadings(renderer, 4)
  assert.equal(cols[0]!.keyUp, null)
  assert.equal(cols[1]!.keyUp, 'mania-key2')
})
