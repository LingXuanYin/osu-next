// 27-3a-1：回放倍速的纯函数（用户倍速、Shift 快进、与 mod 倍速相乘）。
// 官方出处（pinned-b11b274d 与 pinned-framework-2026.629.0，回源读过）：
//   - osu.Game/Screens/Play/MasterGameplayClockContainer.cs:36-41：UserPlaybackRate = BindableDouble(1)，MinValue 0.05、MaxValue 2、Precision 0.01。
//   - osu.Framework/Bindables/BindableNumber.cs:75-90：setValue 先 clamp，再按精度在 decimal 上做 Math.Round（默认银行家舍入），再转回 double。
//   - osu.Game/Screens/Play/ReplayPlayer.cs:197-202（按下：记住、×2）、:230-238（松开：无条件恢复）。
//   - osu.Framework/Audio/AudioAdjustments.cs:143-144（Frequency 通道的聚合是乘法）。

export const USER_RATE_MIN = 0.05
export const USER_RATE_MAX = 2
export const USER_RATE_PRECISION = 0.01

/**
 * 把值压进用户倍速的合法格：先钳到 [0.05, 2]，再按 0.01 舍入（BindableNumber.cs:77-86）。
 * 官方在 decimal 上做舍入（Math.Round 默认银行家舍入，tie 向偶数）。这里用十进制字符串复现：
 *   - 15 位有效数字。推断：.NET 的 double → decimal 只取 15 位有效数字。这一点未回源核（见报告第 5 节），
 *     它只影响 1.015 这类恰在半格上的输入；其余输入不依赖它。
 *   - 百分之一位上的余数：大于半格上舍，小于半格下舍，恰为半格时看偶数。
 */
export function clampUserRate(v: number): number {
  if (Number.isNaN(v)) throw new RangeError('clampUserRate: the input is NaN')
  const c = Math.min(Math.max(v, USER_RATE_MIN), USER_RATE_MAX)
  const s = c.toPrecision(15) // 形如 "1.01500000000000"，c 在 [0.05, 2] 内，必为定点写法
  const dot = s.indexOf('.')
  const intPart = dot < 0 ? s : s.slice(0, dot)
  const frac = dot < 0 ? '' : s.slice(dot + 1)
  // 百分之一位及以前的整数部分
  let n = Number(intPart) * 100 + Number((frac + '00').slice(0, 2))
  const rest = frac.slice(2)
  const first = rest.length > 0 ? rest.charCodeAt(0) - 48 : 0
  const tailNonZero = /[1-9]/.test(rest.slice(1))
  if (first > 5 || (first === 5 && tailNonZero)) n += 1
  else if (first === 5 && n % 2 === 1) n += 1 // 恰为半格：向偶数舍入
  return n / 100
}

/**
 * 按住 Shift 快进（ReplayPlayer.cs:197-202、:230-238）。
 *  - press(current)：记住按下前的倍速，返回 clampUserRate(current × 2)。官方 `UserPlaybackRate.Value *= 2` 经 setter 钳位与舍入。
 *    按下期间再次 press 会覆盖记住的值，与官方一致。
 *  - release()：返回记住的倍速（:235 无条件恢复，不论按下期间有没有改过倍速）；没有按下过则返回 null，调用方不改倍速。
 *    （官方在没有按下时松开会把倍速恢复成字段默认值 0，再被钳到 0.05；这一路径由键盘事件配对，不可达。）
 * 忽略按键重复由调用方做：watchActionAcceptsRepeat 对 fastForwardReplay 为假（ReplayPlayer.cs:198）。
 */
export interface FastForward {
  press(current: number): number
  release(): number | null
}

export function createFastForward(): FastForward {
  let saved: number | null = null
  return {
    press(current: number): number {
      saved = current
      return clampUserRate(current * 2)
    },
    release(): number | null {
      const v = saved
      saved = null
      return v
    },
  }
}

/** mod 速率与用户倍速相乘（裁定 8）。官方 Frequency 通道的聚合是乘法（AudioAdjustments.cs:143-144）。 */
export function combinePlaybackRate(modRate: number, userRate: number): number {
  return modRate * userRate
}
