// 旧版皮肤的按下状态：键位区的按下图与列光（纯模块，不 import Pixi，不读 DOM）。
//
// 时间一律是调用方传进来的墙钟毫秒：列背景与键位区挂的是游戏全局时钟，不随暂停、倍速变化
// （osu.Game.Rulesets.Mania/UI/Column.cs:113-114，`ApplyGameWideClock(host)`）。
// 本模块不知道事件从哪来：订阅归 25e 段 1（39k 票面「第一阶段审查」裁定 5）。
//
// 官方依据（pinned-b11b274d，参照树只读）：
//   - 键位区：osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyKeyArea.cs:92-110。按下即时：upSprite 淡到 0、
//     downSprite 淡到 1；松开：`Delay(LegacyHitExplosion.FADE_IN_DURATION = 80)` 后复原（:103-110）。
//   - 复原被取消：框架加入新变换时删掉同一属性上排在后面的变换（osu.Framework/Graphics/Transforms/TargetGroupingTransformTracker.cs:242-253）。
//     所以 80 ms 内再按下，那次延迟的复原被删，一直是按下图。
//   - 列光：osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyColumnBackground.cs:80-101。按下 `FadeIn()`、`ScaleTo(One)` 无时长即时；
//     松开 `FadeTo(0, 250)`、`ScaleTo((1, 0), 250)`，透明度与纵向缩放同时线性收到 0（:94 的 animation_length = 250）。

/** 键位区松开后复原抬起图的延迟（官方 `LegacyKeyArea.cs:103-110` 的 `Delay(LegacyHitExplosion.FADE_IN_DURATION)`，80 ms）。 */
export const KEY_RESTORE_DELAY_MS = 80
/** 列光松开后淡出并纵向收起的时长（官方 `LegacyColumnBackground.cs:94` 的 `animation_length = 250`）。 */
export const COLUMN_LIGHT_FADE_MS = 250

/** 列光的读数，由调用方给出对象，每帧原地写入。`alpha` 与 `scaleY` 始终相等（两者同时线性收到 0）。 */
export interface ColumnLightReading {
  alpha: number
  scaleY: number
}

/**
 * 按列记按下状态，给出键位区（按下图还是抬起图）与列光（透明度、纵向缩放）的读数。
 *
 * 构造时按列数建好成员数组，之后每次读写都不分配。越界的列号：press / release 忽略，读数为「没有」。
 * 没有按下就松开的忽略：真实输入里松开必有对应的按下，失配的事件不按官方的排程模拟。
 */
export class LegacyPressTracker {
  private readonly columns: number
  private readonly held: Uint8Array
  /** 键位区显示按下图的截止时刻：按住时为 +∞；松开时为松开时刻 + 80；从没按过为 −∞。 */
  private readonly keyDownUntil: Float64Array
  /** 最近一次松开的时刻；从没松开过为 −∞（此时列光为 0）。 */
  private readonly releasedAt: Float64Array

  constructor(columns: number) {
    this.columns = columns
    this.held = new Uint8Array(columns)
    this.keyDownUntil = new Float64Array(columns).fill(-Infinity)
    this.releasedAt = new Float64Array(columns).fill(-Infinity)
  }

  /**
   * 按下：键位区立即是按下图，列光立即为 1（官方 `LegacyKeyArea.cs:96-97` 的 `FadeTo(0)`、`FadeTo(1)` 与
   * `LegacyColumnBackground.cs:84-85` 的 `FadeIn()`、`ScaleTo(One)` 无时长）。
   * 再按下会取消还没到的复原（框架出处见文件头）。`wallMs` 不影响按下的读数，为与 release 对称而保留。
   */
  press(column: number, wallMs: number): void {
    if (!this.inRange(column)) return
    this.held[column] = 1
    this.keyDownUntil[column] = Infinity
  }

  /**
   * 松开：键位区在 80 ms 后复原（`LegacyKeyArea.cs:103-110` 的 `Delay(80)`）；列光从此刻起 250 ms 线性收到 0
   * （`LegacyColumnBackground.cs:91-101`）。没有按住的松开忽略。
   */
  release(column: number, wallMs: number): void {
    if (!this.inRange(column) || this.held[column] === 0) return
    this.held[column] = 0
    this.keyDownUntil[column] = wallMs + KEY_RESTORE_DELAY_MS
    this.releasedAt[column] = wallMs
  }

  /**
   * 键位区这一列在 `wallMs` 显示按下图（true）还是抬起图（false）。`LegacyKeyArea.cs:92-110`，复原延迟见 `KEY_RESTORE_DELAY_MS`。
   */
  keyDown(column: number, wallMs: number): boolean {
    if (!this.inRange(column)) return false
    return wallMs < this.keyDownUntil[column]
  }

  /**
   * 列光的读数写进 `out`：按住时 1、1；松开后线性收到 0（两者同值，`LegacyColumnBackground.cs:91-101`）；从没按过为 0、0。
   * 淡出中再按下，读数立即回到 1、1（`:84-85` 的 `FadeIn()` 无时长）。
   */
  columnLight(column: number, wallMs: number, out: ColumnLightReading): void {
    if (!this.inRange(column)) {
      out.alpha = 0
      out.scaleY = 0
      return
    }
    const alpha = this.held[column] === 1 ? 1 : Math.max(0, 1 - (wallMs - this.releasedAt[column]) / COLUMN_LIGHT_FADE_MS)
    out.alpha = alpha
    out.scaleY = alpha
  }

  private inRange(column: number): boolean {
    return Number.isInteger(column) && column >= 0 && column < this.columns
  }
}
