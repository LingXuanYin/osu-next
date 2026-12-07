// #198「对齐 stable」档 3：游玩里 stable 元素要用的皮肤素材，开局时（以及换皮肤、改开关时）一次装好，渲染期只读、不 await。
//
// 只查 `activeStableLegacyLayer()` 给的那一层（玩家导入的 `.osk`，`legacyFidelity.ts`）。素材统一走 `LegacySkinLayer` 的
// `getTextureUrl`、`getAnimationFrameUrls`、`getSampleUrl`；尺寸是显示尺寸 = 原生像素 / ScaleAdjust（`@2x` 命中为 2），单位是 stable 的 SD 像素
// （1024×768 画面里的 1 px，wiki「Skinning/Interface」各元素的 Suggested SD Size 用的就是这个单位）。
//
// 逐件回落：缺图（`getTextureUrl` 为 null）或图解不开（`console.error` 一次）的那一件是 null，用它的地方画本仓原生的样子，不会出现破图。
// 音效只给 URL（解码在 `SamplePlayer.playSkinCue`，解不开时静音并报错，规则同 ST-A 定的界面音效）。

import { legacyFrameLengthMs } from '../../modes/osu/osuLegacyFeedbackCurves.ts'
import { loadImageSize } from '../../skin/loadImageTexture.ts'
import type { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import type { MenuButtonId } from '../gameplayMenu.ts'
import { COUNTDOWN_CUES, countdownSampleNames, type CountdownCue } from './stableCountdown.ts'

/**
 * 1 个 SD 像素在屏幕上的 CSS 长度：stable 的画面按高度缩放（高 768 SD 像素），窄于 4:3 时按宽度收（宽 1024），即 min(视口宽/1024, 视口高/768)。
 * 游玩屏铺满视口。桌面上它等于全局 `--s1`；手机上 `--s1` 按 #159 取「长边 1024 单位」，横屏 844×390 时比 stable 的按高度缩放大约 1.6 倍，
 * 皮肤图就和按画面高缩放的 `pause-overlay` 铺底对不上比例，所以 stable 元素一律用这个量，不用 `--s1`。
 */
export const STABLE_SD_UNIT = 'min(calc(100vw / 1024), calc(100dvh / 768))'

/** `n` 个 SD 像素的 CSS 长度。 */
export function stableSdPx(n: number): string {
  return `calc(${STABLE_SD_UNIT} * ${n})`
}

export type StableKitLayer = Pick<LegacySkinLayer, 'getTextureUrl' | 'getTextureScale' | 'getAnimationFrameUrls' | 'getSampleUrl' | 'getConfig'>

export interface StableImage {
  readonly url: string
  /** 显示宽高（SD 像素）。 */
  readonly width: number
  readonly height: number
}

export interface StableSkip {
  /** 至少一帧；单张图时只有一帧。 */
  readonly frames: readonly StableImage[]
  readonly frameMs: number
}

export interface StablePlayKit {
  /** 暂停层铺底（wiki：`pause-overlay`，居中、不拉伸，整图高 768）。 */
  readonly pauseOverlay: StableImage | null
  /** 失败层铺底（wiki：`fail-background`，拉伸铺满）。 */
  readonly failBackground: StableImage | null
  /** 菜单按钮图：继续 `pause-continue`、重试 `pause-retry`、退出 `pause-back`。 */
  readonly menuButtons: Readonly<Record<MenuButtonId, StableImage | null>>
  readonly skip: StableSkip | null
  readonly countdown: Readonly<Record<CountdownCue, StableImage | null>>
  readonly countdownSamples: Readonly<Record<CountdownCue, string | null>>
  readonly section: { readonly pass: StableImage | null; readonly fail: StableImage | null }
  readonly sectionSamples: { readonly pass: string | null; readonly fail: string | null }
}

export type MeasureImage = (url: string) => Promise<{ readonly width: number; readonly height: number }>

const MENU_BUTTON_TEXTURES: Readonly<Record<MenuButtonId, string>> = { continue: 'pause-continue', retry: 'pause-retry', quit: 'pause-back' }

/** 装一套。`measure` 量原生像素（缺省解码 data URI，`loadImageSize`）；单测注入。 */
export async function loadStablePlayKit(layer: StableKitLayer, measure: MeasureImage = loadImageSize): Promise<StablePlayKit> {
  async function sized(name: string, url: string, scale: number): Promise<StableImage | null> {
    try {
      const size = await measure(url)
      return { url, width: size.width / scale, height: size.height / scale }
    } catch (error) {
      console.error(`stable skin element "${name}" could not be decoded; using the built-in look instead`, error)
      return null
    }
  }

  async function named(name: string): Promise<StableImage | null> {
    const url = layer.getTextureUrl(name)
    return url === null ? null : sized(name, url, layer.getTextureScale(name) ?? 1)
  }

  async function loadSkip(): Promise<StableSkip | null> {
    const urls = layer.getAnimationFrameUrls('play-skip')
    if (urls.length > 0) {
      const scale = layer.getTextureScale('play-skip-0') ?? 1
      const frames = await Promise.all(urls.map((url, i) => sized(`play-skip-${i}`, url, scale)))
      if (frames.every((f): f is StableImage => f !== null)) {
        return { frames, frameMs: legacyFrameLengthMs(frames.length, layer.getConfig<string>('AnimationFramerate')) }
      }
    }
    const single = await named('play-skip')
    return single === null ? null : { frames: [single], frameMs: 1000 }
  }

  const [pauseOverlay, failBackground, cont, retry, quit, skip, section, countdown] = await Promise.all([
    named('pause-overlay'),
    named('fail-background'),
    named(MENU_BUTTON_TEXTURES.continue),
    named(MENU_BUTTON_TEXTURES.retry),
    named(MENU_BUTTON_TEXTURES.quit),
    loadSkip(),
    Promise.all([named('section-pass'), named('section-fail')]),
    Promise.all(COUNTDOWN_CUES.map((cue) => named(cue))),
  ])

  const sampleUrl = (name: string | null): string | null => (name === null ? null : layer.getSampleUrl(name))
  const names = countdownSampleNames((name) => layer.getSampleUrl(name) !== null)

  return {
    pauseOverlay,
    failBackground,
    menuButtons: { continue: cont, retry, quit },
    skip,
    countdown: Object.fromEntries(COUNTDOWN_CUES.map((cue, i) => [cue, countdown[i]!])) as Record<CountdownCue, StableImage | null>,
    countdownSamples: Object.fromEntries(COUNTDOWN_CUES.map((cue) => [cue, sampleUrl(names[cue])])) as Record<CountdownCue, string | null>,
    section: { pass: section[0], fail: section[1] },
    sectionSamples: { pass: sampleUrl('sectionpass'), fail: sampleUrl('sectionfail') },
  }
}
