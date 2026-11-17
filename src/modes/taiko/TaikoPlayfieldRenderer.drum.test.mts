// 18e（D250）：输入鼓面照官方 Argon 的样子——左右两个半鼓、中缝、只亮被敲那一象限的闪光，走游玩时间。
//
// 现象（修前，`TaikoPlayfieldRenderer`）：鼓面是 `taiko-kat`（蓝）与 `taiko-don`（红）两张贴图叠成的整圆，静止 alpha 0.75；`flashDrum` 把四个动作压成「咚 / 咔」两类，
// `updateDrumFlash` 让整圈按墙钟（`performance.now()`）亮 120 ms——动作带着的左右被丢掉，暂停与倍速也管不到它。
//
// 官方（`osu.Game.Rulesets.Taiko/Skinning/Argon/ArgonInputDrum.cs`，`pinned-b11b274d`）：
//   - 左右两个 `TaikoHalfDrum`（`:56-73`），各自 `Masking`（`:127`）；半鼓里按顺序是 咔底 `Gray(51)`（`:149`）、咔亮、咚底 `Gray(64)`、大小 `1 − rim_size`（`:171,173`）、咚亮；
//   - 中缝（`:74-99`）：圆形遮罩里的两条竖条，宽 `middle_split = 6`（`:46`）；外圈段 `Gray(38)`（`:86`），内盘段 `Gray(48)` 且高 `1 − rim_size`（`:94-96`）；
//   - 亮色（`:22-34`）：水平渐变 + 发光——咔 (227,248,255) → (198,245,255)、发光 (126,215,253) × 0.66（`:162`）；咚 (255,227,236) → (255,198,211)、发光 (255,147,199)；发光半径 50（`:163,185`）；
//   - 按下（`:195-218`）：只亮那一半的那一圈，`FadeTo(min(alpha + 0.5, 1), 40, OutQuint)` 接 `FadeOut(750, OutQuint)`；
//   - 时钟：鼓面在 `TaikoPlayfield` 里，`Playfield` 挂在 `FrameStabilityContainer` 之下（`DrawableRuleset.cs:177-187`）⇒ 闪光走游玩时间：暂停冻结，倍速按倍率缩墙钟时长；
//   - 后一次按下的 `FadeTo` 顶掉前一次还没开始的降段（`TargetGroupingTransformTracker.AddTransform`：「Remove all existing following transforms touching the same property」），
//     起点是按下那一刻的当前 alpha ⇒ 连按叠加、封顶 1；
//   - Single Tap：`TaikoModSingleTap.ApplyToDrawableRuleset` 把 `InputInterceptor` `Add` 到 `KeyBindingInputManager` 的末尾（`:49`），`KeyBindingContainer.KeyBindingInputQueue` 是反序的（`:68`），
//     `PropagatePressed` 用 `FirstOrDefault` 在第一个返回 true 的处理者处停下（`:322-345`）；拦截器 `OnPressed => !checkCorrectAction`（被拦的按键返回 true）排在 `TaikoHalfDrum` 之前 ⇒ 被拦的按键不闪。
//
// **预期值纪律**：下面的比例、颜色、时长与曲线全是官方源码字面值手写，不 import 渲染器里的常量；时序的几个关键值是手算的字面数（OutQuint(x) = 1 − (1 − x)⁵）。
// 读数全是钩子里的真实 Pixi 状态（世界包围盒、象限 alpha），颜色 / 渐变 / 发光读 stage 场景图里的填充样式：中缝是 `Graphics.context.instructions`，
// 底色与亮色圆盘（173 起是带抗锯齿的 `SmoothShapes`）读它画过的图元 `records`。
// 拔线（第二段）：象限压回咚 / 咔两类 → 「只亮被敲的那一象限」红；闪光改回墙钟 → 「走游玩时间」红；中缝不画 → 「中缝」红；鼓面改回 drumWidth / 0.62 → size 测试里「输入鼓面」红。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Sprite, type Graphics } from 'pixi.js'
import { SmoothShapes } from '../../engine/smoothShapesView.ts'
import type { SmoothFill } from '../../engine/smoothShapes.ts'
import type { DrumRollPixelRect, TaikoDrumReading } from '../shared/visibilityHook.ts'
import { resetSettingsStoreForTest } from '../../settings/store.ts'
import { createTaikoSingleTapGate } from '../../mods/taikoSingleTapGate.ts'
import { installBrowserStubs, officialBarHeight, officialLaneCentreY, rulesetOf, type TaikoHook } from './taikoRendererTestKit.mts'
import { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'
import { TaikoRuleset, type TaikoAction } from './TaikoRuleset.ts'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { RulesetInputEvent } from '../types.ts'

type Hook = TaikoHook & { readonly drum: TaikoDrumReading }

const S = 20_000
const SIZES = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 1024, height: 768 },
  { width: 1000, height: 1000 },
] as const
const ACTIONS: readonly TaikoAction[] = ['rimLeft', 'centreLeft', 'centreRight', 'rimRight']

function near(actual: number | null | undefined, want: number, tol = 1e-6): boolean {
  return typeof actual === 'number' && Math.abs(actual - want) <= tol
}
const w = (r: DrumRollPixelRect): number => r.right - r.left
const h = (r: DrumRollPixelRect): number => r.bottom - r.top

/** 一个渲染器 + 它的 stage（读场景图用）。 */
async function setup(t: TestContext, width = 1280, height = 720): Promise<{ renderer: TaikoPlayfieldRenderer; stage: Container; readHook: () => Hook; onCleanup: (fn: () => void) => void }> {
  const { readHook, onCleanup } = installBrowserStubs(t)
  const stage = new Container()
  const renderer = await TaikoPlayfieldRenderer.create(stage, width, height)
  t.after(() => renderer.dispose())
  return { renderer, stage, readHook: () => readHook() as Hook, onCleanup }
}

/** stage 里按标签找鼓面（18b 起 stage 里还有爆炸层、小节线层、代理层与飞出层，鼓面的下标不再固定）；它的子层顺序：左半、右半、中缝外圈段、中缝内盘段。半鼓的子层：咔底、咔闪光、咚底、咚闪光、遮罩。 */
function drumTree(stage: Container): { body: Container; left: Container; right: Container; splitOuter: Graphics; splitInner: Graphics } {
  const body = stage.children.find((c) => c.label === 'taiko-drum') as Container
  assert.ok(body, 'stage 里应有鼓面（标签 taiko-drum）')
  assert.equal(body.children.length, 4, '左半、右半、中缝外圈段、中缝内盘段')
  return { body, left: body.children[0] as Container, right: body.children[1] as Container, splitOuter: body.children[2] as Graphics, splitInner: body.children[3] as Graphics }
}

interface FillRead {
  readonly color: number
  readonly alpha: number
  /** 两色渐变（`SmoothShapes` 的填充）；纯色时 null。 */
  readonly gradient: Extract<SmoothFill, { direction: 'x' | 'y' }> | null
  readonly radius: number | null
}
/** 一个图形里全部填充：样式（颜色 / 不透明度 / 渐变）与圆的半径。`SmoothShapes` 读画过的图元，`Graphics` 读填充指令。 */
function fillsOf(g: Graphics | SmoothShapes): FillRead[] {
  if (g instanceof SmoothShapes) {
    return g.records.map((r) =>
      'color' in r.fill
        ? { color: r.fill.color, alpha: r.fill.alpha ?? 1, gradient: null, radius: r.kind === 'arc' ? r.radius : null }
        : { color: NaN, alpha: NaN, gradient: r.fill, radius: r.kind === 'arc' ? r.radius : null },
    )
  }
  type Ins = { action: string; data: { style: { color: number; alpha: number }; path: { shapePath: { shapePrimitives: { shape: { type?: string; radius?: number } }[] } } } }
  const out: FillRead[] = []
  for (const ins of g.context.instructions as unknown as Ins[]) {
    if (ins.action !== 'fill') continue
    const prim = ins.data.path.shapePath.shapePrimitives[0]
    out.push({ color: ins.data.style.color, alpha: ins.data.style.alpha, gradient: null, radius: prim?.shape.type === 'circle' ? (prim.shape.radius ?? null) : null })
  }
  return out
}
const rgb = (r: number, g: number, b: number): number => (r << 16) | (g << 8) | b

/** 官方 `Easing.OutQuint`：`1 − (1 − x)⁵`。 */
const outQuint = (x: number): number => 1 - Math.pow(1 - x, 5)

// ---------------------------------------------------------------------------------------------------------------------------------
// 结构与静止外观
// ---------------------------------------------------------------------------------------------------------------------------------

for (const { width, height } of SIZES) {
  test(`18e（D250）：${width}×${height} 静止时——左右两个半鼓以鼓面圆心为界，各是外圈的一半；中缝宽 6 单位（外圈段通高、内盘段高 0.7 × 外圈）；四个象限 alpha 都是 0`, async (t) => {
    const { renderer, readHook } = await setup(t, width, height)
    renderer.render(rulesetOf([]), S)
    const { drum } = readHook()
    const bar = officialBarHeight(width, height)
    const unit = bar / 200
    const drumUnit = 0.9 * unit // 官方 1 个鼓面局部单位（180 单位铺满 drumWidth，再整体 Scale 0.9）
    const centreX = 0.45 * bar
    const centreY = officialLaneCentreY(width, height)
    const rimR = 90 * drumUnit // 外圈半径 = 90 单位
    const centreR = rimR * 0.7 // 内盘 = 外圈 × (1 − rim_size)
    assert.ok(near(rimR, 0.405 * bar, 1e-9), '手算前提：外圈半径 = 0.405 × barHeight')

    // 两半：遮罩裁开之后的包围盒，在 x = 圆心 处相接，各占外圈的一半。
    assert.ok(near(drum.halves.left.right, centreX) && near(drum.halves.right.left, centreX), `两半应在鼓面圆心 x = ${centreX} 处相接：左半右缘 ${drum.halves.left.right}，右半左缘 ${drum.halves.right.left}`)
    assert.ok(near(drum.halves.left.left, centreX - rimR) && near(drum.halves.right.right, centreX + rimR), `左半左缘 ${drum.halves.left.left}、右半右缘 ${drum.halves.right.right}，应为 ${centreX} ∓ ${rimR}`)
    for (const [half, label] of [
      [drum.halves.left, '左半'],
      [drum.halves.right, '右半'],
    ] as const) {
      assert.ok(near(half.top, centreY - rimR) && near(half.bottom, centreY + rimR), `${label}竖直范围 [${half.top}, ${half.bottom}]，应为 ${centreY} ± ${rimR}`)
    }
    assert.ok(near(w(drum.rim), 2 * rimR) && near(w(drum.centre), 2 * centreR), '外圈 / 内盘整圆直径 = 0.81 × barHeight / × 0.7')

    // 中缝：宽 6 单位；外圈段 = 竖条 ∩ 外圈圆（通高，端点落在圆上），内盘段高 = 0.7 × 外圈直径。
    const splitW = 6 * drumUnit
    assert.ok(near(w(drum.split.outer), splitW) && near(w(drum.split.inner), splitW), `中缝宽 ${w(drum.split.outer)} / ${w(drum.split.inner)}，应为 6 单位 = ${splitW}`)
    // 竖条 ∩ 外圈圆：上下边是圆弧，最高 / 最低点在条的中线上（x = 0，y = ∓R），所以包围盒高 = 外圈直径。
    assert.ok(near(h(drum.split.outer), 2 * rimR), `中缝外圈段高 ${h(drum.split.outer)}，应为外圈直径 = ${2 * rimR}`)
    assert.ok(near(h(drum.split.inner), 2 * centreR), `中缝内盘段高 ${h(drum.split.inner)}，应为 0.7 × 外圈直径 = ${2 * centreR}`)
    for (const [r, label] of [
      [drum.split.outer, '中缝外圈段'],
      [drum.split.inner, '中缝内盘段'],
    ] as const) {
      assert.ok(near((r.left + r.right) / 2, centreX) && near((r.top + r.bottom) / 2, centreY), `${label}应居中于鼓面圆心 (${centreX}, ${centreY})`)
    }

    assert.deepEqual(drum.alpha, { rimLeft: 0, centreLeft: 0, centreRight: 0, rimRight: 0 }, '静止时四个象限的闪光层 alpha 都是 0')
  })
}

test('18e（D250）：静止底色与绘制顺序——咔底 Gray(51)、咚底 Gray(64)、中缝外圈段 Gray(38)、内盘段 Gray(48)；左右半鼓各一份，中缝画在两半之上，不再用 taiko-don / taiko-kat 贴图', async (t) => {
  const { stage } = await setup(t)
  const { left, right, splitOuter, splitInner } = drumTree(stage)
  // 半鼓子层：咔底、咔闪光、咚底、咚闪光、遮罩。
  for (const [half, label] of [
    [left, '左半'],
    [right, '右半'],
  ] as const) {
    assert.equal(half.children.length, 5, `${label}：咔底、咔闪光、咚底、咚闪光、遮罩`)
    assert.ok(half.mask, `${label}应带遮罩（官方 Masking = true）`)
    const rimBase = fillsOf(half.children[0] as SmoothShapes)
    const centreBase = fillsOf(half.children[2] as SmoothShapes)
    assert.deepEqual(rimBase.map((f) => [f.color, f.alpha]), [[51 * 0x010101, 1]], `${label}咔底应是 Gray(51)`)
    assert.deepEqual(centreBase.map((f) => [f.color, f.alpha]), [[64 * 0x010101, 1]], `${label}咚底应是 Gray(64)`)
    assert.equal((half.children[0] as Container).children.length, 0, '咔底是单个图形')
  }
  assert.deepEqual(fillsOf(splitOuter).map((f) => [f.color, f.alpha]), [[38 * 0x010101, 1]], '中缝外圈段应是 Gray(38)')
  assert.deepEqual(fillsOf(splitInner).map((f) => [f.color, f.alpha]), [[48 * 0x010101, 1]], '中缝内盘段应是 Gray(48)')
})

test('18e（D250）：亮色圆盘是水平渐变（咔 227,248,255 → 198,245,255；咚 255,227,236 → 255,198,211），铺满圆自己的包围盒；右半鼓的图形整体转 π（接缝落到被裁掉的一侧）、色标反过来，屏上看到的仍是 左 → 右 = 起色 → 止色', async (t) => {
  const { stage } = await setup(t)
  const { left, right } = drumTree(stage)
  for (const [half, label] of [
    [left, '左半'],
    [right, '右半'],
  ] as const) {
    const rimBody = (half.children[1] as Container).children[1] as SmoothShapes
    const centreBody = (half.children[3] as Container).children[1] as SmoothShapes
    for (const [g, from, to, name] of [
      [rimBody, rgb(227, 248, 255), rgb(198, 245, 255), '咔'],
      [centreBody, rgb(255, 227, 236), rgb(255, 198, 211), '咚'],
    ] as const) {
      assert.ok(g instanceof SmoothShapes, `${label}${name}亮色圆盘是带抗锯齿的图元（173：画布不开 MSAA）`)
      const fills = fillsOf(g)
      assert.equal(fills.length, 1, `${label}${name}亮色圆盘是单个填充`)
      const grad = fills[0]!.gradient
      assert.ok(grad, `${label}${name}亮色圆盘应是渐变填充`)
      // 水平：两端落在圆自己的左右外缘（官方 ColourInfo.GradientHorizontal 铺在这个 Circle 上；`smoothShapes.test.mts` 核了两端落在外缘）。
      assert.equal(grad.direction, 'x', '水平渐变')
      // 右半：图形转了 π，局部坐标里的「左 → 右」在屏上是「右 → 左」，所以局部是 止色 → 起色；屏上（世界坐标）左 → 右 = 起色 → 止色。
      const want = half === right ? [to, from] : [from, to]
      assert.deepEqual([grad.from, grad.to], want, `${label}${name}渐变两端`)
      assert.deepEqual([grad.fromAlpha ?? 1, grad.toAlpha ?? 1], [1, 1], `${label}${name}渐变不透明`)
      assert.ok(near(g.rotation, half === right ? Math.PI : 0, 1e-12), `${label}${name}亮色圆盘的旋转 ${g.rotation}，应为 ${half === right ? 'π（右半，接缝落到被裁掉的一侧）' : '0'}`)
    }
  }
})

test('18e（D250）：亮色圆盘的尺寸——咔亮 = 外圈、咚亮 = 内盘；发光是一个加色混合的精灵（不是一叠同心圆），颜色（咔 126,215,253 × 0.66；咚 255,147,199 × 1），铺满 [−(R + 50 单位), +(R + 50 单位)]，纹理是按 R / (R + 50) 烘的径向曲线', async (t) => {
  const { stage } = await setup(t, 1280, 720)
  const { left, right } = drumTree(stage)
  const bar = officialBarHeight(1280, 720)
  const drumUnit = 0.9 * (bar / 200)
  const rimR = 90 * drumUnit
  const centreR = rimR * 0.7
  const glowR = 50 * drumUnit
  for (const half of [left, right]) {
    for (const [flash, bodyR, glowColour, glowAlpha, name] of [
      [half.children[1] as Container, rimR, 126 * 0x010000 + 215 * 0x0100 + 253, 0.66, '咔'],
      [half.children[3] as Container, centreR, 255 * 0x010000 + 147 * 0x0100 + 199, 1, '咚'],
    ] as const) {
      assert.equal(flash.children.length, 2, `${name}闪光层：发光、亮色圆盘`)
      const glow = flash.children[0] as Sprite
      const body = flash.children[1] as SmoothShapes
      assert.ok(glow instanceof Sprite, `${name}发光应是一个精灵（一次加色混合；不是一叠同心圆，层层四舍五入会把外缘整层丢掉）`)
      assert.equal(glow.blendMode, 'add', `${name}发光应是加色混合（Glow 边缘效果 BlendingParameters.Additive）`)
      assert.ok(near(fillsOf(body)[0]!.radius, bodyR), `${name}亮色圆盘半径 ${fillsOf(body)[0]!.radius}，应为 ${bodyR}`)
      assert.equal(glow.tint, glowColour, `${name}发光颜色应是 ${glowColour.toString(16)}，实为 ${glow.tint.toString(16)}`)
      assert.ok(near(glow.alpha, glowAlpha, 1e-12), `${name}发光不透明度 ${glow.alpha}，应为 ${glowAlpha}`)
      // 精灵以圆心为中心、铺满 [−(R + G), +(R + G)]：外缘 = 圆边 + 50 单位。
      assert.ok(near(glow.anchor.x, 0.5) && near(glow.anchor.y, 0.5) && near(glow.x, 0) && near(glow.y, 0), `${name}发光应以圆心（容器原点）为中心`)
      assert.ok(near(glow.width, 2 * (bodyR + glowR), 1e-9) && near(glow.height, 2 * (bodyR + glowR), 1e-9), `${name}发光边长 ${glow.width}，应为 2 × (${bodyR} + 50 单位) = ${2 * (bodyR + glowR)}`)
      // 纹理是 R / (R + G) 的径向曲线：圆心纹素在平台上（255），平台比例之外 ρ = 0.5 × (1 + plateau) 处是 (1 − 0.5)² = 0.25（64），角上（ρ > 1）是 0。
      const source = glow.texture.source as { resource: Uint8Array; width: number; height: number; alphaMode: string }
      assert.equal(source.alphaMode, 'premultiplied-alpha', `${name}发光纹理是预乘白`)
      const n = source.width
      assert.equal(source.height, n)
      const px = (x: number, y: number): number => source.resource[(y * n + x) * 4 + 3]!
      assert.equal(px(n / 2, n / 2), 255, `${name}发光圆心纹素 = 255（圆内 = 发光 alpha 全量）`)
      assert.equal(px(0, 0), 0, `${name}发光角上纹素 = 0（ρ > 1）`)
      const plateau = bodyR / (bodyR + glowR)
      const rhoHalf = (1 + plateau) / 2 // 过渡段一半处：t = 0.5 → (1 − 0.5)² = 0.25
      const xHalf = Math.round(n / 2 + (rhoHalf * n) / 2 - 0.5) // 纹素中心 (x + 0.5) / n × 2 − 1 ≈ ρ，沿水平中线
      const want = 255 * 0.25
      assert.ok(Math.abs(px(xHalf, n / 2) - want) <= 8, `${name}发光 ρ ≈ ${rhoHalf.toFixed(3)} 处纹素 ${px(xHalf, n / 2)}，应约 ${want}（过渡段一半处 alpha = 0.25）`)
    }
  }
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 闪光时序（游玩时间）
// ---------------------------------------------------------------------------------------------------------------------------------

/** 手算的单按时序：起点 0 → 峰值 0.5（40 ms，OutQuint）→ 0（750 ms，OutQuint）。字面数：
 *  OutQuint(0.25) = 1 − 0.75⁵ = 0.7626953125；OutQuint(0.5) = 0.96875；降段 (1 − x)⁵：x = 0.1 → 0.59049，x = 0.5 → 0.03125，x = 0.75 → 0.0009765625。 */
const SINGLE_PRESS: readonly (readonly [elapsedMs: number, alpha: number])[] = [
  [0, 0],
  [10, 0.5 * 0.7626953125],
  [20, 0.5 * 0.96875],
  [40, 0.5],
  [40 + 75, 0.5 * 0.59049],
  [40 + 375, 0.5 * 0.03125],
  [40 + 562.5, 0.5 * 0.0009765625],
  [40 + 750, 0],
  [40 + 751, 0],
  [10_000, 0],
]

test('18e（D250）：手算前提——OutQuint 在升段（40 ms）与降段（750 ms）的几个取值', () => {
  assert.equal(outQuint(0.25), 0.7626953125)
  assert.equal(outQuint(0.5), 0.96875)
  assert.ok(near(1 - outQuint(0.1), 0.59049, 1e-12))
  assert.equal(1 - outQuint(0.5), 0.03125)
  assert.equal(1 - outQuint(0.75), 0.0009765625)
})

for (const action of ACTIONS) {
  test(`18e（D250）：按 ${action} 只亮它自己那一象限——峰值 0.5，40 ms OutQuint 升、750 ms OutQuint 降（读钩子里四个象限的 alpha，按游玩时间推进）；其余三块一直是 0`, async (t) => {
    const { renderer, readHook } = await setup(t)
    const start = 5000
    renderer.render(rulesetOf([]), start - 100)
    renderer.flashDrum(action, start)
    for (const [elapsed, want] of SINGLE_PRESS) {
      renderer.render(rulesetOf([]), start + elapsed)
      const { alpha } = readHook().drum
      for (const other of ACTIONS) {
        if (other === action) continue
        assert.equal(alpha[other], 0, `按 ${action} 后 +${elapsed} ms：${other} 应保持 0，实为 ${alpha[other]}`)
      }
      assert.ok(near(alpha[action], want, 1e-9), `按 ${action} 后 +${elapsed} ms：${action} 的 alpha ${alpha[action]}，应为 ${want}`)
    }
  })
}

test('18e（D250）：回落期间闪光层不可见（visible = false），亮起期间可见——不为 alpha 0 的象限付绘制代价', async (t) => {
  const { renderer, stage } = await setup(t)
  const { left } = drumTree(stage)
  const rimFlash = left.children[1] as Container
  renderer.render(rulesetOf([]), 1000)
  assert.equal(rimFlash.visible, false)
  renderer.flashDrum('rimLeft', 1000)
  renderer.render(rulesetOf([]), 1020)
  assert.equal(rimFlash.visible, true)
  renderer.render(rulesetOf([]), 1000 + 790)
  assert.equal(rimFlash.visible, false)
})

test('18e（D250）：连按叠加、封顶 1——升段起点 = 第二次按下那一刻的当前 alpha，终点 = min(起点 + 0.5, 1)；降段从新的峰值起算（顶掉第一次的降段）', async (t) => {
  const { renderer, readHook } = await setup(t)
  const alphaAt = (time: number): number => {
    renderer.render(rulesetOf([]), time)
    return readHook().drum.alpha.centreLeft
  }
  const t0 = 8000
  renderer.render(rulesetOf([]), t0 - 10)
  renderer.flashDrum('centreLeft', t0)
  assert.ok(near(alphaAt(t0 + 40), 0.5, 1e-9), '第一次按下后 40 ms：峰值 0.5')

  // 第二次在第一次的峰值处按下（t0 + 40）：起点 0.5，终点 min(1.0, 1) = 1。
  renderer.flashDrum('centreLeft', t0 + 40)
  assert.ok(near(alphaAt(t0 + 40), 0.5, 1e-9), '按下那一刻 alpha 还是 0.5（起点）')
  assert.ok(near(alphaAt(t0 + 40 + 10), 0.5 + 0.5 * 0.7626953125, 1e-9), '第二次按下后 10 ms：0.5 + 0.5 × OutQuint(0.25)')
  assert.ok(near(alphaAt(t0 + 80), 1, 1e-9), '第二次按下后 40 ms：峰值 1（两次叠加）')
  assert.ok(near(alphaAt(t0 + 80 + 75), 1 * 0.59049, 1e-9), '降段从新的峰值 1 起算（峰值在 t0 + 80，降段从那里开始）：+75 ms → 1 × (0.9)⁵')

  // 第三次在峰值 1 处再按：起点 1，终点 min(1.5, 1) = 1——封顶。
  renderer.flashDrum('centreLeft', t0 + 80)
  assert.ok(near(alphaAt(t0 + 80 + 20), 1, 1e-9), '封顶：升段起点 = 终点 = 1，一直是 1')
  assert.ok(near(alphaAt(t0 + 80 + 40), 1, 1e-9))

  // 降段中途再按：第四次在上一次峰值之后 375 ms（降段中点）按下，当前 alpha = 1 × 0.03125，起点 0.03125，终点 0.53125。
  const t4 = t0 + 80 + 40 + 375
  assert.ok(near(alphaAt(t4), 0.03125, 1e-9), '第三次峰值之后 375 ms：1 × 0.03125')
  renderer.flashDrum('centreLeft', t4)
  assert.ok(near(alphaAt(t4), 0.03125, 1e-9), '按下那一刻：当前 alpha 0.03125（起点）')
  assert.ok(near(alphaAt(t4 + 40), 0.53125, 1e-9), '40 ms 后：min(0.03125 + 0.5, 1) = 0.53125')
  assert.ok(near(alphaAt(t4 + 40 + 375), 0.53125 * 0.03125, 1e-9), '降段从 0.53125 起算：+375 ms → 0.53125 × 0.03125')
})

test('18e（D250）：进度只随游玩时间——墙钟乱跳不影响读数；暂停（trackTimeMs 不动）冻结在当前值', async (t) => {
  const { renderer, readHook } = await setup(t)
  const t0 = 3000
  renderer.render(rulesetOf([]), t0 - 1)
  renderer.flashDrum('rimRight', t0)
  // 墙钟：每次读都返回一个无关的、乱跳的值（渲染器若读它，读数会跟着乱）。
  let wall = 1e9
  t.mock.method(globalThis.performance, 'now', () => (wall += 123_457))
  renderer.render(rulesetOf([]), t0 + 20)
  const at20 = readHook().drum.alpha.rimRight
  assert.ok(near(at20, 0.5 * 0.96875, 1e-9), `+20 ms：${at20}`)
  // 暂停：同一个 trackTimeMs 连续渲染许多帧、墙钟过去十几个小时——alpha 不动。
  for (let i = 0; i < 50; i++) {
    renderer.render(rulesetOf([]), t0 + 20)
    assert.equal(readHook().drum.alpha.rimRight, at20, `暂停第 ${i} 帧：alpha 应冻结`)
  }
  // 暂停期间在别的时刻继续：只由 trackTimeMs 决定。
  renderer.render(rulesetOf([]), t0 + 40 + 375)
  assert.ok(near(readHook().drum.alpha.rimRight, 0.5 * 0.03125, 1e-9))
})

test('18e（D250）：倍速下墙钟时长按倍率缩——游玩时间走 1.5 倍（DT），升到峰值只要 40 / 1.5 ms 墙钟，降完只要 790 / 1.5 ms 墙钟；0.75 倍（HT）则拉长到 4/3', async (t) => {
  const { renderer, readHook } = await setup(t)
  for (const [rate, label] of [
    [1.5, 'DT'],
    [0.75, 'HT'],
  ] as const) {
    const t0 = 1000
    renderer.render(rulesetOf([]), t0 - 1)
    renderer.flashDrum('centreRight', t0)
    // 游玩时间 = 起点 + 墙钟已过时间 × 倍率；读的是这个函数在给定墙钟时刻的游玩时间。
    const trackAtWall = (wallMs: number): number => t0 + wallMs * rate
    renderer.render(rulesetOf([]), trackAtWall(40 / rate))
    assert.ok(near(readHook().drum.alpha.centreRight, 0.5, 1e-9), `${label}：墙钟 ${40 / rate} ms（= 40 / ${rate}）时应到峰值 0.5`)
    renderer.render(rulesetOf([]), trackAtWall((40 + 375) / rate))
    assert.ok(near(readHook().drum.alpha.centreRight, 0.5 * 0.03125, 1e-9), `${label}：降段中点（游玩时间 +375 ms）= 墙钟 ${(40 + 375) / rate} ms`)
    renderer.render(rulesetOf([]), trackAtWall(790 / rate))
    assert.equal(readHook().drum.alpha.centreRight, 0, `${label}：墙钟 ${790 / rate} ms 时降完`)
  }
  // 比值：DT 的总墙钟时长 = 非 DT 的 2/3。
  assert.ok(near(790 / 1.5, (790 * 2) / 3, 1e-9))
})

test('18e（D250）：回退到按下之前（seek 回去）——这次闪光属于未来，丢弃；再走过同一时刻不会重新亮起', async (t) => {
  const { renderer, readHook } = await setup(t)
  renderer.render(rulesetOf([]), 4999)
  renderer.flashDrum('rimLeft', 5000)
  renderer.render(rulesetOf([]), 5020)
  assert.ok(readHook().drum.alpha.rimLeft > 0.4)
  renderer.render(rulesetOf([]), 4000) // 回退
  assert.equal(readHook().drum.alpha.rimLeft, 0)
  renderer.render(rulesetOf([]), 5020) // 再走过
  assert.equal(readHook().drum.alpha.rimLeft, 0, '被丢弃的闪光不应在再次走过时复活')
})

test('18e（D250）：快进（seek 越过降段）——alpha 直接是 0，且之后不再亮', async (t) => {
  const { renderer, readHook } = await setup(t)
  renderer.render(rulesetOf([]), 4999)
  renderer.flashDrum('rimRight', 5000)
  renderer.render(rulesetOf([]), 60_000)
  assert.equal(readHook().drum.alpha.rimRight, 0)
  renderer.render(rulesetOf([]), 5020)
  assert.equal(readHook().drum.alpha.rimRight, 0, '越过降段之后这次闪光已结束')
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 真实输入路径：attachInput → 键盘事件 → 象限闪光（含 Single Tap、暂停闸门）
// ---------------------------------------------------------------------------------------------------------------------------------

function keyEvent(type: 'keydown' | 'keyup', code: string): Event {
  const e = new Event(type)
  Object.defineProperty(e, 'code', { value: code })
  Object.defineProperty(e, 'repeat', { value: false })
  Object.defineProperty(e, 'timeStamp', { value: performance.now() })
  return e
}

/** 25e：鼓面闪光只由 ruleset 的输入通知驱动（`Gameplay.svelte` 把 `ruleset.setInputListener` 转给 `renderer.onRulesetInput`）——
 *  这里用真实的 `TaikoRuleset`（唯一的物件远在 30000，按键都判不到它）接同样的线，所以真实键盘、回放与自动游玩走的是同一个入口。 */
function ruleset25e(renderer: TaikoPlayfieldRenderer): { ruleset: TaikoRuleset; notified: RulesetInputEvent<TaikoAction>[] } {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(parseBeatmap('osu file format v14\n\n[General]\nMode: 1\n\n[Difficulty]\nHPDrainRate:5\nCircleSize:5\nOverallDifficulty:5\nApproachRate:5\nSliderMultiplier:1.4\nSliderTickRate:1\n\n[HitObjects]\n256,192,30000,1,0,0:0:0:0:\n', { onWarning: () => {} }))
  const notified: RulesetInputEvent<TaikoAction>[] = []
  ruleset.setInputListener((e) => {
    notified.push(e)
    renderer.onRulesetInput(e)
  })
  return { ruleset, notified }
}

/** 装一个真实的 `attachInput`：窗口是桩的 `EventTarget`（`installBrowserStubs`），时钟固定在 `clockMs`、倍率 0（⇒ 事件排队延迟项恒为 0，按下的游玩时间 = `clockMs`）。 */
async function withInput(
  t: TestContext,
): Promise<{ renderer: TaikoPlayfieldRenderer; notified: RulesetInputEvent<TaikoAction>[]; readHook: () => Hook; press: (code: string) => void; release: (code: string) => void; setClock: (ms: number) => void; detach: () => void }> {
  const { renderer, readHook, onCleanup } = await setup(t)
  onCleanup(() => resetSettingsStoreForTest())
  let clockMs = 0
  const clock = { getCurrentTimeMs: () => clockMs, currentRate: 0 }
  const target = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect }) as unknown as HTMLElement
  const { ruleset, notified } = ruleset25e(renderer)
  const handle = renderer.attachInput(target, clock as never, ruleset)
  onCleanup(() => handle.detach()) // 桩还装着 window 时先摘监听
  const win = (globalThis as unknown as { window: EventTarget }).window
  return {
    renderer,
    notified,
    readHook,
    press: (code) => win.dispatchEvent(keyEvent('keydown', code)),
    release: (code) => win.dispatchEvent(keyEvent('keyup', code)),
    setClock: (ms) => {
      clockMs = ms
    },
    detach: () => handle.detach(),
  }
}

test('18e（D250）：真实按键 → 对应象限——默认键位 D = rimLeft、F = centreLeft、J = centreRight、K = rimRight；闪光从按下那一刻的游玩时间起算', async (t) => {
  const { renderer, readHook, press, release, setClock } = await withInput(t)
  for (const [code, action] of [
    ['KeyD', 'rimLeft'],
    ['KeyF', 'centreLeft'],
    ['KeyJ', 'centreRight'],
    ['KeyK', 'rimRight'],
  ] as const) {
    setClock(10_000)
    renderer.render(rulesetOf([]), 9_999) // 清掉上一轮
    renderer.render(rulesetOf([]), 60_000)
    press(code)
    renderer.render(rulesetOf([]), 10_040)
    const { alpha } = readHook().drum
    assert.ok(near(alpha[action], 0.5, 1e-9), `${code} 后 40 ms：${action} 的 alpha ${alpha[action]}，应为 0.5`)
    for (const other of ACTIONS) if (other !== action) assert.equal(alpha[other], 0, `${code}：${other} 应保持 0`)
    release(code)
  }
})

test('18e（D250）：暂停闸门——setInputEnabled(false) 期间的按键不闪（与官方暂停时输入不下发一致）', async (t) => {
  const { renderer, readHook, press, setClock } = await withInput(t)
  setClock(2000)
  renderer.render(rulesetOf([]), 1999)
  renderer.setInputEnabled(false)
  press('KeyF')
  renderer.render(rulesetOf([]), 2040)
  assert.deepEqual(readHook().drum.alpha, { rimLeft: 0, centreLeft: 0, centreRight: 0, rimRight: 0 })
})

test('18e（D250）：Single Tap 拦下的按键不闪（官方拦截器排在鼓面之前、被拦返回 true）——F 被接受（锁定咚道）后 J 被拦，centreRight 保持 0；咔道独立，D 照常亮', async (t) => {
  const { renderer, notified, readHook, press, release, setClock } = await withInput(t)
  renderer.setSingleTapGate(createTaikoSingleTapGate([]))
  setClock(7000)
  renderer.render(rulesetOf([]), 6999)
  press('KeyF')
  release('KeyF')
  press('KeyJ') // 咚道已锁在 centreLeft：centreRight 被拦
  press('KeyD') // 咔道还没锁：rimLeft 被接受
  renderer.render(rulesetOf([]), 7040)
  const { alpha } = readHook().drum
  assert.ok(near(alpha.centreLeft, 0.5, 1e-9), `被接受的 F：centreLeft ${alpha.centreLeft}`)
  assert.equal(alpha.centreRight, 0, 'Single Tap 拦下的 J 不应闪')
  assert.ok(near(alpha.rimLeft, 0.5, 1e-9), `咔道独立：D 被接受，rimLeft ${alpha.rimLeft}`)
  assert.equal(alpha.rimRight, 0)
  // 25e：被拦下的 J 仍交给 ruleset（带 blocked），按键计数器经通知数它；鼓面不亮是渲染器按 blocked 不闪。
  assert.deepEqual(
    notified.filter((e) => e.type === 'press').map((e) => [e.action, e.blocked === true]),
    [
      ['centreLeft', false],
      ['centreRight', true],
      ['rimLeft', false],
    ],
  )
})

test('51 R1（P1-42）：Single Tap 的键道锁不因时钟回拨而清空——官方 TaikoModSingleTap.Update 只在非游玩时段清锁，没有倒放分支', async (t) => {
  const { renderer, notified, press, release, setClock } = await withInput(t)
  renderer.setSingleTapGate(createTaikoSingleTapGate([]))
  setClock(7000)
  renderer.render(rulesetOf([]), 6999)
  press('KeyF') // 咚道锁在 centreLeft
  release('KeyF')
  renderer.render(rulesetOf([]), 7040)
  renderer.render(rulesetOf([]), 6500) // 时钟回拨
  press('KeyJ')
  assert.deepEqual(
    notified.filter((e) => e.type === 'press').map((e) => [e.action, e.blocked === true]),
    [
      ['centreLeft', false],
      ['centreRight', true],
    ],
  )
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 25e：闪光只由 ruleset 的输入通知驱动（`renderer.onRulesetInput`）——真实键盘、回放与自动游玩同一个入口，各只闪一次
// ---------------------------------------------------------------------------------------------------------------------------------

test('25e：onRulesetInput 的按下点亮对应象限（时刻取通知里的 timeMs）；被拦下的按下与松开都不亮', async (t) => {
  const { renderer, readHook } = await setup(t)
  renderer.render(rulesetOf([]), 4000)
  renderer.onRulesetInput({ type: 'press', action: 'rimRight', timeMs: 5000 })
  renderer.onRulesetInput({ type: 'press', action: 'centreLeft', timeMs: 5000, blocked: true })
  renderer.onRulesetInput({ type: 'release', action: 'rimLeft', timeMs: 5000 })
  renderer.render(rulesetOf([]), 5040)
  const { alpha } = readHook().drum
  assert.ok(near(alpha.rimRight, 0.5, 1e-9), `rimRight ${alpha.rimRight}`)
  assert.deepEqual([alpha.rimLeft, alpha.centreLeft, alpha.centreRight], [0, 0, 0])
})

test('25e：真实键盘敲一下，鼓面只闪一次（flashDrum 只被通知调一次；渲染器自己的按键处理不再直接调）', async (t) => {
  const { renderer, notified, press, release, setClock } = await withInput(t)
  let calls = 0
  const original = renderer.flashDrum.bind(renderer)
  renderer.flashDrum = (action, ms) => {
    calls++
    original(action, ms)
  }
  setClock(3000)
  renderer.render(rulesetOf([]), 2999)
  press('KeyK')
  release('KeyK')
  assert.equal(calls, 1)
  assert.equal(notified.filter((e) => e.type === 'press').length, 1, 'ruleset 对这一下只通知一次')
})
