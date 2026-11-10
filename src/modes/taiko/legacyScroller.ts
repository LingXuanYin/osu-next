// 39j：旧版卷轴 `LegacyTaikoScroller`（门 `taiko-slider`，`TaikoLegacySkinTransformer.cs:200-204`；挂在 `DrawableTaikoRuleset.cs:61-66`）的纯逻辑：挂载条件、铺满与滚动、通过 / 失败切换。
// **不 import Pixi、不读皮肤、不读时钟**：渲染器传入故事板、帧间增量与判定序列，拿回偏移、瓦片数与两张图的透明度。
//
// 出处（pinned-b11b274d）：`osu.Game.Rulesets.Taiko/Skinning/Legacy/LegacyTaikoScroller.cs`（下称 LTS）、`osu.Game.Rulesets.Taiko/UI/DrawableTaikoRuleset.cs`（下称 DTR）。

import type { Storyboard } from '../../storyboard/types.ts'

/** 故事板里不同贴图路径的精灵达到这个数就不挂卷轴（DTR:63 `spriteElements.Count() < 10`）。 */
export const SCROLLER_MAX_STORYBOARD_SPRITES = 10

/** 每毫秒帧时间滚动的单位数（LTS:60 `Clock.ElapsedFrameTime * 0.1f`）。 */
export const SCROLLER_SPEED_PER_MS = 0.1

/** 通过 / 失败两张图的淡入淡出时长（LTS:119、:125）。 */
export const SCROLLER_FADE_MS = 200

/**
 * 非 Overlay 层里、按贴图路径去重后的精灵数（含动画元素；DTR:55-59：`Layers.Where(Name != "Overlay").SelectMany(Elements).OfType<StoryboardSprite>().DistinctBy(Path)`；
 * 官方的 `StoryboardAnimation` 是 `StoryboardSprite` 的子类，本仓的 `kind` 为 'sprite' 或 'animation'）。采样、视频不算。没有故事板为 0。
 */
export function countStoryboardSpritePaths(storyboard: Pick<Storyboard, 'layers'> | null): number {
  if (storyboard === null) return 0
  const paths = new Set<string>()
  for (const layer of storyboard.layers) {
    if (layer.name === 'Overlay') continue
    for (const element of layer.elements) {
      if (element.kind === 'sprite' || element.kind === 'animation') paths.add(element.path)
    }
  }
  return paths.size
}

/** 卷轴挂不挂：不同贴图路径数 < 10（DTR:63）。 */
export function scrollerShouldMount(spritePathCount: number): boolean {
  return spritePathCount < SCROLLER_MAX_STORYBOARD_SPRITES
}

/** 卷轴带的高：从游玩区顶边到播放场顶边再往下 1/20 播放场高（DTR:`UpdateAfterChildren`，`scroller.Height = ToLocalSpace(playfield.TopLeft + (0, height / 20)).Y`）；宽铺满游玩区。 */
export function scrollerBandHeight(playfieldTop: number, playfieldHeight: number): number {
  return playfieldTop + playfieldHeight / 20
}

/**
 * 瓦片宽 = 带高 × 贴图的宽高比（每块 `RelativeSizeAxes = Y`、`FillMode.Fit`、`AutoSizeAxes = X`，贴图按 `DrawHeight / 贴图高` 等比缩放，LTS:101-105、:133-136）。
 * 瓦片数：总宽至少是带宽的两倍（LTS:63-66），再至少 2 块（只有一块且比带宽还宽时，左缘进到带里会露出缝）。
 */
export function scrollerTileCount(tileWidth: number, bandWidth: number): number {
  if (!(tileWidth > 0)) return 0
  return Math.max(2, Math.ceil((2 * bandWidth) / tileWidth))
}

/**
 * 滚动偏移（第一块瓦片的左缘 x，像素）：每帧 `− 帧时间 × 0.1`（LTS:58-60）；滚出一端时整串平移一块补位（LTS:75-87）——这里直接归一到 `(−tileWidth, 0]`，
 * 任何时刻 `[offset, offset + 瓦片数 × tileWidth]` 都盖住 `[0, bandWidth]`、没有缝。`frameMs` 取帧稳定的游玩时钟的帧时间：暂停为 0，倍速同比，回退为负（反向滚动）。
 */
export function advanceScrollerOffset(offset: number, frameMs: number, tileWidth: number): number {
  if (!(tileWidth > 0)) return 0
  const raw = offset - frameMs * SCROLLER_SPEED_PER_MS
  const wrapped = raw % tileWidth
  return wrapped > 0 ? wrapped - tileWidth : wrapped
}

/** 一次影响连击的判定（打击音符的 Great / Ok / Miss）：时刻与是否命中。鼓卷 tick、摇铃、强击第二击等不影响连击的判定不要放进来（LTS:42-43 `AffectsCombo`）。 */
export interface ScrollerJudgement {
  readonly timeMs: number
  readonly isHit: boolean
}

/**
 * 「最近一次影响连击的判定」的累加器（渲染器每帧扫一遍物件，零分配）：时刻不晚于现在的判定里取最晚的，同刻取后来的；命中或还没有判定为通过，未命中为失败（LTS:44-46）。
 * 每帧先 `reset()`，再对每个影响连击的判定 `consider`，最后读 `passing`。
 */
export class LatestComboJudgement {
  private timeMs = Number.NEGATIVE_INFINITY
  private hit = true
  private any = false

  reset(): void {
    this.timeMs = Number.NEGATIVE_INFINITY
    this.hit = true
    this.any = false
  }

  consider(timeMs: number, isHit: boolean, nowMs: number): void {
    if (timeMs > nowMs) return
    if (!this.any || timeMs >= this.timeMs) {
      this.any = true
      this.timeMs = timeMs
      this.hit = isHit
    }
  }

  get passing(): boolean {
    return !this.any || this.hit
  }
}

/** 最近一次（时刻 ≤ 现在）影响连击的判定决定通过 / 失败（同一时刻取序列里靠后的一条）。 */
export function scrollerPassingAt(judgements: readonly ScrollerJudgement[], nowMs: number): boolean {
  const latest = new LatestComboJudgement()
  for (const j of judgements) latest.consider(j.timeMs, j.isHit, nowMs)
  return latest.passing
}

/**
 * 通过 / 失败两张图的淡入淡出状态（LTS:113-127 的 `updatePassing`）：
 *   - 通过 → 失败：失败图 200 ms 线性淡入（从当时的透明度到 1），通过图延迟 200 ms 后消失（Delay(200).FadeOut()，瞬间）；
 *   - 失败 → 通过：通过图立即显示（`Show()`，Alpha 1），失败图 200 ms 线性淡出（从当时的透明度到 0）。
 * 由渲染器每帧给出当前的 `passing` 与时刻，状态记下切换那一刻；回退到切换之前时重新按当前状态起算。
 */
export class ScrollerPassState {
  private passing = true
  private changedAtMs = Number.NEGATIVE_INFINITY
  private failAlphaAtChange = 0
  /** 切换之前通过图是否可见（失败 → 通过时立即可见，所以只有「通过 → 失败」要等 200 ms 才隐藏）。 */
  private passVisibleBeforeChange = true

  /** 当前时刻两张图的透明度；`passing` 变化时在 `timeMs` 处记一次切换。 */
  update(passing: boolean, timeMs: number): { readonly passAlpha: number; readonly failAlpha: number } {
    if (timeMs < this.changedAtMs) {
      // 回退到切换之前：丢掉这次切换，按当前状态直接给稳态。
      this.passing = passing
      this.changedAtMs = Number.NEGATIVE_INFINITY
      this.failAlphaAtChange = passing ? 0 : 1
      this.passVisibleBeforeChange = passing
    } else if (passing !== this.passing) {
      const before = this.alphasAt(timeMs)
      this.passing = passing
      this.changedAtMs = timeMs
      this.failAlphaAtChange = before.failAlpha
      this.passVisibleBeforeChange = before.passAlpha > 0
    }
    return this.alphasAt(timeMs)
  }

  private alphasAt(timeMs: number): { readonly passAlpha: number; readonly failAlpha: number } {
    const p = Math.max(0, Math.min(1, (timeMs - this.changedAtMs) / SCROLLER_FADE_MS))
    if (this.changedAtMs === Number.NEGATIVE_INFINITY) return this.passing ? { passAlpha: 1, failAlpha: 0 } : { passAlpha: 0, failAlpha: 1 }
    if (this.passing) return { passAlpha: 1, failAlpha: this.failAlphaAtChange * (1 - p) }
    return { passAlpha: this.passVisibleBeforeChange && timeMs - this.changedAtMs < SCROLLER_FADE_MS ? 1 : 0, failAlpha: this.failAlphaAtChange + (1 - this.failAlphaAtChange) * p }
  }
}
