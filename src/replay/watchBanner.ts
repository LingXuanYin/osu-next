// 27-3a-1：回放横幅（「Watching …」）的纯函数。
// 官方出处（pinned-b11b274d，回源读过）：
//   - osu.Game/Screens/Play/ScrollingMessage.cs:25（淡入 2000 ms，OutQuint）、:29-37（每帧 X -= ElapsedFrameTime × 0.05f，即每秒 50 个屏幕层单位；判断在前）、:41（越过左缘后 X = DrawWidth + 10）。
// 缓动用本仓现有的实现：src/storyboard/easing.ts 的 applyEasing(Easing.OutQuint, t)。
import { Easing, applyEasing } from '../storyboard/easing.ts'
import { pickRomanisable } from '../i18n/romanisable.ts'
import { t } from '../i18n/index.ts'
import { ReplayStrings } from '../i18n/strings/replay.ts'

export const BANNER_FADE_IN_MS = 2000

/** 横幅文字的一段：`strong` 为真的三处（玩家名、谱面名、日期）半粗（官方 `ReplayPlayer.cs:112-120`）。 */
export interface BannerPart {
  readonly text: string
  readonly strong: boolean
}

const PLAYER_MARK = '\u0001'
const TITLE_MARK = '\u0002'
const DATE_MARK = '\u0003'

/**
 * 把整句译文（`replay.banner.text`，三个占位符的位置各语言不同）拆成「普通文字 / 半粗的值」交错的几段。
 * 先用三个控制字符占位取词，再按它们切开，最后才把真实的名字填进去：名字里带什么字符都不会影响切分。
 */
export function bannerParts(playerName: string, beatmapTitle: string, dateText: string): BannerPart[] {
  const sentence = t(ReplayStrings.bannerText, { player: PLAYER_MARK, title: TITLE_MARK, date: DATE_MARK })
  const parts: BannerPart[] = []
  for (const piece of sentence.split(/([\u0001\u0002\u0003])/)) {
    if (piece === '') continue
    if (piece === PLAYER_MARK) parts.push({ text: playerName, strong: true })
    else if (piece === TITLE_MARK) parts.push({ text: beatmapTitle, strong: true })
    else if (piece === DATE_MARK) parts.push({ text: dateText, strong: true })
    else parts.push({ text: piece, strong: false })
  }
  return parts
}
/** :34 `ElapsedFrameTime × 0.05f`：0.05f 是 float 字面量；单位是官方屏幕层单位 / ms（61：`bannerFrame` 把它换成屏幕像素）。 */
const SCROLL_UNITS_PER_MS = Math.fround(0.05)

/**
 * 淡入透明度（ScrollingMessage.cs:25 的 FadeInFromZero(2000, OutQuint)）。
 * 框架的 transform 对进度做 [0, 1] 钳位，所以超过 2000 ms 之后保持 1。
 */
export function bannerFadeInAlpha(elapsedMs: number): number {
  const t = Math.min(Math.max(elapsedMs / BANNER_FADE_IN_MS, 0), 1)
  return applyEasing(Easing.OutQuint, t)
}

/**
 * 横幅的下一帧 X（float 照官方）。
 *  - 判断在前（:33）：x + textWidth > 0 时才移动：x −= fround(elapsedFrameMs) × 0.05f（:34）。
 *    所以文字越过左缘的那一帧仍然移动，下一帧才回绕。
 *  - 否则回到 drawWidth + 10（:36、:41）。
 * textWidth 是 messageContent.DrawWidth；drawWidth 是 ScrollingMessage 自己的 DrawWidth。四个量（x、drawWidth、textWidth 与返回值）都是官方屏幕层单位（61），
 * 屏幕像素的换算在 `bannerFrame` / `bannerSpawn`。
 */
export function bannerScrollStep(x: number, elapsedFrameMs: number, drawWidth: number, textWidth: number): number {
  if (Math.fround(x + textWidth) > 0) {
    const step = Math.fround(Math.fround(elapsedFrameMs) * SCROLL_UNITS_PER_MS)
    return Math.fround(x - step)
  }
  return Math.fround(drawWidth + 10)
}

/** 横幅文字在一帧里的位置：`x` 是官方单位（屏幕层单位，存这个），`screenX` 是画到屏幕上的 translateX（px）= `x × u`。 */
export interface BannerPlacement {
  readonly x: number
  readonly screenX: number
}

/**
 * 61：官方 `ScrollingMessage` 的 X、DrawWidth、每帧 0.05 与复位偏移 10 都是屏幕层单位（`ScrollingMessage.cs:34`、`:41`），
 * 屏幕层按 1024 × 768 参考画布取短边缩放（`ScalingContainer.cs` 的 `ScalingDrawSizePreservingFillContainer`，`OsuGame.cs:940`），一个单位 = `u` 个屏幕像素，
 * `u` = `hudUnit(宽, 高)` = CSS 的 `--hud-u`。所以 `x` 按官方单位保存，每帧用当下的 `u` 换算：游玩中换视口，下一帧起按新的 `u` 走，位置在单位里不跳。
 * `u` 不是正数（浮层还没布局）时没有可换算的单位：`x` 取 0、不产生 NaN / Infinity，帧循环等布局好了再来。
 */
function placeAt(x: number, u: number): BannerPlacement {
  return { x, screenX: x * u }
}

/** 挂载时的出生位置（`ScrollingMessage.cs:26`、`:41`）：`DrawWidth + 10`，`DrawWidth` 取横幅屏幕宽 ÷ u。 */
export function bannerSpawn(widthPx: number, u: number): BannerPlacement {
  if (!(u > 0)) return placeAt(0, 0)
  return placeAt(Math.fround(Math.fround(widthPx / u) + 10), u)
}

/**
 * 下一帧的位置：把屏幕宽与文字宽（px）除以 `u` 换成官方单位后交给 `bannerScrollStep`（float 语义与回绕判断都在那里），再乘回 `u` 画出来。
 * `elapsedFrameMs` 是帧间隔（ms），不随 `u` 缩放。
 */
export function bannerFrame(x: number, elapsedFrameMs: number, widthPx: number, textWidthPx: number, u: number): BannerPlacement {
  if (!(u > 0)) return placeAt(x, 0)
  return placeAt(bannerScrollStep(x, elapsedFrameMs, Math.fround(widthPx / u), Math.fround(textWidthPx / u)), u)
}

/** 横幅里的谱面名（27-3b）：官方 `GetDisplayTitleRomanisable()` 的结构「艺术家 - 标题 (作者) [难度]」
 *  （`BeatmapInfoExtensions.cs:34-44`、`:65`；`BeatmapMetadataInfoExtensions.cs:70-77`）。艺术家与标题各取一版：`preferOriginal`（「优先显示原始语言元数据」，
 *  官方 `ShowUnicode`）为真取 Unicode 字段、为假取罗马化字段，缺一项用另一项（`RomanisableString`），与结算页标题同一取法；作者、难度名为空时不带括号。 */
export function bannerBeatmapTitle(
  meta: {
    readonly artist: string
    readonly artistUnicode: string
    readonly title: string
    readonly titleUnicode: string
    readonly creator: string
    readonly version: string
  },
  preferOriginal: boolean,
): string {
  const author = meta.creator ? `(${meta.creator})` : ''
  const version = meta.version ? `[${meta.version}]` : ''
  const head = `${pickRomanisable(meta.artist, meta.artistUnicode, preferOriginal)} - ${pickRomanisable(meta.title, meta.titleUnicode, preferOriginal)} ${author}`.trim()
  return `${head} ${version}`.trim()
}
