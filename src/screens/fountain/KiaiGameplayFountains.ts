// 05c：游玩内 kiai 星幕喷泉（官方 `KiaiGameplayFountains`，挂在 `Player` 的底层组里，`Player.cs:454`）的 Pixi 外壳。
// 触发、粒子运动学、发射音的逻辑都在可单测的纯模块里（`gameplayFountain.ts`、`../../audio/starFountainSounds.ts`）；这里只做三件事：
//   1. 把逻辑核每帧算出的粒子画成 Pixi 精灵（加法混合，官方 `ParticleSpewer` 的 `Blending.Additive`）；
//   2. 按皮肤链取粒子贴图（`fountainTexture.ts`），取不到用自绘粒子；
//   3. 把每次发射接到发射音，把游玩时钟的暂停接到循环音。
//
// 画在哪：`GameplayScene.fountainRoot`——故事板（Overlay 以外的图层）之上、玩法根（物件、判定、光标）之下，见该文件头注释；故事板的 Overlay 层与 HUD 画在它之上。
// 为什么是 Pixi 而不是主菜单喷泉那样的 DOM 层：游玩画面（背景、故事板、玩法）是同一块不透明画布，DOM 元素只能盖在整块画布之上，夹不进「故事板与玩法之间」。
//
// 时间：全部跟谱面时钟（`update` 的 `trackTimeMs`）。暂停时钟定格，粒子与发射窗口一起定格（官方挂在游玩时钟之下，`Time.Current` 是游玩时钟）。

import { Container, Sprite, type Texture } from 'pixi.js'
import type { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { createStarFountainSoundOutput } from '../../audio/starFountainSoundOutput.ts'
import { StarFountainSounds, type StarFountainSoundOutput } from '../../audio/starFountainSounds.ts'
import { loadImageTexture } from '../../skin/loadImageTexture.ts'
import { GameplayKiaiFountainsCore } from './gameplayFountain.ts'
import { FOUNTAIN_STAR_DISPLAY_SIZE, pickFountainStarSource, type FountainTextureLookup } from './fountainTexture.ts'

export interface KiaiGameplayFountainsOptions {
  /** `GameplayScene.fountainRoot`。 */
  readonly root: Container
  /** 画布当前的宽高（CSS 像素）；每帧现取，窗口大小变了喷泉原点跟着变。 */
  readonly size: () => { readonly width: number; readonly height: number }
  /** 当前游玩谱面的控制点（kiai 区间的来源）。 */
  readonly controlPoints: ControlPointInfo
  /** 设置 `starFountains`，每帧现取。 */
  readonly isEnabled: () => boolean
  /** 游玩区的皮肤链（谱面皮肤层在前、玩家 `.osk` 在后）。 */
  readonly skin: FountainTextureLookup
  /** 字节 → 纹理；默认走浏览器的图片解码，单测注入假实现。 */
  readonly loadTexture?: (url: string) => Promise<Texture>
  /** 发射音的输出端；默认接应用的音效总线，单测注入假实现。 */
  readonly soundOutput?: StarFountainSoundOutput
  readonly rng?: () => number
}

export class KiaiGameplayFountains {
  readonly #root: Container
  readonly #size: () => { readonly width: number; readonly height: number }
  readonly #isEnabled: () => boolean
  readonly #core: GameplayKiaiFountainsCore
  readonly #sounds: StarFountainSounds
  readonly #sprites: Sprite[] = []
  #texture: Texture | null = null
  /** 粒子的显示尺寸（缩放 1 时的像素边长）：自绘粒子固定 14，皮肤贴图是原生像素 / ScaleAdjust。 */
  #displayWidth: number = FOUNTAIN_STAR_DISPLAY_SIZE
  #displayHeight: number = FOUNTAIN_STAR_DISPLAY_SIZE
  #trackTimeMs = 0
  #disposed = false
  readonly #loadTexture: (url: string) => Promise<Texture>
  /** 48u：粒子贴图的代数。开局那一次与每次换层各取一个号，晚到的旧结果（号不是最新的）直接销毁，不覆盖新的。 */
  #textureToken = 0

  constructor(options: KiaiGameplayFountainsOptions) {
    this.#root = options.root
    this.#size = options.size
    this.#isEnabled = options.isEnabled
    this.#loadTexture = options.loadTexture ?? loadImageTexture
    // 发射间隔按发射时刻的谱面时钟差算（暂停时不走）。
    this.#sounds = new StarFountainSounds(() => this.#trackTimeMs, options.soundOutput ?? createStarFountainSoundOutput())
    this.#core = new GameplayKiaiFountainsCore({
      controlPoints: options.controlPoints,
      rng: options.rng,
      // 官方 `Shoot()` 在发射左右喷泉的同时调 `sounds.Play()`（`KiaiGameplayFountains.cs:73`）。
      onShoot: () => this.#sounds.play(),
    })
    const token = ++this.#textureToken
    void this.#decodeParticle(options.skin)
      .then((particle) => this.#install(particle, token))
      .catch((err) => {
        console.warn('[KiaiGameplayFountains] Particle texture failed to load, this run has no fountain particles', err)
      })
  }

  /**
   * 48u：游玩中改「谱面皮肤」「谱面颜色」，粒子贴图按新的皮肤链重取（官方 `StarFountain : SkinReloadableDrawable`，`SkinChanged` 里重设 `spewer.Texture`，`StarFountain.cs:31-35`）。
   * 解码完才返回；返回的函数在换层提交的同步块里换上（已在飞的粒子下一帧起画新图，`#draw` 每帧写 `sprite.texture`）。解码失败时保持原来的贴图。
   */
  async prepareSkinSwap(skin: FountainTextureLookup): Promise<() => void> {
    const token = ++this.#textureToken
    let particle: { texture: Texture; displayWidth: number; displayHeight: number }
    try {
      particle = await this.#decodeParticle(skin)
    } catch (err) {
      console.warn('[KiaiGameplayFountains] Particle texture failed to load after the skin switches changed, keeping the previous one', err)
      return () => undefined
    }
    return () => this.#install(particle, token)
  }

  async #decodeParticle(skin: FountainTextureLookup): Promise<{ texture: Texture; displayWidth: number; displayHeight: number }> {
    const load = this.#loadTexture
    let source = pickFountainStarSource(skin)
    let texture: Texture
    try {
      texture = await load(source.url)
    } catch (err) {
      // 皮肤里的 star2 是玩家给的文件，可能解不出来：回到自绘粒子，不让喷泉整个没有。
      if (!source.fromSkin) throw err
      console.warn('[KiaiGameplayFountains] star2 from the skin failed to decode, using the self-drawn particle instead', err)
      source = pickFountainStarSource({ getTextureUrl: () => null })
      texture = await load(source.url)
    }
    // 皮肤贴图：显示尺寸 = 原生像素 / ScaleAdjust；自绘粒子：固定 14。
    return {
      texture,
      displayWidth: source.fromSkin ? texture.width / source.scaleAdjust : FOUNTAIN_STAR_DISPLAY_SIZE,
      displayHeight: source.fromSkin ? texture.height / source.scaleAdjust : FOUNTAIN_STAR_DISPLAY_SIZE,
    }
  }

  /** 换上一份解好的粒子贴图；已销毁、或这一份不是最新取的（换层之后开局那一次才落地），就地销毁它。 */
  #install(particle: { texture: Texture; displayWidth: number; displayHeight: number }, token: number): void {
    if (this.#disposed || token !== this.#textureToken) {
      particle.texture.destroy(true)
      return
    }
    const old = this.#texture
    this.#texture = particle.texture
    this.#displayWidth = particle.displayWidth
    this.#displayHeight = particle.displayHeight
    if (old && old !== particle.texture) old.destroy(true)
  }

  /** 每帧调用一次，在渲染之前。`clockRunning`：游玩时钟是否在走（暂停为假）。 */
  update(trackTimeMs: number, clockRunning: boolean): void {
    if (this.#disposed) return
    this.#trackTimeMs = trackTimeMs
    this.#sounds.setPaused(!clockRunning)
    this.#core.update({ trackTimeMs, clockRunning, enabled: this.#isEnabled() })
    this.#sounds.update()
    this.#draw(trackTimeMs)
  }

  #draw(trackTimeMs: number): void {
    const texture = this.#texture
    const particles = texture === null ? [] : this.#core.sprites(trackTimeMs, this.#size())
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i]!
      let sprite = this.#sprites[i]
      if (!sprite) {
        sprite = new Sprite(texture!)
        sprite.anchor.set(0.5)
        // 官方 `ParticleSpewer`：`Blending = BlendingParameters.Additive`。
        sprite.blendMode = 'add'
        this.#root.addChild(sprite)
        this.#sprites.push(sprite)
      }
      sprite.texture = texture!
      sprite.visible = true
      sprite.position.set(p.x, p.y)
      sprite.scale.set((this.#displayWidth / texture!.width) * p.scale, (this.#displayHeight / texture!.height) * p.scale)
      sprite.rotation = p.angleRad
      sprite.alpha = p.alpha
    }
    for (let i = particles.length; i < this.#sprites.length; i++) this.#sprites[i]!.visible = false
  }

  /** 先于 `GameplayScene.dispose()` 调用（销毁顺序：渲染器、本对象、场景、Pixi 应用）。 */
  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#sounds.dispose()
    for (const sprite of this.#sprites) sprite.destroy()
    this.#sprites.length = 0
    this.#texture?.destroy(true)
    this.#texture = null
  }
}
