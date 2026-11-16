// 122（D-02）：taiko 判定字（官方 `ArgonJudgementPiece.cs`，`pinned-b11b274d`）的动效曲线与环爆参数。纯函数；摆放与绘制在 `TaikoPlayfieldRenderer.ts`。
// 出处与手算期望值见 `taikoJudgementMotion.test.mts` 头注释。

/** 整块判定的存活时长（`ArgonJudgementPiece.PlayAnimation` 的 `duration`）。 */
export const JUDGEMENT_MS = 800

const outQuint = (p: number): number => 1 - Math.pow(1 - p, 5)
const inQuint = (p: number): number => p * p * p * p * p
/** `Easing.In`：二次。 */
const easeIn = (p: number): number => p * p
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

export interface JudgementPieceState {
  /** 整块的 alpha（`FadeOutFromOne(800, OutQuint)`）。 */
  readonly alpha: number
  /** 文字相对整块中心的竖直位置，单位 = 判定容器高（官方 `RelativePositionAxes = Both`；负值向上）。 */
  readonly textY: number
  /** 文字自己的缩放（命中 1 → 1.4）。 */
  readonly textScale: number
  /** 整块的缩放（Miss 1.6 → 1）；绕整块中心。 */
  readonly pieceScale: number
  /** 整块的旋转角（度，Miss 0 → 40）；绕整块中心。 */
  readonly rotationDeg: number
}

/** 判定后经过 `elapsedMs` 毫秒时整块的状态（`PlayAnimation`，`:65-95`）。 */
export function judgementPieceAt(miss: boolean, elapsedMs: number): JudgementPieceState {
  const p = clamp01(elapsedMs / JUDGEMENT_MS)
  const alpha = 1 - outQuint(p)
  if (!miss) {
    const e = outQuint(p)
    return { alpha, textY: -0.6 + -0.4 * e, textScale: 1 + 0.4 * e, pieceScale: 1, rotationDeg: 0 }
  }
  const s = easeIn(clamp01(elapsedMs / 100))
  return { alpha, textY: 100 * inQuint(p), textScale: 1, pieceScale: 1.6 + (1 - 1.6) * s, rotationDeg: 40 * inQuint(p) }
}

export interface RingSpec {
  /** 环的直径（官方局部单位）：小 9、大 14。 */
  readonly size: number
  /** 外扩方向（弧度）。 */
  readonly dirRad: number
  /** 终点距离（局部单位）。 */
  readonly distance: number
}

const RING_TRAVEL = 58

/** 一次命中的环爆参数（`RingExplosion` 构造 + `PlayAnimation` 抽的随机量，`:104-155`）；`random()` ∈ [0, 1)。Miss 没有环爆。 */
export function ringSpecs(result: 'great' | 'ok' | 'meh' | 'miss', random: () => number): RingSpec[] {
  let small = 0
  let large = 0
  let travel = RING_TRAVEL
  switch (result) {
    case 'meh':
      small = 3
      travel *= 0.3
      break
    case 'ok':
      small = 4
      travel *= 0.6
      break
    case 'great':
      small = 4
      large = 4
      break
    default:
      return []
  }
  const specs: RingSpec[] = []
  const add = (size: number): void => {
    const dirRad = random() * Math.PI * 2
    const distance = travel / 2 + random() * (travel / 2)
    specs.push({ size, dirRad, distance })
  }
  for (let i = 0; i < small; i++) add(9)
  for (let i = 0; i < large; i++) add(14)
  return specs
}

/** 一个环在判定后 `elapsedMs` 毫秒时相对环爆中心的位置与整组 alpha（起点 0.6 × 终点，600 ms OutQuint 外扩；整组 1000 ms OutQuint 淡出）。 */
export function ringAt(spec: RingSpec, elapsedMs: number): { x: number; y: number; alpha: number } {
  const r = spec.distance * (0.6 + 0.4 * outQuint(clamp01(elapsedMs / 600)))
  return { x: Math.cos(spec.dirRad) * r, y: Math.sin(spec.dirRad) * r, alpha: 1 - outQuint(clamp01(elapsedMs / 1000)) }
}
