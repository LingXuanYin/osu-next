// 皮肤纹理 → Pixi Texture 的桥接层，taiko 自己的一份（与 `src/modes/osu/skinTextureBridge.ts`
// 逐字同构，但故意不共享——那个文件属于 osu! 模式所有，本票不允许触碰 `src/modes/osu/`；两份
// 小文件的重复优于跨模式引入一个隐性依赖）。见那个文件头注释解释"为什么不能直接 `Texture.from(url)`"
// 与"为什么用已解码的 `HTMLImageElement` 而不是字符串 data URI"。

import type { Texture } from 'pixi.js'
import { skinTextureFromImage } from '../../skin/loadImageTexture.ts'
import { currentSkin, onSkinChanged, registerSkinSwapParticipant } from '../../skin/currentSkin.ts'
import type { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import { cropTextureToMaxDisplaySize } from '../../skin/legacyTextureSize.ts'
import { retireTextureSet, TextureOwner, type DisposableTextureSet, type LazyTextureSet, type OwnedTextureScope } from '../shared/textureSetRetirement.ts'
import { greyscaleTextureFromImage } from '../../skin/legacyGreyscaleTexture.ts'
import { legacyFontMaxDisplaySize, legacyFontOverlap, legacyFontPrefix, legacyGlyphTextureNames } from '../../skin/legacyFont.ts'
import { loadLegacyGlyphTable, type LegacyGlyphTexture } from '../../skin/legacyGlyphTexture.ts'

/** 官方 `maxSize` 的上限（`LegacySkinExtensions.cs:86-87`、`:102-103` 的 `WithMaximumSize`）——只有 `LegacyCirclePiece` 系
 *  （`taiko-don`/`taiko-kat`/`taiko-hit-overlay`/`taiko-big`/`taiko-big-overlay`）才裁，`max_circle_sprite_size=160`
 *  （`LegacyCirclePiece.cs:26`，经 `GetAnimation(…, maxSize:)` 传入）。下面这些**完全不裁**（`Infinity`）：官方只调用
 *  裸 `GetTexture`（不传 `maxSize`，裁切只在 `GetTextures` 收到 `maxSize` 时发生）：
 *  - 既有：`taiko-rollbody`（→`taiko-roll-middle`）、`taiko-roll-end`（尾盖，18d）、`taiko-swell`（→`spinner-osu`），
 *    `LegacyDrumRoll.cs:54,60`、`LegacySwell.cs:101`；
 *  - 39j 2a 新增：鼓面 `taiko-bar-left`/`taiko-drum-outer`/`taiko-drum-inner`（`LegacyInputDrum.cs:39,126,127`），
 *    判定圈 `taiko-hit-target`（`TaikoLegacyHitTarget.cs:38`）与 `taiko-approach`（`:30`），轨道条 `taiko-bar-right`
 *    与 `taiko-bar-right-glow`（`TaikoLegacyPlayfieldBackgroundRight.cs:31`、`:37`），摇铃 `taiko-swell-warning`/
 *    `taiko-swell-circle`/`taiko-swell-approach`（`LegacySwell.cs:54`、`:77`、`:84`），卷轴 `taiko-slider`/
 *    `taiko-slider-fail`（`LegacyTaikoScroller.cs:122`、`:123`），kiai 光 `taiko-glow`（`LegacyKiaiGlow.cs:31`），
 *    鼓卷 tick `taiko-roll-tick`（`sliderscorepoint`，`GetAnimation(…, false, false)` 不传 `maxSize`，`TaikoLegacySkinTransformer.cs:138`）；
 *    18b 段 A 新增的旧版小节线 `taiko-barline`（`LegacyBarLine.cs:17`，裸 `GetTexture`），不传 `maxSize`。
 *  48e：旧版命中爆炸（`taiko-hit0/100/300` 与强击 `…k`，可以是帧序列）不经这里取，由渲染器的 `loadLegacyExplosions` 逐层取、同样不裁切。 */
// 导出只为单测（`skinTextureBridge.test.mts`）；生产代码只在本文件内调用。
export function maxDisplaySizeFor(elementName: string): number {
  switch (elementName) {
    case 'taiko-rollbody':
    case 'taiko-roll-end':
    case 'taiko-swell':
    case 'taiko-bar-left':
    case 'taiko-drum-outer':
    case 'taiko-drum-inner':
    case 'taiko-hit-target':
    case 'taiko-approach':
    case 'taiko-bar-right':
    case 'taiko-bar-right-glow':
    case 'taiko-swell-warning':
    case 'taiko-swell-circle':
    case 'taiko-swell-approach':
    case 'taiko-slider':
    case 'taiko-slider-fail':
    case 'taiko-glow':
    case 'taiko-roll-tick':
    case 'taiko-barline':
    case 'taiko-glyph-chevron':
    case 'taiko-glyph-asterisk':
      return Infinity
    default:
      return 160
  }
}

function decodeImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`taiko skinTextureBridge: failed to decode texture data URI for "${url.slice(0, 32)}..."`))
    img.src = url
  })
}

/** 48u：一套按某一份合成皮肤解出来的纹理（见 osu 那份 `OsuSkinTextures`）。 */
export class TaikoSkinTextures implements DisposableTextureSet, LazyTextureSet {
  readonly skin: ComposedSkin
  /** 175：这一套创建的全部纹理（含裁切、灰阶转换出来的），换掉之后由 `dispose` 销毁。 */
  readonly #owner = new TextureOwner()
  #scoreFont: Promise<SkinScoreFont> | null = null
  readonly #cache = new Map<string, Promise<Texture>>()
  readonly #resolved = new Map<string, Texture>()

  constructor(skin: ComposedSkin) {
    this.skin = skin
  }

  get(elementName: string): Promise<Texture> {
    const cached = this.#cache.get(elementName)
    if (cached) return cached

    const url = this.skin.getTextureUrl(elementName)
    if (!url) {
      const failed = Promise.reject(new Error(`taiko skinTextureBridge: default skin has no texture for "${elementName}"`))
      this.#cache.set(elementName, failed)
      return failed
    }

    const promise = decodeImage(url).then((img) => {
      // 39j：命中的文件在官方灰阶名单里（`LegacyTextureLoaderStore.cs:56-72`）时，载入就转灰阶，之后才被着色（音符圈的 don / kat 着色乘灰度，右条不着色）。
      const rawTexture = this.#owner.track(this.skin.getTextureGreyscale(elementName) ? greyscaleTextureFromImage(img) : skinTextureFromImage(img))
      // 39d 修复轮 2：见 `src/modes/osu/skinTextureBridge.ts` 同一处头注释——裁切只对真的从导入
      // 皮肤解析到的贴图生效，默认皮肤的 `RASTER_SCALE=3` 光栅化不是 legacy 的 `@2x`，`scale===
      // undefined` 时不裁。taiko 默认鼓点因为裁到 160（比 osu 的 256 上限更小）此前裁得更狠，
      // 圆形贴图裁掉外圈后中心只剩纯色方形区域，肉眼看起来像直角方块——A/B 实测复现，见
      // `.tmp/39d-fix-r2.md`。
      const scale = this.scale(elementName)
      const texture = scale === undefined ? rawTexture : cropTextureToMaxDisplaySize(rawTexture, scale, maxDisplaySizeFor(elementName))
      if (texture !== rawTexture) this.#owner.track(texture, false)
      // 销毁之后才解完的（发起方还拿着它）不再记进这一套。
      if (!this.#owner.disposed) this.#resolved.set(elementName, texture)
      return texture
    })
    this.#cache.set(elementName, promise)
    return promise
  }

  getSync(elementName: string): Texture {
    const texture = this.#resolved.get(elementName)
    if (!texture) {
      throw new Error(`taiko skinTextureBridge: "${elementName}" was not preloaded — call and await getSkinTexture() first`)
    }
    return texture
  }

  /** 见模块函数 `getSkinTextureScale`（问的是这一套自己的皮肤）。 */
  scale(elementName: string): number | undefined {
    return this.skin.getTextureScale(elementName)
  }

  /** 175：摇铃剩余次数用的分数字体，属于这一套：同一套里只解一次，字形纹理登记在这一套名下，换掉之后随它一起销毁。 */
  scoreFont(): Promise<SkinScoreFont> {
    if (!this.#scoreFont) {
      const loading = loadScoreFont(this.skin, (texture) => this.#owner.track(texture))
      this.#scoreFont = loading
      // 失败不缓存：下一局重新取。
      loading.catch(() => {
        if (this.#scoreFont === loading) this.#scoreFont = null
      })
    }
    return this.#scoreFont
  }

  /** 179：属于这一套、但不是按逻辑名单张取的部件（旧版命中爆炸）的懒取：同一个 `key` 在这一套里只加载一次，解出的纹理登记在这一套名下，随它退役。 */
  lazy<T>(key: string, load: (scope: OwnedTextureScope) => Promise<T>): Promise<T> {
    return this.#owner.once(key, () => load(this.#owner))
  }

  /** 175：销毁这一套创建的全部纹理（含源图）。只在这一套已被换下、且渲染过帧之后调用（`retireTextureSet`）。 */
  dispose(): void {
    this.#owner.destroyAll()
    this.#resolved.clear()
    this.#scoreFont = null
  }

  names(): string[] {
    return [...this.#cache.keys()]
  }
}

/** 在用的那一套。39b 号票——皮肤切换后按 elementName 缓存的纹理必须失效，否则要刷新页面才能看到新皮肤的纹理：换一套新的。 */
let live = new TaikoSkinTextures(currentSkin)
const stagedSets = new Map<ComposedSkin, TaikoSkinTextures>()

/** 175：换上新的一套，被换下的旧套在渲染过帧之后销毁（见 osu 那份 `replaceLive`）。 */
function replaceLive(next: TaikoSkinTextures): void {
  const previous = live
  live = next
  if (previous !== next) retireTextureSet(previous)
}

onSkinChanged(() => {
  replaceLive(new TaikoSkinTextures(currentSkin))
})

/** 48u：按某一份合成皮肤取纹理的那一套（同 osu 那份 `skinTexturesFor`）。 */
export function skinTexturesFor(skin: ComposedSkin): TaikoSkinTextures {
  if (skin === currentSkin || skin === live.skin) return live
  let set = stagedSets.get(skin)
  if (!set) {
    set = new TaikoSkinTextures(skin)
    stagedSets.set(skin, set)
  }
  return set
}

/** 175：作废的预载（没有上屏）：渲染器的预载也可能拿着它的纹理，所以同样过帧再销毁。 */
function discardStaged(skin: ComposedSkin): void {
  const set = stagedSets.get(skin)
  stagedSets.delete(skin)
  if (set && set !== live) retireTextureSet(set)
}

// 48u：两段式换层的纹理那一层（`order` 0，先于渲染器提交），同 osu 那份。
registerSkinSwapParticipant(
  {
    async prepare(skin) {
      const set = skinTexturesFor(skin)
      await Promise.all(live.names().map((name) => set.get(name).then(noop, noop)))
    },
    commit(skin) {
      const set = skinTexturesFor(skin)
      stagedSets.delete(skin)
      replaceLive(set)
    },
    abort(skin) {
      discardStaged(skin)
    },
  },
  0,
)

function noop(): void {}

export function getSkinTexture(elementName: string): Promise<Texture> {
  return live.get(elementName)
}

/** 同步取一份已确认加载完毕的纹理——只应该在 `await getSkinTexture()` 之后调用，见
 *  `src/modes/osu/skinTextureBridge.ts` 同名函数的头注释。 */
export function getSkinTextureSync(elementName: string): Texture {
  return live.getSync(elementName)
}

/**
 * 39d 号票：这个元素当前是否来自导入的 legacy 皮肤（谱面层/玩家层），而不是内置默认皮肤——
 * currentSkin.getTextureScale?.(elementName) 只在真的从 legacy 层解析到这个元素时才返回
 * 定义值（1 或 2，@2x 倍率），DefaultSkin 完全不实现这个可选方法，天然只在导入皮肤命中时
 * 有定义值。调用方用这个信号分支：有定义值 => 按贴图自身显示尺寸画；undefined => 保留原有的
 * 几何公式（不读贴图尺寸），对应官方"legacy 皮肤才按贴图尺寸画、lazer 默认皮肤走完全不同的
 * 渲染类"这条真实架构区分。
 */
export function getSkinTextureScale(elementName: string): number | undefined {
  return currentSkin.getTextureScale?.(elementName)
}

/** 39j：皮肤的 `Version`（官方 `LegacySetting.Version`，没有 `skin.ini` 的 `.osk` 取最新 2.7，谱面自带层不答，D313 / D339）。没有答案时返回 undefined（官方 `null >= 2.1m` 为假）。 */
export function getSkinVersion(skin: ComposedSkin = currentSkin): number | undefined {
  return skin.getConfig<number>('Version')
}

/** 皮肤的分数字体（官方 `LegacyFont.Score`）：前缀、字距与 `0-9 , . % x PP ?` 的字形表（缺的记 null，只读皮肤，没有就是没有）。摇铃的剩余次数用它（`LegacySwell.cs:90`）。 */
export interface SkinScoreFont {
  readonly prefix: string
  readonly overlap: number
  readonly glyphs: Map<string, LegacyGlyphTexture | null>
}

/** 取某一份皮肤的分数字体：它属于那一份皮肤对应的那一套纹理（`skinTexturesFor`），随那一套退役（175）。 */
export function loadSkinScoreFont(skin: ComposedSkin = currentSkin): Promise<SkinScoreFont> {
  return skinTexturesFor(skin).scoreFont()
}

async function loadScoreFont(skin: ComposedSkin, track: (texture: Texture) => Texture): Promise<SkinScoreFont> {
  const overlapRaw = Number.parseFloat(skin.getConfig<string>('ScoreOverlap') ?? '')
  const fonts = { scorePrefix: skin.getConfig<string>('ScorePrefix'), scoreOverlap: Number.isFinite(overlapRaw) ? overlapRaw : undefined }
  const prefix = legacyFontPrefix('score', fonts)
  const overlap = legacyFontOverlap('score', fonts)
  // 分数字体的字形没有显示上限（`legacyFontMaxDisplaySize('score')` 为 undefined）。
  const glyphs = await loadLegacyGlyphTable(skin, legacyGlyphTextureNames(prefix), legacyFontMaxDisplaySize('score'), { loadTexture: async (url) => track(skinTextureFromImage(await decodeImage(url))) })
  return { prefix, overlap, glyphs }
}
