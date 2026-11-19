// 234：三角纹（`src/shell/Triangles.svelte`）不给每个三角形挂蒙版。
//
// 背景（231 c-logotrace）：每个三角形带 `clip-path` 时，三角形随自己的 transform 动画单独成层，每层要一份蒙版：共享 logo 露面时 24 份蒙版层新建、
// 随 0.2 → 0.4 长大逐级重光栅，合成时每份一个 render pass，全落在 GPU 进程主线程上（露面后 5 帧 GPU 忙时中位 113 ms，去掉 clip-path 79 ms）。
// 官方 `TrianglesV2` 是一个 drawable 一次画完全部三角形（`OsuLogo.cs:193-202`），没有逐个蒙版。
//
// 285 起三角纹是一个画布（每个实例一个绘制面，`Triangles.svelte`），三角形不再是元素。判据跟着换成：
//   1. 三角纹层里没有任何元素带 `clip-path` 或蒙版图（渐变画在画布的填充里）；每层恰一个画布；
//   2. 形状没丢：停住时钟（拨到 12 个时刻各量一遍），按产品读数（`__owTriangles()`：布局、画到的时刻、一个单位的 px）算出每个三角形此刻的轮廓，
//      在画布像素上取点（取样点要在层里、离别的三角形 ≥ 2 px）：底边与两条斜边的中点有墨（环细于一个设备 px 时在点的上下 2 个设备 px 里找）、
//      顶角两侧的盒角没墨（不是矩形），v2 的重心没墨（镂空环）、v1 的有墨（实心）。
// 页面：选歌页（共享 logo 的 v2 渐变 + 难度面板的 v2 渐变）。v1 的形状与 v2 外三角同一份点，单测在 `triangles.test.mts`。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { selectDifficulty } from './helpers/songSelect43o'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'

test.setTimeout(120_000)
test.use({ viewport: { width: 1280, height: 720 } })

const fixtures = Array.from({ length: 3 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0')
  return { setId: 923400 + i, title: `234 Tri ${n}`, version: `T234-${n}` }
})

async function openSongSelectWithRow(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(
    fixtures.map((f) => {
      const osu = buildMenuTestOsu({ setId: f.setId, title: f.title, version: f.version, previewTimeMs: 0, lastObjectTimeMs: 30_000 })
      return { name: `234-${f.setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(20)) }
    }),
  )
  await expect(page.getByTestId('search-input')).toBeEnabled({ timeout: 20_000 })
  await selectDifficulty(page, { set: fixtures[1]!.title, version: fixtures[1]!.version })
  await expect.poll(async () => page.locator('[data-testid="beatmap-row"] [data-triangles]').count(), { timeout: 20_000 }).toBeGreaterThan(0)
  await expect.poll(async () => page.locator('[data-testid="shared-logo"] [data-triangles]').count(), { timeout: 20_000 }).toBe(1)
}

interface LayerAudit {
  where: string
  variant: string
  shapes: number
  canvases: number
  /** 带 clip-path 或蒙版图的元素（描述）。 */
  masked: string[]
  /** 量了几个三角形的形状。 */
  checked: number
  /** 形状读数不对的三角形（描述）。 */
  badShape: string[]
  /** 没量的三角形按原因计数（出层 / 太矮 / 挨着别人）。 */
  skipped: Record<string, number>
}

async function auditLayers(page: Page, atMs: number): Promise<LayerAudit[]> {
  // 停住三角纹的时钟、拨到 atMs，等它按停住的时刻画完一帧，像素与读数才对得上。
  await page.evaluate((at) => {
    for (const layer of document.querySelectorAll('[data-triangles]'))
      for (const a of layer.getAnimations({ subtree: true })) {
        a.pause()
        a.currentTime = at
      }
  }, atMs)
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  return page.evaluate(() => {
    type Spec = { index: number; x: number; width: number; height: number; speed: number; period: number; phase: number }
    type Debug = { specs: Spec[]; height: number; timeMs: number; unitPx: number; cssWidth: number; cssHeight: number; ramp?: boolean }
    const describe = (el: Element): string => `${el.tagName.toLowerCase()}.${[...el.classList].filter((c) => !c.startsWith('svelte-')).join('.')}`
    return Array.from(document.querySelectorAll<HTMLElement>('[data-triangles]')).map((layer) => {
      const host = ['shared-logo', 'beatmap-row'].find((id) => layer.closest(`[data-testid="${id}"]`)) ?? layer.closest('[data-testid]')?.getAttribute('data-testid') ?? '?'
      const all = [layer, ...Array.from(layer.querySelectorAll('*'))]
      const masked = all.filter((el) => getComputedStyle(el).clipPath !== 'none' || getComputedStyle(el).maskImage !== 'none').map(describe)
      const canvases = layer.querySelectorAll('canvas')
      const canvas = canvases[0]
      const debug = (layer as HTMLElement & { __owTriangles?: () => Debug }).__owTriangles?.()
      const badShape: string[] = []
      const skipped: Record<string, number> = {}
      let checked = 0
      if (canvas && debug && canvas.width > 0) {
        const ctx = canvas.getContext('2d')!
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const sx = canvas.width / debug.cssWidth
        const sy = canvas.height / debug.cssHeight
        const alphaAt = (x: number, y: number): number => {
          const px = Math.floor(x * sx)
          const py = Math.floor(y * sy)
          if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return -1
          return img.data[(py * canvas.width + px) * 4 + 3]!
        }
        /** 竖直方向 ±2 个设备 px 里的最大不透明度：环宽不到一个设备 px（logo 0.009 × 高）时边线只在抗锯齿里留下墨。 */
        const inkNear = (x: number, y: number): number => {
          let max = -1
          for (let d = -2; d <= 2; d++) max = Math.max(max, alphaAt(x, y + d / sy))
          return max
        }
        const u = debug.unitPx
        const t = debug.timeMs / 1000
        // 每个三角形此刻的盒（CSS px，画布坐标）：顶边 = 层高 − ((t + phase) mod period) × speed（`triangleTopAt`）。
        const boxes = debug.specs.map((s) => {
          const into = (((t + s.phase) % s.period) + s.period) % s.period
          const top = (debug.height - into * s.speed) * u
          const w = s.width * u
          const h = s.height * u
          const cx = s.x * debug.cssWidth
          return { s, left: cx - w / 2, right: cx + w / 2, top, bottom: top + h, cx, w, h }
        })
        const v2 = layer.dataset.triangles === 'v2'
        const skip = (why: string): void => void (skipped[why] = (skipped[why] ?? 0) + 1)
        // 三角形比层大是常态（logo 的三角形高 260 / 层 460，难度面板 90 / 层 39），不要求整个三角形落在层里：逐个取样点判，
        // 取样点要在层里（离边 ≥ 2 px；竖直渐变的层只取上 80%，底端可能透明、墨太淡会被量化成 0），且离别的三角形（外轮廓）至少 2 px。
        const ramp = debug.ramp === true
        /** 点到三角形外轮廓的有向距离（里面为正）：三条边各自的有向距离取最小。 */
        const insideBy = (o: (typeof boxes)[number], x: number, y: number): number => {
          const pts: Array<[number, number]> = [[o.cx, o.top], [o.right, o.bottom], [o.left, o.bottom]]
          let min = Infinity
          for (let i = 0; i < 3; i++) {
            const [ax, ay] = pts[i]!
            const [bx, by] = pts[(i + 1) % 3]!
            const len = Math.hypot(bx - ax, by - ay)
            min = Math.min(min, ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / len)
          }
          return min
        }
        const usable = (x: number, y: number, self: (typeof boxes)[number]): boolean =>
          x >= 2 && x <= debug.cssWidth - 2 && y >= 2 && y <= (ramp ? 0.8 : 1) * debug.cssHeight - 2 &&
          !boxes.some((o) => o !== self && insideBy(o, x, y) > -2)
        for (const b of boxes) {
          if (b.h < 12) { skip('short'); continue }
          // 墨：底边中点、两条斜边的中点（环在外边线里侧，可能不到一个设备 px：在点的上下各 2 个设备 px 里找，`inkNear`）；v1 另加重心。
          // 没墨：盒的两个上角（不是矩形）；v2 的重心（镂空环）。
          const ink: Array<[string, number, number]> = [
            ['底边中点', b.cx, b.bottom - 0.5],
            ['左斜边中点', b.cx - b.w / 4, b.top + b.h / 2],
            ['右斜边中点', b.cx + b.w / 4, b.top + b.h / 2],
          ]
          const blank: Array<[string, number, number]> = [
            ['左上盒角', b.left + b.w * 0.05, b.top + b.h * 0.05],
            ['右上盒角', b.left + b.w * 0.95, b.top + b.h * 0.05],
          ]
          if (v2) blank.push(['重心（v2 镂空）', b.cx, b.top + (b.h * 2) / 3])
          else ink.push(['重心（v1 实心）', b.cx, b.top + (b.h * 2) / 3])
          const inkHere = ink.filter(([, x, y]) => usable(x, y, b))
          const blankHere = blank.filter(([, x, y]) => usable(x, y, b))
          if (!inkHere.length || !blankHere.length) { skip('no-usable-points'); continue }
          checked++
          const failed = [
            ...inkHere.filter(([, x, y]) => !(inkNear(x, y) > 0)).map(([what]) => `${what}没墨`),
            ...blankHere.filter(([, x, y]) => alphaAt(x, y) !== 0).map(([what]) => `${what}有墨`),
          ]
          if (failed.length) badShape.push(`#${b.s.index}@${debug.timeMs}ms：${failed.join('、')}`)
        }
      }
      return { where: host, variant: layer.dataset.triangles ?? '?', shapes: debug?.specs.length ?? 0, canvases: canvases.length, masked, checked, badShape, skipped }
    })
  })
}

test('选歌页的三角纹（共享 logo、难度面板）：没有任何元素带 clip-path 或蒙版，每层一个画布，画出来的仍是三角（v2 镂空环）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openSongSelectWithRow(page)
  // 布局随机：某一刻可能没有一个三角形有可用的取样点（远端曾 0 个）。把停住的时钟拨到 12 个时刻各量一遍，形状判据逐刻都要过，「量到过」按全部时刻合计（本机 26 个；把 v2 改成实心填充时 8 个时刻读出重心有墨）。
  const samples: LayerAudit[][] = []
  for (let k = 0; k < 12; k++) samples.push(await auditLayers(page, k * 1_300))
  const layers = samples[0]!
  const checkedTotal = samples.flat().reduce((n, l) => n + l.checked, 0)
  test.info().annotations.push({ type: '234-audit', description: JSON.stringify({ first: layers, checkedPerSample: samples.map((ls) => ls.map((l) => [l.where, l.checked, l.skipped])) }) })

  expect(layers.some((l) => l.where === 'shared-logo'), '共享 logo 的三角纹在场').toBe(true)
  expect(layers.some((l) => l.where === 'beatmap-row'), '难度面板的三角纹在场').toBe(true)
  for (const l of layers) {
    const what = `${l.where}（${l.variant}）`
    expect.soft(l.shapes, `${what}：有三角形`).toBeGreaterThan(0)
    expect.soft(l.canvases, `${what}：一个画布`).toBe(1)
    expect.soft(l.masked, `${what}：不应有带 clip-path 或蒙版的元素`).toEqual([])
  }
  for (const [k, ls] of samples.entries()) for (const l of ls) expect.soft(l.badShape, `${l.where}（${l.variant}）@${k * 1_300} ms：三角形的形状`).toEqual([])
  expect(checkedTotal, '12 个时刻里至少量到一个三角形（取样点在层里、离别的三角形 ≥ 2 px）').toBeGreaterThan(0)
  expect(errors).toEqual([])
})
