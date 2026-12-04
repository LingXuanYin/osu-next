// 谱面自带素材层——官方 `LegacyBeatmapSkin` 语义：同一份 `.osz` 归档根目录下与 `.osu` 并排放着的
// 贴图文件（含内嵌贴图），加上 `.osu` 本身 `[Colours]` 段解析出的连击色。复用 `LegacySkinLayer`
// 的文件探测逻辑（`@2x`/扩展名探测）——这正是"谱面自带贴图覆盖"与"玩家 `.osk`
// 导入"结构上是同一件事，只是文件表来源不同"这条设计意图的落地。
//
// 48t：谱面层按**完整相对路径**索引文件（`fileIndex: 'path'`，大小写不敏感、分隔符统一为 `/`），与玩家 `.osk` 层的区别只在玩家层导入时先去掉系统文件、剥掉包装文件夹（`indexSkinArchiveFiles`），谱面层不剥：
// 官方 `LegacyBeatmapSkin` 的文件查找走 `RealmBackedResourceStore`（`RealmBackedResourceStore.cs:48-72`，键 = 完整相对路径小写）。
// 元素名 `hitcircle` 只命中根目录的 `hitcircle.png`；`sb/hitcircle.png` 不是谱面皮肤元素，故事板以精灵路径 `sb/hitcircle` 问时才命中它。
//
// 关键区别（已在官方源码核实，见 `LegacySkinLayer.ts` 与 `39-skin-import.md` 报告）：
// `LegacyBeatmapSkin.cs:40` 显式把 `Configuration.AllowDefaultComboColoursFallback` 设成 `false`——
// 谱面没有声明连击色时，这一层的 `getComboColour` 必须返回 `null`（不是内置四色默认），
// 让 `ComposedSkin` 继续往下一层（玩家皮肤/内置默认）要答案，而不是把默认调色板错当成"谱面的
// 选择"钉死在最高优先级。这是 `resolveComboColours(..., false)` 与 `LegacySkinLayer.ts` 里
// `resolveUserSkinComboColours`（用户导入皮肤走 `true`）刻意不共用一个函数的原因。
//
// 第二处区别：`LegacyBeatmapSkin.cs` 的 `AllowHighResolutionSprites => false`（源码注释
// "matches stable"）——谱面自带素材**不**探测 `@2x` 高清变体，即使归档里真的带了
// `hitcircle@2x.png` 也只用普通分辨率那张（或找不到）。玩家 `.osk` 导入层没有这条限制。
//
// 第三处区别：`LegacyBeatmapSkin.cs:21` 的 `AllowManiaConfigLookups => false`——`LegacySkin.cs:111`
// 据此对 mania 配置查找直接 `break`、交给下一层。mania 的列宽/判定线只可能来自玩家导入的 `.osk`。
// 39b 曾把谱面归档里 `skin.ini` 的 `[Mania]` 段解析进来、并有单测断言它生效——那条单测断言的是非官方行为；
// 39c 核实方在云端复现出「只导入谱面、不导入皮肤，mania 列宽也变了」之后翻正。
//
// 第四处区别：`LegacyBeatmapSkin.cs:71-87` 对 `LegacySetting.Version` 一律不答（`allowVersionLookups: false`，
// 见 `LegacySkinLayer.ts` 的选项注释）。谱面不论写没写 `Version`（没写时解码成 1.0），这一层都不报
// 版本号，版本交给玩家皮肤或内置默认；否则 `ComposedSkin.getConfig` 先问谱面层，会盖掉玩家皮肤的版本（D339）。
//
// 58：这一层的**配置**来自本局所玩难度的 `.osu` 文件本身，不读归档里的任何 `skin.ini`。官方 `LegacyBeatmapSkin.cs:36-37` 把 `beatmapInfo.Path`（`.osu`）
// 当配置文件名交给基类，`Skin.cs:100-107`、`:173-177` 用 `LegacySkinDecoder` 解码（`LegacySkin.cs:55` 的注释：「Can accept an .osu or skin.ini file」）。
// 所以 `.osu` `[Colours]` 里的 `SliderBorder`、`SliderTrackOverride`、`SliderBall`、`SpinnerBackground`，`[CatchTheBeat]` 的 `HyperDash` 由这一层作答
// （「谱面皮肤」开着时盖过玩家皮肤，关着时 `ComposedSkin` 不问这一层）；归档里带了 `skin.ini` 也与这一层无关。

import { getArchiveFile, type BeatmapArchive } from '../../beatmap/osz.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import type { LegacyColour } from '../ini/legacyIniShared.ts'
import { resolveComboColours } from '../ini/legacySkinDecoder.ts'
import { parseSkinIni } from '../ini/legacySkinDecoder.ts'
import { LegacySkinLayer } from './LegacySkinLayer.ts'

/** `Beatmap.comboColours` 没有 alpha 分量（`SkinSource` 契约本就无 alpha），补一个恒 255 的
 *  alpha 只是为了满足 `resolveComboColours` 的 `LegacyColour` 形状要求。 */
function withOpaqueAlpha(colours: readonly { r: number; g: number; b: number }[]): LegacyColour[] {
  return colours.map((c) => ({ r: c.r, g: c.g, b: c.b, a: 255 }))
}

/** 把 `.osu` 当皮肤配置解码时整段跳过的段：这三段的行只会落进平铺配置表、没有任何查找用得到，大谱面里可能有几十万行。 */
const OSU_SECTIONS_NOT_SKIN_CONFIG: ReadonlySet<string> = new Set(['Events', 'TimingPoints', 'HitObjects'])

/**
 * 从一份已解压的 `.osz` 归档 + 其中一个已解析难度构造谱面自带素材层。**不抛出**——`.osu` 没有声明连击色是正常情况
 * （`getComboColour` 会返回 `null`，调用方据此继续往下一层要）；归档里找不到 `difficultyFilename` 的字节时，这一层不答任何配置键，贴图查找照常。
 *
 * `difficultyFilename` 是本局难度在归档里的文件名（`archive.difficulties` 的键，游玩屏已有的 `difficultyFilename`）：配置取这份 `.osu`，不是集里第一份。必填，漏传过不了 `tsc`。
 */
export function buildBeatmapSkinLayer(archive: BeatmapArchive, beatmap: Beatmap, difficultyFilename: string): LegacySkinLayer {
  const osuBytes = getArchiveFile(archive, difficultyFilename)
  const ini = osuBytes === undefined ? null : parseSkinIni(new TextDecoder('utf-8').decode(osuBytes), { onWarning: () => {}, skipSections: OSU_SECTIONS_NOT_SKIN_CONFIG })
  const comboColours = resolveComboColours(withOpaqueAlpha(beatmap.comboColours), false)

  return new LegacySkinLayer({ files: archive.files, ini, comboColours, allowHighResolutionSprites: false, allowManiaConfigLookups: false, allowVersionLookups: false, fileIndex: 'path' })
}
