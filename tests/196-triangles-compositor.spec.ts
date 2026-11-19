// 196：三角纹（`src/shell/Triangles.svelte`）不在主线程上逐帧记样式失效。
//
// 历史：196 时三角纹是每个三角形一条 CSS 动画，这份 spec 守的是「动画都由合成器驱动」（trace 的合成失败位全 0）。
// 285 起三角纹是一个画布（`trianglesPainter.ts`）：每帧由脚本画，时钟是画布上一条**空关键帧**的 Web Animation——空关键帧不动任何样式属性，
// Chromium 不给它的目标记样式失效（改前 logo 24 条 `tri-rise` 每帧 0.6–0.8 ms 的样式重算，`close-2026-11-14/c-perfdiag.md` 277 节）。
// 所以这里守它此刻真正要守的：三角纹子树里的动画都是不带关键帧的时钟，没有任何一条在动样式属性；trace 的失效追踪里，1 s 内落在画布上、原因为 `Animation` 的样式失效为 0。
// 判据能抓到真问题：第二条用例给画布加一条动画 margin-top 的 CSS 动画，两个读法都必须读到它。
import { test, expect, type Page, type Browser } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { selectDifficulty } from './helpers/songSelect43o'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'

test.setTimeout(120_000)
test.use({ viewport: { width: 1280, height: 720 } })

const SET_COUNT = 6
const fixtures = Array.from({ length: SET_COUNT }, (_, i) => {
  const n = String(i + 1).padStart(2, '0')
  return { setId: 919600 + i, title: `196 Tri ${n}`, version: `T196-${n}` }
})

async function openLibrary(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(
    fixtures.map((f) => {
      const osu = buildMenuTestOsu({ setId: f.setId, title: f.title, version: f.version, previewTimeMs: 0, lastObjectTimeMs: 30_000 })
      return { name: `196-${f.setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(20)) }
    }),
  )
  await expect(page.getByTestId('search-input')).toBeEnabled({ timeout: 20_000 })
  await expect.poll(async () => page.getByTestId('beatmap-set').count(), { timeout: 20_000 }).toBeGreaterThan(3)
}

const TRACE_CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline.invalidationTracking']

type Ev = { name: string; ph: string; ts: number; pid: number; tid: number; args?: { data?: { reason?: string; nodeName?: string } } }

async function traced(browser: Browser, page: Page, name: string, body: () => Promise<void>): Promise<Ev[]> {
  const dir = test.info().outputPath('trace')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${name}.json`)
  await browser.startTracing(page, { path: file, categories: TRACE_CATEGORIES })
  await body()
  await browser.stopTracing()
  const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { traceEvents?: Ev[] } | Ev[]
  fs.rmSync(file, { force: true })
  return Array.isArray(j) ? j : (j.traceEvents ?? [])
}

/** trace 里原因为 `Animation`、落在画布（三角纹的绘制面；频谱环的画布没有动画）上的样式失效记录数。 */
async function canvasAnimationInvalidations(browser: Browser, page: Page, name: string): Promise<number> {
  const events = await traced(browser, page, name, () => page.waitForTimeout(1000))
  return events.filter((e) => e.name === 'StyleRecalcInvalidationTracking' && e.args?.data?.reason === 'Animation' && (e.args.data.nodeName ?? '').toUpperCase().startsWith('CANVAS')).length
}

/** 选歌页 + 选中一个难度（难度面板的三角纹在场）。 */
async function songSelectWithTriangles(page: Page): Promise<void> {
  await openLibrary(page)
  await selectDifficulty(page, { set: fixtures[2]!.title, version: fixtures[2]!.version })
  await page.waitForTimeout(1500) // 选中面板的展开动画走完
}

interface TriangleAnimations {
  layers: number
  clocks: number
  /** 带关键帧（动样式属性）的动画：描述。 */
  keyframed: string[]
}

function readTriangleAnimations(page: Page): Promise<TriangleAnimations> {
  return page.evaluate(() => {
    const layers = Array.from(document.querySelectorAll('[data-triangles]'))
    let clocks = 0
    const keyframed: string[] = []
    for (const layer of layers) {
      for (const a of layer.getAnimations({ subtree: true })) {
        const effect = a.effect as KeyframeEffect | null
        const props = (effect?.getKeyframes() ?? []).flatMap((k) => Object.keys(k).filter((key) => !['offset', 'computedOffset', 'easing', 'composite'].includes(key)))
        if (props.length === 0) clocks++
        else keyframed.push(`${(effect?.target as Element | null)?.localName ?? '?'}：${[...new Set(props)].join(',')}`)
      }
    }
    return { layers: layers.length, clocks, keyframed }
  })
}

test('选歌页在场：三角纹子树里只有不带关键帧的时钟，没有动样式属性的动画，trace 里画布上没有动画样式失效', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await songSelectWithTriangles(page)
  const anims = await readTriangleAnimations(page)
  const invalidations = await canvasAnimationInvalidations(browser, page, 'idle')
  test.info().annotations.push({ type: '196-clock', description: JSON.stringify({ ...anims, invalidations }) })
  expect(anims.layers, '三角纹在场').toBeGreaterThan(1)
  expect(anims.clocks, '每层一条时钟').toBe(anims.layers)
  expect(anims.keyframed, '三角纹子树里没有动样式属性的动画').toEqual([])
  expect(invalidations, '1 s 里没有落在三角纹画布上的动画样式失效').toBe(0)
  expect(errors).toEqual([])
})

test('判据抓得到真问题：给三角纹画布加一条动画 margin-top 的 CSS 动画，两个读数都读到它', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await songSelectWithTriangles(page)
  await page.evaluate(() => {
    const s = document.createElement('style')
    s.textContent = '@keyframes tri-defect{from{margin-top:0}to{margin-top:-40px}} [data-triangles] canvas{animation:tri-defect 1s linear infinite !important}'
    document.head.append(s)
  })
  await page.waitForTimeout(300)
  const anims = await readTriangleAnimations(page)
  const invalidations = await canvasAnimationInvalidations(browser, page, 'defect')
  test.info().annotations.push({ type: '196-defect', description: JSON.stringify({ ...anims, invalidations }) })
  expect(anims.keyframed.length, '动样式属性的动画被读出来').toBeGreaterThan(0)
  expect(invalidations, 'trace 里读到画布上的动画样式失效').toBeGreaterThan(0)
  expect(errors).toEqual([])
})
