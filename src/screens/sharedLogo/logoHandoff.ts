// 共享 logo 的交接计划与逐帧值（纯函数，不读时钟、不碰 DOM）。
//
// 官方三个屏幕的钩子（LogoArriving、LogoSuspending、LogoExiting）是同一个 OsuLogo 上的一串变换。
// 这里把每段交接压成两组补间（alpha、scale）加一条位置程序：给定 t，算出那一刻 logo 的圆心、直径、scale、alpha。
//
// 补间的语义照 osu-framework（pinned-framework-2026.629.0）：
//   - 同一属性上，后入队的补间在它开始时取代先入队的。TargetGroupingTransformTracker.cs:225-256 在入队时删掉
//     它之后已排队的同属性变换；:110-211 在后入队的变换第一次 Apply 时，把仍在前面的同属性变换 Apply 到它的起点，
//     然后移除（RemoveCompletedTransforms 默认 true，Transformable.cs:86）。取代者的起点是此刻的值（ReadIntoStartValue）。
//     所以基类 OsuScreen.LogoArriving 的 FadeOut(300)，若与屏的 FadeIn 同起点，就被取代，起点是进入时的 alpha。
//   - 补间走完之后保持终值，直到被后面的补间取代。
//   - 链式调用里没有 Then() 的部分同时开始（TransformSequence.cs:376，只有 Then 推进 currentTime）。
//   - 位置跟踪（LogoTrackingContainer.cs:83-119）：起点在第一次更新时记下，之后每帧把目标重算，
//     Position = Lerp(起点, 当前目标, 缓动(已过时间/时长))；时长 0 即瞬时贴住。
//
// 官方出处（pinned-b11b274d，除另注外都是 osu.Game/Screens/...）：
//   - 基类到达 OsuScreen.cs:270-273（logo.FadeOut(300, OutQuint)）。
//   - 主菜单：LogoArriving MainMenu.cs:278-297，LogoSuspending :341-344，OnSuspending :361-377。
//   - 选歌页：logo_scale 为 SongSelect.cs:78（0.4）；LogoArriving :768-793，LogoSuspending :795-803，LogoExiting :805-816。
//   - 过渡屏：PlayerLoader.cs:55（CONTENT_OUT_DURATION）、:121（quick_restart_initial_delay）、:452-487。
//   - 按钮状态机的 logo 规则：ButtonSystem.cs:462-525（Initial 与 TopLevel/Play 的 impact，EnteringMode）。
//   - 片头：IntroScreen.cs:321-357（非恢复时 Hide）、IntroTriangles.cs:52-92、:246-258（logo_2 处 logo.FadeIn() 后 LoadMenu）。
//
// 本文件只放片头与五段交接的数值；按钮行偏移、D308 的占位尺寸、D310 的点击闪光不在这里（属于段 B 的接线）。

import { applyEasing } from '../../storyboard/easing.ts'
import { EASING_NONE, EASING_OUT, LOGO_FADE_IN_MS, LOGO_SCALE } from '../loader/loaderTimeline.ts'
import { EASING_OUT_QUINT } from '../../engine/backdrop/dimTransition.ts'

/** 序号 15 = InSine（`osu.Framework/Graphics/Easing.cs` 声明顺序；DefaultEasingFunction.cs:92-93）。仓里没有现成导出，新定义于此。 */
export const EASING_IN_SINE = 15
/** 序号 20 = InOutExpo（framework Easing.cs 声明顺序；PlayerLoader.cs:475 的跟踪缓动）。 */
const EASING_IN_OUT_EXPO = 20

/** 主菜单 TopLevel 的静止 scale（ButtonSystem.cs:493、:514 的 ScaleTo(0.5)）。 */
const MENU_REST_SCALE = 0.5
/** 选歌页的静止 scale（SongSelect.cs:78 logo_scale）。 */
const SELECT_REST_SCALE = 0.4

/** 基类 OsuScreen.LogoArriving 的 FadeOut（OsuScreen.cs:273）。 */
const BASE_FADE_OUT_MS = 300
/** 主菜单 LogoSuspending 的淡出与缩小（MainMenu.cs:343-344）。 */
const MENU_SUSPEND_MS = 300
/** 选歌页非恢复到达的 FadeIn / ScaleTo（SongSelect.cs:784-785）。 */
const SELECT_ARRIVE_MS = 240
/** 选歌页恢复到达时的页脚跟踪（SongSelect.cs:776）。 */
const SELECT_TRACK_MS = 400
/** 选歌页 LogoExiting 的缩小与淡出（SongSelect.cs:814-815）。 */
const SELECT_EXIT_MS = 120
/** 主菜单恢复到达的 FadeIn(100, OutQuint)（MainMenu.cs:285）。 */
const MENU_FADE_IN_MS = 100
/** 主菜单恢复时 TopLevel 的 ScaleTo(0.5, 200, OutQuint)（ButtonSystem.cs:514）。 */
const MENU_SCALE_MS = 200
/** 过渡屏到达：MoveTo(屏心) 与 ScaleTo(0.15) 的时长（PlayerLoader.cs:458、:462）。 */
const LOADER_MOVE_MS = 300
/** 过渡屏到达：250 ms 后开始跟踪占位（PlayerLoader.cs:476）。 */
const LOADER_TRACK_DELAY_MS = 250
/** 过渡屏到达：跟踪时长 500 ms（PlayerLoader.cs:475）。 */
const LOADER_TRACK_MS = 500
/** quick restart 时 FadeIn 的延迟（PlayerLoader.cs:121、:466-467）。 */
const QUICK_RESTART_DELAY_MS = 500
/** 恢复到达时只有 alpha > 0.8 才做 400 ms 跟踪，否则瞬时贴住（SongSelect.cs:775）。 */
const RESUME_ALPHA_GATE = 0.8

export type LogoOwner = 'intro' | 'menu' | 'select' | 'loader'
export type LogoArrival = 'enter' | 'resume' | 'quickRestart'

/** 持有者的静止几何（舞台坐标，CSS px）。visualDiameterAtRest 是在 restScale 下的视觉直径。 */
export interface LogoGeometry {
  cx: number
  cy: number
  visualDiameterAtRest: number
  restScale: number
}

/** 某一时刻 logo 的值。diameter = 每单位 scale 的直径 × scale。 */
export interface LogoFrame {
  cx: number
  cy: number
  diameter: number
  scale: number
  alpha: number
}

/** 上一个 owner 最后一次报告的帧，即交接起点。 */
export interface PriorLogo {
  owner: LogoOwner
  last: LogoFrame
}

/** 逐帧的几何输入。outgoing 只在释放之前（持有者仍在）有值；incoming 每帧重读。 */
export interface HandoffGeometry {
  outgoing: LogoGeometry | null
  incoming: LogoGeometry
  /** 屏心（官方 MoveTo((0.5, 0.5))，PlayerLoader.cs:460）。 */
  screenCentre: { cx: number; cy: number }
}

/** 一段补间：从 startMs 起、durationMs 长，按 easing 走到 to；durationMs 为 0 即瞬时。起点取前面各段在此刻的值。 */
export interface LogoTween {
  readonly startMs: number
  readonly durationMs: number
  readonly easing: number
  readonly to: number
}

export type LogoPositionProgram =
  /** 到 untilMs 为止：holdOn 指明是跟持有者几何（outgoing）还是冻结在交接起点（from）；之后跟接手者（incoming）。 */
  | { readonly kind: 'switch'; readonly untilMs: number; readonly holdOn: 'outgoing' | 'from' }
  /** 先按 MoveTo(屏心) 从起点走；trackStartMs 起用 trackMs 的缓动跟踪接手者（起点为 trackStartMs 时刻的位置）。 */
  | {
      readonly kind: 'move-then-track'
      readonly moveMs: number
      readonly moveEasing: number
      readonly trackStartMs: number
      readonly trackMs: number
      readonly trackEasing: number
    }
  /** 从起点按 trackMs 的缓动跟踪接手者。 */
  | { readonly kind: 'track'; readonly trackMs: number; readonly trackEasing: number }

export interface HandoffPlan {
  /** 交接起点：上一个 owner 最后一帧。 */
  readonly from: LogoFrame
  /** 释放时刻：此前 logo 由上一个 owner 持有。 */
  readonly releaseMs: number
  /** 终点：此后各量不再变化。 */
  readonly endMs: number
  /** 按 (startMs, 入队序) 排好的补间。 */
  readonly alpha: readonly LogoTween[]
  readonly scale: readonly LogoTween[]
  readonly position: LogoPositionProgram
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

function tw(startMs: number, durationMs: number, easing: number, to: number): LogoTween {
  return { startMs, durationMs, easing, to }
}

function sortTweens(tweens: readonly LogoTween[]): LogoTween[] {
  return tweens
    .map((t, i) => ({ t, i }))
    .sort((a, b) => a.t.startMs - b.t.startMs || a.i - b.i)
    .map((x) => x.t)
}

function tweenEnd(t: LogoTween): number {
  return t.startMs + t.durationMs
}

function positionEnd(p: LogoPositionProgram): number {
  switch (p.kind) {
    case 'switch':
      return p.untilMs
    case 'move-then-track':
      return p.trackStartMs + p.trackMs
    case 'track':
      return p.trackMs
  }
}

function build(
  from: LogoFrame,
  releaseMs: number,
  alpha: readonly LogoTween[],
  scale: readonly LogoTween[],
  position: LogoPositionProgram,
): HandoffPlan {
  const alphaSorted = sortTweens(alpha)
  const scaleSorted = sortTweens(scale)
  const endMs = Math.max(0, positionEnd(position), settledAt(alphaSorted), settledAt(scaleSorted))
  return { from, releaseMs, endMs, alpha: alphaSorted, scale: scaleSorted, position }
}

/**
 * 同一属性上最后一刻有变化的时刻。framework 里后入队的同属性补间在它第一次 Apply 时取代前者
 * （TargetGroupingTransformTracker.cs:128-147），所以前者的有效结束是 min(自身结束, 后者开始)。
 */
function settledAt(sorted: readonly LogoTween[]): number {
  let end = 0
  sorted.forEach((t, i) => {
    const next = sorted[i + 1]
    const liveUntil = next ? Math.min(tweenEnd(t), next.startMs) : tweenEnd(t)
    end = Math.max(end, liveUntil)
  })
  return end
}


/**
 * 一段交接的计划。支持：intro→menu（enter）、menu→select（enter，H1）、select→loader（enter 或 quickRestart，H2）、
 * loader→select（resume，H3；交接起点 alpha 不大于 0.8 时走瞬时路径）、select→menu（resume，H4）。
 * 其余组合报错：它们在官方的流程里不出现，静默给一个默认值会掩盖接线错误。
 */
export function planLogoHandoff(
  prev: PriorLogo | null,
  next: LogoOwner,
  arrival: LogoArrival,
  options: { readonly menuRestScale?: number } = {},
): HandoffPlan {
  if (prev === null) {
    throw new Error(`No rule for this handoff: there is no previous owner (${next}, ${arrival})`)
  }
  const from = prev.last
  // 过渡屏的到达（enter、quickRestart）不看前一屏，只取 logo 最后一帧：官方 PlayerLoader.LogoArriving 没有读前一屏的地方。
  // 前一个占位者是选歌页（首次开局），或过渡屏自己（重开、结算页重试：游玩屏、结算页不占位，基类 LogoArriving 已把 logo 淡到 0）。
  const loaderEnter =
    next === 'loader' && (arrival === 'enter' || arrival === 'quickRestart') && (prev.owner === 'select' || prev.owner === 'loader')
  // 选歌页的恢复到达：前一个占位者是过渡屏（返回），或选歌页自己（成绩页返回，logo 已被基类淡到 0），起点 alpha 过不过 0.8 的门由 from 决定。
  const selectResume = next === 'select' && arrival === 'resume' && (prev.owner === 'loader' || prev.owner === 'select')
  const key = loaderEnter ? `*>loader:${arrival}` : selectResume ? '*>select:resume' : `${prev.owner}>${next}:${arrival}`
  const menuRestScale = options.menuRestScale ?? MENU_REST_SCALE
  switch (key) {
    case 'intro>menu:enter':
      // 片头的 logo 在屏心、scale 1（logo_2 处 logo.FadeIn()）。主菜单 LogoArriving 的基类 FadeOut(300) 被随后的
      // FadeIn(100, OutQuint) 同起点取代，alpha 保持 1。Initial 状态的 ScaleTo(1)、MoveTo(0.5) 对已在静止处的 logo 是空操作
      // （ButtonSystem.cs:472-474），不建模。
      return build(
        from,
        0,
        [tw(0, BASE_FADE_OUT_MS, EASING_OUT_QUINT, 0), tw(0, MENU_FADE_IN_MS, EASING_OUT_QUINT, 1)],
        [],
        { kind: 'switch', untilMs: 0, holdOn: 'from' },
      )

    case 'menu>select:enter':
      // H1（原地交接，不滑动）：主菜单 LogoSuspending 300 ms InSine 淡出并缩到 0.2（MainMenu.cs:343-344），
      // 持有期间跟随持有者（按钮行的 facade）；300 释放后选歌页 LogoArriving 在页脚 facade 瞬时贴住并隐藏
      // （SongSelect.cs:779-781），再 240 ms OutQuint 淡入、缩放到 0.4（:784-785）。
      return build(
        from,
        MENU_SUSPEND_MS,
        [
          tw(0, MENU_SUSPEND_MS, EASING_IN_SINE, 0),
          tw(MENU_SUSPEND_MS, 0, EASING_NONE, 0),
          tw(MENU_SUSPEND_MS, SELECT_ARRIVE_MS, EASING_OUT_QUINT, 1),
        ],
        [
          tw(0, MENU_SUSPEND_MS, EASING_IN_SINE, 0.2),
          tw(MENU_SUSPEND_MS, 0, EASING_NONE, 0.2),
          tw(MENU_SUSPEND_MS, SELECT_ARRIVE_MS, EASING_OUT_QUINT, SELECT_REST_SCALE),
        ],
        { kind: 'switch', untilMs: MENU_SUSPEND_MS, holdOn: 'outgoing' },
      )

    case '*>loader:enter':
    case '*>loader:quickRestart': {
      // H2：选歌页 LogoSuspending 只停止跟踪（SongSelect.cs:795-803），logo 留在页脚 facade。
      // 过渡屏 LogoArriving（PlayerLoader.cs:452-477）：基类 FadeOut(300, OutQuint) 与 FadeIn(350) 同起点，
      // FadeIn 取代它（alpha 恒为进入时的值）；quick restart 时 FadeIn 延后 500 ms，于是 300 ms 后 alpha 保持 0，500 ms 起线性到 1。
      // MoveTo(屏心) 300 ms OutQuint 与 ScaleTo(0.15) 300 ms OutQuint 同时开始；250 ms 起按 500 ms InOutExpo 跟踪标题占位。
      const quick = arrival === 'quickRestart'
      return build(
        from,
        0,
        [
          tw(0, BASE_FADE_OUT_MS, EASING_OUT_QUINT, 0),
          tw(quick ? QUICK_RESTART_DELAY_MS : 0, LOGO_FADE_IN_MS, EASING_NONE, 1),
        ],
        [tw(0, LOADER_MOVE_MS, EASING_OUT_QUINT, LOGO_SCALE)],
        {
          kind: 'move-then-track',
          moveMs: LOADER_MOVE_MS,
          moveEasing: EASING_OUT_QUINT,
          trackStartMs: LOADER_TRACK_DELAY_MS,
          trackMs: LOADER_TRACK_MS,
          trackEasing: EASING_IN_OUT_EXPO,
        },
      )
    }

    case 'loader>loader:resume':
      // 重开回到过渡屏（PlayerLoader.cs:452-477，resuming）：不 MoveTo 屏心（:460），ScaleTo(0.15, 300, OutQuint) 照常（:462），
      // FadeIn(350) 线性取代基类 FadeOut，起点是进入时的值（游玩屏已把 logo 淡到 0，所以是可见的淡入），
      // 跟踪占位 0 延迟、0 过渡（:472-476），即每帧瞬时贴住。
      return build(
        from,
        0,
        [tw(0, BASE_FADE_OUT_MS, EASING_OUT_QUINT, 0), tw(0, LOGO_FADE_IN_MS, EASING_NONE, 1)],
        [tw(0, LOADER_MOVE_MS, EASING_OUT_QUINT, LOGO_SCALE)],
        { kind: 'switch', untilMs: 0, holdOn: 'from' },
      )

    case '*>select:resume': {
      if (from.alpha > RESUME_ALPHA_GATE) {
        // H3（过渡屏 LogoExiting 释放，logo 原地不动）：选歌页恢复到达，基类 FadeOut(300) 被 FadeIn(240) 取代，
        // alpha 保持；scale 0.15→0.4 OutQuint 240（SongSelect.cs:784-785）；位置 OutQuint 400 ms 跟踪页脚（:776）。
        return build(
          from,
          0,
          [tw(0, BASE_FADE_OUT_MS, EASING_OUT_QUINT, 0), tw(0, SELECT_ARRIVE_MS, EASING_OUT_QUINT, 1)],
          [tw(0, SELECT_ARRIVE_MS, EASING_OUT_QUINT, SELECT_REST_SCALE)],
          { kind: 'track', trackMs: SELECT_TRACK_MS, trackEasing: EASING_OUT_QUINT },
        )
      }
      // 门槛不过（alpha ≤ 0.8）：Hide() 瞬时隐藏、ScaleTo(0.2) 瞬时、StartTrackingLogo 瞬时贴住（SongSelect.cs:777-782），
      // 再 FadeIn(240)、ScaleTo(0.4, 240)。
      return build(
        from,
        0,
        [
          tw(0, BASE_FADE_OUT_MS, EASING_OUT_QUINT, 0),
          tw(0, 0, EASING_NONE, 0),
          tw(0, SELECT_ARRIVE_MS, EASING_OUT_QUINT, 1),
        ],
        [tw(0, 0, EASING_NONE, 0.2), tw(0, SELECT_ARRIVE_MS, EASING_OUT_QUINT, SELECT_REST_SCALE)],
        { kind: 'switch', untilMs: 0, holdOn: 'from' },
      )
    }

    case 'select>menu:resume':
      // H4：选歌页 LogoExiting 停止跟踪，120 ms 内 ScaleTo(0.2, Out) 与 FadeOut(Out) 原地缩小淡出（SongSelect.cs:805-816），
      // 位置冻结。主菜单恢复到达在 120 ms 起（waitForPrevious）：基类 FadeOut(300) 被 FadeIn(100, OutQuint) 取代，起点 0；
      // ScaleTo(0.5, 200, OutQuint) 从 0.2 起（ButtonSystem.cs:514）；位置瞬时跟随主菜单的 TopLevel 几何（:511-512）。
      return build(
        from,
        SELECT_EXIT_MS,
        [
          tw(0, SELECT_EXIT_MS, EASING_OUT, 0),
          tw(SELECT_EXIT_MS, BASE_FADE_OUT_MS, EASING_OUT_QUINT, 0),
          tw(SELECT_EXIT_MS, MENU_FADE_IN_MS, EASING_OUT_QUINT, 1),
        ],
        [tw(0, SELECT_EXIT_MS, EASING_OUT, 0.2), tw(SELECT_EXIT_MS, MENU_SCALE_MS, EASING_OUT_QUINT, menuRestScale)],
        { kind: 'switch', untilMs: SELECT_EXIT_MS, holdOn: 'from' },
      )

    default:
      throw new Error(`No rule for this handoff: ${key}`)
  }
}

/** 过渡屏放行时 LogoSuspending 的淡出（PlayerLoader.cs:497，CONTENT_OUT_DURATION / 2）。 */
const LOADER_SUSPEND_FADE_MS = 150
/** 过渡屏放行时 LogoSuspending 的缩放（PlayerLoader.cs:498：logo.Scale * 0.8，600 ms OutQuint）。 */
const LOADER_SUSPEND_SCALE_MS = 600
const LOADER_SUSPEND_SCALE_FACTOR = 0.8
/** 没有规则的组合：就地 FadeIn(100, OutQuint) 与 ScaleTo(200, OutQuint)，取主菜单到达的两个时长（MainMenu.cs:285、ButtonSystem.cs:514）。 */
const FALLBACK_FADE_MS = 100
const FALLBACK_SCALE_MS = 200

/**
 * 持有者释放而没有后继占位的收尾：位置冻结在最后一帧，不再有占位几何（调用方把接手者几何固定成最后一帧）。
 *   - 过渡屏：LogoSuspending（PlayerLoader.cs:489-498）150 ms OutQuint 淡出，scale 乘 0.8 用 600 ms OutQuint；
 *     之后的游玩屏走基类 LogoArriving（OsuScreen.cs:270-273），此时 alpha 已是 0，什么也不再改。
 *   - 其它屏：后继是游玩屏或结算页，没有覆盖 LogoArriving，走基类的 FadeOut(300, OutQuint)。
 */
export function planLogoRelease(owner: LogoOwner, from: LogoFrame): HandoffPlan {
  const hold: LogoPositionProgram = { kind: 'switch', untilMs: 0, holdOn: 'from' }
  if (owner === 'loader') {
    return build(
      from,
      0,
      [tw(0, LOADER_SUSPEND_FADE_MS, EASING_OUT_QUINT, 0)],
      [tw(0, LOADER_SUSPEND_SCALE_MS, EASING_OUT_QUINT, from.scale * LOADER_SUSPEND_SCALE_FACTOR)],
      hold,
    )
  }
  return build(from, 0, [tw(0, BASE_FADE_OUT_MS, EASING_OUT_QUINT, 0)], [], hold)
}

/**
 * 官方流程里没有列出的交接（例如过渡屏中途点「首页」直接回主菜单）：不报错、不留空白，logo 就地贴住接手者，
 * alpha 100 ms OutQuint 升到 1，scale 200 ms OutQuint 走到接手者的静止值。
 */
export function planLogoFallback(from: LogoFrame, incomingRestScale: number): HandoffPlan {
  return build(
    from,
    0,
    [tw(0, FALLBACK_FADE_MS, EASING_OUT_QUINT, 1)],
    [tw(0, FALLBACK_SCALE_MS, EASING_OUT_QUINT, incomingRestScale)],
    { kind: 'switch', untilMs: 0, holdOn: 'from' },
  )
}

/** 同一属性上，给定 t 的值：取 startMs ≤ t 中（startMs, 入队序）最大的那段；它的起点是前面各段在它开始时的值。 */
function valueAt(sorted: readonly LogoTween[], entry: number, tMs: number, end: number = sorted.length): number {
  let k = -1
  for (let i = 0; i < end; i++) {
    if (sorted[i].startMs <= tMs) k = i
  }
  if (k < 0) return entry
  const t = sorted[k]
  const from = valueAt(sorted, entry, t.startMs, k)
  const p = t.durationMs <= 0 ? 1 : clamp01((tMs - t.startMs) / t.durationMs)
  return from + (t.to - from) * applyEasing(t.easing, p)
}

function lerpPoint(a: { cx: number; cy: number }, b: { cx: number; cy: number }, k: number): { cx: number; cy: number } {
  return { cx: a.cx + (b.cx - a.cx) * k, cy: a.cy + (b.cy - a.cy) * k }
}

function positionAt(plan: HandoffPlan, tMs: number, geometry: HandoffGeometry): { cx: number; cy: number } {
  const p = plan.position
  const start = { cx: plan.from.cx, cy: plan.from.cy }
  const incoming = { cx: geometry.incoming.cx, cy: geometry.incoming.cy }
  switch (p.kind) {
    case 'switch': {
      if (tMs >= p.untilMs) return incoming
      if (p.holdOn === 'outgoing' && geometry.outgoing !== null) {
        return { cx: geometry.outgoing.cx, cy: geometry.outgoing.cy }
      }
      return start
    }
    case 'move-then-track': {
      const moveTo = (t: number) =>
        lerpPoint(start, geometry.screenCentre, applyEasing(p.moveEasing, clamp01(t / p.moveMs)))
      if (tMs < p.trackStartMs) return moveTo(tMs)
      const trackFrom = moveTo(p.trackStartMs)
      return lerpPoint(trackFrom, incoming, applyEasing(p.trackEasing, clamp01((tMs - p.trackStartMs) / p.trackMs)))
    }
    case 'track':
      return lerpPoint(start, incoming, applyEasing(p.trackEasing, clamp01(tMs / p.trackMs)))
  }
}

function diameterPerScale(g: LogoGeometry): number {
  return g.visualDiameterAtRest / g.restScale
}

/** 给定计划与 t 时刻的几何，算出 logo 的帧。 */
export function logoFrameAt(plan: HandoffPlan, tMs: number, geometry: HandoffGeometry): LogoFrame {
  const alpha = valueAt(plan.alpha, plan.from.alpha, tMs)
  const scale = valueAt(plan.scale, plan.from.scale, tMs)
  const { cx, cy } = positionAt(plan, tMs, geometry)
  const fromPerScale = plan.from.scale > 0 ? plan.from.diameter / plan.from.scale : 0
  let perScale: number
  if (tMs < plan.releaseMs) {
    perScale = geometry.outgoing !== null ? diameterPerScale(geometry.outgoing) : fromPerScale
  } else {
    // 官方是同一个 OsuLogo，直径 = 尺寸 × scale，两屏之间没有换算。本仓各屏的「每单位 scale 的直径」不同（主菜单 200，选歌页按视口单位，
    // 过渡屏固定 460 参照尺寸），释放之后若直接换基准，球会在可见的那一帧突然变大或变小。所以换基准跟着 scale 的进度走：
    // 释放时的 scale 对应上一个持有者的基准，走到接手者的静止 scale 时对应接手者的基准。
    const incomingPerScale = diameterPerScale(geometry.incoming)
    const scaleAtRelease = valueAt(plan.scale, plan.from.scale, plan.releaseMs)
    const span = geometry.incoming.restScale - scaleAtRelease
    const k = fromPerScale > 0 && Math.abs(span) > 1e-9 ? clamp01((scale - scaleAtRelease) / span) : 1
    perScale = fromPerScale + (incomingPerScale - fromPerScale) * k
    if (!(fromPerScale > 0)) perScale = incomingPerScale
  }
  return { cx, cy, diameter: perScale * scale, scale, alpha }
}
