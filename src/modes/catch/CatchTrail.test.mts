// 19b 号票：catch 冲刺/hyperdash 残影——纯函数单测（不依赖 pixi），覆盖生成时机与三种变换曲线。
// 出处见 `CatchPlayfieldRenderer.ts` 对应导出的头注释（逐条引用 `CatcherArea.cs`/`CatcherTrail.cs`/
// `CatcherTrailDisplay.cs` 行号，`$OW_REF_ROOT/osu` `pinned-b11b274d`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  computeTrailSpawns,
  lastDashTrailSpawnMs,
  trailAlpha,
  afterImageAlpha,
  afterImageOffsetY,
  afterImageScaleMultiplier,
  trailDurationMs,
  DASH_TRAIL_GENERATION_INTERVAL_MS,
  DASH_TRAIL_FADE_DURATION_MS,
  DASH_TRAIL_INITIAL_ALPHA,
  HYPER_DASH_AFTERIMAGE_DURATION_MS,
  type CatcherTrailEntry,
} from './CatchPlayfieldRenderer.ts'

test('lastDashTrailSpawnMs：空数组返回 -Infinity，只统计 dashing/hyperdashing，不含 afterimage', () => {
  assert.strictEqual(lastDashTrailSpawnMs([]), -Infinity)
  const entries: CatcherTrailEntry[] = [
    { spawnTimeMs: 100, x: 0, direction: 1, state: 'idle', animation: 'afterimage' },
    { spawnTimeMs: 50, x: 0, direction: 1, state: 'idle', animation: 'dashing' },
    { spawnTimeMs: 80, x: 0, direction: 1, state: 'idle', animation: 'hyperdashing' },
  ]
  assert.strictEqual(lastDashTrailSpawnMs(entries), 80, 'afterimage(100) 不应该参与统计，最大值应该是 hyperdashing(80)')
})

test('computeTrailSpawns：完全不按键（isDashing=false, isHyperDashing=false）不生成任何条目', () => {
  const spawned = computeTrailSpawns({
    aliveEntries: [], trackTimeMs: 1000, isRewind: false, wasHyperDashing: false,
    isDashing: false, isHyperDashing: false, x: 256, direction: 1, state: 'idle',
  })
  assert.deepStrictEqual(spawned, [])
})

test('computeTrailSpawns：isDashing=true 且距上次生成 >=16ms ⇒ 生成一条 dashing', () => {
  const spawned = computeTrailSpawns({
    aliveEntries: [{ spawnTimeMs: 984, x: 0, direction: 1, state: 'idle', animation: 'dashing' }],
    trackTimeMs: 1000, isRewind: false, wasHyperDashing: false,
    isDashing: true, isHyperDashing: false, x: 300, direction: -1, state: 'kiai',
  })
  assert.strictEqual(spawned.length, 1)
  assert.deepStrictEqual(spawned[0], { spawnTimeMs: 1000, x: 300, direction: -1, state: 'kiai', animation: 'dashing' })
})

test('computeTrailSpawns：距上次生成 <16ms ⇒ 不生成', () => {
  const spawned = computeTrailSpawns({
    aliveEntries: [{ spawnTimeMs: 990, x: 0, direction: 1, state: 'idle', animation: 'dashing' }],
    trackTimeMs: 1000, isRewind: false, wasHyperDashing: false,
    isDashing: true, isHyperDashing: false, x: 300, direction: 1, state: 'idle',
  })
  assert.deepStrictEqual(spawned, [])
})

test('computeTrailSpawns：isHyperDashing=true 生成的是 hyperdashing 种类，不是 dashing', () => {
  const spawned = computeTrailSpawns({
    aliveEntries: [], trackTimeMs: 1000, isRewind: false, wasHyperDashing: true,
    isDashing: false, isHyperDashing: true, x: 300, direction: 1, state: 'idle',
  })
  assert.strictEqual(spawned.length, 1)
  assert.strictEqual(spawned[0]!.animation, 'hyperdashing')
})

test('computeTrailSpawns：!wasHyperDashing && isHyperDashing ⇒ 边缘触发一条 afterimage，与间隔触发的 hyperdashing 条目同帧共存（互不排斥）', () => {
  const spawned = computeTrailSpawns({
    aliveEntries: [], trackTimeMs: 1000, isRewind: false, wasHyperDashing: false,
    isDashing: false, isHyperDashing: true, x: 300, direction: 1, state: 'idle',
  })
  assert.strictEqual(spawned.length, 2, `应该同时生成 afterimage 与 hyperdashing 两条，实际 ${JSON.stringify(spawned)}`)
  assert.ok(spawned.some((e) => e.animation === 'afterimage'))
  assert.ok(spawned.some((e) => e.animation === 'hyperdashing'))
})

test('computeTrailSpawns：wasHyperDashing 已经是 true 时不重复触发 afterimage（边缘触发不是持续触发）', () => {
  const spawned = computeTrailSpawns({
    aliveEntries: [{ spawnTimeMs: 990, x: 0, direction: 1, state: 'idle', animation: 'hyperdashing' }],
    trackTimeMs: 1000, isRewind: false, wasHyperDashing: true,
    isDashing: false, isHyperDashing: true, x: 300, direction: 1, state: 'idle',
  })
  assert.ok(!spawned.some((e) => e.animation === 'afterimage'), 'hyperdash 已经在进行中，不应该再触发 afterimage')
})

test('computeTrailSpawns：isRewind=true 恒不生成任何条目（即使满足其它全部条件）', () => {
  const spawned = computeTrailSpawns({
    aliveEntries: [], trackTimeMs: 1000, isRewind: true, wasHyperDashing: false,
    isDashing: true, isHyperDashing: true, x: 300, direction: 1, state: 'idle',
  })
  assert.deepStrictEqual(spawned, [])
})

test('trailAlpha：elapsed<=0 时是初始值 0.4，elapsed>=800 时是 0，中间单调递减', () => {
  assert.strictEqual(trailAlpha(0), DASH_TRAIL_INITIAL_ALPHA)
  assert.strictEqual(trailAlpha(-5), DASH_TRAIL_INITIAL_ALPHA)
  assert.strictEqual(trailAlpha(800), 0)
  assert.strictEqual(trailAlpha(1000), 0)
  const a1 = trailAlpha(100)
  const a2 = trailAlpha(400)
  const a3 = trailAlpha(700)
  assert.ok(a1 > a2 && a2 > a3 && a3 > 0, `应该单调递减：${a1} > ${a2} > ${a3} > 0`)
  assert.ok(a1 < DASH_TRAIL_INITIAL_ALPHA, '刚开始淡出之后应该已经小于初始值')
})

// 19b 修复轮 2（核实报告 M6：单测只锁单调性、锁不住"OutQuint 被换成线性"这类换缓动的变异）：
// 中点精确值用 OutQuint 的闭式展开独立算——`1-OutQuint(t) = 1-(1-(1-t)^5) = (1-t)^5`，不调用
// `applyEasing`（否则 `applyEasing` 本身被改坏时，这条测试会跟着用错的曲线重新算一遍，锁不住任何
// 东西）。t=elapsed/800=0.5 时：`0.4*(1-0.5)^5 = 0.4*0.03125 = 0.0125`——换成线性会得到
// `0.4*(1-0.5) = 0.2`，两者相差 16 倍，任何浮点误差都不可能把两者混淆。
test('trailAlpha：elapsed=400（t=0.5）精确等于 0.4*(1-0.5)^5=0.0125——独立锁死 OutQuint 曲线本身，不是只锁单调性（U1 换成线性会红）', () => {
  const expected = DASH_TRAIL_INITIAL_ALPHA * Math.pow(1 - 0.5, 5)
  assert.ok(Math.abs(trailAlpha(400) - expected) < 1e-9, `预测 ${expected}，实际 ${trailAlpha(400)}`)
})

test('afterImageAlpha：0ms 时是 1，1200ms 时是 0，线性（600ms 时约 0.5）', () => {
  assert.strictEqual(afterImageAlpha(0), 1)
  assert.strictEqual(afterImageAlpha(HYPER_DASH_AFTERIMAGE_DURATION_MS), 0)
  assert.ok(Math.abs(afterImageAlpha(600) - 0.5) < 1e-9, `线性中点应该恰好是 0.5，实际 ${afterImageAlpha(600)}`)
})

test('afterImageOffsetY：0ms 时是 0，1200ms 时恰好是 -10（HYPER_DASH_AFTERIMAGE_OFFSET_Y），过程中单调递减（越来越负=向上）', () => {
  assert.strictEqual(afterImageOffsetY(0), 0)
  assert.strictEqual(afterImageOffsetY(HYPER_DASH_AFTERIMAGE_DURATION_MS), -10)
  const o1 = afterImageOffsetY(300)
  const o2 = afterImageOffsetY(900)
  assert.ok(o1 > o2, `Easing.In 缓动应该越晚位移越快，300ms(${o1}) 应该比 900ms(${o2}) 更接近 0`)
})

// 19b 修复轮 2（核实报告 M6）：`Easing.In`（下标 2）逐字就是 `t*t`（`storyboard/easing.ts` 的
// `EASING_FUNCTIONS[2]`）——中点独立按 `t*t` 算，不调用 `applyEasing`，理由同上一条 trailAlpha
// 的中点测试。t=600/1200=0.5 时：`-10*0.5^2=-2.5`——换成线性会得到 `-10*0.5=-5`，两者相差 2 倍。
test('afterImageOffsetY：elapsed=600（t=0.5）精确等于 -10*0.5^2=-2.5——独立锁死 Easing.In（t^2）本身，不是只锁单调性（U2 换成线性会红）', () => {
  const expected = -10 * Math.pow(0.5, 2)
  assert.ok(Math.abs(afterImageOffsetY(600) - expected) < 1e-9, `预测 ${expected}，实际 ${afterImageOffsetY(600)}`)
})

test('afterImageScaleMultiplier：0ms 时是 0.95，1200ms 时是 1.14（0.95 起点 × 1.2 官方目标系数），过程中单调递增', () => {
  assert.strictEqual(afterImageScaleMultiplier(0), 0.95)
  assert.strictEqual(afterImageScaleMultiplier(HYPER_DASH_AFTERIMAGE_DURATION_MS), 1.14)
  const s1 = afterImageScaleMultiplier(300)
  const s2 = afterImageScaleMultiplier(900)
  assert.ok(s1 < s2 && s1 >= 0.95 && s2 <= 1.14, `应该单调递增且落在 [0.95,1.14] 区间：${s1} < ${s2}`)
})

// 19b 修复轮 2（核实报告 M6，同上两条中点测试同一条理由）：t=600/1200=0.5 时
// `0.95+(1.14-0.95)*0.5^2 = 0.95+0.19*0.25 = 0.9975`——换成线性会得到
// `0.95+0.19*0.5 = 1.045`，两者相差远超浮点误差。
test('afterImageScaleMultiplier：elapsed=600（t=0.5）精确等于 0.95+0.19*0.5^2=0.9975——独立锁死 Easing.In（t^2）本身，不是只锁单调性（U2 换成线性会红）', () => {
  const expected = 0.95 + (1.14 - 0.95) * Math.pow(0.5, 2)
  assert.ok(Math.abs(afterImageScaleMultiplier(600) - expected) < 1e-9, `预测 ${expected}，实际 ${afterImageScaleMultiplier(600)}`)
})

test('trailDurationMs：dashing/hyperdashing 是 800ms，afterimage 是 1200ms', () => {
  assert.strictEqual(trailDurationMs('dashing'), DASH_TRAIL_FADE_DURATION_MS)
  assert.strictEqual(trailDurationMs('hyperdashing'), DASH_TRAIL_FADE_DURATION_MS)
  assert.strictEqual(trailDurationMs('afterimage'), HYPER_DASH_AFTERIMAGE_DURATION_MS)
})
