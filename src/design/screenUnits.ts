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

/**
 * 全局写入方（46c 段 B，`main.ts` 在挂载之前装一次）：装上时把 `--s1`、`--u` 写到 `style`（`document.documentElement.style`）上，
 * 之后每次窗口 `resize` 按新的内宽 / 内高重写。输入与选歌页的 `songSelectMetrics` 相同（`innerWidth` / `innerHeight`），所以同一视口下
 * `--u` 与选歌页的 `--ss-u` 逐位相同。
 *
 * `--u` 是工具栏显示时的屏幕层单位；工具栏隐藏的屏（游玩期间的暂停层、失败层、跳过按钮，经重开回到的过渡屏）用 `--s1`，
 * 因为官方屏幕层扣掉的 `toolbarOffset` 跟着工具栏的实际位置走（`OsuGame.cs:183`、`:1722`），隐藏时为 0，屏幕层单位等于外层单位。
 * resize 不做节流：只写两个自定义属性，样式重算本来就合并到下一帧。
 */
export function installScreenUnitWriter(
  win: { readonly innerWidth: number; readonly innerHeight: number; addEventListener(type: 'resize', listener: () => void): void },
  style: { setProperty(name: string, value: string): void },
): void {
  const write = (): void => {
    for (const [name, value] of Object.entries(screenUnitCssVars(win.innerWidth, win.innerHeight))) style.setProperty(name, value)
  }
  write()
  win.addEventListener('resize', write)
}
