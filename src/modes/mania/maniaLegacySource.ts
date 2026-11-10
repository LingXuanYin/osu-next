// 旧版舞台组件从哪来（D312 的判据）：用户 `.osk`、谱面，还是内置。纯函数，不 import Pixi。
// 接线归段 C（39k 票面「第一阶段审查」裁定 1、4）。本函数只决定来源、配置、Version，不读贴图。
//
// 官方依据（pinned-b11b274d，参照树只读）：
//   - 导入了 `.osk` 的用户层：谱面层不答 mania 配置，`osu.Game/Skinning/LegacyBeatmapSkin.cs:21` `AllowManiaConfigLookups => false`，
//     组件与配置都由用户层答。
//   - 谱面层有 `mania-key1` 时整套旧版组件启用：`osu.Game.Rulesets.Mania/Skinning/Legacy/ManiaLegacySkinTransformer.cs:26`（IsProvidingLegacyResources）、
//     `:76-80`（hasKeyTexture 查 KeyImage 缺省 `mania-key1`），`:142-143` 的门。
//     `osu.Game/Skinning/BeatmapSkinProvidingContainer.cs:51-67`：谱面提供资源、而用户皮肤不是旧版时，查找链里再插入 classic 默认皮肤；
//     这是票面裁定 1 的偏离所对应的那一路，本仓不插 classic（见下）。
//   - 谱面层不答 `Version`：`osu.Game/Skinning/LegacyBeatmapSkin.cs:71-86`（Version 查找直接返回 null）。
//     所以谱面来源的 Version 取 classic 层的 2.7：`osu.Game/Skinning/DefaultLegacySkin.cs:50`（`Configuration.LegacyVersion = 2.7m`）。
//
// 票面裁定 1 的偏离（不登记，照裁定办）：谱面只带连击字体、没有 `mania-key1` 时，官方由 classic 层答出整套旧版舞台；
// 本仓保持内置（classic 资源不能用，见 CLAUDE.md「素材版权边界」）。谱面有 `mania-key1` 但缺别的图时，那几张逐张回落到内置图，
// 不回落到用户层。与 39f 裁定 4、17b「S2b 审查」裁定 6 同一取舍。

import { createDefaultManiaConfig, type LegacyManiaSkinConfig } from '../../skin/ini/legacyManiaSkinDecoder.ts'

/** 谱面来源时覆盖的 Version（`DefaultLegacySkin.cs:50` 的 classic 层值）；其余来源不覆盖（返回 null）。 */
export const BEATMAP_SOURCE_VERSION = 2.7

export type ManiaLegacySourceKind = 'user' | 'beatmap' | 'builtin'

export interface ManiaLegacySource {
  readonly source: ManiaLegacySourceKind
  /** 要用的 mania 配置：用户来源为用户层那份；谱面来源为 `createDefaultManiaConfig(keys)`；内置为 null。 */
  readonly config: LegacyManiaSkinConfig | null
  /** 要覆盖的 Version：谱面来源为 2.7，其余为 null（不覆盖）。 */
  readonly versionOverride: number | null
  /**
   * 整套旧版舞台组件（列光、舞台边、判定线、打击光……）启用与否，即官方的门 `isLegacySkin && hasKeyTexture`
   * （`ManiaLegacySkinTransformer.cs:142-143`）。用户来源看用户层的 hasKeyTexture；谱面来源恒为真（来源本身就由谱面层有 `mania-key1` 成立）；内置恒为假。
   * 用户来源的门为假是已知偏离：官方此时用户层对所有 mania 组件答 null、整套交给 classic 层（不可抄），本仓保持 39h 的逐元素回落，不启用这些组件。
   */
  readonly components: boolean
}

/**
 * 决定旧版舞台组件的来源。
 *
 * - 导入了 `.osk`（`userConfig` 非 null）：来源是用户，配置是传进来的那份，不看谱面（`LegacyBeatmapSkin.cs:21`）。
 * - 没导入、「谱面皮肤」开着、谱面有 `mania-key1`：来源是谱面，配置是默认配置，Version 2.7。
 * - 其余：内置。
 *
 * `beatmapHasKeyTexture` 是谱面层能否查到 `mania-key1`（官方 `hasKeyTexture`，`ManiaLegacySkinTransformer.cs:76-80`）。
 */
export function resolveManiaLegacySource(args: {
  keys: number
  userConfig: LegacyManiaSkinConfig | null
  /** 用户层的 hasKeyTexture：`[Mania]` 段声明了 `KeyImage0` 就看它所指的图（逐帧 `{名}-0` 或单张 `{名}` 都算有），没声明看 `mania-key1`（`ManiaLegacySkinTransformer.cs:76-80`）。 */
  userHasKeyTexture: boolean
  beatmapHasKeyTexture: boolean
  beatmapSkinEnabled: boolean
}): ManiaLegacySource {
  if (args.userConfig !== null) {
    return { source: 'user', config: args.userConfig, versionOverride: null, components: args.userHasKeyTexture }
  }
  if (args.beatmapSkinEnabled && args.beatmapHasKeyTexture) {
    return { source: 'beatmap', config: createDefaultManiaConfig(args.keys), versionOverride: BEATMAP_SOURCE_VERSION, components: true }
  }
  return { source: 'builtin', config: null, versionOverride: null, components: false }
}
