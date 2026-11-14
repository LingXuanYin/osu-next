// 谱面自带素材层——官方 `LegacyBeatmapSkin` 语义：同一份 `.osz` 归档根目录下与 `.osu` 并排放着的
// 贴图文件（含内嵌贴图），加上 `.osu` 本身 `[Colours]` 段解析出的连击色。复用 `LegacySkinLayer`
// 的文件探测逻辑（`@2x`/扩展名探测）——这正是"谱面自带贴图覆盖"与"玩家 `.osk`
// 导入"结构上是同一件事，只是文件表来源不同"这条设计意图的落地。
//
// 48t：谱面层按**完整相对路径**索引文件（`fileIndex: 'path'`，大小写不敏感、分隔符统一为 `/`），不是玩家 `.osk` 层那种「小写文件名、忽略目录」：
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
// 据此对 mania 配置查找直接 `break`、交给下一层。谱面归档里内嵌的 `skin.ini` 即使写了 `[Mania]`
// 段也**不生效**，mania 的列宽/判定线只可能来自玩家导入的 `.osk`。39b 曾把这些段解析进来、
// 并有单测断言它生效——那条单测断言的是非官方行为；39c 核实方在云端复现出「只导入谱面、不导入
// 皮肤，mania 列宽也变了」之后翻正。
//
// 第四处区别：`LegacyBeatmapSkin.cs:71-87` 对 `LegacySetting.Version` 一律不答（`allowVersionLookups: false`，
// 见 `LegacySkinLayer.ts` 的选项注释）。谱面归档的 `skin.ini` 不论写没写 `Version`（没写时解码成 1.0），这一层都不报
// 版本号，版本交给玩家皮肤或内置默认；否则 `ComposedSkin.getConfig` 先问谱面层，会盖掉玩家皮肤的版本（D339）。

import type { BeatmapArchive } from '../../beatmap/osz.ts'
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

function findEmbeddedSkinIniText(files: ReadonlyMap<string, Uint8Array>): string | null {
  for (const [path, bytes] of files) {
    if (path.toLowerCase().endsWith('skin.ini')) {
      try {
        return new TextDecoder('utf-8').decode(bytes)
      } catch {
        return null
      }
    }
  }
  return null
}

/**
 * 从一份已解压的 `.osz` 归档 + 其中一个已解析难度构造谱面自带素材层。**不抛出**——归档里没有
 * 内嵌 `skin.ini`（绝大多数谱面集）是正常情况，不是错误；`.osu` 没有声明连击色同样正常
 * （`getComboColour` 会返回 `null`，调用方据此继续往下一层要）。
 */
export function buildBeatmapSkinLayer(archive: BeatmapArchive, beatmap: Beatmap): LegacySkinLayer {
  const iniText = findEmbeddedSkinIniText(archive.files)
  const ini = iniText !== null ? parseSkinIni(iniText, { onWarning: () => {} }) : null
  const comboColours = resolveComboColours(withOpaqueAlpha(beatmap.comboColours), false)

  return new LegacySkinLayer({ files: archive.files, ini, comboColours, allowHighResolutionSprites: false, allowManiaConfigLookups: false, allowVersionLookups: false, fileIndex: 'path' })
}
