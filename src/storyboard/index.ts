// 36 号票对外入口。其余模块（`parser.ts`/`evaluate.ts`/`audio.ts`/`outro.ts`/
// 渲染在 `src/engine/storyboardStage/`）各自独立可测,这里只做"给定归档字节,拼出一份 `Storyboard`"的
// 一站式组装,方便调用方（`Gameplay.svelte`,21 号票拥有,接线代码见最终报告）少 import 几个文件。

import type { Beatmap } from '../beatmap/types.ts'
import { parseStoryboard, type ParseStoryboardOptions } from './parser.ts'
import type { Storyboard } from './types.ts'

export type { Storyboard, StoryboardLayer, StoryboardSprite, StoryboardSample, StoryboardVideo, StoryboardElement, Command, CommandGroup, LoopGroup, Vec2, Colour, StoryboardOrigin } from './types.ts'
export { parseStoryboard } from './parser.ts'
export { storyboardHasDrawable, storyboardMustAlwaysBePresent, storyboardOnlyHasVideo, storyboardReplacesBackground } from './storyboardQueries.ts'
export { evaluateElementAt, isLayerVisible, isSpriteAlive, compiledSpritesFor, type ElementState, type CompiledSprite, type CompiledStoryboard } from './evaluate.ts'
export { applyEasing } from './easing.ts'
export { shouldDelayResultsForStoryboard } from './outro.ts'
export { collectStoryboardSamples, getStoryboardSamplesInRange, StoryboardSamplePlayer, type StoryboardSampleTrigger } from './audio.ts'

/**
 * 一站式组装：`osuText` 是当前难度的 `.osu` 全文,`osbText` 是配套 `.osb`（没有则传 `null`）,
 * `beatmap` 是同一份 `.osu` 已经解析好的结构化数据——读它的 `widescreenStoryboard`（[General] 段已经被
 * `beatmap/parser.ts` 解析过了，这里不重复扫一遍）和 `formatVersion`（官方 WorkingBeatmapCache.cs:302：
 * 解码器由 .osu 的头行决定，.osb 共用它，故事板帧延迟换算看的是这个版本）。
 */
export function loadStoryboard(osuText: string, osbText: string | null, beatmap: Beatmap, options: ParseStoryboardOptions = {}): Storyboard {
  const parsed = parseStoryboard(osuText, osbText, { ...options, formatVersion: beatmap.formatVersion })
  if (beatmap.general.widescreenStoryboard && !parsed.widescreenStoryboard) {
    return { ...parsed, widescreenStoryboard: true }
  }
  return parsed
}

/** = `health >= 0.5`（官方 `DrawableStoryboard.LoadComplete` 里 `passing.Value = val.NewValue >= 0.5`）。
 *  拆成具名函数只是为了调用点不必记这个魔法数字从哪来。 */
export function isPassingHealth(health: number): boolean {
  return health >= 0.5
}
