// 32f：恢复默认按钮的运动模型（`revertMotion.ts`）的单测。它把 `revertToDefault.ts` 的帧函数接成「状态变了就从当前值重新起算」的时间线，
// 组件只负责把模型的读数写进 DOM。期望值按官方公式现算（缓动按 osu-framework `DefaultEasingFunction.cs` 各写一遍，不调 `easing.ts`）。
//
// 官方出处：
//   设置页按钮  SettingsRevertToDefaultButton.cs:82-90（显示 / 隐藏）、SettingsItemV2.cs:92（显示条件）；
//   右栏按钮    RevertToDefaultButton.cs:114-137（updateState）、:139-153（updateHover）；
//   变换被打断时从当前值接着走：framework TargetGroupingTransformTracker.cs:153-157。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  initialPlayerMotion,
  initialSettingsHover,
  initialSettingsMotion,
  playerMotionAt,
  playerSync,
  retargetSettings,
  retargetSettingsHover,
  sampleFrames,
  settingsHoverAt,
  settingsMotionAt,
} from './revertMotion.ts'

function outQuint(t: number): number {
  return (t - 1) ** 5 + 1
}
function outExpo(t: number): number {
  return -(2 ** (-10 * t)) + 1 + 2 ** -10 * t
}
const C1 = (2 * Math.PI) / 0.3
const C2 = 0.3 / 4
const ELASTIC_QUARTER_OFFSET = 2 ** -10 * Math.sin((0.25 - C2) * C1)
function outElasticQuarter(t: number): number {
  return 2 ** (-10 * t) * Math.sin((0.25 * t - C2) * C1) + 1 - ELASTIC_QUARTER_OFFSET * t
}
function lerp(from: number, to: number, p: number): number {
  return from + (to - from) * p
}
function near(actual: number, expected: number): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `期望 ${expected}，实际 ${actual}`)
}
/** 设置页的一帧：X 允许浮点误差，不透明度精确（它只有 0 和 1）。 */
function frameIs(actual: { x: number; opacity: number }, expected: { x: number; opacity: number }): void {
  near(actual.x, expected.x)
  assert.equal(actual.opacity, expected.opacity)
}

// --- 设置页按钮 ---

test('设置页：首次出现不做动画（官方 FinishTransforms(true)）：显示在 X = 18、不透明；隐藏在 X = 0、透明', () => {
  frameIs(settingsMotionAt(initialSettingsMotion(true), 5), { x: 18, opacity: 1 })
  frameIs(settingsMotionAt(initialSettingsMotion(false), 5), { x: 0, opacity: 0 })
})

test('设置页：隐藏 → 显示：X 从 0 走到 18，200 ms OutElasticQuarter，不透明度立即为 1', () => {
  const m = retargetSettings(initialSettingsMotion(false), true, 1000)
  frameIs(settingsMotionAt(m, 1000), { x: 0, opacity: 1 })
  const mid = settingsMotionAt(m, 1100)
  near(mid.x, 18 * outElasticQuarter(0.5))
  assert.equal(mid.opacity, 1)
  frameIs(settingsMotionAt(m, 1200), { x: 18, opacity: 1 })
  frameIs(settingsMotionAt(m, 5000), { x: 18, opacity: 1 })
})

test('设置页：显示 → 隐藏：X 从 18 走回 0，120 ms OutExpo，走完才变透明', () => {
  const m = retargetSettings(initialSettingsMotion(true), false, 2000)
  near(settingsMotionAt(m, 2060).x, 18 * (1 - outExpo(0.5)))
  assert.equal(settingsMotionAt(m, 2060).opacity, 1)
  assert.equal(settingsMotionAt(m, 2119).opacity, 1)
  frameIs(settingsMotionAt(m, 2120), { x: 0, opacity: 0 })
})

test('设置页：显示动画走到一半又被隐藏，隐藏从当时的 X 起算（不跳回 18）', () => {
  const shown = retargetSettings(initialSettingsMotion(false), true, 0)
  const xAt100 = 18 * outElasticQuarter(0.5)
  const hidden = retargetSettings(shown, false, 100)
  near(settingsMotionAt(hidden, 100).x, xAt100)
  near(settingsMotionAt(hidden, 160).x, xAt100 * (1 - outExpo(0.5)))
  frameIs(settingsMotionAt(hidden, 220), { x: 0, opacity: 0 })
})

test('设置页：隐藏动画走到一半又被显示，显示从当时的 X 起算且立即不透明（取消未执行的淡出）', () => {
  const hidden = retargetSettings(initialSettingsMotion(true), false, 0)
  const xAt60 = 18 * (1 - outExpo(0.5))
  const shown = retargetSettings(hidden, true, 60)
  const frame = settingsMotionAt(shown, 100) // 显示起 40 ms，进度 0.2
  near(frame.x, lerp(xAt60, 18, outElasticQuarter(0.2)))
  assert.equal(frame.opacity, 1)
  assert.equal(settingsMotionAt(shown, 130).opacity, 1) // 原先隐藏的淡出时刻（120 ms）已过，仍然不透明
})

test('设置页：目标没变时模型原样返回（不重新起算）', () => {
  const m = retargetSettings(initialSettingsMotion(false), true, 100)
  assert.equal(retargetSettings(m, true, 150), m)
})

// 悬停只换色，进入与离开都是 300 ms OutQuint（SettingsRevertToDefaultButton.cs:94-95）；中途改向从当时的进度起算。
test('设置页悬停换色：进入 300 ms OutQuint；走到一半离开，从当时的进度退回', () => {
  const m = retargetSettingsHover(initialSettingsHover(), true, 0)
  assert.equal(settingsHoverAt(m, 0), 0)
  near(settingsHoverAt(m, 150), outQuint(0.5))
  assert.equal(settingsHoverAt(m, 300), 1)
  const pAt100 = outQuint(100 / 300)
  const left = retargetSettingsHover(m, false, 100)
  near(settingsHoverAt(left, 250), lerp(pAt100, 0, outQuint(0.5)))
  assert.equal(retargetSettingsHover(left, false, 120), left)
})

// --- 右栏按钮 ---

const REST = { atDefault: false, disabled: false, hovered: false } as const

test('右栏：首次出现不做动画：等于缺省 → 透明；显示 → 不透明、图标原位；显示且禁用 → 0.2', () => {
  const dflt = playerMotionAt(initialPlayerMotion({ ...REST, atDefault: true }), 3)
  assert.equal(dflt.alpha, 0)
  const shown = playerMotionAt(initialPlayerMotion(REST), 3)
  assert.deepEqual(
    { alpha: shown.alpha, buttonScale: shown.buttonScale, iconRotation: shown.iconRotation, iconScale: shown.iconScale },
    { alpha: 1, buttonScale: 1, iconRotation: 0, iconScale: 1 },
  )
  assert.equal(playerMotionAt(initialPlayerMotion({ ...REST, disabled: true }), 3).alpha, 0.2)
})

test('右栏：值离开缺省 → 200 ms OutQuint 淡入到 1；图标从 150° / 0.7 瞬间起，400 ms OutQuint 回到 0° / 1', () => {
  const m = playerSync(initialPlayerMotion({ ...REST, atDefault: true }), REST, 1000)
  const at0 = playerMotionAt(m, 1000)
  assert.equal(at0.alpha, 0)
  assert.equal(at0.iconRotation, 150)
  assert.equal(at0.iconScale, 0.7)
  const at100 = playerMotionAt(m, 1100)
  near(at100.alpha, outQuint(0.5))
  const at200 = playerMotionAt(m, 1200) // 图标 400 ms 走了一半
  near(at200.iconRotation, lerp(150, 0, outQuint(0.5)))
  near(at200.iconScale, lerp(0.7, 1, outQuint(0.5)))
  assert.equal(playerMotionAt(m, 1200).alpha, 1)
  assert.equal(playerMotionAt(m, 1400).iconRotation, 0)
  assert.equal(playerMotionAt(m, 1400).iconScale, 1)
})

test('右栏：值回到缺省 → 200 ms 淡出到 0，图标不动', () => {
  const m = playerSync(initialPlayerMotion(REST), { ...REST, atDefault: true }, 500)
  near(playerMotionAt(m, 600).alpha, 1 - outQuint(0.5))
  assert.equal(playerMotionAt(m, 700).alpha, 0)
  assert.equal(playerMotionAt(m, 600).iconRotation, 0)
})

test('右栏：被禁用 → 淡到 0.2，不脉冲；解除禁用再脉冲一次（官方：Enabled 或 isDisplayed 变了才重做）', () => {
  const dis = playerSync(initialPlayerMotion(REST), { ...REST, disabled: true }, 0)
  near(playerMotionAt(dis, 100).alpha, lerp(1, 0.2, outQuint(0.5)))
  assert.equal(playerMotionAt(dis, 100).iconRotation, 0)
  const back = playerSync(dis, REST, 1000)
  assert.equal(playerMotionAt(back, 1000).iconRotation, 150)
  near(playerMotionAt(back, 1100).alpha, lerp(0.2, 1, outQuint(0.5)))
})

test('右栏：状态没变（同样的缺省与禁用）时不重做脉冲', () => {
  const m = playerSync(initialPlayerMotion(REST), REST, 500)
  assert.equal(playerMotionAt(m, 510).iconRotation, 0)
})

test('右栏：悬停 → 按钮放大到 1.2（300 ms）、图标转到 −40°（500 ms），都是 OutQuint', () => {
  const m = playerSync(initialPlayerMotion(REST), { ...REST, hovered: true }, 0)
  near(playerMotionAt(m, 150).buttonScale, lerp(1, 1.2, outQuint(0.5)))
  near(playerMotionAt(m, 250).iconRotation, lerp(0, -40, outQuint(0.5)))
  near(playerMotionAt(m, 600).buttonScale, 1.2)
  near(playerMotionAt(m, 600).iconRotation, -40)
  near(playerMotionAt(m, 150).hoverProgress, outQuint(0.5)) // 换色 300 ms
})

test('右栏：悬停走到一半离开，100 ms 回原样，从当时的值起算', () => {
  const hovered = playerSync(initialPlayerMotion(REST), { ...REST, hovered: true }, 0)
  const sAt100 = lerp(1, 1.2, outQuint(100 / 300))
  const rAt100 = lerp(0, -40, outQuint(100 / 500))
  const left = playerSync(hovered, REST, 100)
  const mid = playerMotionAt(left, 150)
  near(mid.buttonScale, lerp(sAt100, 1, outQuint(0.5)))
  near(mid.iconRotation, lerp(rAt100, 0, outQuint(0.5)))
  near(playerMotionAt(left, 200).buttonScale, 1)
  near(playerMotionAt(left, 200).iconRotation, 0)
})

test('右栏：禁用时悬停不放大、不转（官方 IsHovered && Enabled）', () => {
  const m = playerSync(initialPlayerMotion({ ...REST, disabled: true }), { ...REST, disabled: true, hovered: true }, 0)
  const frame = playerMotionAt(m, 150)
  assert.equal(frame.buttonScale, 1)
  assert.equal(frame.iconRotation, 0)
  assert.equal(frame.hoverProgress, 0)
})

test('右栏：同一次更新里悬停先排、脉冲后排，脉冲赢（旋转从 150° 走回 0°，悬停的 −40° 不显示）', () => {
  const m = playerSync(initialPlayerMotion({ ...REST, atDefault: true }), { ...REST, hovered: true }, 0)
  assert.equal(playerMotionAt(m, 0).iconRotation, 150)
  near(playerMotionAt(m, 200).iconRotation, lerp(150, 0, outQuint(0.5)))
  assert.equal(playerMotionAt(m, 500).iconRotation, 0) // 脉冲结束后停在 0，直到下一次悬停变化才重排
  near(playerMotionAt(m, 150).buttonScale, lerp(1, 1.2, outQuint(0.5))) // 按钮缩放不冲突
})

test('右栏：脉冲进行中指针进入：旋转改走向 −40°（从当时的值起），图标缩放仍走完脉冲', () => {
  const pulsing = playerSync(initialPlayerMotion({ ...REST, atDefault: true }), REST, 0)
  const rAt100 = lerp(150, 0, outQuint(100 / 400))
  const hovered = playerSync(pulsing, { ...REST, hovered: true }, 100)
  near(playerMotionAt(hovered, 100).iconRotation, rAt100)
  near(playerMotionAt(hovered, 350).iconRotation, lerp(rAt100, -40, outQuint(0.5)))
  near(playerMotionAt(hovered, 200).iconScale, lerp(0.7, 1, outQuint(0.5))) // 脉冲 400 ms 走了一半
})

// --- 取样 ---

test('取样：端点精确，中间按步长取帧函数的值', () => {
  const frames = sampleFrames(200, (elapsed) => elapsed * 2, 50)
  assert.deepEqual(
    frames.map((f) => [f.offset, f.frame]),
    [
      [0, 0],
      [0.25, 100],
      [0.5, 200],
      [0.75, 300],
      [1, 400],
    ],
  )
  const odd = sampleFrames(120, (elapsed) => elapsed, 50)
  assert.deepEqual(
    odd.map((f) => f.frame),
    [0, 50, 100, 120],
  )
  assert.equal(odd[odd.length - 1]!.offset, 1)
})
