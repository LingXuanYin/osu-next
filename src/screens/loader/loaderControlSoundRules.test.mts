// 44 段 D（C3 / C4）：加载设置与回放设置面板里复选框、滑条的音效规则。期望值取官方 `.cs`：
//   滑条刻度音（`OsuSliderBar.cs:52-84`）：`<= 30 ms` 不播、值没变不播、音高 `0.99 + [0, 0.02) + NormalizedValue × 0.2`，在 0 或 1 时再 −0.5；
//   复选框（`OsuCheckbox.cs:94-95`、`:110-121`）：用户改值时勾选播 check-on、取消播 check-off；
//   点击音在拖动之后不响（框架 `MouseButtonEventManager.cs:58`、`:92`、`:130`：移出按下位置 10 px 以上就开始拖动，`DragBlocksClick`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CLICK_DRAG_DISTANCE_PX, SLIDER_TICK_DEBOUNCE_MS, checkToggleSample, dragBlocksClick, sliderTickPitch } from './loaderControlSoundRules.ts'

const near = (actual: number, expected: number): void => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`)

test('常量：滑条刻度音节流 30 ms、拖动判定 10 px', () => {
  assert.equal(SLIDER_TICK_DEBOUNCE_MS, 30)
  assert.equal(CLICK_DRAG_DISTANCE_PX, 10)
})

test('滑条刻度音高：0.99 + 随机 × 0.02 + 归一化值 × 0.2（中段）', () => {
  near(sliderTickPitch(0.5, 0), 1.09)
  near(sliderTickPitch(0.5, 0.5), 1.1)
  near(sliderTickPitch(0.25, 0), 1.04)
  assert.ok(sliderTickPitch(0.5, 0.999999) < 1.11)
})

test('滑条在 0 或 1 时音高再降 0.5（故意压低，即使到了最大值也一样，OsuSliderBar.cs:79-81）', () => {
  near(sliderTickPitch(0, 0), 0.49)
  near(sliderTickPitch(1, 0), 0.69)
  near(sliderTickPitch(1, 0.5), 0.7)
  // 刚离开端点就不降
  near(sliderTickPitch(0.01, 0), 0.99 + 0.002)
})

test('复选框：勾选播 check-on，取消勾选播 check-off', () => {
  assert.equal(checkToggleSample(true), 'checkOn')
  assert.equal(checkToggleSample(false), 'checkOff')
})

test('点击是否被拖动挡掉：按下位置到任一时刻的位置超过 10 px（严格大于）才算拖动', () => {
  assert.equal(dragBlocksClick(100, 100, 100, 100), false)
  assert.equal(dragBlocksClick(100, 100, 110, 100), false) // 恰好 10 px：不算（官方是 `> ClickDragDistance`）
  assert.equal(dragBlocksClick(100, 100, 110.5, 100), true)
  assert.equal(dragBlocksClick(100, 100, 106, 108), false) // 距离 10 的斜线
  assert.equal(dragBlocksClick(100, 100, 107, 108), true)
})
