// 主菜单从其它屏返回（官方 `LogoArriving(logo, resuming: true)`）的进场时间轴（seam：`menuResumeAt`）。
// 出处 `pinned-b11b274d`：`MainMenu.cs:289-297`：`this.FadeIn(FADE_IN_DURATION, OutQuint)`；`buttonsContainer.MoveTo((0, 0), FADE_IN_DURATION, OutQuint)`（起点是 OnSuspending 留下的 −800，`:368`）；
// `sideFlashes.Delay(FADE_IN_DURATION).FadeIn(64, InQuint)`；`FADE_IN_DURATION = 300`（`:52`）。
// 期望值是闭式：OutQuint = 1-(1-p)^5；InQuint = p^5。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { menuResumeAt, MENU_RESUME_MS } from './menuResumeTimeline.ts'

const outQuint = (p: number) => 1 - (1 - p) ** 5
const inQuint = (p: number) => p ** 5

function near(actual: number, want: number, label: string): void {
  assert.ok(Math.abs(actual - want) < 1e-9, `${label}：应为 ${want}，实际 ${actual}`)
}

test('t=0：整屏 alpha 0、按钮行在 −800、侧翼闪光 0（官方 OnSuspending 留下的状态）', () => {
  const f = menuResumeAt(0)
  near(f.screenAlpha, 0, 'screenAlpha')
  near(f.buttonRowX, -800, 'buttonRowX')
  near(f.sideFlashAlpha, 0, 'sideFlashAlpha')
})

test('t=150：整屏与按钮行走 OutQuint(0.5)；侧翼闪光还在 300 ms 的延迟里，仍是 0', () => {
  const k = outQuint(0.5)
  const f = menuResumeAt(150)
  near(f.screenAlpha, k, 'screenAlpha')
  near(f.buttonRowX, -800 * (1 - k), 'buttonRowX')
  near(f.sideFlashAlpha, 0, 'sideFlashAlpha')
})

test('t=300：整屏 1、按钮行 0；侧翼闪光刚好开始淡入（仍是 0）', () => {
  const f = menuResumeAt(300)
  near(f.screenAlpha, 1, 'screenAlpha')
  near(f.buttonRowX, 0, 'buttonRowX')
  near(f.sideFlashAlpha, 0, 'sideFlashAlpha')
})

test('t=332：侧翼闪光走了 64 ms InQuint 的一半（0.5^5，不是线性的 0.5）', () => {
  const f = menuResumeAt(332)
  near(f.sideFlashAlpha, inQuint(0.5), 'sideFlashAlpha')
  assert.ok(Math.abs(f.sideFlashAlpha - 0.5) > 0.4, 'InQuint 与线性可分辨')
})

test('t=364 起整屏、按钮行、侧翼闪光都在静止值（整屏 1、按钮行 0、侧翼闪光 1）', () => {
  for (const t of [364, 400, 5000]) {
    const f = menuResumeAt(t)
    near(f.screenAlpha, 1, `screenAlpha@${t}`)
    near(f.buttonRowX, 0, `buttonRowX@${t}`)
    near(f.sideFlashAlpha, 1, `sideFlashAlpha@${t}`)
  }
})

// 135：默认背景跟着返回（官方背景屏幕栈里 `BackgroundScreenDefault.OnResuming`：`MoveToX(0, TRANSITION_LENGTH = 500, OutExpo)`，`BackgroundScreen.cs:16`、`:83-87`），
// 起点是 `OnSuspending` 留下的 x = −x_movement_amount = −50（`:18`、`:66-70`），单位是屏幕单位。
// OutExpo 用 osu-framework 的闭式：1 − 2^(−10p) + 2^(−10)·p（`DefaultEasingFunction.cs`，末端补偿让 p = 1 时恰为 1）。
const outExpo = (p: number) => 1 - 2 ** (-10 * p) + 2 ** -10 * p

test('135：背景 x 从 −50 起，500 ms OutExpo 回到 0', () => {
  near(menuResumeAt(0).backgroundX, -50, 'backgroundX@0')
  near(menuResumeAt(100).backgroundX, -50 * (1 - outExpo(0.2)), 'backgroundX@100')
  near(menuResumeAt(250).backgroundX, -50 * (1 - outExpo(0.5)), 'backgroundX@250')
  near(menuResumeAt(400).backgroundX, -50 * (1 - outExpo(0.8)), 'backgroundX@400')
  near(menuResumeAt(500).backgroundX, 0, 'backgroundX@500')
  near(menuResumeAt(5000).backgroundX, 0, 'backgroundX@5000')
  // OutExpo 起步快：100 ms（20%）时已走完 3/4，与线性（20%）、OutQuint（67%）可分辨
  assert.ok(menuResumeAt(100).backgroundX > -50 * 0.26)
})

test('MENU_RESUME_MS = 500：最长的一段是背景的 500 ms（此前是侧翼闪光的 364）', () => {
  assert.equal(MENU_RESUME_MS, 500)
})

test('t 小于 0 按 0 算', () => {
  assert.deepEqual(menuResumeAt(-50), menuResumeAt(0))
})
