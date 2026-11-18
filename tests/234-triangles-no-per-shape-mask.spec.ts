// 234：三角纹（`src/shell/Triangles.svelte`）不给每个三角形挂蒙版。
//
// 背景（231 c-logotrace）：每个三角形带 `clip-path` 时，三角形随自己的 transform 动画单独成层，每层要一份蒙版：共享 logo 露面时 24 份蒙版层新建、
// 随 0.2 → 0.4 长大逐级重光栅，合成时每份一个 render pass，全落在 GPU 进程主线程上（露面后 5 帧 GPU 忙时中位 113 ms，去掉 clip-path 79 ms）。
// 官方 `TrianglesV2` 是一个 drawable 一次画完全部三角形（`OsuLogo.cs:193-202`），没有逐个蒙版。
//
// 判据是 DOM 结构（brief 允许的等价断言）：
//   1. 三角纹层里没有任何元素带 `clip-path`；
//   2. 蒙版只出现在竖直渐变的上平面（整个平面一份，不随三角形个数增长），三角形元素自己没有蒙版；
//   3. 形状没丢：每个三角形元素里有一个几何元素，按元素盒的比例取点，v2 是镂空的三角环（重心不在填充里、底边中点在），
//      顶角两侧的盒角都在填充之外（不是矩形）。只去掉 clip-path、不换画法的「修法」会在这里红。
// 页面：选歌页（共享 logo 的 v2 双平面 + 难度面板的 v2 单平面渐变）。v1 的形状与 v2 外三角同一份点，单测在 `triangles.test.mts`。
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
  /** 带 clip-path 的元素（描述）。 */
  clipped: string[]
  /** 带蒙版图的元素（描述）。 */
  masked: string[]
  /** 形状读数不对的三角形（描述）。 */
  badShape: string[]
}

async function auditLayers(page: Page): Promise<LayerAudit[]> {
  return page.evaluate(() => {
    const describe = (el: Element): string => `${el.tagName.toLowerCase()}.${[...el.classList].filter((c) => !c.startsWith('svelte-')).join('.')}${el instanceof HTMLElement && el.dataset.plane ? `[plane=${el.dataset.plane}]` : ''}`
    return Array.from(document.querySelectorAll<HTMLElement>('[data-triangles]')).map((layer) => {
      const host = ['shared-logo', 'beatmap-row'].find((id) => layer.closest(`[data-testid="${id}"]`)) ?? layer.closest('[data-testid]')?.getAttribute('data-testid') ?? '?'
      const all = [layer, ...Array.from(layer.querySelectorAll('*'))]
      const clipped = all.filter((el) => getComputedStyle(el).clipPath !== 'none').map(describe)
      const masked = all.filter((el) => getComputedStyle(el).maskImage !== 'none').map(describe)
      const shapes = Array.from(layer.querySelectorAll('.shape'))
      const badShape: string[] = []
      for (const [i, shape] of shapes.entries()) {
        const geo = shape instanceof SVGGeometryElement ? shape : shape.querySelector<SVGGeometryElement>('path, polygon')
        const svg = geo?.ownerSVGElement
        if (!geo || !svg) {
          badShape.push(`#${i}：没有几何元素`)
          continue
        }
        // 按元素盒的比例取点（与 viewBox 的取值无关）：fx、fy ∈ [0, 1]，盒宽 : 高 = 100 : 86.6。
        const vb = svg.viewBox.baseVal
        const inFill = (fx: number, fy: number): boolean => {
          const p = svg.createSVGPoint()
          p.x = vb.x + fx * vb.width
          p.y = vb.y + fy * vb.height
          return geo.isPointInFill(p)
        }
        const v2 = layer.dataset.triangles === 'v2'
        const checks: Array<[string, boolean]> = [
          ['底边中点在填充里', inFill(0.5, 0.999)],
          ['左上盒角在填充外', !inFill(0.05, 0.05)],
          ['右上盒角在填充外', !inFill(0.95, 0.05)],
          [v2 ? '重心镂空（v2 是环）' : '重心在填充里（v1 实心）', v2 ? !inFill(0.5, 2 / 3) : inFill(0.5, 2 / 3)],
        ]
        const failed = checks.filter(([, ok]) => !ok).map(([what]) => what)
        if (failed.length) badShape.push(`#${i}：${failed.join('、')}`)
      }
      return { where: host, variant: layer.dataset.triangles ?? '?', shapes: shapes.length, clipped, masked, badShape }
    })
  })
}

test('选歌页的三角纹（共享 logo、难度面板）：没有任何元素带 clip-path，蒙版只在渐变平面上，三角形仍是三角（v2 镂空环）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openSongSelectWithRow(page)
  const layers = await auditLayers(page)
  test.info().annotations.push({ type: '234-audit', description: JSON.stringify(layers.map((l) => ({ ...l, clipped: l.clipped.length, masked: l.masked }))) })

  expect(layers.some((l) => l.where === 'shared-logo'), '共享 logo 的三角纹在场').toBe(true)
  expect(layers.some((l) => l.where === 'beatmap-row'), '难度面板的三角纹在场').toBe(true)
  for (const l of layers) {
    const what = `${l.where}（${l.variant}）`
    expect.soft(l.shapes, `${what}：有三角形`).toBeGreaterThan(0)
    expect.soft(l.clipped, `${what}：不应有带 clip-path 的元素（每个三角形一份蒙版 render pass）`).toEqual([])
    // 竖直渐变的上平面带一份整平面的蒙版；三角形元素自己不带。
    expect.soft(l.masked.filter((d) => !d.includes('[plane=top]')), `${what}：蒙版只在渐变的上平面`).toEqual([])
    expect.soft(l.masked.length, `${what}：至多一份蒙版（不随三角形个数增长）`).toBeLessThanOrEqual(1)
    expect.soft(l.badShape, `${what}：三角形的形状`).toEqual([])
  }
  expect(errors).toEqual([])
})
