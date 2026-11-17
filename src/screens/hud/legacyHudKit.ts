// 39i：旧版 HUD 要用的皮肤素材，在游玩开始时一次装好（渲染期只读、不 await，同 39e 字体层的约定）。
//
// 每一件各装各的，装不全的那一件返回 null，HUD 对它画内置外观（逐件回落，故事 284、524）：
//   - 数字字体（分数 / 准确率 / 连击 / 按键计数）：`loadLegacyFontKit`（39e）；
//   - 血条：素材取自 `planHudSkin` 选出的那一层（官方 `FindProvider(有 scorebar-bg)`，`LegacyHealthDisplay.cs:39`）；
//   - 按键计数器：`inputoverlay-key`、`inputoverlay-background`、文字色 `InputOverlayText`（`LegacyKeyCounter.cs:96`、`LegacyKeyCounterDisplay.cs:58-63`）。
// 尺寸是显示尺寸 = 原生像素 / ScaleAdjust（`@2x` 命中为 2），单位是官方单位。

import type { SkinSource } from '../../skin/types.ts'
import { legacyFrameLengthMs } from '../../modes/osu/osuLegacyFeedbackCurves.ts'
import { Texture } from 'pixi.js'
import { TextureOwner } from '../../modes/shared/textureSetRetirement.ts'
import type { LegacyFontKind } from '../../skin/legacyFont.ts'
import { loadLegacyFontKit, type LegacyFontKit, type LegacyFontSkin } from '../../skin/legacyFontKit.ts'
import type { LegacyGlyphTexture } from '../../skin/legacyGlyphTexture.ts'
import { legacyDisplaySize } from '../../skin/legacyTextureSize.ts'
import { loadImageSize } from '../../skin/loadImageTexture.ts'
import type { LegacyHealthStyle, Rgb } from './legacyHealthModel.ts'

export interface LegacyImage {
  readonly url: string
  readonly width: number
  readonly height: number
}

/** 血条素材取自哪一层要问的：贴图、倍率、帧序列、`skin.ini` 帧率。 */
export type LegacyHealthLayer = Pick<SkinSource, 'getTextureUrl' | 'getTextureScale'> & {
  getAnimationFrameUrls(name: string): readonly string[]
  getConfig<T>(key: string): T | undefined
}

export interface LegacyHealthKit {
  readonly style: LegacyHealthStyle
  readonly bg: LegacyImage
  /** 填充条的逐帧动画（官方 `GetAnimation("scorebar-colour", true, true, applyConfigFrameRate: true)`）；没有帧序列时只有一张 `scorebar-colour`。 */
  readonly fillFrames: readonly LegacyImage[]
  readonly fillFrameMs: number
  /** 贴图名（`scorebar-ki` 等）→ 图；皮肤没有的不在表里（官方里那张贴图是空的，什么也不画）。 */
  readonly markers: ReadonlyMap<string, LegacyImage>
}

export interface LegacyKeyKit {
  readonly key: LegacyImage | null
  readonly background: LegacyImage | null
  /** `InputOverlayText`，皮肤没写是黑（`LegacyKeyCounterDisplay.cs:58`）。 */
  readonly textColour: Rgb
  /** `scoreentry-` 数字字体；皮肤没有时数字退回普通文字。 */
  readonly digits: LegacyFontKit | null
}

export interface LegacyHudKit {
  readonly score: LegacyFontKit | null
  readonly combo: LegacyFontKit | null
  readonly health: LegacyHealthKit | null
  readonly keys: LegacyKeyKit | null
}

/**
 * 179：HUD 的数字字体。HUD 是 DOM（字形用 `url` 铺 `<img>`），字形表里的 `texture` 只在装字形表时用来量尺寸、做裁切，之后没有任何读者：
 * 量完立刻把这次解出来的纹理全部销毁（`Texture.from(img)` 会把纹理登记进 Pixi 的全局缓存，不销毁就永远留在里面），字形里的 `texture` 换成共用的 `Texture.EMPTY`，不留指向已销毁纹理的引用。
 */
async function loadMeasuredFontKit(skin: LegacyFontSkin, kind: LegacyFontKind): Promise<LegacyFontKit | null> {
  const owner = new TextureOwner()
  try {
    const kit = await loadLegacyFontKit(skin, kind, { loadTexture: owner.loadImage })
    if (kit === null) return null
    const glyphs = new Map<string, LegacyGlyphTexture | null>()
    for (const [name, glyph] of kit.glyphs) {
      if (glyph) owner.trackCrop(glyph.texture)
      glyphs.set(name, glyph === null ? null : { ...glyph, texture: Texture.EMPTY })
    }
    return { ...kit, glyphs }
  } finally {
    owner.destroyAll()
  }
}

async function loadSized(url: string, scale: number): Promise<LegacyImage> {
  const size = legacyDisplaySize(await loadImageSize(url), scale)
  return { url, width: size.width, height: size.height }
}

async function loadNamed(layer: Pick<SkinSource, 'getTextureUrl' | 'getTextureScale'>, name: string): Promise<LegacyImage | null> {
  const url = layer.getTextureUrl(name)
  return url === null ? null : loadSized(url, layer.getTextureScale?.(name) ?? 1)
}

/** 血条（`LegacyHealthDisplay.cs:39-69`）：背景所在那一层有没有 `scorebar-marker` 定新旧式；填充条取逐帧 `scorebar-colour-N`，没有就取单张。 */
export async function loadLegacyHealthKit(layer: LegacyHealthLayer): Promise<LegacyHealthKit | null> {
  const bg = await loadNamed(layer, 'scorebar-bg')
  if (bg === null) return null
  const frameUrls = layer.getAnimationFrameUrls('scorebar-colour')
  const fillFrames: LegacyImage[] = []
  if (frameUrls.length > 0) {
    const scale = layer.getTextureScale?.('scorebar-colour-0') ?? 1
    for (const url of frameUrls) fillFrames.push(await loadSized(url, scale))
  } else {
    const single = await loadNamed(layer, 'scorebar-colour')
    if (single !== null) fillFrames.push(single)
  }
  if (fillFrames.length === 0) return null
  const style: LegacyHealthStyle = layer.getTextureUrl('scorebar-marker') !== null ? 'new' : 'old'
  const markers = new Map<string, LegacyImage>()
  for (const name of style === 'new' ? ['scorebar-marker'] : ['scorebar-ki', 'scorebar-kidanger', 'scorebar-kidanger2']) {
    const image = await loadNamed(layer, name)
    if (image !== null) markers.set(name, image)
  }
  return { style, bg, fillFrames, fillFrameMs: legacyFrameLengthMs(fillFrames.length, layer.getConfig<string>('AnimationFramerate')), markers }
}

/** 按键计数器（只在 osu / catch 的旧版容器里，`plan.keyCounter` 已经把关）。 */
export async function loadLegacyKeyKit(skin: LegacyFontSkin & Pick<SkinSource, 'getConfig'>): Promise<LegacyKeyKit> {
  const colour = skin.getConfig<Rgb>('InputOverlayText')
  return {
    key: await loadNamed(skin, 'inputoverlay-key'),
    background: await loadNamed(skin, 'inputoverlay-background'),
    textColour: colour === undefined ? { r: 0, g: 0, b: 0 } : { r: colour.r, g: colour.g, b: colour.b },
    digits: await loadMeasuredFontKit(skin, 'scoreEntry'),
  }
}

export interface LegacyHudKitRequest {
  readonly score: boolean
  readonly combo: boolean
  readonly health: LegacyHealthLayer | null
  readonly keys: boolean
}

/** 皮肤图是用户给的：解不开的那一件按「皮肤没给全」处理，回落内置外观，不拖垮别的件。 */
async function safely<T>(job: () => Promise<T | null>): Promise<T | null> {
  try {
    return await job()
  } catch {
    return null
  }
}

export async function loadLegacyHudKit(skin: LegacyFontSkin & Pick<SkinSource, 'getConfig'>, request: LegacyHudKitRequest): Promise<LegacyHudKit> {
  const health = request.health
  return {
    score: request.score ? await safely(() => loadMeasuredFontKit(skin, 'score')) : null,
    combo: request.combo ? await safely(() => loadMeasuredFontKit(skin, 'combo')) : null,
    health: health === null ? null : await safely(() => loadLegacyHealthKit(health)),
    keys: request.keys ? await safely(() => loadLegacyKeyKit(skin)) : null,
  }
}
