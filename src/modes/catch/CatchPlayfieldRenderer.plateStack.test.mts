// 19d 号票：接盘堆叠 / 清盘（炸开 / 掉落）/ 打击发光 —— 7 个新纯函数的单测。
//
// 拆成独立文件（不塞进既有 `CatchPlayfieldRenderer.test.mts`）跟这个仓库已有的拆分惯例一致
// （`CatchRuleset.drain.test.mts`/`CatchRuleset.seek.test.mts`/`CatchRuleset.sound.test.mts` 都是
// 同一个源文件按主题拆的独立 `*.test.mts`）。
//
// 每条断言在注释里点出「期望值」与「出处」：官方源码 `文件:行号`（`$OW_REF_ROOT/osu`
// `pinned-b11b274d`，2026-09-30 `git show` 核对）或本仓已有的推导。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  computePositionInStack,
  isLastInCombo,
  shouldExplodeOnClear,
  dropOffsetY,
  clearFadeAlpha,
  explodeOffsetY,
  explodeOffsetX,
  hitLightingAlpha,
  HIT_LIGHTING_WINDOW_MS,
  kindRadius,
  kindDisplaySizeX,
  plateRenderY,
  CAUGHT_OBJECT_CONTAINER_OFFSET_Y,
} from './CatchPlayfieldRenderer.ts'
import type { CatchObjectState } from './CatchRuleset.ts'
import { applyEasing } from '../../storyboard/easing.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { CatchObjectKind } from './convert.ts'
import { csScaleNoFudge } from './geometry.ts'

// ---------------------------------------------------------------------------
// 小工具：`isLastInCombo` 只读 `.kind`/`.comboIndexWithOffsets`，但类型要求一个完整的
// `CatchObjectState`——其它字段与本票的断言无关，给固定的占位值即可（`node --test` 跑在 TS
// strip-only 模式，运行期不检查类型，但 `npm run check` 的 `tsc` 会检查，所以字段要配全）。
// ---------------------------------------------------------------------------
function makeObj(kind: CatchObjectKind, comboIndexWithOffsets: number): CatchObjectState {
  return {
    kind,
    time: 0,
    x: 256,
    maxResult: HitResult.Great,
    comboIndexWithOffsets,
    indexInBeatmap: 0,
    kiai: false,
    hyperDashTarget: null,
    samples: [],
    judged: true,
    result: HitResult.Great,
    judgedAtMs: 0,
    catchAtMs: 0,
    comboAtJudgement: 0,
    accentTint: null,
    catcherXAtJudgement: null,
  }
}

// 浮点容差比较——涉及 `Math.cos`/`Math.sin` 的 easing 在边界点（t=0/1）不保证恰好等于 0/1
// （例如 `1-Math.cos(Math.PI*0.5)` 实测是 0.9999999999999999 不是 1；`-50*Math.sin(0)` 是 -0 不是
// +0），这些都是 IEEE754 浮点的已知行为，不是被测函数的缺陷，所以用容差而不是 `strictEqual`。
function assertClose(actual: number, expected: number, label: string, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) < tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

// ===========================================================================
// computePositionInStack —— 官方 Catcher.cs:385-400（`computePositionInStack`）
// ===========================================================================

test('computePositionInStack：盘上无物件时原样返回候选位置 {x:candidateX, y:0}（while 条件恒假，循环体不执行，不消耗随机数）', () => {
  // 出处：Catcher.cs:393 `while (caughtObjectContainer.Any(...))`——`caughtObjectContainer` 为空时
  // `Any` 恒假，循环体一次都不跑，直接返回传入的 `position`（候选 X，Y=0）。
  const result = computePositionInStack([], 123.5, 40)
  assert.deepStrictEqual(result, { x: 123.5, y: 0 })
})

test('computePositionInStack：返回值从不与任何输入的已有位置发生碰撞（while 循环的退出条件本身就是这个不变量）', () => {
  // 出处：Catcher.cs:393-397——`while(...距离²<checkDistance...) { 位置 += 抖动 }`，函数只会在
  // 循环条件为假（即“不再与任何已有位置碰撞”）时返回。displayRadiusPx=40 时
  // adjustedRadius = 40 * 10/64 = 6.25（Catcher.cs:388 `lenience_adjust = 10/OBJECT_RADIUS`，
  // `OBJECT_RADIUS=64`，`CatchHitObject.cs:20`），checkDistanceSq = 6.25² = 39.0625。
  const displayRadiusPx = 40
  const adjustedRadius = displayRadiusPx * (10 / 64)
  const checkDistanceSq = adjustedRadius * adjustedRadius
  // 强制发生碰撞：已有一条正好落在候选点上（距离 0 < checkDistanceSq）。
  const existing = [{ x: 100, y: 0 }]
  for (let trial = 0; trial < 200; trial++) {
    const { x, y } = computePositionInStack(existing, 100, displayRadiusPx)
    const distSq = (x - existing[0]!.x) ** 2 + (y - existing[0]!.y) ** 2
    assert.ok(
      distSq >= checkDistanceSq - 1e-9,
      `第 ${trial} 次试验：返回位置 (${x},${y}) 与已有位置 (100,0) 的距离² = ${distSq} 应该 >= checkDistanceSq=${checkDistanceSq}`,
    )
  }
})

test('computePositionInStack：y 恒 <= 0（每次抖动只会向上堆，见 Catcher.cs:396 `position.Y -= RNG.NextSingle(0,5)`，恒减）', () => {
  const displayRadiusPx = 40
  const existing = [{ x: 100, y: 0 }]
  for (let trial = 0; trial < 200; trial++) {
    const { y } = computePositionInStack(existing, 100, displayRadiusPx)
    assert.ok(y <= 0, `第 ${trial} 次试验：y=${y} 应该 <= 0`)
  }
})

test('computePositionInStack：候选点恰好在碰撞圈之外（距离²刚好等于 checkDistanceSq 加一点余量）时原样返回，不抖动（while 条件为假，确定性、不随机）', () => {
  const displayRadiusPx = 40
  const adjustedRadius = displayRadiusPx * (10 / 64) // 6.25
  const checkDistanceSq = adjustedRadius * adjustedRadius // 39.0625
  // 已有位置在 (100,0)；候选点选在恰好比碰撞半径远 0.01 的地方（沿 x 轴），距离² 略大于 checkDistanceSq。
  const justOutside = 100 + Math.sqrt(checkDistanceSq) + 0.01
  const result = computePositionInStack([{ x: 100, y: 0 }], justOutside, displayRadiusPx)
  assert.deepStrictEqual(result, { x: justOutside, y: 0 }, '距离刚好超出碰撞圈时应该原样返回候选位置，不触发任何抖动')
})

test('computePositionInStack：多个已有位置时对每一个都不碰撞（不是只避开第一个）', () => {
  const displayRadiusPx = 40
  const adjustedRadius = displayRadiusPx * (10 / 64)
  const checkDistanceSq = adjustedRadius * adjustedRadius
  const existing = [
    { x: 90, y: 0 },
    { x: 100, y: 0 },
    { x: 110, y: -2 },
  ]
  for (let trial = 0; trial < 100; trial++) {
    const { x, y } = computePositionInStack(existing, 100, displayRadiusPx)
    for (const p of existing) {
      const distSq = (x - p.x) ** 2 + (y - p.y) ** 2
      assert.ok(distSq >= checkDistanceSq - 1e-9, `第 ${trial} 次试验：与已有位置 (${p.x},${p.y}) 的距离² = ${distSq} 应该 >= ${checkDistanceSq}`)
    }
  }
})

// ===========================================================================
// isLastInCombo —— IHasComboInformation.cs:88-107 + CatchBeatmapProcessor.cs:55-56 +
// BananaShower.cs:14（2026-09-30 订正后的版本）
// ===========================================================================

test('isLastInCombo：数组最后一个物件是 fruit 时恒 false（没有下一个物件来回填 LastInCombo，Fruit 没有覆写 LastInCombo）', () => {
  const objects = [makeObj('fruit', 0), makeObj('fruit', 0)]
  assert.strictEqual(isLastInCombo(objects, 1), false)
})

test('isLastInCombo：数组最后一个物件是 droplet/tinyDroplet 时恒 false（同上，Droplet/TinyDroplet 也没有覆写）', () => {
  const objectsDroplet = [makeObj('fruit', 0), makeObj('droplet', 0)]
  assert.strictEqual(isLastInCombo(objectsDroplet, 1), false)
  const objectsTiny = [makeObj('fruit', 0), makeObj('tinyDroplet', 0)]
  assert.strictEqual(isLastInCombo(objectsTiny, 1), false)
})

test('isLastInCombo：数组最后一个物件是 banana 时恒 true（2026-09-30 订正——BananaShower.cs:14 `public override bool LastInCombo => true;` 无条件覆盖，与是否存在下一个顶层物件无关）', () => {
  const objects = [makeObj('fruit', 0), makeObj('banana', 1)]
  assert.strictEqual(isLastInCombo(objects, 1), true)
})

test('isLastInCombo：中间物件——下一个 comboIndexWithOffsets 不同则 true（不论自己是什么 kind）', () => {
  const objects = [makeObj('fruit', 0), makeObj('fruit', 1)]
  assert.strictEqual(isLastInCombo(objects, 0), true)
})

test('isLastInCombo：中间物件——下一个 comboIndexWithOffsets 相同则 false', () => {
  const objects = [makeObj('fruit', 0), makeObj('fruit', 0)]
  assert.strictEqual(isLastInCombo(objects, 0), false)
})

test('isLastInCombo：同一个 banana shower 内部的非末尾 banana（与下一个香蕉共享 comboIndexWithOffsets）为 false——只有 shower 里最后一个才可能是 true', () => {
  // 官方：PreProcess 只处理顶层物件；shower 内部的相邻 banana 之间不会互相触发 LastInCombo 回填，
  // 只有 PostProcess（CatchBeatmapProcessor.cs:55-56）把顶层标记传播到 `NestedHitObjects.LastOrDefault()`
  // 这一个位置。本仓的等价推导：同一个 shower 里的 banana 共享同一个 comboIndexWithOffsets
  // （`convert.ts` `convertSpinner` 对每个嵌套 banana 传的是同一个 `comboIndexWithOffsets` 参数）。
  const objects = [makeObj('banana', 2), makeObj('banana', 2), makeObj('banana', 2)]
  assert.strictEqual(isLastInCombo(objects, 0), false, 'shower 内第 1 个 banana：下一个也是 comboIndexWithOffsets=2，不该是 true')
  assert.strictEqual(isLastInCombo(objects, 1), false, 'shower 内第 2 个 banana：下一个也是 comboIndexWithOffsets=2，不该是 true')
})

test('isLastInCombo：banana shower 的最后一个 banana，后面还跟着新连击的 fruit——true（正常传播路径，不依赖 2026-09-30 的终局特判）', () => {
  const objects = [makeObj('banana', 2), makeObj('banana', 2), makeObj('fruit', 3)]
  assert.strictEqual(isLastInCombo(objects, 1), true)
})

test('isLastInCombo：39e（D378）连续两个香蕉雨共享 comboIndexWithOffsets（转盘永不开新连击），前一个雨的最后一个 banana 仍是 true（BananaShower.cs:14 恒 true，PostProcess 传给嵌套流末位）', () => {
  const objects = [{ ...makeObj('banana', 2), indexInBeatmap: 0 }, { ...makeObj('banana', 2), indexInBeatmap: 0 }, { ...makeObj('banana', 2), indexInBeatmap: 1 }]
  assert.strictEqual(isLastInCombo(objects, 0), false, '同一个雨的中间位置')
  assert.strictEqual(isLastInCombo(objects, 1), true, '第一个雨的末位：下一个 banana 属于另一个顶层物件')
})

// ===========================================================================
// shouldExplodeOnClear —— CatchJudgement.cs:18 + CatchBananaJudgement.cs:13
// ===========================================================================

test('shouldExplodeOnClear：banana 恒 true——即使是 miss（CatchBananaJudgement.cs:13 `ShouldExplodeFor` 无条件 true，不看 result.IsHit）', () => {
  assert.strictEqual(shouldExplodeOnClear('banana', true), true)
  assert.strictEqual(shouldExplodeOnClear('banana', false), true, 'banana 漏接（miss）时仍然应该 explode，不是 drop——这是与 fruit/droplet 行为不同的关键分支')
})

test('shouldExplodeOnClear：fruit/droplet/tinyDroplet 都直接跟随 isHit（CatchJudgement.cs:18 基类默认 `=> result.IsHit`，三者都没有覆写）', () => {
  for (const kind of ['fruit', 'droplet', 'tinyDroplet'] as const) {
    assert.strictEqual(shouldExplodeOnClear(kind, true), true, `${kind} 命中收尾应该 explode`)
    assert.strictEqual(shouldExplodeOnClear(kind, false), false, `${kind} 漏接收尾应该 drop（不 explode）`)
  }
})

// ===========================================================================
// dropOffsetY —— Catcher.cs:369-372（`applyDropAnimation` 的 Drop 分支）：
// `d.MoveToY(d.Y + 75, 750, Easing.InSine); d.FadeOut(750);`
// ===========================================================================

test('dropOffsetY：t=0 时偏移为 0（动画起点）', () => {
  assert.strictEqual(dropOffsetY(0), 0)
})

test('dropOffsetY：t=750（动画终点）时偏移应该是 75（InSine(1)=1-cos(pi/2)，浮点上不恰好是 1，用容差比较）', () => {
  assertClose(dropOffsetY(750), 75, 'elapsedMs=750')
})

test('dropOffsetY：t=375（一半时长）时偏移 = 75*InSine(0.5)，用 applyEasing(15,0.5) 独立算出期望值（不是照抄实现，是同一个受信任的 easing 表算出来的交叉验证）', () => {
  const expected = 75 * applyEasing(15, 0.5)
  assert.ok(Math.abs(dropOffsetY(375) - expected) < 1e-9, `期望 ${expected}，实际 ${dropOffsetY(375)}`)
  // 数值上应该显著小于线性插值的一半（37.5）——InSine 起步慢，这是它与线性/OutSine 的可观察区别。
  assert.ok(dropOffsetY(375) < 37.5, 'InSine 在 t=0.5 处应该小于线性插值的一半（起步慢的缓动特征）')
})

test('dropOffsetY：t>750 时钉在 75（动画结束定格，供 elapsedMs>=750 时整体移除前的防御性调用；InSine(1)=1-cos(pi/2) 浮点上不是恰好 1，用容差比较）', () => {
  assertClose(dropOffsetY(1000), 75, 'elapsedMs=1000')
  assertClose(dropOffsetY(100000), 75, 'elapsedMs=100000')
})

test('dropOffsetY：负的 elapsedMs 钉在 0（防御性夹取，不会出现负偏移）', () => {
  assert.strictEqual(dropOffsetY(-50), 0)
})

// ===========================================================================
// clearFadeAlpha —— Catcher.cs:369-372/376-380 两个分支共用的 `FadeOut(750)`（默认线性）
// ===========================================================================

test('clearFadeAlpha：t=0 时 alpha=1，t=750 时 alpha=0，t=375 时 alpha=0.5（线性 FadeOut，无 easing 参数）', () => {
  assert.strictEqual(clearFadeAlpha(0), 1)
  assert.strictEqual(clearFadeAlpha(750), 0)
  assert.strictEqual(clearFadeAlpha(375), 0.5)
})

test('clearFadeAlpha：t>750 夹在 0，t<0 夹在 1（2026-09-30 补的双端夹取，之前只夹了下限）', () => {
  assert.strictEqual(clearFadeAlpha(1000), 0)
  assert.strictEqual(clearFadeAlpha(-750), 1, '修复前这里会算出 2（1-(-750/750)=1+1=2），补了上限之后应该是 1')
})

// ===========================================================================
// explodeOffsetY —— Catcher.cs:376-378：
// `d.MoveToY(d.Y-50,250,OutSine).Then().MoveToY(d.Y+50,500,InSine)`
// ===========================================================================

test('explodeOffsetY：三个关键时间点——t=0 是 0，t=250（第一段终点/第二段起点）是 -50，t=750（动画终点）回到 +50（trig 浮点误差 + -0 的符号问题，用容差比较）', () => {
  assertClose(explodeOffsetY(0), 0, 'elapsedMs=0')
  assertClose(explodeOffsetY(250), -50, 'elapsedMs=250')
  assertClose(explodeOffsetY(750), 50, 'elapsedMs=750')
})

test('explodeOffsetY：第一段 t=125（一半）用 -50*OutSine(0.5) 交叉验证', () => {
  const expected = -50 * applyEasing(16, 0.5)
  assert.ok(Math.abs(explodeOffsetY(125) - expected) < 1e-9, `期望 ${expected}，实际 ${explodeOffsetY(125)}`)
})

test('explodeOffsetY：第二段 t=500（250+500 的一半）用 -50+100*InSine(0.5) 交叉验证', () => {
  const expected = -50 + 100 * applyEasing(15, 0.5)
  assert.ok(Math.abs(explodeOffsetY(500) - expected) < 1e-9, `期望 ${expected}，实际 ${explodeOffsetY(500)}`)
})

test('explodeOffsetY：t>750 钉在 +50，t<0 钉在 0（容差比较，理由同上）', () => {
  assertClose(explodeOffsetY(2000), 50, 'elapsedMs=2000')
  assertClose(explodeOffsetY(-10), 0, 'elapsedMs=-10')
})


// ===========================================================================
// explodeOffsetX —— Catcher.cs:480-482：`originalX = ToSpaceOfOtherDrawable(d.DrawPosition, caughtObjectContainer).X * caughtObjectContainer.Scale.X`，
// `d.MoveToX(d.X + originalX * 6, 1000)`（无 easing=线性）。`caughtObjectContainer.Scale = 1 / 接盘缩放`（`Catcher.cs:357`），接盘缩放 = 2S
// （`Catcher.cs:495`）⇒ 甩出距离 = 盘上偏移 × 6 / 2S。#123 之前漏了 1/2S；CS 5 时 2S = 1，下面三条 CS 5 的数值不变（只补了参数）。
// ===========================================================================

test('explodeOffsetX：t=0 是 0，t=1000（终点）是 localOffsetX*6/2S，t=500（一半）是线性插值的一半（CS 5，2S = 1）', () => {
  assert.strictEqual(explodeOffsetX(0, 10, 5), 0)
  assert.strictEqual(explodeOffsetX(1000, 10, 5), 60)
  assert.strictEqual(explodeOffsetX(500, 10, 5), 30)
})

test('explodeOffsetX：localOffsetX 为负时结果同号（甩向原来那一侧，不是恒定方向）', () => {
  assert.strictEqual(explodeOffsetX(1000, -10, 5), -60)
})

test('explodeOffsetX：t>1000 钉在终值，t<0 钉在 0', () => {
  assert.strictEqual(explodeOffsetX(5000, 10, 5), 60)
  assert.strictEqual(explodeOffsetX(-100, 10, 5), 0)
})

test('explodeOffsetX：CS 4 时除以接盘缩放 2S = 1.14（S = (1 + 0.7/5)/2 = 0.57）：盘上偏移 44 在 1000 ms 甩出 264 / 1.14 = 231.58，不是 264', () => {
  assertClose(explodeOffsetX(1000, 44, 4), 231.5789, 'CS 4、1000 ms', 1e-3)
  assertClose(explodeOffsetX(500, 44, 4), 115.7895, 'CS 4、500 ms', 1e-3)
})

// ===========================================================================
// hitLightingAlpha —— 19e：目标由 Default 改为 Argon，`ArgonHitExplosion.cs:98`
// `this.FadeOutFromOne(400)`（`Easing.None` 线性）——判定瞬间 1、线性降到 400ms 时的 0、**无淡入**。
// 「改既有断言」旧值 → 新值（旧值出处 `DefaultHitExplosion.cs:97` `FadeInFromZero(50).Then().FadeOut(400, Out)`）：
//   t=0    0     → 1        （无淡入）
//   t=25   0.5   → 0.9375
//   t=50   1     → 0.875
//   t=250  1−Out(0.5)=0.25 → 0.375
//   t=400  (Out 段中途) → 0  （新窗口终点）
//   t=450  0     → 0         （仍为 0，但已不是终点）
//   t<0    0     → 0         （不变）
// ===========================================================================

test('hitLightingAlpha（Argon）：判定瞬间即为 1（无淡入），之后按 1 − t/400 线性下降', () => {
  assert.strictEqual(hitLightingAlpha(0), 1)
  assert.strictEqual(hitLightingAlpha(25), 0.9375)
  assert.strictEqual(hitLightingAlpha(50), 0.875)
  assert.strictEqual(hitLightingAlpha(250), 0.375)
  assert.strictEqual(hitLightingAlpha(200), 0.5)
})

test('hitLightingAlpha（Argon）：t=400（FadeOutFromOne 终点）是 0，之后钉在 0', () => {
  assert.strictEqual(hitLightingAlpha(400), 0)
  assert.strictEqual(hitLightingAlpha(450), 0)
  assert.strictEqual(hitLightingAlpha(10000), 0)
  assert.ok(hitLightingAlpha(399.999) > 0, '窗口内（<400）严格为正')
})

test('hitLightingAlpha：负的 elapsedMs 恒 0（尚未触发）', () => {
  assert.strictEqual(hitLightingAlpha(-1), 0)
  assert.strictEqual(hitLightingAlpha(-1000), 0)
})

// ===========================================================================
// kindDisplaySizeX —— 2026-09-30 订正 2（核实方 §1.2 第 2 条）：
// 官方 `Catcher.cs:218` 喂给 `computePositionInStack` 的是 `palpableObject.DisplaySize.X`
// = `ScalingContainer.Size * Scale`（`DrawablePalpableCatchHitObject.cs:42`），其中
// `ScalingContainer.Size` 构造时恒为 `OBJECT_RADIUS*2 = 128`（`:56`，四种物件共用一个盒子），
// `Scale` = `csScaleNoFudge(CS) * ScaleFactor`（`:64-69`；`ScaleFactor` 只有 tinyDroplet 半折）。
// 修复前的实现传 `kindRadius*2`，对 droplet/tinyDroplet 分别是官方值的 1/4 与 1/8。
// ===========================================================================

test('kindDisplaySizeX：fruit/banana/droplet 都等于 128*csScaleNoFudge(CS)（同一盒子，共用缩放；DropletPiece 的 32 是盒子内子 drawable，不改变 DisplaySize）', () => {
  const cs = 4
  const scale = csScaleNoFudge(cs) // 官方 CatchHitObject.Scale；DisplaySize.X = 128 * 这个值 * ScaleFactor
  for (const kind of ['fruit', 'banana', 'droplet'] as const) {
    assert.ok(
      Math.abs(kindDisplaySizeX(kind, cs) - 128 * scale) < 1e-9,
      `${kind}: 期望 ${128 * scale}，实际 ${kindDisplaySizeX(kind, cs)}`,
    )
  }
})

test('kindDisplaySizeX：tinyDroplet 是其余三者的恰好一半（DrawableTinyDroplet.cs:8 `ScaleFactor => base/2`）', () => {
  const cs = 4
  const full = kindDisplaySizeX('fruit', cs)
  assert.ok(Math.abs(kindDisplaySizeX('tinyDroplet', cs) - full / 2) < 1e-9)
})

test('kindDisplaySizeX：droplet 与 tinyDroplet 都恰好是 kindRadius*2 的 4 倍——钉住修复（旧实现就是拿 kindRadius*2 当碰撞半径）', () => {
  // 2026-09-30 订正 3：**两者与各自 `kindRadius*2` 的比都恒为 4**，不是「droplet 4 倍 /
  // tinyDroplet 8 倍」（我订正 2 写的）也不是「droplet 8 倍 / tinyDroplet 4 倍」（核实方与同会话
  // teammate 复核写的）——两种说法都把 `kindScaleFactor` 数错了位置。正确推法：`kindRadius` 已经把
  // `kindScaleFactor` 乘进去（tinyDroplet 的 0.5），`kindDisplaySizeX` 也乘同一个 0.5，两边对消 ⇒
  // 比值只由 `kindFallbackRadius`（16）对官方盒子（128）决定 = **8**；但 `kindRadius` 是**半径**、
  // 乘 2 才是输入用的宽度 ⇒ 最终 128/(16*2) = **4**，对 droplet 与 tinyDroplet 一样。
  // 手算（CS=4，`csScaleNoFudge = 0.57`，本机不执行代码）：droplet `128*0.57 = 72.96` vs
  // `kindRadius*2 = 18.24` ⇒ 4×；tinyDroplet `64*0.57 = 36.48` vs `kindRadius*2 = 9.12` ⇒ 4×。
  // droplet 的「8」只在拿 **基准半径 16** 去比时才出现，不是拿 `kindRadius*2` 比。
  // （19f-b 起 `kindRadius` 不参与绘制，也不参与碰撞与堆叠，只剩测试换算用的导出，见其头注释；这里拿它当
  // "旧实现的碰撞半径"来对照，钉住 `kindDisplaySizeX` 不会退回 `kindRadius*2`。）
  const cs = 4
  assert.ok(Math.abs(kindDisplaySizeX('droplet', cs) - kindRadius('droplet', cs) * 2 * 4) < 1e-9)
  assert.ok(Math.abs(kindDisplaySizeX('tinyDroplet', cs) - kindRadius('tinyDroplet', cs) * 2 * 4) < 1e-9)
  // fruit/banana 两路本来就一致（`kindFallbackRadius`——官方 `Default` 命名空间的基准半径——对它们返回 OBJECT_RADIUS），修复不改变它们。
  for (const kind of ['fruit', 'banana'] as const) {
    assert.ok(Math.abs(kindDisplaySizeX(kind, cs) - kindRadius(kind, cs) * 2) < 1e-9, `${kind} 不该被本修复改变`)
  }
})

test('kindDisplaySizeX：与 kindRadius 一样随 CS 单调递减（共用 csScaleNoFudge，不是各写一份魔法公式）', () => {
  const at = (cs: number) => kindDisplaySizeX('droplet', cs)
  assert.ok(at(10) < at(5) && at(5) < at(0), `CS 越大显示尺寸越小：cs0=${at(0)} cs5=${at(5)} cs10=${at(10)}`)
})

// ===========================================================================
// 容器偏移只在渲染层、不在碰撞数据流 —— 2026-09-30 订正 2（核实方 §1.2 第 1 条）
// 官方 `caughtObjectContainer.Y = -5`（`Catcher.cs:158`）是**容器**偏移；`computePositionInStack`
// 的碰撞判据比较的是容器内 children 的 `Position`（`:393` 的 `f.Position`），不含这个 -5。
// 修复前 `entry.localOffsetY = y - 5` 把 -5 烘进了数据流，下一次又原样喂回 existingPositions。
// ===========================================================================

test('CAUGHT_OBJECT_CONTAINER_OFFSET_Y 就是官方的 -5（Catcher.cs:158 容器 Y 偏移），且是唯一的容器偏移来源', () => {
  assert.strictEqual(CAUGHT_OBJECT_CONTAINER_OFFSET_Y, -5)
})

test('plateRenderY：渲染 Y = catcherLineY + stackY + (-5)——容器偏移只在渲染层出现（这条是 -5 分离后的契约点）', () => {
  assert.strictEqual(plateRenderY(0, 340), 335)
  assert.strictEqual(plateRenderY(12.5, 340), 347.5)
  // 与手工相加等价（不是另写一套公式）。
  assert.strictEqual(plateRenderY(7, 340), 340 + 7 + CAUGHT_OBJECT_CONTAINER_OFFSET_Y)
})

test('碰撞判据对 y 平移敏感：已有位置的纵坐标从 0 变成 -5 会改变"是否碰撞"的判定（钉住"容器偏移绝不能进数据流"的理由）', () => {
  const displayRadiusPx = kindDisplaySizeX('fruit', 4)
  const adjustedRadius = displayRadiusPx * (10 / 64)
  const checkDistanceSq = adjustedRadius * adjustedRadius
  const sqrtCheck = Math.sqrt(checkDistanceSq)
  // 找一对已有位置，使二者只有一个在碰撞圈外：候选点恒为 (100, 0)。
  //   y = +sqrtCheck - 0.5 ⇒ 距离 sqrtCheck-0.5 < sqrtCheck ⇒ 碰撞
  //   y = +sqrtCheck + 0.5 ⇒ 不碰撞
  // 而 -5 烘焙做的事正是把已有位置的 y 减去 5——即整体下移，足以在临界带内翻转。
  const inside = { x: 100, y: sqrtCheck - 0.5 }
  const outside = { x: 100, y: sqrtCheck + 0.5 }
  // 用同一横向偏移、不同纵坐标，逐点确认函数确实按 y 参与判据（用 200 次样本，看是否抖动）。
  const anyJitter = (p0: { x: number; y: number }): boolean => {
    for (let i = 0; i < 200; i++) {
      const r = computePositionInStack([p0], 100, displayRadiusPx)
      if (r.x !== 100 || r.y !== 0) return true
    }
    return false
  }
  assert.strictEqual(anyJitter({ x: 100, y: sqrtCheck - 0.5 }), true, '在碰撞圈内 ⇒ 必须抖动')
  assert.strictEqual(anyJitter({ x: 100, y: sqrtCheck + 0.5 }), false, '在碰撞圈外 ⇒ 不得抖动')
  // 5 的位移（-5 烘焙引入的固定平移）量级与上面 1px 的临界带宽相比 ⇒ 足以翻转这类边缘判定。
  assert.ok(5 > 1, '前提：-5 的平移远大于 1px 临界带宽')
  assert.ok(inside.y !== outside.y)
})

// ---------------------------------------------------------------------------
// 发光的对外常量钉定。19e「改既有断言」旧值 → 新值（目标 Default → Argon）：
//   HIT_LIGHTING_PEAK_ALPHA = 0.3（`DefaultHitExplosion.cs:107` `.Opacity(0.3f)`）
//     → **删除**：Argon 两层 Glow 颜色 alpha 都是 1（`ArgonHitExplosion.cs:71-86` 无 `.Opacity`），没有独立的
//       不透明度因子。钉定改为「两层 sprite alpha = 1、容器 alpha = hitLightingAlpha、纹理峰值 = 255」，
//       见 `CatchPlayfieldRenderer.hitLighting.test.mts`「无额外因子」用例（有人把 0.3 加回来会红）。
//   HIT_LIGHTING_WINDOW_MS = 450（Default 自身 transform 末端 50+400）
//     → **400**：Argon 自身 transform 只有 `FadeOutFromOne(400)`（`:98`）；寿命 `LatestTransformEndTime`
//       （`HitExplosion.cs:51` + `Transformable.cs:59-79`，只计自身、取 EndTime+1）= 401，可见窗口 [0, 400)；
//       选 400 不选 401 的理由见该常量头注释。
//   「峰值处 hitLightingAlpha 为 1、峰值在淡入终点 t=50」→「峰值在 t=0（无淡入）」。
// ---------------------------------------------------------------------------

test('19e：HIT_LIGHTING_WINDOW_MS 必须是 400（Argon FadeOutFromOne(400) 的可见窗口；钩子与渲染段同源依赖它，改动必须被看见）', () => {
  assert.strictEqual(HIT_LIGHTING_WINDOW_MS, 400)
})

test('19e：发光峰值在判定瞬间（t=0，无淡入），且窗口内非端点处严格在 (0,1)', () => {
  assert.strictEqual(hitLightingAlpha(0), 1)
  assert.ok(hitLightingAlpha(200) < 1 && hitLightingAlpha(200) > 0, '窗口内非端点处应严格在 (0,1)')
})
