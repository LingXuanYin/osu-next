// 缓动函数：逐字对应 osu-framework `osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs`
// 的 `ApplyEasing` 分支（参照点 pinned-framework-2026.629.0）。故事板命令行第二个字段（easing）
// 是这份 `Easing` 枚举的**序号**（写死在 `osu.Framework/Graphics/Easing.cs` 里），逐字照抄成
// 数组下标——不要凭记忆重排顺序，顺序错一位就会全盘挪位到别的缓动曲线。
//
// 输入 `time` 与输出都是 [0,1] 归一化后的进度（调用方负责把 `(now-start)/duration` 传进来）；
// 越界输入（time<0 或 >1）沿用官方公式本身的外推行为，不做额外 clamp——命令求值层
// （`evaluate.ts`）已经保证只在 `[startTime,endTime]` 区间内才会算出 (0,1) 内的 time。

const ELASTIC_CONST = (2 * Math.PI) / 0.3
const ELASTIC_CONST2 = 0.3 / 4
const BACK_CONST = 1.70158
const BACK_CONST2 = BACK_CONST * 1.525
const BOUNCE_CONST = 1 / 2.75

const EXPO_OFFSET = Math.pow(2, -10)
const ELASTIC_OFFSET_FULL = Math.pow(2, -11)
const ELASTIC_OFFSET_HALF = Math.pow(2, -10) * Math.sin((0.5 - ELASTIC_CONST2) * ELASTIC_CONST)
const ELASTIC_OFFSET_QUARTER = Math.pow(2, -10) * Math.sin((0.25 - ELASTIC_CONST2) * ELASTIC_CONST)
const IN_OUT_ELASTIC_OFFSET = Math.pow(2, -10) * Math.sin((1 - ELASTIC_CONST2 * 1.5) * (ELASTIC_CONST / 1.5))

function outBounce(time: number): number {
  if (time < BOUNCE_CONST) return 7.5625 * time * time
  if (time < 2 * BOUNCE_CONST) {
    const t = time - 1.5 * BOUNCE_CONST
    return 7.5625 * t * t + 0.75
  }
  if (time < 2.5 * BOUNCE_CONST) {
    const t = time - 2.25 * BOUNCE_CONST
    return 7.5625 * t * t + 0.9375
  }
  const t = time - 2.625 * BOUNCE_CONST
  return 7.5625 * t * t + 0.984375
}

/** 逐字对应 `Easing` 枚举的声明顺序（`osu.Framework/Graphics/Easing.cs`）。数组下标就是
 *  故事板命令里那个整数字段的合法取值范围（0..34）。 */
const EASING_FUNCTIONS: ReadonlyArray<(t: number) => number> = [
  // 0 None
  (t) => t,
  // 1 Out
  (t) => t * (2 - t),
  // 2 In
  (t) => t * t,
  // 3 InQuad
  (t) => t * t,
  // 4 OutQuad
  (t) => t * (2 - t),
  // 5 InOutQuad
  (t) => (t < 0.5 ? t * t * 2 : -2 * (t - 1) * (t - 1) + 1),
  // 6 InCubic
  (t) => t * t * t,
  // 7 OutCubic
  (t) => {
    const u = t - 1
    return u * u * u + 1
  },
  // 8 InOutCubic
  (t) => {
    if (t < 0.5) return t * t * t * 4
    const u = t - 1
    return u * u * u * 4 + 1
  },
  // 9 InQuart
  (t) => t * t * t * t,
  // 10 OutQuart
  (t) => {
    const u = t - 1
    return 1 - u * u * u * u
  },
  // 11 InOutQuart
  (t) => {
    if (t < 0.5) return t * t * t * t * 8
    const u = t - 1
    return u * u * u * u * -8 + 1
  },
  // 12 InQuint
  (t) => t * t * t * t * t,
  // 13 OutQuint
  (t) => {
    const u = t - 1
    return u * u * u * u * u + 1
  },
  // 14 InOutQuint
  (t) => {
    if (t < 0.5) return t * t * t * t * t * 16
    const u = t - 1
    return u * u * u * u * u * 16 + 1
  },
  // 15 InSine
  (t) => 1 - Math.cos(t * Math.PI * 0.5),
  // 16 OutSine
  (t) => Math.sin(t * Math.PI * 0.5),
  // 17 InOutSine
  (t) => 0.5 - 0.5 * Math.cos(Math.PI * t),
  // 18 InExpo
  (t) => Math.pow(2, 10 * (t - 1)) + EXPO_OFFSET * (t - 1),
  // 19 OutExpo
  (t) => -Math.pow(2, -10 * t) + 1 + EXPO_OFFSET * t,
  // 20 InOutExpo
  (t) => {
    if (t < 0.5) return 0.5 * (Math.pow(2, 20 * t - 10) + EXPO_OFFSET * (2 * t - 1))
    return 1 - 0.5 * (Math.pow(2, -20 * t + 10) + EXPO_OFFSET * (-2 * t + 1))
  },
  // 21 InCirc
  (t) => 1 - Math.sqrt(1 - t * t),
  // 22 OutCirc
  (t) => {
    const u = t - 1
    return Math.sqrt(1 - u * u)
  },
  // 23 InOutCirc
  (t) => {
    let x = t * 2
    if (x < 1) return 0.5 - 0.5 * Math.sqrt(1 - x * x)
    x -= 2
    return 0.5 * Math.sqrt(1 - x * x) + 0.5
  },
  // 24 InElastic
  (t) => -Math.pow(2, -10 + 10 * t) * Math.sin((1 - ELASTIC_CONST2 - t) * ELASTIC_CONST) + ELASTIC_OFFSET_FULL * (1 - t),
  // 25 OutElastic
  (t) => Math.pow(2, -10 * t) * Math.sin((t - ELASTIC_CONST2) * ELASTIC_CONST) + 1 - ELASTIC_OFFSET_FULL * t,
  // 26 OutElasticHalf
  (t) => Math.pow(2, -10 * t) * Math.sin((0.5 * t - ELASTIC_CONST2) * ELASTIC_CONST) + 1 - ELASTIC_OFFSET_HALF * t,
  // 27 OutElasticQuarter
  (t) => Math.pow(2, -10 * t) * Math.sin((0.25 * t - ELASTIC_CONST2) * ELASTIC_CONST) + 1 - ELASTIC_OFFSET_QUARTER * t,
  // 28 InOutElastic
  (t) => {
    let x = t * 2
    if (x < 1) {
      return -0.5 * (Math.pow(2, -10 + 10 * x) * Math.sin((1 - ELASTIC_CONST2 * 1.5 - x) * (ELASTIC_CONST / 1.5)) - IN_OUT_ELASTIC_OFFSET * (1 - x))
    }
    x -= 1
    return 0.5 * (Math.pow(2, -10 * x) * Math.sin((x - ELASTIC_CONST2 * 1.5) * (ELASTIC_CONST / 1.5)) - IN_OUT_ELASTIC_OFFSET * x) + 1
  },
  // 29 InBack
  (t) => t * t * ((BACK_CONST + 1) * t - BACK_CONST),
  // 30 OutBack
  (t) => {
    const u = t - 1
    return u * u * ((BACK_CONST + 1) * u + BACK_CONST) + 1
  },
  // 31 InOutBack
  (t) => {
    let x = t * 2
    if (x < 1) return 0.5 * x * x * ((BACK_CONST2 + 1) * x - BACK_CONST2)
    x -= 2
    return 0.5 * (x * x * ((BACK_CONST2 + 1) * x + BACK_CONST2) + 2)
  },
  // 32 InBounce
  (t) => 1 - outBounce(1 - t),
  // 33 OutBounce
  (t) => outBounce(t),
  // 34 InOutBounce
  (t) => (t < 0.5 ? 0.5 - 0.5 * outBounce(1 - t * 2) : outBounce((t - 0.5) * 2) * 0.5 + 0.5),
  // 35 OutPow10
  (t) => {
    const u = t - 1
    return u * Math.pow(u, 10) + 1
  },
]

/** 归一化进度 `time`（一般来自 `(now-start)/duration`，未 clamp）套上 easing 序号对应的曲线。
 *  未知/越界序号退化成 `None`（线性）——总函数原则，不因为一个非法 easing 整行报废求值。 */
export function applyEasing(easing: number, time: number): number {
  const fn = EASING_FUNCTIONS[easing]
  return fn ? fn(time) : time
}
