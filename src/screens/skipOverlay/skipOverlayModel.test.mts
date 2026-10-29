// 16c 号票 S4a：`skipOverlayModel.ts`（官方 `SkipOverlay`）的单测。纯模块，用假时间喂两条时间轴：
// 谱面时间 `currentTimeMs`、实时 `nowMs`。期望值手算：缓动按框架 `DefaultEasingFunction.cs` 的公式在本文件里
// 重写一遍（OutQuint `:84-85`、OutExpo `:104-105`、OutElastic `:126-127`），不 import 被测模块的常量，
// 也不 import `storyboard/easing.ts`（被测模块用的是它，用它当期望值等于拿答案对答案）。
//
// 时间线约定：创建时刻 nowMs = 0；`warm()` 在 0 与 400 各 step 一次，使 ButtonContainer 走完 300 ms 淡入、
// 子树（FadeContainer / Button）开始更新。创建后自动隐藏的计时器从 nowMs = 1000 到期。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AUTO_SKIP_IDLE, AUTO_SKIP_INTERVAL_MS, autoSkipRequest, autoSkipStep, createSkipOverlayModel, type AutoSkipState, type SkipOverlayModel, type SkipOverlaySnapshot } from './skipOverlayModel.ts'

// ── 手算用的参考缓动（框架公式）──────────────────────────────────────────────────────────

const outQuint = (t: number): number => Math.pow(t - 1, 5) + 1
const outExpo = (t: number): number => -Math.pow(2, -10 * t) + 1 + Math.pow(2, -10) * t
const outElastic = (t: number): number => Math.pow(2, -10 * t) * Math.sin(((t - 0.3 / 4) * (2 * Math.PI)) / 0.3) + 1 - Math.pow(2, -11) * t

function near(actual: number, expected: number, message: string, eps = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message}：期望 ${expected}，实际 ${actual}`)
}

/** 快照是同一个对象、字段原地更新：要对比不同时刻就得复制。 */
function copy(m: SkipOverlayModel): SkipOverlaySnapshot {
  return { ...m.snapshot() }
}

// start 6000、display 0 → fadeOutBegin 5000：可用期 [0, 5000)。
function make(nowMs = 0): SkipOverlayModel {
  return createSkipOverlayModel({ startTimeMs: 6000, displayTimeMs: 0, nowMs })
}

function warm(m: SkipOverlayModel, startNowMs = 0): void {
  m.step({ currentTimeMs: 0, nowMs: startNowMs })
  m.step({ currentTimeMs: 0, nowMs: startNowMs + 400 })
}

// ── 创建与过期 ─────────────────────────────────────────────────────────────────────────

test('创建：非过期实例的初始读数（容器 StartHidden、FadeContainer 可见、条宽 1）', () => {
  const s = make().snapshot()
  assert.equal(s.expired, false)
  assert.equal(s.startTimeMs, 6000)
  assert.equal(s.fadeOutBeginTimeMs, 5000)
  assert.equal(s.displayTimeMs, 0)
  assert.equal(s.buttonState, 'hidden')
  assert.equal(s.buttonAlpha, 0)
  assert.equal(s.fadeState, 'visible')
  assert.equal(s.fadeAlpha, 1)
  assert.equal(s.barWidth, 1)
  assert.equal(s.scale, 1)
  assert.equal(s.backgroundAlpha, 0.2)
  assert.equal(s.chevronSpacing, 0)
  assert.equal(s.hoverMix, 0)
  assert.equal(s.flashMix, 0)
  assert.equal(s.skipCount, 0)
  assert.equal(s.buttonHovered, false)
  assert.equal(s.buttonPressed, false)
  // `button.Action = …`（:149）把 Enabled 置 true，经绑定带上 inSkipPeriod（第一次 Update 之前）。
  assert.equal(s.inSkipPeriod, true)
  assert.equal(s.progress, 1)
})

test('过期判据：fadeOutBegin 等于 displayTime 即过期（:143 是 <=）；大 1 毫秒则不过期', () => {
  // start 1000 → fadeOutBegin 0，display 0：相等
  const equal = createSkipOverlayModel({ startTimeMs: 1000, displayTimeMs: 0, nowMs: 0 })
  assert.equal(equal.snapshot().expired, true)
  assert.equal(equal.snapshot().fadeOutBeginTimeMs, 0)
  // start 1001 → fadeOutBegin 1 > 0
  assert.equal(createSkipOverlayModel({ startTimeMs: 1001, displayTimeMs: 0, nowMs: 0 }).snapshot().expired, false)
  // fadeOutBegin 小于 display
  assert.equal(createSkipOverlayModel({ startTimeMs: 500, displayTimeMs: 0, nowMs: 0 }).snapshot().expired, true)
  // display 为负（起播在 0 之前）：start 2000 → fadeOutBegin 1000 > −3000，不过期（官方 TestSceneStoryboardWithIntro 的前提）
  assert.equal(createSkipOverlayModel({ startTimeMs: 2000, displayTimeMs: -3000, nowMs: 0 }).snapshot().expired, false)
  // 判据看 displayTime，不是 0：start 2000、display 1000 → fadeOutBegin 1000 <= 1000 过期
  assert.equal(createSkipOverlayModel({ startTimeMs: 2000, displayTimeMs: 1000, nowMs: 0 }).snapshot().expired, true)
})

test('过期的实例此后什么都不做：requestSkip / click / pointerDown 恒为 false，读数不动', () => {
  const m = createSkipOverlayModel({ startTimeMs: 1000, displayTimeMs: 0, nowMs: 0 })
  const before = copy(m)
  m.step({ currentTimeMs: 0, nowMs: 100 })
  m.pointerEnter(150)
  m.pointerMove(false, 200)
  assert.equal(m.pointerDown(250), false)
  m.pointerUp(260)
  assert.equal(m.click(300), false)
  assert.equal(m.requestSkip(350), false)
  m.step({ currentTimeMs: 0, nowMs: 400 })
  m.pointerLeave(450)
  assert.deepEqual(copy(m), before)
  assert.equal(m.snapshot().skipCount, 0)
  assert.equal(m.snapshot().inSkipPeriod, false)
})

test('snapshot() 恒为同一个对象（每帧零分配）', () => {
  const m = make()
  const first = m.snapshot()
  warm(m)
  m.requestSkip(500)
  assert.equal(m.snapshot(), first)
  assert.equal(m.snapshot(), m.snapshot())
})

// ── 进度与可用期 ───────────────────────────────────────────────────────────────────────

test('进度公式：1 − (current − display) / (fadeOutBegin − display)，下限 0、不夹上界', () => {
  const m = make()
  m.step({ currentTimeMs: 0, nowMs: 0 })
  assert.equal(m.snapshot().progress, 1)
  m.step({ currentTimeMs: 2500, nowMs: 10 })
  assert.equal(m.snapshot().progress, 0.5)
  m.step({ currentTimeMs: 4000, nowMs: 20 })
  near(m.snapshot().progress, 0.2, 'progress at 4000')
  m.step({ currentTimeMs: 5000, nowMs: 30 })
  assert.equal(m.snapshot().progress, 0)
  m.step({ currentTimeMs: 5500, nowMs: 40 })
  assert.equal(m.snapshot().progress, 0)
  // 在 displayTime 之前（倒回去）：大于 1
  m.step({ currentTimeMs: -1000, nowMs: 50 })
  near(m.snapshot().progress, 1.2, 'progress at -1000')
})

test('进度公式：display 为负时分母是 fadeOutBegin − display', () => {
  // start 6000 → fadeOutBegin 5000；display −1000 → 分母 6000；current 2000 → 1 − 3000 / 6000
  const m = createSkipOverlayModel({ startTimeMs: 6000, displayTimeMs: -1000, nowMs: 0 })
  m.step({ currentTimeMs: 2000, nowMs: 0 })
  assert.equal(m.snapshot().progress, 0.5)
})

test('可用期是 [display, fadeOutBegin)：恰为 fadeOutBegin 时不可用；回到之前又可用', () => {
  const m = make()
  m.step({ currentTimeMs: 0, nowMs: 0 })
  assert.equal(m.snapshot().inSkipPeriod, true)
  m.step({ currentTimeMs: 4999.5, nowMs: 10 })
  assert.equal(m.snapshot().inSkipPeriod, true)
  m.step({ currentTimeMs: 5000, nowMs: 20 })
  assert.equal(m.snapshot().inSkipPeriod, false)
  m.step({ currentTimeMs: 4999, nowMs: 30 })
  assert.equal(m.snapshot().inSkipPeriod, true)
  // current 等于 display 时仍可用（进度恰为 1）
  m.step({ currentTimeMs: 0, nowMs: 40 })
  assert.equal(m.snapshot().inSkipPeriod, true)
})

// ── 剩余时间条的阻尼 ───────────────────────────────────────────────────────────────────

test('剩余时间条阻尼（半衰期 40 ms）：手算两步 1 → 0.75 → 0.625', () => {
  const m = make()
  m.step({ currentTimeMs: 0, nowMs: 0 })
  assert.equal(m.snapshot().barWidth, 1)
  // progress 0.5；elapsed 40 = 一个半衰期：1 + (0.5 − 1) × (1 − 0.5) = 0.75
  m.step({ currentTimeMs: 2500, nowMs: 40 })
  assert.equal(m.snapshot().barWidth, 0.75)
  // 再一个半衰期：0.75 + (0.5 − 0.75) × 0.5 = 0.625
  m.step({ currentTimeMs: 2500, nowMs: 80 })
  assert.equal(m.snapshot().barWidth, 0.625)
})

test('剩余时间条阻尼：elapsed 取绝对值（nowMs 倒退 40 与前进 40 同效）；elapsed 为 0 不动', () => {
  const m = make()
  m.step({ currentTimeMs: 2500, nowMs: 80 })
  // 创建时 nowMs = 0，第一步 elapsed = 80：1 + (0.5 − 1) × (1 − 0.25) = 0.625
  assert.equal(m.snapshot().barWidth, 0.625)
  // nowMs 倒退到 40：elapsed = |40 − 80| = 40：0.625 + (0.5 − 0.625) × 0.5 = 0.5625
  m.step({ currentTimeMs: 2500, nowMs: 40 })
  assert.equal(m.snapshot().barWidth, 0.5625)
  // 同一时刻再 step：elapsed 0
  m.step({ currentTimeMs: 2500, nowMs: 40 })
  assert.equal(m.snapshot().barWidth, 0.5625)
})

test('剩余时间条向 0 阻尼不受容器隐藏影响：不可用之后继续收窄', () => {
  const m = make()
  m.step({ currentTimeMs: 0, nowMs: 0 })
  // progress 0；elapsed 40：1 × 0.5 = 0.5
  m.step({ currentTimeMs: 5000, nowMs: 40 })
  assert.equal(m.snapshot().barWidth, 0.5)
  // 容器 300 ms 淡出完（alpha 0）之后仍在收：1960 ms 共 49 个半衰期，只剩 0.5 × 2^−49
  m.step({ currentTimeMs: 5000, nowMs: 2000 })
  assert.ok(m.snapshot().barWidth < 1e-9)
})

// ── 按钮容器（300 ms 线性）──────────────────────────────────────────────────────────────

test('按钮容器：首次 step 起 300 ms 线性淡入（起点是 step 的 nowMs，不是创建时刻）', () => {
  const m = make(1000)
  m.step({ currentTimeMs: 0, nowMs: 1200 })
  assert.equal(m.snapshot().buttonState, 'visible')
  assert.equal(m.snapshot().buttonAlpha, 0)
  m.step({ currentTimeMs: 0, nowMs: 1350 })
  near(m.snapshot().buttonAlpha, 0.5, 'alpha 一半')
  m.step({ currentTimeMs: 0, nowMs: 1500 })
  assert.equal(m.snapshot().buttonAlpha, 1)
  m.step({ currentTimeMs: 0, nowMs: 1800 })
  assert.equal(m.snapshot().buttonAlpha, 1)
})

test('按钮容器：可用期结束 300 ms 线性淡出，State 当场变 hidden', () => {
  const m = make()
  warm(m)
  m.step({ currentTimeMs: 5000, nowMs: 2000 })
  assert.equal(m.snapshot().buttonState, 'hidden')
  assert.equal(m.snapshot().buttonAlpha, 1)
  m.step({ currentTimeMs: 5000, nowMs: 2150 })
  near(m.snapshot().buttonAlpha, 0.5, 'alpha 一半')
  m.step({ currentTimeMs: 5000, nowMs: 2300 })
  assert.equal(m.snapshot().buttonAlpha, 0)
  m.step({ currentTimeMs: 5000, nowMs: 3000 })
  assert.equal(m.snapshot().buttonAlpha, 0)
})

test('按钮容器：淡出途中回到可用期，从当时的 alpha 起新开 300 ms（旧变换作废，不按剩余比例缩）', () => {
  const m = make()
  warm(m)
  m.step({ currentTimeMs: 5000, nowMs: 2000 })
  m.step({ currentTimeMs: 5000, nowMs: 2090 })
  near(m.snapshot().buttonAlpha, 0.7, '淡出 90 ms 后')
  // 2100：alpha = 1 − 100/300；从这里起 300 ms 线性回到 1，2250 走了一半
  m.step({ currentTimeMs: 4000, nowMs: 2100 })
  assert.equal(m.snapshot().buttonState, 'visible')
  m.step({ currentTimeMs: 4000, nowMs: 2250 })
  near(m.snapshot().buttonAlpha, 1 - 1 / 6, '从 2/3 回升的一半')
  m.step({ currentTimeMs: 4000, nowMs: 2400 })
  assert.equal(m.snapshot().buttonAlpha, 1)
})

// ── 渐隐容器：自动隐藏、淡入淡出缓动 ──────────────────────────────────────────────────────

test('自动隐藏：从创建时刻起 1000 ms 到期（含等于），隐藏后 1000 ms OutExpo 淡出，取 500 ms 处', () => {
  const m = make()
  warm(m)
  m.step({ currentTimeMs: 0, nowMs: 999 })
  assert.equal(m.snapshot().fadeState, 'visible')
  m.step({ currentTimeMs: 0, nowMs: 1000 })
  assert.equal(m.snapshot().fadeState, 'hidden')
  assert.equal(m.snapshot().fadeAlpha, 1)
  // t = 500/1000：1 − OutExpo(0.5) = 1 − (−2^−5 + 1 + 2^−10 × 0.5) = 0.03076171875
  m.step({ currentTimeMs: 0, nowMs: 1500 })
  near(m.snapshot().fadeAlpha, 1 - outExpo(0.5), 'fadeAlpha 淡出一半', 1e-12)
  assert.equal(m.snapshot().fadeAlpha, 0.03076171875)
  m.step({ currentTimeMs: 0, nowMs: 2000 })
  assert.equal(m.snapshot().fadeAlpha, 0)
})

test('自动隐藏的计时从创建时刻起算，不是第一次 step', () => {
  const m = make(500)
  warm(m, 500)
  m.step({ currentTimeMs: 0, nowMs: 1499 })
  assert.equal(m.snapshot().fadeState, 'visible')
  m.step({ currentTimeMs: 0, nowMs: 1500 })
  assert.equal(m.snapshot().fadeState, 'hidden')
})

test('鼠标移动：显示 + 重排 1000 ms；淡入 500 ms OutExpo，取 250 ms 处（从 0 起）', () => {
  const m = make()
  warm(m)
  m.step({ currentTimeMs: 0, nowMs: 1000 })
  m.step({ currentTimeMs: 0, nowMs: 2500 })
  assert.equal(m.snapshot().fadeState, 'hidden')
  assert.equal(m.snapshot().fadeAlpha, 0)
  m.pointerMove(false, 2600)
  assert.equal(m.snapshot().fadeState, 'visible')
  // t = 250/500：0 + (1 − 0) × OutExpo(0.5)
  m.step({ currentTimeMs: 0, nowMs: 2850 })
  near(m.snapshot().fadeAlpha, outExpo(0.5), 'fadeAlpha 淡入一半', 1e-12)
  assert.equal(m.snapshot().fadeAlpha, 0.96923828125)
  // 新的 1000 ms：2600 + 1000
  m.step({ currentTimeMs: 0, nowMs: 3599 })
  assert.equal(m.snapshot().fadeState, 'visible')
  m.step({ currentTimeMs: 0, nowMs: 3600 })
  assert.equal(m.snapshot().fadeState, 'hidden')
})

test('鼠标移动重置计时：1000 ms 的起点后移；带着按键的移动不重置、不显示', () => {
  const m = make()
  warm(m)
  m.pointerMove(false, 600)
  m.step({ currentTimeMs: 0, nowMs: 1000 })
  assert.equal(m.snapshot().fadeState, 'visible')
  m.step({ currentTimeMs: 0, nowMs: 1599 })
  assert.equal(m.snapshot().fadeState, 'visible')
  m.step({ currentTimeMs: 0, nowMs: 1600 })
  assert.equal(m.snapshot().fadeState, 'hidden')

  // 按着键的移动（:200 `!HasAnyButtonPressed`）：不重置，仍然 1000 到期
  const n = make()
  warm(n)
  n.pointerMove(true, 600)
  n.step({ currentTimeMs: 0, nowMs: 1000 })
  assert.equal(n.snapshot().fadeState, 'hidden')
  // 隐藏之后带着按键的移动也不显示
  n.pointerMove(true, 1100)
  assert.equal(n.snapshot().fadeState, 'hidden')
})

test('悬停不阻止自动隐藏（官方：FadeContainer.IsHovered 恒为 false，Button 的 OnHover 返回 true 拦住了它）', () => {
  const m = make()
  warm(m)
  m.pointerEnter(500)
  assert.equal(m.snapshot().buttonHovered, true)
  // 悬停中再移动：照样排 1000 ms
  m.pointerMove(false, 700)
  m.step({ currentTimeMs: 0, nowMs: 1699 })
  assert.equal(m.snapshot().fadeState, 'visible')
  m.step({ currentTimeMs: 0, nowMs: 1700 })
  assert.equal(m.snapshot().fadeState, 'hidden')
  assert.equal(m.snapshot().buttonHovered, true)
})

test('按下时不排隐藏：按下清掉计时、按住期间移动不重排；抬起只 Show，不重排；下次不带键的移动才重排', () => {
  const m = make()
  warm(m)
  assert.equal(m.pointerDown(500), true)
  assert.equal(m.snapshot().buttonPressed, true)
  m.pointerMove(true, 800)
  m.step({ currentTimeMs: 0, nowMs: 2000 })
  assert.equal(m.snapshot().fadeState, 'visible')
  assert.equal(m.snapshot().fadeAlpha, 1)
  m.pointerUp(2100)
  assert.equal(m.snapshot().buttonPressed, false)
  m.step({ currentTimeMs: 0, nowMs: 5000 })
  assert.equal(m.snapshot().fadeState, 'visible')
  m.pointerMove(false, 5100)
  m.step({ currentTimeMs: 0, nowMs: 6099 })
  assert.equal(m.snapshot().fadeState, 'visible')
  m.step({ currentTimeMs: 0, nowMs: 6100 })
  assert.equal(m.snapshot().fadeState, 'hidden')
})

test('按下会把已隐藏的渐隐容器重新显示（从当时的 alpha 起 500 ms OutExpo）', () => {
  const m = make()
  warm(m)
  m.step({ currentTimeMs: 0, nowMs: 1000 })
  m.step({ currentTimeMs: 0, nowMs: 1500 })
  assert.equal(m.snapshot().fadeAlpha, 0.03076171875)
  assert.equal(m.pointerDown(1500), true)
  assert.equal(m.snapshot().fadeState, 'visible')
  // 从 0.03076171875 起，250 ms 处：from + (1 − from) × OutExpo(0.5)
  m.step({ currentTimeMs: 0, nowMs: 1750 })
  near(m.snapshot().fadeAlpha, 0.03076171875 + (1 - 0.03076171875) * outExpo(0.5), '接替后的淡入', 1e-12)
})

test('淡出之后按钮仍可点（官方 TestClickableAfterFade）', () => {
  const m = make()
  warm(m)
  m.step({ currentTimeMs: 0, nowMs: 1000 })
  m.step({ currentTimeMs: 0, nowMs: 2100 })
  assert.equal(m.snapshot().fadeAlpha, 0)
  assert.equal(m.click(2100), true)
  assert.equal(m.snapshot().skipCount, 1)
  assert.equal(m.requestSkip(2200), true)
  assert.equal(m.snapshot().skipCount, 2)
})

// ── 点击与按键走同一条路径 ───────────────────────────────────────────────────────────────

test('点击与按键走同一条路径：闪白（500 ms OutQuint）、缩放 1.2（2000 ms OutQuint）、skipCount + 1', () => {
  const viaKey = make()
  const viaClick = make()
  warm(viaKey)
  warm(viaClick)
  assert.equal(viaKey.requestSkip(500), true)
  assert.equal(viaClick.click(500), true)
  // 刚触发：立即变白、计数 + 1、缩放还没动
  assert.equal(viaKey.snapshot().flashMix, 1)
  assert.equal(viaKey.snapshot().skipCount, 1)
  assert.equal(viaKey.snapshot().scale, 1)
  // 250 ms 后：闪白走了 t = 0.5，剩 1 − OutQuint(0.5) = 0.03125；缩放走了 t = 0.125
  viaKey.step({ currentTimeMs: 600, nowMs: 750 })
  viaClick.step({ currentTimeMs: 600, nowMs: 750 })
  near(viaKey.snapshot().flashMix, 1 - outQuint(0.5), 'flashMix 250ms', 1e-12)
  assert.equal(viaKey.snapshot().flashMix, 0.03125)
  near(viaKey.snapshot().scale, 1 + (1.2 - 1) * outQuint(0.125), 'scale 250ms', 1e-12)
  assert.deepEqual(copy(viaKey), copy(viaClick))
  // 1000 ms 后（缩放 t = 0.5）：1 + 0.2 × 0.96875 = 1.19375；闪白早已结束
  viaKey.step({ currentTimeMs: 600, nowMs: 1500 })
  viaClick.step({ currentTimeMs: 600, nowMs: 1500 })
  near(viaKey.snapshot().scale, 1.19375, 'scale 1000ms', 1e-12)
  assert.equal(viaKey.snapshot().flashMix, 0)
  assert.deepEqual(copy(viaKey), copy(viaClick))
  // 2000 ms 后落在 1.2
  viaKey.step({ currentTimeMs: 600, nowMs: 2500 })
  assert.equal(viaKey.snapshot().scale, 1.2)
})

test('键盘不经过按下/抬起：没有 0.75 缩放，也不清自动隐藏的计时', () => {
  const m = make()
  warm(m)
  m.requestSkip(500)
  assert.equal(m.snapshot().buttonPressed, false)
  // 缩放只朝 1.2 走，没有先缩到 0.75
  m.step({ currentTimeMs: 600, nowMs: 600 })
  assert.ok(m.snapshot().scale >= 1)
  // 计时仍在：1000 到期
  m.step({ currentTimeMs: 600, nowMs: 1000 })
  assert.equal(m.snapshot().fadeState, 'hidden')
})

test('闪白在悬停中回到悬停色（终点 = 悬停中 ? 悬停色 : 常态色）：hoverMix 恒为 1，flashMix 衰减', () => {
  const m = make()
  warm(m)
  m.pointerEnter(1000)
  m.requestSkip(1200)
  assert.equal(m.snapshot().flashMix, 1)
  assert.equal(m.snapshot().hoverMix, 1)
  // 250 ms 后：hoverW = OutQuint(0.5) = 0.96875，whiteW = 0.03125；hoverMix = 0.96875 / (1 − 0.03125) = 1
  m.step({ currentTimeMs: 600, nowMs: 1450 })
  near(m.snapshot().flashMix, 0.03125, 'flashMix', 1e-12)
  near(m.snapshot().hoverMix, 1, 'hoverMix', 1e-12)
  m.step({ currentTimeMs: 600, nowMs: 1700 })
  assert.equal(m.snapshot().flashMix, 0)
  assert.equal(m.snapshot().hoverMix, 1)
})

test('闪白在非悬停时回到常态色：hoverMix 恒为 0', () => {
  const m = make()
  warm(m)
  m.requestSkip(1200)
  assert.equal(m.snapshot().hoverMix, 0)
  m.step({ currentTimeMs: 600, nowMs: 1450 })
  assert.equal(m.snapshot().hoverMix, 0)
  near(m.snapshot().flashMix, 0.03125, 'flashMix', 1e-12)
})

test('skipCount：每次成功触发加一；不可用时的尝试不计', () => {
  const m = make()
  warm(m)
  assert.equal(m.requestSkip(500), true)
  assert.equal(m.requestSkip(600), true)
  assert.equal(m.snapshot().skipCount, 2)
  m.step({ currentTimeMs: 5000, nowMs: 700 })
  assert.equal(m.requestSkip(750), false)
  assert.equal(m.click(760), false)
  assert.equal(m.snapshot().skipCount, 2)
})

// ── 不可用时 ──────────────────────────────────────────────────────────────────────────

test('不可用时按键无效：不闪白、不缩放、不计数（`OnPressed` 的 `!Enabled` → false）', () => {
  const m = make()
  warm(m)
  m.step({ currentTimeMs: 5000, nowMs: 500 })
  const before = copy(m)
  assert.equal(m.requestSkip(520), false)
  assert.equal(m.snapshot().skipCount, 0)
  assert.equal(m.snapshot().flashMix, 0)
  assert.equal(m.snapshot().scale, 1)
  assert.deepEqual(copy(m), before)
})

test('不可用时没有指针响应：State 一变 hidden，按钮就离开输入队列（alpha 还没淡完也一样）', () => {
  const m = make()
  warm(m)
  m.step({ currentTimeMs: 5000, nowMs: 500 })
  m.step({ currentTimeMs: 5000, nowMs: 650 })
  assert.ok(m.snapshot().buttonAlpha > 0.4)
  assert.equal(m.pointerDown(650), false)
  assert.equal(m.snapshot().buttonPressed, false)
  assert.equal(m.click(650), false)
  assert.equal(m.snapshot().skipCount, 0)
  // 没有按下就没有抬起的效果
  m.pointerUp(660)
  m.step({ currentTimeMs: 5000, nowMs: 700 })
  assert.equal(m.snapshot().scale, 1)
})

test('不可用时鼠标移动不触发显示（`inSkipPeriod` 为假）', () => {
  const m = make()
  warm(m)
  m.step({ currentTimeMs: 0, nowMs: 1000 })
  m.step({ currentTimeMs: 0, nowMs: 1100 })
  assert.equal(m.snapshot().fadeState, 'hidden')
  m.step({ currentTimeMs: 5000, nowMs: 1200 })
  m.pointerMove(false, 1300)
  assert.equal(m.snapshot().fadeState, 'hidden')
})

test('不可用后的子树更新：容器还在场的 300 ms 里在飞的悬停变换继续走，悬停丢失接替它；alpha 归零后冻结', () => {
  const m = make()
  warm(m)
  m.pointerEnter(1000)
  m.step({ currentTimeMs: 0, nowMs: 1100 })
  near(m.snapshot().hoverMix, outQuint(0.2), '悬停 100 ms', 1e-12)
  // 1100：进度归零，容器 State 变 hidden（alpha 此刻仍为 1），子树照常更新
  m.step({ currentTimeMs: 5000, nowMs: 1100 })
  assert.equal(m.snapshot().buttonState, 'hidden')
  assert.equal(m.snapshot().buttonHovered, true)
  near(m.snapshot().hoverMix, outQuint(0.2), '1100 仍在悬停变换上', 1e-12)
  // 1200：重算悬停时按钮已不在队列里 → HoverLost；从当时的值（OutQuint(0.4)）往回走
  m.step({ currentTimeMs: 5000, nowMs: 1200 })
  assert.equal(m.snapshot().buttonHovered, false)
  near(m.snapshot().hoverMix, outQuint(0.4), '1200 悬停丢失时的起点', 1e-12)
  // 1300：容器 alpha = 1/3，子树仍更新：新变换走了 t = 0.2
  m.step({ currentTimeMs: 5000, nowMs: 1300 })
  const at1300 = outQuint(0.4) * (1 - outQuint(0.2))
  near(m.snapshot().hoverMix, at1300, '1300', 1e-12)
  // 1400：alpha 归零，子树不再更新 → 冻结在 1300 的值，直到容器重新显示
  m.step({ currentTimeMs: 5000, nowMs: 1400 })
  assert.equal(m.snapshot().buttonAlpha, 0)
  near(m.snapshot().hoverMix, at1300, '1400 冻结', 1e-12)
  m.step({ currentTimeMs: 5000, nowMs: 3000 })
  near(m.snapshot().hoverMix, at1300, '3000 冻结', 1e-12)
})

test('容器不在场时子树不更新，自动隐藏的计时器也不判；重新进入可用期、容器在场之后才追上', () => {
  const m = make()
  // 第一帧就不在可用期：容器 State 保持 hidden、alpha 0，子树从未更新
  m.step({ currentTimeMs: 5000, nowMs: 0 })
  m.step({ currentTimeMs: 5000, nowMs: 5000 })
  assert.equal(m.snapshot().fadeState, 'visible')
  assert.equal(m.snapshot().fadeAlpha, 1)
  // 5100：倒回可用期，容器开始淡入但 alpha 仍是 0，子树还不更新
  m.step({ currentTimeMs: 1000, nowMs: 5100 })
  assert.equal(m.snapshot().buttonState, 'visible')
  assert.equal(m.snapshot().buttonAlpha, 0)
  assert.equal(m.snapshot().fadeState, 'visible')
  // 5200：alpha = 1/3，子树更新，早已过期的计时器当场触发
  m.step({ currentTimeMs: 1000, nowMs: 5200 })
  assert.equal(m.snapshot().fadeState, 'hidden')
})

// ── 悬停（Button）与输入队列 ───────────────────────────────────────────────────────────

test('悬停：chevron 间距 0→5、方块向悬停色、背景 alpha 0.2→0.4，各 500 ms OutQuint；取 100 ms 处', () => {
  const m = make()
  warm(m)
  m.pointerEnter(1000)
  assert.equal(m.snapshot().buttonHovered, true)
  m.step({ currentTimeMs: 0, nowMs: 1100 })
  const e = outQuint(0.2) // 0.67232
  near(m.snapshot().chevronSpacing, 5 * e, 'chevronSpacing', 1e-12)
  near(m.snapshot().hoverMix, e, 'hoverMix', 1e-12)
  near(m.snapshot().backgroundAlpha, 0.2 + 0.2 * e, 'backgroundAlpha', 1e-12)
  m.step({ currentTimeMs: 0, nowMs: 1500 })
  assert.equal(m.snapshot().chevronSpacing, 5)
  assert.equal(m.snapshot().hoverMix, 1)
  assert.equal(m.snapshot().backgroundAlpha, 0.4)
})

test('变换接替：悬停到一半离开，颜色 / 间距 / 背景从当时的值往回走（旧变换作废，不会先冲到终点）', () => {
  const m = make()
  warm(m)
  m.pointerEnter(1000)
  m.step({ currentTimeMs: 0, nowMs: 1100 })
  const e = outQuint(0.2)
  m.pointerLeave(1100)
  assert.equal(m.snapshot().buttonHovered, false)
  // 离开的那一刻读数不跳
  m.step({ currentTimeMs: 0, nowMs: 1100 })
  near(m.snapshot().hoverMix, e, '离开瞬间连续', 1e-12)
  // 250 ms 后（新变换 t = 0.5）：e × (1 − 0.96875) = 0.02101
  m.step({ currentTimeMs: 0, nowMs: 1350 })
  const back = e * (1 - outQuint(0.5))
  near(m.snapshot().hoverMix, back, 'hoverMix 往回走', 1e-12)
  near(m.snapshot().hoverMix, 0.02101, 'hoverMix 手算 0.67232 × 0.03125', 1e-9)
  near(m.snapshot().chevronSpacing, 5 * back, 'chevronSpacing 往回走', 1e-12)
  near(m.snapshot().backgroundAlpha, 0.2 + 0.2 * back, 'backgroundAlpha 往回走', 1e-12)
  m.step({ currentTimeMs: 0, nowMs: 1700 })
  assert.equal(m.snapshot().hoverMix, 0)
  assert.equal(m.snapshot().chevronSpacing, 0)
  assert.equal(m.snapshot().backgroundAlpha, 0.2)
})

test('变换接替：闪白途中悬停进入，闪白由悬停变换接替（起点是当时的混合色）', () => {
  const m = make()
  warm(m)
  m.requestSkip(1000)
  // 1250：闪白走了 t = 0.5，whiteW = 0.03125，hoverW = 0
  m.step({ currentTimeMs: 600, nowMs: 1250 })
  near(m.snapshot().flashMix, 0.03125, '接替前', 1e-12)
  m.pointerEnter(1250)
  // 再 250 ms：hoverW 0 → 1 走 0.96875；whiteW 0.03125 → 0 走 0.96875 → 0.03125 × 0.03125
  m.step({ currentTimeMs: 600, nowMs: 1500 })
  const w = 0.03125 * (1 - outQuint(0.5))
  const h = outQuint(0.5)
  near(m.snapshot().flashMix, w, 'flashMix', 1e-12)
  near(m.snapshot().hoverMix, h / (1 - w), 'hoverMix', 1e-12)
})

test('悬停重算看输入队列：容器刚显示（alpha 还是 0）时悬停不生效，下一帧才生效；离开带子则撤销', () => {
  const m = make()
  m.pointerEnter(0) // 此刻容器 State 还是 hidden
  assert.equal(m.snapshot().buttonHovered, false)
  m.step({ currentTimeMs: 0, nowMs: 0 }) // State → visible，alpha 0：仍不在场
  m.step({ currentTimeMs: 0, nowMs: 100 }) // 重算时用的是上一帧写出的 alpha 0
  assert.equal(m.snapshot().buttonHovered, false)
  m.step({ currentTimeMs: 0, nowMs: 200 }) // 上一帧 alpha = 1/3 > 0.0001 → 在队列里 → 悬停
  assert.equal(m.snapshot().buttonHovered, true)
  m.pointerLeave(250)
  assert.equal(m.snapshot().buttonHovered, false)
})

// ── 按下 / 松开（缩放）──────────────────────────────────────────────────────────────────

test('按下：缩放到 0.75（2000 ms OutQuint），取 500 ms 处；pointerDown 返回 true', () => {
  const m = make()
  warm(m)
  assert.equal(m.pointerDown(1000), true)
  m.step({ currentTimeMs: 0, nowMs: 1500 })
  // t = 0.25：1 + (0.75 − 1) × (1 − 0.75^5) = 0.809326171875
  near(m.snapshot().scale, 1 + (0.75 - 1) * outQuint(0.25), 'scale', 1e-12)
  assert.equal(m.snapshot().scale, 0.809326171875)
  m.step({ currentTimeMs: 0, nowMs: 3000 })
  assert.equal(m.snapshot().scale, 0.75)
})

test('松开：从当时的缩放起 1000 ms OutElastic 回到 1（落点恰为 1，中途过冲）；按下的旧变换作废', () => {
  const m = make()
  warm(m)
  m.pointerDown(1000)
  m.step({ currentTimeMs: 0, nowMs: 1500 })
  const from = 0.809326171875
  assert.equal(m.snapshot().scale, from)
  m.pointerUp(1500)
  assert.equal(m.snapshot().buttonPressed, false)
  m.step({ currentTimeMs: 0, nowMs: 1500 })
  assert.equal(m.snapshot().scale, from)
  // t = 0.5：OutElastic(0.5) = 1.015380859375 > 1，缩放越过 1
  m.step({ currentTimeMs: 0, nowMs: 2000 })
  near(m.snapshot().scale, from + (1 - from) * outElastic(0.5), 'scale 弹性中点', 1e-12)
  assert.ok(m.snapshot().scale > 1)
  m.step({ currentTimeMs: 0, nowMs: 2500 })
  assert.equal(m.snapshot().scale, 1)
})

test('抬起后紧接点击（同一时刻）：OutElastic 被 1.2 的变换接替，起点仍是抬起时的缩放', () => {
  const m = make()
  warm(m)
  m.pointerDown(1000)
  m.step({ currentTimeMs: 0, nowMs: 1500 })
  m.pointerUp(1500)
  assert.equal(m.click(1500), true)
  assert.equal(m.snapshot().skipCount, 1)
  const from = 0.809326171875
  m.step({ currentTimeMs: 0, nowMs: 2500 })
  near(m.snapshot().scale, from + (1.2 - from) * outQuint(0.5), 'scale 点击 1000ms', 1e-12)
  m.step({ currentTimeMs: 0, nowMs: 3500 })
  assert.equal(m.snapshot().scale, 1.2)
})

test('抬起没有对应的（被处理的）按下：什么都不发生', () => {
  const m = make()
  warm(m)
  m.pointerUp(500)
  m.step({ currentTimeMs: 0, nowMs: 700 })
  assert.equal(m.snapshot().scale, 1)
  assert.equal(m.snapshot().buttonPressed, false)
})

test('按下发生在隐藏之前：抬起仍然送达（走按下队列，不看当前输入队列）', () => {
  const m = make()
  warm(m)
  assert.equal(m.pointerDown(500), true)
  // 600：进度归零，容器 State → hidden，alpha 此刻 1
  m.step({ currentTimeMs: 5000, nowMs: 600 })
  assert.equal(m.snapshot().buttonState, 'hidden')
  assert.equal(m.snapshot().buttonPressed, true)
  m.pointerUp(700)
  assert.equal(m.snapshot().buttonPressed, false)
  // 800：容器 alpha = 1 − 200/300 > 0，子树还在更新。缩放：按下（500 起 OutQuint 2000）走到 700 的值 → 之后 OutElastic 1000 回到 1
  m.step({ currentTimeMs: 5000, nowMs: 800 })
  const from = 1 + (0.75 - 1) * outQuint(200 / 2000)
  near(m.snapshot().scale, from + (1 - from) * outElastic(100 / 1000), '松开后的弹性', 1e-12)
})

test('不可用时抬起之后的点击无效（鼠标点击要求按钮仍在输入队列里）', () => {
  const m = make()
  warm(m)
  m.pointerDown(500)
  m.step({ currentTimeMs: 5000, nowMs: 600 })
  m.pointerUp(700)
  assert.equal(m.click(700), false)
  assert.equal(m.snapshot().skipCount, 0)
})

test('刚创建、容器刚开始淡入（alpha 仍是 0）时：鼠标按下 / 点击无效（按钮还不在输入队列），键盘有效', () => {
  const m = make()
  // 第一次 step 之前：容器 State 是 hidden
  assert.equal(m.pointerDown(0), false)
  assert.equal(m.click(0), false)
  assert.equal(m.snapshot().skipCount, 0)
  // 第一次 step：State → visible，alpha 仍为 0
  m.step({ currentTimeMs: 0, nowMs: 0 })
  assert.equal(m.snapshot().buttonState, 'visible')
  assert.equal(m.snapshot().buttonAlpha, 0)
  assert.equal(m.pointerDown(0), false)
  assert.equal(m.click(0), false)
  // 键盘 `TriggerClick` 不看输入队列，只看 Enabled
  assert.equal(m.requestSkip(0), true)
  assert.equal(m.snapshot().skipCount, 1)
})

test('在场判据是 alpha > 0.0001（`Drawable.cs:1336`）：线性淡入 0.02 ms 处 alpha ≈ 6.7e-5 不在场，0.04 ms 处 ≈ 1.3e-4 在场', () => {
  const m = make()
  m.step({ currentTimeMs: 0, nowMs: 0 })
  m.step({ currentTimeMs: 0, nowMs: 0.02 })
  assert.ok(m.snapshot().buttonAlpha > 0 && m.snapshot().buttonAlpha < 0.0001)
  assert.equal(m.pointerDown(0.02), false)
  m.step({ currentTimeMs: 0, nowMs: 0.04 })
  assert.ok(m.snapshot().buttonAlpha > 0.0001)
  assert.equal(m.pointerDown(0.04), true)
})

test('没有被处理的按下就没有抬起事件：游离的 pointerUp 不触发松开弹性，也不 Show', () => {
  const m = make()
  warm(m)
  m.requestSkip(500)
  m.pointerUp(600)
  // 缩放仍沿 1.2 的 OutQuint 走（t = 0.5 → 1.19375），没有被 OutElastic 接替
  m.step({ currentTimeMs: 600, nowMs: 1500 })
  near(m.snapshot().scale, 1.19375, 'scale', 1e-12)
  // 渐隐容器已隐藏时，游离的 pointerUp 也不显示它
  m.step({ currentTimeMs: 600, nowMs: 3000 })
  assert.equal(m.snapshot().fadeState, 'hidden')
  m.pointerUp(3100)
  assert.equal(m.snapshot().fadeState, 'hidden')
})

test('抬起会 Show 已隐藏的渐隐容器（`OnMouseUp → Show()`）：官方鼠标按着时不会隐藏，按 API 契约钉住（宿主给了「没按键」的移动才可达）', () => {
  const m = make()
  warm(m)
  assert.equal(m.pointerDown(500), true)
  m.pointerMove(false, 600) // 不一致的输入：按着却报告没有按键 → 排 1000 ms
  m.step({ currentTimeMs: 0, nowMs: 1600 })
  assert.equal(m.snapshot().fadeState, 'hidden')
  m.pointerUp(2000)
  assert.equal(m.snapshot().fadeState, 'visible')
})

// ---- 自动跳过（官方 `SkipWhenReady`，SkipOverlay.cs:161-179；16d 段 2 的纯函数） ----
// 排队时第一次尝试在 200 ms 后（`:165-166`）。到点：按钮不可用 → 作废、不点（`:170-173`）；可用 → 点一下，并按这一刻再排 200 ms（`:176-177`）。
// 时间用的是 `Scheduler.AddDelayed` 的时钟（`SkipOverlay` 没给自己设 `Clock`，见文件头的「两条时间轴」）。

test('自动跳过：排队后第一次尝试在 200 ms 后，可用就点；点完按这一刻再排 200 ms，之后每 200 ms 一次（:165-166、:176-177）', () => {
  assert.equal(AUTO_SKIP_INTERVAL_MS, 200)
  const queued: AutoSkipState = autoSkipRequest(AUTO_SKIP_IDLE, 1000)
  assert.equal(autoSkipStep(queued, 1199, true).fire, false, '199 ms 时还没到点')
  const first = autoSkipStep(queued, 1200, true)
  assert.equal(first.fire, true, '200 ms 时可用：点')
  const second = autoSkipStep(first.state, 1400, true)
  assert.equal(second.fire, true, '点完之后 200 ms 再点')
})

test('自动跳过：第一次尝试时按钮不可用 → 作废（:170-173），之后即使可用也不再点', () => {
  const queued = autoSkipRequest(AUTO_SKIP_IDLE, 0)
  const first = autoSkipStep(queued, 200, false)
  assert.equal(first.fire, false)
  assert.equal(first.state.queued, false)
  const later = autoSkipStep(first.state, 400, true)
  assert.equal(later.fire, false)
  assert.equal(later.state.queued, false)
})

test('自动跳过：点过之后按钮变得不可用 → 停（:170-173），之后即使再可用也不点', () => {
  const queued = autoSkipRequest(AUTO_SKIP_IDLE, 0)
  const clicked = autoSkipStep(queued, 200, true)
  assert.equal(clicked.fire, true)
  const stopped = autoSkipStep(clicked.state, 400, false)
  assert.equal(stopped.fire, false)
  assert.equal(stopped.state.queued, false)
  assert.equal(autoSkipStep(stopped.state, 600, true).fire, false)
})

test('自动跳过：已在排队中再请求不改节奏（:163 `if (skipQueued) return`）', () => {
  const first = autoSkipRequest(AUTO_SKIP_IDLE, 0)
  const again = autoSkipRequest(first, 100)
  assert.equal(autoSkipStep(again, 199, true).fire, false)
  assert.equal(autoSkipStep(again, 200, true).fire, true)
})

test('自动跳过：尝试晚到（帧慢）时，下一次从实际跑的那一刻起算 200 ms（官方在任务里 AddDelayed，取 Clock.CurrentTime）', () => {
  const queued = autoSkipRequest(AUTO_SKIP_IDLE, 0)
  const late = autoSkipStep(queued, 250, true)
  assert.equal(late.fire, true)
  assert.equal(autoSkipStep(late.state, 449, true).fire, false)
  assert.equal(autoSkipStep(late.state, 450, true).fire, true)
})

test('自动跳过：没有排队时，任何时刻 step 都什么也不做', () => {
  assert.deepEqual(autoSkipStep(AUTO_SKIP_IDLE, 10_000, true), { state: AUTO_SKIP_IDLE, fire: false })
})


