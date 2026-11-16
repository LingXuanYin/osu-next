// 117（A-01）：主菜单屏的长度单位（px / 官方屏幕单位）。
//
// 官方主菜单是屏幕栈里的一屏：`ScreenOffsetContainer`（顶部让出工具栏，`OsuGame.cs:1103-1106`、`:1722`）里的
// `ScalingContainer(ScalingMode.ExcludeOverlays)`（`:1108`），按 `ScalingContainerTargetDrawSize = 1024×768`（`:940`）等比缩放。
// logo、按钮行、搁板、侧翼闪光、跑马灯、喷泉、提示条都在这一屏里，所以都按这一个单位缩放。
// 这就是 `screenUnits.ts` 的屏幕层单位 `u`（工具栏显示时）；CSS 里同一个数是 `:root` 上的 `--u`（`main.ts` 写、随 resize 重写）。
// 主菜单按「工具栏全显」排（单位 `u`）；工具栏收起（Initial 态）或滑动中，屏幕舞台的变换把整屏缩放到官方此刻的单位（131，`App.svelte` 的 `.screen-fit`）。
//
// 脚本里要用数值的地方（logo 直径、按钮宽度的补间与门槛、喷泉粒子）读 `menuUnit()`：按 resize 缓存，不在每帧读 `innerWidth`（那会强制布局）。

import { liveScreenLayerUnit, screenUnits } from '../../design/screenUnits.ts'

let cached: number | null = null
let viewport: { w: number; h: number } | null = null
let installed = false

/** 此刻的主菜单单位（px / 官方屏幕单位）。没有 `window` 时（单测）是 1。 */
export function menuUnit(): number {
  if (typeof window === 'undefined') return 1
  if (!installed) {
    installed = true
    window.addEventListener('resize', () => {
      cached = null
      viewport = null
    })
  }
  if (cached === null) cached = screenUnits(window.innerWidth, window.innerHeight).u
  return cached
}

/**
 * 131：此刻屏上一个主菜单单位的 px（= 官方此刻的屏幕层单位）：工具栏收起时等于 s1，全显时等于 `menuUnit()`，滑动中连续变
 * （`screenUnits.ts` 的 `liveScreenLayerUnit`，比例由 `App.svelte` 逐帧写）。
 * 主菜单屏里的排版用 `menuUnit()` / `var(--u)`：舞台的变换把它们整体缩放到此刻的单位。舞台外按视口坐标画的东西（共享 logo 的直径）
 * 与不进舞台映射的片头用这一个。没有 `window` 时（单测）是 1。
 */
export function liveMenuUnit(): number {
  if (typeof window === 'undefined') return 1
  menuUnit() // 装 resize 监听
  viewport ??= { w: window.innerWidth, h: window.innerHeight }
  return liveScreenLayerUnit(viewport.w, viewport.h)
}
