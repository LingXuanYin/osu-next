// 全局唯一的星级结果缓存（官方 `BeatmapDifficultyCache`，`osu.Game/Beatmaps/BeatmapDifficultyCache.cs`，`pinned-b11b274d`）。
//
// 官方：`OsuGameBase.cs:323` 注册**一份**（`dependencies.Cache(difficultyCache = new BeatmapDifficultyCache())`），选歌页的楔形与轮播行、
// `PlayerLoader` 的 `BeatmapMetadataDisplay` 都向同一份要 bindable；缓存键是「谱面 × ruleset × mods」（`DifficultyCacheLookup`，`:371-383`），
// 只在本次会话内有效（`:32-36`）。16b S4 之前，本仓的过渡屏与选歌页各算各的（过渡屏每次开局都从零算一遍选歌页刚算过的值）。
//
// 本模块只放**跨屏共享的状态**——结果缓存与「怎么算」的入口：
//   - `beatmapDifficultyCache`：模块级单例（`StarRatingCache`），选歌页与过渡屏的 `StarRatingFollower` 都经 `options.cache` 接它。
//     选歌页每次进入都是新的组件实例（`App.svelte` 按屏幕切换挂卸），所以缓存必须活在组件之外——这正是它放在模块级的原因。
//   - `calculateStarRatingForDisplay`：两屏共用的「算一个难度在某组 mods 下的星级」。选歌页原先自带一份（还带着 43i 的测试覆盖钩子
//     `__ow43iCalculateStarRating`），过渡屏另写了一份；同一契约只留这一份。
// 取消、防抖、在飞上限、mods 跟随这些**屏幕自己的事**不在这里（官方这部分也是按订阅者各自取消，`PanelBeatmap.cs:267-272`、
// `BeatmapMetadataDisplay.cs` 的 `cancellationSource`）。
//
// 诊断钩子 `window.__ow16bStarCache`（只读，与 `__ow43iStarFollower` 同一做法）：端到端读它证明「两屏用的是同一份缓存」。
// 只暴露键（内容身份 + 难度文件名 + 模式 + mods 缩写）、计数与每次真正进入计算器的 `模式|mods` 记录，不含谱面内容。

import { calculateDifficulty } from '../difficulty/workerClient.ts'
import { StarRatingCache } from '../screens/songSelectStarRating.ts'
import type { Beatmap, RulesetId } from '../beatmap/types.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'

/** 全局唯一的结果缓存。 */
export const beatmapDifficultyCache = new StarRatingCache()

/** 每次真正进入计算器的请求，`模式|按缩写排序的 mods`。只增不减，诊断用。 */
const calculationLog: string[] = []

/** 真实计算：难度 worker（没有 Worker 的环境就地算），只取星级。 */
export function calculateStarRatingReal(beatmap: Beatmap, mode: RulesetId, mods: readonly string[], settings?: SelectedModSettings): Promise<number> {
  return calculateDifficulty(beatmap, mode, mods, settings).then((attributes) => attributes.starRating)
}

/** 22i：`settings` 是 mod 的设置值（缺的取默认），与 mods 一起进计算器。`S` 是交给计算器的难度（见 `StarRatingFollowerOptions`）。 */
export type StarCalculator<S = Beatmap> = (source: S, mode: RulesetId, mods: readonly string[], settings?: SelectedModSettings) => Promise<number>

/**
 * 给一个真实计算套上两屏共用的那一层：记诊断日志，并让 43i 的测试覆盖钩子（`globalThis.__ow43iCalculateStarRating`）有机会接管。
 * 钩子**每次调用时**读一遍，不是构造时捕获——端到端用例可以在页面加载之后随时替换 / 恢复；生产环境不挂它时走的完全是真实计算。
 * 250：选歌页交给钩子的是归档里的难度引用（`ArchiveDifficultyRef`，没有谱面），导入与过渡屏交的是 `Beatmap`。
 */
export function starCalculatorForDisplay<S>(real: StarCalculator<S>): StarCalculator<S> {
  return (source, mode, mods, settings) => {
    calculationLog.push(`${mode}|${[...mods].sort().join(',')}`)
    const override = __OW_TEST_HOOKS__ ? (globalThis as { __ow43iCalculateStarRating?: StarCalculator<S> }).__ow43iCalculateStarRating : undefined
    return typeof override === 'function' ? override(source, mode, mods, settings) : real(source, mode, mods, settings)
  }
}

/** 两屏共用的星级计算入口（手里有整份谱面的那一侧：导入、过渡屏）。 */
export const calculateStarRatingForDisplay: StarCalculator = starCalculatorForDisplay(calculateStarRatingReal)

/** 供测试读的快照。 */
export interface StarCacheSnapshot {
  readonly size: number
  readonly keys: string[]
  readonly hits: number
  readonly misses: number
  readonly writes: number
  readonly calculations: string[]
}

export function starCacheSnapshot(): StarCacheSnapshot {
  return {
    size: beatmapDifficultyCache.size,
    keys: beatmapDifficultyCache.keys(),
    hits: beatmapDifficultyCache.hits,
    misses: beatmapDifficultyCache.misses,
    writes: beatmapDifficultyCache.writes,
    calculations: [...calculationLog],
  }
}

// 只读钩子：`snapshot()` 返回上面那份快照的拷贝，没有写入口（要制造状态只能走真实操作：选 mods、开局）。
if (__OW_TEST_HOOKS__) {
  ;(globalThis as { __ow16bStarCache?: { snapshot: () => StarCacheSnapshot } }).__ow16bStarCache = { snapshot: starCacheSnapshot }
}
