// 主菜单退场（D319）的纯时间轴（seam：`menuExitAt`）。
// 出处 `pinned-b11b274d`：MainMenu.cs:361-377（OnSuspending）、MainMenuButton.cs:340-343（ContractStyle=1）。
// 期望值是闭式：InSine = 1-cos(pπ/2)；OutQuint = 1-(1-p)^5；FadeOut(800) 无缓动 = 线性。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { menuExitAt, MENU_EXIT_MS } from './menuExitTimeline.ts'
import type { MenuExitFrame } from './menuExitTimeline.ts'

const inSine = (p: number) => 1 - Math.cos((p * Math.PI) / 2)
const outQuint = (p: number) => 1 - (1 - p) ** 5

function near(actual: MenuExitFrame, want: Partial<MenuExitFrame>, label: string): void {
  for (const key of Object.keys(want) as (keyof MenuExitFrame)[]) {
    const w = want[key]
    if (w === undefined) continue
    assert.ok(Math.abs(actual[key] - w) < 1e-9, `${label}：${key} 应为 ${w}，实际 ${actual[key]}`)
  }
}

test('t=0：各量都在静止值（整屏 1、按钮行 0、按钮宽 1、按钮 alpha 1、侧翼 1、底部缩放 1、底部 alpha 1、支持者 1）', () => {
  near(
    menuExitAt(0),
    {
      screenAlpha: 1,
      buttonRowX: 0,
      buttonWidthFactor: 1,
      buttonAlpha: 1,
      sideFlashAlpha: 1,
      bottomElementsScale: 1,
      bottomElementsAlpha: 1,
      supporterAlpha: 1,
    },
    'D319 t=0',
  )
})

test('t=200：整屏、按钮宽、按钮行走 InSine(0.5)；按钮 alpha 是线性 0.75（不是 InSine）；侧翼已完成', () => {
  const k = inSine(0.5)
  near(
    menuExitAt(200),
    {
      screenAlpha: 1 - k,
      buttonRowX: -800 * k,
      buttonWidthFactor: 1 - k,
      buttonAlpha: 0.75,
      sideFlashAlpha: 0,
      bottomElementsScale: 1 - 0.1 * outQuint(0.2),
      bottomElementsAlpha: 1 - outQuint(0.4),
      supporterAlpha: 1 - outQuint(0.4),
    },
    'D319 t=200',
  )
})

test('t=200：按钮 alpha 的线性值 0.75 与 InSine 的 0.707 可分辨（拔线 InSine 时这里会红）', () => {
  assert.ok(Math.abs(menuExitAt(200).buttonAlpha - 0.75) < 1e-9)
  assert.ok(Math.abs(menuExitAt(200).buttonAlpha - (1 - inSine(0.5))) > 0.04)
})

test('t=400：整屏与按钮宽为 0，按钮行到 -800；按钮 alpha 0.5；底部元素组与支持者按 OutQuint(0.4) / OutQuint(0.8)', () => {
  near(
    menuExitAt(400),
    {
      screenAlpha: 0,
      buttonRowX: -800,
      buttonWidthFactor: 0,
      buttonAlpha: 0.5,
      sideFlashAlpha: 0,
      bottomElementsScale: 1 - 0.1 * outQuint(0.4),
      bottomElementsAlpha: 1 - outQuint(0.8),
      supporterAlpha: 1 - outQuint(0.8),
    },
    'D319 t=400',
  )
})

test('t=1000：底部元素组缩到 0.9，其余淡出的量为 0（按钮 alpha 在 800 ms 时已经为 0）', () => {
  near(
    menuExitAt(1000),
    { screenAlpha: 0, buttonRowX: -800, buttonWidthFactor: 0, buttonAlpha: 0, bottomElementsScale: 0.9, bottomElementsAlpha: 0, supporterAlpha: 0 },
    'D319 t=1000',
  )
})

test('侧翼闪光 64 ms OutQuint：t=32 为 1 - OutQuint(0.5)', () => {
  assert.ok(Math.abs(menuExitAt(32).sideFlashAlpha - (1 - outQuint(0.5))) < 1e-9)
  assert.equal(menuExitAt(64).sideFlashAlpha, 0)
})

test('t<0 夹到 0：与 t=0 的值相同', () => {
  assert.deepEqual(menuExitAt(-100), menuExitAt(0))
})

test('退场总时长 MENU_EXIT_MS = 1000（最长一段：底部元素组 ScaleTo(0.9, 1000)，MainMenu.cs:372）：此刻起所有量不再变化，主菜单可以卸载', () => {
  assert.equal(MENU_EXIT_MS, 1000)
  const end = menuExitAt(MENU_EXIT_MS)
  const later = menuExitAt(MENU_EXIT_MS + 5000)
  assert.deepEqual(later, end)
  // 1000 之前还有量在变（底部缩放走满是 1000），所以不能更早卸载。
  assert.ok(menuExitAt(MENU_EXIT_MS - 100).bottomElementsScale > end.bottomElementsScale)
})

test('单调性：整屏、按钮行、按钮宽与 alpha、侧翼、底部与支持者都不回升（0..1000 ms，每 10 ms 一个采样）', () => {
  let prev = menuExitAt(0)
  for (let t = 10; t <= 1000; t += 10) {
    const cur = menuExitAt(t)
    assert.ok(cur.screenAlpha <= prev.screenAlpha + 1e-12, `screenAlpha 在 ${t} ms 回升`)
    assert.ok(cur.buttonRowX <= prev.buttonRowX + 1e-12, `buttonRowX 在 ${t} ms 回升`)
    assert.ok(cur.buttonWidthFactor <= prev.buttonWidthFactor + 1e-12, `buttonWidthFactor 在 ${t} ms 回升`)
    assert.ok(cur.buttonAlpha <= prev.buttonAlpha + 1e-12, `buttonAlpha 在 ${t} ms 回升`)
    assert.ok(cur.sideFlashAlpha <= prev.sideFlashAlpha + 1e-12, `sideFlashAlpha 在 ${t} ms 回升`)
    assert.ok(cur.bottomElementsScale <= prev.bottomElementsScale + 1e-12, `bottomElementsScale 在 ${t} ms 回升`)
    assert.ok(cur.bottomElementsAlpha <= prev.bottomElementsAlpha + 1e-12, `bottomElementsAlpha 在 ${t} ms 回升`)
    assert.ok(cur.supporterAlpha <= prev.supporterAlpha + 1e-12, `supporterAlpha 在 ${t} ms 回升`)
    prev = cur
  }
})

// 151（第 6 条）：默认背景随主菜单被挂起而滑出。官方 `BackgroundScreen.OnSuspending` → `MoveToX(-x_movement_amount = -50, TRANSITION_LENGTH = 500, InOutQuart)`
// （`osu.Game/Screens/BackgroundScreen.cs:16-18`、`:66-70`）。InOutQuart（framework `DefaultEasingFunction`）：p < 0.5 ? 8p⁴ : 1 − (−2p + 2)⁴ / 2。
test('151：背景 x（屏幕单位）0 → −50，500 ms InOutQuart：t=0 为 0、t=125 为 −1.5625、t=250 为 −25、t=375 为 −48.4375、t≥500 停在 −50', () => {
  const at = (t: number): number => menuExitAt(t).backgroundX
  for (const [t, want] of [[0, 0], [125, -1.5625], [250, -25], [375, -48.4375], [500, -50], [MENU_EXIT_MS, -50]] as const) {
    assert.ok(Math.abs(at(t) - want) < 1e-9, `t=${t}：应为 ${want}，实际 ${at(t)}`)
  }
})
