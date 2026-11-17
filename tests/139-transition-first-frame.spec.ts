// 139：Svelte 过渡的起步时刻，与结算页退场（121 F-08）的真正开销。
// 票面：`.scratch/rebuild/issues/139-svelte-transition-first-frame-delay.md`。
//
// 票面的前提「Svelte 的 `in:` / `out:` 先放零时长占位动画，真动画晚 1–2 帧才建」在本仓用的 Chromium 里不成立：占位动画（时长 0）在第一帧的「更新动画并发事件」一步里就结束，
// 真动画在第一个 rAF 回调之前已经建好、处于 pending，到下一帧起步——与直接 `element.animate()`（在状态切换那次刷新里建）读到的完全一样
// （远端 4090 成对读数：旧 Svelte 过渡与自研的同帧起步版，起步延迟都是 20–110 ms，两边无差别，报告 `close-2026-11-14/c-trans.md`）。
// 所以前三条是回归守卫（第一个 rAF 里已经读得到真动画），不是先红用例；先红用例是第四条：
//
// 结算页退场按键后第一帧慢的真正来源是主线程样式重算：Svelte 的 outro 给挂了 `out:` 的元素设 `inert`（结算页根节点约 450 个元素，一次 9–17 ms），
// 回到选歌页时点唱机换节拍源、节拍同步又改写 `<main>` 的行内样式与类名（再一次 18–20 ms）。第四条在 DOM 层断言：退场期间结算页根节点没有被设 `inert`，行内样式与类名没有被改写。
//
// 判据（前三条）：状态切换之后第一个 rAF 回调里，目标元素上已经有一条时长 > 0、带该属性关键帧的动画；结算页退场这一条另外要求它不在 pending、已经走了一段
// （官方 `FadeOut` 的起点是调用时的帧时钟，下一次 `Update` 就已经走了一帧的量）。
// 触发那一刻由页内的 MutationObserver 抓（刷新之后、绘制之前的微任务），不靠挂钟。
//
// 运行：node tools/local/e2e.mjs c-trans 42870 --gpu tests/139-transition-first-frame.spec.ts
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect, useRealLoaderClock } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildOsz, playSliderRound } from './helpers/results46'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { installFocusStub } from './helpers/loader16b'
import { mapOsz17c, startPlay17c } from './helpers/osu17c-fixtures'
import { openLibrary, oszOf, setByKey } from './helpers/songSelect43m'
import { dismissNotifications, quiet } from './helpers/songSelect43v'
import { setPanel } from './helpers/songSelect43o'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(150_000)

interface AnimReading {
  readonly dur: number
  readonly currentTime: number | null
  readonly pending: boolean
  readonly startTime: number | null
  readonly props: readonly string[]
}
interface FirstFrame {
  /** 触发（MutationObserver 回调）到第一个 rAF 回调的间隔。 */
  readonly dt: number
  /** 每个命中元素上读到的全部动画。 */
  readonly elements: readonly (readonly AnimReading[])[]
}

/**
 * 页内装一个观察者：`selector` 命中的元素（`mode: 'added'` = 新挂上的节点或其后代；`mode: 'present'` = 属性变化后文档里出现命中的元素）第一次出现之后，
 * 在第一个 rAF 回调里读这些元素上的全部动画。`arm()` 之后才生效，只记第一次。
 */
async function armFirstFrame(page: Page, selector: string, mode: 'added' | 'present'): Promise<void> {
  await page.evaluate(
    ([sel, how]) => {
      const w = window as unknown as { __f139?: { done: unknown; observer: MutationObserver } }
      w.__f139?.observer.disconnect()
      const state: { done: unknown; observer: MutationObserver } = { done: null, observer: null as unknown as MutationObserver }
      w.__f139 = state
      let armed = false
      const read = (els: Element[], t0: number): void => {
        const frames: unknown[] = []
        const tick = (ts: number): void => {
          frames.push({
            ts,
            dt: performance.now() - t0,
            elements: els.map((el) =>
              el.getAnimations().map((a) => {
                const effect = a.effect as KeyframeEffect
                return {
                  dur: Number(effect.getTiming().duration),
                  currentTime: a.currentTime === null ? null : Number(a.currentTime),
                  pending: a.pending,
                  startTime: a.startTime === null ? null : Number(a.startTime),
                  props: [...new Set(effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)),
                }
              }),
            ),
          })
          if (frames.length < 6) requestAnimationFrame(tick)
          else state.done = { t0, frames }
        }
        requestAnimationFrame(tick)
      }
      state.observer = new MutationObserver((records) => {
        if (armed) return
        let hit: Element[] = []
        if (how === 'added') {
          for (const r of records) {
            for (const n of r.addedNodes) {
              if (!(n instanceof Element)) continue
              if (n.matches(sel)) hit.push(n)
              hit.push(...n.querySelectorAll(sel))
            }
          }
        } else {
          hit = [...document.querySelectorAll(sel)]
        }
        if (hit.length === 0) return
        armed = true
        read(hit, performance.now())
      })
      state.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-testid'] })
    },
    [selector, mode] as const,
  )
}

async function readFirstFrame(page: Page): Promise<FirstFrame> {
  await expect.poll(() => page.evaluate(() => (window as unknown as { __f139?: { done: unknown } }).__f139?.done ?? null), { message: '没抓到触发', timeout: 10_000 }).not.toBeNull()
  return page.evaluate(() => (window as unknown as { __f139: { done: FirstFrame } }).__f139.done)
}

/** 本次运行的帧长（rAF 间隔中位数）。 */
async function frameMs(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const ts: number[] = []
        const tick = (t: number): void => {
          ts.push(t)
          if (ts.length < 20) requestAnimationFrame(tick)
          else resolve(ts.slice(1).map((x, i) => x - ts[i]!).sort((a, b) => a - b)[9]!)
        }
        requestAnimationFrame(tick)
      }),
  )
}

function expectStartedAtFirstFrame(name: string, frame: unknown, prop: string, ms: number, mustBeRunning = false): void {
  const f = frame as { t0: number; frames: { ts: number; dt: number; elements: AnimReading[][] }[] }
  const real = (a: AnimReading): boolean => a.dur > 0 && a.props.includes(prop)
  const firstReal = f.frames.findIndex((fr) => fr.elements.some((els) => els.some(real)))
  const started = f.frames.flatMap((fr) => fr.elements.flat()).find((a) => real(a) && a.startTime !== null)
  const startLag = started ? +(started.startTime! - f.t0).toFixed(1) : null
  test.info().annotations.push({ type: `139-${name}`, description: JSON.stringify({ frameMs: +ms.toFixed(1), firstRealFrame: firstReal, startLag }) })
  expect(firstReal, `${name}：第一个 rAF 回调里已经读得到 ${prop} 动画。读数 ${JSON.stringify(f.frames[0])}`).toBe(0)
  if (mustBeRunning) {
    // 先红用例（结算页退场）：第一个 rAF 里动画已经在走，不是 pending（pending 的动画要等合成器分配起点，再晚一帧）；起点不晚于按键那一刻之后的第一帧。
    const first = f.frames[0]!.elements.flat().find(real)!
    expect(first.pending, `${name}：第一个 rAF 里动画不在 pending。读数 ${JSON.stringify(f.frames[0])}`).toBe(false)
    expect(first.currentTime, `${name}：第一个 rAF 里动画已经走了一段`).toBeGreaterThan(0)
  }
}

async function importSliderAndPickEz(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '139.osz', mimeType: 'application/octet-stream', buffer: buildOsz(913901) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await openSongSelectMods(page)
  const ez = page.getByTestId('mod-chip-ez')
  await ez.click()
  await expect(ez).toHaveClass(/active/)
  await closeSongSelectMods(page)
}

test('结算页退场（resultsExit）：按 Esc 之后第一个 rAF 里淡出动画已起步', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await importSliderAndPickEz(page)
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await playSliderRound(page, 'tickMiss')
  await expect(page.getByTestId('results')).toBeVisible()
  await page.mouse.move(4, 4)
  await page.waitForTimeout(1500)
  const ms = await frameMs(page)

  await armFirstFrame(page, '[data-testid="results-leaving"]', 'present')
  await page.keyboard.press('Escape')
  const frame = await readFirstFrame(page)
  expectStartedAtFirstFrame('resultsExit', frame, 'opacity', ms, true)
  test.info().annotations.push({ type: '139-results-exit', description: JSON.stringify({ frameMs: ms, frame }) })
  expect(errors).toEqual([])
})

test('点击型恢复门（gateIn）：按「继续」之后第一个 rAF 里淡入动画已起步', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  const play = await startPlay17c(page, mapOsz17c(5, 139001, '139'), 'c139')
  const at = play.toClient(200, 140)
  await page.mouse.move(at.x - 3, at.y - 3)
  await page.mouse.move(at.x, at.y)
  await page.waitForTimeout(600)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(600)
  const ms = await frameMs(page)

  await armFirstFrame(page, '[data-testid="resume-gate"]', 'added')
  await page.getByTestId('pause-resume').focus()
  await page.keyboard.press('Enter')
  const frame = await readFirstFrame(page)
  expectStartedAtFirstFrame('gateIn', frame, 'opacity', ms)
  test.info().annotations.push({ type: '139-gate-in', description: JSON.stringify({ frameMs: ms, frame }) })
  expect(errors).toEqual([])
})

test('选歌页面板（panelIn）：换选集合之后新难度行第一个 rAF 里淡入动画已起步', async ({ page }) => {
  useRealLoaderClock(page)
  const errors = collectPageErrors(page)
  await openLibrary(page, [oszOf(setByKey('Ash')), oszOf(setByKey('Birch')), oszOf(setByKey('Cedar'))], 6)
  await dismissNotifications(page)
  await quiet(page)
  const ms = await frameMs(page)

  await armFirstFrame(page, '.ss-row', 'added')
  const target = setPanel(page, '43m 02 Birch').first().getByTestId('set-title')
  const box = (await target.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  const frame = await readFirstFrame(page)
  expectStartedAtFirstFrame('panelIn', frame, 'opacity', ms)
  test.info().annotations.push({ type: '139-panel-in', description: JSON.stringify({ frameMs: ms, frame }) })
  expect(errors).toEqual([])
})

test('结算页退场期间根节点不被设 inert、行内样式与类名不被改写（整棵子树不重算样式）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await importSliderAndPickEz(page)
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await playSliderRound(page, 'tickMiss')
  await expect(page.getByTestId('results')).toBeVisible()
  await page.mouse.move(4, 4)
  await page.waitForTimeout(1500)

  // 观察结算页根节点（`<main>`）上除 `data-elapsed`（每帧的时钟读数，没有样式规则读它）以外的属性变化，直到它被摘掉。
  await page.evaluate(() => {
    const root = document.querySelector('[data-testid="results"]') as HTMLElement
    const w = window as unknown as { __m139: string[]; __inertSeen: boolean }
    w.__m139 = []
    w.__inertSeen = false
    new MutationObserver((records) => {
      for (const r of records) if (r.attributeName && r.attributeName !== 'data-elapsed') w.__m139.push(r.attributeName)
      if (root.inert) w.__inertSeen = true
    }).observe(root, { attributes: true })
  })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('results')).toHaveCount(0)
  await expect(page.getByTestId('results-leaving')).toHaveCount(0, { timeout: 2000 })
  const { names, inertSeen } = await page.evaluate(() => {
    const w = window as unknown as { __m139: string[]; __inertSeen: boolean }
    return { names: [...new Set(w.__m139)], inertSeen: w.__inertSeen }
  })
  test.info().annotations.push({ type: '139-results-root-mutations', description: JSON.stringify({ names, inertSeen }) })
  expect(inertSeen, '退场期间结算页根节点没有 inert（inert 变化让整棵子树重算样式，9–17 ms）').toBe(false)
  expect(names.filter((n) => ['inert', 'style', 'class'].includes(n)), `退场期间结算页根节点被改写的属性：${JSON.stringify(names)}`).toEqual([])
  expect(errors).toEqual([])
})
