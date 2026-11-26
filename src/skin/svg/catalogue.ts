// 纹理总表：逻辑名 → 生成器 + 是否会被 ruleset `.tint` 相乘。**这张表本身就是「哪些元素必须无彩色」
// 的权威文档**（14 号票验收条件之一），`catalogue.test.mts` 对每条 `tintable: true` 的记录都做
// 灰阶断言，不满足会直接测试失败，不依赖人工审查。
//
// 命名沿用 osu! 生态里通行的通用描述词（"hitcircle"/"approachcircle"/"cursor" 之类），这些是描述
// 元素功能的常见词、不是 CLAUDE.md 版权判据里禁止的"指向 ppy.osu.Game.Resources 的字符串名"——
// 后者指的是官方资源包内部的具体贴图/着色器查找路径，这里只是我们自己代码内部的逻辑名枚举。
//
// 惰性求值：`build()` 每次调用都重新生成字符串（不是预先算好的常量），配合 `DefaultSkin` 的调用点
// 自带的结果缓存（真正只算一次），与仓库其它惰性+缓存分层的既有写法一致。

import {
  ARGON_BORDER_BANK_COUNT,
  approachCircle,
  argonBorderBankName,
  argonCircleBorder,
  argonCircleBorderFade,
  argonCircleFlash,
  argonCircleFlashDim,
  argonCircleInner,
  argonCircleKiai,
  argonCircleOuterFill,
  argonCircleOuterGradient,
  argonFollowCircle,
  argonReverseArrowCapsule,
  argonReverseArrowEdge,
  argonReverseArrowIcon,
  argonSliderBallArrow,
  argonSliderBallBorder,
  argonSliderBallFill,
  argonSpinnerFill,
  argonSpinnerTick,
  argonJudgementDot,
  argonJudgementRingLarge,
  argonJudgementRingSmall,
  followPoint,
  hitcircleBody,
  hitcircleOverlay,
  reverseArrow,
  sliderBall,
  sliderFollowCircle,
  spinnerDisc,
  spinnerGlow,
  spinnerRing,
} from './osuTextures.ts'
import { argonCursorDot, argonCursorGlow, argonCursorInnerRing, argonCursorRing, argonCursorRipple, cursor, cursorTrail } from './cursorTextures.ts'
import { taikoArgonDon, taikoArgonKat, taikoDon, taikoGlyphAsterisk, taikoGlyphChevron, taikoKat, taikoRollBody, taikoSwell } from './taikoTextures.ts'
import { catchBanana, catchCatcher, catchDroplet, catchFruitApple, catchFruitGrape, catchFruitOrange, catchFruitPear } from './catchTextures.ts'
import {
  maniaKey,
  maniaKeyPressed,
  maniaNoteBody,
  maniaNoteHead,
  maniaNoteNormal,
  maniaNoteSpecial,
  maniaNoteTail,
  maniaStageHint,
} from './maniaTextures.ts'

export interface TextureCatalogueEntry {
  /** 是否会被 ruleset 的 `.tint`（连击色/accent 相乘）消费。为 true 时纹理内容必须全无彩色
   *  （S=0 的灰阶，或纯白/纯黑），`catalogue.test.mts` 逐条断言。 */
  tintable: boolean
  build: () => string
}

/** 17b S2b-F1：边框与它的竖向 alpha 渐变层的厚度档（第 1 档起；第 0 档是下面的原名条目），见 `osuTextures.ts` 的厚度档说明。 */
const BORDER_BANK_ENTRIES: Record<string, TextureCatalogueEntry> = {}
for (let bank = 1; bank < ARGON_BORDER_BANK_COUNT; bank++) {
  BORDER_BANK_ENTRIES[argonBorderBankName('argon-circle-border', bank)] = { tintable: true, build: () => argonCircleBorder(bank) }
  BORDER_BANK_ENTRIES[argonBorderBankName('argon-circle-borderfade', bank)] = { tintable: true, build: () => argonCircleBorderFade(bank) }
}

export const TEXTURE_CATALOGUE: Readonly<Record<string, TextureCatalogueEntry>> = Object.freeze({
  // osu!standard
  hitcircle: { tintable: true, build: hitcircleBody },
  hitcircleoverlay: { tintable: false, build: hitcircleOverlay },
  // 17b S2b：内置命中圈的 Argon 分层（`ArgonMainCirclePiece.cs:62-112`），渲染层按层序叠起来；`hitcircle` / `hitcircleoverlay` 照旧给导入皮肤与滑条尾用。
  // 层的灰度系数与竖向渐变见 `osuTextures.ts`；外填充、外渐变、内层、kiai 光、闪光乘强调色（tintable）；边框与它的竖向 alpha 渐变层是白色，命中后渲染层把它们 tint 成强调色（同样无彩色，可 tint）。
  'argon-circle-outerfill': { tintable: true, build: argonCircleOuterFill },
  'argon-circle-outergradient': { tintable: true, build: argonCircleOuterGradient },
  'argon-circle-inner': { tintable: true, build: argonCircleInner },
  'argon-circle-kiai': { tintable: true, build: argonCircleKiai },
  'argon-circle-border': { tintable: true, build: argonCircleBorder },
  'argon-circle-borderfade': { tintable: true, build: argonCircleBorderFade },
  ...BORDER_BANK_ENTRIES,
  'argon-circle-flash': { tintable: true, build: argonCircleFlash },
  // 69：设置「命中光效」关时的闪光（发光半径 0.6 倍，`ArgonMainCirclePiece.cs:271`）。
  'argon-circle-flash-dim': { tintable: true, build: argonCircleFlashDim },
  approachcircle: { tintable: true, build: approachCircle },
  reversearrow: { tintable: true, build: reverseArrow },
  // 跟随点：Argon 外观的渐变是固定色（`ArgonFollowPoint.cs:19`），不吃连击色，所以不是 tintable（见 `osuTextures.ts` 的 `followPoint`）。
  followpoint: { tintable: false, build: followPoint },
  sliderball: { tintable: true, build: sliderBall },
  sliderfollowcircle: { tintable: false, build: sliderFollowCircle },
  // 17b S2b：内置跟随圈（Argon，`ArgonFollowCircle.cs:28-60`），乘强调色；导入皮肤用 `sliderfollowcircle`。
  'argon-followcircle': { tintable: true, build: argonFollowCircle },
  // 17b S2b：Argon 判定的环爆环与 tick miss 圆点（`ArgonJudgementPiece.cs:101-145`、`ArgonJudgementPieceSliderTickMiss.cs:31-38`），乘判定结果色。
  'argon-judgement-ring-small': { tintable: true, build: argonJudgementRingSmall },
  'argon-judgement-ring-large': { tintable: true, build: argonJudgementRingLarge },
  'argon-judgement-dot': { tintable: true, build: argonJudgementDot },
  // 17f：内置转盘（Argon）的填充圆与刻度，内置滑条球（填充乘连击色、白边、方向标记）与折返箭头（胶囊、图标乘连击色 ÷ 5、边饰）。导入皮肤不用这些。
  'argon-spinner-fill': { tintable: true, build: argonSpinnerFill },
  'argon-spinner-tick': { tintable: false, build: argonSpinnerTick },
  'argon-sliderball-fill': { tintable: true, build: argonSliderBallFill },
  'argon-sliderball-border': { tintable: false, build: argonSliderBallBorder },
  'argon-sliderball-arrow': { tintable: false, build: argonSliderBallArrow },
  'argon-reversearrow-capsule': { tintable: false, build: argonReverseArrowCapsule },
  'argon-reversearrow-icon': { tintable: true, build: argonReverseArrowIcon },
  'argon-reversearrow-edge': { tintable: false, build: argonReverseArrowEdge },
  spinnerdisc: { tintable: true, build: spinnerDisc },
  spinnerring: { tintable: false, build: spinnerRing },
  spinnerglow: { tintable: false, build: spinnerGlow },

  // 光标（osu! / catch 共用）
  cursor: { tintable: false, build: cursor },
  cursortrail: { tintable: false, build: cursorTrail },
  // 17c 段 B：内置光标（Argon，Q38）。外环与光晕乘主题色（无彩色，可 tint）；内环、中心点、涟漪环是白的；拖尾图与上面 `cursortrail` 是同一张柔光点，
  // 单独起名是为了不被导入皮肤的 `cursortrail` 顶掉（导入皮肤的光标由 39g 走 Legacy 那一支）。
  'argon-cursor-ring': { tintable: true, build: argonCursorRing },
  'argon-cursor-innerring': { tintable: false, build: argonCursorInnerRing },
  'argon-cursor-dot': { tintable: false, build: argonCursorDot },
  'argon-cursor-glow': { tintable: true, build: argonCursorGlow },
  'argon-cursor-ripple': { tintable: false, build: argonCursorRipple },
  'argon-cursor-trail': { tintable: false, build: cursorTrail },

  // taiko
  'taiko-don': { tintable: true, build: taikoDon },
  'taiko-kat': { tintable: true, build: taikoKat },
  // 339：内置皮肤的 Argon 打击音符。颜色（渐变、环）烘在贴图里，精灵不 tint，所以不是无彩色（见 `taikoTextures.ts`）。
  'taiko-argon-don': { tintable: false, build: taikoArgonDon },
  'taiko-argon-kat': { tintable: false, build: taikoArgonKat },
  'taiko-rollbody': { tintable: true, build: taikoRollBody },
  'taiko-swell': { tintable: true, build: taikoSwell },
  // 185：Argon 鼓卷 tick 的 V 形与摇铃星号的字形贴图（白色，墨迹框大小，见 `taikoTextures.ts`）。
  'taiko-glyph-chevron': { tintable: true, build: taikoGlyphChevron },
  'taiko-glyph-asterisk': { tintable: true, build: taikoGlyphAsterisk },

  // catch
  'catch-fruit-apple': { tintable: true, build: catchFruitApple },
  'catch-fruit-orange': { tintable: true, build: catchFruitOrange },
  'catch-fruit-grape': { tintable: true, build: catchFruitGrape },
  'catch-fruit-pear': { tintable: true, build: catchFruitPear },
  'catch-droplet': { tintable: true, build: catchDroplet },
  'catch-banana': { tintable: true, build: catchBanana },
  'catch-catcher': { tintable: false, build: catchCatcher },

  // mania
  'mania-note-normal': { tintable: true, build: maniaNoteNormal },
  'mania-note-head': { tintable: true, build: maniaNoteHead },
  'mania-note-body': { tintable: true, build: maniaNoteBody },
  'mania-note-tail': { tintable: true, build: maniaNoteTail },
  'mania-note-special': { tintable: false, build: maniaNoteSpecial },
  'mania-key': { tintable: false, build: maniaKey },
  'mania-key-pressed': { tintable: false, build: maniaKeyPressed },
  'mania-stage-hint': { tintable: false, build: maniaStageHint },
})

export type TextureName = keyof typeof TEXTURE_CATALOGUE
