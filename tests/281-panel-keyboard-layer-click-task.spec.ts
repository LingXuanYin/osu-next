// 281：点选歌页面板时，键盘选中层（面板的 `::after`）的淡入 / 淡出不在点击任务里读它的计算样式、也不在点击任务里对它建动画。
//
// 改前（远端 RTX 4090 D，诊断 `c-perfdiag-diag-nomin-1`，报告 `close-2026-11-14/c-perfdiag.md` 281 节）：点同一集合里的另一条难度，
// 点击任务里 `PanelLayers.svelte` 的非首挂路径 `getComputedStyle(host, '::after')` 强制样式重算 164 个元素 6.4–6.5 ms（第二个面板 0.3–0.5 ms），随后对 `::after` 调 `animate()`。
// 对伪元素读样式或建动画都要先把宿主的样式算到最新（276 c-ssmount 的推断与读数）；点击刚改过整列面板的类，于是在脚本中途把它们全算一遍。
// 官方没有这笔账：`Panel.cs:225-237` 的 `FadeTo` 是 `Transformable` 上的变换，不经样式引擎。
//
// 判据（行为接缝，不靠计时）：点击之后，rAF 回调之外没有对面板（`.ss-row` / `.ss-set` / `.ss-group-header`）的 `::after` 调 `getComputedStyle` 或 `animate`。
// 页面里包住 `requestAnimationFrame`（标记「在 rAF 回调里」）、`window.getComputedStyle` 与 `Element.prototype.animate`，只记录、不改行为。
// 另外核对时序不变：新键盘选中行的淡入动画存在，起点回填到点击那一刻（不晚于建动画的那一刻，也不早于点击）。
// 包住的调用各自的耗时写进 annotation `281`（读数，不设上限）。量时关 tracing（`tools/local/README.md`「量长帧要关 tracing」）。
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'

test.use({ trace: 'off' })

const SET_COUNT = 4
const title = (n: number): string => `281 fixture ${String(n).padStart(2, '0')}`

function fixtures(): Array<{ name: string; mimeType: string; buffer: Buffer }> {
  return Array.from({ length: SET_COUNT }, (_, i) => {
    const n = i + 1
    const osu = (version: string) => buildMenuTestOsu({ setId: 828100 + n, version, title: title(n), previewTimeMs: 0, lastObjectTimeMs: 1500 })
    return { name: `281-${n}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'a.osu': osu(`281-${n}-A`), 'b.osu': osu(`281-${n}-B`), 'c.osu': osu(`281-${n}-C`) }, toneWav(2)) }
  })
}

interface Call {
  what: 'getComputedStyle' | 'animate'
  at: number
  ms: number
  inRaf: boolean
  key: string
}

async function install(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const d = { clickAt: -1, calls: [] as { what: string; at: number; ms: number; inRaf: boolean; key: string }[], anims: [] as { key: string; at: number; anim: Animation }[] }
    ;(window as unknown as { __ow281: typeof d }).__ow281 = d
    let rafDepth = 0
    const nativeRaf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb: FrameRequestCallback): number =>
      nativeRaf((t) => {
        rafDepth++
        try {
          cb(t)
        } finally {
          rafDepth--
        }
      })
    const PANEL = '.ss-row, .ss-set, .ss-group-header'
    const keyOf = (el: Element): string => el.getAttribute('data-diff-key') ?? el.getAttribute('data-testid') ?? el.className
    const nativeCs = window.getComputedStyle.bind(window)
    window.getComputedStyle = (el: Element, pseudo?: string | null): CSSStyleDeclaration => {
      const t0 = performance.now()
      const r = nativeCs(el, pseudo)
      if (d.clickAt >= 0 && pseudo === '::after' && el.matches(PANEL)) d.calls.push({ what: 'getComputedStyle', at: t0, ms: performance.now() - t0, inRaf: rafDepth > 0, key: keyOf(el) })
      return r
    }
    const nativeAnimate = Element.prototype.animate
    Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions): Animation {
      const t0 = performance.now()
      const a = nativeAnimate.call(this, keyframes, options)
      const pseudo = typeof options === 'object' ? options.pseudoElement : undefined
      if (d.clickAt >= 0 && pseudo === '::after' && this.matches(PANEL)) {
        d.calls.push({ what: 'animate', at: t0, ms: performance.now() - t0, inRaf: rafDepth > 0, key: keyOf(this) })
        d.anims.push({ key: keyOf(this), at: t0, anim: a })
      }
      return a
    }
  })
}

async function importLibrary(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await expect(page.getByTestId('empty-library')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles(fixtures())
  await page.getByTestId('search-input').fill(title(SET_COUNT))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1, { timeout: 60_000 })
  await page.getByTestId('search-input').fill('')
  await expect(page.getByTestId('beatmap-row').first()).toBeVisible()
}

/** 展开集合里一条不是选中项、整条在列表视口里的难度行（点它 = 选中它，不开局）。 */
async function otherRow(page: Page): Promise<{ key: string; x: number; y: number }> {
  const pick = await page.evaluate(() => {
    const list = document.querySelector('[data-testid="beatmap-sets"]') as HTMLElement
    const lr = list.getBoundingClientRect()
    for (const row of document.querySelectorAll<HTMLElement>('.ss-row')) {
      if (row.classList.contains('active') || row.getAttribute('data-keyboard-selected') === 'true') continue
      const r = (row.querySelector('.ss-row-title') ?? row).getBoundingClientRect()
      if (r.top < lr.top + 4 || r.bottom > lr.bottom - 4) continue
      return { key: row.getAttribute('data-diff-key') ?? '', x: r.left + Math.min(r.width, 120) / 2, y: r.top + r.height / 2 }
    }
    return null
  })
  expect(pick, '展开集合里有一条可点的未选中难度行').not.toBeNull()
  return pick!
}

test('281 点面板：键盘选中层的 ::after 不在点击任务里读样式、建动画；淡入起点回填到点击时刻', async ({ page }) => {
  test.setTimeout(150_000)
  await install(page)
  const errors = collectPageErrors(page)
  await importLibrary(page)
  await page.waitForTimeout(1500) // 进场、导入后的居中与首挂淡入走完
  for (let round = 0; round < 2; round++) {
    const row = await otherRow(page)
    await page.evaluate(() => {
      const d = (window as unknown as { __ow281: { clickAt: number; calls: unknown[]; anims: unknown[] } }).__ow281
      d.calls = []
      d.anims = []
      // 捕获阶段的 pointerdown：点击这一串事件的最早一刻。
      window.addEventListener('pointerdown', () => (d.clickAt = performance.now()), { capture: true, once: true })
    })
    await page.mouse.click(row.x, row.y)
    await expect(page.locator(`.ss-row[data-diff-key="${row.key}"]`)).toHaveAttribute('data-keyboard-selected', 'true')
    await page.waitForTimeout(400)
    const r = await page.evaluate((key) => {
      const d = (window as unknown as { __ow281: { clickAt: number; calls: Call[]; anims: { key: string; at: number; anim: Animation }[] } }).__ow281
      const mine = d.anims.filter((x) => x.key === key)
      const last = mine[mine.length - 1]
      const out = { clickAt: d.clickAt, calls: d.calls.map((c) => ({ ...c, at: Math.round((c.at - d.clickAt) * 10) / 10, ms: Math.round(c.ms * 100) / 100 })), newRow: last ? { createdAt: last.at - d.clickAt, startAt: Number(last.anim.startTime) - d.clickAt, state: last.anim.playState } : null }
      d.clickAt = -1
      return out
    }, row.key)
    test.info().annotations.push({ type: '281', description: `round ${round}: ${JSON.stringify(r.calls)} newRow ${JSON.stringify(r.newRow)}` })
    const outside = r.calls.filter((c) => !c.inRaf)
    expect(outside, `点击之后在 rAF 回调之外对面板 ::after 的调用（读样式 / 建动画都应挪进 rAF）：${JSON.stringify(outside)}`).toEqual([])
    // 时序不变：新键盘选中行的淡入动画建好了，起点回填到点击那一刻（≥ 点击、≤ 建动画的那一刻）。
    expect(r.newRow, '新键盘选中行建了 ::after 淡入动画').not.toBeNull()
    expect(r.newRow!.startAt, `淡入起点不早于点击：${JSON.stringify(r.newRow)}`).toBeGreaterThanOrEqual(-0.5)
    expect(r.newRow!.startAt, `淡入起点回填到点击时刻（不晚于建动画）：${JSON.stringify(r.newRow)}`).toBeLessThanOrEqual(r.newRow!.createdAt + 0.5)
  }
  expect(errors).toEqual([])
})
