// 一列的 Argon 键区与列背景的动画状态（纯逻辑，不 import Pixi）。时钟：墙钟毫秒（调用方传 `performance.now()`）。
//
// 官方：键区（`ArgonKeyArea.cs:184-267`）与列背景（`ArgonColumnBackground.cs:88-99`）挂游戏全局时钟（`Column.cs:113-114` 的 `ApplyGameWideClock`），
// 不受暂停与变速影响；每次「这一列的动作」按下、松开都触发（不看长条是否按住）。FadeTo / ScaleTo / FadeColour / TransformTo 都从当前值起算
// （框架 `TargetGroupingTransformTracker.cs:121-157`），所以每个事件先记下那一刻各通道的当前值（`from`），再用 `argonCurves.ts` 的曲线推进。
//
// 颜色通道用「白色权重」表示：灰线 = 在灰与白之间、下图标 = 在强调色与白之间，权重 0 = 静止色、1 = 白。
// 官方是在线性光里把「事件时刻的颜色」向目标插值；端点（静止色、白）固定时，这与权重 w = w0 + (1 − w0) × p（按下）、w = w0 × (1 − p)（松开）完全等价，
// 所以不必记颜色本身。最终颜色 = `argonMixLinear(静止色, 白, w)`，由渲染器每帧算一次。
// 闪色（`FlashColour(…, 200, OutQuint)`）只由最近一次按下决定：松开没有颜色变换，它照常退完。

import {
  argonGlowAlpha,
  argonGlowRadius,
  columnPressOverlayAlpha,
  columnReleaseOverlayAlpha,
  keyPressBackgroundAlpha,
  keyPressBottomIconT,
  keyPressFlashWeight,
  keyPressLineT,
  keyPressTopIconScale,
  keyReleaseBackgroundAlpha,
  keyReleaseBottomIconT,
  keyReleaseLineT,
  keyReleaseTopIconScale,
} from './argonCurves.ts'

/** 某一时刻各通道的值。渲染器复用同一个对象（`valuesAt` 原地写，不分配）。 */
export interface ArgonKeyValues {
  /** 键区背景（「Key gradient」盒）的 alpha。 */
  keyAlpha: number
  /** 键区背景闪色的权重：颜色 = 背景底色与 `Lighten(0.8)` 之间，权重 1 = 闪色。 */
  flashWeight: number
  /** 灰线向白色过渡的权重。 */
  lineWhite: number
  /** 上图标缩放。 */
  topIconScale: number
  /** 下图标向白色过渡的权重。 */
  bottomWhite: number
  /** 列背景的按下叠层 alpha。 */
  overlayAlpha: number
  /** 三处光晕（灰线、上图标、下图标的每个圆）的 EdgeEffect 半径与颜色 alpha。 */
  lineGlowRadius: number
  lineGlowAlpha: number
  topGlowRadius: number
  topGlowAlpha: number
  bottomGlowRadius: number
  bottomGlowAlpha: number
}

export function newArgonKeyValues(): ArgonKeyValues {
  return {
    keyAlpha: 0,
    flashWeight: 0,
    lineWhite: 0,
    topIconScale: 1,
    bottomWhite: 0,
    overlayAlpha: 0,
    lineGlowRadius: 0,
    lineGlowAlpha: 0,
    topGlowRadius: 0,
    topGlowAlpha: 0,
    bottomGlowRadius: 0,
    bottomGlowAlpha: 0,
  }
}

type Phase = 'idle' | 'pressed' | 'released'

export class ArgonKeyState {
  private phase: Phase = 'idle'
  /** 最近一次按下的时刻（闪色用，松开不清）；没按过为 NaN。 */
  private lastPressMs = Number.NaN
  /** 当前阶段的起点（墙钟毫秒）与起点时各通道的值。 */
  private startMs = 0
  private readonly from = newArgonKeyValues()
  private readonly scratch = newArgonKeyValues()

  isPressed(): boolean {
    return this.phase === 'pressed'
  }

  /** 这一列的动作按下（重复按下从当前值重新起算）。 */
  press(wallMs: number): void {
    this.begin('pressed', wallMs)
    this.lastPressMs = wallMs
  }

  /** 这一列的动作松开；没按下过的松开忽略。 */
  release(wallMs: number): void {
    if (this.phase !== 'pressed') return
    this.begin('released', wallMs)
  }

  /** 丢掉全部状态（seek 回到按下之前：这次按下属于未来）。 */
  reset(): void {
    this.phase = 'idle'
    this.lastPressMs = Number.NaN
    this.startMs = 0
    Object.assign(this.from, newArgonKeyValues())
  }

  private begin(phase: Phase, wallMs: number): void {
    const now = this.valuesAt(wallMs, this.scratch)
    Object.assign(this.from, now)
    this.phase = phase
    this.startMs = wallMs
  }

  /** 墙钟 `wallMs` 时各通道的值，写进 `out` 并返回它。 */
  valuesAt(wallMs: number, out: ArgonKeyValues): ArgonKeyValues {
    const f = this.from
    const t = wallMs - this.startMs
    out.flashWeight = Number.isNaN(this.lastPressMs) ? 0 : keyPressFlashWeight(wallMs - this.lastPressMs)
    if (this.phase === 'pressed') {
      out.keyAlpha = keyPressBackgroundAlpha(t, f.keyAlpha)
      out.lineWhite = f.lineWhite + (1 - f.lineWhite) * keyPressLineT(t)
      out.topIconScale = keyPressTopIconScale(t, f.topIconScale)
      out.bottomWhite = f.bottomWhite + (1 - f.bottomWhite) * keyPressBottomIconT(t)
      out.overlayAlpha = columnPressOverlayAlpha(t, f.overlayAlpha)
      out.lineGlowRadius = argonGlowRadius('hitTargetLine', 'press', t, f.lineGlowRadius)
      out.lineGlowAlpha = argonGlowAlpha('hitTargetLine', 'press', t, f.lineGlowAlpha)
      out.topGlowRadius = argonGlowRadius('topIcon', 'press', t, f.topGlowRadius)
      out.topGlowAlpha = argonGlowAlpha('topIcon', 'press', t, f.topGlowAlpha)
      out.bottomGlowRadius = argonGlowRadius('bottomCircle', 'press', t, f.bottomGlowRadius)
      out.bottomGlowAlpha = argonGlowAlpha('bottomCircle', 'press', t, f.bottomGlowAlpha)
    } else if (this.phase === 'released') {
      out.keyAlpha = keyReleaseBackgroundAlpha(t, f.keyAlpha)
      out.lineWhite = f.lineWhite * (1 - keyReleaseLineT(t))
      out.topIconScale = keyReleaseTopIconScale(t, f.topIconScale)
      out.bottomWhite = f.bottomWhite * (1 - keyReleaseBottomIconT(t))
      out.overlayAlpha = columnReleaseOverlayAlpha(t, f.overlayAlpha)
      out.lineGlowRadius = argonGlowRadius('hitTargetLine', 'release', t, f.lineGlowRadius)
      out.lineGlowAlpha = argonGlowAlpha('hitTargetLine', 'release', t, f.lineGlowAlpha)
      out.topGlowRadius = argonGlowRadius('topIcon', 'release', t, f.topGlowRadius)
      out.topGlowAlpha = argonGlowAlpha('topIcon', 'release', t, f.topGlowAlpha)
      out.bottomGlowRadius = argonGlowRadius('bottomCircle', 'release', t, f.bottomGlowRadius)
      out.bottomGlowAlpha = argonGlowAlpha('bottomCircle', 'release', t, f.bottomGlowAlpha)
    } else {
      out.keyAlpha = 0
      out.lineWhite = 0
      out.topIconScale = 1
      out.bottomWhite = 0
      out.overlayAlpha = 0
      out.lineGlowRadius = 0
      out.lineGlowAlpha = 0
      out.topGlowRadius = 0
      out.topGlowAlpha = 0
      out.bottomGlowRadius = 0
      out.bottomGlowAlpha = 0
    }
    return out
  }
}
