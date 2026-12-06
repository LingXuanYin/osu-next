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

/**
 * #159：手机视口的判据——短边小于这么多 CSS px（390×844、412×915 竖屏与 844×390 横屏都在内；平板与桌面窗口的短边在 600 以上）。
 * 只看视口尺寸、不看输入方式：同一个视口无论用手指还是鼠标，排版都一样；桌面上常见的窗口（1280×720 起）不会落进来。
 */
export const PHONE_SHORT_SIDE_MAX_PX = 500

/** #159：视口是不是手机尺寸（短边 < `PHONE_SHORT_SIDE_MAX_PX`）。 */
export function isPhoneViewport(viewportW: number, viewportH: number): boolean {
  return Math.min(viewportW, viewportH) < PHONE_SHORT_SIDE_MAX_PX
}

/** 缩放容器的目标尺寸（单位）。 */
export interface TargetDrawSize {
  w: number
  h: number
}

/**
 * 两层 `ScalingContainer` 的目标尺寸（`OsuGame.ScalingContainerTargetDrawSize`）。
 * - 桌面：1024×768（`OsuGame.cs:947`）。
 * - #159 手机横屏：官方移动端的写法 `new Vector2(1024, 1024 * DrawHeight / DrawWidth)`（`OsuGameAndroid.cs:32`、`OsuGameIOS.cs:29`）：宽恒为 1024 单位，单位 = W/1024。
 * - #159 手机竖屏：官方手机只许横屏（`OsuGameActivity.cs:107` 非平板 `SensorLandscape`），没有对应物。取横屏那条规则转 90°：**长边**恒为 1024 单位，
 *   同一台手机竖着、横着拿，一个单位的物理大小相同（390×844 两个方向都是 844/1024 ≈ 0.824 px）。排版区是 473×1024 单位那样的窄高条，各屏按它另排竖屏版式。
 */
export function targetDrawSize(viewportW: number, viewportH: number): TargetDrawSize {
  if (!isPhoneViewport(viewportW, viewportH)) return { w: TARGET_DRAW_WIDTH, h: TARGET_DRAW_HEIGHT }
  const long = Math.max(viewportW, viewportH)
  return { w: (TARGET_DRAW_WIDTH * viewportW) / long, h: (TARGET_DRAW_WIDTH * viewportH) / long }
}

/**
 * 屏幕层在工具栏让出 `toolbarPx` 之后的单位：屏幕层在 W × (H − T) 里按目标尺寸等比缩放（DrawSizePreservingFill 取 min）。
 * 桌面就是 min(W/1024, (H − T)/768)，与 #159 之前逐字相同。过渡屏（`PlayerLoader.svelte`）按工具栏此刻的高也用它，不另抄公式。
 */
export function screenLayerUnit(viewportW: number, viewportH: number, toolbarPx: number): number {
  if (!isPhoneViewport(viewportW, viewportH)) return Math.min(viewportW / TARGET_DRAW_WIDTH, (viewportH - toolbarPx) / TARGET_DRAW_HEIGHT)
  const t = targetDrawSize(viewportW, viewportH)
  return Math.min(viewportW / t.w, (viewportH - toolbarPx) / t.h)
}

/**
 * #159：铺在某块区域里的缩放容器（官方 `DrawSizePreservingFillContainer`）一个单位的像素：容器尺寸按此刻视口的目标尺寸等比缩放。
 * 桌面视口就是 min(容器宽 / 1024, 容器高 / 768)，与视差（`screens/background/parallax.ts`）原来那份逐字相同；手机视口换成按长边 1024 单位的目标。
 */
export function containerUnit(containerW: number, containerH: number, viewportW: number, viewportH: number): number {
  if (!isPhoneViewport(viewportW, viewportH)) return Math.min(containerW / TARGET_DRAW_WIDTH, containerH / TARGET_DRAW_HEIGHT)
  const t = targetDrawSize(viewportW, viewportH)
  return Math.min(containerW / t.w, containerH / t.h)
}

/** 两个全局单位（纯函数）。 */
export function screenUnits(viewportW: number, viewportH: number): ScreenUnits {
  if (isPhoneViewport(viewportW, viewportH)) {
    const t = targetDrawSize(viewportW, viewportH)
    const s1 = Math.min(viewportW / t.w, viewportH / t.h)
    return { s1, u: screenLayerUnit(viewportW, viewportH, OFFICIAL_TOOLBAR_UNITS * s1) }
  }
  const s1 = Math.min(viewportW / TARGET_DRAW_WIDTH, viewportH / TARGET_DRAW_HEIGHT)
  const u = Math.min(viewportW / TARGET_DRAW_WIDTH, (viewportH - OFFICIAL_TOOLBAR_UNITS * s1) / TARGET_DRAW_HEIGHT)
  return { s1, u }
}

/**
 * 131：屏幕舞台跟着工具栏实时偏移时的排版盒与变换（纯函数）。
 *
 * 官方：`ScreenOffsetContainer.Padding.Top = toolbarOffset`（`OsuGame.cs:1722`，`toolbarOffset = Toolbar.Position.Y + DrawHeight`，`:183`），
 * 屏幕层 `ScalingContainer(ExcludeOverlays)` 在剩下的 W × (H − T) 里按 1024×768 等比缩放（`ScalingContainer.cs:86`、`:117-124`）。
 * 工具栏滑入滑出的 500 ms 里 T 连续变，屏幕层的单位与区域跟着连续变。
 *
 * 本仓舞台里的屏按「工具栏全显」排：单位 `--u`（= `screenUnits().u`），顶部自己让出 40·s1（`--toolbar-height`）。这里给出一个排版盒
 * （宽 `width`、高 `height`，CSS px）与变换 `translate(0, translateY) scale(scale)`（原点左上），把这套排版映射到官方此刻的区域上：
 *   - 区域顶（排版 y = 40·s1）落在屏上 y = T，底（排版 y = height）落在 H，右缘（排版 x = width）落在 W；
 *   - 屏上一个单位 = u × scale = `unit` = min(W/1024, (H − T)/768)。
 * 只用一个变换、不逐帧改 `:root` 的 `--u`（那会让整页逐帧重算样式）。工具栏全显（T = 40·s1）时是恒等：scale 1、translateY 0、盒即视口。
 * 高度受限（常见的宽屏）时排版高恒为 H、只有宽在变；宽度受限（W/H < 1024/808）时 scale 恒为 1、只有高在变。
 *
 * `toolbarPx`：工具栏此刻占的高度（外层 px），夹在 [0, 40·s1]。
 */
export function stageFit(viewportW: number, viewportH: number, toolbarPx: number): StageFit {
  const { s1, u } = screenUnits(viewportW, viewportH)
  const full = OFFICIAL_TOOLBAR_UNITS * s1
  const t = Math.min(Math.max(toolbarPx, 0), full)
  const unit = screenLayerUnit(viewportW, viewportH, t)
  const scale = unit / u
  return { scale, translateY: t - full * scale, width: viewportW / scale, height: full + (viewportH - t) / scale, unit }
}

export interface StageFit {
  /** 排版 px → 屏上 px 的等比缩放 */
  scale: number
  /** 原点左上、先缩放后平移的竖直位移（屏上 px） */
  translateY: number
  /** 排版盒的宽、高（排版 px） */
  width: number
  height: number
  /** 屏上一个屏幕单位的 px（官方此刻的屏幕层单位） */
  unit: number
}

// ---- 131：工具栏此刻显示的比例（0 = 收起，1 = 全显），由 `App.svelte` 每帧写（与工具栏的 500 ms OutQuint 同起同走） ----
let shownFraction = 0
const shownFractionListeners = new Set<(f: number) => void>()

/** `App.svelte` 写：工具栏此刻显示的比例。变了就同步通知订阅者（与写入同一个 rAF 回调，订阅者这一帧就能跟上）。 */
export function setToolbarShownFraction(f: number): void {
  const next = Math.min(Math.max(f, 0), 1)
  if (next === shownFraction) return
  shownFraction = next
  for (const listener of shownFractionListeners) listener(next)
}

/** 151：订阅工具栏显示比例的变化（不在舞台映射里、要自己换单位的屏用，如过渡屏）。返回退订函数。 */
export function subscribeToolbarShownFraction(listener: (f: number) => void): () => void {
  shownFractionListeners.add(listener)
  return () => shownFractionListeners.delete(listener)
}

/** 工具栏此刻显示的比例（启动时工具栏收起：0）。 */
export function toolbarShownFraction(): number {
  return shownFraction
}

/** 此刻的屏幕层单位（px / 官方屏幕单位）：工具栏收起时等于 s1，全显时等于 u，滑动中连续变。舞台外的元素（共享 logo）要按它画到屏上。 */
export function liveScreenLayerUnit(viewportW: number, viewportH: number): number {
  return stageFit(viewportW, viewportH, shownFraction * OFFICIAL_TOOLBAR_UNITS * screenUnits(viewportW, viewportH).s1).unit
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
