// 56：成绩详情页的星级。
//
// 官方 `ExpandedPanelMiddleContent.cs:67-72`（pinned-b11b274d）：先取谱面信息里存的无 mod 星级当初值；谱面在库里，就向全局难度缓存
// 要这条成绩的 ruleset 与 mods 下的星级（同步等结果），算不出来（返回 null）才留着初值。
//
// 本仓：
//   - 缓存：与选歌页、过渡屏同一份全局星级缓存（`src/shell/beatmapDifficultyCache.ts`），同一把键（`starRatingCacheKey`：难度内容身份 + 模式 +
//     按缩写排序的 mods + 非默认的设置值）。命中就直接用，不重算；没命中现算并写回，选歌页之后看同一组 mods 也命中。
//   - 计算：与选歌页同一个入口（`calculateStarRatingForDisplay`，难度 worker），不另写一份难度计算。
//   - 退回：计算抛错、或谱面读不到（库里有这条难度、拿不到它的谱面）时，退回库里存的无 mod 星级（官方的退回顺序）；库里存的是 0 / 没有时没有值。
//   - 不在库（库里没有这条难度）：没有值。
//
// 调用方（`App.svelte` 的 `handleOpenScore`）在 `await` 这个函数之后才切到详情页，所以详情页第一帧就是终值，不会先显示「—」再跳变。

import type { Beatmap, RulesetId } from '../beatmap/types.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'
import { starRatingCacheKey } from '../screens/songSelectStarRating.ts'

/** 全局星级缓存的读写面（`StarRatingCache` 满足它；单测用假的）。 */
export interface DetailStarRatingCache {
  get(key: string): number | undefined
  set(key: string, value: number): void
}

export interface DetailStarRatingDeps {
  readonly cache: DetailStarRatingCache
  /** 算一个难度在某组 mods 与设置值下的星级（`calculateStarRatingForDisplay`）。 */
  readonly calculate: (beatmap: Beatmap, mode: RulesetId, mods: readonly string[], settings?: SelectedModSettings) => Promise<number>
}

export interface DetailStarRatingInput {
  /** 库里这条难度的记录（内容身份、文件名、存下的无 mod 星级）；库里没有 = `null`。 */
  readonly library: { readonly contentHash: string; readonly difficultyFilename: string; readonly starRating: number } | null
  /** 这条难度的谱面；读不到 = `null`。 */
  readonly beatmap: Beatmap | null
  readonly mode: RulesetId
  readonly mods: readonly string[]
  readonly modSettings: SelectedModSettings
}

export async function resolveDetailStarRating(deps: DetailStarRatingDeps, input: DetailStarRatingInput): Promise<number | null> {
  const { library } = input
  if (library === null) return null
  const stored = library.starRating > 0 ? library.starRating : null

  const key = starRatingCacheKey(library.contentHash, library.difficultyFilename, input.mode, [...input.mods], input.modSettings)
  const cached = deps.cache.get(key)
  if (cached !== undefined) return cached
  if (input.beatmap === null) return stored

  try {
    const stars = await deps.calculate(input.beatmap, input.mode, [...input.mods], input.modSettings)
    deps.cache.set(key, stars)
    return stars
  } catch {
    // 官方：算不出来就留着谱面信息里的无 mod 星级。失败不进缓存（`BeatmapDifficultyCache.CacheNullValues => false`）。
    return stored
  }
}
