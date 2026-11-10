// 过渡屏的星级：官方 `BeatmapMetadataDisplay` 向 `BeatmapDifficultyCache` 要一个 bindable（`BeatmapMetadataDisplay.cs:241` `GetBindableDifficulty`），
// 本屏对应的是「库里存下的无 mod 值当初值 → 跟随 mods 的值覆盖它」。纯逻辑，不碰 DOM，`PlayerLoader.svelte` 只负责接线。
//
// 官方出处（`pinned-b11b274d`）：
//   - 初值：`BeatmapDifficultyCache.cs:132-138` `Value = new StarDifficulty(beatmapInfo.StarRating, 0)`——**库里存的无 mod 星级当近似初值，不是 0**；
//   - 更新：`:260-290` `updateBindable`——向缓存要 `(谱面, ruleset, 当前 mods)` 的值，算出来（或命中缓存）才覆盖；
//     取消的结果不覆盖（`:270`），算失败（`null`）保留原值（`:274-275`）；
//   - 缓存：全局唯一一份，键含 mods（`OsuGameBase.cs:323`、`BeatmapDifficultyCache.cs:371-383`）。本屏接 `src/shell/beatmapDifficultyCache.ts` 的那一份，
//     所以选歌页刚算过的 `(难度, mods)` 在这里是缓存命中，不再进计算器。
// 命中时官方也是「先有初值、下一帧（`Schedule`，`:268`）才被缓存值覆盖」；本屏命中时同步覆盖——初值只在**未命中**的那段时间里看得见，
// 而胶囊 300 ms InQuint 淡入（`BeatmapMetadataDisplay.cs:257`）的第一帧 alpha 约 0（`(16/300)^5`），官方那一帧也看不见，所以观感相同。

import type { Beatmap, RulesetId } from '../../beatmap/types.ts'
import { StarRatingCache, StarRatingFollower } from '../songSelectStarRating.ts'
import type { SelectedModSettings } from '../../mods/modSettings.ts'

/** 一个难度在谱面库里的身份：整个谱面集的内容身份 + 集内难度文件名（与选歌页订阅跟随器时用的同一对值）。 */
export interface LoaderStarIdentity {
  readonly contentHash: string
  readonly difficultyFilename: string
}

/**
 * 胶囊此刻该显示的星级：算出来的跟随值优先，否则用库里存的无 mod 值，都没有（库里没存、也还没算出来）= `null`，胶囊不显示——不拿 0 冒充结果。
 */
export function displayedLoaderStars(followed: number | null, stored: number | null | undefined): number | null {
  if (followed !== null) return followed
  return stored !== null && stored !== undefined && stored > 0 ? stored : null
}

export interface FollowLoaderStarsOptions {
  /** 共享的结果缓存（`beatmapDifficultyCache`）。`identity` 为 `null` 时不用它（见下）。 */
  readonly cache: StarRatingCache
  readonly calculate: (beatmap: Beatmap, mode: RulesetId, mods: readonly string[], settings: SelectedModSettings | undefined) => Promise<number>
  readonly beatmap: Beatmap
  /**
   * 这个难度在谱面库里的身份。`null` = 拿不到（库读失败）：这时没有可靠的键，不碰共享缓存，用一份私有缓存自己跟随 mods——
   * 不能拿 `version` 之类的字段凑一个键写进全局缓存，不同谱面可能重名。
   */
  readonly identity: LoaderStarIdentity | null
  readonly mods: readonly string[]
  /** 22i：本局 mod 的设置值（缺的取默认），与 mods 一起进星级缓存键与计算器。 */
  readonly modSettings?: SelectedModSettings
  /** 库里存的这份难度的无 mod 星级（初值）。 */
  readonly storedStars: number | null
  /** 有了（新的）跟随值：近似值不走这里（初值由 `displayedLoaderStars` 给），只有缓存命中或算出来的值。 */
  readonly onValue: (stars: number) => void
  readonly onFailure?: (key: string) => void
  /** 测试注入的定时器。 */
  readonly schedule?: (callback: () => void, delayMs: number) => unknown
  readonly cancelScheduled?: (handle: unknown) => void
}

export interface LoaderStarsHandle {
  readonly id: string
  /** 初值之后的当前值（初值或已算出的值），诊断 / 单测用。 */
  valueOf(): number | undefined
  unsubscribe(): void
}

/**
 * 订阅这个难度在 `mods` 下的星级。`debounceMs: 0`：官方过渡屏的 `computationDelay` 是 0（`BeatmapMetadataDisplay.cs:241` 用缺省值），
 * 150 ms 的防抖是选歌页自己的 `DIFFICULTY_CALCULATION_DEBOUNCE`（`SongSelect.cs:76`）。
 */
export function followLoaderStars(options: FollowLoaderStarsOptions): LoaderStarsHandle {
  const shared = options.identity !== null
  const follower = new StarRatingFollower({
    cache: shared ? options.cache : new StarRatingCache(),
    calculate: options.calculate,
    loadBeatmap: () => Promise.resolve(options.beatmap),
    debounceMs: 0,
    schedule: options.schedule,
    cancelScheduled: options.cancelScheduled,
    onChange: (_id, value) => {
      if (value > 0) options.onValue(value)
    },
    onEvent: (event) => {
      if (event.type === 'failed') options.onFailure?.(event.key)
    },
  })
  follower.setMods([...options.mods], options.modSettings)
  const identity = options.identity ?? { contentHash: 'unshared', difficultyFilename: options.beatmap.metadata.version }
  const subscription = follower.subscribe({
    contentHash: identity.contentHash,
    difficultyFilename: identity.difficultyFilename,
    mode: options.beatmap.general.mode,
    initialValue: options.storedStars !== null && options.storedStars > 0 ? options.storedStars : 0,
  })
  return {
    id: subscription.id,
    valueOf: () => follower.valueOf(subscription.id),
    unsubscribe: () => subscription.unsubscribe(),
  }
}
