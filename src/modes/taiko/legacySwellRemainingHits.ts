// 39e 段 3：taiko 旧版摇铃的剩余次数数字（官方 `LegacySwell.remainingHitsText`，D337）——本票交付这串数字，39j 画 `LegacySwell`（门 `spinner-circle`）时挂上它。
//
// 出处（pinned-b11b274d `osu.Game.Rulesets.Taiko/Skinning/Legacy/LegacySwell.cs`）：
//   - :90-96 `new LegacySpriteText(LegacyFont.Score)`，`Anchor = Origin = Centre`，`Position = (0, 130)`，`Scale = Vector2.One`——在摇铃主体（bodyContainer）里，位置相对主体中心；
//   - :120 `animateSwellProgress`：文字 = RequiredHits - numHits；:149 Idle 状态文字 = RequiredHits；
//   - :130-131 缩放每帧 `DampContinuously(当前, 1.6 - 0.6 × remaining / required, 17.5, |Time.Elapsed|)`。
// 字体：Score 字体，不定宽（`FixedWidth` 没设），前缀与字距按整条皮肤链取（`loadLegacyFontKit(…, 'score', …)`）。
//
// 用法：门与字形表由调用方在载入期经 `loadLegacyFontKit(currentSkin, 'score', …)` 装好（没有哪一层有 `score-0` 时返回 null，调用方就不建这个对象，也就不画数字——已知偏离，见票面）；
// 每帧 `update(所需次数, 已打次数, 帧时间)`，再 `place(主体中心 x, y, 每单位像素)`；整行 `container` 随主体显隐（调用方把它挂在主体容器下或同步显隐）。

import type { Container } from 'pixi.js'
import { dampContinuously } from '../../engine/clockInterpolation.ts'
import type { LegacyFontKit } from '../../skin/legacyFontKit.ts'
import { LegacyGlyphRow, type LegacyGlyphRowReading } from '../../skin/legacyGlyphRow.ts'

/** 数字行在主体中心下方多少单位（`LegacySwell.cs:93`）。 */
export const SWELL_REMAINING_HITS_OFFSET_Y = 130
/** 缩放逼近的半衰期（`LegacySwell.cs:131`）。 */
const SCALE_HALF_LIFE_MS = 17.5

/** 剩余次数的文字（`LegacySwell.cs:120`、`:149`）。 */
export function remainingHitsText(requiredHits: number, numHits: number): string {
  return String(requiredHits - numHits)
}

/** 缩放目标（`LegacySwell.cs:131`）：没打 1.0，打满 1.6。 */
export function remainingHitsScaleTarget(requiredHits: number, numHits: number): number {
  return 1.6 - 0.6 * ((requiredHits - numHits) / requiredHits)
}

export class LegacySwellRemainingHits {
  readonly #row: LegacyGlyphRow
  #scale = 1

  constructor(kit: LegacyFontKit) {
    this.#row = new LegacyGlyphRow(kit, false)
  }

  /** 整行容器（原点 = 行中心）。位置与缩放由 `place` 写。 */
  get container(): Container {
    return this.#row.container
  }

  /** 当前逼近出的缩放（官方 `remainingHitsText.Scale.X`，初始 1）。 */
  get scale(): number {
    return this.#scale
  }

  /** 每帧一次：文字取剩余次数，缩放向目标逼近一步（帧时间取绝对值，回退时同样逼近）。 */
  update(requiredHits: number, numHits: number, elapsedMs: number): void {
    this.#row.setText(remainingHitsText(requiredHits, numHits))
    this.#scale = dampContinuously(this.#scale, remainingHitsScaleTarget(requiredHits, numHits), SCALE_HALF_LIFE_MS, Math.abs(elapsedMs))
  }

  /** 摆到摇铃主体中心 (`centreX`, `centreY`)（画布像素）下方 130 单位处；`pxPerUnit` 是主体坐标系的每单位像素数。 */
  place(centreX: number, centreY: number, pxPerUnit: number): void {
    const container = this.#row.container
    container.position.set(centreX, centreY + SWELL_REMAINING_HITS_OFFSET_Y * pxPerUnit)
    container.scale.set(this.#scale * pxPerUnit)
  }

  /** 测试钩子的读数（见 `skin/legacyGlyphHook.ts`）。 */
  read(): LegacyGlyphRowReading {
    return this.#row.read()
  }

  destroy(): void {
    this.#row.destroy()
  }
}
