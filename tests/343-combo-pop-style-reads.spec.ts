// 343 第 2 处：连击计数的弹跳不再读样式。
// 票面：`.scratch/rebuild/issues/343-hit-frame-forced-style-reads.md`（Agent Brief 第 2 条）。
//
// 改前：`ArgonComboCounter.svelte` 每次连击变化都 `getComputedStyle(el).transform` 读两次，取「此刻的缩放」，再取消、重建弹跳动画（远端约 +0.4 ms）。
// 改后：此刻的缩放从动画自己的进度算（`popScaleNow`），连击变化时连击数字的 `transform` 不再被读。
//
// 读法：
//   - 计数：页面里对连击盒（`hud-combo-box`）子树的 `getComputedStyle(...).transform` 读取次数，只在 `on` 期间计。
//     连击变化 10 次（连续增 4 次、中途再增 4 次、断连 1 次、断连后的增 1 次）。改前每次变化读两次；改后为 0。
//   - 曲线：每一帧用 `computedStyleMap()` 读连击数字此刻的缩放（不经过上面计数的 `getComputedStyle`），
//     连同每次连击变化的时刻一起写进 OW_ARTIFACT_DIR 的 `343-combo-pop.json`。「和改前一致」由 leader 另拿改前的同一份 JSON 按时间对照。
//   - 三种情形：连续增（间隔 600 ms，每次弹跳走完）、动画中途再增（间隔 150 ms，每次打断上一次）、断连（miss，连击回到 0，2000 ms 弹跳 + 红闪）。
//   - 完整性：缩放曲线里确实出现过弹跳（> 1.05），不是空转。
// 命中用确定性的喂法（`__owRequestSeek` 同步跳到圆圈时刻，紧接着派发点击，同 07b）。不开 tracing（`trace: 'off'`）。
//
// 运行（远端）：清单里写 `tests/343-combo-pop-style-reads.spec.ts`，用 `<remote-runner> <提交> <清单> c-style343-combo-<序号>`。

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildFountainOsz, startOszFromSongSelect } from './helpers/fountain05c'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, trace: 'off' })

const CIRCLE = { x: 256, y: 192 }
/** 连续增：间隔 600 ms，每次弹跳都走完再来下一次。 */
const STEADY_TIMES = [2000, 2600, 3200, 3800]
const STEADY_GAP_MS = 600
/** 动画中途再增：间隔 150 ms，每次都打断上一次还没走完的弹跳。 */
const INTERRUPTED_TIMES = [5000, 5150, 5300, 5450]
const INTERRUPTED_GAP_MS = 150
/** 断连：6000 点中，6500 不点（miss，连击回到 0）。 */
const HIT_BEFORE_MISS_MS = 6000
const MISS_TIMES_MS = 6500
const CHANGES_EXPECTED = STEADY_TIMES.length + INTERRUPTED_TIMES.length + 2

interface Combo343 {
  on: boolean
  transformReads: number
  changes: Array<{ at: number; text: string }>
  samples: Array<[number, number]>
  lastText: string | null
}

/** 在 `goto` 之前调用：计连击盒上 `transform` 的读取；每帧采样连击数字的缩放；记录每次连击变化的时刻。 */
async function installCombo343Recorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const rec: Combo343 = { on: false, transformReads: 0, changes: [], samples: [], lastText: null }
    ;(window as unknown as { __ow343c: Combo343 }).__ow343c = rec
    const realGetComputedStyle = window.getComputedStyle.bind(window)
    window.getComputedStyle = (el: Element, pseudo?: string | null): CSSStyleDeclaration => {
      const real = realGetComputedStyle(el, pseudo)
      if (!rec.on || !(el instanceof Element) || !el.closest('[data-testid="hud-combo-box"]')) return real
      return new Proxy(real, {
        get(target, prop) {
          if (prop === 'transform') rec.transformReads++
          const v = Reflect.get(target, prop, target) as unknown
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
        },
      })
    }
    new MutationObserver(() => {
      const sr = document.querySelector('[data-testid="hud-combo"] .sr')
      const text = sr?.textContent ?? null
      if (text === null || text === rec.lastText) return
      rec.lastText = text
      if (rec.on) rec.changes.push({ at: performance.now(), text })
    }).observe(document, { subtree: true, childList: true, characterData: true })
    const sample = (): void => {
      if (rec.on) {
        const el = document.querySelector('[data-testid="hud-combo-box"] .number') as unknown as { computedStyleMap: () => { get: (p: string) => unknown } } | null
        let scale = 1
        if (el) {
          const v = el.computedStyleMap().get('transform') as { toMatrix?: () => DOMMatrix } | undefined
          if (v && typeof v.toMatrix === 'function') scale = v.toMatrix().a
        }
        rec.samples.push([performance.now(), scale])
      }
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
}

async function readCombo343(page: Page): Promise<Pick<Combo343, 'transformReads' | 'changes' | 'samples'>> {
  return page.evaluate(() => {
    const r = (window as unknown as { __ow343c: Combo343 }).__ow343c
    return { transformReads: r.transformReads, changes: r.changes.slice(), samples: r.samples.slice() }
  })
}

test('343：连击变化不再读连击数字的 transform 样式（连续增、中途再增、断连三种情形）；弹跳照常发生；曲线留作对照', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installCombo343Recorder(page)
  await gotoSongSelect(page)
  const times = [...STEADY_TIMES, ...INTERRUPTED_TIMES, HIT_BEFORE_MISS_MS, MISS_TIMES_MS]
  await startOszFromSongSelect(page, buildFountainOsz({ title: '343-combo', circles: { x: CIRCLE.x, y: CIRCLE.y, times } }), '343-combo.osz')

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

  await page.evaluate(() => {
    ;(window as unknown as { __ow343c: Combo343 }).__ow343c.on = true
  })
  for (const t of STEADY_TIMES) {
    await hitAt(t)
    await page.waitForTimeout(STEADY_GAP_MS)
  }
  for (const t of INTERRUPTED_TIMES) {
    await hitAt(t)
    await page.waitForTimeout(INTERRUPTED_GAP_MS)
  }
  await hitAt(HIT_BEFORE_MISS_MS)
  // 6500 不点：时钟走过去，判成 miss（连击回到 0，2000 ms 弹跳 + 红闪）。
  await page.waitForTimeout(2500)
  await page.evaluate(() => {
    ;(window as unknown as { __ow343c: Combo343 }).__ow343c.on = false
  })

  const rec = await readCombo343(page)
  const scales = rec.samples.map(([, s]) => s)
  const artifactDir = process.env.OW_ARTIFACT_DIR
  if (artifactDir) {
    mkdirSync(artifactDir, { recursive: true })
    writeFileSync(join(artifactDir, '343-combo-pop.json'), JSON.stringify(rec, null, 2))
  }
  test.info().annotations.push({ type: '343-combo-pop', description: JSON.stringify({ transformReads: rec.transformReads, changes: rec.changes.length, maxScale: Math.max(...scales) }) })
  console.log(`[343] 连击变化 ${rec.changes.length} 次，连击数字 transform 读取 ${rec.transformReads} 次，缩放最大 ${Math.max(...scales).toFixed(3)}`)

  expect(rec.changes.length, '连击变化次数（连续增 4、中途再增 4、断连 1、断连后的增 1）').toBeGreaterThanOrEqual(CHANGES_EXPECTED)
  expect(Math.max(...scales), '弹跳确实发生过（缩放曲线里出现过 > 1.05）').toBeGreaterThan(1.05)
  expect(rec.transformReads, '连击变化时，连击盒的 transform 样式没有被读取（getComputedStyle）').toBe(0)
  expect(errors).toEqual([])
})
