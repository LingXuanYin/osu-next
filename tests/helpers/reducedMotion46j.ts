// 46j：系统「减少动效」偏好不改变界面动效（票 46j；决策地图 Q8 裁定 (3)）的端到端夹具。
//
// 每一屏的比法：同一屏分别在 `reducedMotion: 'reduce'` 与 `'no-preference'` 的上下文里打开，同一时刻读到的动画相关
// computed style 必须相等；no-preference 那边的读数还必须确实在变，否则两边都静止也会相等，那什么都没证明。
//
// 「同一时刻」分两类做：
//   · JS 驱动的动效（rAF 与 performance.now）：主菜单按钮的悬停放大与弹跳、logo / 工具栏 / 设置页的拍点呼吸。
//     `gotoMenuFrozen` 在 goto 之前 install 并 pauseAt（都是绝对时刻），之后时间只由 `advanceTo` 的 runFor 推进，
//     两次运行每一帧的时刻逐字相同。静息心跳的相位只由绝对时刻决定（`beatPhase(now, 0, 1000)`），所以读数可比。
//   · CSS 过渡（暂停层与失败层的按钮）：假时钟管不着，它走文档时间线。悬停之后用 `document.getAnimations()`
//     逐个 pause，统一定到同一个 currentTime 再读（见 46j 的 spec）。

import { expect, type Browser, type Page, type TestInfo } from '@playwright/test'
import { collectPageErrors } from './pageErrors'

/** 假时钟的起点（UTC 毫秒）。两次运行必须相同。 */
const FROZEN_START_MS = Date.UTC(2026, 10, 10)
/** 主菜单出现之后，推到起点之后这么久才开始读数：Intro（3 s）与进场都已落定。 */
const SETTLE_MS = 8000
/** 就绪时刻对齐到的步长（ms）：rAF 的节拍格是 16 ms，拍点相位是 1000 ms 周期，2000 是它们的公倍数。 */
const ALIGN_MS = 2000
/** 主菜单按钮悬停之后读数的时刻（相对悬停）。 */
const HOVER_STEPS_MS = [0, 80, 160, 320, 640] as const
/** 工具栏与设置页的呼吸：相对就绪时刻的读数时刻。 */
const BREATH_STEPS_MS = [0, 120, 240, 480] as const

export interface MenuHoverFrame {
  readonly w: number
  readonly iconY: number
  readonly rot: number
  readonly label: string
  readonly logo: string
}

/** 假时钟的当前读数（与 `advanceTo` 同一坐标）。 */
export async function frozenNow(page: Page): Promise<number> {
  return page.evaluate(() => performance.now())
}

/** 把假时钟推到绝对时刻 `targetMs`（与 `frozenNow` 同一坐标）。不许倒退。 */
export async function advanceTo(page: Page, targetMs: number): Promise<void> {
  const now = await frozenNow(page)
  if (targetMs < now) throw new Error(`假时钟不能倒退：目标 ${targetMs}，当前 ${now}`)
  if (targetMs > now) await page.clock.runFor(targetMs - now)
}

/** 假时钟里推进，直到 `done` 为真。只用于 Intro 这种必须靠 rAF 才会走完的东西，每步 100 ms。 */
async function advanceUntil(page: Page, done: () => Promise<boolean>, what: string, maxSteps = 100): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (await done()) return
    await page.clock.runFor(100)
    await page.waitForTimeout(20)
  }
  throw new Error(`${what}：假时钟推进 ${maxSteps * 100} ms 仍未满足`)
}

/**
 * 装假时钟、停在起点，打开主菜单。返回「就绪时刻」（`frozenNow` 坐标）：返回时主菜单已出现、Intro 与进场都已落定，
 * 假时钟停着。install 与 pauseAt 都在 goto 之前；两次调用之间的真实毫秒数会进入起点，所以就绪时刻要对齐（见下）。
 */
export async function gotoMenuFrozen(page: Page): Promise<number> {
  await page.clock.install({ time: FROZEN_START_MS })
  await page.clock.pauseAt(FROZEN_START_MS + 1000)
  await page.goto('/')
  const origin = await frozenNow(page)
  await advanceUntil(page, () => page.getByTestId('main-menu').isVisible(), '主菜单应在 Intro 之后出现')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  // 就绪时刻对齐到绝对时刻的整数倍。`pauseAt` 之前 install 与 pauseAt 两次调用之间的真实毫秒数，Playwright 会重放进
  // performance.now()（起点 `origin` 就是它），每个上下文都不一样。rAF 的节拍格（16 - now % 16）与拍点相位（now % 1000）
  // 都读绝对时刻，不对齐的话两个上下文的每一帧、每个拍点都会错开（第三次绿跑：no-preference 的宽度与 rot 每次都不同）。
  // 对齐之后两次运行的就绪时刻与其后的所有读数时刻逐字相同。
  const ready = Math.ceil((origin + SETTLE_MS) / ALIGN_MS) * ALIGN_MS
  if ((await frozenNow(page)) > ready) throw new Error(`Intro 走完的假时刻超过了就绪时刻 ${ready}`)
  await advanceTo(page, ready)
  return ready
}

/**
 * 等 `rootTestId` 下按钮相关的有限动画（按钮本身、它的后代、它的祖先）全部结束。只等真实时间里还在走的那几条：无限动画（logo 的 ripple）不算。
 * CSS 过渡走文档时间线，假时钟管不着：展开的宽度过渡（带 `--mm-expand-delay`）、悬停与离开时的 `::before` / `::after` / 字距过渡，
 * 都按真实时间走。悬停的起点取决于它们走到哪了，所以读数之前必须先等它们落定，两次运行才取到同一个起点。
 * 第一次绿跑 U12 的宽度差 0.2 px、失败层 quit 按钮的 `::before` 差 0.0025，都是这个原因。
 */
export async function settleButtonTransitions(page: Page, rootTestId: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate((id: string) => {
          const root = document.querySelector(`[data-testid="${id}"]`)
          if (!root) return -1
          const buttons = Array.from(root.querySelectorAll('.mm-button, .menu-button'))
          return document.getAnimations().filter((a) => {
            if (a.playState !== 'running' && !a.pending) return false
            if (a.effect?.getComputedTiming().iterations === Infinity) return false
            const target = (a.effect as KeyframeEffect | null)?.target
            if (!target || !root.contains(target)) return false
            return buttons.some((b) => b === target || b.contains(target) || target.contains(b))
          }).length
        }, rootTestId),
      { timeout: 10_000, intervals: [50] },
    )
    .toBe(0)
}

async function widthOf(page: Page, testId: string): Promise<number> {
  return page.evaluate((id) => (document.querySelector(`[data-testid="${id}"]`) as HTMLElement).getBoundingClientRect().width, testId)
}

async function readMenuFrame(page: Page): Promise<MenuHoverFrame> {
  return page.evaluate(() => {
    const btn = document.querySelector('[data-testid="menu-button-settings"]') as HTMLElement
    const icon = btn.querySelector('.mm-button-icon') as HTMLElement
    const label = btn.querySelector('.mm-button-label') as HTMLElement
    // 117：logo 的节拍缩放写在 `.menu-logo-visual` 上（此前写在一个空的 `.menu-logo-pulse` 层上）。
    const pulse = document.querySelector('[data-testid="menu-logo-visual"]') as HTMLElement
    return {
      w: btn.getBoundingClientRect().width,
      iconY: parseFloat(icon.style.getPropertyValue('translate').split(' ')[1] ?? '0') || 0,
      rot: parseFloat(icon.style.getPropertyValue('rotate')) || 0,
      label: getComputedStyle(label).opacity,
      logo: getComputedStyle(pulse).transform,
    }
  })
}

/**
 * 主菜单：点 logo 展开（展开是 CSS 过渡，按真实时间等它落定，`settleButtonTransitions` 等到没有在走的过渡为止），移开指针，
 * 再悬停「设置」，之后按假时刻读按钮的宽度、图标的位移与旋转、标签的不透明度，以及 logo 拍点的 transform。
 */
export async function readMenuHover(page: Page): Promise<MenuHoverFrame[]> {
  const ready = await gotoMenuFrozen(page)
  await page.getByTestId('menu-logo').click()
  // 117（A-01）：按钮宽 160 个屏幕单位，u = min(W/1024, (H − 40·s1)/768)。
  const u = await page.evaluate(() => {
    const s1 = Math.min(innerWidth / 1024, innerHeight / 768)
    return Math.min(innerWidth / 1024, (innerHeight - 40 * s1) / 768)
  })
  await expect.poll(() => widthOf(page, 'menu-button-play'), { timeout: 10_000 }).toBeCloseTo(160 * u, 0)
  await settleButtonTransitions(page, 'main-menu')
  await advanceTo(page, ready + 2000)
  await page.mouse.move(2, 2)
  await settleButtonTransitions(page, 'main-menu')
  await advanceTo(page, ready + 3000)
  await page.getByTestId('menu-button-settings').hover({ force: true })
  const frames: MenuHoverFrame[] = []
  for (const step of HOVER_STEPS_MS) {
    await advanceTo(page, ready + 3000 + step)
    frames.push(await readMenuFrame(page))
  }
  return frames
}

/** 工具栏的点唱机按钮：静息心跳下它的不透明度随拍呼吸（`.jukebox-btn:global(.idle)`）。 */
export async function readToolbarBreath(page: Page): Promise<string[]> {
  const ready = await gotoMenuFrozen(page)
  const out: string[] = []
  for (const step of BREATH_STEPS_MS) {
    await advanceTo(page, ready + step)
    out.push(await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="toolbar-jukebox-toggle"]') as HTMLElement).opacity))
  }
  return out
}

/** 设置页：从工具栏打开，之后读背景光晕（`.settings-beat-glow`，46b 之前是 `.settings-screen::before`）的不透明度，它在静息心跳下随拍呼吸。 */
export async function readSettingsBreath(page: Page): Promise<string[]> {
  const ready = await gotoMenuFrozen(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const out: string[] = []
  for (const step of BREATH_STEPS_MS) {
    await advanceTo(page, ready + step)
    out.push(
      await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="settings-screen"] > .settings-beat-glow') as HTMLElement).opacity),
    )
  }
  return out
}

/**
 * 同一个读数函数在 reduce 与 no-preference 两个上下文里各跑一次（每次都是新上下文，互不带状态）。
 * `read` 收到的第二个参数是这一次的偏好值，便于读数函数自己在标签里写上它。
 * 页面的 console error 与 pageerror 必须为空。
 */
export async function readBothPreferences<T>(
  browser: Browser,
  testInfo: TestInfo,
  read: (page: Page, reducedMotion: 'reduce' | 'no-preference') => Promise<T>,
): Promise<{ reduce: T; noPreference: T }> {
  const baseURL = testInfo.project.use.baseURL
  const results: Partial<Record<'reduce' | 'noPreference', T>> = {}
  for (const [key, reducedMotion] of [
    ['reduce', 'reduce'],
    ['noPreference', 'no-preference'],
  ] as const) {
    const ctx = await browser.newContext({ reducedMotion, baseURL })
    try {
      const page = await ctx.newPage()
      const errors = collectPageErrors(page)
      results[key] = await read(page, reducedMotion)
      expect(errors, `reducedMotion=${reducedMotion}：页面不应有 console error / pageerror`).toEqual([])
    } finally {
      await ctx.close()
    }
  }
  return { reduce: results.reduce as T, noPreference: results.noPreference as T }
}
