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
  approachCircle,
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
import { cursor, cursorTrail } from './cursorTextures.ts'
import { taikoDon, taikoKat, taikoRollBody, taikoSwell } from './taikoTextures.ts'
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

export const TEXTURE_CATALOGUE: Readonly<Record<string, TextureCatalogueEntry>> = Object.freeze({
  // osu!standard
  hitcircle: { tintable: true, build: hitcircleBody },
  hitcircleoverlay: { tintable: false, build: hitcircleOverlay },
  approachcircle: { tintable: true, build: approachCircle },
  reversearrow: { tintable: true, build: reverseArrow },
  // 跟随点：Argon 外观的渐变是固定色（`ArgonFollowPoint.cs:19`），不吃连击色，所以不是 tintable（见 `osuTextures.ts` 的 `followPoint`）。
  followpoint: { tintable: false, build: followPoint },
  sliderball: { tintable: true, build: sliderBall },
  sliderfollowcircle: { tintable: false, build: sliderFollowCircle },
  spinnerdisc: { tintable: true, build: spinnerDisc },
  spinnerring: { tintable: false, build: spinnerRing },
  spinnerglow: { tintable: false, build: spinnerGlow },

  // 光标（osu! / catch 共用）
  cursor: { tintable: false, build: cursor },
  cursortrail: { tintable: false, build: cursorTrail },

  // taiko
  'taiko-don': { tintable: true, build: taikoDon },
  'taiko-kat': { tintable: true, build: taikoKat },
  'taiko-rollbody': { tintable: true, build: taikoRollBody },
  'taiko-swell': { tintable: true, build: taikoSwell },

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
