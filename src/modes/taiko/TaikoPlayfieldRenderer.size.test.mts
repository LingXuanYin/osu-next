// 18e（D230 / D241）：taiko 物件尺寸照官方 `DEFAULT_SIZE`，导入皮肤的鼓卷头圆。
//
// 现象（修前，`TaikoPlayfieldRenderer`）：打击音符与鼓卷的边长是 `barHeight × 0.5`（强音符再乘 `1/0.65`），摇铃环半径 `barHeight × 0.42`，
// 判定圈只有一根 4 px 宽的通高竖线；导入皮肤的鼓卷只画主体与尾盖，头部什么也没有。
//
// 官方（`pinned-b11b274d`，全部以 playfield 高 = 200 个局部单位 = 本仓 `barHeight` 的比例定尺寸）：
//   - `TaikoHitObject.cs:17` `DEFAULT_SIZE = 0.475f`；`TaikoStrongableHitObject.cs:20,25` `STRONG_SCALE = 1/0.65f`、`DEFAULT_STRONG_SIZE = DEFAULT_SIZE × STRONG_SCALE`；
//   - `DrawableHit.cs:79`（`RelativeSizeAxes = Both` + `FillMode.Fit`：正方形，边长 = 比例 × 容器高）、`DrawableDrumRoll.cs:91`（`Height`）、`DrawableSwell.cs:67`（`Size`）都取它；
//   - 导入皮肤的打击音符是 `LegacyCirclePiece`，每层 `Scale = DrawHeight / 128`（`LegacyCirclePiece.cs:106-107`），所以尺寸随边长走；
//   - 鼓卷头圆：`TaikoLegacySkinTransformer.cs:109-113`（`taiko-roll-middle` 存在 → `LegacyCirclePiece`），挂在 `DrawableDrumRoll.cs:132`，
//     颜色与主体同一个 `AccentColour`（`:199-205`）；Argon 不画头圆（`TaikoArgonSkinTransformer.cs` 不处理 `DrumRollHead`）；
//   - 判定圈（Argon）`ArgonHitTarget.cs:45,57`：外圈 = `DEFAULT_SIZE`，内圈 = `DEFAULT_SIZE × 0.85`；`:23,29-35,62-68`：上下短条宽 4 单位、长 `1 − DEFAULT_STRONG_SIZE`、偏移 ∓4。
//   - 输入鼓面（Argon `ArgonInputDrum`）：`INPUT_DRUM_WIDTH = 180` 宽的 `AspectContainer`（`TaikoPlayfield.cs:32`、`ArgonInputDrum.cs:20`），整体 `Scale = 0.9`（`:53`），
//     外圈直径 = 180 × 0.9 = 162 单位 = 0.81 × barHeight；`rim_size = 0.3`（`:36`），内盘 `Size = 1 − rim_size`（`:173,187`）⇒ 内盘直径 = 外圈 × 0.7；
//   - 判定圈的短条（`ArgonHitTarget.cs:26-35,61-69`）：`Circle` 没设 `Blending`、`Alpha`、`Colour`——普通混合、不透明白色；只有内外两圈是 `Additive` + `Alpha = 0.1`（`:42-44,55-56`）；
//     外层容器 `Masking = true`（`:21`）把偏出的 4 单位裁掉，所以短条可见长 = 条长 − 4 单位。
//
// **预期值纪律**：下面的比例与公式全部是官方源码字面值手写，不 import 渲染器导出的 `TAIKO_DEFAULT_SIZE` 等常量。读数全是钩子里的真实 Pixi 世界包围盒（不是公式副本）。
// 拔线（第二段）：`DEFAULT_SIZE` 改回 0.5 → 「边长 = 0.475」那几条红；去掉强音符倍率 → 「强 / 普通 = 1/0.65」红；头圆不画 → 「头圆存在且与同帧打击音符同包围盒」红；
// 头圆在内置皮肤下也画 → 「内置皮肤不画头圆」红；鼓面改回 drumWidth / 0.62 → 「输入鼓面」几条红；短条改成加色混合 → 「判定圈短条」红。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container, type Graphics } from 'pixi.js'
import type { DrumRollPixelRect, TaikoDrumReading, TaikoHitTargetReading, VisibilityObjectReading } from '../shared/visibilityHook.ts'
import {
  createRenderer,
  drumRollState,
  hitState,
  installBrowserStubs,
  officialBarHeight,
  officialBarTop,
  officialHitTargetX,
  officialLaneCentreY,
  pngOfSize,
  rulesetOf,
  swellState,
  withImportedSkin,
  type TaikoHook,
} from './taikoRendererTestKit.mts'
import { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'
import type { TaikoDrumRollState, TaikoHitState } from './TaikoRuleset.ts'

type Hook = TaikoHook & { readonly hitTarget: TaikoHitTargetReading; readonly drum: TaikoDrumReading }

const S = 20_000
const SPEED = 0.1
const SIZES = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 1024, height: 768 },
  { width: 1000, height: 1000 }, // 宽高比 < 5:4：官方按比例放大 relativeHeight，barHeight ≠ 画布高 × 200/768
] as const

/** 官方字面值（见文件头注释）。 */
const DEFAULT_SIZE = 0.475
/** `ArgonCirclePiece.cs:20` `ICON_SIZE = 20 / 70f`：摇铃中心图标（星号）的边长相对本体直径（`ArgonSwellCirclePiece.cs:23-31`；缩放 (0.8, 1)，这里比的是高，不受 x 缩放影响）。 */
const ICON_SIZE = 20 / 70
const STRONG_SCALE = 1 / 0.65
const DEFAULT_STRONG_SIZE = DEFAULT_SIZE * STRONG_SCALE

function near(actual: number | null | undefined, want: number, tol = 1e-6): boolean {
  return typeof actual === 'number' && Math.abs(actual - want) <= tol
}
const w = (r: DrumRollPixelRect): number => r.right - r.left
const h = (r: DrumRollPixelRect): number => r.bottom - r.top
const cxOf = (r: DrumRollPixelRect): number => (r.left + r.right) / 2
const cyOf = (r: DrumRollPixelRect): number => (r.top + r.bottom) / 2
function sameRect(a: DrumRollPixelRect, b: DrumRollPixelRect, tol = 1e-9): boolean {
  return near(a.left, b.left, tol) && near(a.right, b.right, tol) && near(a.top, b.top, tol) && near(a.bottom, b.bottom, tol)
}
function byIndex(snap: Hook, kind: string, index: number): VisibilityObjectReading {
  const o = snap.objects.find((e) => e.kind === kind && e.index === index)
  assert.ok(o, `钩子里应有 ${kind}#${index}`)
  return o
}

/** 同一时刻（同在判定线上）的五个物件：普通 / 强音符、普通 / 强鼓卷、摇铃。 */
function fiveObjects(): { ruleset: ReturnType<typeof rulesetOf>; hit: TaikoHitState; hitStrong: TaikoHitState; roll: TaikoDrumRollState; rollStrong: TaikoDrumRollState } {
  const hit = hitState(S, 0, SPEED)
  const hitStrong = hitState(S, 1, SPEED, { isStrong: true })
  const roll = drumRollState(S, S + 1000, 2, SPEED)
  const rollStrong = drumRollState(S, S + 1000, 3, SPEED, { isStrong: true })
  return { ruleset: rulesetOf([hit, hitStrong, roll, rollStrong, swellState(S, S + 1000, 4, SPEED)]), hit, hitStrong, roll, rollStrong }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 内置皮肤：尺寸
// ---------------------------------------------------------------------------------------------------------------------------------

test('18e 手算前提：1280×720 下 barHeight = 187.5，普通物件边长 89.0625，强物件边长 137.0192…（防公式抄错）', () => {
  assert.equal(officialBarHeight(1280, 720), 187.5)
  assert.equal(187.5 * DEFAULT_SIZE, 89.0625)
  assert.ok(near(187.5 * DEFAULT_STRONG_SIZE, 137.01923076923077, 1e-9))
  assert.ok(near(DEFAULT_STRONG_SIZE, 0.7307692307692308, 1e-12), 'DEFAULT_STRONG_SIZE = 0.475 / 0.65')
})

for (const { width, height } of SIZES) {
  test(`18e（D230）：${width}×${height} 下打击音符 / 鼓卷 / 摇铃的边长 = barHeight × 0.475（强物件 × 1/0.65），与官方比例一致`, async (t) => {
    const { readHook } = installBrowserStubs(t)
    const renderer = await createRenderer(width, height)
    t.after(() => renderer.dispose())
    renderer.render(fiveObjects().ruleset, S)
    const snap = readHook() as Hook
    const bar = officialBarHeight(width, height)

    for (const [index, ratio, label] of [
      [0, DEFAULT_SIZE, '普通打击音符'],
      [1, DEFAULT_STRONG_SIZE, '强打击音符'],
    ] as const) {
      const circle = byIndex(snap, 'hit', index).taikoCircle
      assert.ok(circle, `${label} 应带 taikoCircle 读数`)
      assert.ok(near(w(circle.base), bar * ratio), `${label} 宽 ${w(circle.base)}，应为 barHeight ${bar} × ${ratio} = ${bar * ratio}`)
      assert.ok(near(h(circle.base), bar * ratio), `${label} 高 ${h(circle.base)}，应为 ${bar * ratio}（正方形）`)
      assert.ok(near(w(circle.base) / bar, ratio, 1e-9), `${label} 相对轨道高的比例 ${w(circle.base) / bar}，应为 ${ratio}`)
      assert.equal(circle.overlay, null, `${label}：内置皮肤没有 overlay`)
    }
    for (const [index, ratio, label] of [
      [2, DEFAULT_SIZE, '普通鼓卷'],
      [3, DEFAULT_STRONG_SIZE, '强鼓卷'],
    ] as const) {
      const roll = byIndex(snap, 'drumroll', index).drumRoll
      assert.ok(roll, `${label} 应带 drumRoll 读数`)
      assert.ok(near(h(roll.body), bar * ratio), `${label} 高 ${h(roll.body)}，应为 ${bar * ratio}`)
      assert.ok(near(roll.capRadiusLeft, (bar * ratio) / 2), `${label} 端头半径 ${roll.capRadiusLeft}，应为半高 ${(bar * ratio) / 2}`)
    }
    const swell = byIndex(snap, 'swell', 4).taikoSwell
    assert.ok(swell, '摇铃应带 taikoSwell 读数')
    assert.ok(near(swell.ringRadius, (bar * DEFAULT_SIZE) / 2, 1e-6), `摇铃环半径 ${swell.ringRadius}，应为 barHeight × 0.475 / 2 = ${(bar * DEFAULT_SIZE) / 2}（修前 barHeight × 0.42 = ${bar * 0.42}）`)
    assert.ok(near(swell.iconDiameter, ICON_SIZE * (bar * DEFAULT_SIZE), 1e-6), `摇铃中心图标直径 ${swell.iconDiameter}，应为 ICON_SIZE × 本体直径 = ${ICON_SIZE} × ${bar * DEFAULT_SIZE} = ${ICON_SIZE * (bar * DEFAULT_SIZE)}（18g：官方 ArgonSwellCirclePiece.cs:23-31）`)
  })
}

test('18e（D230）：强物件 = 普通物件 × 1/0.65（打击音符与鼓卷各自的比值，与 DEFAULT_SIZE 无关）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  renderer.render(fiveObjects().ruleset, S)
  const snap = readHook() as Hook
  const hitNormal = w(byIndex(snap, 'hit', 0).taikoCircle!.base)
  const hitStrong = w(byIndex(snap, 'hit', 1).taikoCircle!.base)
  assert.ok(near(hitStrong / hitNormal, 1 / 0.65, 1e-9), `强 / 普通打击音符 = ${hitStrong / hitNormal}，应为 1/0.65 = ${1 / 0.65}`)
  const rollNormal = h(byIndex(snap, 'drumroll', 2).drumRoll!.body)
  const rollStrong = h(byIndex(snap, 'drumroll', 3).drumRoll!.body)
  assert.ok(near(rollStrong / rollNormal, 1 / 0.65, 1e-9), `强 / 普通鼓卷 = ${rollStrong / rollNormal}，应为 1/0.65`)
})

test('18e（D230）：鼓卷高 = 同一帧打击音符边长（官方两者都取 DEFAULT_SIZE），中线相同', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  renderer.render(fiveObjects().ruleset, S)
  const snap = readHook() as Hook
  for (const [hitIndex, rollIndex, label] of [
    [0, 2, '普通'],
    [1, 3, '强'],
  ] as const) {
    const hit = byIndex(snap, 'hit', hitIndex).taikoCircle!.base
    const roll = byIndex(snap, 'drumroll', rollIndex).drumRoll!.body
    assert.ok(near(h(roll), h(hit), 1e-9), `${label}：鼓卷高 ${h(roll)} ≠ 打击音符边长 ${h(hit)}`)
    assert.ok(near(cyOf(roll), cyOf(hit), 1e-9), `${label}：鼓卷与打击音符的中线不同`)
  }
})

test('18e（D230）：resize 之后各物件边长跟着新的 barHeight', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  const ruleset = fiveObjects().ruleset
  for (const { width, height } of [
    { width: 1920, height: 1080 },
    { width: 1024, height: 768 },
    { width: 1280, height: 720 },
  ]) {
    renderer.resize(width, height)
    renderer.render(ruleset, S)
    const snap = readHook() as Hook
    const bar = officialBarHeight(width, height)
    assert.ok(near(w(byIndex(snap, 'hit', 0).taikoCircle!.base), bar * DEFAULT_SIZE), `resize(${width}, ${height}) 后普通音符边长`)
    assert.ok(near(w(byIndex(snap, 'hit', 1).taikoCircle!.base), bar * DEFAULT_STRONG_SIZE), `resize(${width}, ${height}) 后强音符边长`)
    assert.ok(near(h(byIndex(snap, 'drumroll', 2).drumRoll!.body), bar * DEFAULT_SIZE), `resize(${width}, ${height}) 后鼓卷高`)
    assert.ok(near(byIndex(snap, 'swell', 4).taikoSwell!.ringRadius, (bar * DEFAULT_SIZE) / 2), `resize(${width}, ${height}) 后摇铃环半径`)
    assert.ok(near(w(snap.hitTarget.outer), bar * DEFAULT_SIZE), `resize(${width}, ${height}) 后判定圈外圈直径`)
  }
})

test('18e（D230）：池化复用——同一个可视对象先画强音符再画普通音符，边长随新物件重算', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  const strongThenNormal = rulesetOf([hitState(S, 0, SPEED, { isStrong: true })])
  renderer.render(strongThenNormal, S)
  assert.ok(near(w(byIndex(readHook() as Hook, 'hit', 0).taikoCircle!.base), 187.5 * DEFAULT_STRONG_SIZE), '先是强音符')
  renderer.render(rulesetOf([]), S + 5000) // 回池
  renderer.render(rulesetOf([hitState(S, 0, SPEED)]), S) // 取回同一个可视对象，物件变成普通音符
  assert.ok(near(w(byIndex(readHook() as Hook, 'hit', 0).taikoCircle!.base), 187.5 * DEFAULT_SIZE), '池化复用后边长按普通音符算，不带着上一次的强音符尺寸')
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 判定圈（Argon `ArgonHitTarget`）
// ---------------------------------------------------------------------------------------------------------------------------------

for (const { width, height } of SIZES) {
  test(`18e（D230）：${width}×${height} 下判定圈——外圈直径 = barHeight × 0.475、内圈 = 外圈 × 0.85，同心于判定线 × 轨道中线；上下短条宽 4 单位、长 (1 − 0.475/0.65) × barHeight（越界部分被裁）`, async (t) => {
    const { readHook } = installBrowserStubs(t)
    const renderer = await createRenderer(width, height)
    t.after(() => renderer.dispose())
    renderer.render(rulesetOf([]), S)
    const target = (readHook() as Hook).hitTarget
    const bar = officialBarHeight(width, height)
    const hitX = officialHitTargetX(width, height)
    const centreY = officialLaneCentreY(width, height)
    const barTop = officialBarTop(height)
    const unit = bar / 200 // 一个局部单位（`TaikoPlayfield.BASE_HEIGHT = 200`）

    assert.ok(near(w(target.outer), bar * DEFAULT_SIZE) && near(h(target.outer), bar * DEFAULT_SIZE), `外圈 ${w(target.outer)}×${h(target.outer)}，应为 ${bar * DEFAULT_SIZE}（与一个普通音符同大）`)
    assert.ok(near(w(target.inner), bar * DEFAULT_SIZE * 0.85) && near(h(target.inner), bar * DEFAULT_SIZE * 0.85), `内圈 ${w(target.inner)}，应为 ${bar * DEFAULT_SIZE * 0.85}`)
    for (const [r, label] of [
      [target.outer, '外圈'],
      [target.inner, '内圈'],
    ] as const) {
      assert.ok(near(cxOf(r), hitX) && near(cyOf(r), centreY), `${label} 圆心 (${cxOf(r)}, ${cyOf(r)})，应为判定线 × 轨道中线 (${hitX}, ${centreY})`)
    }

    const barLength = (1 - DEFAULT_STRONG_SIZE) * bar
    // 上条：整根在 [barTop − 4u, barTop − 4u + 条长]，barTop 以上被容器裁掉；下条镜像（`Y = +4`，底端贴 barBottom + 4u）。
    assert.ok(near(w(target.barUpper), 4 * unit) && near(w(target.barLower), 4 * unit), `短条宽 ${w(target.barUpper)} / ${w(target.barLower)}，应为 4 单位 = ${4 * unit}`)
    assert.ok(near(cxOf(target.barUpper), hitX) && near(cxOf(target.barLower), hitX), '短条在判定线上居中')
    assert.ok(near(target.barUpper.top, barTop), `上条上缘 ${target.barUpper.top}，应被裁在 barTop = ${barTop}`)
    assert.ok(near(target.barUpper.bottom, barTop - 4 * unit + barLength), `上条下缘 ${target.barUpper.bottom}，应为 ${barTop - 4 * unit + barLength}`)
    assert.ok(near(target.barLower.bottom, barTop + bar), `下条下缘 ${target.barLower.bottom}，应被裁在 barBottom = ${barTop + bar}`)
    assert.ok(near(target.barLower.top, barTop + bar + 4 * unit - barLength), `下条上缘 ${target.barLower.top}，应为 ${barTop + bar + 4 * unit - barLength}`)
    assert.ok(target.barUpper.bottom < target.outer.top && target.barLower.top > target.outer.bottom, '两条短条不碰外圈（官方 1 − 0.7308 = 0.269 的条长留出了圈的位置）')
  })
}

/** 一个 Graphics 上所有填充指令的样式（颜色与不透明度）；18e 用它钉住「圈是 alpha 0.1、短条不透明」。 */
function fillsOf(g: Graphics): { color: number; alpha: number }[] {
  const out: { color: number; alpha: number }[] = []
  for (const ins of g.context.instructions as unknown as { action: string; data: { style: { color: number; alpha: number } } }[]) {
    if (ins.action === 'fill') out.push({ color: ins.data.style.color, alpha: ins.data.style.alpha })
  }
  return out
}

for (const { width, height } of SIZES) {
  test(`18e（判定圈短条）：${width}×${height} 下——短条普通混合、不透明白色；内外圈 Additive、alpha 0.1、白色；短条可见长 = 条长 − 4 单位（越界部分被裁）`, async (t) => {
    const { readHook } = installBrowserStubs(t)
    const stage = new Container()
    const renderer = await TaikoPlayfieldRenderer.create(stage, width, height)
    t.after(() => renderer.dispose())
    renderer.render(rulesetOf([]), S)
    const snap = readHook() as Hook
    const target = snap.hitTarget
    const bar = officialBarHeight(width, height)
    const barTop = officialBarTop(height)
    const unit = bar / 200

    // 混合模式：官方只有内外圈设了 Additive；短条没设（framework 缺省 Inherit，根是普通混合）。Pixi 里短条的缺省读数是 'inherit'，所以断言「不是 add」并锁住缺省值。
    assert.equal(target.blend.outer, 'add', '外圈 Additive')
    assert.equal(target.blend.inner, 'add', '内圈 Additive')
    assert.notEqual(target.blend.barUpper, 'add', '上短条不能是加色混合（官方没设 Blending）')
    assert.notEqual(target.blend.barLower, 'add', '下短条不能是加色混合（官方没设 Blending）')
    assert.equal(target.blend.barUpper, 'inherit', '上短条保持 Pixi 缺省混合模式')
    assert.equal(target.blend.barLower, 'inherit', '下短条保持 Pixi 缺省混合模式')

    // 颜色与不透明度：stage 里标签为 taiko-hit-target 的是判定圈容器，子图形顺序 = 上短条、外圈、内圈、下短条；先用包围盒对上钩子读数，再读填充样式。
    const [upper, outer, inner, lower] = (stage.children.find((c) => c.label === 'taiko-hit-target') as Container).children as Graphics[]
    for (const [g, want, label] of [
      [upper!, target.barUpper, '上短条'],
      [outer!, target.outer, '外圈'],
      [inner!, target.inner, '内圈'],
      [lower!, target.barLower, '下短条'],
    ] as const) {
      const b = g.getBounds()
      assert.ok(sameRect({ left: b.minX, right: b.maxX, top: b.minY, bottom: b.maxY }, want, 1e-6), `${label}：stage 子图形的包围盒应与钩子读数一致，否则读错了对象`)
    }
    for (const [g, label] of [
      [outer!, '外圈'],
      [inner!, '内圈'],
    ] as const) {
      assert.deepEqual(fillsOf(g), [{ color: 0xffffff, alpha: 0.1 }], `${label}：白色、alpha 0.1（官方 Alpha = 0.1f，ArgonHitTarget.cs:44,56）`)
    }
    for (const [g, label] of [
      [upper!, '上短条'],
      [lower!, '下短条'],
    ] as const) {
      assert.deepEqual(fillsOf(g), [{ color: 0xffffff, alpha: 1 }], `${label}：不透明白色（官方没设 Alpha / Colour）`)
    }

    // 裁切后的可见长度：条长 (1 − 0.475/0.65) × barHeight，向外偏 4 单位的部分被容器边裁掉 ⇒ 可见长 = 条长 − 4 单位；两条都不越过轨道上下缘。
    const barLength = (1 - DEFAULT_STRONG_SIZE) * bar
    assert.ok(near(h(target.barUpper), barLength - 4 * unit), `上短条可见长 ${h(target.barUpper)}，应为 ${barLength} − 4 × ${unit} = ${barLength - 4 * unit}`)
    assert.ok(near(h(target.barLower), barLength - 4 * unit), `下短条可见长 ${h(target.barLower)}，应为 ${barLength - 4 * unit}`)
    for (const [r, label] of [
      [target.barUpper, '上短条'],
      [target.barLower, '下短条'],
    ] as const) {
      assert.ok(r.top >= barTop - 1e-6 && r.bottom <= barTop + bar + 1e-6, `${label} [${r.top}, ${r.bottom}] 应整个落在轨道 [${barTop}, ${barTop + bar}] 内（被容器裁掉）`)
    }
  })
}

for (const { width, height } of SIZES) {
  test(`18e（输入鼓面）：${width}×${height} 下——外圈直径 = 0.81 × barHeight（官方 180 × 0.9 单位），内盘 = 外圈 × 0.7，同心于 (0.45 × barHeight, 轨道中线)`, async (t) => {
    const { readHook } = installBrowserStubs(t)
    const renderer = await createRenderer(width, height)
    t.after(() => renderer.dispose())
    renderer.render(rulesetOf([]), S)
    const { drum } = readHook() as Hook
    const bar = officialBarHeight(width, height)
    const unit = bar / 200
    const centreY = officialLaneCentreY(width, height)

    const rimDiameter = 180 * 0.9 * unit // 官方：INPUT_DRUM_WIDTH 180 单位 × Scale 0.9
    const centreDiameter = rimDiameter * (1 - 0.3) // 官方：rim_size 0.3 ⇒ 内盘 Size = 0.7
    assert.ok(near(rimDiameter, 0.81 * bar, 1e-9), '手算前提：162 单位 = 0.81 × barHeight')
    assert.ok(near(w(drum.rim), rimDiameter) && near(h(drum.rim), rimDiameter), `外圈 ${w(drum.rim)}×${h(drum.rim)}，应为 ${rimDiameter}（修前 drumWidth = 0.9 × barHeight = ${0.9 * bar}）`)
    assert.ok(near(w(drum.centre), centreDiameter) && near(h(drum.centre), centreDiameter), `内盘 ${w(drum.centre)}，应为 ${centreDiameter}（修前 drumWidth × 0.62 = ${0.9 * bar * 0.62}）`)
    assert.ok(near(w(drum.centre) / w(drum.rim), 0.7, 1e-9), `内盘 / 外圈 = ${w(drum.centre) / w(drum.rim)}，应为 0.7`)
    for (const [r, label] of [
      [drum.rim, '外圈'],
      [drum.centre, '内盘'],
    ] as const) {
      assert.ok(near(cxOf(r), 0.45 * bar), `${label} 圆心 x ${cxOf(r)}，应为官方 180 单位区域的中心 90 单位 = 0.45 × barHeight = ${0.45 * bar}`)
      assert.ok(near(cyOf(r), centreY), `${label} 圆心 y ${cyOf(r)}，应为轨道中线 ${centreY}`)
    }
  })
}

test('18e（输入鼓面）：resize 之后鼓面直径跟着新的 barHeight 走（仍是 0.81 × barHeight、内盘 0.7）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([]), S)
  renderer.resize(1920, 1080)
  renderer.render(rulesetOf([]), S)
  const { drum } = readHook() as Hook
  const bar = officialBarHeight(1920, 1080)
  assert.equal(bar, 281.25, '手算前提：1920×1080 下 barHeight = 1080 × 200/768 = 281.25')
  assert.ok(near(w(drum.rim), 0.81 * bar), `外圈 ${w(drum.rim)}，应为 0.81 × 281.25 = ${0.81 * bar}`)
  assert.ok(near(w(drum.centre), 0.81 * bar * 0.7), `内盘 ${w(drum.centre)}，应为 ${0.81 * bar * 0.7}`)
})

test('18e（D230）：判定圈在物件层之下（stage 子层顺序：轨道条 → 爆炸 → 判定圈 → 鼓面 → 小节线 → 物件层 → 判定文字层 → 代理层 → 飞出层），由外圈、内圈、上下短条四个图形组成', async (t) => {
  installBrowserStubs(t)
  const stage = new Container()
  const renderer = await TaikoPlayfieldRenderer.create(stage, 1280, 720)
  t.after(() => renderer.dispose())
  // 21e 1b-B1：判定文字挪出物件层，单独一层排在它之后（官方 `TaikoPlayfield.cs:134-157`，失败时物件层淡出、判定文字不淡）。
  // 18b：爆炸在判定圈之下（`TaikoPlayfield.cs:110-117`）、小节线在判定圈与物件之间（`:120-133`）、代理层在判定文字之后（`:168`）、飞出的小音符在最后（`:173`）。
  assert.deepEqual(
    stage.children.map((c) => c.label),
    ['Graphics', 'taiko-explosions', 'taiko-hit-target', 'taiko-drum', 'taiko-bar-lines', 'taiko-objects', 'taiko-judgement', 'taiko-judgement-rings', 'taiko-proxy', 'taiko-flying'],
    '轨道条（没设标签的 Graphics，Pixi 默认标签）、爆炸、判定圈、鼓面、小节线、物件层、判定文字层、代理层、飞出层',
  )
  assert.equal((stage.children[2] as Container).children.length, 4, '外圈、内圈、上下短条各一个图形')
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 导入皮肤：打击音符与鼓卷头圆（D241）
// ---------------------------------------------------------------------------------------------------------------------------------

const HIT_CIRCLE_SKIN = { 'taikohitcircle.png': pngOfSize(100, 60), 'taiko-roll-middle.png': pngOfSize(64, 64) } as const

async function legacyHook(t: Parameters<typeof installBrowserStubs>[0], files: Record<string, Uint8Array>, objects: Parameters<typeof rulesetOf>[0]): Promise<Hook> {
  const { readHook, onCleanup } = installBrowserStubs(t)
  await withImportedSkin(onCleanup, files, '18e-fixture')
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf(objects), S)
  return readHook() as Hook
}

test('18e（D241）：导入皮肤带 taikohitcircle + taiko-roll-middle——鼓卷有头圆，包围盒与同一帧的打击音符逐边一致（含非正方形贴图 100×60）', async (t) => {
  const snap = await legacyHook(t, { ...HIT_CIRCLE_SKIN }, [hitState(S, 0, SPEED), drumRollState(S, S + 1000, 1, SPEED)])
  const hit = byIndex(snap, 'hit', 0).taikoCircle!
  const roll = byIndex(snap, 'drumroll', 1).drumRoll!
  assert.equal(roll.style, 'legacy')
  assert.ok(roll.head, '导入皮肤带 taikohitcircle：鼓卷应有头圆')
  assert.ok(sameRect(roll.head.base, hit.base), `头圆包围盒 ${JSON.stringify(roll.head.base)} ≠ 同帧打击音符 ${JSON.stringify(hit.base)}`)
  // 手算：贴图 100×60 → 每层缩放 = 边长 / 128（`LegacyCirclePiece.cs:106-107`），边长 = 187.5 × 0.475。
  const side = 187.5 * DEFAULT_SIZE
  assert.ok(near(w(roll.head.base), 100 * (side / 128)) && near(h(roll.head.base), 60 * (side / 128)), `头圆 ${w(roll.head.base)}×${h(roll.head.base)}，应为 ${100 * (side / 128)}×${60 * (side / 128)}`)
  // 圆心在头心：物件时刻、判定线 × 轨道中线。
  assert.ok(near(cxOf(roll.head.base), officialHitTargetX(1280, 720)) && near(cyOf(roll.head.base), officialLaneCentreY(1280, 720)), `头圆圆心 (${cxOf(roll.head.base)}, ${cyOf(roll.head.base)})`)
  assert.equal(roll.head.overlay, null, '没有 overlay 贴图：头圆也没有 overlay')
})

test('18e（D241）：头圆与打击音符共用同一套贴图与尺寸规则——overlay、强音符的 taikobigcircle、缺 big 贴图时回落普通贴图', async (t) => {
  // overlay 80×80（单独缩放）；taikobigcircle 150×150 只给强物件用。
  const files = { ...HIT_CIRCLE_SKIN, 'taikohitcircleoverlay.png': pngOfSize(80, 80), 'taikobigcircle.png': pngOfSize(150, 150) }
  const snap = await legacyHook(t, files, [hitState(S, 0, SPEED), hitState(S, 1, SPEED, { isStrong: true }), drumRollState(S, S + 1000, 2, SPEED), drumRollState(S, S + 1000, 3, SPEED, { isStrong: true })])
  const normalSide = 187.5 * DEFAULT_SIZE
  const strongSide = 187.5 * DEFAULT_STRONG_SIZE
  for (const [hitIndex, rollIndex, side, nativeW, nativeH, overlayNative, label] of [
    [0, 2, normalSide, 100, 60, 80, '普通'],
    [1, 3, strongSide, 150, 150, 80, '强（taikobigcircle 存在；big overlay 缺失，回落普通 overlay）'],
  ] as const) {
    const hit = byIndex(snap, 'hit', hitIndex).taikoCircle!
    const head = byIndex(snap, 'drumroll', rollIndex).drumRoll!.head
    assert.ok(head, `${label}：应有头圆`)
    assert.ok(sameRect(head.base, hit.base), `${label}：头圆底色 ${JSON.stringify(head.base)} ≠ 同帧打击音符 ${JSON.stringify(hit.base)}`)
    assert.ok(near(w(head.base), nativeW * (side / 128)) && near(h(head.base), nativeH * (side / 128)), `${label}：头圆底色尺寸 ${w(head.base)}×${h(head.base)}`)
    assert.ok(head.overlay && hit.overlay, `${label}：头圆与打击音符都应有 overlay`)
    assert.ok(sameRect(head.overlay, hit.overlay), `${label}：头圆 overlay 与打击音符 overlay 同包围盒`)
    assert.ok(near(w(head.overlay), overlayNative * (side / 128)), `${label}：overlay 宽 ${w(head.overlay)}，应为 ${overlayNative * (side / 128)}`)
  }
})

test('18e（D241）：头圆画在主体与尾盖之上，颜色与主体、尾盖同一个出处；overlay 不染色', async (t) => {
  const { onCleanup } = installBrowserStubs(t)
  await withImportedSkin(onCleanup, { ...HIT_CIRCLE_SKIN, 'taikohitcircleoverlay.png': pngOfSize(80, 80), 'taiko-roll-end.png': pngOfSize(40, 80) }, '18e-fixture')
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([drumRollState(S, S + 1000, 0, SPEED)]), S)
  const visual = [...(renderer as unknown as { drumRollAssigned: Map<number, { container: { children: unknown[] }; legacyBody: { tint: number }; legacyTail: { tint: number }; headSprite: { tint: number; visible: boolean }; headOverlay: { tint: number; visible: boolean } }> }).drumRollAssigned.values()][0]!
  const order = visual.container.children
  assert.ok(order.indexOf(visual.headSprite) > order.indexOf(visual.legacyBody), '头圆在主体之上（官方 Depth = -2）')
  assert.ok(order.indexOf(visual.headSprite) > order.indexOf(visual.legacyTail), '头圆在尾盖之上')
  assert.ok(order.indexOf(visual.headOverlay) > order.indexOf(visual.headSprite), 'overlay 在头圆底色之上')
  assert.equal(visual.headSprite.tint, visual.legacyBody.tint, '头圆与主体同色（`DrawableDrumRoll.cs:199-205`：同一个 AccentColour）')
  assert.equal(visual.headSprite.tint, visual.legacyTail.tint, '头圆与尾盖同色')
  assert.equal(visual.headOverlay.tint, 0xffffff, 'overlay 不吃鼓卷的颜色（官方只给 backgroundLayer 上色，`LegacyCirclePiece.cs:151-154`）')
  assert.ok(visual.headSprite.visible && visual.headOverlay.visible)
})

test('18e（D241）：内置皮肤不画头圆（Argon 不处理 DrumRollHead，落到 Empty()）：读数 head = null，可视对象里头圆隐藏', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([hitState(S, 0, SPEED), drumRollState(S, S + 1000, 1, SPEED), drumRollState(S, S + 1000, 2, SPEED, { isStrong: true })]), S)
  const snap = readHook() as Hook
  for (const index of [1, 2]) {
    const roll = byIndex(snap, 'drumroll', index).drumRoll!
    assert.equal(roll.style, 'capsule')
    assert.equal(roll.head, null, `内置皮肤的鼓卷#${index} 不应有头圆`)
  }
  const visuals = (renderer as unknown as { drumRollAssigned: Map<number, { headSprite: { visible: boolean }; headOverlay: { visible: boolean } }> }).drumRollAssigned
  for (const v of visuals.values()) assert.ok(!v.headSprite.visible && !v.headOverlay.visible, '内置皮肤下头圆精灵隐藏')
})

test('18e（D241）：导入皮肤缺 taikohitcircle（只有 taiko-roll-middle）——不画头圆，不在导入主体上拼内置圆', async (t) => {
  const onlyMiddle = await legacyHook(t, { 'taiko-roll-middle.png': pngOfSize(64, 64) }, [drumRollState(S, S + 1000, 0, SPEED)])
  const roll = byIndex(onlyMiddle, 'drumroll', 0).drumRoll!
  assert.equal(roll.style, 'legacy')
  assert.equal(roll.head, null, '缺 taikohitcircle：没有头圆')
})

test('18e（D241）：导入皮肤只有 taikohitcircle、没有 taiko-roll-middle——鼓卷回落内置胶囊（官方 `TaikoLegacySkinTransformer.cs:115-117`），没有头圆', async (t) => {
  const snap = await legacyHook(t, { 'taikohitcircle.png': pngOfSize(100, 100) }, [drumRollState(S, S + 1000, 0, SPEED)])
  const roll = byIndex(snap, 'drumroll', 0).drumRoll!
  assert.equal(roll.style, 'capsule')
  assert.equal(roll.head, null)
})

test('18e（D241）：池化复用——头圆的尺寸随同一个可视对象上的新物件重算（强 ↔ 普通）', async (t) => {
  const { readHook, onCleanup } = installBrowserStubs(t)
  await withImportedSkin(onCleanup, { ...HIT_CIRCLE_SKIN }, '18e-fixture')
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([drumRollState(S, S + 1000, 0, SPEED, { isStrong: true })]), S)
  const strongW = w(byIndex(readHook() as Hook, 'drumroll', 0).drumRoll!.head!.base)
  assert.ok(near(strongW, 100 * ((187.5 * DEFAULT_STRONG_SIZE) / 128)), '先是强鼓卷')
  renderer.render(rulesetOf([]), S + 5000) // 回池
  renderer.render(rulesetOf([drumRollState(S, S + 1000, 0, SPEED)]), S) // 取回，变成普通鼓卷
  const normalW = w(byIndex(readHook() as Hook, 'drumroll', 0).drumRoll!.head!.base)
  assert.ok(near(normalW, 100 * ((187.5 * DEFAULT_SIZE) / 128)), `取回后头圆宽 ${normalW}，应为普通尺寸 ${100 * ((187.5 * DEFAULT_SIZE) / 128)}`)
})

test('18e（D230）：导入皮肤的打击音符尺寸规则不变，只是边长换成 0.475（贴图 100×100 → 100 × (barHeight × 0.475 / 128)）', async (t) => {
  const snap = await legacyHook(t, { 'taikohitcircle.png': pngOfSize(100, 100) }, [hitState(S, 0, SPEED)])
  const base = byIndex(snap, 'hit', 0).taikoCircle!.base
  const want = 100 * ((187.5 * DEFAULT_SIZE) / 128)
  assert.ok(near(w(base), want) && near(h(base), want), `导入皮肤的音符 ${w(base)}×${h(base)}，应为 ${want}`)
})
