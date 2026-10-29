// 21e 1b-A2：实况失败时的物件掉落与物件层淡出——公共部分（纯函数与不碰 Pixi 的状态簿；不 import pixi）。
//
// 官方（`osu.Game/Screens/Play/FailAnimationContainer.cs`，`pinned-b11b274d`；行号 2026-10-28 `git show` 核对）：
//   - `:133` `HitObjectContainer.FadeOut(duration / 2)`：物件层在游戏时钟上 1250 ms 线性淡出，从失败开始那一刻起。
//   - `:194-219` `applyToPlayfield`：失败开始时与之后的每一帧，对 `HitObjectContainer.AliveEntries` 里还没套过的**顶层**物件各套一次；
//     `failTime = playfield.Time.Current`（`:196`，在套用那一帧取），`RNG.NextSingle(-90, 90)`（`:208`）每个顶层物件一次。
//   - `:221-229` `dropOffScreen`：`BeginAbsoluteSequence(failTime)` 里 `RotateTo(θ, duration)`、`ScaleTo(originalScale * 0.5f, duration)`、
//     `MoveTo(originalPosition + (0, 400), duration)`，三条都没给缓动（线性），`duration = 2500`（`:50`）。
//   - `:213-214` 判定状态变化后重套同一组变换。本仓每帧都在物件自己的画面更新之后再套一次，天然满足。
//   - `Player.cs:650-653` 返回键 `FinishTransforms(true)`：所有已套用物件的掉落直接到进度 1，物件层透明度直接到 0。
//
// 时钟：物件与物件层都挂在**游戏时钟**上（不是墙钟）。本仓的游戏时间就是 `loop()` 每帧传给 `renderer.render(ruleset, trackTimeMs)` 的 `trackTimeMs`。
// 21d 让游戏时钟在 2500 ms 墙钟里线性降到 0，游戏时间只走 1250 ms，所以演出自然结束时，失败那一刻就在场的物件停在进度 0.5，物件层透明度正好是 0
// （票面 `21e-fail-animation-visuals.md`「第一阶段审查」裁定 1）。

import { FAIL_ANIMATION_DURATION_MS } from '../../screens/gameplayFailSequence.ts'

/** 官方 `const float duration = 2500`（`FailAnimationContainer.cs:50`）；掉落的三条变换都用它（`:222-226`）。与 `gameplayFailSequence.ts` 的同名常量同一个值。 */
export const FAIL_DROP_DURATION_MS = FAIL_ANIMATION_DURATION_MS
/** 官方 `ScaleTo(originalScale * 0.5f, duration)`（`:225`）：缩放终值是原缩放的 0.5 倍。 */
export const FAIL_DROP_END_SCALE = 0.5
/** 官方 `MoveTo(originalPosition + new Vector2(0, 400), duration)`（`:226`）：下移 400，单位是父坐标系的单位（osu 与 catch 的物件层里都是 osu pixel）。 */
export const FAIL_DROP_OFFSET_Y = 400
/** 官方 `RNG.NextSingle(-90, 90)`（`:208`）：旋转下界（度），含。 */
export const FAIL_DROP_ROTATION_MIN_DEG = -90
/** 同上：旋转上界（度），不含（`NextSingle` 的区间是 `[min, max)`）。 */
export const FAIL_DROP_ROTATION_MAX_DEG = 90
/** 官方 `HitObjectContainer.FadeOut(duration / 2)`（`:133`）：物件层淡出的时长，线性。 */
export const FAIL_OBJECT_LAYER_FADE_MS = FAIL_DROP_DURATION_MS / 2

/** 夹到 [0, 1]；非有限数当 0（与各渲染器自己的 `clamp01` 同一个处理）。 */
function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}

/**
 * 一个顶层物件的掉落进度。`terminal`（返回键的 `FinishTransforms(true)`）为真时恒为 1；否则从它被套用的那一刻起、游戏时间 2500 ms 线性走满，夹到 [0, 1]。
 * `dropStartTrackMs` 是套用那一帧的游戏时间（失败开始时就在场的物件是失败那一刻，之后才进场的物件是它第一次被套用的那一帧）。
 */
export function failDropProgress(trackMs: number, dropStartTrackMs: number, terminal: boolean): number {
  if (terminal) return 1
  return clamp01((trackMs - dropStartTrackMs) / FAIL_DROP_DURATION_MS)
}

/**
 * 物件层的透明度。`terminal` 为真时恒为 0；否则从失败开始那一刻起、游戏时间 1250 ms 线性从 1 降到 0。
 */
export function failObjectLayerAlpha(trackMs: number, failStartTrackMs: number, terminal: boolean): number {
  if (terminal) return 0
  return clamp01(1 - (trackMs - failStartTrackMs) / FAIL_OBJECT_LAYER_FADE_MS)
}

/**
 * 一个顶层物件的随机旋转（度，顺时针）：`random` 是 [0, 1) 的数，返回 `−90 + 180 × random`（官方 `NextSingle(-90, 90)` 的线性映射）。
 * 渲染器传 `Math.random()`（官方 RNG 不定种子），测试传定值。
 */
export function failDropRotationDeg(random: number): number {
  return FAIL_DROP_ROTATION_MIN_DEG + (FAIL_DROP_ROTATION_MAX_DEG - FAIL_DROP_ROTATION_MIN_DEG) * random
}

/** 进度 `p` 时一个物件相对未失败时的姿态。 */
export interface FailDropPose {
  /** 旋转（弧度，顺时针）。 */
  readonly rotationRad: number
  /** 缩放倍数（相对未失败时的缩放，1 → 0.5）。 */
  readonly scaleFactor: number
  /** 竖直下移量（调用方传入的单位，向下为正）。 */
  readonly offsetY: number
}

/** 进度 `p`、终点旋转 `thetaDeg`（度）、终点下移量 `dropPx` 下的姿态：`{ θ·p 换弧度, 1 − 0.5·p, dropPx·p }`。三条都线性，没有缓动。 */
export function failDropPose(p: number, thetaDeg: number, dropPx: number): FailDropPose {
  return {
    rotationRad: (thetaDeg * p * Math.PI) / 180,
    scaleFactor: 1 - (1 - FAIL_DROP_END_SCALE) * p,
    offsetY: dropPx * p,
  }
}

/**
 * 一个点绕枢轴转 `rotationRad`（弧度，顺时针，屏幕坐标 y 向下）并缩放 `scaleFactor` 之后的新位置：`枢轴 + s · R(θ) · (点 − 枢轴)`。
 * 与 Pixi 容器的 `pivot` / `rotation` / `scale` 合成同一个式子（`world = position + R · S · (local − pivot)`），catch 的整串物件用它逐部件换算。
 */
export function failRotateScaleAbout(pivotX: number, pivotY: number, x: number, y: number, rotationRad: number, scaleFactor: number): { x: number; y: number } {
  const dx = x - pivotX
  const dy = y - pivotY
  const cos = Math.cos(rotationRad)
  const sin = Math.sin(rotationRad)
  return { x: pivotX + scaleFactor * (cos * dx - sin * dy), y: pivotY + scaleFactor * (sin * dx + cos * dy) }
}

/** 可以被套掉落的显示对象（Pixi `Container` 结构上满足；这里只声明用到的成员，所以本文件不 import pixi，裸 `Container` 与手写桩都能传）。 */
export interface FailDropTarget {
  readonly pivot: { set(x: number, y?: number): void }
  readonly position: { set(x: number, y?: number): void }
  readonly scale: { set(x: number, y?: number): void }
  rotation: number
}

/**
 * 给一个**子节点用画布绝对坐标**的容器套掉落（滑条的两个容器、转盘的容器）：`pivot` 与 `position` 都放在枢轴上，
 * 再 `position.y += offsetY`，`rotation`、`scale` 写姿态。容器本身在 (0, 0)、无旋转缩放时，子节点 `q` 落在 `枢轴 + (0, offsetY) + s·R·(q − 枢轴)`。
 */
export function applyFailDropAbout(target: FailDropTarget, pivotX: number, pivotY: number, pose: FailDropPose): void {
  target.pivot.set(pivotX, pivotY)
  target.position.set(pivotX, pivotY + pose.offsetY)
  target.rotation = pose.rotationRad
  target.scale.set(pose.scaleFactor)
}

/**
 * 给一个**本来就摆在物件中心**的容器套掉落（osu 的圆，含滑条头）：`pivot` 不动（保持 0），`position` 是中心加下移量，`rotation`、`scale` 写姿态。
 */
export function applyFailDropAtCentre(target: FailDropTarget, centreX: number, centreY: number, pose: FailDropPose): void {
  target.position.set(centreX, centreY + pose.offsetY)
  target.rotation = pose.rotationRad
  target.scale.set(pose.scaleFactor)
}

/** 复原成恒等：`pivot`、`position` 归零，`rotation` 为 0，`scale` 为 1。回池与 `setFailDrop(null)` 用；不碰纹理、几何引用。 */
export function resetFailDropTarget(target: FailDropTarget): void {
  target.pivot.set(0, 0)
  target.position.set(0, 0)
  target.rotation = 0
  target.scale.set(1)
}

/** 一个顶层物件（catch 是一组）被套用的记录：θ 与起点在套用那一帧定下，之后不变。 */
export interface FailDropRecord {
  /** 终点旋转，度，`[−90, 90)`。 */
  readonly thetaDeg: number
  /** 套用那一帧的游戏时间。 */
  readonly dropStartTrackMs: number
}

/**
 * `setFailDrop` 的状态簿：失败有没有开始、起点、是否终态，以及每个顶层物件的记录（θ、起点）。四个渲染器共用同一份逻辑，各自只管把姿态写到自己的显示对象上。
 *
 *   - `set(state, presentKeys)`：`state` 为 `null` 时清空（复原）；第一次传非 null 时记下失败起点，并给 `presentKeys`（失败那一刻已经在场的顶层物件）
 *     各记一条、起点就是失败那一刻（官方 `Start()` 里立即 `applyToPlayfield` 的 `failTime`，`FailAnimationContainer.cs:132`）；
 *     之后再传非 null（返回键）只更新 `terminal`，起点与记录不变。
 *   - `recordFor(key, trackTimeMs)`：渲染时对每个顶层物件调；没有记录就是失败之后才进场的物件，起点是这一帧的游戏时间。
 */
export class FailDropBook {
  private startTrackMs: number | null = null
  private terminalFlag = false
  private readonly records = new Map<string, FailDropRecord>()
  private readonly random: () => number

  constructor(random: () => number = Math.random) {
    this.random = random
  }

  /** 失败是否在进行（`set` 传过非 null 且没被 `null` 复原）。 */
  get active(): boolean {
    return this.startTrackMs !== null
  }

  /** 失败开始那一刻的游戏时间；没在进行时为 null。 */
  get failStartTrackMs(): number | null {
    return this.startTrackMs
  }

  /** 是否终态（返回键的 `FinishTransforms(true)`）。 */
  get terminal(): boolean {
    return this.terminalFlag
  }

  set(state: { readonly failStartTrackMs: number; readonly terminal: boolean } | null, presentKeys: Iterable<string> = []): void {
    if (state === null) {
      this.startTrackMs = null
      this.terminalFlag = false
      this.records.clear()
      return
    }
    if (this.startTrackMs === null) {
      this.startTrackMs = state.failStartTrackMs
      for (const key of presentKeys) {
        if (!this.records.has(key)) this.records.set(key, this.newRecord(state.failStartTrackMs))
      }
    }
    this.terminalFlag = state.terminal
  }

  /** 这个顶层物件的记录；没有就按「失败之后才进场」新建（起点是 `trackTimeMs`）。 */
  recordFor(key: string, trackTimeMs: number): FailDropRecord {
    let record = this.records.get(key)
    if (!record) {
      record = this.newRecord(trackTimeMs)
      this.records.set(key, record)
    }
    return record
  }

  /** 这一帧这个物件的掉落进度。 */
  progressOf(record: FailDropRecord, trackTimeMs: number): number {
    return failDropProgress(trackTimeMs, record.dropStartTrackMs, this.terminalFlag)
  }

  /** 这一帧物件层的透明度；失败没在进行时是 1。 */
  layerAlpha(trackTimeMs: number): number {
    if (this.startTrackMs === null) return 1
    return failObjectLayerAlpha(trackTimeMs, this.startTrackMs, this.terminalFlag)
  }

  /** 全部记录（钩子读数用，只读）。 */
  entries(): IterableIterator<[string, FailDropRecord]> {
    return this.records.entries()
  }

  private newRecord(dropStartTrackMs: number): FailDropRecord {
    return { thetaDeg: failDropRotationDeg(this.random()), dropStartTrackMs }
  }
}
