// #159 第 2 节：各模式适合的屏幕方向与输入方式（纯数据 + 纯函数），以及「当前设备与所选模式合不合」的判定。
// 官方没有对应物（官方客户端不在浏览器里，也没有竖屏 / 触屏的模式提示），这是 #159 新增的；提示条见 `ModeFitBanner.svelte`。
//
// 表按模式 id 查，查不到的模式（以后新加的模式还没登记时）按「横竖都行、支持触屏」处理，即不提示任何东西。
// 以后要加「只能横屏 / 只能竖屏」的模式，在表里写 `landscape-only` / `portrait-only` 即可：判定照样给出「请旋转」，只是 `required` 为真，提示条换成「只能」的说法。

import type { DeviceProfile, Orientation } from './deviceProfile.ts'

/**
 * 模式对屏幕方向的要求：
 *   - `any`：横竖都行，不提示；
 *   - `landscape` / `portrait`：适合横屏 / 竖屏，反方向时提示「建议旋转」；
 *   - `landscape-only` / `portrait-only`：只能横屏 / 竖屏，反方向时提示「需要旋转」。
 */
export type OrientationFit = 'any' | 'landscape' | 'portrait' | 'landscape-only' | 'portrait-only'

export interface ModeFit {
  readonly orientation: OrientationFit
  /** 是否支持触屏输入。为假时触屏设备上提示「需要键盘」。 */
  readonly touch: boolean
  /** #160：桌面（键鼠）上的玩法。缺省或 `'native'` 不提示；`'framed'` 是为触屏竖屏设计的模式，桌面上画面收进一个竖框里玩，提示条给出按键说明。 */
  readonly desktop?: 'native' | 'framed'
}

/**
 * 四个模式的取值（#159 定）：osu! 适合横屏、支持触屏；taiko 与 mania 横竖都行、支持触屏；catch 适合横屏、目前不支持触屏。
 * 键是模式 id（`RulesetId`），类型放宽成 string 是为了以后的新模式不必先改 `RulesetId` 就能登记。
 */
export const MODE_FITS: Readonly<Record<string, ModeFit>> = {
  osu: { orientation: 'landscape', touch: true },
  taiko: { orientation: 'any', touch: true },
  catch: { orientation: 'landscape', touch: false },
  mania: { orientation: 'any', touch: true },
  // #160 街机模式：Trace 只能竖屏，桌面上收进竖框；Dash 的演出跟着屏幕方向走；Scanline 只能横屏；Bounce 建议竖屏（横屏也能玩）。
  trace: { orientation: 'portrait-only', touch: true, desktop: 'framed' },
  dash: { orientation: 'any', touch: true, desktop: 'native' },
  scanline: { orientation: 'landscape-only', touch: true, desktop: 'native' },
  bounce: { orientation: 'portrait', touch: true, desktop: 'native' },
}

/** 表里没有的模式：不提示。 */
const UNLISTED: ModeFit = { orientation: 'any', touch: true }

export function modeFitOf(mode: string): ModeFit {
  return Object.hasOwn(MODE_FITS, mode) ? MODE_FITS[mode]! : UNLISTED
}

/** 模式偏好的方向；横竖都行时为 null。 */
export function preferredOrientation(fit: ModeFit): Orientation | null {
  switch (fit.orientation) {
    case 'landscape':
    case 'landscape-only':
      return 'landscape'
    case 'portrait':
    case 'portrait-only':
      return 'portrait'
    default:
      return null
  }
}

/** 一条提示。`needs-keyboard` 排在 `rotate` 之前（键盘问题更根本：转过来也玩不了）。
 *  #160：`desktop-framed` 只出现在桌面上，`to` 是画面所收进的框的方向；桌面转不了屏，`required` 恒为假（与 `rotate` 同形，读 `to`/`required` 的调用方不用另分支）。 */
export type ModeAdvice =
  | { readonly kind: 'needs-keyboard' }
  | { readonly kind: 'rotate'; readonly to: Orientation; readonly required: boolean }
  | { readonly kind: 'desktop-framed'; readonly to: Orientation; readonly required: false }

/**
 * 当前设备与模式不合的地方，没有不合时为空数组。
 * 只对触屏设备提示：桌面（有鼠标 / 触控板的设备，含带触屏的笔记本）上窗口拉成竖长条不算「竖屏设备」，键盘也总在，所以桌面恒为空（桌面体验不变）；#160 起唯一的例外是 `desktop: 'framed'` 的模式，见下方分支。
 */
export function modeAdvice(fit: ModeFit, profile: Pick<DeviceProfile, 'input' | 'orientation'>): ModeAdvice[] {
  if (profile.input !== 'touch') {
    // #160：桌面上只有为触屏竖屏设计的模式（`desktop: 'framed'`）提示一次「画面在框里、按键说明」，其余模式照旧不提示。
    const framedTo = preferredOrientation(fit)
    return fit.desktop === 'framed' && framedTo !== null ? [{ kind: 'desktop-framed', to: framedTo, required: false }] : []
  }
  const advice: ModeAdvice[] = []
  if (!fit.touch) advice.push({ kind: 'needs-keyboard' })
  const to = preferredOrientation(fit)
  if (to !== null && profile.orientation !== to) {
    advice.push({ kind: 'rotate', to, required: fit.orientation === 'landscape-only' || fit.orientation === 'portrait-only' })
  }
  return advice
}

/** 一组提示的身份（用于「关掉本次提示」）：同一模式、同一组提示关掉后不再出现，换了模式或提示内容变了会重新出现。 */
export function adviceKey(mode: string, advice: readonly ModeAdvice[]): string {
  return [mode, ...advice.map((a) => (a.kind === 'rotate' ? `rotate-${a.to}${a.required ? '-only' : ''}` : a.kind === 'desktop-framed' ? `desktop-framed-${a.to}` : a.kind))].join(':')
}
