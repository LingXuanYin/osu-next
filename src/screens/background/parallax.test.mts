// 50h：视差容器的纯函数（官方 `osu.Game/Graphics/Containers/ParallaxContainer.cs`，pinned-b11b274d）。
// 期望值是按官方公式手算出的字面量（推导写在每条旁边），不 import 产品里的缓动或公式：
//   - 目标偏移 = sign(r) · Damp(0, 1, 0.999, |r|) · 半尺寸 · amount（`:79-88`），r = 光标相对中心的偏移，按官方单位计；
//     `Interpolation.Damp(0, 1, b, e)` = 1 − b^e（framework `Interpolation.cs:27-33`）。
//   - 每帧 `ValueAt(clamp(elapsed, 0, 100), 当前, 目标, 0, 100, OutQuint)`（`:91-93`），缩放同理但时长 1000、目标 1 + |amount|（`:94`）；
//     `ValueAt` 在 current == 0 时原样返回（`Interpolation.cs:356-357`），OutQuint(t) = 1 − (1 − t)^5（`DefaultEasingFunction.cs:84-85`）。
//   - #10 A12（latest-20261126 的 3f3504e）：`MenuParallax` 开关换成 `MenuParallaxScale`（0–2），容器每帧用 `amount = ParallaxAmount × scale`，
//     缩放目标 1 + |amount|，位置与缩放距目标不足 1e-3（`Precision.AlmostEquals`）时直接落在目标；`amount == 0` 且内容已静止时不更新。旧的「关闭」补间已删。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_PARALLAX_AMOUNT, initialParallaxState, screenBackgroundParallax, stepParallax, type ParallaxInput, type ParallaxState } from './parallax.ts'

const W = 1024
const H = 768

function input(over: Partial<ParallaxInput>): ParallaxInput {
  return { elapsedMs: 16, scale: 1, amount: 0.02, pointer: null, width: W, height: H, ...over }
}

function close(actual: number, expected: number, eps: number, msg?: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg ?? ''} 期望 ${expected}，实得 ${actual}`)
}

/** 连续走若干帧（每帧 `frameMs`），返回最后的状态。 */
function run(state: ParallaxState, frames: number, frameMs: number, over: Partial<ParallaxInput>): ParallaxState {
  let s = state
  for (let i = 1; i <= frames; i++) s = stepParallax(s, input({ ...over, elapsedMs: frameMs }))
  return s
}

test('常数：DEFAULT_PARALLAX_AMOUNT = 0.02（ParallaxContainer.cs:20）', () => {
  assert.equal(DEFAULT_PARALLAX_AMOUNT, 0.02)
})

test('光标在中心：目标偏移为 0，位置不动', () => {
  const s = stepParallax(initialParallaxState(), input({ pointer: { x: W / 2, y: H / 2 }, elapsedMs: 100 }))
  assert.equal(s.x, 0)
  assert.equal(s.y, 0)
})

test('光标在右下角（1024×768 容器，单位 1 px）：一帧走满 100 ms 即到目标；Damp 软饱和', () => {
  // r = (512, 384) 单位；(1 − 0.999^512) · 512 · 0.02 = 4.104783；(1 − 0.999^384) · 384 · 0.02 = 2.449916。
  const s = stepParallax(initialParallaxState(), input({ pointer: { x: W, y: H }, elapsedMs: 100 }))
  close(s.x, 4.104783, 1e-5, 'x')
  close(s.y, 2.449916, 1e-5, 'y')
})

test('官方单位：容器 2048×1536（单位 2 px）时，Damp 的指数仍是 512 / 384 单位，偏移按像素半尺寸放大一倍', () => {
  // 半尺寸 1024 / 768 px：(1 − 0.999^512) · 1024 · 0.02 = 8.209566；(1 − 0.999^384) · 768 · 0.02 = 4.899831。
  const s = stepParallax(initialParallaxState(), input({ pointer: { x: 2048, y: 1536 }, width: 2048, height: 1536, elapsedMs: 100 }))
  close(s.x, 8.209566, 1e-5, 'x')
  close(s.y, 4.899831, 1e-5, 'y')
})

test('Damp 饱和：光标远在容器外，偏移趋于 半尺寸 × amount = 512 × 0.02 = 10.24', () => {
  const s = stepParallax(initialParallaxState(), input({ pointer: { x: 1e6, y: H / 2 }, elapsedMs: 100 }))
  close(s.x, 10.24, 1e-9, 'x')
  assert.equal(s.y, 0)
})

test('左上方向符号相反；负的 amount 把方向反过来，缩放仍取 |amount|', () => {
  const left = stepParallax(initialParallaxState(), input({ pointer: { x: 0, y: H / 2 }, elapsedMs: 100 }))
  close(left.x, -4.104783, 1e-5, '左边')
  const negative = stepParallax(initialParallaxState(), input({ pointer: { x: W, y: H / 2 }, elapsedMs: 100, amount: -0.02 }))
  close(negative.x, -4.104783, 1e-5, '负 amount')
  // 缩放：1 + 0.02 · OutQuint(100 / 1000) = 1 + 0.02 · 0.40951 = 1.0081902。
  close(negative.scale, 1.0081902, 1e-9, '负 amount 的缩放')
})

test('100 ms OutQuint 追随：一帧 50 ms 走剩余的 OutQuint(0.5) = 0.96875；16 ms 走 OutQuint(0.16) = 0.581788', () => {
  // 目标 x = (1 − 0.999^256) · 512 · 0.02 = 2.313802（光标在 (768, 384)）。
  const half = stepParallax(initialParallaxState(), input({ pointer: { x: 768, y: H / 2 }, elapsedMs: 50 }))
  close(half.x, 2.313802 * 0.96875, 1e-5, '50 ms')
  const frame = stepParallax(initialParallaxState(), input({ pointer: { x: 768, y: H / 2 }, elapsedMs: 16 }))
  close(frame.x, 2.313802 * 0.581788, 1e-5, '16 ms')
})

test('帧时间夹在 [0, 100]：500 ms 的一帧与 100 ms 相同；0 ms 的一帧什么都不变（ValueAt 在 current == 0 时原样返回）', () => {
  const long = stepParallax(initialParallaxState(), input({ pointer: { x: W, y: H }, elapsedMs: 500 }))
  close(long.x, 4.104783, 1e-5, '500 ms')
  close(long.scale, 1.0081902, 1e-9, '500 ms 的缩放按 100 ms 算')
  const zero = stepParallax(initialParallaxState(), input({ pointer: { x: W, y: H }, elapsedMs: 0 }))
  assert.equal(zero.x, 0)
  assert.equal(zero.scale, 1)
})

test('缩放：从 1 起按 1000 ms OutQuint 逐帧逼近 1 + |amount|；没有光标时目标偏移为 0', () => {
  const one = stepParallax(initialParallaxState(), input({ elapsedMs: 100 }))
  close(one.scale, 1.0081902, 1e-9, '一帧 100 ms')
  assert.equal(one.x, 0)
  const later = run(initialParallaxState(), 300, 16, {})
  close(later.scale, 1.02, 1e-6, '几秒之后')
  const button = run(initialParallaxState(), 300, 16, { amount: 0.01 })
  close(button.scale, 1.01, 1e-6, '主菜单按钮容器 0.01')
})

test('视差量 0（官方 `MenuParallaxScale` = 0，`ParallaxContainer.cs:63-66`）：位置 0、缩放 1 的内容什么都不动，光标再远也不跟', () => {
  const s = run(initialParallaxState(), 50, 16, { scale: 0, pointer: { x: W, y: H } })
  assert.equal(s.x, 0)
  assert.equal(s.y, 0)
  assert.equal(s.scale, 1)
})

test('视差量 2：有效 amount = amount × 2（`ParallaxContainer.cs:63`）——偏移与缩放增量都翻倍', () => {
  // 右下角：(1 − 0.999^512) · 512 · 0.04 = 8.209566；缩放目标 1 + 0.04。
  const s = run(initialParallaxState(), 60, 16, { scale: 2, pointer: { x: W, y: H } })
  close(s.x, 8.209566, 1e-5, 'x')
  close(s.y, 4.899831, 1e-5, 'y')
  close(s.scale, 1.04, 1e-6, '缩放')
})

test('视差量 0.5：偏移与缩放增量减半；负 amount 乘视差量仍反向、缩放取 |amount × 视差量|', () => {
  const s = run(initialParallaxState(), 60, 16, { scale: 0.5, pointer: { x: W, y: H } })
  close(s.x, 2.052392, 1e-5, 'x')
  close(s.scale, 1.01, 1e-6, '缩放')
  const rev = run(initialParallaxState(), 60, 16, { scale: 0.5, amount: -0.02, pointer: { x: W, y: H } })
  close(rev.x, -2.052392, 1e-5, '反向')
  close(rev.scale, 1.01, 1e-6, '反向的缩放')
})

test('视差量从 1 调到 0：不再有 1000 ms 回零的补间——位置每帧按 100 ms OutQuint 追随新目标 0，缩放按 1000 ms OutQuint 回 1（官方 `:93-101`）', () => {
  const pointer = { x: W, y: H }
  const on = run(initialParallaxState(), 60, 16, { pointer })
  close(on.x, 4.104783, 1e-5, '开着时已到目标')
  close(on.scale, 1.02, 1e-6)
  // 一帧 50 ms：位置剩 1 − OutQuint(0.5) = 0.03125；缩放从 1.02 朝 1 走 OutQuint(0.05) = 1 − 0.95^5 = 0.226219。
  const next = stepParallax(on, input({ scale: 0, elapsedMs: 50, pointer }))
  close(next.x, 4.104783 * 0.03125, 1e-5, '位置')
  close(next.scale, 1.02 - 0.02 * 0.226219, 1e-6, '缩放')
  // 走够久之后落在 0 / 1，且之后原样返回。
  const done = run(next, 400, 16, { scale: 0, pointer })
  assert.equal(done.x, 0)
  assert.equal(done.y, 0)
  assert.equal(done.scale, 1)
})

test('距目标不足 1e-3 时直接落在目标（官方 `Precision.AlmostEquals`，`:90-96`）', () => {
  const near = { ...initialParallaxState(), x: 0.0004, y: -0.0004, scale: 1.0199 }
  const s = stepParallax(near, input({ scale: 1, elapsedMs: 0 }))
  assert.equal(s.x, 0)
  assert.equal(s.y, 0)
  assert.equal(s.scale, 1.02)
})

test('背景栈的 amount = 0.02 × 当前屏的 BackgroundParallaxAmount（OsuScreenStack.cs:66-67）：缺省 1（OsuScreen.cs:97），游玩 0.1（Player.cs:69），过渡屏快速重开 0、否则 1（PlayerLoader.cs:68）', () => {
  for (const name of ['intro', 'menu', 'select', 'results']) assert.equal(screenBackgroundParallax({ name }, false), 0.02, name)
  close(screenBackgroundParallax({ name: 'play', phase: 'playing' }, false), 0.002, 1e-15)
  close(screenBackgroundParallax({ name: 'play', phase: 'playing' }, true), 0.002, 1e-15, '快速重开之后的游玩仍是 0.1')
  assert.equal(screenBackgroundParallax({ name: 'play', phase: 'loader' }, false), 0.02)
  assert.equal(screenBackgroundParallax({ name: 'play', phase: 'loader' }, true), 0)
})

test('#159 桌面视口：给了视口尺寸，单位仍是 min(容器宽 / 1024, 容器高 / 768)（1280×720 视口里 1024×768 的容器单位 1 px，与上面手算的 4.104783 / 2.449916 相同）', () => {
  const s = stepParallax(initialParallaxState(), input({ pointer: { x: W, y: H }, elapsedMs: 100, viewportWidth: 1280, viewportHeight: 720 }))
  close(s.x, 4.104783, 1e-5, 'x')
  close(s.y, 2.449916, 1e-5, 'y')
})

test('#159 手机横屏视口 844×390：单位按长边 1024 单位（844 / 1024 px），Damp 的指数是 422 / (844/1024) = 512 单位', () => {
  // 容器 844×390，光标在右下角：r = (422, 195) px ÷ (844/1024) = (512, 236.587…) 单位；
  // x = (1 − 0.999^512) · 422 · 0.02 = 3.383239；y = (1 − 0.999^236.588) · 195 · 0.02 = 0.822029（旧公式的单位是 390 / 768 = 0.508 px，两个值都会不同）。
  const s = stepParallax(initialParallaxState(), input({ pointer: { x: 844, y: 390 }, width: 844, height: 390, elapsedMs: 100, viewportWidth: 844, viewportHeight: 390 }))
  close(s.x, 3.383239, 1e-5, 'x')
  close(s.y, 0.822029, 1e-5, 'y')
})
