// 196：三角纹（`src/shell/Triangles.svelte`）的动画由合成器驱动，不是主线程动画。
//
// 票面的前提是「三角纹 CSS 动画不走合成器，选歌页在场 2 s 约 1586 次样式失效」。核对结果（c-tri 报告）：动画是合成器动画，1586 这个数不是合成失败的症状：
//   - 孤立页面（只有三角纹同款的 12 条 CSS 动画，没有任何主线程帧）：2 s 内样式失效 0 次，合成器自己在走，主线程没被叫醒；
//   - 同一页面加一个每帧改文字的 rAF：每条在跑的动画每帧失效一次（原因 "Animation"）。关键帧字面量或 var()、有无 clip-path / mask / will-change、
//     CSS 动画或 WAAPI、无限或大次数循环，结果全部一样；暂停动画则降为 0。这是 Chromium 对每条在跑动画的固有记账，不是可以绕开的写法；
//   - 选歌页 trace 里每条三角纹动画的合成失败位（`Animation` 事件的 compositeFailed）全是 0；成本：3 s 内三角纹在跑与暂停的 UpdateLayoutTree 只差约 20-90 ms。
// 所以这里保护的是它真正能保护的东西：三角纹动画不会因为改了写法退出合成器（动画了 top / margin 之类的非合成属性，compositeFailed 立刻非 0）。
// 判据能抓到真问题：第二条用例把三角形的关键帧换成 margin-top，同一个读法必须读到非 0。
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

const TRACE_CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink.user_timing']

type Ev = { name: string; ph: string; ts: number; pid: number; tid: number; args?: Record<string, unknown> }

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

/** 选歌页 + 选中一个难度（难度面板的三角纹在场）；把三角纹之外的动画全部暂停，之后 trace 里的 `Animation` 事件只来自三角纹。返回在跑的三角纹动画数。 */
async function songSelectWithTrianglesOnly(page: Page): Promise<number> {
  await openLibrary(page)
  await selectDifficulty(page, { set: fixtures[2]!.title, version: fixtures[2]!.version })
  await page.waitForTimeout(1500) // 选中面板的展开动画走完
  return page.evaluate(() => {
    let tri = 0
    for (const a of document.getAnimations()) {
      const t = (a.effect as KeyframeEffect | null)?.target as Element | null
      if (t && t.closest('[data-triangles]')) {
        if (a.playState === 'running') tri++
      } else a.pause()
    }
    return tri
  })
}

/** trace 里 `Animation` 事件的合成失败位（0 = 合成器接管）。 */
function compositeFailedBits(events: Ev[]): number[] {
  return events
    .filter((e) => e.name === 'Animation')
    .map((e) => (e.args as { data?: { compositeFailed?: number } } | undefined)?.data?.compositeFailed)
    .filter((v): v is number => typeof v === 'number')
}

test('选歌页在场：每条三角纹动画都由合成器驱动（trace 的合成失败位全是 0）', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  const running = await songSelectWithTrianglesOnly(page)
  expect(running, '三角纹动画在跑').toBeGreaterThan(0)
  const events = await traced(browser, page, 'composited', async () => {
    await page.waitForTimeout(1500)
  })
  const bits = compositeFailedBits(events)
  test.info().annotations.push({ type: '196-composited', description: JSON.stringify({ running, events: bits.length, nonZero: bits.filter((v) => v !== 0).length }) })
  expect(bits.length, '读得到合成状态（trace 里有三角纹动画的 Animation 事件）').toBeGreaterThanOrEqual(running)
  expect(
    bits.filter((v) => v !== 0),
    '没有任何一条三角纹动画退出合成器',
  ).toEqual([])
  expect(errors).toEqual([])
})

test('判据抓得到真问题：三角形改成动画 margin-top（非合成属性）时，合成失败位非 0', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  const running = await songSelectWithTrianglesOnly(page)
  expect(running).toBeGreaterThan(0)
  await page.evaluate(() => {
    const s = document.createElement('style')
    s.textContent = '@keyframes tri-defect{from{margin-top:0}to{margin-top:-40px}} [data-triangles] .shape{animation-name:tri-defect !important}'
    document.head.append(s)
  })
  // 新动画默认在跑，其余的已暂停；等样式生效后再录。
  await page.waitForTimeout(500)
  const events = await traced(browser, page, 'defect', async () => {
    await page.waitForTimeout(1500)
  })
  const bits = compositeFailedBits(events)
  test.info().annotations.push({ type: '196-defect', description: JSON.stringify({ events: bits.length, nonZero: bits.filter((v) => v !== 0).length }) })
  expect(bits.filter((v) => v !== 0).length, '非合成属性的动画被读成合成失败').toBeGreaterThan(0)
  expect(errors).toEqual([])
})
