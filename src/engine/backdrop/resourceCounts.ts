// 36c 2a：游玩画面持有的 GPU / 场景资源的存活计数（只做计数，不拥有任何资源）。
// 用途：2b 的「连续进出游玩 3 次，资源回到基线」端到端用例通过 `__owGameplayResourceCounts` 钩子读它；
// 计数在资源**创建**与**销毁**的那一行成对增减，所以漏销毁会让计数停在基线以上。
// 与旧实现的对照：旧 DOM 版没有这些资源（`<img>` 由浏览器回收），所以没有可比的旧计数。

export type ResourceKind =
  /** `GameplayScene` 实例（含背景、两个故事板、纹理缓存）。 */
  | 'scenes'
  /** 背景模糊缓存的 `RenderTexture`。 */
  | 'renderTextures'
  /** 背景渐变兜底纹理。 */
  | 'fallbackTextures'
  /** 已解码、归 `StoryboardTextureCache` 或 `GameplayScene` 所有的图片纹理句柄（故事板素材 + 背景图）。 */
  | 'imageTextures'
  /** 故事板精灵壳（在场的与池里的都算）。 */
  | 'stageSprites'

const live: Record<ResourceKind, number> = { scenes: 0, renderTextures: 0, fallbackTextures: 0, imageTextures: 0, stageSprites: 0 }

export function trackResource(kind: ResourceKind, delta: 1 | -1): void {
  live[kind] += delta
}

/** 当前存活数的快照（拷贝，调用方改它不影响计数）。 */
export function resourceCounts(): Record<ResourceKind, number> {
  return { ...live }
}
