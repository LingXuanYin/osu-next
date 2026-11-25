// 274：游玩期间指针不动时，光标层不再每帧做命中检测（`document.elementFromPoint`，同步布局读取）。
// 票面：`.scratch/rebuild/issues/274-cursor-hit-test-every-frame.md`；来历见 `close-2026-11-14/c-gpstart.md`（272 的范围外发现）。
//
// 官方 `GlobalCursorDisplay.Update` 每帧看悬停（`GlobalCursorDisplay.cs:76-91`），浏览器里那是一次「先把脏样式与布局算完」的读取。
// 现在 `CursorDisplay` 只在指针动了 / 提供者登记变了 / 宿主报告布局变了时重做（`cursorDisplay.ts` 的 `invalidateHover`；信号来源 `hoverWatch.ts`）。
//
// 三条：
//   1. 次数：游玩中指针停在舞台上，2 s 窗口里 `elementFromPoint` 的调用次数有上限（改前每帧一次，≈ 窗口帧数）；舞台仍是提供者（菜单光标收起）。
//   2. 行为一致：指针不动，元素「移到指针下」与「从指针下移开」时光标照样切换——
//      a. 叠层 DOM 挂上 / 摘掉（子树增删）；b. 叠层用 CSS 过渡移开（class 切换 + `transition: transform`，过程中没有 DOM 增删）；c. 真实的暂停菜单（Escape）。
//   3. 标记根自己的样式变了（343：`hud-root` 标了 `data-hit-inert`，根的 `pointer-events` 一变），指针不动也要重算，菜单光标几帧之内显示。
//
// 读法：给 `document.elementFromPoint` 套一层计数（只数不改结果）；菜单光标读 `window.__owMenuCursor()`（17e：这一帧真正写进节点的不透明度）。
// 量次数的 spec 关 tracing（`tools/local/README.md`「量长帧要关 tracing」）。
//
// 运行：node tools/local/e2e.mjs c-cursorhit 42760 --gpu --trace off tests/274-cursor-hit-test-static-pointer.spec.ts
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installFocusStub } from './helpers/loader16b'
import { mapOsz17c, readMenuCursor, startPlay17c } from './helpers/osu17c-fixtures'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, trace: 'off' })
test.setTimeout(120_000)

/** 静止窗口 2 s 里 `elementFromPoint` 次数的上限。改前每帧一次（60 Hz 下约 120），改后只有零星的布局变化信号（HUD 子树增删、血条状态属性）带来的重算，本机 / 远端读数见 annotations。 */
const STATIC_CALLS_MAX = 20
const WINDOW_MS = 2000
/** 叠层滑出视口的过渡时长。 */
const TRANSITION_MS = 3000

interface Probe274 {
  calls: number
  frames: number
  on: boolean
}

async function installCounter(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe: Probe274 = ((window as unknown as { __d274: Probe274 }).__d274 = { calls: 0, frames: 0, on: false })
    const orig = document.elementFromPoint.bind(document)
    document.elementFromPoint = (x: number, y: number): Element | null => {
      if (probe.on) probe.calls++
      return orig(x, y)
    }
    const tick = (): void => {
      if (probe.on) probe.frames++
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

async function stageCenter(page: Page): Promise<{ x: number; y: number }> {
  const box = (await page.getByTestId('playfield-stage').boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function expectMenuAlpha(page: Page, target: 'shown' | 'hidden', message: string): Promise<void> {
  await expect
    .poll(async () => (await readMenuCursor(page)).alpha, { timeout: 8000, message })
    [target === 'shown' ? 'toBeGreaterThan' : 'toBeLessThan'](target === 'shown' ? 0.999 : 0.001)
}

test('274：游玩中指针静止，窗口里 elementFromPoint 次数有上限；舞台仍是光标提供者', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await startPlay17c(page, mapOsz17c(5, 274001, '274a'), 'c274a')
  await installCounter(page)
  const at = await stageCenter(page)
  await page.mouse.move(at.x, at.y)
  await page.waitForTimeout(600) // 指针移动那一次的重算、以及它带起的淡变先走完

  await page.evaluate(() => {
    const p = (window as unknown as { __d274: Probe274 }).__d274
    p.calls = 0
    p.frames = 0
    p.on = true
  })
  await page.waitForTimeout(WINDOW_MS)
  const reading = await page.evaluate(() => {
    const p = (window as unknown as { __d274: Probe274 }).__d274
    p.on = false
    return { calls: p.calls, frames: p.frames }
  })
  test.info().annotations.push({ type: '274-static-window', description: JSON.stringify(reading) })
  console.log('274-static-window', JSON.stringify(reading))

  // 仪器自检：窗口里真的走了很多帧（否则「次数少」只是窗口没开）。
  expect(reading.frames, '静止窗口里的 rAF 帧数').toBeGreaterThanOrEqual(30)
  expect(reading.calls, `静止窗口里 elementFromPoint 的调用次数（${reading.frames} 帧）`).toBeLessThanOrEqual(STATIC_CALLS_MAX)
  await expectMenuAlpha(page, 'hidden', '指针停在舞台上：舞台是提供者，菜单光标收起')
  expect(errors).toEqual([])
})

test('274：指针不动，叠层挂上 / 摘掉 / 用 CSS 过渡移开，菜单光标照样切换', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await startPlay17c(page, mapOsz17c(5, 274002, '274b'), 'c274b')
  const at = await stageCenter(page)
  await page.mouse.move(at.x, at.y)
  await expectMenuAlpha(page, 'hidden', '起点：舞台是提供者')

  // 叠层：盖住整个视口、可命中，z-index 低于菜单光标层（光标层本身不接指针事件）。
  await page.evaluate((ms) => {
    const style = document.createElement('style')
    style.textContent = `.x274 { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; z-index: 1000000; background: transparent } .x274-slide { transition: transform ${ms}ms linear } .x274-slide.away { transform: translateX(-100vw) }`
    document.head.appendChild(style)
  }, TRANSITION_MS)
  const addOverlay = (cls: string): Promise<void> =>
    page.evaluate((c) => {
      const el = document.createElement('div')
      el.className = c
      el.setAttribute('data-testid', 'x274-overlay')
      document.body.appendChild(el)
    }, cls)

  // a. 子树增删
  await addOverlay('x274')
  await expectMenuAlpha(page, 'shown', '叠层挂上、盖在静止的指针上：舞台不再是提供者，菜单光标显示')
  await page.evaluate(() => document.querySelector('[data-testid="x274-overlay"]')?.remove())
  await expectMenuAlpha(page, 'hidden', '叠层摘掉：舞台回到指针下，菜单光标收起')

  // b. CSS 过渡移开（class 切换，过程中没有 DOM 增删）
  await addOverlay('x274 x274-slide')
  await expectMenuAlpha(page, 'shown', '过渡叠层盖住指针：菜单光标显示')
  await page.waitForTimeout(100)
  // 叠层 3 s 线性滑出视口，指针在视口正中：约 1.5 s 时叠层的右缘划过指针，舞台露出来。要求菜单光标在过渡结束（3 s）之前就收起，
  // 只靠 transitionend 的话要到 3 s + 250 ms 淡出才收起。
  const startedAt = await page.evaluate(() => {
    document.querySelector('[data-testid="x274-overlay"]')?.classList.add('away')
    return performance.now()
  })
  await expectMenuAlpha(page, 'hidden', '叠层用过渡移出视口（没有 DOM 增删）：舞台回到指针下，菜单光标收起')
  const hiddenAfterMs = (await page.evaluate(() => performance.now())) - startedAt
  test.info().annotations.push({ type: '274-transition-hidden-after-ms', description: String(Math.round(hiddenAfterMs)) })
  expect(hiddenAfterMs, '菜单光标在过渡中途（叠层划过指针时）就该收起，不是等过渡结束').toBeLessThan(TRANSITION_MS - 100)
  await page.evaluate(() => document.querySelector('[data-testid="x274-overlay"]')?.remove())

  // c. 真实的暂停菜单
  // 按 Escape 算一次键盘输入：游玩屏幕「最近一次输入不是鼠标」时菜单光标隐藏（官方 `Player.HideMenuCursorOnNonMouseInput`），所以接着在原地补一个鼠标移动事件
  // （位置没变，不触发命中检测重算——要看的正是叠层挂上那一次信号带来的重算）。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.mouse.move(at.x, at.y)
  await expectMenuAlpha(page, 'shown', '暂停菜单盖在静止的指针上：菜单光标显示')
  expect(errors).toEqual([])
})

test('274：标记根（hud-root，data-hit-inert）自己的样式变了，指针不动也要重算：根的 pointer-events 一变，菜单光标几帧之内就显示', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await startPlay17c(page, mapOsz17c(5, 274003, '274c'), 'c274c')
  // 343：游玩里 HUD 根标了 data-hit-inert（子树不可点）。根自己的属性与样式照报，它的子树里的变化不报（见 hoverWatch.ts 文件头）。
  const hud = page.getByTestId('hud-root')
  await expect(hud).toHaveAttribute('data-hit-inert', '')
  const at = await stageCenter(page)
  await page.mouse.move(at.x, at.y)
  await expectMenuAlpha(page, 'hidden', '起点：舞台是提供者，菜单光标收起')

  // 指针不动，只改根自己的 pointer-events：整棵 HUD 可以被点到了，指针下的元素不再是提供者，菜单光标要显示。这次变化没有鼠标移动、
  // 也没有子树变化，只能靠根自己的样式报。等 4 帧（菜单光标淡入 250 ms OutQuint，4 帧时已明显大于 0），不等 8 s 的轮询：
  // 轮询的窗口里背景上的重算会把没报的变化盖过去。
  await hud.evaluate(async (el) => {
    ;(el as HTMLElement).style.pointerEvents = 'auto'
    for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  })
  const reading = await readMenuCursor(page)
  test.info().annotations.push({ type: '274-root-style-alpha', description: String(reading.alpha) })
  expect(reading.alpha, '标记根自己的 pointer-events 变了，指针没动，菜单光标 4 帧之内开始显示（alpha 应明显大于 0）').toBeGreaterThan(0.05)
  expect(errors).toEqual([])
})
