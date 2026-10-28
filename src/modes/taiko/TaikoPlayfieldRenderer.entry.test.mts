// 18d（D225）：taiko 物件第一次在场的时刻（出场）与 HD 的淡出起点是两个量。
//
// 现象（修前）：`renderHit` / `renderDrumRoll` / `renderSwell` 一律用 `appearAt = obj.time − preempt`（物件**中心**到轨道起点的时刻），
// 物件第一次可见时已有一半在画布内（18c 读数：x = 1279.972，画布 1280），整块出现在右缘。
//
// 官方（`pinned-b11b274d`）：
//   - `ScrollingHitObjectContainer.cs:208-235`：保守包围盒 `new RectangleF().Inflate(100)`，taiko 向左滚取 `−Left` = 100 作 `startOffset`；
//   - `DrawableTaikoRuleset.cs:53`：taiko 的 `VisualisationMethod = Overlapping`，所以折成时间的是 `OverlappingScrollAlgorithm.GetDisplayStartTime`（`:21-27`）：
//     `visibleDuration = (scrollLength + offset)·timeRange / multiplier / scrollLength`，`appearAt = S − visibleDuration`
//     （票面引的 `ConstantScrollAlgorithm` 只在 Constant Speed mod 下用，同形状但少除一个 multiplier）；
//   - `TaikoModHidden.cs:51-53`：HD 的淡出起点 `S − preempt`，`preempt = TimeRange / multiplier`，**不含**这 100 单位。
// 本仓里 100 局部单位 = `barHeight / 2` 像素，`offset/scrollLength` = `barHeight/2 ÷（画布宽 − 判定线 x）`。
//
// **测的是哪一层**：真实渲染器 + 钩子读数（真实 Pixi 的容器 `position.x`、`alpha`），桩与手算公式见 `taikoRendererTestKit.mts`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildVisibilityConfig } from '../../mods/visibility.ts'
import {
  createRenderer,
  drumRollState,
  hitState,
  installBrowserStubs,
  officialAppearLeadMs,
  officialEntryMarginPx,
  officialHitTargetX,
  officialPreemptMs,
  officialPxPerMs,
  officialTimeRangeMs,
  readingOf,
  rulesetOf,
  swellState,
} from './taikoRendererTestKit.mts'

const S = 20_000
const SIZES = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 1024, height: 768 },
] as const

function near(actual: number | null | undefined, want: number, tol = 1e-6): boolean {
  return typeof actual === 'number' && Math.abs(actual - want) <= tol
}

test('18d 手算前提：1280×720 下 timeRange ≈ 4952.38 ms、出场余量 93.75 px、同速物件提前 ≈ 5398.8 ms 出场（防公式抄错）', () => {
  assert.ok(Math.abs(officialTimeRangeMs(1280, 720) - 4952.38) < 0.01)
  assert.equal(officialEntryMarginPx(1280, 720), 93.75)
  assert.ok(Math.abs(officialAppearLeadMs(1280, 720) - 5398.8) < 0.1)
  assert.ok(Math.abs(officialPxPerMs(1280, 720) - 0.21) < 1e-3)
})

const KINDS = ['hit', 'drumroll', 'swell'] as const

for (const { width, height } of SIZES) {
  for (const kind of KINDS) {
    test(`18d（D225）：${width}×${height} 下 ${kind} 在画布右缘之外一个余量处出场（x = 画布宽 + barHeight/2），出场前 1 ms 不在场`, async (t) => {
      const { readHook } = installBrowserStubs(t)
      const renderer = await createRenderer(width, height)
      t.after(() => renderer.dispose())
      const object = kind === 'hit' ? hitState(S, 0, 0.1) : kind === 'drumroll' ? drumRollState(S, S + 1000, 0, 0.1) : swellState(S, S + 1000, 0, 0.1)
      const ruleset = rulesetOf([object])
      const lead = officialAppearLeadMs(width, height)
      const margin = officialEntryMarginPx(width, height)

      renderer.render(ruleset, S - lead - 1)
      assert.equal(readingOf(readHook(), S), null, '出场前 1 ms：不在场')
      renderer.render(ruleset, S - lead)
      const atAppear = readingOf(readHook(), S)
      assert.ok(atAppear, '出场时刻：在场')
      assert.ok(near(atAppear.x, width + margin), `刚出场 x=${atAppear.x}，应在画布右缘之外一个余量 ${width + margin}`)
      assert.ok(atAppear.x > width, '刚出场时物件中心在画布之外（修前是 ≈ 画布宽，一半已在画内）')
    })
  }
}

test('18d（D225）：出场后到走出右缘之前一直在场，x 单调向左、等于 判定线 + 距离 × 屏上滚速', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const width = 1280
  const height = 720
  const renderer = await createRenderer(width, height)
  t.after(() => renderer.dispose())
  const ruleset = rulesetOf([hitState(S, 0, 0.1)])
  const lead = officialAppearLeadMs(width, height)
  const pxPerMs = officialPxPerMs(width, height)
  let previousX = Number.POSITIVE_INFINITY
  const steps = 40
  for (let i = 0; i <= steps; i++) {
    // 从出场时刻一路走到物件时刻前 1 ms（途经「中心恰好到右缘」的 S − timeRange）。
    const t0 = S - lead + (lead * i) / steps - (i === steps ? 1 : 0)
    renderer.render(ruleset, t0)
    const reading = readingOf(readHook(), S)
    assert.ok(reading, `t = S − ${(S - t0).toFixed(1)} ms：应在场`)
    const want = officialHitTargetX(width, height) + (S - t0) * pxPerMs
    assert.ok(near(reading.x, want, 1e-6), `t = S − ${(S - t0).toFixed(1)}：x=${reading.x}，应为 ${want}`)
    assert.ok(reading.x < previousX, 'x 单调向左')
    previousX = reading.x
  }
})

test('18d（D225）：SV 不同的物件各自按自己的滚速出场——提前量 = timeRange/ratio × (1 + 余量/轨道宽)，出场时与同速物件在画布外同样的余量处', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const width = 1280
  const height = 720
  const renderer = await createRenderer(width, height)
  t.after(() => renderer.dispose())
  const margin = officialEntryMarginPx(width, height)
  // 18h（D258）：滚速是绝对标度（Multiplier 1 = 0.1、0.5 = 0.05、2 = 0.2），其余两个物件分别是 Multiplier 0.5 与 2。
  const slow = hitState(40_000, 1, 0.05)
  const fast = hitState(60_000, 2, 0.2)
  const roll = drumRollState(80_000, 81_000, 3, 0.05)
  const swell = swellState(100_000, 101_000, 4, 0.2)
  const ruleset = rulesetOf([hitState(1000, 0, 0.1), slow, fast, roll, swell])
  const cases = [
    { time: 40_000, ratio: 0.5, label: 'SV 0.5 的音符' },
    { time: 60_000, ratio: 2, label: 'SV 2 的音符' },
    { time: 80_000, ratio: 0.5, label: 'SV 0.5 的鼓卷' },
    { time: 100_000, ratio: 2, label: 'SV 2 的摇铃' },
  ]
  for (const { time, ratio, label } of cases) {
    const lead = officialAppearLeadMs(width, height, ratio)
    renderer.render(ruleset, time - lead - 1)
    assert.equal(readingOf(readHook(), time), null, `${label}：出场前 1 ms 不在场`)
    renderer.render(ruleset, time - lead)
    const reading = readingOf(readHook(), time)
    assert.ok(reading, `${label}：出场时刻在场（提前量 ${lead.toFixed(1)} ms）`)
    assert.ok(near(reading.x, width + margin), `${label}：刚出场 x=${reading.x}，应在 ${width + margin}（余量按像素固定，不随 SV 变）`)
  }
})

// ---------------------------------------------------------------------------------------------------------------------------------
// HD：淡出起点仍是 S − preempt，与出场时刻是两件事
// ---------------------------------------------------------------------------------------------------------------------------------

test('18d（D225）：HD 下物件出场后先保持不透明，淡出仍从 S − preempt 起、时长 0.375·preempt（TaikoModHidden.cs:51-57），不跟着出场时刻提前', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const width = 1280
  const height = 720
  const visibility = buildVisibilityConfig('taiko', ['HD'])
  assert.equal(visibility.hidden, true, '前提：HD 开着')
  const renderer = await createRenderer(width, height, { visibility })
  t.after(() => renderer.dispose())
  // 物件 0 是「第一个物件」：增强可见（默认开）下永不淡出，它与被测的物件 1 同为 Multiplier 1（18h 之后不再负责定基准速度）。
  const ruleset = rulesetOf([hitState(1000, 0, 0.1), hitState(S, 1, 0.1)])
  const lead = officialAppearLeadMs(width, height)
  const preempt = officialPreemptMs(width, height)
  assert.ok(lead > preempt + 100, '前提：出场比淡出起点早得足够多（≈ 446 ms），下面的断言才有判别力')
  const fadeMs = 0.375 * preempt
  const alphaAt = (time: number): number => {
    renderer.render(ruleset, time)
    return readingOf(readHook(), S)!.alpha
  }

  assert.equal(alphaAt(S - lead), 1, '刚出场：不透明')
  assert.equal(alphaAt(S - lead + 1), 1, '出场后 1 ms：不透明')
  assert.equal(alphaAt((S - lead + (S - preempt)) / 2), 1, '出场到淡出起点的中点：不透明（修错成「淡出起点 = 出场时刻」时这里已在淡出）')
  assert.ok(near(alphaAt(S - preempt), 1, 1e-9), '恰在淡出起点 S − preempt：alpha 仍为 1（淡出刚开始）')
  assert.ok(near(alphaAt(S - preempt + fadeMs / 2), 0.5, 1e-9), '淡出过半：alpha = 0.5')
  assert.ok(near(alphaAt(S - preempt + fadeMs), 0, 1e-9), '淡出结束：alpha = 0')
})

test('18d（D225）：HD 下 SV 不同的物件各自用自己的 preempt 作淡出起点（SV 0.5：S − 2·timeRange），出场仍比淡出起点早 preempt × 余量比例', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const width = 1280
  const height = 720
  const renderer = await createRenderer(width, height, { visibility: buildVisibilityConfig('taiko', ['HD']) })
  t.after(() => renderer.dispose())
  const time = 40_000
  const ruleset = rulesetOf([hitState(1000, 0, 0.1), hitState(time, 1, 0.05)])
  const preempt = officialPreemptMs(width, height, 0.5) // 2·timeRange
  const lead = officialAppearLeadMs(width, height, 0.5)
  const fadeMs = 0.375 * preempt
  const alphaAt = (tm: number): number => {
    renderer.render(ruleset, tm)
    return readingOf(readHook(), time)!.alpha
  }
  assert.equal(alphaAt(time - lead), 1)
  assert.ok(near(alphaAt(time - preempt), 1, 1e-9), '恰在自己的淡出起点：仍为 1')
  assert.ok(near(alphaAt(time - preempt + fadeMs / 2), 0.5, 1e-9), '自己的淡出过半 = 0.5')
})
