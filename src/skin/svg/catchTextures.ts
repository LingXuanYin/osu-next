// osu!catch 纹理：四种果实 + 香蕉 + 水滴（droplet）+ 接盘器。全部画成无彩色底、由 ruleset 按
// 果实类型/连击色 `.tint`（"apple"/"orange"/"grape"/"pear" 是描述性通用词，不是官方资源包字符串，
// 用作我方内部逻辑名不构成版权问题）。接盘器本体不参与 tint——`[CatchTheBeat]` 的
// HyperDash 配色绑定属于另一张票（15/19 号），这里只给一个中性色的静息外观。
//
// 接盘器画成抽象的扁平"托盘"形状（等腰梯形），不是角色贴图——延续既有取向：几何图形而非
// 二次创作的人物立绘。

import { circle, roundedRect, svgDataUri } from './primitives.ts'
import { NEUTRAL_LIGHT, TINT_BASE } from '../colours.ts'

const FRUIT_SIZE = 64

/** 苹果：圆形主体 + 一小段梗，形状上跟其它三种果实区分。 */
export function catchFruitApple(): string {
  const c = FRUIT_SIZE / 2
  const body =
    circle(c, c + 4, FRUIT_SIZE * 0.36, { fill: TINT_BASE[1] }) +
    `<rect x="${c - 1.5}" y="${c - FRUIT_SIZE * 0.36 - 2}" width="3" height="8" fill="${TINT_BASE[4]}"/>`
  return svgDataUri(FRUIT_SIZE, FRUIT_SIZE, body)
}

/** 橙子：正圆，四种果实里唯一的"纯圆"，与苹果（带梗）、葡萄（多颗）、梨（椭圆）都不同形。 */
export function catchFruitOrange(): string {
  const c = FRUIT_SIZE / 2
  const body = circle(c, c, FRUIT_SIZE * 0.4, { fill: TINT_BASE[1] })
  return svgDataUri(FRUIT_SIZE, FRUIT_SIZE, body)
}

/** 葡萄：三颗小圆聚成一簇。 */
export function catchFruitGrape(): string {
  const c = FRUIT_SIZE / 2
  const r = FRUIT_SIZE * 0.18
  const body =
    circle(c, c - r * 0.7, r, { fill: TINT_BASE[1] }) +
    circle(c - r * 0.9, c + r * 0.6, r, { fill: TINT_BASE[1] }) +
    circle(c + r * 0.9, c + r * 0.6, r, { fill: TINT_BASE[1] })
  return svgDataUri(FRUIT_SIZE, FRUIT_SIZE, body)
}

/** 梨：上窄下宽的椭圆迭放，唯一的"非圆"果实轮廓。 */
export function catchFruitPear(): string {
  const c = FRUIT_SIZE / 2
  const body =
    `<ellipse cx="${c}" cy="${c - FRUIT_SIZE * 0.12}" rx="${FRUIT_SIZE * 0.22}" ry="${FRUIT_SIZE * 0.2}" fill="${TINT_BASE[1]}"/>` +
    `<ellipse cx="${c}" cy="${c + FRUIT_SIZE * 0.16}" rx="${FRUIT_SIZE * 0.32}" ry="${FRUIT_SIZE * 0.26}" fill="${TINT_BASE[1]}"/>`
  return svgDataUri(FRUIT_SIZE, FRUIT_SIZE, body)
}

/** 水滴（droplet）：接不中会扣血的小型果实，比四种正果实明显更小、泪滴形状。 */
export function catchDroplet(): string {
  const size = 36
  const c = size / 2
  const body = `<path d="M ${c} ${size * 0.15} C ${size * 0.8} ${size * 0.55}, ${size * 0.7} ${size * 0.9}, ${c} ${size * 0.9} C ${size * 0.3} ${size * 0.9}, ${size * 0.2} ${size * 0.55}, ${c} ${size * 0.15} Z" fill="${TINT_BASE[2]}"/>`
  return svgDataUri(size, size, body)
}

/** 香蕉：弯月形，官方同名果实固定按香蕉专属色显示而非随连击色变化——本纹理仍给成 tintable，
 *  由渲染层决定是否传入固定色而非连击色（跟 tint 机制本身正交，画法与其它果实一致）。 */
export function catchBanana(): string {
  const size = 64
  const body = `<path d="M ${size * 0.2} ${size * 0.75} Q ${size * 0.5} ${size * 0.05} ${size * 0.85} ${size * 0.3} Q ${size * 0.55} ${size * 0.35} ${size * 0.35} ${size * 0.85} Z" fill="${TINT_BASE[1]}"/>`
  return svgDataUri(size, size, body)
}

/** 接盘器：抽象梯形托盘，不参与 tint（HyperDash 配色是另一张票的职责）。 */
export function catchCatcher(): string {
  const w = 160
  const h = 48
  const body =
    `<path d="M ${w * 0.15} 4 L ${w * 0.85} 4 L ${w * 0.98} ${h - 4} L ${w * 0.02} ${h - 4} Z" fill="${NEUTRAL_LIGHT}" fill-opacity="0.85"/>` +
    roundedRect(w * 0.42, 0, w * 0.16, 8, 3, { fill: NEUTRAL_LIGHT })
  return svgDataUri(w, h, body)
}
