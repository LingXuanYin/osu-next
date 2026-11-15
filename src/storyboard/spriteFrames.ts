// 37c：故事板精灵「用哪些帧、从哪取」——`UseSkinSprites`（故事 436）与帧数 ≤ 0 的动画（D374）。纯函数，不碰 DOM / 渲染 / 皮肤实现；
// 皮肤只通过 `SkinSpriteLookup.has` 被问「有没有这张图」。结果是缓存键列表（`StoryboardTextureCache` 的键）：故事板自己的文件用原路径，
// 来自皮肤的帧用 `SKIN_KEY_PREFIX + 皮肤里的素材名（不含扩展名）`，缓存据前缀决定去哪取字节（`textureCache.ts`）。
//
// ── 官方规则表（`pinned-b11b274d`）──────────────────────────────────────────────────────────
// | 规则 | 出处 |
// | --- | --- |
// | 声明：`[General]` 里 `UseSkinSprites: 1`，`.osu` 与 `.osb` 都读，后读到的行覆盖先读到的；官方只有 Sprite 与 Animation 看这个标志，采样 / 视频不看 | `LegacyStoryboardDecoder.cs:80-86`、`Storyboard.cs:27`、`DrawableStoryboardSample.cs`（无） |
// | 普通精灵：`UseSkinSprites` 为真时 `skin.GetTexture(Sprite.Path) ?? textureStore.Get(Sprite.Path)`——皮肤里有就用皮肤的，没有才用故事板自己的文件；为假只用故事板自己的 | `DrawableStoryboardSprite.cs:108-131` |
// | 皮肤换了（`SourceChanged`）重新取，并把尺寸强制设成贴图的显示尺寸（`@2x` 的图显示成一半）；本仓游玩中换玩家皮肤挂起到离开游玩，改「谱面皮肤」「谱面颜色」即时生效（48u：场景按目标开关另建一份帧计划，预载完再换上，`GameplayScene.prepareSkinSwap`） | `DrawableStoryboardSprite.cs:112-130` |
// | 「皮肤」= 游玩的 `ISkinSource`：谱面皮肤层（「谱面皮肤」开着时，谱面目录里的文件）→ 玩家当前皮肤 → 内置默认 | `Player.cs:289-304`（`RulesetSkinProvidingContainer`） |
// | 皮肤里按完整相对路径匹配文件（忽略大小写），扩展名缺省时补 png / jpg；先试 `@2x` 再试原图 | `RealmBackedResourceStore.cs:48-56`、`ResourceStore.cs:148-156`、`LegacySkin.cs:545-578` |
// | 动画：`UseSkinSprites` 为真时用 `skin.GetTextures(去扩展名的路径, animatable: true, 分隔符 "")`：取 `{名}0`、`{名}1`… 直到取不到，**忽略 FrameCount**；一张帧都没有则退到单张 `{名}`；皮肤里什么都没有才用故事板自己的 FrameCount 张 | `DrawableStoryboardAnimation.cs:119-125`、`:142-159`、`LegacySkinExtensions.cs:58-109` |
// | 动画用故事板自己的文件：`for (i = 0; i < FrameCount; i++)`，帧路径是 `Path.Replace(".", $"{i}.")`（每一帧都带序号，含第 0 帧） | `DrawableStoryboardAnimation.cs:161-168` |
// | 帧数 ≤ 0 的动画：循环不执行，`TextureAnimation` 没有帧，精灵没有贴图，不画；生命周期与命令照常求值 | `DrawableStoryboardAnimation.cs:161-168`、`:88-89`（`LifetimeStart` / `LifetimeEnd` 与命令不看贴图） |
//
// 已知简化：
// - 皮肤层是本仓的 `ComposedSkin`：谱面皮肤层按完整相对路径索引（48t，与官方一致），带目录的精灵路径（`sb/x`）命中谱面目录里的 `sb/x.png`；
//   玩家 `.osk` 层仍按小写文件名索引、不记目录（官方按完整相对路径），带目录的路径整条拿去问，所以那一层只有名字里就带这个目录的才会命中；
//   扩展名只看「去掉扩展名后的名字」，故事板路径写 `.png` 而皮肤里是 `.jpg` 时本仓也算命中（官方不算）。
// - 动画的各帧各自去问整条皮肤链，不像官方那样锁定第一个提供者（`FindProvider`）；只有「各帧分散在不同层」这种病态情形会不同。
// - 内置默认层只认本仓内置素材的逻辑名（官方的默认皮肤有一整套 `ppy.osu.Game.Resources` 里的素材，不可抄），所以名字碰巧是官方默认皮肤素材、
//   而玩家皮肤又没有的精灵，官方会用默认皮肤的图，本仓回落到故事板自己的文件。

import type { StoryboardSprite } from './types.ts'
import { framePath } from './layout.ts'

/** 来自皮肤的帧的缓存键前缀。冒号不会出现在归档内的相对路径里，不会与故事板自己的文件撞键。 */
export const SKIN_KEY_PREFIX = 'skin:'

/** 皮肤链的最小查询面：这张图（名字不含扩展名）有没有。 */
export interface SkinSpriteLookup {
  has(name: string): boolean
}

/** `Path.ChangeExtension(path, null)`：去掉最后一段文件名的扩展名，目录名里的点不算。 */
export function stripExtension(path: string): string {
  const dot = path.lastIndexOf('.')
  return dot > path.lastIndexOf('/') ? path.slice(0, dot) : path
}

function folderFrames(sprite: StoryboardSprite): string[] {
  if (sprite.kind !== 'animation') return [sprite.path]
  const out: string[] = []
  for (let i = 0; i < sprite.frameCount; i++) out.push(framePath(sprite.path, true, i))
  return out
}

/**
 * 这个精灵画哪些帧，按帧序给缓存键。`skin` 为 `null` 表示不走皮肤（故事板没声明 `UseSkinSprites`，或没有皮肤可问）。
 * `skinKeyPrefix`：皮肤帧的键前缀，缺省 `SKIN_KEY_PREFIX`。48u：游玩中换层后的皮肤帧用带代数的前缀（`skinKeyPrefixOf`），与换层前同名的皮肤帧不共用缓存条目。
 */
export function spriteFrameKeys(sprite: StoryboardSprite, skin: SkinSpriteLookup | null, skinKeyPrefix: string = SKIN_KEY_PREFIX): readonly string[] {
  if (skin) {
    const base = stripExtension(sprite.path)
    if (sprite.kind === 'animation') {
      const frames: string[] = []
      while (skin.has(base + frames.length)) frames.push(`${skinKeyPrefix}${base}${frames.length}`)
      if (frames.length > 0) return frames
    }
    if (skin.has(base)) return [`${skinKeyPrefix}${base}`]
  }
  return folderFrames(sprite)
}

/** 48u：第 `generation` 次换层后的皮肤帧键前缀（第 0 代就是 `SKIN_KEY_PREFIX`）。代数夹在两个冒号之间：冒号不会出现在素材名里，所以 `skin:` 之后、第一个冒号之前的数字只可能是代数。 */
export function skinKeyPrefixOf(generation: number): string {
  return generation === 0 ? SKIN_KEY_PREFIX : `${SKIN_KEY_PREFIX}${generation}:`
}

/** `skin:` 之后的部分（`textureCache.ts` 交给皮肤源的名字）拆成代数与素材名；第 0 代没有代数。 */
export function splitSkinKeyName(rest: string): { generation: number; name: string } {
  const match = /^(\d+):/.exec(rest)
  return match ? { generation: Number(match[1]), name: rest.slice(match[0].length) } : { generation: 0, name: rest }
}

/** 一份故事板的帧计划：同一个精灵对象的结果只算一次（渲染循环每帧都问，不重算、不分配）。 */
export class StoryboardFramePlan {
  readonly #skin: SkinSpriteLookup | null
  readonly #skinKeyPrefix: string
  readonly #cache = new WeakMap<StoryboardSprite, readonly string[]>()

  constructor(skin: SkinSpriteLookup | null, skinKeyPrefix: string = SKIN_KEY_PREFIX) {
    this.#skin = skin
    this.#skinKeyPrefix = skinKeyPrefix
  }

  framesOf(sprite: StoryboardSprite): readonly string[] {
    let frames = this.#cache.get(sprite)
    if (!frames) {
      frames = spriteFrameKeys(sprite, this.#skin, this.#skinKeyPrefix)
      this.#cache.set(sprite, frames)
    }
    return frames
  }
}
