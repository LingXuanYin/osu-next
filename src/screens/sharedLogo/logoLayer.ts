// 共享 logo 层的控制器（纯逻辑，不碰 DOM；时钟与屏心由调用方传入）。
//
// 官方只有一个 OsuLogo，由当前屏幕通过 LogoArriving / LogoSuspending / LogoExiting 接管（OsuScreen.cs:270-314）。
// 这里把它拼起来：
//   - 各屏用 claim 认领占位（位置与尺寸每帧重读，LogoTrackingContainer.cs:83-119）；新持有者认领时，
//     交接计划（logoHandoff）的起点取上一个持有者最后一帧。
//   - 持有者释放而没有后继（过渡屏放行进游玩、选歌页进成绩页）：logo 自己收尾（planLogoRelease）。
//   - 同一持有者内几何的「状态」变了（主菜单展开）：从当前帧补间到新几何，目标每帧重读（ButtonSystem.cs:493-496）；
//     从 Initial 展开且切换时缩放大于 0.6 时安排 Impact（ButtonSystem.cs:488-505，没有「首次」条件）。
//   - Mods 浮层：持有者 dimmed 时 alpha 200 ms OutQuint 淡出（SongSelect.cs:393-400）。
//   - 点击门：持有者仍在交接起点一侧（releaseMs 之前）不接收；alpha 大于 0.2 才接收（OsuLogo.cs:383）。
//
// 坐标都是视口坐标（CSS px），层不关心原点；DOM 层自己换成容器内坐标。

import { applyEasing } from '../../storyboard/easing.ts'
import { EASING_OUT_QUINT } from '../../engine/backdrop/dimTransition.ts'
import {
  logoFrameAt,
  planLogoFallback,
  planLogoHandoff,
  planLogoRelease,
  type HandoffPlan,
  type LogoArrival,
  type LogoFrame,
  type LogoGeometry,
  type LogoOwner,
} from './logoHandoff.ts'
import { acceptsLogoClick, createLogoRegistry, type LogoClaim, type LogoSlot } from './logoSlot.ts'
import { impactTriggerAt } from './logoPulse.ts'

/** Mods 浮层的淡出时长（SongSelect.cs:398 FadeTo(…, 200, OutQuint)）。 */
const DIM_MS = 200

export interface ScreenCentre {
  readonly cx: number
  readonly cy: number
}

export interface LogoLayer {
  /** 认领占位。上一个持有者最后一帧是交接起点；没有上一个持有者就地停在静止几何。 */
  claim(slot: LogoSlot): LogoClaim
  /** 这一刻的 logo；没有持有者且没有收尾中的动画时返回 null。每次调用都会登记，作为下一个持有者的起点。 */
  frame(nowMs: number, centre: ScreenCentre): LogoFrame | null
  /** 当前持有者；释放而没有后继之后为 null。 */
  current(): LogoSlot | null
  /** 此刻点击应当交给谁；交接中、透明度不足、disabled、hover 型占位都是 null。 */
  clickTarget(nowMs: number): LogoSlot | null
  /** 最近一次安排的 Impact 开始时刻（时钟 ms）；从未安排为 null。 */
  impactStartMs(): number | null
}

interface Tween {
  readonly startMs: number
  readonly fromCx: number
  readonly fromCy: number
  readonly fromScale: number
  readonly ms: number
  readonly easing: number
}

interface Active {
  readonly slot: LogoSlot
  readonly claimedAtMs: number
  readonly outgoing: LogoSlot | null
  plan: HandoffPlan | null
  /** 计划走完（或被状态切换取代）之后保持的 alpha。 */
  settledAlpha: number
  stateKey: string | undefined
  tween: Tween | null
  dimTarget: boolean
  dimFrom: number
  dimStartMs: number
}

interface Detached {
  readonly plan: HandoffPlan
  readonly startMs: number
  readonly frozen: LogoGeometry
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x))
}

function perScaleOf(g: LogoGeometry): number {
  return g.restScale > 0 ? g.visualDiameterAtRest / g.restScale : 0
}

/** 持有者的静止帧（几何本身，没有交接）。 */
function restFrame(geo: LogoGeometry, alpha: number): LogoFrame {
  return { cx: geo.cx, cy: geo.cy, scale: geo.restScale, alpha, diameter: geo.visualDiameterAtRest }
}

export function createLogoLayer(deps: { now(): number }): LogoLayer {
  const registry = createLogoRegistry()
  let active: Active | null = null
  let detached: Detached | null = null
  let last: LogoFrame | null = null
  let impactStart: number | null = null

  function dimFactor(a: Active, nowMs: number): number {
    const to = a.dimTarget ? 0 : 1
    return a.dimFrom + (to - a.dimFrom) * applyEasing(EASING_OUT_QUINT, clamp01((nowMs - a.dimStartMs) / DIM_MS))
  }

  function arrivalOf(slot: LogoSlot, prevOwner: LogoOwner): LogoArrival {
    if (slot.arrival !== undefined) return slot.arrival
    if (slot.owner === 'menu') return prevOwner === 'intro' ? 'enter' : 'resume'
    // 选歌页：上一个持有者是过渡屏，说明是从游玩流程回来（官方 `LogoArriving(resuming: true)`，`SongSelect.cs:768-793`）；从主菜单来是首次到达。
    if (slot.owner === 'select') return prevOwner === 'loader' ? 'resume' : 'enter'
    return 'enter'
  }

  function claim(slot: LogoSlot): LogoClaim {
    const nowMs = deps.now()
    const prevActive = active
    const result = registry.claim(slot)
    const geo = slot.geometry()
    let plan: HandoffPlan | null = null
    let settledAlpha = 1
    if (result.handoffFrom !== null && geo !== null) {
      const arrival = arrivalOf(slot, result.handoffFrom.owner)
      try {
        plan = planLogoHandoff(
          result.handoffFrom,
          slot.owner,
          arrival,
          slot.owner === 'menu' ? { menuRestScale: geo.restScale } : undefined,
        )
      } catch {
        plan = planLogoFallback(result.handoffFrom.last, geo.restScale)
      }
    }
    active = {
      slot,
      claimedAtMs: nowMs,
      outgoing: plan !== null && plan.releaseMs > 0 ? (prevActive?.slot ?? null) : null,
      plan,
      settledAlpha,
      stateKey: slot.stateKey?.(),
      tween: null,
      dimTarget: slot.dimmed?.() === true,
      dimFrom: slot.dimmed?.() === true ? 0 : 1,
      dimStartMs: nowMs,
    }
    detached = null
    if (plan === null && geo !== null) {
      // 第一次认领：没有交接，当场停在静止几何，并登记成下一个持有者的起点。
      settledAlpha = 1
      last = restFrame(geo, settledAlpha)
      registry.report(last)
    }
    return {
      owner: result.owner,
      handoffFrom: result.handoffFrom,
      release() {
        const was = active
        result.release()
        if (was === null || was.slot !== slot || active !== was) return
        active = null
        if (last !== null) {
          const frozen: LogoGeometry = {
            cx: last.cx,
            cy: last.cy,
            visualDiameterAtRest: last.diameter,
            restScale: last.scale > 0 ? last.scale : 1,
          }
          detached = { plan: planLogoRelease(slot.owner, last), startMs: deps.now(), frozen }
        }
      },
    }
  }

  function frame(nowMs: number, centre: ScreenCentre): LogoFrame | null {
    let f: LogoFrame | null = null
    if (active !== null) {
      f = activeFrame(active, nowMs, centre)
    } else if (detached !== null) {
      f = logoFrameAt(detached.plan, nowMs - detached.startMs, { outgoing: null, incoming: detached.frozen, screenCentre: centre })
    }
    if (f === null) return last
    last = f
    registry.report(f)
    return f
  }

  function activeFrame(a: Active, nowMs: number, centre: ScreenCentre): LogoFrame | null {
    const geo = a.slot.geometry()
    if (geo === null) return last

    const key = a.slot.stateKey?.()
    if (a.slot.stateTween !== undefined && key !== undefined && a.stateKey !== undefined && key !== a.stateKey && last !== null) {
      if (a.slot.owner === 'menu' && a.stateKey === 'Initial' && key === 'TopLevel') {
        const at = impactTriggerAt(nowMs, 'Initial', 'TopLevel', last.scale)
        if (at !== null) impactStart = at
      }
      if (a.plan !== null) {
        a.settledAlpha = planAlphaAtEnd(a.plan, geo, centre)
        a.plan = null
      }
      a.tween = { startMs: nowMs, fromCx: last.cx, fromCy: last.cy, fromScale: last.scale, ...a.slot.stateTween }
    }
    a.stateKey = key

    const dimWant = a.slot.dimmed?.() === true
    if (dimWant !== a.dimTarget) {
      a.dimFrom = dimFactor(a, nowMs)
      a.dimStartMs = nowMs
      a.dimTarget = dimWant
    }

    let out: LogoFrame
    const t = nowMs - a.claimedAtMs
    if (a.plan !== null && t < a.plan.endMs) {
      const outgoing = t < a.plan.releaseMs && a.outgoing !== null ? a.outgoing.geometry() : null
      out = logoFrameAt(a.plan, t, { outgoing, incoming: geo, screenCentre: centre })
    } else {
      if (a.plan !== null) {
        a.settledAlpha = planAlphaAtEnd(a.plan, geo, centre)
        a.plan = null
      }
      let cx = geo.cx
      let cy = geo.cy
      let scale = geo.restScale
      if (a.tween !== null) {
        const p = clamp01((nowMs - a.tween.startMs) / a.tween.ms)
        const k = applyEasing(a.tween.easing, p)
        cx = a.tween.fromCx + (geo.cx - a.tween.fromCx) * k
        cy = a.tween.fromCy + (geo.cy - a.tween.fromCy) * k
        scale = a.tween.fromScale + (geo.restScale - a.tween.fromScale) * k
        if (p >= 1) a.tween = null
      }
      out = { cx, cy, scale, alpha: a.settledAlpha, diameter: perScaleOf(geo) * scale }
    }
    const dim = dimFactor(a, nowMs)
    return dim === 1 ? out : { ...out, alpha: out.alpha * dim }
  }

  function planAlphaAtEnd(plan: HandoffPlan, geo: LogoGeometry, centre: ScreenCentre): number {
    return logoFrameAt(plan, plan.endMs, { outgoing: null, incoming: geo, screenCentre: centre }).alpha
  }

  function clickTarget(nowMs: number): LogoSlot | null {
    const a = active
    if (a === null || last === null) return null
    if (a.plan !== null && nowMs - a.claimedAtMs < a.plan.releaseMs) return null
    return acceptsLogoClick(a.slot, last.alpha) ? a.slot : null
  }

  return {
    claim,
    frame,
    current: () => active?.slot ?? null,
    clickTarget,
    impactStartMs: () => impactStart,
  }
}
