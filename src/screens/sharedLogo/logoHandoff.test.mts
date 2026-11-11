// 共享 logo 交接的纯函数单测（seam：`planLogoHandoff`、`logoFrameAt`）。
//
// 期望值写的是闭式，不调用被测模块：InSine = 1-cos(pπ/2)，OutQuint = 1-(1-p)^5，Out = p(2-p)（framework
// DefaultEasingFunction.cs:50-52、:84-85、:92-93）。InOutExpo 带 framework 的 expo_offset，闭式会差一截，
// 所以那一条用 `applyEasing(20, p)`（easing.ts 的逐字移植，已由 loaderTimeline 的测试锁过）。
//
// 覆盖：intro→menu、menu→select（H1）、select→loader（H2，含 quickRestart）、loader→select（H3，含 alpha 门槛）、
// select→menu（H4）；每段的起点、关键帧、终点之后；同属性两段起点相同时谁生效（H2 的 alpha，framework
// TargetGroupingTransformTracker.cs:225-256 与 :110-211）；未定义的交接必须报错。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyEasing } from '../../storyboard/easing.ts'
import { planLogoHandoff, planLogoRelease, planLogoFallback, logoFrameAt } from './logoHandoff.ts'
import type { HandoffGeometry, LogoFrame, LogoGeometry, PriorLogo } from './logoHandoff.ts'

const inSine = (p: number) => 1 - Math.cos((p * Math.PI) / 2)
const outQuint = (p: number) => 1 - (1 - p) ** 5
const outQuad = (p: number) => p * (2 - p)
const lerp = (a: number, b: number, k: number) => a + (b - a) * k

/** 同一个 OsuLogo 在 scale 1 时的直径（测试用定值）。各屏的 visualDiameterAtRest = BASE × restScale。 */
const BASE = 800
const CENTRE = { cx: 640, cy: 360 }

function geo(cx: number, cy: number, restScale: number): LogoGeometry {
  return { cx, cy, visualDiameterAtRest: BASE * restScale, restScale }
}

function frame(cx: number, cy: number, scale: number, alpha: number): LogoFrame {
  return { cx, cy, scale, alpha, diameter: BASE * scale }
}

function hold(incoming: LogoGeometry, outgoing: LogoGeometry | null = null): HandoffGeometry {
  return { outgoing, incoming, screenCentre: CENTRE }
}

function near(actual: LogoFrame, want: Partial<LogoFrame>, label: string): void {
  for (const key of Object.keys(want) as (keyof LogoFrame)[]) {
    const w = want[key]
    if (w === undefined) continue
    assert.ok(Math.abs(actual[key] - w) < 1e-6, `${label}：${key} 应为 ${w}，实际 ${actual[key]}`)
  }
}

// ---------- intro → menu（片头结束，主菜单第一次 LogoArriving，非 resuming）----------

test('intro → menu：片头结束时 logo 在屏心、scale 1、alpha 1；base FadeOut(300) 被 FadeIn(100) 同起点取代，alpha 保持 1', () => {
  const prev: PriorLogo = { owner: 'intro', last: frame(640, 360, 1, 1) }
  const plan = planLogoHandoff(prev, 'menu', 'enter')
  const g = hold(geo(640, 360, 0.5))
  near(logoFrameAt(plan, 0, g), { cx: 640, cy: 360, scale: 1, alpha: 1, diameter: 800 }, 'intro→menu t=0')
  near(logoFrameAt(plan, 50, g), { alpha: 1 }, 'intro→menu t=50')
  near(logoFrameAt(plan, 800, g), { cx: 640, cy: 360, scale: 1, alpha: 1 }, 'intro→menu t=800')
})

test('intro → menu：入场前 alpha 为 0 时 FadeIn(100, OutQuint) 从 0 起，不是从 1 起（起点取进入时的值）', () => {
  const prev: PriorLogo = { owner: 'intro', last: frame(640, 360, 1, 0) }
  const plan = planLogoHandoff(prev, 'menu', 'enter')
  near(logoFrameAt(plan, 50, hold(geo(640, 360, 0.5))), { alpha: outQuint(0.5) }, 'intro→menu alpha 0 入场 t=50')
})

// ---------- menu → select（H1，主菜单 LogoSuspending，非 resuming 的选歌页 LogoArriving）----------

const menuPrev: PriorLogo = { owner: 'menu', last: frame(400, 300, 0.5, 1) }
const selectFooter = geo(1000, 500, 0.4)

test('H1 t=0：持有者（menu）的几何照读，alpha 1，scale 0.5', () => {
  const plan = planLogoHandoff(menuPrev, 'select', 'enter')
  near(logoFrameAt(plan, 0, hold(selectFooter, geo(400, 300, 0.5))), { cx: 400, cy: 300, scale: 0.5, alpha: 1, diameter: 400 }, 'H1 t=0')
})

test('H1 t=240：淡出 InSine(0.8)、缩放 0.5→0.2 InSine(0.8)；释放之前位置跟随持有者', () => {
  const plan = planLogoHandoff(menuPrev, 'select', 'enter')
  const k = inSine(0.8)
  const f = logoFrameAt(plan, 240, hold(selectFooter, geo(400, 300, 0.5)))
  near(f, { cx: 400, cy: 300, alpha: 1 - k, scale: 0.5 - 0.3 * k, diameter: BASE * (0.5 - 0.3 * k) }, 'H1 t=240')
})

test('H1 持有期间 outgoing 每帧重读：持有者的位置变了，t=100 的位置跟着变', () => {
  const plan = planLogoHandoff(menuPrev, 'select', 'enter')
  near(logoFrameAt(plan, 100, hold(selectFooter, geo(350, 300, 0.5))), { cx: 350, cy: 300 }, 'H1 outgoing 移动 t=100')
})

test('H1 t=300：释放，alpha 0、scale 0.2，位置交给页脚 facade（瞬时贴住，SongSelect.cs:777-782）', () => {
  const plan = planLogoHandoff(menuPrev, 'select', 'enter')
  near(logoFrameAt(plan, 300, hold(selectFooter, geo(400, 300, 0.5))), { cx: 1000, cy: 500, scale: 0.2, alpha: 0, diameter: 160 }, 'H1 t=300')
})

test('H1 t=420：页脚淡入 240 OutQuint（p=0.5）、缩放 0.2→0.4 OutQuint', () => {
  const plan = planLogoHandoff(menuPrev, 'select', 'enter')
  near(logoFrameAt(plan, 420, hold(selectFooter)), { alpha: outQuint(0.5), scale: 0.2 + 0.2 * outQuint(0.5) }, 'H1 t=420')
})

test('H1 t=540：终点 alpha 1、scale 0.4（SongSelect.cs:785 logo_scale）', () => {
  const plan = planLogoHandoff(menuPrev, 'select', 'enter')
  near(logoFrameAt(plan, 540, hold(selectFooter)), { cx: 1000, cy: 500, scale: 0.4, alpha: 1, diameter: 320 }, 'H1 t=540')
})

// ---------- select → loader（H2，选歌页 LogoSuspending 只停止跟踪；PlayerLoader LogoArriving）----------

const selectPrev: PriorLogo = { owner: 'select', last: frame(1000, 500, 0.4, 1) }
const loaderTitle = geo(300, 120, 0.15)

test('H2 non-quick：alpha 恒为 1。FadeOut(300) 与 FadeIn(350) 同起点，后入队的 FadeIn 取代前者（framework 在 FadeIn 第一次 Apply 时移除前者），起点为进入时的 1', () => {
  const plan = planLogoHandoff(selectPrev, 'loader', 'enter')
  for (const t of [0, 150, 300, 350, 500]) {
    near(logoFrameAt(plan, t, hold(loaderTitle)), { alpha: 1 }, `H2 non-quick alpha t=${t}`)
  }
})

test('H2 non-quick：入场 alpha 为 0.5 时 FadeIn 从 0.5 线性到 1（t=175 为 0.75，t=350 为 1）', () => {
  const plan = planLogoHandoff({ owner: 'select', last: frame(1000, 500, 0.4, 0.5) }, 'loader', 'enter')
  near(logoFrameAt(plan, 0, hold(loaderTitle)), { alpha: 0.5 }, 'H2 alpha 0.5 t=0')
  near(logoFrameAt(plan, 175, hold(loaderTitle)), { alpha: 0.75 }, 'H2 alpha 0.5 t=175')
  near(logoFrameAt(plan, 350, hold(loaderTitle)), { alpha: 1 }, 'H2 alpha 0.5 t=350')
})

test('H2 scale：0.4 → 0.15，OutQuint 300 ms（PlayerLoader.cs:462）：t=150 为 0.1578125，t=300 为 0.15', () => {
  const plan = planLogoHandoff(selectPrev, 'loader', 'enter')
  near(logoFrameAt(plan, 0, hold(loaderTitle)), { scale: 0.4 }, 'H2 scale t=0')
  near(logoFrameAt(plan, 150, hold(loaderTitle)), { scale: 0.4 - 0.25 * outQuint(0.5) }, 'H2 scale t=150')
  near(logoFrameAt(plan, 300, hold(loaderTitle)), { scale: 0.15, diameter: 120 }, 'H2 scale t=300')
})

test('H2 直径连续：两个屏的「每单位 scale 的直径」不同（选歌页 400，过渡屏 480）时，t=0 的直径仍是上一帧的直径，之后随 scale 走完比例，终点是占位的静止直径', () => {
  // 官方是同一个 OsuLogo，直径 = 尺寸 × scale，没有换算上的跳变；本仓两屏的像素基准不同（选歌页按视口单位，过渡屏是固定 460 参照尺寸），
  // 所以接手那一刻若直接换基准，球会在 alpha 为 1 的那一帧突然变大 / 变小。
  const select400: PriorLogo = { owner: 'select', last: { cx: 1000, cy: 500, scale: 0.4, alpha: 1, diameter: 400 * 0.4 } }
  const loader480: LogoGeometry = { cx: 300, cy: 120, restScale: 0.15, visualDiameterAtRest: 480 * 0.15 }
  const plan = planLogoHandoff(select400, 'loader', 'enter')
  near(logoFrameAt(plan, 0, hold(loader480)), { diameter: 160 }, 'H2 直径 t=0 仍是上一帧')
  // t=150：scale 走了 OutQuint(0.5) 的比例，直径的每单位基准同比例从 400 走到 480
  const k = outQuint(0.5)
  const scale150 = 0.4 + (0.15 - 0.4) * k
  near(logoFrameAt(plan, 150, hold(loader480)), { diameter: (400 + (480 - 400) * k) * scale150 }, 'H2 直径 t=150')
  near(logoFrameAt(plan, 300, hold(loader480)), { diameter: 72 }, 'H2 直径 t=300 = 占位的静止直径')
})

test('H1 直径：主菜单（每单位 200）→ 选歌页（每单位 400）在释放之后随 scale 0.2→0.4 走完比例，t=300 仍是 200 × 0.2', () => {
  const menu200: PriorLogo = { owner: 'menu', last: { cx: 400, cy: 300, scale: 0.5, alpha: 1, diameter: 100 } }
  const select400: LogoGeometry = { cx: 1000, cy: 500, restScale: 0.4, visualDiameterAtRest: 160 }
  const plan = planLogoHandoff(menu200, 'select', 'enter')
  near(logoFrameAt(plan, 300, hold(select400)), { diameter: 40 }, 'H1 直径 t=300')
  const k = outQuint(0.5)
  near(logoFrameAt(plan, 420, hold(select400)), { diameter: (200 + 200 * k) * (0.2 + 0.2 * k) }, 'H1 直径 t=420')
  near(logoFrameAt(plan, 540, hold(select400)), { diameter: 160 }, 'H1 直径 t=540')
})

test('H2 位置：t=0 在页脚 facade；t=150 按 MoveTo(屏心, 300, OutQuint)（PlayerLoader.cs:458-460）', () => {
  const plan = planLogoHandoff(selectPrev, 'loader', 'enter')
  near(logoFrameAt(plan, 0, hold(loaderTitle)), { cx: 1000, cy: 500 }, 'H2 pos t=0')
  const k = outQuint(0.5)
  near(logoFrameAt(plan, 150, hold(loaderTitle)), { cx: lerp(1000, 640, k), cy: lerp(500, 360, k) }, 'H2 pos t=150')
})

test('H2 位置：t=250 为 MoveTo 的 250 ms 时刻；t=300、t=500 进入 500 ms InOutExpo 跟踪，起点是 t=250 的位置，终点每帧重读目标', () => {
  const plan = planLogoHandoff(selectPrev, 'loader', 'enter')
  const k250 = outQuint(250 / 300)
  const p250 = { cx: lerp(1000, 640, k250), cy: lerp(500, 360, k250) }
  near(logoFrameAt(plan, 250, hold(loaderTitle)), { cx: p250.cx, cy: p250.cy }, 'H2 pos t=250')

  const k300 = applyEasing(20, 50 / 500)
  near(
    logoFrameAt(plan, 300, hold(loaderTitle)),
    { cx: lerp(p250.cx, 300, k300), cy: lerp(p250.cy, 120, k300) },
    'H2 pos t=300（跟踪）',
  )

  const moved = geo(310, 130, 0.15)
  const k500 = applyEasing(20, 250 / 500)
  near(
    logoFrameAt(plan, 500, hold(moved)),
    { cx: lerp(p250.cx, 310, k500), cy: lerp(p250.cy, 130, k500) },
    'H2 pos t=500（目标已移动，按新目标）',
  )
})

test('H2 位置：t=750 起等于占位（InOutExpo 走完），t=1000 为终点', () => {
  const plan = planLogoHandoff(selectPrev, 'loader', 'enter')
  near(logoFrameAt(plan, 750, hold(loaderTitle)), { cx: 300, cy: 120 }, 'H2 pos t=750')
  near(logoFrameAt(plan, 1000, hold(loaderTitle)), { cx: 300, cy: 120, scale: 0.15, alpha: 1, diameter: 120 }, 'H2 终点')
})

test('H2 quickRestart：FadeOut(300) 在 300 结束后保持 0；500 ms 延迟（PlayerLoader.cs:121、:466-467）后 FadeIn(350) 从 0 线性到 1', () => {
  const plan = planLogoHandoff(selectPrev, 'loader', 'quickRestart')
  near(logoFrameAt(plan, 0, hold(loaderTitle)), { alpha: 1 }, 'quick t=0')
  near(logoFrameAt(plan, 150, hold(loaderTitle)), { alpha: 1 - outQuint(0.5) }, 'quick t=150')
  near(logoFrameAt(plan, 300, hold(loaderTitle)), { alpha: 0 }, 'quick t=300')
  near(logoFrameAt(plan, 400, hold(loaderTitle)), { alpha: 0 }, 'quick t=400')
  near(logoFrameAt(plan, 500, hold(loaderTitle)), { alpha: 0 }, 'quick t=500')
  near(logoFrameAt(plan, 675, hold(loaderTitle)), { alpha: 0.5 }, 'quick t=675')
  near(logoFrameAt(plan, 850, hold(loaderTitle)), { alpha: 1 }, 'quick t=850')
})

// ---------- loader → select（H3，过渡屏 LogoExiting 释放；选歌页 resuming 的 LogoArriving）----------

const loaderPrev: PriorLogo = { owner: 'loader', last: frame(300, 120, 0.15, 1) }

test('H3 resume（alpha 1 > 0.8）：alpha 恒 1；scale 0.15→0.4 OutQuint 240；位置从释放点按 OutQuint 400 ms 跟踪页脚', () => {
  const plan = planLogoHandoff(loaderPrev, 'select', 'resume')
  near(logoFrameAt(plan, 0, hold(selectFooter)), { cx: 300, cy: 120, scale: 0.15, alpha: 1 }, 'H3 t=0')
  near(
    logoFrameAt(plan, 200, hold(selectFooter)),
    {
      cx: lerp(300, 1000, outQuint(0.5)),
      cy: lerp(120, 500, outQuint(0.5)),
      scale: 0.15 + 0.25 * outQuint(200 / 240),
      alpha: 1,
    },
    'H3 t=200',
  )
  near(logoFrameAt(plan, 400, hold(selectFooter)), { cx: 1000, cy: 500, scale: 0.4, alpha: 1 }, 'H3 t=400')
})

test('H3 门槛：alpha = 0.8 不过门（条件是 > 0.8，SongSelect.cs:775）：瞬时贴住页脚，alpha 从 0 淡入 240 OutQuint，scale 0.2→0.4', () => {
  const plan = planLogoHandoff({ owner: 'loader', last: frame(300, 120, 0.15, 0.8) }, 'select', 'resume')
  near(logoFrameAt(plan, 0, hold(selectFooter)), { cx: 1000, cy: 500, scale: 0.2, alpha: 0 }, 'H3 瞬时 t=0')
  near(logoFrameAt(plan, 120, hold(selectFooter)), { alpha: outQuint(0.5), scale: 0.2 + 0.2 * outQuint(0.5) }, 'H3 瞬时 t=120')
  near(logoFrameAt(plan, 240, hold(selectFooter)), { cx: 1000, cy: 500, scale: 0.4, alpha: 1 }, 'H3 瞬时 t=240')
})

test('H3 门槛：alpha = 0.81 过门，t=0 仍在释放点（走 400 ms 跟踪，不瞬时）', () => {
  const plan = planLogoHandoff({ owner: 'loader', last: frame(300, 120, 0.15, 0.81) }, 'select', 'resume')
  near(logoFrameAt(plan, 0, hold(selectFooter)), { cx: 300, cy: 120 }, 'H3 过门 t=0')
  near(logoFrameAt(plan, 200, hold(selectFooter)), { cx: lerp(300, 1000, outQuint(0.5)) }, 'H3 过门 t=200')
})

// ---------- select → menu（H4，选歌页 LogoExiting 120 ms 退出；主菜单 resuming 的 LogoArriving 在 120 ms 起）----------

const menuTopLevel = geo(200, 300, 0.5)

test('H4 0-120 ms：选歌页退场 Out 120 淡出缩小（SongSelect.cs:814-815），位置冻结在释放点', () => {
  const plan = planLogoHandoff(selectPrev, 'menu', 'resume')
  const k = outQuad(0.5)
  near(logoFrameAt(plan, 60, hold(menuTopLevel)), { cx: 1000, cy: 500, alpha: 1 - k, scale: 0.4 - 0.2 * k }, 'H4 t=60')
})

test('H4 120 ms 起：主菜单 FadeIn(100, OutQuint) 从 0 起、ScaleTo(0.5, 200, OutQuint) 从 0.2 起（ButtonSystem.cs:514），位置跟随主菜单几何', () => {
  const plan = planLogoHandoff(selectPrev, 'menu', 'resume')
  near(logoFrameAt(plan, 120, hold(menuTopLevel)), { cx: 200, cy: 300, scale: 0.2, alpha: 0, diameter: 160 }, 'H4 t=120')
  near(
    logoFrameAt(plan, 170, hold(menuTopLevel)),
    { alpha: outQuint(0.5), scale: 0.2 + 0.3 * outQuint(0.25) },
    'H4 t=170',
  )
  near(logoFrameAt(plan, 220, hold(menuTopLevel)), { alpha: 1 }, 'H4 t=220')
})

test('H4 终点 320 ms：alpha 1、scale 0.5、diameter 400（主菜单 TopLevel 静止）', () => {
  const plan = planLogoHandoff(selectPrev, 'menu', 'resume')
  near(logoFrameAt(plan, 320, hold(menuTopLevel)), { cx: 200, cy: 300, scale: 0.5, alpha: 1, diameter: 400 }, 'H4 终点')
})

// ---------- 终点之后等于占位几何 ----------

test('每段交接：终点之后（endMs + 1000）frame 等于占位几何（位置 = 接手者，scale/alpha = 终值）', () => {
  const cases: { label: string; prev: PriorLogo; next: 'menu' | 'select' | 'loader'; arrival: 'enter' | 'resume' | 'quickRestart'; incoming: LogoGeometry; scale: number; alpha: number }[] = [
    { label: 'intro→menu', prev: { owner: 'intro', last: frame(640, 360, 1, 1) }, next: 'menu', arrival: 'enter', incoming: geo(640, 360, 0.5), scale: 1, alpha: 1 },
    { label: 'menu→select', prev: menuPrev, next: 'select', arrival: 'enter', incoming: selectFooter, scale: 0.4, alpha: 1 },
    { label: 'select→loader', prev: selectPrev, next: 'loader', arrival: 'enter', incoming: loaderTitle, scale: 0.15, alpha: 1 },
    { label: 'select→loader quick', prev: selectPrev, next: 'loader', arrival: 'quickRestart', incoming: loaderTitle, scale: 0.15, alpha: 1 },
    { label: 'loader→select resume', prev: loaderPrev, next: 'select', arrival: 'resume', incoming: selectFooter, scale: 0.4, alpha: 1 },
    { label: 'loader→select 门槛不过', prev: { owner: 'loader', last: frame(300, 120, 0.15, 0.5) }, next: 'select', arrival: 'resume', incoming: selectFooter, scale: 0.4, alpha: 1 },
    { label: 'select→menu resume', prev: selectPrev, next: 'menu', arrival: 'resume', incoming: menuTopLevel, scale: 0.5, alpha: 1 },
  ]
  for (const c of cases) {
    const plan = planLogoHandoff(c.prev, c.next, c.arrival)
    const end = plan.endMs + 1000
    const f = logoFrameAt(plan, end, hold(c.incoming))
    near(
      f,
      { cx: c.incoming.cx, cy: c.incoming.cy, scale: c.scale, alpha: c.alpha, diameter: BASE * c.scale },
      `${c.label} 终点之后`,
    )
  }
})

// ---------- 终点时刻：同属性后入队的补间取代前者，前者只算到被取代为止 ----------

test('endMs：intro→menu 100（FadeOut 300 被 FadeIn 100 取代）；menu→select 540；select→loader 750 / quick 850；loader→select resume 400；select→menu 320', () => {
  assert.equal(planLogoHandoff({ owner: 'intro', last: frame(640, 360, 1, 1) }, 'menu', 'enter').endMs, 100)
  assert.equal(planLogoHandoff(menuPrev, 'select', 'enter').endMs, 540)
  assert.equal(planLogoHandoff(selectPrev, 'loader', 'enter').endMs, 750)
  assert.equal(planLogoHandoff(selectPrev, 'loader', 'quickRestart').endMs, 850)
  assert.equal(planLogoHandoff(loaderPrev, 'select', 'resume').endMs, 400)
  assert.equal(planLogoHandoff(selectPrev, 'menu', 'resume').endMs, 320)
})

// ---------- 未定义的交接必须报错 ----------

test('没有这条交接的规则时报错：没有上一个 owner、menu→loader、loader→select enter、menu→select resume', () => {
  assert.throws(() => planLogoHandoff(null, 'menu', 'enter'), /No rule for this handoff/)
  assert.throws(() => planLogoHandoff(menuPrev, 'loader', 'enter'), /No rule for this handoff/)
  assert.throws(() => planLogoHandoff({ owner: 'loader', last: frame(300, 120, 0.15, 1) }, 'select', 'enter'), /No rule for this handoff/)
  assert.throws(() => planLogoHandoff(menuPrev, 'select', 'resume'), /No rule for this handoff/)
})

// ---------- 05e 接线轮：前一个占位者不是选歌页的到达 ----------
//
// 官方：重开、结算页重试回到过渡屏时，前一屏是游玩屏或结算页，它们走基类 LogoArriving，logo 已淡到 0（OsuScreen.cs:270-273）；
// 过渡屏 LogoArriving 不看前一屏（PlayerLoader.cs:452-477）。本仓游玩屏、结算页不占位，所以前一个占位者是过渡屏自己，帧里 alpha 已是 0。

const loaderFaded: PriorLogo = { owner: 'loader', last: frame(300, 120, 0.12, 0) }

test('快速重开（前一个占位者是过渡屏，alpha 0）：起点透明度取上一帧的 0，500 ms 后线性升到 1（t=675 为 0.5，t=850 为 1）', () => {
  const plan = planLogoHandoff(loaderFaded, 'loader', 'quickRestart')
  near(logoFrameAt(plan, 0, hold(loaderTitle)), { alpha: 0 }, 'quick(loader) t=0')
  near(logoFrameAt(plan, 400, hold(loaderTitle)), { alpha: 0 }, 'quick(loader) t=400')
  near(logoFrameAt(plan, 675, hold(loaderTitle)), { alpha: 0.5 }, 'quick(loader) t=675')
  near(logoFrameAt(plan, 850, hold(loaderTitle)), { alpha: 1 }, 'quick(loader) t=850')
})

test('快速重开：前一个占位者最后一帧 alpha 为 0.6 时 t=0 就是 0.6，没有写死的起点', () => {
  const plan = planLogoHandoff({ owner: 'loader', last: frame(300, 120, 0.12, 0.6) }, 'loader', 'quickRestart')
  near(logoFrameAt(plan, 0, hold(loaderTitle)), { alpha: 0.6 }, 'quick(0.6) t=0')
})

test('过渡屏 resume（重开回到过渡屏）：不移到屏心；scale 0.12→0.15 OutQuint 300；位置 0 过渡直接贴住占位；alpha 0→1 线性 350', () => {
  const plan = planLogoHandoff(loaderFaded, 'loader', 'resume')
  near(logoFrameAt(plan, 0, hold(loaderTitle)), { cx: 300, cy: 120, scale: 0.12, alpha: 0 }, 'resume t=0')
  near(logoFrameAt(plan, 150, hold(loaderTitle)), { cx: 300, cy: 120, scale: 0.12 + 0.03 * outQuint(0.5), alpha: 150 / 350 }, 'resume t=150')
  near(logoFrameAt(plan, 350, hold(loaderTitle)), { cx: 300, cy: 120, scale: 0.15, alpha: 1 }, 'resume t=350')
  // 占位被移动：下一帧就在新位置（0 过渡）。
  near(logoFrameAt(plan, 10, hold(geo(310, 130, 0.15))), { cx: 310, cy: 130 }, 'resume 占位移动')
})

test('过渡屏的 endMs：resume 350（alpha 线性淡入最长）；quick 850；从过渡屏来的 enter 750', () => {
  assert.equal(planLogoHandoff(loaderFaded, 'loader', 'resume').endMs, 350)
  assert.equal(planLogoHandoff(loaderFaded, 'loader', 'quickRestart').endMs, 850)
  assert.equal(planLogoHandoff(loaderFaded, 'loader', 'enter').endMs, 750)
})

test('结算页重试（前一个占位者是过渡屏，enter）：alpha 起点取上一帧的 0，MoveTo 屏心照常', () => {
  const plan = planLogoHandoff(loaderFaded, 'loader', 'enter')
  near(logoFrameAt(plan, 0, hold(loaderTitle)), { alpha: 0 }, 'enter(loader) t=0')
  near(logoFrameAt(plan, 175, hold(loaderTitle)), { alpha: 0.5 }, 'enter(loader) t=175')
})

test('选歌页 resume：前一个占位者是选歌页自己（成绩页返回，logo 已被基类淡到 0）走同一套门槛：alpha 0 不过门，瞬时贴住再淡入', () => {
  const plan = planLogoHandoff({ owner: 'select', last: frame(1000, 500, 0.4, 0) }, 'select', 'resume')
  near(logoFrameAt(plan, 0, hold(selectFooter)), { cx: 1000, cy: 500, scale: 0.2, alpha: 0 }, 'select(select) t=0')
  near(logoFrameAt(plan, 120, hold(selectFooter)), { alpha: outQuint(0.5), scale: 0.2 + 0.2 * outQuint(0.5) }, 'select(select) t=120')
  near(logoFrameAt(plan, 240, hold(selectFooter)), { alpha: 1, scale: 0.4 }, 'select(select) t=240')
})

test('主菜单回到 Initial（scale 1）时 select→menu 的缩放终点跟随接手者的静止 scale，不写死 0.5', () => {
  const plan = planLogoHandoff(selectPrev, 'menu', 'resume', { menuRestScale: 1 })
  near(logoFrameAt(plan, 120 + 200, hold(geo(640, 360, 1))), { scale: 1, alpha: 1, diameter: BASE }, 'select→menu(Initial) 终点')
  near(logoFrameAt(plan, 120 + 100, hold(geo(640, 360, 1))), { scale: 0.2 + 0.8 * outQuint(0.5) }, 'select→menu(Initial) 中点')
})

// ---------- 没有后继的释放：logo 自己收尾 ----------

/** 释放之后没有接手者：位置、每单位 scale 的直径都冻结在释放那一帧。 */
function frozenAt(last: LogoFrame): HandoffGeometry {
  return { outgoing: null, incoming: { cx: last.cx, cy: last.cy, visualDiameterAtRest: last.diameter, restScale: last.scale }, screenCentre: CENTRE }
}

test('过渡屏放行（LogoSuspending，PlayerLoader.cs:489-498）：150 ms OutQuint 淡出，scale 乘 0.8 用 600 ms OutQuint，位置冻结', () => {
  const last = frame(300, 120, 0.15, 1)
  const plan = planLogoRelease('loader', last)
  const g = frozenAt(last)
  near(logoFrameAt(plan, 0, g), { cx: 300, cy: 120, scale: 0.15, alpha: 1 }, 'release loader t=0')
  near(logoFrameAt(plan, 75, g), { alpha: 1 - outQuint(0.5), scale: lerp(0.15, 0.12, outQuint(75 / 600)) }, 'release loader t=75')
  near(logoFrameAt(plan, 150, g), { alpha: 0 }, 'release loader t=150')
  near(logoFrameAt(plan, 600, g), { scale: 0.12, alpha: 0, cx: 300, cy: 120 }, 'release loader t=600')
  assert.equal(plan.endMs, 600)
})

test('其它屏的释放（后继是游玩屏或结算页，基类 LogoArriving，OsuScreen.cs:270-273）：300 ms OutQuint 淡到 0，scale 不变', () => {
  const last = frame(1000, 500, 0.4, 1)
  const plan = planLogoRelease('select', last)
  const g = frozenAt(last)
  near(logoFrameAt(plan, 150, g), { alpha: 1 - outQuint(0.5), scale: 0.4, cx: 1000, cy: 500 }, 'release select t=150')
  near(logoFrameAt(plan, 300, g), { alpha: 0 }, 'release select t=300')
  assert.equal(plan.endMs, 300)
})

test('释放从当前 alpha 起：已经是 0.5 时 t=0 就是 0.5', () => {
  const last = frame(1000, 500, 0.4, 0.5)
  near(logoFrameAt(planLogoRelease('select', last), 0, frozenAt(last)), { alpha: 0.5 }, 'release 0.5 t=0')
})

// ---------- 官方规则没有列出的组合：就地淡入到接手者的静止值 ----------

test('没有规则的组合（例如过渡屏 → 主菜单）：位置贴住接手者，alpha 100 ms OutQuint 升到 1，scale 200 ms OutQuint 到接手者的静止 scale', () => {
  const plan = planLogoFallback(frame(300, 120, 0.15, 1), 0.5)
  const g = hold(geo(200, 300, 0.5))
  near(logoFrameAt(plan, 0, g), { cx: 200, cy: 300, scale: 0.15, alpha: 1 }, 'fallback t=0')
  near(logoFrameAt(plan, 100, g), { scale: lerp(0.15, 0.5, outQuint(0.5)), alpha: 1 }, 'fallback t=100')
  near(logoFrameAt(plan, 200, g), { scale: 0.5, alpha: 1, diameter: BASE * 0.5 }, 'fallback t=200')
})
