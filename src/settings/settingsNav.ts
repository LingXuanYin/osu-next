// 123（E-09、E-13）：设置页侧栏的「当前分区」判定与点击跳转的滚动曲线。纯函数；DOM 读数与 rAF 循环在 `SettingsScreen.svelte`。
//
// 官方出处（`pinned-b11b274d` 与 `pinned-framework-2026.629.0`，行号为这两棵树的文件行号）：
//   · `osu.Game/Graphics/Containers/SectionsContainer.cs:41-45`：`scroll_y_centre = 0.1`，是「当前分区」与「点击跳转目标」共用的基准线（可视高度的 10%）。
//   · `SectionsContainer.cs:195-198`（`getScrollTargetForDrawable`）：目标滚动量 = 分区在内容里的位置 − 可视高度 × 0.1。
//   · `SectionsContainer.cs:172-180`、`:277-291`：判定线 = 固定页头高 + 可视高度 × 0.1 + 容差（容差取「最小分区高的一半」与「可视高度 5%」的较小者）；
//     滚到顶选第一个，滚到底选最后一个，其余取顶已越过判定线的最后一个。
//   · `osu-framework/.../ScrollContainer.cs:110`：`DistanceDecayJump = 0.01`；`:555` `Current = Lerp(Target, Current, exp(-decay × elapsed))`：每毫秒按 exp(−0.01) 趋近目标，
//     走完 90% 要 ln(10) / 0.01 ≈ 230 ms。点侧栏就是一次 `ScrollTo` jump。

/** 官方 `scroll_y_centre`。 */
export const SECTION_CENTRE_RATIO = 0.1
/** 官方 `DistanceDecayJump`（每毫秒）。 */
export const SCROLL_DECAY_PER_MS = 0.01
/** 离目标小于它就直接落到目标（官方是浮点近似相等；这里是像素，半个像素肉眼看不出，也免得 rAF 空转）。 */
const SNAP_PX = 0.5

export interface SectionBox {
  readonly id: string
  /** 分区顶在滚动内容坐标系里的位置（px，滚动量为 0 时分区顶距滚动视口顶的距离）。 */
  readonly top: number
  readonly height: number
}

/** 点击侧栏：要滚到的 `scrollTop`。`fixedHeaderHeight` 是常驻在视口顶部的搜索条高度，`viewportHeight` 是滚动视口高度。 */
export function scrollTargetForSection(sectionTop: number, fixedHeaderHeight: number, viewportHeight: number, maxScroll: number): number {
  const displayable = viewportHeight - fixedHeaderHeight
  const target = sectionTop - fixedHeaderHeight - displayable * SECTION_CENTRE_RATIO
  return Math.min(Math.max(target, 0), Math.max(maxScroll, 0))
}

/** 当前滚动量下的「当前分区」。`sections` 是当前可见的分区，按页面顺序。 */
export function currentSectionId(sections: readonly SectionBox[], scrollTop: number, maxScroll: number, fixedHeaderHeight: number, viewportHeight: number): string | null {
  if (sections.length === 0) return null
  if (scrollTop <= 0) return sections[0]!.id
  if (scrollTop >= maxScroll) return sections[sections.length - 1]!.id
  const displayable = viewportHeight - fixedHeaderHeight
  const smallest = Math.min(...sections.map((s) => s.height))
  const lenience = Math.min(smallest / 2, displayable * 0.05)
  const centre = fixedHeaderHeight + displayable * SECTION_CENTRE_RATIO + lenience
  let current = sections[0]!
  for (const section of sections) {
    if (section.top - scrollTop - centre <= 0) current = section
    else break
  }
  return current.id
}

/** 点击跳转的一步：`elapsedMs` 是本帧间隔。与帧率无关（指数衰减按时间积分）。 */
export function stepScrollToward(current: number, target: number, elapsedMs: number): number {
  const next = target + (current - target) * Math.exp(-SCROLL_DECAY_PER_MS * elapsedMs)
  return Math.abs(next - target) < SNAP_PX ? target : next
}
