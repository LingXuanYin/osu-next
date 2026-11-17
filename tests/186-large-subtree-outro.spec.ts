// 186：挂了 Svelte `out:` / `transition:` 的大子树，退场起步帧不付 `inert` 的整树样式重算。
// 票面：`.scratch/rebuild/issues/186-svelte-out-inert-large-subtrees.md`；做法的来历见 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-trans.md`（139）。
//
// Svelte 的 outro 一开始就给挂了 `out:` 的元素设 `inert`（`transitions.js` 的 `out()`）；`inert` 变化让整棵子树重算样式。
// 逐个量过（远端 4090，报告 `close-2026-11-14/c-inert.md`）：暂停层 / 失败层根节点（56 个元素，三角纹按钮里一堆在跑 CSS 动画的 `<i>`）一次 2.5–4.9 ms（最大 7 ms），
// 超过 4 ms 的只有它；首次运行向导（41 个）0.5 ms、Mods 定制区（49–73 个）0.8–1 ms、恢复门（5 个）、结算页背景（5 个）、文件拖放层（6 个）、屏幕压暗层（0 个）都不到 1 ms，不改。
//
// 本文件的判据（暂停层退场，同 `tests/139-transition-first-frame.spec.ts` 第 4 条的判法）：
//   1. 退场期间菜单根节点不被设 `inert`；
//   2. 按键之后第一个 rAF 里淡出动画已经起步（不在 pending、已走了一段）；
//   3. 退场中的菜单：读屏跳过（`aria-hidden`）、焦点不在里面、指针穿过它（`pointer-events: none`，与原来的 `inert` 一样点击落到下面的恢复门上）。
//
// 运行：node tools/local/e2e.mjs c-inert 42960 --gpu tests/186-large-subtree-outro.spec.ts
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installFocusStub } from './helpers/loader16b'
import { mapOsz17c, startPlay17c } from './helpers/osu17c-fixtures'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(120_000)

interface Reading {
  readonly dur: number
  readonly currentTime: number | null
  readonly pending: boolean
  readonly props: readonly string[]
}

/** 暂停、把指针停在「继续」上，等菜单稳定。 */
async function pauseWithPointerOnResume(page: Page): Promise<void> {
  await installFocusStub(page)
  const play = await startPlay17c(page, mapOsz17c(5, 186001, '186'), 'c186')
  const at = play.toClient(200, 140)
  await page.mouse.move(at.x - 3, at.y - 3)
  await page.mouse.move(at.x, at.y)
  await page.waitForTimeout(600)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(600)
}

/** 页内观察者：暂停菜单根节点上 `inert` / `aria-hidden` 第一次出现（= 退场开始）时，在第一个 rAF 里读它的全部动画；同时记下整个退场期间根节点被改写过的属性。 */
async function arm(page: Page): Promise<void> {
  await page.evaluate(() => {
    const root = document.querySelector('[data-testid="pause-menu"]') as HTMLElement
    const w = window as unknown as { __f186: { done: unknown; names: string[]; inertSeen: boolean } }
    w.__f186 = { done: null, names: [], inertSeen: false }
    let armed = false
    new MutationObserver((records) => {
      for (const r of records) if (r.attributeName) w.__f186.names.push(r.attributeName)
      if (root.inert) w.__f186.inertSeen = true
      if (armed) return
      armed = true
      const t0 = performance.now()
      const frames: unknown[] = []
      const tick = (): void => {
        if (!root.isConnected) {
          w.__f186.done = frames
          return
        }
        frames.push({
          dt: performance.now() - t0,
          animations: root.getAnimations().map((a) => {
            const effect = a.effect as KeyframeEffect
            return {
              dur: Number(effect.getTiming().duration),
              currentTime: a.currentTime === null ? null : Number(a.currentTime),
              pending: a.pending,
              props: [...new Set(effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)),
            }
          }),
          pointerEvents: getComputedStyle(root).pointerEvents,
          opacity: Number.parseFloat(getComputedStyle(root).opacity),
          hit: (() => {
            const r = root.querySelector('[data-testid="pause-resume"]')!.getBoundingClientRect()
            const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
            return el !== null && root.contains(el)
          })(),
          ariaHidden: root.getAttribute('aria-hidden'),
          focusInside: root.contains(document.activeElement),
        })
        if (frames.length < 40) requestAnimationFrame(tick)
        else w.__f186.done = frames
      }
      requestAnimationFrame(tick)
    }).observe(root, { attributes: true, attributeFilter: ['inert', 'aria-hidden', 'style', 'class', 'data-testid'] })
  })
}

test('暂停层退场（点「继续」，菜单淡出 200 ms）：根节点不被设 inert，第一个 rAF 里淡出已起步，退场中的菜单不接指针、读屏跳过', async ({ page }) => {
  const errors = collectPageErrors(page)
  await pauseWithPointerOnResume(page)
  await arm(page)
  await page.getByTestId('pause-resume').focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __f186: { done: unknown } }).__f186.done), { timeout: 10_000, message: '没抓到退场开始' }).not.toBeNull()
  const { frames, names, inertSeen } = await page.evaluate(() => {
    const s = (window as unknown as { __f186: { done: unknown[]; names: string[]; inertSeen: boolean } }).__f186
    return { frames: s.done as { animations: Reading[]; pointerEvents: string; opacity: number; hit: boolean; ariaHidden: string | null; focusInside: boolean }[], names: [...new Set(s.names)], inertSeen: s.inertSeen }
  })
  test.info().annotations.push({ type: '186-pause-exit', description: JSON.stringify({ names, inertSeen, frames }) })

  expect(inertSeen, '退场期间暂停层根节点没有 inert（inert 变化让整棵子树重算样式，56 个元素 2.5–5 ms）').toBe(false)
  expect(names.filter((n) => n === 'inert' || n === 'style' || n === 'class'), `退场期间暂停层根节点被改写的属性：${JSON.stringify(names)}`).toEqual([])
  const first = frames[0]!.animations.find((a) => a.dur > 0 && a.props.includes('opacity'))
  expect(first, `第一个 rAF 里读得到时长 > 0 的 opacity 动画。读数 ${JSON.stringify(frames[0])}`).toBeTruthy()
  expect(first!.pending, `第一个 rAF 里淡出动画不在 pending。读数 ${JSON.stringify(frames[0])}`).toBe(false)
  expect(first!.currentTime, '第一个 rAF 里淡出动画已经走了一段').toBeGreaterThan(0)
  expect(frames[0]!.pointerEvents, '退场中的菜单不接指针').toBe('none')
  expect(frames[0]!.hit, '指针穿过退场中的菜单（元素命中不在菜单里）').toBe(false)
  expect(frames[0]!.ariaHidden, '退场中的菜单读屏跳过').toBe('true')
  expect(frames[0]!.focusInside, '焦点不留在退场中的菜单里').toBe(false)
  // 曲线不变：200 ms、官方 `Easing.In`（t²），透明度 = 1 − t²（读同一帧里动画的 currentTime 与计算出的 opacity）。
  const curve = frames.flatMap((f) => {
    const a = f.animations.find((x) => x.dur > 0 && x.props.includes('opacity'))
    return a && a.currentTime !== null && a.currentTime > 0 && a.currentTime < 200 ? [{ t: a.currentTime, opacity: f.opacity, expected: 1 - (a.currentTime / 200) ** 2 }] : []
  })
  test.info().annotations.push({ type: '186-pause-exit-curve', description: JSON.stringify(curve) })
  expect(curve.length, '退场 200 ms 里至少采到 4 帧').toBeGreaterThanOrEqual(4)
  for (const c of curve) expect(Math.abs(c.opacity - c.expected), `t=${c.t.toFixed(1)} ms 透明度 ${c.opacity.toFixed(3)}，应为 ${c.expected.toFixed(3)}`).toBeLessThan(0.05)
  await expect(page.getByTestId('pause-menu')).toHaveCount(0)
  await expect(page.getByTestId('resume-gate')).toBeVisible()
  expect(errors).toEqual([])
})
