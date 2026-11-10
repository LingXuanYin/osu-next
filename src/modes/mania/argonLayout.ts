// mania Argon 键区、判定条、爆点的纵向位置（纯函数，不 import Pixi；坐标是逻辑单位，y 向下）。
//
// 官方依据（pinned-b11b274d，R/Skinning/Argon/；推导见 20j 第一阶段笔记 notes-01b 第 12.6 节）：
//   - 键区 `ArgonKeyArea.cs:51-57`：贴内容框的外边（Down 是底、Up 是顶），高 `Stage.HIT_TARGET_POSITION + CORNER_RADIUS × 2` = 110 + 6.8；Up 时整体上下翻（`:170-174`）。
//   - 灰线 `:72-81`：高 6.8，在键区的内侧端；它的外缘就是判定线。
//   - 上图标 `:126-135`：中心离键区内侧端 30（Y = −icon_vertical_offset = 30）；下图标 `:90-97`：中心离内容框的外边 30（Y = icon_vertical_offset = −30，锚在键区的外边）。
//   - 判定条 `ArgonHitTarget.cs:21-25`：高 42 × 0.82 = 34.44，外缘贴判定线、向内伸。
//   - 爆点 `ArgonHitExplosion.cs:33-36`：盒高 42，外缘贴判定线；largeFaint 高 34.44，同样贴判定线（`:81-91`，Y = ∓ 21 把它推到盒的判定线一侧）。
// 「内侧」= 朝舞台中央；「外边」= 内容框贴判定区的那一边（Down 是底边、Up 是顶边）。

import type { ScrollDirection } from './scrollDirection.ts'
import { ARGON_NOTE_ACCENT_RATIO, ARGON_NOTE_HEIGHT } from './argonStage.ts'

/** 圆角（`ArgonNotePiece.cs:23`）。 */
export const ARGON_CORNER_RADIUS = 3.4
/** 键区高（`ArgonKeyArea.cs:57`）。 */
export const ARGON_KEY_AREA_HEIGHT = 110 + ARGON_CORNER_RADIUS * 2
/** 灰线高（`:78` 的 `CORNER_RADIUS × 2`）。 */
export const ARGON_KEY_LINE_HEIGHT = ARGON_CORNER_RADIUS * 2
/** 图标离边的距离（`:49` 的 `icon_vertical_offset = −30`）。 */
export const ARGON_ICON_OFFSET = 30

export interface YSpan {
  readonly top: number
  readonly bottom: number
}

export interface ArgonKeyAreaLayout {
  readonly keyBox: YSpan
  readonly line: YSpan
  readonly topIconCentreY: number
  readonly bottomIconCentreY: number
  readonly hitTarget: YSpan
  readonly explosion: YSpan
  readonly explosionFaint: YSpan
  /** Down 为 1，Up 为 −1：部件竖直缩放的符号（Up 时整体上下翻）。 */
  readonly flip: 1 | -1
}

export function argonKeyAreaLayout(args: { direction: ScrollDirection; stageTop: number; stageBottom: number; hitPosition: number }): ArgonKeyAreaLayout {
  const down = args.direction === 'down'
  const edge = down ? args.stageBottom : args.stageTop
  const inward = down ? -1 : 1
  /** 距外边 `u`（朝内为正）的 y。 */
  const at = (u: number): number => edge + inward * u
  /** 两个 u 围成的 y 区间。 */
  const span = (u0: number, u1: number): YSpan => {
    const a = at(u0)
    const b = at(u1)
    return a <= b ? { top: a, bottom: b } : { top: b, bottom: a }
  }
  const hit = args.hitPosition
  const faint = ARGON_NOTE_HEIGHT * ARGON_NOTE_ACCENT_RATIO
  return {
    keyBox: span(0, ARGON_KEY_AREA_HEIGHT),
    line: span(hit, hit + ARGON_KEY_LINE_HEIGHT),
    topIconCentreY: at(ARGON_KEY_AREA_HEIGHT - ARGON_ICON_OFFSET),
    bottomIconCentreY: at(ARGON_ICON_OFFSET),
    hitTarget: span(hit, hit + faint),
    explosion: span(hit, hit + ARGON_NOTE_HEIGHT),
    explosionFaint: span(hit, hit + faint),
    flip: down ? 1 : -1,
  }
}
