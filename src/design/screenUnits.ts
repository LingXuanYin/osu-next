// 两个全局缩放单位（46c 段 A）：`--s1`（外层 `ScalingContainer(Everything)`）与 `--u`（屏幕层 `ScalingContainer(ExcludeOverlays)`，
// 扣掉工具栏之后再保持 1024×768）。推导与官方出处见 `songSelectLayout.ts` 头注释；这里是这个公式唯一的一份：
// `songSelectMetrics` 调它，官方链逐步复现（`officialChain`）是单测的 oracle。
//
// 三个常量定义在这里而不是 `songSelectLayout.ts`：那边要 import 本文件，反过来 import 会循环。那边重新导出，导出名不变。

/** `OsuGame.ScalingContainerTargetDrawSize`（`osu.Game/OsuGame.cs:940`）。 */
export const TARGET_DRAW_WIDTH = 1024
export const TARGET_DRAW_HEIGHT = 768
/** 工具栏高（外层单位）：`Toolbar.cs:26`；选歌页工具栏显示（`OsuScreen.cs:46` `HideOverlaysOnEnter = false`、
 *  `OsuGame.cs:1812-1815` `Toolbar.Show()`），`OsuGame.cs:183` `toolbarOffset = Position.Y(0) + DrawHeight(40)`。 */
export const OFFICIAL_TOOLBAR_UNITS = 40

/** 一对全局单位（px / 单位）。 */
export interface ScreenUnits {
  /** 外层单位：min(W/1024, H/768) */
  s1: number
  /** 屏幕层单位：min(W/1024, (H − 40·s1)/768) */
  u: number
}

/** 两个全局单位（纯函数）。 */
export function screenUnits(viewportW: number, viewportH: number): ScreenUnits {
  const s1 = Math.min(viewportW / TARGET_DRAW_WIDTH, viewportH / TARGET_DRAW_HEIGHT)
  const u = Math.min(viewportW / TARGET_DRAW_WIDTH, (viewportH - OFFICIAL_TOOLBAR_UNITS * s1) / TARGET_DRAW_HEIGHT)
  return { s1, u }
}

/** 写到 `:root` 的两个自定义属性；格式同 `songSelectCssVars`（`<数>px`）。 */
export function screenUnitCssVars(viewportW: number, viewportH: number): { '--s1': string; '--u': string } {
  const { s1, u } = screenUnits(viewportW, viewportH)
  return { '--s1': `${s1}px`, '--u': `${u}px` }
}
