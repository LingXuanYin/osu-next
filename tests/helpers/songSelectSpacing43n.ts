// 43n：官方面板间距的独立实现，给各份选歌页 spec 算「内容坐标」与「相邻面板的间隙」用。
// 官方 `BeatmapCarousel.GetSpacingBetweenPanels(top, bottom)`（`osu.Game/Screens/Select/BeatmapCarousel.cs:66-93`，`SPACING = 3` 在 `:53`）；
// 间距进内容坐标，`Carousel.cs` 的 `updateYPositions` 把它加在相邻可见项之间（负数 = 重叠）。
// 与产品的 `songSelectLayout.ts` 互不 import：期望值由这里按官方重算。
import type { Page } from '@playwright/test'

export type PanelKind = 'group' | 'set' | 'beatmap' | 'standalone'

/** `expanded`：集合面板 / 分组标题展开（`CarouselItem.IsExpanded`）；`selected`：难度面板是当前选中项（DOM 上带 `active`）。 */
export interface PanelInfo {
  kind: PanelKind
  expanded: boolean
  selected: boolean
}

/** 相邻两个可见面板之间的间距（单位）。`setsTogether`：难度按谱面集聚在一起（官方 `BeatmapSetsGroupedTogether`；排序为「按星级」时为假，每个难度各自成一行）。 */
export function officialSpacingUnits(top: PanelInfo, bottom: PanelInfo, setsTogether: boolean): number {
  if ((top.kind === 'group') !== (bottom.kind === 'group')) return 6
  const isDiff = (k: PanelKind) => k === 'beatmap' || k === 'standalone'
  if (setsTogether) {
    if (bottom.kind === 'set' && bottom.expanded) return 6
    if (isDiff(top.kind) && bottom.kind === 'set') return 6
    if (isDiff(top.kind) || isDiff(bottom.kind)) return 3
  } else if (top.selected || bottom.selected) {
    return 6
  }
  return -3
}

/** 一列面板各自「上方的间距」（单位）：第 0 项没有。 */
export function officialGapsUnits(items: readonly PanelInfo[], setsTogether: boolean): number[] {
  return items.map((item, i) => (i === 0 ? 0 : officialSpacingUnits(items[i - 1]!, item, setsTogether)))
}

/** 间距之和（单位）。 */
export function officialGapSumUnits(items: readonly PanelInfo[], setsTogether: boolean): number {
  return officialGapsUnits(items, setsTogether).reduce((a, b) => a + b, 0)
}

/** 全部集合面板一字排开（只有 `expandedIndex` 那一个展开，后面跟它的 `diffCount` 个集内难度面板）的面板信息，只为算间距之和。 */
export function setsWithOneExpanded(setCount: number, expandedIndex: number, diffCount: number): PanelInfo[] {
  const out: PanelInfo[] = []
  for (let i = 0; i < setCount; i++) {
    out.push({ kind: 'set', expanded: i === expandedIndex, selected: false })
    if (i === expandedIndex) for (let k = 0; k < diffCount; k++) out.push({ kind: 'beatmap', expanded: false, selected: k === 0 })
  }
  return out
}

/**
 * 等挂载的面板都停在目标位置：每块面板的 `transform` 纵向分量（位置阻尼的剩余距离，`Carousel.cs:996-997`）为 0，且连续 3 帧不变。
 * 布局变化（选中 / 展开 / 视口）之后面板用约 500 ms 滑到新位置；这之前量 `getBoundingClientRect()` 量到的是滑动途中的位置。
 */
export async function panelsAtRest(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const started = performance.now()
        let still = 0
        const step = () => {
          const list = document.querySelector('[data-testid="beatmap-sets"]')
          const rest = !!list && [...list.querySelectorAll<HTMLElement>('[data-panel-kind]')].every((el) => Math.abs(new DOMMatrix(getComputedStyle(el).transform).f) < 0.01)
          still = rest ? still + 1 : 0
          if (still >= 3) resolve()
          else if (performance.now() - started > 15_000) reject(new Error('面板 15 s 内没有停在目标位置'))
          else requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
  )
}
