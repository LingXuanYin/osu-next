// 选歌页列表加载层（官方 `BeatmapCarousel.Filter` 里的 `LoadingLayer`，`osu.Game/Screens/Select/BeatmapCarousel.cs:774-803`，`pinned-b11b274d`）。
//
// 官方的生命周期，从入口读到底（同一条路径上的全部调用）：
//   1. 入口 `SongSelect.criteriaChanged`（`SongSelect.cs:391` 订阅 `FilterControl.CriteriaChanged`；`:874-885`）：
//      先取消上一次待决的筛选；`isFirstFilter = filterDebounce == null`；`isSelectionValid = checkBeatmapValidForSelection(Beatmap.Value.BeatmapInfo)`
//      （`:642-657`：当前全局谱面在不在当前 ruleset 下可玩、没被隐藏、有所属谱面集、没被删——**没选过谱面时全局谱面是占位的 dummy，没有所属集，故为假**）；
//      然后 `carousel.Filter(criteria, showLoadingImmediately: !isSelectionValid)`，延迟 `isFirstFilter || !isSelectionValid ? 0 : 250`（`:870` `filter_delay`）。
//   2. `BeatmapCarousel.Filter`（`:780-803`）：`loadingDebounce ??= Scheduler.AddDelayed(show, showLoadingImmediately ? 0 : 250)`。
//      `??=`：已经有一个待决的显示计划时**不**重排、也不改它的延迟（`:786`）。`show`：层已经可见就什么都不做；否则
//      `Scroll.FadeColour(Gray(0.5), 1000, OutQuint)`（列表压暗）+ `loading.Show()`（`:788-792`）。
//   3. `FilterAsync(...)` 异步筛完 → `Schedule(...)`（`:795-802`）：取消待决的显示计划并置空，`Scroll.FadeColour(Gray(1), 500, OutQuint)`
//      （列表恢复），`loading.Hide()`。**每一次筛选完成都走这一段**，不管层有没有出现过：所以筛得快（< 250 ms）的时候层一次都不出现。
//   4. 层本身 `LoadingLayer`（`BeatmapCarousel.cs:116` `new LoadingLayer()`，`dimBackground` 缺省假）：盖满轮播区，吞掉定位输入但放行滚轮与触摸
//      （`LoadingLayer.cs:63-81`），盒子边长 `clamp(min(宽, 高) × 0.25, 20, 80)`（`:87`）；盒子与出现 / 消失是共享的 `LoadingSpinner`
//      （`src/shell/LoadingSpinner.svelte`，16b S2）。列表压暗是 `Scroll` 自己的 `FadeColour`，不是层里的黑底。
//
// 压暗与恢复都是**颜色补间**，从各自开始那一刻的当前颜色起步（`listDimBrightnessAt`）。
//
// 本仓的对应（只有一件事是异步的）：官方的 `FilterAsync` 是 Realm 的谱面集快照 + 筛选管线；本仓的筛选 / 排序 / 分组都是同步的 `$derived`，
// 没有延迟可言。**会让列表读不出来的异步操作只有一个：进入选歌页时读谱面库**（`SongSelect.svelte` 的 `refresh()`：自愈 `reconcileLibrary` + IndexedDB 读取，
// `loading` 状态）。后续的导入、删除也会 `refresh()`，但官方对应的是谱面集快照的增量更新，不经 `Filter`，不显示加载层（导入有自己的进度通知）。
// 所以：
//   - 入口 = 选歌页挂载时 `loading` 为真；
//   - `isSelectionValid` = 有没有可恢复的上一次选中（`initialSelection`，`App.svelte` 记的「刚打的那个难度」）：首次进入没有 ⇒ 立即显示（延迟 0），
//     从游玩回来有 ⇒ 250 ms 之后仍没读完才显示；
//   - 读完 ⇒ 第 3 步那一段。

import { applyEasing } from '../storyboard/easing.ts'
import { EASING_OUT_QUINT } from '../engine/backdrop/dimTransition.ts'

/** `BeatmapCarousel.cs:793`、`SongSelect.cs:870`：显示加载层前的等待。 */
export const LOADING_LAYER_DEBOUNCE_MS = 250
/** `BeatmapCarousel.cs:791`：层出现时列表压暗到 `OsuColour.Gray(0.5f)`。 */
export const LIST_DIM_BRIGHTNESS = 0.5
/** `BeatmapCarousel.cs:791`：压暗用 1000 ms OutQuint。 */
export const LIST_DIM_IN_MS = 1000
/** `BeatmapCarousel.cs:800`：恢复用 500 ms OutQuint。 */
export const LIST_DIM_OUT_MS = 500

/**
 * 层出现了 `elapsedMs` 之后，列表此刻被压暗到的亮度：`Scroll.FadeColour(Gray(0.5), 1000, OutQuint)`（`BeatmapCarousel.cs:791`）是**颜色**补间，
 * 亮度 = 1 + (0.5 − 1) × OutQuint(t)。读完时恢复补间（`:800`）从**当前**颜色起步，不是从 0.5 起步——所以加载只花了几十毫秒的时候，
 * 列表几乎是全亮的，恢复补间也几乎看不出来；若从固定的 0.5 起步，每次进选歌页都会先闪成半暗再淡回来。
 */
export function listDimBrightnessAt(elapsedMs: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / LIST_DIM_IN_MS))
  return 1 + (LIST_DIM_BRIGHTNESS - 1) * applyEasing(EASING_OUT_QUINT, t)
}

/** 第 1–2 步：显示加载层前要等多久。`selectionValid` 为假（没有可恢复的选中）= 立即（延迟 0）。 */
export function loadingLayerDelayMs(selectionValid: boolean): number {
  return selectionValid ? LOADING_LAYER_DEBOUNCE_MS : 0
}

export interface ListLoadingGateOptions {
  readonly schedule: (callback: () => void, delayMs: number) => unknown
  readonly cancelScheduled: (handle: unknown) => void
  /** 层出现（同时列表压暗）。 */
  readonly onShow: () => void
  /** 层消失（同时列表恢复）。`wasShown`：这次加载期间层有没有出现过；`shownForMs`：层可见了多久（没出现过 = 0），恢复补间据此从当前亮度起步。 */
  readonly onHide: (wasShown: boolean, shownForMs: number) => void
  /** 时钟（毫秒）。缺省 `performance.now()`；单测注入。 */
  readonly now?: () => number
}

/**
 * 官方 `loadingDebounce` + `loading.State` 的状态机（第 2、3 步）。`begin()` 对应 `Filter`，`finish()` 对应筛选完成后的那段 `Schedule`。
 */
export class ListLoadingGate {
  private pending: unknown | null = null
  private visible = false
  private shownAt = 0

  private readonly options: ListLoadingGateOptions

  // 不用构造函数参数属性：`erasableSyntaxOnly` 与 `node --test` 的类型擦除都不认它。
  constructor(options: ListLoadingGateOptions) {
    this.options = options
  }

  /** 层此刻是否可见（官方 `loading.State.Value == Visible`）。 */
  get shown(): boolean {
    return this.visible
  }

  /** 是否有待决的显示计划（官方 `loadingDebounce != null`）。 */
  get isPending(): boolean {
    return this.pending !== null
  }

  /** 官方 `Filter(criteria, showLoadingImmediately)`：`??=`——已有待决计划就不动它。 */
  begin(showImmediately: boolean): void {
    if (this.pending !== null) return
    this.pending = this.options.schedule(() => {
      if (this.visible) return
      this.visible = true
      this.shownAt = this.nowMs()
      this.options.onShow()
    }, loadingLayerDelayMs(!showImmediately))
  }

  /** 官方筛选完成后的 `Schedule`：取消待决计划并置空，层隐藏、列表恢复。每次加载完成都调用，层没出现过也调用。 */
  finish(): void {
    if (this.pending !== null) this.options.cancelScheduled(this.pending)
    this.pending = null
    const wasShown = this.visible
    const shownForMs = wasShown ? Math.max(0, this.nowMs() - this.shownAt) : 0
    this.visible = false
    this.options.onHide(wasShown, shownForMs)
  }

  private nowMs(): number {
    return this.options.now ? this.options.now() : performance.now()
  }

  /** 组件卸载：只取消待决的计划，不触发 `onHide`（没有组件可更新了）。 */
  dispose(): void {
    if (this.pending !== null) this.options.cancelScheduled(this.pending)
    this.pending = null
    this.visible = false
  }
}
