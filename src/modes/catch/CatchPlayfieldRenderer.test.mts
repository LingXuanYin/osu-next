// 核实报告第 2 条：贴图路径下香蕉之前被错误地按连击色 tint（引错出处，反了）。这里用纯函数单测
// 直接锁死"banana 的贴图 tint 与谱面连击色无关"这条行为——不用端到端（`BananaShower` 的 x 坐标
// 用 `rng.NextDouble() * WIDTH` 随机，像素采样点不固定，端到端成本/收益比很差），纯函数覆盖同样
// 能被"改回连击色 tint"这个变异精确测出来。
//
// 出处：`Banana.cs:33-48`（`IHasComboInformation.GetComboColour` 覆盖，固定
// `Color4(255,240,0)`/`Color4(255,192,0)`/`Color4(214,221,28)` 三色，`$OW_REF_ROOT/osu`
// `pinned-b11b274d`）、`.scratch/rebuild/drafts/03-catch.md:266-269`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  texturedKindColour,
  comboColourTint,
  BANANA_COLOURS,
  catcherOriginYFraction,
  kindRadius,
  texturedKindSize,
  resolveCatcherVisual,
  catcherFrameLengthMs,
  catcherFrameIndex,
  hyperDashCatcherTint,
  fallPositionY,
  computeTransform,
  toCanvas,
  edgeGlowFactor,
  edgeGlowExtent,
  bakeGlowAlpha,
  SPAWN_Y,
  CATCHER_LINE_Y,
} from './CatchPlayfieldRenderer.ts'
import * as catchFall from './catchFall.ts'
import * as catchTransform from './catchTransform.ts'
import * as catchGlow from './catchGlow.ts'
import * as catchHyperTint from './catchHyperTint.ts'
import { nextInt } from './statelessRng.ts'
import { csScaleNoFudge } from './geometry.ts'
import type { CatcherVisual } from './skinTextureBridge.ts'

// 39c 修复轮 2：`bananaColour` 从「comboColourIndex % 3 近似」换成真实 `StatelessRNG.NextInt(3,
// RandomSeed)`——`RandomSeed = (int)StartTime`（`CatchHitObject.cs:147`），本仓传的是
// `texturedKindColour` 的第 5 个参数 `timeMs`（= `CatchGameplayObject.time`，同一个量）。
// 测试用独立算好的 `nextInt(3, Math.trunc(timeMs))` 反推期望下标，不是照抄实现——`statelessRng.ts`
// 已经用交叉实现验证过算法本身，这里只验证"banana 分支确实调用了它、且传的种子是 timeMs"。

/** 48g：物件的两种连击序号（`indexInBeatmap` 给玩家层 / 内置层、`comboIndexWithOffsets` 给谱面层）；这里两者取同一个数，只用来让颜色随它变。 */
const combo = (i: number) => ({ indexInBeatmap: i, comboIndexWithOffsets: i })

test('texturedKindColour(banana, ...) 恒落在官方固定三色表里，且按 timeMs（=RandomSeed）确定性选色，不随连击序号变', () => {
  for (const timeMs of [0, 1, 1000, 1337, 8000, 12000.7, -50]) {
    const colour = texturedKindColour('banana', combo(0), timeMs)
    assert.ok(
      (BANANA_COLOURS as readonly number[]).includes(colour),
      `timeMs=${timeMs} 的香蕉贴图 tint 应该落在 ${JSON.stringify(BANANA_COLOURS)} 里，实际 0x${colour.toString(16)}`,
    )
    // 精确锁死种子来源：期望下标由独立调用 `nextInt(3, Math.trunc(timeMs))` 算出，与实现内部
    // 用的是同一个纯函数但不是同一次调用（抓不住"传参传错"，但能抓住"完全没调用/调用参数错"）。
    const expectedColour = BANANA_COLOURS[nextInt(BANANA_COLOURS.length, Math.trunc(timeMs))]!
    assert.strictEqual(colour, expectedColour, `timeMs=${timeMs}：应该等于 nextInt(3, Math.trunc(timeMs)) 选出的颜色`)
    // 连击序号不同、timeMs 相同 ⇒ 颜色必须相同（回归锁：不能退回连击序号近似）。
    const withDifferentCombo = texturedKindColour('banana', combo(7), timeMs)
    assert.strictEqual(withDifferentCombo, colour, `timeMs=${timeMs}：改变连击序号不应该影响香蕉颜色`)
    // 与连击色 tint 正交（同 39b/39c 既有断言纪律）。
    assert.notStrictEqual(colour, comboColourTint(combo(0)), `timeMs=${timeMs}：香蕉贴图 tint 不应该等于谱面连击色 tint（Banana.cs 覆盖了 GetComboColour）`)
  }
})

test('texturedKindColour(banana, ...) 不同 timeMs 至少产出两种不同颜色（不是恒定单值，证明真的在按种子变化）', () => {
  const colours = new Set<number>()
  for (let timeMs = 0; timeMs < 50; timeMs++) colours.add(texturedKindColour('banana', combo(0), timeMs))
  assert.ok(colours.size > 1, `50 个连续 timeMs 应该覆盖不止一种颜色，实际只有 ${colours.size} 种：${JSON.stringify([...colours])}`)
})

// 19f-a（D65）：旧断言「香蕉 miss 恒为灰 0x555555」作废（旧值 0x555555 → 新值 = 同一个 `nextInt(3, 种子)` 选出的香蕉色）。
// 理由：官方 catch 没有任何漏接变色（`DrawableCatchHitObject.UpdateHitStateTransforms` 的 Miss 只有 FadeOut）。
// `texturedKindColour` 已不再接收 `judged`/`isMiss`——颜色在判定前后是同一个值是由签名保证的，这里钉的是「值本身仍是种子选色」。
test('texturedKindColour(banana) 漏接前后同色：就是 nextInt(3, 种子) 选出的香蕉色，不再有 0x555555（D65）', () => {
  const colour = texturedKindColour('banana', combo(0), 1234)
  assert.notStrictEqual(colour, 0x555555)
  assert.strictEqual(colour, BANANA_COLOURS[nextInt(BANANA_COLOURS.length, 1234)]!)
})

test('texturedKindColour(fruit/droplet, ...) 仍然直接用连击色 tint（与 banana 分支互不影响，timeMs 不影响非 banana 分支）', () => {
  for (const kind of ['fruit', 'droplet', 'tinyDroplet'] as const) {
    for (let i = 0; i < 4; i++) {
      assert.strictEqual(texturedKindColour(kind, combo(i), 9999), comboColourTint(combo(i)), `kind=${kind} 连击序号 ${i} 应该直接用连击色 tint`)
    }
  }
})

// 22l：Synesthesia 的强调色顶替连击色（官方 SY 每帧把 `AccentColour` 覆盖掉，`CatchModSynesthesia.cs:52-57`）；`accentTint` 为 null（不开 SY，或香蕉）则一切照旧。
test('texturedKindColour：accentTint 非空时顶替连击色（fruit / droplet / tinyDroplet），null 时与原来逐位相同（含香蕉的固定三色）', () => {
  for (const kind of ['fruit', 'droplet', 'tinyDroplet'] as const) {
    assert.strictEqual(texturedKindColour(kind, combo(2), 1500, 0xe0435c), 0xe0435c, kind)
    assert.strictEqual(texturedKindColour(kind, combo(2), 1500, null), comboColourTint(combo(2)), kind)
  }
  assert.strictEqual(texturedKindColour('banana', combo(2), 1234, null), BANANA_COLOURS[nextInt(BANANA_COLOURS.length, 1234)]!)
})

// 核实报告第 3 条（第 0 轮）：接盘贴图之前用 `anchor.set(0.5)` 整体居中骑在判定线上，官方
// `LegacyCatcher.cs:14-15,30` 是 `TopCentre` + `OriginPosition.Y = 16`（贴图从判定线上方 16px
// 处向下悬挂）。核实报告第 1 轮复核第 3 条：修复轮 1 用的是原生**宽度**，轴算反了——`16` 是
// `OriginPosition` 的 Y 分量，必须除原生**高度**；`Math.min(0.95, ...)` 封顶也没有官方出处，
// 一并去掉。`catcherOriginYFraction` 现在的入参语义是 `nativeHeightPx`。
test('catcherOriginYFraction：贴图从判定线上方 16px（原生高度）处悬挂，不是整体居中（0.5），且不封顶', () => {
  // 64×32 夹具（核实报告第 1 轮复核第 3 条实测用例）：16/32=0.5 精确落在几何中心之上一点。
  assert.strictEqual(catcherOriginYFraction(32), 0.5)

  // 一批合理的接盘原生贴图高度（stable 典型接盘图纵向通常比横向窄，量级更小）。
  for (const nativeHeightPx of [8, 16, 32, 48, 64, 106.75, 128]) {
    const fraction = catcherOriginYFraction(nativeHeightPx)
    assert.ok(fraction > 0, `nativeHeightPx=${nativeHeightPx}: fraction=${fraction} 应该 > 0`)
    // 核心回归锁：绝不能退回旧版的整体居中（0.5）——16px 除以任何 >32px 的合理接盘高度都严格小于
    // 0.5，回归成 0.5 会被这里精确抓到。
    if (nativeHeightPx > 32) {
      assert.ok(fraction < 0.5, `nativeHeightPx=${nativeHeightPx}: fraction=${fraction} 不应该 >= 0.5（那是旧版"整体居中骑在判定线上"的缺陷值）`)
    }
  }

  // 不封顶：官方 `OriginPosition` 没有任何范围钳制，极小高度应该产出 >1 的 anchor 分数
  // （修复轮 1 的 `Math.min(0.95, ...)` 已按核实报告第 1 轮复核第 3 条去掉，没有官方出处）。
  assert.strictEqual(catcherOriginYFraction(1), 16)
  assert.strictEqual(catcherOriginYFraction(8), 2)
})

// 39c 修复轮 3：`kindRadius` 从"每种物件各自写死的半径"改成按官方 `CatchHitObject.cs:155`
// `Scale=CalculateScaleFromCircleSize(CS)` 推导——出处见该函数头注释。这里独立算好期望值
// （`OBJECT_RADIUS(64) × csScaleNoFudge(CS) × ScaleFactor`），不是照抄实现内部的同一条表达式。
function fakeVisual(): CatcherVisual {
  return { frames: [], scale: 1 }
}

test('kindRadius：banana 与 fruit 同半径，droplet 是它们的 1/4（官方 DropletPiece.cs:16 固定 Size=OBJECT_RADIUS/2），tinyDroplet 是 1/8', () => {
  for (const cs of [0, 2, 4, 5, 7, 10]) {
    const expectedBase = 64 * csScaleNoFudge(cs)
    assert.ok(Math.abs(kindRadius('fruit', cs) - expectedBase) < 1e-6, `cs=${cs} fruit`)
    assert.equal(kindRadius('banana', cs), kindRadius('fruit', cs), `cs=${cs}：banana 应该与 fruit 同半径`)
    assert.ok(Math.abs(kindRadius('droplet', cs) - expectedBase / 4) < 1e-6, `cs=${cs}：droplet 应该是 fruit 的 1/4`)
    assert.ok(Math.abs(kindRadius('tinyDroplet', cs) - expectedBase / 8) < 1e-6, `cs=${cs}：tinyDroplet 应该是 fruit 的 1/8`)
  }
})

test('kindRadius：CS 越大半径越小（官方缩放公式是负相关，CS=10 时最小）', () => {
  const small = kindRadius('fruit', 0)
  const large = kindRadius('fruit', 10)
  assert.ok(large < small, `CS=10 的半径(${large}) 应该小于 CS=0 的半径(${small})`)
})

// 39c 修复轮 5（核实报告第 4 轮复核第 3 条）：导入贴图路径的 `texturedKindSize` 与上面 `kindRadius`
// 是两条独立公式（修复轮 4 起分家；19f-b 起渲染器不再用 `kindRadius` 画任何东西，它只剩给测试换算果实半径的导出），
// droplet/tinyDroplet 在贴图路径里的 0.8 系数
// （`LegacyDropletPiece.cs:16` `Scale = 0.8`，`texturedKindPieceScale`）此前完全没有单测覆盖——
// 拔掉它（恒返回 1）单测和端到端都测不出来（核实报告 MC）。用同一张原生贴图对比 fruit/banana
// （没有覆写 Scale，系数 1）与 droplet/tinyDroplet（系数 0.8），排除 `kindFallbackRadius`（官方
// `Default` 命名空间的基准半径，droplet 是 fruit 的 1/4）的干扰。
test('texturedKindSize：droplet/tinyDroplet 的导入贴图显示尺寸带官方 0.8 系数（LegacyDropletPiece.cs:16 Scale=0.8），banana 与 fruit 相同', () => {
  const native = 100
  for (const cs of [0, 4, 10]) {
    const fruitSize = texturedKindSize('fruit', native, native, 1, cs)
    const bananaSize = texturedKindSize('banana', native, native, 1, cs)
    const dropletSize = texturedKindSize('droplet', native, native, 1, cs)
    const tinySize = texturedKindSize('tinyDroplet', native, native, 1, cs)
    assert.equal(bananaSize.width, fruitSize.width, `cs=${cs}：banana 导入贴图尺寸应该与 fruit 相同（都没有覆写 Scale）`)
    assert.ok(Math.abs(dropletSize.width - fruitSize.width * 0.8) < 1e-6, `cs=${cs}：droplet(${dropletSize.width}) 应该是 fruit(${fruitSize.width}) 的 0.8 倍`)
    assert.ok(Math.abs(tinySize.width - fruitSize.width * 0.8 * 0.5) < 1e-6, `cs=${cs}：tinyDroplet(${tinySize.width}) 应该是 fruit 的 0.8×0.5=0.4 倍`)
  }
})

// 39c 修复轮 3：`resolveCatcherVisual`——官方 `CatchLegacySkinTransformer.cs:112-122` 的优先级：
// version<2.3 且有旧式贴图时整体排在新式之前；否则新式优先（idle 存在即视为"有新式"，具体状态
// 贴图缺失时回落 idle）；两条都没有时 undefined。
test('resolveCatcherVisual：Version<2.3 且同时有旧式与新式贴图时，官方选旧式（不是新式优先）', () => {
  const oldVisual = fakeVisual()
  const idleVisual = fakeVisual()
  const map = new Map<string, CatcherVisual>([
    ['fruit-ryuuta', oldVisual],
    ['fruit-catcher-idle', idleVisual],
  ])
  assert.strictEqual(resolveCatcherVisual(map, 'idle', 2.0), oldVisual)
  assert.strictEqual(resolveCatcherVisual(map, 'fail', 2.0), oldVisual, 'Version<2.3 时旧式接盘不分状态，恒用同一张')
})

test('resolveCatcherVisual：Version>=2.3 时即使有旧式贴图也优先新式', () => {
  const oldVisual = fakeVisual()
  const idleVisual = fakeVisual()
  const map = new Map<string, CatcherVisual>([
    ['fruit-ryuuta', oldVisual],
    ['fruit-catcher-idle', idleVisual],
  ])
  assert.strictEqual(resolveCatcherVisual(map, 'idle', 2.3), idleVisual)
})

test('resolveCatcherVisual：Version<2.3 但没有旧式贴图时，落到新式（官方 if 分支内层条件不满足直接跳过整个 if）', () => {
  const idleVisual = fakeVisual()
  const map = new Map<string, CatcherVisual>([['fruit-catcher-idle', idleVisual]])
  assert.strictEqual(resolveCatcherVisual(map, 'idle', 1.0), idleVisual)
})

test('resolveCatcherVisual：新式存在 idle 但缺少具体状态贴图时回落 idle；两条链都没有时 undefined', () => {
  const idleVisual = fakeVisual()
  const map = new Map<string, CatcherVisual>([['fruit-catcher-idle', idleVisual]])
  assert.strictEqual(resolveCatcherVisual(map, 'kiai', 2.3), idleVisual)
  assert.strictEqual(resolveCatcherVisual(new Map(), 'idle', 2.3), undefined)
})

test('resolveCatcherVisual：新式有具体状态贴图时优先用它，不是恒回落 idle', () => {
  const idleVisual = fakeVisual()
  const kiaiVisual = fakeVisual()
  const map = new Map<string, CatcherVisual>([
    ['fruit-catcher-idle', idleVisual],
    ['fruit-catcher-kiai', kiaiVisual],
  ])
  assert.strictEqual(resolveCatcherVisual(map, 'kiai', 2.3), kiaiVisual)
})

// 39c 修复轮 3：`catcherFrameLengthMs`——官方 `LegacySkinExtensions.getFrameLength`（`:227-240`）。
test('catcherFrameLengthMs：AnimationFramerate 声明了正数时用 1000/rate；未声明或非正数时退回 1000/帧数', () => {
  assert.equal(catcherFrameLengthMs(4, '20'), 50)
  assert.equal(catcherFrameLengthMs(4, undefined), 250)
  assert.equal(catcherFrameLengthMs(4, '0'), 250, '声明了 0 不算"正数"，应该退回 1000/帧数')
  assert.equal(catcherFrameLengthMs(4, '-5'), 250)
  assert.equal(catcherFrameLengthMs(4, 'not-a-number'), 250)
})

// 39c 修复轮 3：`catcherFrameIndex`——纯函数按 trackTimeMs 选帧，seek 安全（同一 trackTimeMs 恒
// 给出同一帧号）。
test('catcherFrameIndex：单帧恒返回 0；多帧按时间循环，不越界', () => {
  assert.equal(catcherFrameIndex(12345, 1, 100), 0)
  assert.equal(catcherFrameIndex(0, 4, 100), 0)
  assert.equal(catcherFrameIndex(99, 4, 100), 0)
  assert.equal(catcherFrameIndex(100, 4, 100), 1)
  assert.equal(catcherFrameIndex(350, 4, 100), 3)
  assert.equal(catcherFrameIndex(400, 4, 100), 0, '循环回第 0 帧')
  assert.equal(catcherFrameIndex(-500, 4, 100), 0, '负数时间（理论上不该发生，但不能抛错/越界）钳到 0')
})

test('catcherFrameIndex：同一 trackTimeMs 重复调用给出相同结果（seek 安全，不依赖调用顺序/次数）', () => {
  const a = catcherFrameIndex(725, 6, 83)
  const b = catcherFrameIndex(725, 6, 83)
  assert.equal(a, b)
})

test('hyperDashCatcherTint：从未切换过（transitionStartMs=null）时恒为目标色，不需要渐变', () => {
  const hyperColour = 0xff8c00
  assert.equal(hyperDashCatcherTint(false, null, 0, 5000, hyperColour), 0xffffff, '从未切换过、当前不在 hyperdash：应为白色')
  assert.equal(hyperDashCatcherTint(true, null, 0, 5000, hyperColour), hyperColour, '从未切换过但当前在 hyperdash（理论上不会发生，防御性核对）：应为目标色')
})

test('hyperDashCatcherTint：180ms OutQuint 渐变（线性空间插值）——起点/终点字节精确，中途按官方公式手算的值锁死曲线/时长/插值空间三者', () => {
  const hyperColour = 0xff8c00 // (255,140,0)
  const startMs = 1000

  // 起点（fraction=0，elapsed=0）：应该精确等于渐变前的颜色（白→hyper 的起点是纯白），走
  // lerpColourLinear 的 fraction<=0 短路，不经过 sRGB→线性→sRGB 往返，字节精确。
  assert.equal(hyperDashCatcherTint(true, startMs, 0, startMs, hyperColour), 0xffffff, 'elapsed=0（fraction=0）应该还是纯白（渐变刚起播，尚未推进）')

  // 终点（elapsed>=180ms，fraction 夹到 1）：应该精确等于目标色，走 fraction>=1 短路。
  assert.equal(hyperDashCatcherTint(true, startMs, 0, startMs + 180, hyperColour), hyperColour, 'elapsed=180ms 应该精确到达目标色')
  assert.equal(hyperDashCatcherTint(true, startMs, 0, startMs + 500, hyperColour), hyperColour, 'elapsed 远超 180ms 应该夹在目标色，不越界外推')

  // 中途：手算值（不调用被测函数）——官方 `Color4Extensions.cs:12-47`（GAMMA=2.4）+
  // `Interpolation.cs:253-278`：先把 (255,255,255)/(255,140,0) 转到线性空间，按 OutQuint(t) 在
  // 线性空间插值，再转回 sRGB。40ms（t=40/180≈0.2222，OutQuint=1-(0.7778)^5≈0.71537）与
  // 90ms（t=0.5，OutQuint=1-0.5^5=0.96875）两个点算出来的官方值与核实报告第 6 轮复核独立从
  // `pinned-framework-2026.629.0` 源码算出的表（`:44-49`）逐字节相同：
  //   40ms → [255,183,145]；90ms → [255,146,49]
  // R 通道两端相同（都是 255），恒为 255，不随渐变变化。G/B 是关键判别通道：
  //   - 若插值退回本仓修复轮 6 的 sRGB 直插（不改插值空间的变异），90ms 会算出 G≈144（只差官方
  //     值 2，G 通道单独杀不掉），但 B≈8（官方 49，差 41）——B 通道是这个变异的真正判据。
  //   - 若缓动换成 OutCubic/OutQuart（曲线变异），或时长换成 250ms（时长变异），90ms 的 G 会落在
  //     151~161 之间，都在 `146±1` 容差之外——同一个断言点顺带杀掉这三种变异（核实报告第 6 轮
  //     复核点名这三个变异存活，见工作文件）。
  const at40 = hyperDashCatcherTint(true, startMs, 0, startMs + 40, hyperColour)
  assert.equal((at40 >> 16) & 0xff, 255, '40ms：R 通道恒为 255')
  assert.ok(Math.abs(((at40 >> 8) & 0xff) - 183) <= 1, `40ms：G 通道应该≈183（官方线性空间值），实际 ${(at40 >> 8) & 0xff}`)
  assert.ok(Math.abs((at40 & 0xff) - 145) <= 1, `40ms：B 通道应该≈145（官方线性空间值），实际 ${at40 & 0xff}`)

  const at90 = hyperDashCatcherTint(true, startMs, 0, startMs + 90, hyperColour)
  assert.equal((at90 >> 16) & 0xff, 255, '90ms：R 通道恒为 255')
  assert.ok(Math.abs(((at90 >> 8) & 0xff) - 146) <= 1, `90ms：G 通道应该≈146（官方线性空间值，sRGB 直插的变异会算出≈144，差距太小单独判别不出），实际 ${(at90 >> 8) & 0xff}`)
  assert.ok(Math.abs((at90 & 0xff) - 49) <= 1, `90ms：B 通道应该≈49（sRGB 直插的变异会算出≈8，差 41——这是区分插值空间的关键判据），实际 ${at90 & 0xff}`)

  // 反向（hyper→白）：起点应该是 hyper 色，终点是纯白。
  assert.equal(hyperDashCatcherTint(false, startMs, 1, startMs, hyperColour), hyperColour, '结束 hyperdash 那一刻（elapsed=0, fraction=1）应该还是 hyper 色')
  assert.equal(hyperDashCatcherTint(false, startMs, 1, startMs + 180, hyperColour), 0xffffff, 'elapsed=180ms 应该精确回到纯白')
})

// 39c 修复轮 7（核实报告第 6 轮复核第 3 节第①条判定"连锁 hyperdash 每一节都闪全白"是生产缺陷）：
// 链式场景——渐变起步不再恒为端点分数，而是切换那一刻实际走到的分数。这里直接传入一个中途的
// `transitionStartFraction`（模拟"上一段渐变只走了一部分就被打断"），验证新一段渐变从这个分数
// 接着走，不会先跳回端点。`CatchRuleset.ts` 如何算出这个分数由 `CatchRuleset.test.mts` 的链式
// 用例独立覆盖（判定核心层），这里只覆盖渲染器"消费这个分数"这一半。
test('hyperDashCatcherTint：链式场景——新一段渐变从传入的中途起点分数接着走，不会先跳回端点色（修复轮 6 的缺陷：旧签名没有这个参数，恒从端点色起步）', () => {
  const hyperColour = 0xff8c00
  const startMs = 1000
  const startFraction = 0.4951 // 例如：上一段（白→hyper）只走了 20ms（t=20/180，OutQuint≈0.4951）就被打断

  // elapsed=0：应该精确等于 lerp(白, hyper, 0.4951)，不是纯白（旧签名 isHyperDashing=false 时
  // elapsed=0 恒返回端点色 hyperColour——这里方向是"关闭"，新目标是白，起点分数就是 0.4951 本身，
  // 不需要经过 hyperDashFractionAt）。
  const atStart = hyperDashCatcherTint(false, startMs, startFraction, startMs, hyperColour)
  assert.notEqual(atStart, 0xffffff, '不应该跳回纯白——旧代码这里会瞬间显示纯白（连锁 hyperdash 闪白的缺陷）')
  assert.notEqual(atStart, hyperColour, '也不应该是纯 hyperColour——链式打断时的真实起点是中途色，不是任何一个端点')
  const g = (atStart >> 8) & 0xff
  // fraction=0.4951 时线性空间插值：G 应该落在纯白(255)与目标(140)之间偏中段——不追求精确到字节
  // （精确值已经由上一条用例的 40ms/90ms 断言锁死插值公式本身），这里只需要证明"链式起点不是端点"。
  assert.ok(g > 150 && g < 230, `G 通道应该落在白(255)与目标(140)之间的中段，不该是任一端点，实际 ${g}`)
})

// 19f-a：渲染器 import 并 re-export 抽出的纯函数模块——渲染器里不再有第二份定义。
// 这里钉「同一个函数对象」：渲染器若又长出一份自己的拷贝（与模块各改各的），这条会红。
test('19f-a：渲染器导出的下落 / 换算 / 染色 / 发光函数就是抽出模块里的同一个函数（没有第二份定义）', () => {
  assert.strictEqual(fallPositionY, catchFall.catchFallY)
  assert.strictEqual(SPAWN_Y, catchFall.SPAWN_Y)
  assert.strictEqual(CATCHER_LINE_Y, catchFall.CATCHER_LINE_Y)
  assert.strictEqual(computeTransform, catchTransform.computeTransform)
  assert.strictEqual(toCanvas, catchTransform.toCanvas)
  assert.strictEqual(edgeGlowFactor, catchGlow.edgeGlowFactor)
  assert.strictEqual(edgeGlowExtent, catchGlow.edgeGlowExtent)
  assert.strictEqual(bakeGlowAlpha, catchGlow.bakeGlowAlpha)
  assert.strictEqual(hyperDashCatcherTint, catchHyperTint.hyperDashCatcherTint)
})
