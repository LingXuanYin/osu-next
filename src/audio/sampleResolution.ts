// 打击音候选名/音量/声像/断连音的**纯函数**层——28 号票范围。不碰 `AudioContext`/`SkinSource`
// 的任何实例，只负责"给定一个 `HitSample`（或一次连击变化），该按什么优先级去找哪些名字、
// 最终音量/声像/是否要响一声断连"这几件事的确定性计算，方便脱离 DOM 单测（`node --test`）。
//
// 三层来源优先级（issue 28 正文第 5 行）：**谱面自带文件 → 皮肤 → 什么都不放**。本文件只产出
// "候选名列表"，真正按列表逐个查文件/查皮肤、解码、播放是 `SamplePlayer.ts` 的职责。
//
// 官方依据（均取自 `$OW_REF_ROOT/osu`，pinned-b11b274d，只读）：
//   - `osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs`
//     `LegacyHitSampleInfo` 构造：`suffix: customSampleBank >= 2 ? customSampleBank.ToString() : null`，
//     `useBeatmapSamples: customSampleBank >= 1`——自定义序号 **>=1** 才会去查谱面自带文件，
//     序号后缀本身只在 **>=2** 时才附加（1 与 0 一样是"无后缀"）。
//     `FileHitSampleInfo` 构造注释「Force CSS=1 to make sure that the LegacyBeatmapSkin does not
//     fall back to the user skin」——显式文件名的物件同样落在"查谱面自带文件"这一档，不是另一条
//     独立分支，因此本文件不把 filename 与 index 当成互斥条件处理。
//   - `osu.Game/Skinning/LegacySkin.cs` `UseCustomSampleBanks`：只有 `LegacyBeatmapSkin`（谱面自己
//     文件夹里的同名文件）为 `true`，默认外观与玩家导入的 `.osk` 均为 `false`——**序号后缀只对
//     谱面自带文件生效，不会进入皮肤候选名列表**（这正是 issue 28「追加」段落与
//     `drafts/11-audio-hitsounds-offset.md` 用户故事 6 所说的"不串味"）。
//   - `osu.Game/Rulesets/Objects/Drawables/DrawableHitObject.cs`
//     `public const int MINIMUM_SAMPLE_VOLUME = 5;`。
//   - `osu.Game/Screens/Play/ComboEffects.cs` `onComboChange`：
//     `combo.NewValue == 0 && (combo.OldValue > 20 || (alwaysPlayFirst.Value && firstBreakTime == null))`。
//   - taiko `taiko-` 前缀候选：候选列表由**调用方**（本模块的消费者 `SamplePlayer`）组装，皮肤实现不需要知道当前是哪个模式；
//     次序与官方 `LegacyTaikoSampleInfo` 的对应关系见 `buildSkinCandidateNames` 的注释（51 R2 P3-52 起照 `LegacySkin.cs:608-632`）。

import type { RulesetId, SampleBankName } from '../beatmap/types.ts'

/**
 * `buildArchiveLookupPlan`/`buildSkinCandidateNames` 只结构性地用到这四个字段——真正的
 * `HitSample`（`name` 收窄成四个官方打击类型）天然满足这个形状，可以直接传。持续音源
 * （`sliderslide`/`slidertick`/`spinnerspin`/`spinnerbonus` 这些不属于 `HitSampleName` 的逻辑名）
 * 用不了 `HitSample`，但同样需要走这条候选名组装逻辑，因此单独放宽 `name` 成 `string`——
 * `SamplePlayer.playLoop`/`playWhiff` 消费的正是这个更宽的形状。 */
export interface SampleLike {
  name: string
  normalSet: SampleBankName
  index: number
  filename: string
  /** 28b-fix 号：官方 `HitSampleInfo.LookupNames` 被具体子类整体覆写的等价物（如
   *  `Banana.BananaHitSampleInfo`——固定两个候选名，与 Bank/Name/Suffix 完全无关）。提供时
   *  `buildSkinCandidateNames` 的通用 bank+name 组装被跳过,直接拿这个列表去查皮肤。 */
  lookupNames?: readonly string[]
  /** 28b-fix 号：提供时 `SamplePlayer#resolve` 跳过谱面自带归档解析,只查皮肤——`lookupNames`
   *  覆写的固定名（如 banana 的两个官方 `Gameplay/...` 查找名）本身带斜杠,不可能是谱面压缩包里
   *  的合法扁平文件名,这里显式建模而不是依赖"归档天然查不到"这个偶然结果。 */
  skinOnly?: boolean
  /** 39g：官方 `LegacyHitSampleInfo.IsLayered`（见 `HitSample.isLayered`）。`SamplePlayer#resolve` 在皮肤这一层按 `LayeredHitSounds` 判是否静音。 */
  isLayered?: boolean
}

/** 官方 `DrawableHitObject.MINIMUM_SAMPLE_VOLUME`——控制点/物件即使显式写 0，实际播放音量也不
 *  会低于这个百分比。 */
export const MINIMUM_SAMPLE_VOLUME_PERCENT = 5

/** 官方扩展名探测顺序（`drafts/11-audio-hitsounds-offset.md` 用户故事 7）：wav → mp3 → ogg。 */
export const SAMPLE_EXTENSIONS = ['wav', 'mp3', 'ogg'] as const

/** `HitSample.volume`（0..100，控制点写 0 时经解析器回退仍可能是 0）→ 实际播放用的线性 0..1
 *  振幅，下限 5%。非法/非有限输入按 0 处理再套下限。 */
export function effectiveSampleVolume(volumePercent: number): number {
  const clamped = Number.isFinite(volumePercent) ? volumePercent : 0
  return Math.max(clamped, MINIMUM_SAMPLE_VOLUME_PERCENT) / 100
}

export interface ArchiveLookupPlan {
  /** 物件显式声明的自带文件名（HitSample 第 5 段），按原样查找、不做扩展名探测——文件名本身
   *  已经带扩展名。可能有多个（本函数目前只产出 0 或 1 个，留成数组是给调用方一致的形状）。 */
  exactFilenames: string[]
  /** 不带扩展名的候选基名，需要调用方按 `SAMPLE_EXTENSIONS` 顺序逐个试探。 */
  probeBaseNames: string[]
}

const EMPTY_PLAN: ArchiveLookupPlan = Object.freeze({ exactFilenames: [], probeBaseNames: [] })

/**
 * 一个 `HitSample` 该到谱面自己的归档（`.osz` 解压出的文件表）里找哪些候选文件——**只有
 * `index >= 1`（官方 `useBeatmapSamples`）才会产出任何候选**，`index === 0` 恒返回空计划
 * （直接跳过归档、只查皮肤），**除非**它带了 `lookupNames` 且未标 `skinOnly`（见下）。
 *
 * 28c-B 号：`lookupNames` 分两种，不能同等对待——
 *   - 像 `spinnerspin`/`spinnerbonus`/`spinnerbonus-max` 这种**跨 bank 固定文件名**
 *     （`docs/FORMATS.md` "set-independent" 一类），本质上是**谱面自己文件夹里的一个皮肤元素**
 *     （官方 `LegacyBeatmapSkin` 直接把 `.osz` 解压目录当一份皮肤查，`spinnerspin.wav` 放在那里
 *     就会被优先命中,与物件自己的 custom sample index 无关）——这类不设 `skinOnly`，
 *     这里把 `lookupNames` 当探测基名加进 `probeBaseNames`，与 `index>=1` 的判据完全独立。
 *   - 像 banana 的 `Gameplay/catch/fruit-catch-banana` 这种指向 `ppy.osu.Game.Resources`
 *     命名空间的路径（斜杠本身在 `.osz` 里就不是合法扁平文件名），永远不可能是谱面自带文件，
 *     必须显式标 `skinOnly:true`，这里跳过不加入探测。
 */
export function buildArchiveLookupPlan(sample: SampleLike): ArchiveLookupPlan {
  const hasBeatmapSkinLookup = !sample.skinOnly && (sample.lookupNames?.length ?? 0) > 0
  if (sample.index < 1 && sample.filename.length === 0 && !hasBeatmapSkinLookup) return EMPTY_PLAN

  const exactFilenames: string[] = []
  const probeBaseNames: string[] = []
  if (sample.filename.length > 0) {
    // 官方 `FileHitSampleInfo.LookupNames`：`[Filename, Path.ChangeExtension(Filename, null)]` 在前，其后才是 `HitSampleInfo.LookupNames`。
    exactFilenames.push(sample.filename)
    probeBaseNames.push(withoutExtension(sample.filename))
  }
  if (sample.index >= 1) {
    const base = `${sample.normalSet}-${sample.name}`
    // 后缀只在 >=2 时附加（见头注释）。
    //
    // ⚠️ **有后缀时不得回退到裸 bank 名**——官方 `LegacySkin.getLegacyLookupNames` 在
    // `UseCustomSampleBanks == true`（谱面自带采样这一档）且 Suffix 非空时，用
    // `.Where(name => name.EndsWith(hitSample.Suffix))` 把候选**过滤到只剩带后缀的那个**，
    // 源码注释写得很直白：「it is not allowed to fall back to a non-custom sound」。
    // 所以 index>=2 的官方候选是 `[normal-hitnormal2, hitnormal]`，
    // **中间没有 `normal-hitnormal`**——多插这一步会让「归档里只有裸 bank 名、没有带后缀名」
    // 的物件在归档里就被截胡，永远走不到皮肤那一档，与官方行为分叉。
    if (sample.index >= 2) probeBaseNames.push(`${base}${sample.index}`)
    else probeBaseNames.push(base)
    // 末尾那个跨 bank 的裸名兜底是官方无条件 yield 的（"universal" samples），不受上面的过滤影响。
    probeBaseNames.push(sample.name)
  }
  if (hasBeatmapSkinLookup) {
    for (const n of sample.lookupNames!) probeBaseNames.push(n)
  }

  return { exactFilenames, probeBaseNames }
}

/** 官方 `Path.ChangeExtension(filename, null)`：去掉最后一个路径分隔符之后的最后一个 `.xxx`。 */
function withoutExtension(filename: string): string {
  const dot = filename.lastIndexOf('.')
  return dot > Math.max(filename.lastIndexOf('/'), filename.lastIndexOf('\\')) ? filename.slice(0, dot) : filename
}

/**
 * 一个 `HitSample` 该向 `SkinSource.getSampleUrl` 传哪个候选列表——**永不带自定义序号后缀**
 * （见头注释 `UseCustomSampleBanks`）。次序照官方 `LegacySkin.getLegacyLookupNames`（`LegacySkin.cs:608-632`）：
 * `HitSampleInfo.LookupNames`（bank 名、无 bank 的通用名；`Gameplay/` 前缀是 lazer 资源路径，玩家皮肤里没有，只剩取末段后的名字），
 * 最后再无条件追加一次通用名 `Name`。
 *
 * - 自带文件名的采样（官方 `FileHitSampleInfo`）把文件名与去扩展名的名字放在最前。
 * - taiko（官方 `LegacyTaikoSampleInfo`，`TaikoLegacySkinTransformer.cs:249-265`）把 `taiko-` 插进每个 `LookupNames` 名字之前，
 *   末尾追加的通用名不带前缀。**最后一项 bank 名不在官方的玩家皮肤链里**：内置默认外观没有带 `taiko-` 的名字、也没有无 bank 的名字
 *   （`ComposedSkin` 把同一份列表先给玩家皮肤再给内置层），没有这一项 taiko 的内置打击音就哑了。
 *   官方里 `LegacyTaikoSampleInfo` 的构造不带 `Filename`，所以 taiko 的皮肤候选里没有文件名，这里同样不放。
 */
export function buildSkinCandidateNames(sample: SampleLike, mode: RulesetId): string[] {
  const bankName = `${sample.normalSet}-${sample.name}`
  if (mode === 'taiko') return [`taiko-${bankName}`, `taiko-${sample.name}`, sample.name, bankName]
  const names = [bankName, sample.name]
  if (sample.filename.length > 0) names.unshift(sample.filename, withoutExtension(sample.filename))
  return names
}

/**
 * 位置声像公式（`drafts/11-audio-hitsounds-offset.md` 2.3 节／测试决策）：
 * `balance = round(level * 2 * (position - 0.5), 2)`。`position` 是 0..1 的归一化坐标
 * （0=最左，0.5=居中，1=最右），`level` 是声像强度（0..1，默认 0.2）。
 */
export function panFor(position: number, level: number): number {
  const raw = level * 2 * (position - 0.5)
  // `|| 0` 顺带把 `-0` 归一化成 `0`——`-0 === 0` 为真但 `Object.is(-0, 0)` 为假，`StereoPannerNode`
  // 不关心这个区别，但测试断言与调试打印会（`-0` 打印成 `-0`），归一化一次，不留给消费方处理。
  return Math.round(raw * 100) / 100 || 0
}

export interface ComboBreakInput {
  /** 判定发生前的连击数（`JudgementResult.comboAtJudgement`）。 */
  oldCombo: number
  /** 判定发生后的连击数（`JudgementResult.comboAfterJudgement`）。 */
  newCombo: number
  /** 本局是否已经响过一次断连音。 */
  firstBreakAlreadyHappened: boolean
  /** 「本局首次断连不论连击数都触发」开关，默认开启。 */
  alwaysPlayFirst: boolean
}

/**
 * 官方 `ComboEffects.onComboChange`：连击清零，且（此前连击 > 20，或"总是播放首次断连"开启且
 * 本局还没响过）。**不检查是否在倒放/seek 静音期**——那是调用方（`SamplePlayer` 的 `suppressed`
 * 开关）的职责，本函数只管这一条纯布尔真值表。
 *
 * 19c（DEBTS D176）：**此前连击必须 > 0**。官方回调挂在 `processor.Combo.BindValueChanged`
 * （`ComboEffects.cs:41`），而 `Bindable<T>.Value` 的 setter 在新旧值相等时直接返回、不触发回调
 * （`osu-framework/Bindables/Bindable.cs:99`，`pinned-framework-2026.629.0`）——连击本来就是 0 时
 * 再 miss，`Combo.Value = 0` 是 0 → 0，回调不会被调用，所以不响断连音，`firstBreakTime` 也不被记下。
 * 旧实现只检查 `newCombo === 0`，开局第一个判定就是 miss 时会错响一声。
 */
export function shouldPlayComboBreak(input: ComboBreakInput): boolean {
  return input.newCombo === 0 && input.oldCombo > 0 && (input.oldCombo > 20 || (input.alwaysPlayFirst && !input.firstBreakAlreadyHappened))
}
