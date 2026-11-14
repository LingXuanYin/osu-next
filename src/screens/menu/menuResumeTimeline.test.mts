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

test('t=364 及之后：各量都在静止值（整屏 1、按钮行 0、侧翼闪光 1），MENU_RESUME_MS = 364', () => {
  assert.equal(MENU_RESUME_MS, 364)
  for (const t of [364, 400, 5000]) {
    const f = menuResumeAt(t)
    near(f.screenAlpha, 1, `screenAlpha@${t}`)
    near(f.buttonRowX, 0, `buttonRowX@${t}`)
    near(f.sideFlashAlpha, 1, `sideFlashAlpha@${t}`)
  }
})

test('t 小于 0 按 0 算', () => {
  assert.deepEqual(menuResumeAt(-50), menuResumeAt(0))
})
