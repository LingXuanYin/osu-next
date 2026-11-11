// Synesthesia（SY，22l 号票）：按节拍分数给物件染色。osu! 与 catch 各有一个官方类，规则相同、物件不同：
//   osu!  `osu.Game.Rulesets.Osu/Mods/OsuModSynesthesia.cs:31-53`
//   catch `osu.Game.Rulesets.Catch/Mods/CatchModSynesthesia.cs:31-58`
// 官方每帧把 `DrawableHitObject.AccentColour` 覆盖成时值色（`:47-52`，注释「Need to set this every update to ensure it doesn't get
// overwritten by DrawableHitObject.OnApply() -> UpdateComboColour()」），所以所有读 `AccentColour` 的部件（圆、滑条身、球、tick、箭头、果实……）
// 都跟着它，组合色在被覆盖的物件上不起作用。本仓的对应做法：ruleset 载入谱面时给每个物件算好这个强调色存进物件状态
// （这个模块只给「时刻 → 色」的规则），渲染器读到非空就用它顶替组合色。
//
// 节拍分数与色板见 `beatDivisorColour.ts`（与 mania 的时值染色是同一份）。

import type { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import type { RgbColour } from '../../skin/types.ts'
import { beatDivisorTintAt } from './beatDivisorColour.ts'

/** 水滴的固定色（`CatchModSynesthesia.cs:46-49`：水滴不是按时间轴格点生成的，所以不按时值，染成一整块 `Color4.LightGreen`）。
 *  `LightGreen` 是 osuTK 的命名常量（MIT，不是 `ppy.osu.Game.Resources` 的资源名），取 X11 标准色 #90EE90；这个值没有在参照树里核过（osuTK 不在树里）。 */
export const SYNESTHESIA_DROPLET_TINT = 0x90ee90

/** catch 一个物件的 SY 色（`0xRRGGBB`）；`null` = SY 不碰它，沿用它自己的取色。
 *  果实按 `StartTime`（`:42`）；水滴与小水滴固定色（`TinyDroplet : Droplet`，`TinyDroplet.cs:9`，所以 `is Droplet` 把两者都含了）；
 *  香蕉不染（`:40` `if (d.HitObject is not Banana)`）。 */
export function catchSynesthesiaTint(kind: 'fruit' | 'droplet' | 'tinyDroplet' | 'banana', time: number, controlPoints: ControlPointInfo): number | null {
  if (kind === 'banana') return null
  if (kind === 'droplet' || kind === 'tinyDroplet') return SYNESTHESIA_DROPLET_TINT
  return beatDivisorTintAt(controlPoints, time)
}

const rgbByTint = new Map<number, RgbColour>()

/** osu! 一个物件在 `time` 的 SY 强调色。同一种颜色永远是同一个对象：渲染器每帧按引用读它，稳态不分配（分配只发生在载入谱面时，最多十来种颜色）。
 *  `time` 的取法（`OsuModSynesthesia.cs:41-43`）：滑条尾取整条滑条的结束时刻（尾自己的 `StartTime` 比真实结束早 36 ms），其余（圆、滑条头、tick、折返）取自己的 `StartTime`；
 *  转盘没有任何强调色的使用者，不调这里。 */
export function synesthesiaRgbAt(controlPoints: ControlPointInfo, time: number): RgbColour {
  const tint = beatDivisorTintAt(controlPoints, time)
  let rgb = rgbByTint.get(tint)
  if (rgb === undefined) {
    rgb = Object.freeze({ r: (tint >> 16) & 0xff, g: (tint >> 8) & 0xff, b: tint & 0xff })
    rgbByTint.set(tint, rgb)
  }
  return rgb
}
