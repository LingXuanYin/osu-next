// 117（A-01）：主菜单屏的长度单位（px / 官方屏幕单位）。
//
// 官方主菜单是屏幕栈里的一屏：`ScreenOffsetContainer`（顶部让出工具栏，`OsuGame.cs:1103-1106`、`:1722`）里的
// `ScalingContainer(ScalingMode.ExcludeOverlays)`（`:1108`），按 `ScalingContainerTargetDrawSize = 1024×768`（`:940`）等比缩放。
// logo、按钮行、搁板、侧翼闪光、跑马灯、喷泉、提示条都在这一屏里，所以都按这一个单位缩放。
// 这就是 `screenUnits.ts` 的屏幕层单位 `u`（工具栏显示时）；CSS 里同一个数是 `:root` 上的 `--u`（`main.ts` 写、随 resize 重写）。
// 本仓主菜单上工具栏常驻（A-03 归别的票），所以取 `u`；官方 Initial 态工具栏收起时屏幕层单位等于 `s1`，那一条要等 A-03 落地再跟。
//
// 脚本里要用数值的地方（logo 直径、按钮宽度的补间与门槛、喷泉粒子）读 `menuUnit()`：按 resize 缓存，不在每帧读 `innerWidth`（那会强制布局）。

import { screenUnits } from '../../design/screenUnits.ts'

let cached: number | null = null
let installed = false

/** 此刻的主菜单单位（px / 官方屏幕单位）。没有 `window` 时（单测）是 1。 */
export function menuUnit(): number {
  if (typeof window === 'undefined') return 1
  if (!installed) {
    installed = true
    window.addEventListener('resize', () => {
      cached = null
    })
  }
  if (cached === null) cached = screenUnits(window.innerWidth, window.innerHeight).u
  return cached
}
