// 判定字的颜色：HitResult → `--judgement-*` 令牌（`src/app.css`，结果 → 令牌名用结算页的 `judgementColourVar`）→ Pixi 的 0xRRGGBB。
// osu、mania、taiko 三个渲染器共用（51 R1 / T2-17、T2-25）；渲染器在构造或 `create()` 时读一次，之后每帧只查表。
// 令牌在 `app.css` 里写 `#rrggbb`（127：官方 hex），生产构建的压缩器会把可压缩的写成 `#rgb`（如 #99eeff → #9ef）：不认写法，交给画布归一化（`cssColourToPixi`）。

import { cssColourToPixi } from '../../design/cssColour.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { judgementColourVar } from '../../screens/resultsBreakdown.ts'

const WHITE = 0xffffff

/** 读一个颜色令牌。没有 DOM（纯单测）回落白；有 DOM 但令牌非空、读不出来，记一条 `console.warn` 再回落白（不静默）。 */
export function readColourToken(token: string): number {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return WHITE
  const raw = getComputedStyle(document.documentElement).getPropertyValue(token)
  const parsed = cssColourToPixi(raw)
  if (parsed === null) {
    if (raw.trim() !== '') console.warn(`Colour token ${token} has an unrecognised value (${raw.trim()}), falling back to white`)
    return WHITE
  }
  return parsed
}

/** 判定档 → 令牌色。 */
export type JudgementTint = (result: HitResult) => number

/** 没读令牌之前（渲染器字段的初值）：一律白。 */
export const WHITE_JUDGEMENT_TINT: JudgementTint = () => WHITE

/** 六个 `--judgement-*` 令牌各读一次，返回按 `judgementColourVar(result)` 查表的函数。 */
export function readJudgementTints(): JudgementTint {
  const tints = new Map<string, number>()
  for (const result of [HitResult.Perfect, HitResult.Great, HitResult.Good, HitResult.Ok, HitResult.Meh, HitResult.Miss]) {
    const token = judgementColourVar(result)
    tints.set(token, readColourToken(token))
  }
  return (result) => tints.get(judgementColourVar(result))!
}
