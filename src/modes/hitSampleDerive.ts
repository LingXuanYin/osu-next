// 28b-fix 号：持续/合成逻辑名的采样派生——`HitObject.CreateSlidingSamples()`/滑条 tick 的
// `tickSample` 都是"从物件自己已有的 `HitSample[]` 挑一条、只改 `Name`，其余字段（bank/volume/
// index/filename）原样继承"这同一种操作，抽成两个纯函数方便 osu!/mania 复用、方便单测。
//
// 放在 `src/modes/`（不是 `src/audio/`）：`ModeRuleset` 实现按约定不 import `src/audio/*`
// （`types.ts` 头注释"模式层不认识播放引擎"），这两个函数只是"给定 `HitObject.samples`，该产出
// 哪些逻辑名采样"这一层纯粹的物件语义计算，跟 `SamplePlayer`/`AudioContext` 完全无关，属于模式层
// 自己的领域知识（哪些物件有循环音、tick 音该配哪条采样），因此放在这里而不是 `sampleResolution.ts`。

import type { HitSample } from '../beatmap/types.ts'
import type { HitSamplePlayback } from './types.ts'

/**
 * `HitObject.CreateSlidingSamples()`（`osu.Game/Rulesets/Objects/HitObject.cs:205-217`，
 * `pinned-b11b274d`）的逐字等价实现：
 *   - 有 `hitnormal` 采样 ⇒ 产出一条 `.With("sliderslide")`；
 *   - 有 `hitwhistle` 采样 ⇒ 额外产出一条 `.With("sliderwhistle")`；
 *   - 两者都没有就是空数组（没有可播的循环音源，调用方应视为"不发声"）。
 * 两条互相独立——同时命中 normal 一层 + whistle 一层是官方设计（两路循环音同时播放）。
 */
export function deriveSlidingSamples(samples: readonly HitSample[]): HitSamplePlayback[] {
  const result: HitSamplePlayback[] = []
  const normal = samples.find((s) => s.name === 'hitnormal')
  if (normal) result.push({ ...normal, name: 'sliderslide' })
  const whistle = samples.find((s) => s.name === 'hitwhistle')
  if (whistle) result.push({ ...whistle, name: 'sliderwhistle' })
  return result
}

/**
 * `Slider.cs:263`（`pinned-b11b274d`）：
 * `tickSample = (Samples.FirstOrDefault(HIT_NORMAL) ?? Samples.FirstOrDefault())?.With("slidertick")`。
 * 取物件自己的 `hitnormal` 采样；没有就退到数组第一项；数组本身为空则没有 tick 音（返回 `null`）。
 * 官方所有 tick（`UpdateNestedSamples` 里逐个 `SliderTick` 共用同一份 `tickSample`）都用这**同一条**
 * 派生结果，不按 tick 序号区分——这与 `repeat`/`tail` 各自取 `NodeSamples[k]` 不同,不要合并处理。
 */
export function deriveSliderTickSample(samples: readonly HitSample[]): HitSamplePlayback | null {
  const base = samples.find((s) => s.name === 'hitnormal') ?? samples[0]
  if (!base) return null
  return { ...base, name: 'slidertick' }
}

/**
 * `Spinner.CreateSpinningSamples()`（`osu.Game.Rulesets.Osu/Objects/Spinner.cs:104-112`,
 * `pinned-b11b274d`）：`Samples.FirstOrDefault()?.With("spinnerspin")`——取物件自己的第一条采样
 * （不区分 hitnormal/加成，与 `deriveSliderTickSample` 的"优先 hitnormal"不同），没有采样就没有
 * 转盘旋转音。`spinnerspin` 是跨 sampleset 的固定文件名，不走 `{bank}-{name}` 候选组装,
 * 靠 `lookupNames` 整体替代。
 * 28c-B 号更正：**不是** `skinOnly`——`docs/FORMATS.md` 记录的这一批固定文件名本质是「谱面
 * 自己文件夹当一份 `LegacyBeatmapSkin`」查，`sampleResolution.ts` 的 `buildArchiveLookupPlan`
 * 已经把 `lookupNames`（未标 `skinOnly` 时）当探测基名加入归档候选——谱面包自带的
 * `spinnerspin.wav` 现在能被找到，找不到才落到默认/导入皮肤。
 */
export function deriveSpinningSample(samples: readonly HitSample[]): HitSamplePlayback | null {
  const base = samples[0]
  if (!base) return null
  return { ...base, name: 'spinnerspin', lookupNames: ['spinnerspin'] }
}

/**
 * 28c-A 号：`SpinnerBonusTick.Samples = new[] { CreateHitSampleInfo("spinnerbonus") }`
 * （`osu.Game.Rulesets.Osu/Objects/Spinner.cs:92-94`,`pinned-b11b274d`）——加成 tick 命中时的
 * 一次性打击音。`docs/FORMATS.md`（逐条核对自官方公开 skinning wiki
 * `https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Sounds/en.md`）明确写
 * "Spinner sounds are set-independent: `spinnerspin.wav`...`spinnerbonus.wav`,
 * `spinnerbonus-max.wav`"——与 `spinnerspin` 同一套跨 bank 固定文件名规则,不走
 * `{bank}-{name}[index].wav` 常规候选组装,同样靠 `lookupNames` 指定裸名
 * （`HitObject.CreateHitSampleInfo` 虽然会把 bank/index/volume 装进返回的 `HitSampleInfo`,但
 * 皮肤查找阶段用不上 bank 这一维——bank/volume 只影响音量与"这条采样算不算同一路"的分组,不影响
 * 找哪个文件）。28c-B 号更正：**不是** `skinOnly`，理由同 `deriveSpinningSample`——谱面包自带的
 * `spinnerbonus.wav` 应该能覆盖默认/导入皮肤。 */
export function deriveSpinnerBonusSample(samples: readonly HitSample[]): HitSamplePlayback | null {
  const addition = samples.find((s) => s.name !== 'hitnormal')
  const base = addition ?? samples.find((s) => s.name === 'hitnormal')
  if (!base) return null
  return { ...base, name: 'spinnerbonus', lookupNames: ['spinnerbonus'] }
}

/**
 * 28c-A 号：`DrawableSpinner.cs:149` `maxBonusSample.Samples = new ISampleInfo[] {
 * new SpinnerBonusMaxSampleInfo(HitObject.CreateHitSampleInfo()) }`——超出加成 tick 池仍在转时
 * 触发的一次性"满"加成音。`SpinnerBonusMaxSampleInfo.LookupNames`（`DrawableSpinner.cs:369-379`）
 * 依次产出 `spinnerbonus-max` 候选与去掉 `-max` 的 `spinnerbonus` 候选（找不到专属的"满"音效就
 * 退回普通 spinnerbonus）,同样是 `docs/FORMATS.md` 记录的"set-independent"固定文件名。
 * 28c-B 号更正：**不是** `skinOnly`，理由同 `deriveSpinningSample`。 */
export function deriveSpinnerBonusMaxSample(samples: readonly HitSample[]): HitSamplePlayback | null {
  const base = samples.find((s) => s.name === 'hitnormal') ?? samples[0]
  if (!base) return null
  return { ...base, name: 'spinnerbonus-max', lookupNames: ['spinnerbonus-max', 'spinnerbonus'] }
}
