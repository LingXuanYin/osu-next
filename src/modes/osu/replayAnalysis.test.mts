// 25d：osu! 回放分析叠层的纯模型（规则表、帧折叠、存活窗口、标记几何）。
// 期望值全是手算的字面数字，出处是官方源码（`pinned-b11b274d`，framework `pinned-framework-2026.629.0`）里读到的行，写在每条断言旁边；不 import 被测模块的常数当期望。
//
// 出处：
//   设置项与域：`ReplayAnalysisSettings.cs:17-36`、默认值 `OsuRulesetConfigManager.cs:26-30`
//   装配与帧折叠：`ReplayAnalysisOverlay.cs:93-123`
//   存活 `LifetimeStart <= t < LifetimeEnd`：`AnalysisFrameEntry.cs:17-18`、framework `LifetimeEntryManager.cs:361-367`
//   标记：`ClickMarker.cs:28-77`、`FrameMarker.cs:27-66`；半环 `CircularProgress`（framework `sh_CircularProgressUtils.h:42-59`：环宽 = 0.5 × InnerRadius × 直径）
//   路径：`CursorPathContainer.cs:19-25`、`:73-82`（按 LifetimeStart 比较的有序集合，同一时刻只留第一个）

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BUTTON_LEFT,
  BUTTON_RIGHT,
  aliveRangeInto,
  buildReplayAnalysisTrack,
  clickMarkerGeometry,
  frameMarkerGeometry,
  normalizeDisplayLengthMs,
  REPLAY_ANALYSIS_RULES,
  type AliveRange,
} from './replayAnalysis.ts'

function assertClose(actual: number, expected: number, label: string, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}`)
}

test('规则表：显示长度域 200–2000、步长 200、默认 800（ReplayAnalysisSettings.cs:30-36）；色值与尺寸照官方源码里的字面量', () => {
  const r = REPLAY_ANALYSIS_RULES
  assert.deepEqual(r.displayLength, { min: 200, max: 2000, step: 200, default: 800 })
  // 颜色：OsuColour.cs 里 Yellow ffcc22（:331）、Gray4 444（:387）、Gray5 555（:388）、Pink2 eb4791（:411）。
  assert.equal(r.colours.yellow, 0xffcc22)
  assert.equal(r.colours.gray4, 0x444444)
  assert.equal(r.colours.gray5, 0x555555)
  assert.equal(r.colours.pink2, 0xeb4791)
  // 路径半径 1（CursorPathContainer.cs:24）。
  assert.equal(r.pathRadiusOsu, 1)
})

test('显示长度取整：域内按 200 一格，越界夹到端点，非数字回默认 800', () => {
  assert.equal(normalizeDisplayLengthMs(800), 800)
  assert.equal(normalizeDisplayLengthMs(200), 200)
  assert.equal(normalizeDisplayLengthMs(2000), 2000)
  assert.equal(normalizeDisplayLengthMs(100), 200, '低于 MinValue 夹到 200')
  assert.equal(normalizeDisplayLengthMs(5000), 2000, '高于 MaxValue 夹到 2000')
  assert.equal(normalizeDisplayLengthMs(850), 800, '850 离 800 近')
  assert.equal(normalizeDisplayLengthMs(950), 1000, '950 离 1000 近')
  assert.equal(normalizeDisplayLengthMs(Number.NaN), 800)
  assert.equal(normalizeDisplayLengthMs('600'), 800, '存储里读出的不是数字：回默认')
  assert.equal(normalizeDisplayLengthMs(undefined), 800)
})

/** 手写的一串帧：左右键的按下与松开、同一时刻两帧、没有动作的按下（自动挡）。 */
const FRAMES = [
  { timeMs: 100, action: { kind: 'move', x: 10, y: 20, timeMs: 100 } },
  { timeMs: 200, action: { kind: 'down', x: 30, y: 40, timeMs: 200, action: 'primary' } },
  { timeMs: 250, action: { kind: 'move', x: 35, y: 45, timeMs: 250 } },
  { timeMs: 270, action: { kind: 'down', x: 36, y: 46, timeMs: 270, action: 'primary' } },
  { timeMs: 300, action: { kind: 'down', x: 50, y: 60, timeMs: 300, action: 'secondary' } },
  { timeMs: 350, action: { kind: 'actionUp', x: 51, y: 61, timeMs: 350, action: 'primary' } },
  { timeMs: 400, action: { kind: 'down', x: 70, y: 80, timeMs: 400, action: 'primary' } },
  { timeMs: 450, action: { kind: 'up', x: 71, y: 81, timeMs: 450 } },
  { timeMs: 500, action: { kind: 'down', x: 1, y: 2, timeMs: 500 } },
  { timeMs: 500, action: { kind: 'move', x: 3, y: 4, timeMs: 500 } },
] as const

test('帧折叠：点击标记只在「没按住 → 按住」的那一帧出现，位置是那一帧的坐标，左右键分开（ReplayAnalysisOverlay.cs:102-119）', () => {
  const track = buildReplayAnalysisTrack(FRAMES)
  // 手算：200 左按下（第一次）；270 又来一个左按下，左键还按着，不算新点击；300 右按下；350 松开左；400 左再按下；450 全松；500 没有动作的按下（自动挡）按左键处理。
  assert.equal(track.clickCount, 4)
  assert.deepEqual(Array.from(track.clickTimeMs.subarray(0, 4)), [200, 300, 400, 500])
  assert.deepEqual(Array.from(track.clickX.subarray(0, 4)), [30, 50, 70, 1])
  assert.deepEqual(Array.from(track.clickY.subarray(0, 4)), [40, 60, 80, 2])
  assert.deepEqual(Array.from(track.clickButton.subarray(0, 4)), [BUTTON_LEFT, BUTTON_RIGHT, BUTTON_LEFT, BUTTON_LEFT])
})

test('帧折叠：逐帧标记每一帧一个，带这一帧之后仍按住的键（FrameMarker 的 Action 来自帧自己的按住集合，ReplayAnalysisOverlay.cs:121）', () => {
  const track = buildReplayAnalysisTrack(FRAMES)
  assert.equal(track.frameCount, 10)
  assert.deepEqual(Array.from(track.frameTimeMs.subarray(0, 10)), [100, 200, 250, 270, 300, 350, 400, 450, 500, 500])
  // 每一帧之后按住的键（左 = 1、右 = 2）：move 不改；松开左后只剩右；全松清零。
  const L = BUTTON_LEFT
  const R = BUTTON_RIGHT
  assert.deepEqual(Array.from(track.frameButtons.subarray(0, 10)), [0, L, L, L, L | R, R, L | R, 0, L, L])
  assert.deepEqual(Array.from(track.frameX.subarray(0, 10)), [10, 30, 35, 36, 50, 51, 70, 71, 1, 3])
})

test('光标轨迹的顶点：按时间排序，同一时刻只留第一个（CursorPathContainer.cs:17、:73-82 的有序集合按 LifetimeStart 判相等）', () => {
  const track = buildReplayAnalysisTrack(FRAMES)
  assert.equal(track.pathCount, 9, '10 帧里 500 ms 那两帧并成一个顶点')
  assert.deepEqual(Array.from(track.pathTimeMs.subarray(0, 9)), [100, 200, 250, 270, 300, 350, 400, 450, 500])
  assert.deepEqual(Array.from(track.pathX.subarray(0, 9)), [10, 30, 35, 36, 50, 51, 70, 71, 1], '同一时刻留下的是先到的那一帧')
  assert.deepEqual(Array.from(track.pathY.subarray(0, 9)), [20, 40, 45, 46, 60, 61, 80, 81, 2])
})

test('帧折叠：没有帧的回放是空轨迹；actionUp 不带动作时被 ruleset 丢弃，这里也不出标记', () => {
  const empty = buildReplayAnalysisTrack([])
  assert.equal(empty.frameCount, 0)
  assert.equal(empty.clickCount, 0)
  assert.equal(empty.pathCount, 0)
  const dropped = buildReplayAnalysisTrack([{ timeMs: 10, action: { kind: 'actionUp', x: 1, y: 2, timeMs: 10 } }])
  assert.equal(dropped.frameCount, 0, 'OsuRuleset.applyInput 对不带动作的 actionUp 静默丢弃（OsuRuleset.ts 的 actionUp 分支）')
})

test('存活窗口：LifetimeStart ≤ 现在 < LifetimeStart + 显示长度（半开）', () => {
  const times = Float64Array.from([100, 200, 250, 270, 300, 350, 400, 450, 500, 500])
  const out: AliveRange = { lo: 0, hi: 0 }
  // 现在 = 300、长度 200：100 + 200 = 300 不大于 300，已死；200..300 共 4 帧（200、250、270、300）活着。
  aliveRangeInto(out, times, 10, 300, 200)
  assert.deepEqual({ ...out }, { lo: 1, hi: 5 })
  // 现在 = 99.9：还没到第一帧。
  aliveRangeInto(out, times, 10, 99.9, 200)
  assert.equal(out.hi - out.lo, 0)
  // 现在 = 100：第一帧刚好活着（LifetimeStart ≤ 现在）。
  aliveRangeInto(out, times, 10, 100, 200)
  assert.deepEqual({ ...out }, { lo: 0, hi: 1 })
  // 现在 = 500、长度 2000：全部活着，同一时刻的两帧都算。
  aliveRangeInto(out, times, 10, 500, 2000)
  assert.deepEqual({ ...out }, { lo: 0, hi: 10 })
  // 现在 = 10000：全部死了。
  aliveRangeInto(out, times, 10, 10_000, 800)
  assert.equal(out.hi - out.lo, 0)
  // 只看前 count 个：count 之后的元素不在窗口里。
  aliveRangeInto(out, times, 3, 500, 2000)
  assert.deepEqual({ ...out }, { lo: 0, hi: 3 })
})

test('点击标记几何（osu 像素，以标记中心为原点）：整体 16；中心点 2 × 2（Size 0.125）；外圈环宽 2.2；左右半环外径 7.6、环宽 InnerRadius 0.18 × 半径，两半各向外让 0.4', () => {
  const g = clickMarkerGeometry()
  assertClose(g.outerRadius, 8, '标记半径（Size = 16，ClickMarker.cs:77）')
  assertClose(g.dotRadius, 1, '中心点半径（Size = 0.125 × 16 = 2，直径 → 半径 1，ClickMarker.cs:32）')
  assertClose(g.ringInnerRadius, 8 - 2.2, '外圈内径（BorderThickness = 2.2 画在内侧，ClickMarker.cs:44）')
  assertClose(g.halfOuterRadius, 7.6, '半环外径（Size = 0.95 × 16 = 15.2，ClickMarker.cs:57）')
  // 环宽：InnerRadius 0.18（ClickMarker.cs:62）→ 0.18 × 7.6 = 1.368；内径 = 7.6 − 1.368。
  assertClose(g.halfInnerRadius, 7.6 - 0.18 * 7.6, '半环内径')
  // 左半环盒子：Anchor CentreLeft、Origin CentreRight、旋转 180（ClickMarker.cs:58-60）→ 落在标记左缘起的 15.2 内，中心 x = 7.6，标记中心 x = 8，偏 −0.4；右半环 +0.4（:69-70）。
  assertClose(g.leftHalfCentreX, -0.4, '左半环中心偏移')
  assertClose(g.rightHalfCentreX, 0.4, '右半环中心偏移')
})

test('逐帧标记几何：没有键按住 2.5 的粉色实心圆；有键按住 4 的深灰圆，半环外径 0.8 × 4 / 2、环宽 0.5 × 半径、各偏 0.1 × 4', () => {
  const idle = frameMarkerGeometry(false)
  assertClose(idle.discRadius, 1.25, '空闲圆半径（Size = 2.5，FrameMarker.cs:61）')
  assert.equal(idle.discColour, 0xeb4791, '空闲圆是 Pink2（FrameMarker.cs:63）')
  const held = frameMarkerGeometry(true)
  assertClose(held.discRadius, 2, '按住时圆半径（Size = 4，FrameMarker.cs:61）')
  assert.equal(held.discColour, 0x444444, '按住时是 Gray4（FrameMarker.cs:63）')
  assertClose(held.halfOuterRadius, 1.6, '半环外径（Size = 0.8 × 4 = 3.2，FrameMarker.cs:37）')
  assertClose(held.halfInnerRadius, 0.8, '半环内径（InnerRadius 0.5：环宽 0.5 × 1.6，FrameMarker.cs:42）')
  assertClose(held.leftHalfCentreX, -0.4, '左半环中心偏移 −0.1 × 4')
  assertClose(held.rightHalfCentreX, 0.4, '右半环中心偏移 +0.1 × 4')
})
