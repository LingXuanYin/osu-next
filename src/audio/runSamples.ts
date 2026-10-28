// 19c 号票：「本局会用到的打击音采样」的枚举——预热（`SamplePlayer.warmRunSamples`）的输入。
//
// 问题：每局第一次判定发声时，打击音才第一次 `decodeAudioData`（`SamplePlayer` 的解码是懒的）。官方在 load 阶段就把
// 本局的采样池建好（`Playfield.preloadSamples`，`osu.Game/Rulesets/UI/Playfield.cs:308-319`：每个物件的 `Samples`、
// `AuxiliarySamples`、嵌套物件各建一份 `DrawableSamplePool`，源码注释原话 "prepare sample pools ahead of time so we're
// not initialising at runtime"），本仓照此在起播前把它们解码好。
//
// 本文件只回答「会被 `SamplePlayer.#resolve` 查的输入有哪些」，不碰查找顺序（归档 → 皮肤 → 默认合成）——那是
// `#resolve` 的事，预热直接调用它，不另写一套。每个模式的采样来源与各自 Ruleset 发出 `RulesetSoundEvent` 的位置一一对应：
//
//   osu     `OsuRuleset.ts`：圆/转盘/滑条头/repeat/尾的 `samples` 与 `nodeSamples[k]`；滑条 tick
//           （`deriveSliderTickSample`）、滑行循环音（`deriveSlidingSamples`）；转盘旋转/加成/满加成
//           （`deriveSpinningSample`/`deriveSpinnerBonusSample`/`deriveSpinnerBonusMaxSample`）。
//   catch   `catch/convert.ts`：果实 `samples`/`nodeSamples[k]`；droplet 取 `toDropletSamples`（改名 slidertick）；
//           香蕉取 `bananaSamples`（`lookupNames` + `skinOnly`；`playbackRate` 不影响查找，取下标 0）。
//   taiko   `TaikoRuleset.triggerDrumFeedback`：鼓面按键反馈派生自「最合适物件」的 `samples`——centre 基础 hitnormal、
//           rim 基础 hitclap，强击再叠 hitfinish/hitwhistle，所以四个名字各派生一份（`deriveTaikoDrumSample`）。
//           判定事件本身 `samples: []`，物件自己的采样不直接发声。
//   mania   `ManiaRuleset.ts`：tap 的 `samples`；长条（类型 128 与原生谱面里的滑条行）的 `samples`（按键反馈的"整个长条"候选）；
//           滑条行另有头采样（`nodeSamples[0]`，头判定）、尾采样（`nodeSamples` 末组，尾判定）与滑行音 `sliderslide`
//           （`deriveSlidingSamples`，循环音）。类型 128 的尾恒为空、不发滑行音。规则只有一份：`columnObjects.ts` 的 `columnSamples`，
//           `toColumnObjects` 也调它。
//
// 谓词与「mania + 用户皮肤时丢弃分层采样」不在这里镜像——那是 `SamplePlayer` 内部状态（`hasUserSkin`），由
// `SamplePlayer.#isSilencedLayered` 与 `playHitSamples`/`playWhiffSamples` 共用。
//
// 漂移守卫：`runSamples.test.mts` 用真实 Ruleset 跑 autoplay，收集实际发出的每一个采样，断言都在这里枚举的集合里。
// 哪个模式新增一类派生而忘了这里，那条测试就红。

import type { HitObject, HitSampleName, RulesetId } from '../beatmap/types.ts'
import type { HitSamplePlayback } from '../modes/types.ts'
import {
  deriveSliderTickSample,
  deriveSlidingSamples,
  deriveSpinnerBonusMaxSample,
  deriveSpinnerBonusSample,
  deriveSpinningSample,
} from '../modes/hitSampleDerive.ts'
import { bananaSamples, toDropletSamples } from '../modes/catch/convert.ts'
import { deriveTaikoDrumSample } from '../modes/taiko/TaikoRuleset.ts'
import { columnSamples } from '../modes/mania/columnObjects.ts'

const TAIKO_DRUM_NAMES: readonly HitSampleName[] = ['hitnormal', 'hitclap', 'hitfinish', 'hitwhistle']

/** 两个 `HitSamplePlayback` 在 `SamplePlayer.#resolve` 眼里是不是同一个输入——只含查找用的字段，不含音量/变调。 */
export function resolutionKeyOf(s: HitSamplePlayback): string {
  return JSON.stringify([s.name, s.normalSet, s.index, s.filename, s.skinOnly === true, s.isLayered === true, s.lookupNames ?? null])
}

/**
 * 枚举 `hitObjects` 在 `mode` 下会向 `SamplePlayer` 要的全部采样输入，按 `resolutionKeyOf` 去重，保持首次出现顺序。
 * 空谱面返回 `[]`。纯函数，不读皮肤也不读归档。
 */
export function enumerateRunSamples(hitObjects: readonly HitObject[], mode: RulesetId): HitSamplePlayback[] {
  const out = new Map<string, HitSamplePlayback>()
  const add = (s: HitSamplePlayback | null | undefined): void => {
    if (!s) return
    const key = resolutionKeyOf(s)
    if (!out.has(key)) out.set(key, s)
  }
  const addAll = (list: readonly HitSamplePlayback[] | null | undefined): void => {
    if (list) for (const s of list) add(s)
  }

  for (const object of hitObjects) {
    switch (mode) {
      case 'taiko':
        // 鼓面反馈：每组物件采样各派生四个名字。
        for (const name of TAIKO_DRUM_NAMES) add(deriveTaikoDrumSample(object.samples, name))
        break
      case 'catch':
        if (object.kind === 'spinner') {
          add(bananaSamples(object.samples, 0)[0])
        } else {
          addAll(object.samples)
          if (object.kind === 'slider') {
            for (const node of object.nodeSamples) addAll(node)
            addAll(toDropletSamples(object.samples))
          }
        }
        break
      case 'osu':
        addAll(object.samples)
        if (object.kind === 'slider') {
          for (const node of object.nodeSamples) addAll(node)
          add(deriveSliderTickSample(object.samples))
          addAll(deriveSlidingSamples(object.samples))
        } else if (object.kind === 'spinner') {
          add(deriveSpinningSample(object.samples))
          add(deriveSpinnerBonusSample(object.samples))
          add(deriveSpinnerBonusMaxSample(object.samples))
        }
        break
      case 'mania': {
        // 转谱的采样规则只有一份（`columnSamples`，`toColumnObjects` 也调它）：物件采样、头、尾；滑行音派生自物件采样，只有滑条行为真。
        // 类型 128 与单点的头就是物件采样（`add` 按解析键去重，不会播两次），尾为空。
        const sampling = columnSamples(object)
        addAll(sampling.samples)
        addAll(sampling.headSamples)
        addAll(sampling.tailSamples)
        if (sampling.playSlidingSamples) addAll(deriveSlidingSamples(sampling.samples))
        break
      }
    }
  }
  return [...out.values()]
}
