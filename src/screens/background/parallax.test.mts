// 50h：视差容器的纯函数（官方 `osu.Game/Graphics/Containers/ParallaxContainer.cs`，pinned-b11b274d）。
// 期望值是按官方公式手算出的字面量（推导写在每条旁边），不 import 产品里的缓动或公式：
//   - 目标偏移 = sign(r) · Damp(0, 1, 0.999, |r|) · 半尺寸 · amount（`:79-88`），r = 光标相对中心的偏移，按官方单位计；
//     `Interpolation.Damp(0, 1, b, e)` = 1 − b^e（framework `Interpolation.cs:27-33`）。
//   - 每帧 `ValueAt(clamp(elapsed, 0, 100), 当前, 目标, 0, 100, OutQuint)`（`:91-93`），缩放同理但时长 1000、目标 1 + |amount|（`:94`）；
//     `ValueAt` 在 current == 0 时原样返回（`Interpolation.cs:356-357`），OutQuint(t) = 1 − (1 − t)^5（`DefaultEasingFunction.cs:84-85`）。
//   - 关闭时 `MoveTo(0, firstUpdate ? 0 : 1000, OutQuint)` 并把缩放直接设为 1 + |amount|（`:53-60`）；开机时就是关的，不触发（`ValueChanged` 不在绑定时回调）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_PARALLAX_AMOUNT, initialParallaxState, screenBackgroundParallax, stepParallax, type ParallaxInput, type ParallaxState } from './parallax.ts'

const W = 1024
const H = 768

function input(over: Partial<ParallaxInput>): ParallaxInput {
  return { nowMs: 0, elapsedMs: 16, enabled: true, amount: 0.02, pointer: null, width: W, height: H, ...over }
}

function close(actual: number, expected: number, eps: number, msg?: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg ?? ''} 期望 ${expected}，实得 ${actual}`)
}

/** 连续走若干帧（每帧 `frameMs`），返回最后的状态。 */
function run(state: ParallaxState, frames: number, frameMs: number, over: Partial<ParallaxInput>, startMs = 0): ParallaxState {
  let s = state
  for (let i = 1; i <= frames; i++) s = stepParallax(s, input({ ...over, nowMs: startMs + i * frameMs, elapsedMs: frameMs }))
  return s
}

test('常数：DEFAULT_PARALLAX_AMOUNT = 0.02（ParallaxContainer.cs:20）', () => {
  assert.equal(DEFAULT_PARALLAX_AMOUNT, 0.02)
})

test('光标在中心：目标偏移为 0，位置不动', () => {
  const s = stepParallax(initialParallaxState(true), input({ pointer: { x: W / 2, y: H / 2 }, elapsedMs: 100 }))
  assert.equal(s.x, 0)
  assert.equal(s.y, 0)
})

test('光标在右下角（1024×768 容器，单位 1 px）：一帧走满 100 ms 即到目标；Damp 软饱和', () => {
  // r = (512, 384) 单位；(1 − 0.999^512) · 512 · 0.02 = 4.104783；(1 − 0.999^384) · 384 · 0.02 = 2.449916。
  const s = stepParallax(initialParallaxState(true), input({ pointer: { x: W, y: H }, elapsedMs: 100 }))
  close(s.x, 4.104783, 1e-5, 'x')
  close(s.y, 2.449916, 1e-5, 'y')
})

test('官方单位：容器 2048×1536（单位 2 px）时，Damp 的指数仍是 512 / 384 单位，偏移按像素半尺寸放大一倍', () => {
  // 半尺寸 1024 / 768 px：(1 − 0.999^512) · 1024 · 0.02 = 8.209566；(1 − 0.999^384) · 768 · 0.02 = 4.899831。
  const s = stepParallax(initialParallaxState(true), input({ pointer: { x: 2048, y: 1536 }, width: 2048, height: 1536, elapsedMs: 100 }))
  close(s.x, 8.209566, 1e-5, 'x')
  close(s.y, 4.899831, 1e-5, 'y')
})

test('Damp 饱和：光标远在容器外，偏移趋于 半尺寸 × amount = 512 × 0.02 = 10.24', () => {
  const s = stepParallax(initialParallaxState(true), input({ pointer: { x: 1e6, y: H / 2 }, elapsedMs: 100 }))
  close(s.x, 10.24, 1e-9, 'x')
  assert.equal(s.y, 0)
})

test('左上方向符号相反；负的 amount 把方向反过来，缩放仍取 |amount|', () => {
  const left = stepParallax(initialParallaxState(true), input({ pointer: { x: 0, y: H / 2 }, elapsedMs: 100 }))
  close(left.x, -4.104783, 1e-5, '左边')
  const negative = stepParallax(initialParallaxState(true), input({ pointer: { x: W, y: H / 2 }, elapsedMs: 100, amount: -0.02 }))
  close(negative.x, -4.104783, 1e-5, '负 amount')
  // 缩放：1 + 0.02 · OutQuint(100 / 1000) = 1 + 0.02 · 0.40951 = 1.0081902。
  close(negative.scale, 1.0081902, 1e-9, '负 amount 的缩放')
})

test('100 ms OutQuint 追随：一帧 50 ms 走剩余的 OutQuint(0.5) = 0.96875；16 ms 走 OutQuint(0.16) = 0.581788', () => {
  // 目标 x = (1 − 0.999^256) · 512 · 0.02 = 2.313802（光标在 (768, 384)）。
  const half = stepParallax(initialParallaxState(true), input({ pointer: { x: 768, y: H / 2 }, elapsedMs: 50 }))
  close(half.x, 2.313802 * 0.96875, 1e-5, '50 ms')
  const frame = stepParallax(initialParallaxState(true), input({ pointer: { x: 768, y: H / 2 }, elapsedMs: 16 }))
  close(frame.x, 2.313802 * 0.581788, 1e-5, '16 ms')
})

test('帧时间夹在 [0, 100]：500 ms 的一帧与 100 ms 相同；0 ms 的一帧什么都不变（ValueAt 在 current == 0 时原样返回）', () => {
  const long = stepParallax(initialParallaxState(true), input({ pointer: { x: W, y: H }, elapsedMs: 500 }))
  close(long.x, 4.104783, 1e-5, '500 ms')
  close(long.scale, 1.0081902, 1e-9, '500 ms 的缩放按 100 ms 算')
  const zero = stepParallax(initialParallaxState(true), input({ pointer: { x: W, y: H }, elapsedMs: 0 }))
  assert.equal(zero.x, 0)
  assert.equal(zero.scale, 1)
})

test('缩放：从 1 起按 1000 ms OutQuint 逐帧逼近 1 + |amount|；没有光标时目标偏移为 0', () => {
  const one = stepParallax(initialParallaxState(true), input({ elapsedMs: 100 }))
  close(one.scale, 1.0081902, 1e-9, '一帧 100 ms')
  assert.equal(one.x, 0)
  const later = run(initialParallaxState(true), 300, 16, {})
  close(later.scale, 1.02, 1e-6, '几秒之后')
  const button = run(initialParallaxState(true), 300, 16, { amount: 0.01 })
  close(button.scale, 1.01, 1e-6, '主菜单按钮容器 0.01')
})

test('关闭：缩放立即设为 1 + |amount|，位置从关闭那一刻起 1000 ms OutQuint 回到 0，期间不再跟光标', () => {
  const pointer = { x: W, y: H }
  // 每帧 16 ms 剩 (1 − 0.16)^5 = 0.418；40 帧剩 0.418^40 ≈ 7e-16，已到目标。
  const on = run(initialParallaxState(true), 40, 16, { pointer })
  close(on.x, 4.104783, 1e-5, '开着时已到目标')
  assert.ok(on.scale < 1.02)
  const t0 = 1000
  const off = stepParallax(on, input({ nowMs: t0, elapsedMs: 16, enabled: false, pointer }))
  assert.equal(off.scale, 1.02, '关闭那一刻缩放直接设为 1.02')
  close(off.x, 4.104783, 1e-5, '关闭那一帧（t = 0）还在原处')
  // t = 300：剩 (1 − 0.3)^5 = 0.16807；t = 500：剩 0.5^5 = 0.03125；光标挪到左上也不影响。
  const at300 = stepParallax(off, input({ nowMs: t0 + 300, elapsedMs: 16, enabled: false, pointer: { x: 0, y: 0 } }))
  close(at300.x, 4.104783 * 0.16807, 1e-5, 't = 300')
  close(at300.y, 2.449916 * 0.16807, 1e-5, 't = 300 y')
  const at500 = stepParallax(at300, input({ nowMs: t0 + 500, elapsedMs: 16, enabled: false, pointer: { x: 0, y: 0 } }))
  close(at500.x, 4.104783 * 0.03125, 1e-5, 't = 500')
  const at1000 = stepParallax(at500, input({ nowMs: t0 + 1000, elapsedMs: 16, enabled: false, pointer: { x: 0, y: 0 } }))
  assert.equal(at1000.x, 0)
  assert.equal(at1000.y, 0)
  assert.equal(at1000.scale, 1.02, '缩放保持')
  const after = run(at1000, 20, 16, { enabled: false, pointer: { x: W, y: H } }, t0 + 1000)
  assert.equal(after.x, 0, '关着时不跟光标')
  assert.equal(after.scale, 1.02)
})

test('开机时就是关的：不触发关闭的那一段（官方 ValueChanged 不在绑定时回调），缩放留在 1、位置 0', () => {
  const s = run(initialParallaxState(false), 50, 16, { enabled: false, pointer: { x: W, y: H } })
  assert.equal(s.scale, 1)
  assert.equal(s.x, 0)
  assert.equal(s.y, 0)
})

test('还没走过一帧就被关掉（firstUpdate）：位置立即归 0，不走 1000 ms', () => {
  const fresh: ParallaxState = { ...initialParallaxState(true), x: 3, y: 2 }
  const off = stepParallax(fresh, input({ nowMs: 0, enabled: false }))
  assert.equal(off.x, 0)
  assert.equal(off.y, 0)
  assert.equal(off.scale, 1.02)
})

test('回零途中重新打开：回零的补间仍盖住位置直到走完（官方 MoveTo 的变换在 Update 之后应用），之后从 0 起追随', () => {
  const pointer = { x: W, y: H }
  const on = run(initialParallaxState(true), 40, 16, { pointer })
  const off = stepParallax(on, input({ nowMs: 1000, enabled: false, pointer }))
  const reOn = stepParallax(off, input({ nowMs: 1500, elapsedMs: 16, enabled: true, pointer }))
  close(reOn.x, 4.104783 * 0.03125, 1e-5, '重新打开后 t = 500 仍是补间值')
  const done = stepParallax(reOn, input({ nowMs: 2000, elapsedMs: 16, enabled: true, pointer }))
  assert.equal(done.x, 0, '补间走完的那一帧落在 0')
  const follow = stepParallax(done, input({ nowMs: 2050, elapsedMs: 50, enabled: true, pointer }))
  close(follow.x, 4.104783 * 0.96875, 1e-5, '之后照常追随')
})

test('背景栈的 amount = 0.02 × 当前屏的 BackgroundParallaxAmount（OsuScreenStack.cs:66-67）：缺省 1（OsuScreen.cs:97），游玩 0.1（Player.cs:69），过渡屏快速重开 0、否则 1（PlayerLoader.cs:68）', () => {
  for (const name of ['intro', 'menu', 'select', 'results']) assert.equal(screenBackgroundParallax({ name }, false), 0.02, name)
  close(screenBackgroundParallax({ name: 'play', phase: 'playing' }, false), 0.002, 1e-15)
  close(screenBackgroundParallax({ name: 'play', phase: 'playing' }, true), 0.002, 1e-15, '快速重开之后的游玩仍是 0.1')
  assert.equal(screenBackgroundParallax({ name: 'play', phase: 'loader' }, false), 0.02)
  assert.equal(screenBackgroundParallax({ name: 'play', phase: 'loader' }, true), 0)
})
