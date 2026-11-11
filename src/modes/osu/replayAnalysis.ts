// 25d：osu! 回放分析叠层的纯模型——规则表、帧折叠、存活窗口、标记几何。不认识 Pixi、设置存储与游玩屏；画法在 `replayAnalysisLayer.ts`。
//
// 官方规则表（`pinned-b11b274d`，framework `pinned-framework-2026.629.0`；本仓列写在每行末）：
//
// 谁在、什么时候在
//   - 只在观看（回放 / AT）里有：`DrawableOsuRuleset.cs:43-57` 只有解析到 `ReplayPlayer` 才建 `ReplayAnalysisOverlay`、加设置组、绑隐藏光标；实况没有这个组件。
//     本仓：游玩屏只在 `isWatching` 时调 `ModeRenderer.setReplayAnalysis`，叠层对象与它的节点在实况里根本不会被构造。
//   - 画在所有东西上面：叠层挂在 `PlayfieldAdjustmentContainer` 里（osu! 像素坐标），另有一个代理放进 `Overlays`、深度负无穷（`:47-49`）。
//     本仓：叠层容器是舞台最后一个子节点，在光标层与 FL 之上。
//   - 一个开关都没开时什么都不建，第一次需要显示才装配（`ReplayAnalysisOverlay.cs:37`、`:67-68`）；之后每帧只按开关写各层的 Alpha（`:70-72`）。
//     本仓：整份轨迹第一次需要显示时才折叠出来；层按开关显隐。
//
// 五个设置项（`ReplayAnalysisSettings.cs:17-36`；默认值 `OsuRulesetConfigManager.cs:26-30`，全部不设初值 = false，显示长度 800）
//   - `ShowClickMarkers`（标签 ShowClickMarkers，默认关）、`ShowAimMarkers`（⚠ 属性名是 Aim，标签是 `ShowFrameMarkers`，官方命名不一致，本仓按标签叫「逐帧标记」，默认关）、
//     `ShowCursorPath`（默认关）、`HideSkinCursor`（标签 `HideGameplayCursor`，默认关）。
//   - `DisplayLength`：BindableInt，`MinValue 200`、`MaxValue 2000`、`Default 800`、`Precision 200`（`:29-36`）。
//   - 隐藏游玩光标 = `Playfield.Cursor.FadeTo(enabled ? 0 : 1)`（`DrawableOsuRuleset.cs:52-56`）：整个游玩光标容器（光标、拖尾、涟漪、粒子）一起不透明度归零。
//
// 帧折叠（`ReplayAnalysisOverlay.cs:93-123`）：逐帧维护左右键「是否按着」；某个键从没按住变成按住的那一帧出一个点击标记（位置 = 这一帧的坐标，`Action` = 那个键）；
// 每一帧出一个逐帧标记（`Action` = 这一帧按着的键）和一个路径顶点。
//   官方的帧自己带按住集合，本仓的帧是输入事件（`OsuInputEvent`），所以按事件折叠出同一个集合：
//   `down` 按 `action` 置位（`primary` = 左键，`secondary` = 右键；没有 `action` 的 `down`——自动挡与 24e 之前的旧回放——按左键）；`actionUp` 只清那一个键；`up` 全清；`move` 不改。
//   不带 `action` 的 `actionUp` 被 `OsuRuleset.applyInput` 静默丢弃（不改任何状态），这里同样不出标记。
//
// 存活（`AnalysisFrameEntry.cs:17-18`：`LifetimeStart = time`、`LifetimeEnd = time + displayLength`；framework `LifetimeEntryManager.cs:361-367`）：
//   `LifetimeStart ≤ 现在 < LifetimeEnd`，半开。现在 = 游戏时钟（`ReplayAnalysisOverlay.Update` 读自己的时钟，在帧稳定容器里）。
//   没有淡出：存活期内一直不透明，到点整个消失（标记与路径都没有透明度动画）。
//
// 绘制次序：路径在最下，点击标记在中，逐帧标记在上（`ReplayAnalysisOverlay.cs:88-91` 的建立次序，同深度后加的在上）；
//   同一类里按 `Depth = -LifetimeEnd` 排（`AnalysisMarker.cs:22-26`），后出现的在上。
//
// 点击标记（`ClickMarker.cs:28-77`，Size 16，Origin 中心）：
//   ① 中心点：直径 0.125 × 16 = 2，Gray5，加色混合；
//   ② 外圈：整圈，`Colour = Gray5`，白色边框 2.2 画在内侧——边框颜色会乘容器的 `Colour`（framework `CompositeDrawable.DrawNode.cs:198`），所以屏上是 Gray5；
//   ③ 左半环：Yellow，`CircularProgress` 尺寸 0.95 × 16 = 15.2、`InnerRadius 0.18`，Anchor 左中、Origin 右中、旋转 180、`Progress 0.5`（`:54-64`）；
//   ④ 右半环：同上不旋转，Anchor 右中、Origin 右中（`:65-74`）。只显示被点的那个键。
//   半环的几何由 `CircularProgress` 着色器定：环外沿 = 盒子的内切圆，环宽 = `InnerRadius` × 半径（framework `sh_CircularProgressUtils.h:42-59`，`pathRadius = 0.25 × innerRadius`、环中心在 `0.5 − pathRadius`，单位是盒宽）；
//   `Progress 0.5` 从正上方顺时针到正下方 = 右半边，旋转 180 后是左半边。盒子的位置：左盒落在标记左缘起的 15.2 内（中心比标记中心偏左 0.4），右盒贴右缘（偏右 0.4）。
//
// 逐帧标记（`FrameMarker.cs:27-66`）：有键按住时 Size 4、圆 Gray4；没有时 Size 2.5、圆 Pink2。半环 Yellow，尺寸 0.8 × Size、`InnerRadius 0.5`，位置同点击标记的规则（偏 ±0.1 × Size）；
//   左 / 右各自只在对应键按着时显示。
//
// 光标轨迹（`CursorPathContainer.cs:19-71`）：`SmoothPath`，`PathRadius 1`（线宽 2），颜色 Pink2；顶点 = 存活条目按 `LifetimeStart` 排序的位置。
//   条目放进 `SortedSet`，比较器只比 `LifetimeStart`（`:17`、`:73-82`）——同一时刻的几个条目里只有第一个进得去。本仓照做：同一时刻的顶点只留先到的那个。
//
// 颜色（`OsuColour.cs`）：`Yellow ffcc22`（`:331`）、`Gray4 444`（`:387`）、`Gray5 555`（`:388`）、`Pink2 eb4791`（`:411`）。值写在 `osu.Game/*.cs` 里，可抄；全部自绘，不用任何贴图。
//
// 本仓偏离：
//   - 官方对象池的容量（点击标记 30、逐帧标记 80，`ClickMarkerContainer.cs:15`、`FrameMarkerContainer.cs:15`）只是池的初始容量，不是上限；本仓每帧画存活的全部，没有上限。
//   - 官方的帧是 ~60 帧每时钟秒的采样（`ReplayRecorder.cs:80`），本仓的帧是每个指针事件（25 号票的内部格式），所以同样的显示长度里标记数量不同。
//   - 显示长度取整用 `Math.round`（半格向上）；官方 `BindableNumber` 在 decimal 上银行家舍入（`BindableNumber.cs:77-84`）。滑条只给得出整格的值，只有手改存储才会碰到半格。

import type { OsuInputEvent } from './OsuRuleset.ts'

/** 帧的最小形状（回放帧 `ReplayFrame` 的子集）；这里不 import `src/replay`，模式目录不依赖回放目录。 */
export interface AnalysisFrameSource {
  readonly timeMs: number
  readonly action: unknown
}

export const BUTTON_LEFT = 1
export const BUTTON_RIGHT = 2

export const REPLAY_ANALYSIS_RULES = {
  /** `ReplayAnalysisSettings.cs:29-36`（默认值同 `OsuRulesetConfigManager.cs:30`）。 */
  displayLength: { min: 200, max: 2000, step: 200, default: 800 },
  colours: { yellow: 0xffcc22, gray4: 0x444444, gray5: 0x555555, pink2: 0xeb4791, white: 0xffffff },
  /** `CursorPathContainer.cs:24`。 */
  pathRadiusOsu: 1,
} as const

/** 把存储里读出的显示长度压进合法格：不是数字回默认；钳到 [200, 2000]；按 200 一格取整。 */
export function normalizeDisplayLengthMs(value: unknown): number {
  const rule = REPLAY_ANALYSIS_RULES.displayLength
  if (typeof value !== 'number' || !Number.isFinite(value)) return rule.default
  const clamped = Math.min(Math.max(value, rule.min), rule.max)
  return Math.round(clamped / rule.step) * rule.step
}

/** 整份回放折叠出来的三条时间轴。数组按建立时的上界分配，真正的个数看各自的 `*Count`；时间都是升序。 */
export interface ReplayAnalysisTrack {
  readonly frameCount: number
  readonly frameTimeMs: Float64Array
  readonly frameX: Float64Array
  readonly frameY: Float64Array
  /** 这一帧之后仍按着的键（`BUTTON_LEFT | BUTTON_RIGHT` 的位）。 */
  readonly frameButtons: Uint8Array

  readonly clickCount: number
  readonly clickTimeMs: Float64Array
  readonly clickX: Float64Array
  readonly clickY: Float64Array
  /** `BUTTON_LEFT` 或 `BUTTON_RIGHT`。 */
  readonly clickButton: Uint8Array

  /** 光标轨迹的顶点（同一时刻只留第一个）。 */
  readonly pathCount: number
  readonly pathTimeMs: Float64Array
  readonly pathX: Float64Array
  readonly pathY: Float64Array
}

/** 一遍扫完整份帧：按事件折叠左右键的按住集合，出点击、逐帧、路径三份数据（规则见文件头）。 */
export function buildReplayAnalysisTrack(frames: readonly AnalysisFrameSource[]): ReplayAnalysisTrack {
  const n = frames.length
  const frameTimeMs = new Float64Array(n)
  const frameX = new Float64Array(n)
  const frameY = new Float64Array(n)
  const frameButtons = new Uint8Array(n)
  const clickTimeMs = new Float64Array(n)
  const clickX = new Float64Array(n)
  const clickY = new Float64Array(n)
  const clickButton = new Uint8Array(n)
  const pathTimeMs = new Float64Array(n)
  const pathX = new Float64Array(n)
  const pathY = new Float64Array(n)
  let frameCount = 0
  let clickCount = 0
  let pathCount = 0
  let held = 0

  for (const frame of frames) {
    const event = frame.action as OsuInputEvent
    const kind = event.kind ?? 'down'
    if (kind === 'down') {
      const bit = event.action === 'secondary' ? BUTTON_RIGHT : BUTTON_LEFT
      if ((held & bit) === 0) {
        held |= bit
        clickTimeMs[clickCount] = frame.timeMs
        clickX[clickCount] = event.x
        clickY[clickCount] = event.y
        clickButton[clickCount] = bit
        clickCount += 1
      }
    } else if (kind === 'actionUp') {
      if (event.action === undefined) continue
      held &= ~(event.action === 'secondary' ? BUTTON_RIGHT : BUTTON_LEFT)
    } else if (kind === 'up') {
      held = 0
    }

    frameTimeMs[frameCount] = frame.timeMs
    frameX[frameCount] = event.x
    frameY[frameCount] = event.y
    frameButtons[frameCount] = held
    frameCount += 1

    if (pathCount === 0 || pathTimeMs[pathCount - 1] !== frame.timeMs) {
      pathTimeMs[pathCount] = frame.timeMs
      pathX[pathCount] = event.x
      pathY[pathCount] = event.y
      pathCount += 1
    }
  }

  return { frameCount, frameTimeMs, frameX, frameY, frameButtons, clickCount, clickTimeMs, clickX, clickY, clickButton, pathCount, pathTimeMs, pathX, pathY }
}

export interface AliveRange {
  /** 第一个活着的下标。 */
  lo: number
  /** 最后一个活着的下标 + 1。 */
  hi: number
}

/** 时间升序数组 `times[0, count)` 里 `time ≤ now < time + length` 的那一段，写进 `out`（复用，不分配）。 */
export function aliveRangeInto(out: AliveRange, times: Float64Array, count: number, nowMs: number, lengthMs: number): AliveRange {
  let a = 0
  let b = count
  while (a < b) {
    const m = (a + b) >> 1
    if (times[m]! + lengthMs > nowMs) b = m
    else a = m + 1
  }
  out.lo = a
  b = count
  while (a < b) {
    const m = (a + b) >> 1
    if (times[m]! > nowMs) b = m
    else a = m + 1
  }
  out.hi = a
  return out
}

/** 两个半环共有的几何：外径、内径，以及两盒中心相对标记中心的横向偏移（osu 像素，标记中心为原点）。 */
export interface HalfRingGeometry {
  readonly halfOuterRadius: number
  readonly halfInnerRadius: number
  readonly leftHalfCentreX: number
  readonly rightHalfCentreX: number
}

export interface ClickMarkerGeometry extends HalfRingGeometry {
  /** 整个标记的半径，外圈的外沿。 */
  readonly outerRadius: number
  readonly dotRadius: number
  readonly ringInnerRadius: number
}

export interface FrameMarkerGeometry extends HalfRingGeometry {
  readonly discRadius: number
  readonly discColour: number
}

/** 以标记边长 `size`、半环盒子占边长的比例 `boxRatio`、半环的 `InnerRadius` 算两个半环（推导见文件头）。 */
function halfRings(size: number, boxRatio: number, innerRadius: number): HalfRingGeometry {
  const halfOuterRadius = (size * boxRatio) / 2
  // 左盒：Anchor 左中、Origin 右中、旋转 180 → 盒子落在 [0, size × boxRatio]，中心 size × boxRatio / 2；标记中心 size / 2。右盒贴右缘，对称。
  const offset = (size * boxRatio) / 2 - size / 2
  return { halfOuterRadius, halfInnerRadius: halfOuterRadius * (1 - innerRadius), leftHalfCentreX: offset, rightHalfCentreX: -offset }
}

export function clickMarkerGeometry(): ClickMarkerGeometry {
  const size = 16 // ClickMarker.cs:77
  return {
    ...halfRings(size, 0.95, 0.18), // ClickMarker.cs:57、:62
    outerRadius: size / 2,
    dotRadius: (size * 0.125) / 2, // ClickMarker.cs:32
    ringInnerRadius: size / 2 - 2.2, // ClickMarker.cs:44
  }
}

export function frameMarkerGeometry(anyButtonHeld: boolean): FrameMarkerGeometry {
  const size = anyButtonHeld ? 4 : 2.5 // FrameMarker.cs:61
  return {
    ...halfRings(size, 0.8, 0.5), // FrameMarker.cs:37、:42
    discRadius: size / 2,
    discColour: anyButtonHeld ? REPLAY_ANALYSIS_RULES.colours.gray4 : REPLAY_ANALYSIS_RULES.colours.pink2, // FrameMarker.cs:63
  }
}
