// 343 第 1 处：游玩中命中帧上，`hud-root` 子树里不再有 getComputedStyle 调用（hoverWatch 的读样式算在这里）。
// 票面：`.scratch/rebuild/issues/343-hit-frame-forced-style-reads.md`（Agent Brief 第 1 条）。
//
// 改前（远端 `c-style343-hit-red2`，同一命中序列）：hud-root 子树里 getComputedStyle 约 5400 次，窗口 5.7 秒、9 次命中加 1 次 miss，
// 约 900 次/秒，峰值 2200–2400 次/秒，出现在判定线淡出、误差条动画期间。读样式来自 hoverWatch：MutationObserver 回调里判定线的 styleOf，
// 以及 isHitInertTree 对子树后代逐个读。改后：`ArgonHud.svelte` 的 `.hud-root` 标 `data-hit-inert`，hoverWatch 对标记根后代的变化不读样式。
//
// 读法：
//   - 主断言：`on` 期间，hud-root 子树里 getComputedStyle 的调用次数为 0。
//   - 诊断（只记录，不断言）：`on` 期间整个文档里的调用次数；不在 hud-root 里的调用，每 50 次取一个调用栈（压缩构建里只有函数位置）。
//   - 命中真的发生了：连击数字的文本变化次数不少于命中数加 1（miss）。
//   - 不变量（标记本身）：游玩中，每个 `[data-hit-inert]` 根都脱离文档流、pointer-events:none，它的每个后代都 pointer-events:none。
//     不写死 HUD 里任何件的 DOM 结构（判定线可能换成 canvas），只看标记。
// 命中用确定性的喂法（同 07b）。不开 tracing（`trace: 'off'`）。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildFountainOsz, startOszFromSongSelect } from './helpers/fountain05c'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, trace: 'off' })

const CIRCLE = { x: 256, y: 192 }
/** 连续增：间隔 600 ms。 */
const STEADY_TIMES = [2000, 2600, 3200, 3800]
/** 中途再增：间隔 150 ms，每次打断上一次还没走完的弹跳（判定线也在淡出）。 */
const INTERRUPTED_TIMES = [5000, 5150, 5300, 5450]
/** 6000 点中，6500 不点（miss）。 */
const HIT_BEFORE_MISS_MS = 6000
const MISS_TIMES_MS = 6500
const HIT_COUNT = STEADY_TIMES.length + INTERRUPTED_TIMES.length + 1
const CHANGES_EXPECTED = HIT_COUNT + 1

interface Hit343 {
  on: boolean
  /** hud-root 子树里 getComputedStyle 的调用次数（主断言）。 */
  calls: number
  /** 整个文档里的调用次数（诊断）。 */
  callsAll: number
  /** 每 250 ms 的分箱里 hud-root 子树的调用数（诊断）。 */
  bins: Record<string, number>
  /** 不在 hud-root 里的调用的调用栈样本（诊断）。 */
  outside: string[]
  /** 连击数字文本的变化次数。 */
  changes: number
  lastText: string | null
}

/** 在 `goto` 之前调用：数 getComputedStyle 的调用，连击数字的变化。 */
async function installHit343Recorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const rec: Hit343 = { on: false, calls: 0, callsAll: 0, bins: {}, outside: [], changes: 0, lastText: null }
    ;(window as unknown as { __ow343: Hit343 }).__ow343 = rec
    const realGetComputedStyle = window.getComputedStyle.bind(window)
    window.getComputedStyle = (el: Element, pseudo?: string | null): CSSStyleDeclaration => {
      if (rec.on && el instanceof Element) {
        rec.callsAll++
        if (el.closest('[data-testid="hud-root"]')) {
          rec.calls++
          const bin = String(Math.floor(performance.now() / 250))
          rec.bins[bin] = (rec.bins[bin] ?? 0) + 1
        } else if (rec.outside.length < 12 && rec.callsAll % 50 === 1) {
          rec.outside.push(`${el.tagName.toLowerCase()} :: ${(new Error().stack ?? '').split('\n').slice(2, 6).join(' | ')}`)
        }
      }
      return realGetComputedStyle(el, pseudo)
    }
    new MutationObserver(() => {
      const sr = document.querySelector('[data-testid="hud-combo"] .sr')
      const text = sr?.textContent ?? null
      if (text === null || text === rec.lastText) return
      rec.lastText = text
      if (rec.on) rec.changes++
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })
}

test('343：游玩中命中帧上 hud-root 子树里没有 getComputedStyle 调用；标记根的不变量成立', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installHit343Recorder(page)
  await gotoSongSelect(page)
  const times = [...STEADY_TIMES, ...INTERRUPTED_TIMES, HIT_BEFORE_MISS_MS, MISS_TIMES_MS]
  await startOszFromSongSelect(page, buildFountainOsz({ title: '343-hit', circles: { x: CIRCLE.x, y: CIRCLE.y, times } }), '343-hit.osz')

  const stage = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const canvas = createOsuPlayfieldTransform(stage.width, stage.height).toCanvas(CIRCLE.x, CIRCLE.y)
  const clientX = stage.left + canvas.x
  const clientY = stage.top + canvas.y
  /** 同一段同步代码里：跳到圆圈时刻，派发按下与松开（同 07b 的确定性命中喂法）。 */
  const hitAt = (timeMs: number): Promise<void> =>
    page.evaluate(
      ({ at, x, y }) => {
        ;(window as unknown as { __owRequestSeek: (t: number) => void }).__owRequestSeek(at)
        const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
        const init = { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true }
        stageEl.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }))
        stageEl.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }))
      },
      { at: timeMs, x: clientX, y: clientY },
    )

  const setOn = (on: boolean): Promise<void> =>
    page.evaluate((value) => {
      ;(window as unknown as { __ow343: Hit343 }).__ow343.on = value
    }, on)

  await setOn(true)
  for (const t of STEADY_TIMES) {
    await hitAt(t)
    await page.waitForTimeout(600)
  }
  for (const t of INTERRUPTED_TIMES) {
    await hitAt(t)
    await page.waitForTimeout(150)
  }
  await hitAt(HIT_BEFORE_MISS_MS)
  // 6500 不点：时钟走过去，判成 miss，连击回到 0，判定线与弹跳一起走完。
  await page.waitForTimeout(2500)
  await setOn(false)

  const rec = await page.evaluate(() => (window as unknown as { __ow343: Hit343 }).__ow343)
  test.info().annotations.push({
    type: '343-hit-style-reads',
    description: JSON.stringify({ calls: rec.calls, callsAll: rec.callsAll, hits: HIT_COUNT, changes: rec.changes }),
  })
  console.log(`[343] 命中 ${HIT_COUNT} 次：hud-root 子树里的 getComputedStyle ${rec.calls} 次；整个文档 ${rec.callsAll} 次（诊断）`)
  console.log(`[343-diag] 每 250 ms 分箱（hud-root）：${JSON.stringify(rec.bins)}`)
  console.log(`[343-diag] 不在 hud-root 里的调用栈样本：${JSON.stringify(rec.outside)}`)

  const markers = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-hit-inert]')).map((root) => {
      const rs = getComputedStyle(root)
      const descendants = Array.from(root.querySelectorAll('*'))
      return {
        testid: root.getAttribute('data-testid') ?? root.tagName.toLowerCase(),
        outOfFlow: rs.position === 'absolute' || rs.position === 'fixed',
        inert: rs.pointerEvents === 'none',
        descendants: descendants.length,
        hittable: descendants.filter((d) => getComputedStyle(d).pointerEvents !== 'none').length,
      }
    }),
  )
  test.info().annotations.push({ type: '343-hit-inert-markers', description: JSON.stringify(markers) })

  expect(rec.changes, '命中真的发生了（连击数字变化次数）').toBeGreaterThanOrEqual(CHANGES_EXPECTED)
  expect(rec.calls, '命中帧上 hud-root 子树里没有 getComputedStyle 调用（hoverWatch 的读样式）').toBe(0)
  expect(markers.length, '游玩中至少有一个 data-hit-inert 根（HUD 根）').toBeGreaterThanOrEqual(1)
  for (const m of markers) {
    expect(m.outOfFlow && m.inert, `标记根 ${m.testid} 应脱离文档流且 pointer-events:none`).toBe(true)
    expect(m.hittable, `标记根 ${m.testid} 的 ${m.descendants} 个后代里不应有能被点到的`).toBe(0)
  }
  expect(errors).toEqual([])
})
