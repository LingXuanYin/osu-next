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
//     连同每次连击变化的时刻一起写进 OW_ARTIFACT_DIR 的 `343-combo-pop.json`。「和改前一致」由对照脚本拿改前、改后两份 JSON 按时间对照（不入库）；
//     逐点的一致另由末尾的第二个用例在同一动画的同一时刻比（不依赖帧采样）。
//   - 三种情形：连续增（间隔 600 ms，每次弹跳走完）、动画中途再增（间隔 150 ms，每次打断上一次）、断连（miss，连击回到 0，2000 ms 弹跳 + 红闪）。
//   - 完整性：缩放曲线里确实出现过弹跳（> 1.05），不是空转。
// 命中用确定性的喂法（`__owRequestSeek` 同步跳到圆圈时刻，紧接着派发点击，同 07b）。不开 tracing（`trace: 'off'`）。
//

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
  /** 连击盒子树上 `getComputedStyle` 被调用的次数（任何调用方：组件与 hoverWatch 都算）。 */
  calls: number
  transformReads: number
  changes: Array<{ at: number; text: string }>
  samples: Array<[number, number]>
  lastText: string | null
}

/** 在 `goto` 之前调用：计连击盒子树上 `getComputedStyle` 的调用与 `transform` 的读取；每帧采样连击数字的缩放；记录每次连击变化的时刻。 */
async function installCombo343Recorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const rec: Combo343 = { on: false, calls: 0, transformReads: 0, changes: [], samples: [], lastText: null }
    ;(window as unknown as { __ow343c: Combo343 }).__ow343c = rec
    const realGetComputedStyle = window.getComputedStyle.bind(window)
    window.getComputedStyle = (el: Element, pseudo?: string | null): CSSStyleDeclaration => {
      const real = realGetComputedStyle(el, pseudo)
      if (!rec.on || !(el instanceof Element) || !el.closest('[data-testid="hud-combo-box"]')) return real
      rec.calls++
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

async function readCombo343(page: Page): Promise<Pick<Combo343, 'calls' | 'transformReads' | 'changes' | 'samples'>> {
  return page.evaluate(() => {
    const r = (window as unknown as { __ow343c: Combo343 }).__ow343c
    return { calls: r.calls, transformReads: r.transformReads, changes: r.changes.slice(), samples: r.samples.slice() }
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
  test.info().annotations.push({ type: '343-combo-pop', description: JSON.stringify({ calls: rec.calls, transformReads: rec.transformReads, changes: rec.changes.length, maxScale: Math.max(...scales) }) })
  console.log(`[343] 连击变化 ${rec.changes.length} 次，连击盒子树上 getComputedStyle 调用 ${rec.calls} 次（其中 transform 读取 ${rec.transformReads} 次），缩放最大 ${Math.max(...scales).toFixed(3)}`)

  expect(rec.changes.length, '连击变化次数（连续增 4、中途再增 4、断连 1、断连后的增 1）').toBeGreaterThanOrEqual(CHANGES_EXPECTED)
  expect(Math.max(...scales), '弹跳确实发生过（缩放曲线里出现过 > 1.05）').toBeGreaterThan(1.05)
  expect(rec.transformReads, '连击变化时，连击数字的 transform 样式没有被组件读取（getComputedStyle）').toBe(0)
  expect(rec.calls, '连击变化时，连击盒子树上没有任何 getComputedStyle 调用').toBe(0)
  expect(errors).toEqual([])
})

// 此刻缩放的公式（`popScaleNow`：`from + (1 - from) * progress`）与原先读 `transform` 得到的缩放，在同一动画的同一时刻逐点相等。
// 动画暂停、逐个设定 currentTime，两边读的是同一时刻的同一个动画，所以不经过帧采样。起点 from 取 1 以外的值（中途再增的情形）。
test('343：此刻缩放的公式与原先 getComputedStyle 读到的 transform 缩放，同一动画同一时刻逐点相等（进度是缓动之后的）', async ({ page }) => {
  await page.setContent('<div id="n"></div>')
  const r = await page.evaluate(() => {
    const el = document.getElementById('n') as HTMLElement
    const OUT_QUINT = 'cubic-bezier(0.23, 1, 0.32, 1)'
    let worst = 0
    let points = 0
    const halfProgress: number[] = []
    for (const from of [0.6, 1.06, 1.2, 1.4]) {
      for (const duration of [500, 2000]) {
        const anim = el.animate([{ transform: `scale(${from})` }, { transform: 'scale(1)' }], { duration, easing: OUT_QUINT, fill: 'backwards' })
        anim.pause()
        for (let t = 0; t <= duration + 100; t += 5) {
          anim.currentTime = t
          const cs = getComputedStyle(el).transform
          const old = cs === 'none' ? 1 : new DOMMatrix(cs).a
          const p = anim.effect?.getComputedTiming().progress ?? null
          const neu = p === null ? 1 : from + (1 - from) * p
          worst = Math.max(worst, Math.abs(old - neu))
          points++
          if (t === duration / 2 && p !== null) halfProgress.push(p)
        }
        anim.cancel()
      }
    }
    return { worst, points, halfProgress }
  })
  test.info().annotations.push({ type: '343-pop-equivalence', description: JSON.stringify({ worst: r.worst, points: r.points }) })
  expect(r.points).toBeGreaterThan(0)
  // 容差取 1e-5：`getComputedStyle` 的矩阵串写到 6 位有效数字（分辨率 1e-5，舍入误差上限 5e-6；远端第一次读到 5.0e-6）。
  expect(r.worst, '公式与 transform 读数的最大差（矩阵串的 6 位有效数字之内）').toBeLessThan(1e-5)
  // OutQuint 在半程已走到 0.9 以上；线性进度在半程是 0.5。
  expect(Math.min(...r.halfProgress), '半程的进度（缓动之后）').toBeGreaterThan(0.9)
})
