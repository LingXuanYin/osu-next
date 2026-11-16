// 122（D-03 / D-04）：血条开局逐步充满、命中闪光、失误损伤段的颜色曲线。
//   官方 `HealthDisplay.cs:105-123`：`increase_delay = 150`，每 150 ms 一步，`Current` 加 0.05（线性过渡 150 ms），每步 `Flash` 一次；`:84-89` 血量第一次变化时结束；
//   `:125-139` 结束时 `Current` 立刻到位；`ArgonHealthDisplay.cs:181-186` 结束后主条 500 ms OutQuint、发光值 250 ms OutQuint 走到当前值；
//   `:188-198` `Flash`：光晕色 30 ms OutQuint 变白、再 300 ms OutQuint 回基色（失误显示期间不闪）；
//   `:200-216` 失误：损伤段（发光条 BarColour，平时白）100 ms OutQuint → (255,147,147)，再 800 ms OutQuint → (255,93,93)；光晕立刻变红（不透明）；
//   `:218-232` 结束：BarColour / GlowColour 300 ms `Easing.In`（二次）回基色；`:205-208` 保持 500 ms 后发光值 300 ms OutQuint 走回当前值。
// 期望值手算：OutQuint(p) = 1 − (1 − p)^5，In(p) = p²。旧的 07b 用例在 `healthDisplayModel.test.mts`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHealthDisplay, startInitialAnimation, stepHealthDisplay } from './healthDisplayModel.ts'

const outQuint = (p: number): number => 1 - Math.pow(1 - p, 5)

type State = ReturnType<typeof createHealthDisplay>

function runTo(s: State, health: number, fromMs: number, toMs: number, opts: { hitsAt?: readonly number[]; missedAt?: number } = {}): void {
  for (let t = fromMs; t < toMs; t += 10) stepHealthDisplay(s, { health, nowMs: t, dtMs: 10, missed: opts.missedAt === t, hits: opts.hitsAt?.includes(t) ? 1 : 0 })
}

test('开局充满（D-03）：每 150 ms 一步、每步 +0.05（线性 150 ms）、每步闪一次；3000 ms 到满', () => {
  const s = createHealthDisplay(0)
  startInitialAnimation(s, 0, 1)
  assert.equal(s.current, 0)
  runTo(s, 1, 0, 150)
  assert.equal(s.current, 0, '150 ms 之前一步都没走')
  assert.equal(s.flashes, 0)
  runTo(s, 1, 150, 230)
  assert.ok(Math.abs(s.current - (0.05 * (220 - 150)) / 150) < 1e-9, `220 ms 的 Current：${s.current}`)
  runTo(s, 1, 230, 310)
  assert.ok(Math.abs(s.current - 0.05) < 1e-9, `300 ms：第 1 步刚走完 = 0.05：${s.current}`)
  runTo(s, 1, 310, 1510)
  assert.ok(Math.abs(s.current - (0.05 * (1500 - 150)) / 150) < 1e-9, `1500 ms 的 Current = 0.45：${s.current}`)
  assert.equal(s.flashes, 10, '150、300 … 1500：十次闪')
  runTo(s, 1, 1510, 2990)
  assert.ok(s.current < 0.95 + 1e-9 && s.current > 0.94, `2980 ms 还没满：${s.current}`)
  assert.ok(s.healthBar < 0.95)
  runTo(s, 1, 2990, 3010)
  assert.equal(s.current, 1, '3000 ms 的第 20 步到顶：Current 立刻到位')
  assert.equal(s.flashes, 20)
  runTo(s, 1, 3010, 3600)
  assert.ok(s.healthBar > 0.999, `之后 500 ms 内主条追平：${s.healthBar}`)
  assert.equal(s.flashes, 20, '结束之后不再按步闪')
})

test('开局充满：显示值是 Current 的阻尼跟随，所以不会超前 Current', () => {
  const s = createHealthDisplay(0)
  startInitialAnimation(s, 0, 1)
  for (let t = 0; t < 2900; t += 10) {
    stepHealthDisplay(s, { health: 1, nowMs: t, dtMs: 10, missed: false, hits: 0 })
    assert.ok(s.healthBar <= s.current + 1e-9, `t=${t} 显示值不超前 Current`)
  }
  assert.ok(s.healthBar < 0.92 && s.healthBar > 0.85, `2.9 s 时 Current = 0.917，主条落后一点：${s.healthBar}`)
})

test('开局充满：血量第一次变化时提前结束，Current 立刻 = 血量，主条 500 ms OutQuint 走过去', () => {
  const run = (afterMs: number): { before: number; v: number; current: number } => {
    const s = createHealthDisplay(0)
    startInitialAnimation(s, 0, 1)
    runTo(s, 1, 0, 1000)
    const before = s.healthBar
    runTo(s, 0.98, 1000, 1000 + afterMs + 10)
    return { before, v: s.healthBar, current: s.current }
  }
  assert.equal(run(0).current, 0.98)
  for (const after of [50, 100, 200]) {
    const { before, v } = run(after)
    const lower = before + (0.98 - before) * outQuint(after / 500)
    assert.ok(v >= lower - 0.02 && v <= 0.98 + 1e-9, `${after} ms：主条 ${v}，OutQuint 下界 ${lower}`)
  }
  assert.ok(run(500).v > 0.979)
})

test('开局不充满：目标 ≤ 初值（taiko 从 0 起）时没有动画，也没有闪', () => {
  const s = createHealthDisplay(0)
  startInitialAnimation(s, 0, 0)
  runTo(s, 0, 0, 600)
  assert.equal(s.current, 0)
  assert.equal(s.flashes, 0)
})

test('命中闪光（D-04）：光晕 30 ms OutQuint 变白，再 300 ms OutQuint 回基色', () => {
  const s = createHealthDisplay(1)
  runTo(s, 1, 0, 1000)
  assert.equal(s.glow.white, 0)
  runTo(s, 1, 1000, 1011, { hitsAt: [1000] })
  assert.equal(s.flashes, 1)
  assert.ok(Math.abs(s.glow.white - outQuint(10 / 30)) < 1e-9, `+10 ms：${s.glow.white}`)
  runTo(s, 1, 1020, 1031)
  assert.ok(Math.abs(s.glow.white - 1) < 1e-9, `+30 ms 全白：${s.glow.white}`)
  runTo(s, 1, 1040, 1181)
  assert.ok(Math.abs(s.glow.white - (1 - outQuint(150 / 300))) < 1e-9, `+180 ms（回基色走了 150 ms）：${s.glow.white}`)
  runTo(s, 1, 1190, 1400)
  assert.ok(s.glow.white < 1e-9, '回到基色')
  assert.equal(s.glow.base, 1)
})

test('命中闪光：失误显示期间不闪', () => {
  const s = createHealthDisplay(1)
  runTo(s, 0.5, 0, 100, { missedAt: 0 })
  assert.equal(s.missing, true)
  const white = s.glow.white
  runTo(s, 0.5, 100, 210, { hitsAt: [100] })
  assert.equal(s.flashes, 0)
  assert.equal(s.glow.white, white)
})

test('失误（D-04）：损伤段第一帧就是白（可见），100 ms OutQuint 到 (255,147,147)，再 800 ms OutQuint 到 (255,93,93)；光晕立刻变红', () => {
  const s = createHealthDisplay(1)
  runTo(s, 1, 0, 1000)
  stepHealthDisplay(s, { health: 0.7, nowMs: 1000, dtMs: 10, missed: true, hits: 0 })
  assert.deepEqual([...s.damageColour].map(Math.round), [255, 255, 255], '第一帧：白')
  assert.ok(s.glowAlpha > 0.99, '第一帧：损伤段已经不透明')
  assert.equal(s.glow.red, 1, '光晕立刻全红')
  const read = (afterMs: number): number => {
    const t = createHealthDisplay(1)
    runTo(t, 1, 0, 1000)
    stepHealthDisplay(t, { health: 0.7, nowMs: 1000, dtMs: 10, missed: true, hits: 0 })
    runTo(t, 0.7, 1010, 1000 + afterMs + 1)
    return t.damageColour[1]!
  }
  const g50 = 255 + (147 - 255) * outQuint(50 / 100)
  assert.ok(Math.abs(read(50) - g50) < 1.5, `+50 ms 的 G：${read(50)} 应 ≈ ${g50}`)
  assert.ok(Math.abs(read(100) - 147) < 1.5, `+100 ms 的 G ≈ 147：${read(100)}`)
  const g400 = 147 + (93 - 147) * outQuint(300 / 800)
  assert.ok(Math.abs(read(400) - g400) < 1.5, `+400 ms 的 G：${read(400)} 应 ≈ ${g400}`)
})

test('失误结束：光晕 300 ms In（二次）回基色；发光值 300 ms OutQuint 走回当前值', () => {
  const s = createHealthDisplay(1)
  runTo(s, 1, 0, 1000)
  stepHealthDisplay(s, { health: 0.5, nowMs: 1000, dtMs: 10, missed: true, hits: 0 })
  runTo(s, 0.5, 1010, 1500)
  assert.equal(s.missing, true, '1500 ms 之前还在失误显示')
  runTo(s, 0.5, 1500, 1511)
  assert.equal(s.missing, false)
  runTo(s, 0.5, 1511, 1660)
  assert.ok(s.glow.red > 0 && s.glow.red < 1)
  assert.ok(Math.abs(s.glow.red - (1 - 0.25)) < 0.08, `+150 ms 光晕红的权重 ≈ 0.75：${s.glow.red}`)
  runTo(s, 0.5, 1660, 2200)
  assert.ok(s.glow.red < 1e-9)
  assert.ok(Math.abs(s.glowBar - 0.5) < 0.001)
})
