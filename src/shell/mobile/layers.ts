// #192 全站层级（z-index）约定。新代码的层级值只从这里取：脚本读 `LAYER`，样式读同名 CSS 变量（`LAYER_CSS_VAR`，声明在 `src/app.css` 的 `:root`）。
// 两边的数值由 `layers.test.mts` 核对一致。既有组件的字面量 z-index 不在这里重排：各自只在需要时改成引用这张表。
//
// 带的划分（数值越大越靠上）：
//   ≤ 41      屏内内容，包括屏内的面板与选歌页自己的层
//   44        横竖屏提示条（`ModeFitBanner.svelte`）
//   45        屏幕压暗层（`ScreenDim.svelte`）
//   46–58     盖在屏上的浮层：全屏面板、Bottom Sheet。必须高于 44，浮层开着时提示条不能浮在它上面。
//             既有成员：背景挡板 46、设置抽屉 47、找谱与首次向导 48、工具栏 50/51、点唱机与登录 55。
//   60–64     通知：现有托盘 60，手机顶部单条横幅放这一带
//   ≥ 75      弹出菜单、tooltip、下拉、确认框（现状 75–100）

export const LAYER = {
  /** 屏内内容的上限：屏幕自己的面板、选歌页的浮起层都不高于它。 */
  screenTop: 41,
  /** 横竖屏提示条（`ModeFitBanner.svelte`），不改。 */
  modeFitBanner: 44,
  /** 屏幕压暗层（`ScreenDim.svelte`），不改。 */
  screenDim: 45,
  /** 手机上的全屏面板：竖屏设置、找谱、Mods 等铺满视口的浮层。与找谱、首次向导的现值相同。 */
  panel: 48,
  /** Bottom Sheet（`BottomSheet.svelte`）：漫游抽屉、选歌筛选等从底部升起的抽屉。高于工具栏（50/51），遮罩盖住整个视口。 */
  sheet: 52,
  /** 手机顶部单条通知横幅。现有通知托盘是 60。 */
  toast: 62,
  /** 弹出菜单、tooltip、下拉、确认框这一带的下限（现状最低的弹层是 75）。 */
  popup: 75,
} as const

export type LayerName = keyof typeof LAYER

/** 每个层级对应的 CSS 变量名。样式里写 `z-index: var(--layer-sheet)`。 */
export const LAYER_CSS_VAR: { readonly [K in LayerName]: string } = {
  screenTop: '--layer-screen-top',
  modeFitBanner: '--layer-mode-fit-banner',
  screenDim: '--layer-screen-dim',
  panel: '--layer-panel',
  sheet: '--layer-sheet',
  toast: '--layer-toast',
  popup: '--layer-popup',
}

/** 浮层带（全屏面板与 Bottom Sheet 落在这里）。 */
export const OVERLAY_BAND = { min: 46, max: 58 } as const

/** 通知带。 */
export const TOAST_BAND = { min: 60, max: 64 } as const
