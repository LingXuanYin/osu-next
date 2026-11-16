// 124：流畅度（UI/UX 自查 F-01、F-02、F-04、F-05、F-06、D-05、C-06 与 leader 追加项）。
// 验证方法按票面：页内 PerformanceObserver（longtask / long-animation-frame）与 rAF 逐帧采样，CDP `Performance.getMetrics` 读样式重算 / 布局次数；
// 采样写进 `OW_ARTIFACT_DIR`（远端 队列 跑完拉回 `<gate-dir>/<标签>-art/`）。
//
//   A  F-01 选中谱面集不在主线程解压、解析整份归档：同集里有一份很重的难度，选中另一份小难度时没有长任务
//   B  F-02 推屏只平移（官方 `ScreenOffsetContainer.X`，`OsuGame.cs:1735-1751`），底下整页尺寸不变、不逐帧重排
//   C  123 追加：启动后空闲时预挂载设置页（官方 `OsuGame.LoadComplete` 的 `loadComponentSingleFile`），第一次打开没有挂载长任务

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { gotoMainMenuInitial, gotoSongSelect, revealToolbar, useRealLoaderClock } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { clickUnlessSelected, difficultyRow, useFlatCarousel } from './helpers/songSelect43o'
import { installLongTaskProbe, readLongTasks } from './helpers/longTaskProbe'

const ART = process.env.OW_ARTIFACT_DIR

function artifact(name: string, data: unknown): void {
  if (!ART) return
  fs.mkdirSync(ART, { recursive: true })
  fs.writeFileSync(path.join(ART, name), JSON.stringify(data, null, 1))
}

function pacing(frames: readonly number[]): { count: number; p50: number; p95: number; max: number; over25: number } {
  const dts = frames.slice(1).map((t, i) => t - frames[i]!).sort((a, b) => a - b)
  const at = (q: number): number => dts[Math.min(dts.length - 1, Math.floor(dts.length * q))] ?? 0
  return { count: dts.length, p50: at(0.5), p95: at(0.95), max: dts[dts.length - 1] ?? 0, over25: dts.filter((d) => d > 25).length }
}

/** 页内长任务记录（导航前装）。只记 `longtask`：≥ 50 ms 的主线程任务，起点与时长。 */
async function installLongTasks(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __lt124: { start: number; dur: number }[] }
    w.__lt124 = []
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.__lt124.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) })
      }).observe({ type: 'longtask', buffered: true })
    } catch {
      // 不支持 longtask 的浏览器：记录为空
    }
  })
}

async function longTasksSince(page: Page, from: number): Promise<{ start: number; dur: number }[]> {
  return page.evaluate((t) => (window as unknown as { __lt124: { start: number; dur: number }[] }).__lt124.filter((e) => e.start >= t), from)
}

async function now(page: Page): Promise<number> {
  return page.evaluate(() => performance.now())
}

// ---------------------------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------------------------

/** 一份很重的 mania 难度：`lines` 行物件。真实对照是审计里的 Ice - iL [STAR GRINDER]（24 MB、100 万行）；这里取它的一小部分，够把整份解析的代价顶到几百毫秒。 */
function heavyManiaOsu(setId: number, lines: number): string {
  const objects: string[] = []
  for (let i = 0; i < lines; i++) objects.push(`${64 + (i % 4) * 128},192,${1000 + i * 5},1,0,0:0:0:0:`)
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 1000
Mode: 3

[Metadata]
Title:124 Heavy
TitleUnicode:124 Heavy
Artist:124
ArtistUnicode:124
Creator:124
Version:Huge
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${objects.join('\n')}
`
}

const LIGHT_SET = 1240001
const HEAVY_SET = 1240002

/** 轻集：一份难度、20 s 的 8 kHz 正弦。 */
function lightOsz(): Buffer {
  return buildMenuTestOsz(
    { 'light.osu': buildMenuTestOsu({ setId: LIGHT_SET, version: 'Light', previewTimeMs: 1000, lastObjectTimeMs: 15000, title: '124 Light' }) },
    toneWav(20),
  )
}

/** 重集：一份很小的难度「Tiny」、一份很重的 mania 难度「Huge」，音频是 120 s 的 44.1 kHz 正弦（解压后约 10 MB，对照审计里 Mothtek 11 MB 的 mp3 条目）。 */
function heavyOsz(): Buffer {
  return buildMenuTestOsz(
    {
      'tiny.osu': buildMenuTestOsu({ setId: HEAVY_SET, version: 'Tiny', previewTimeMs: 1000, lastObjectTimeMs: 15000, title: '124 Heavy' }),
      'huge.osu': heavyManiaOsu(HEAVY_SET, 200_000),
    },
    toneWav(120, 44100),
  )
}

// ---------------------------------------------------------------------------------------------

test.describe('124 流畅度', () => {
  test('A F-01 选中重集里的小难度：不解压、不解析整份归档，主线程没有 ≥ 120 ms 的长任务', async ({ page }) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    await installLongTasks(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles([
      { name: 'light.osz', mimeType: 'application/octet-stream', buffer: lightOsz() },
      { name: 'heavy.osz', mimeType: 'application/octet-stream', buffer: heavyOsz() },
    ])
    await useFlatCarousel(page)
    await expect(difficultyRow(page, 'Tiny')).toHaveCount(1, { timeout: 120_000 })
    await expect(difficultyRow(page, 'Light')).toHaveCount(1)

    // 先停在轻集上，等它的预览、详情、背景都读完。
    await clickUnlessSelected(difficultyRow(page, 'Light'))
    await page.waitForTimeout(3000)

    const t0 = await now(page)
    await difficultyRow(page, 'Tiny').click()
    // 切集之后点唱机读这一集的音频（官方从已解包的文件存储读，`WorkingBeatmap.cs:228-253` 只在后台线程解析被选中的那一份难度），详情读 Tiny。
    await page.waitForTimeout(4000)
    const tasks = await longTasksSince(page, t0)
    artifact('A-F01-longtasks.json', { t0, tasks })
    const worst = Math.max(0, ...tasks.map((t) => t.dur))
    expect(worst, `切到重集的小难度之后最长的主线程任务（全部：${JSON.stringify(tasks)}）`).toBeLessThan(120)
    expect(errors).toEqual([])
  })

  test('B F-02 推屏只平移：底下整页宽度不变、没有横向滚动，推屏期间不逐帧重排', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles([{ name: 'light.osz', mimeType: 'application/octet-stream', buffer: lightOsz() }])
    await expect(page.getByTestId('beatmap-set').or(page.getByTestId('beatmap-row')).first()).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1500)

    const viewport = page.viewportSize()!
    const s1 = Math.min(viewport.width / 1024, viewport.height / 768)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const metric = async (): Promise<Record<string, number>> => {
      const { metrics } = await cdp.send('Performance.getMetrics')
      return Object.fromEntries(metrics.map((m) => [m.name, m.value]))
    }

    await page.evaluate(() => {
      const w = window as unknown as { __push124: { frames: { t: number; x: number; w: number; sw: number }[]; stop: boolean } }
      const state: { frames: { t: number; x: number; w: number; sw: number }[]; stop: boolean } = (w.__push124 = { frames: [], stop: false })
      const loop = (t: number): void => {
        const stage = document.querySelector('.screen-stage')
        if (stage) {
          const r = stage.getBoundingClientRect()
          state.frames.push({ t, x: r.x, w: r.width, sw: document.scrollingElement?.scrollWidth ?? 0 })
        }
        if (!state.stop) requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    })
    // 对照：同一页面、同一采样器、不开设置的 2.7 s（与下面开 1.5 s + 关 1.2 s 等长）。选歌页本身每帧也有样式与布局（视差、节拍），推屏的代价是两段之差。
    const idleStart = await metric()
    await page.waitForTimeout(2700)
    const before = await metric()
    await page.getByTestId('toolbar-settings').click()
    await page.waitForTimeout(1500)
    const afterOpen = await metric()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(1200)
    const afterClose = await metric()
    const { frames } = await page.evaluate(() => {
      const w = window as unknown as { __push124: { frames: { t: number; x: number; w: number; sw: number }[]; stop: boolean } }
      w.__push124.stop = true
      return w.__push124
    })
    const delta = (a: Record<string, number>, b: Record<string, number>, k: string): number => (b[k] ?? 0) - (a[k] ?? 0)
    const report = {
      viewport,
      s1,
      idle: { layouts: delta(idleStart, before, 'LayoutCount'), styles: delta(idleStart, before, 'RecalcStyleCount'), layoutMs: delta(idleStart, before, 'LayoutDuration') * 1000, styleMs: delta(idleStart, before, 'RecalcStyleDuration') * 1000 },
      open: { layouts: delta(before, afterOpen, 'LayoutCount'), styles: delta(before, afterOpen, 'RecalcStyleCount'), layoutMs: delta(before, afterOpen, 'LayoutDuration') * 1000, styleMs: delta(before, afterOpen, 'RecalcStyleDuration') * 1000 },
      close: { layouts: delta(afterOpen, afterClose, 'LayoutCount'), styles: delta(afterOpen, afterClose, 'RecalcStyleCount'), layoutMs: delta(afterOpen, afterClose, 'LayoutDuration') * 1000, styleMs: delta(afterOpen, afterClose, 'RecalcStyleDuration') * 1000 },
      pacing: pacing(frames.map((f) => f.t)),
      maxX: Math.max(...frames.map((f) => f.x)),
      widths: [...new Set(frames.map((f) => Math.round(f.w * 10) / 10))],
      maxScrollWidth: Math.max(...frames.map((f) => f.sw)),
    }
    artifact('B-F02-push.json', { ...report, frames })

    // 推到位：最大位移就是官方 28.5 个外层单位。
    expect(report.maxX, '推屏到位（28.5·s1）').toBeCloseTo(28.5 * s1, 0)
    // 官方只改 X，`ScreenOffsetContainer` 的尺寸不变（`OsuGame.cs:1103-1105` RelativeSizeAxes.Both）：整页宽度每一帧都等于视口宽。
    expect(report.widths, '推屏期间整页宽度不变').toEqual([viewport.width])
    expect(report.maxScrollWidth, '推出视口的那一截不产生横向滚动').toBeLessThanOrEqual(viewport.width)
    // 不逐帧整页重算：推屏（开 + 关）期间样式与布局的总耗时，比不开设置的等长对照多出的部分不到 250 ms。
    // 远端 4090 成对读数（c-ux-perf-red4 / green3，×3）：改前多出 736 ms 上下（每帧约 425 个元素的样式重算加整页重排），改后 120–156 ms（抽屉自己的显隐与动画）。
    const pushMs = report.open.styleMs + report.open.layoutMs + report.close.styleMs + report.close.layoutMs
    const idleMs = report.idle.styleMs + report.idle.layoutMs
    expect(pushMs - idleMs, `推屏期间样式 + 布局耗时（ms）比对照多出的部分；推屏 ${pushMs.toFixed(0)}，对照 ${idleMs.toFixed(0)}`).toBeLessThan(250)
    expect(errors).toEqual([])
  })

  test('C 启动后空闲时预挂载设置页：不悬停、不点，主菜单停一会儿设置页已在 DOM 里；第一次打开没有挂载长任务', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installLongTasks(page)
    const navStart = Date.now()
    await gotoMainMenuInitial(page)
    const menuAt = Date.now() - navStart
    // 不碰指针：预挂载不能靠悬停「设置」按钮（123 的做法）触发。
    await expect(page.locator('[data-testid="settings-screen"]'), '空闲时已挂上').toHaveCount(1, { timeout: 8000 })
    const mountedTasks = await longTasksSince(page, 0)
    await revealToolbar(page)
    await page.waitForTimeout(400)
    const t0 = await now(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.waitForTimeout(700)
    const openTasks = await longTasksSince(page, t0)
    artifact('C-premount.json', { menuAt, mountedTasks, openTasks })
    expect(Math.max(0, ...openTasks.map((t) => t.dur)), `第一次打开的长任务：${JSON.stringify(openTasks)}`).toBeLessThan(100)
    expect(errors).toEqual([])
  })

  test('D D-05 着色器在载入时编译：osu autoplay 开局之后（含第一个滑条）不再链接任何 WebGL 程序', async ({ page }) => {
    const errors = collectPageErrors(page)
    // 每次 `linkProgram` 记一个时刻（页面 performance.now）。编译链接是同步的（getProgramParameter 等它完成），首个滑条那一帧的卡顿就是它（审计 D-05 的远端剖析）。
    await page.addInitScript(() => {
      const w = window as unknown as { __link124: number[]; __linkWhat124: string[]; __playing124: number | null }
      w.__link124 = []
      w.__linkWhat124 = []
      w.__playing124 = null
      for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
        const original = proto.linkProgram
        proto.linkProgram = function (this: WebGLRenderingContext, program: WebGLProgram) {
          w.__link124.push(performance.now())
          // 诊断：片元着色器里声明的 uniform 名，用来认出是哪条管线的程序。
          const sources = (this.getAttachedShaders(program) ?? []).map((sh) => this.getShaderSource(sh) ?? '')
          w.__linkWhat124.push(sources.map((src) => [...src.matchAll(/uniform\s+\w+\s+(\w+)/g)].map((m) => m[1]).join(',')).join(' | '))
          return original.call(this, program)
        }
      }
      new MutationObserver(() => {
        if (w.__playing124 === null && document.querySelector('[data-testid="gameplay"][data-play-state="playing"]')) w.__playing124 = performance.now()
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-play-state'], childList: true })
    })
    await gotoSongSelect(page)
    const osu = buildMenuTestOsu({ setId: 1240003, version: 'Slider', previewTimeMs: 1000, lastObjectTimeMs: 1500, title: '124 Slider' }).replace(
      /\[HitObjects\][\s\S]*$/,
      '[HitObjects]\n256,192,1500,1,0,0:0:0:0:\n100,100,3000,2,0,B|200:300|350:50|450:300,1,600\n256,192,7000,1,0,0:0:0:0:\n',
    )
    await page.getByTestId('osz-file-input').setInputFiles([{ name: 'slider.osz', mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'slider.osu': osu }, toneWav(10)) }])
    await expect(difficultyRow(page, 'Slider').or(page.getByTestId('beatmap-set')).first()).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(800)
    await page.keyboard.press('Control+Enter')
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    // 第一个滑条在 3000 ms 出现（接近圈提前进场）：放到它走完。
    await page.waitForTimeout(6000)
    const { links, what, playing } = await page.evaluate(() => {
      const w = window as unknown as { __link124: number[]; __linkWhat124: string[]; __playing124: number | null }
      return { links: w.__link124, what: w.__linkWhat124, playing: w.__playing124 }
    })
    const after = links.flatMap((t, i) => (playing !== null && t > playing ? [{ t: Math.round(t - playing), what: what[i] }] : []))
    artifact('D-D05-links.json', { playing, links: links.map((t, i) => ({ t: Math.round(t), what: what[i] })), after })
    expect(playing, '开局时刻').not.toBeNull()
    expect(links.length, '载入时确实链接过程序（探针接上了）').toBeGreaterThan(0)
    expect(after, '开局之后链接的程序（官方 `ShaderPrecompiler` 在载入时预编译，游玩中不临时编译）').toEqual([])
    expect(errors).toEqual([])
  })

  test('E C-06 / F-05 过渡屏显示期间（装配游玩屏、预热着色器）主线程没有 ≥ 400 ms 的长任务（装配分段让出，不再连成一整段）', async ({ page }) => {
    const errors = collectPageErrors(page)
    useRealLoaderClock(page)
    await installLongTasks(page)
    await page.addInitScript(installLongTaskProbe) // 诊断：long-animation-frame 的脚本归因（谁、哪种回调）写进采样 JSON
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles([{ name: 'slider.osz', mimeType: 'application/octet-stream', buffer: sliderOsz() }])
    await expect(page.getByTestId('beatmap-set').or(page.getByTestId('beatmap-row')).first()).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1500)
    // 逐帧记卡片列的位移与过渡屏时钟（`data-loader-t`）：看卡片是不是「从屏外一下跳到半路」。
    await page.evaluate(() => {
      const w = window as unknown as { __card124: { t: number; lt: number; x: number }[]; __card124stop: boolean }
      w.__card124 = []
      w.__card124stop = false
      const loop = (t: number): void => {
        const cards = document.querySelector<HTMLElement>('[data-testid="loader-cards"]')
        const root = cards?.closest<HTMLElement>('[data-loader-t]')
        if (cards && root) w.__card124.push({ t, lt: Number(root.dataset.loaderT), x: cards.getBoundingClientRect().x })
        if (!w.__card124stop) requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    })
    const t0 = await now(page)
    await page.keyboard.press('Control+Enter')
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    const t1 = await now(page)
    const frames = await page.evaluate(() => {
      const w = window as unknown as { __card124: { t: number; lt: number; x: number }[]; __card124stop: boolean }
      w.__card124stop = true
      return w.__card124
    })
    const tasks = (await longTasksSince(page, t0)).filter((t) => t.start <= t1)
    const slide = frames.filter((f) => f.lt >= 700 && f.lt <= 1300)
    const loafs = ((await readLongTasks(page)) ?? []).filter((r) => r.kind === 'loaf' && r.start >= t0 && r.start <= t1)
    const report = { t0, t1, tasks, loafs, pacing: pacing(frames.map((f) => f.t)), slidePacing: pacing(slide.map((f) => f.t)), frames }
    artifact('E-loader.json', report)
    // 远端 4090 成对读数（×3）：改前最长 606–753 ms（GL 上下文、场景、着色器编译连成一段），改后 288–311 ms。剩下的那一段是过渡屏帧回调里挂游玩屏组件本身（LoAF：FrameRequestCallback 282 ms），见报告；本机的绝对值小得多。
    expect(Math.max(0, ...tasks.map((t) => t.dur)), `过渡屏期间的长任务：${JSON.stringify(tasks)}`).toBeLessThan(400)
    expect(errors).toEqual([])
  })

  test('F F-04 主菜单进选歌页：转场期间主线程没有 ≥ 100 ms 的长任务（官方新屏先在后台载好再开始转场）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installLongTasks(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles([
      { name: 'light.osz', mimeType: 'application/octet-stream', buffer: lightOsz() },
      { name: 'slider.osz', mimeType: 'application/octet-stream', buffer: sliderOsz() },
    ])
    await expect(page.getByTestId('beatmap-set').or(page.getByTestId('beatmap-row')).first()).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1500)
    // 重新进站：片头 → 主菜单，库里已有两集。
    await page.goto('/')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await page.getByTestId('menu-logo').click()
    await page.waitForTimeout(1500)
    const t0 = await now(page)
    await page.getByTestId('menu-button-play').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
    await page.waitForTimeout(1500)
    const tasks = await longTasksSince(page, t0)
    artifact('F-menu-to-select.json', { t0, tasks })
    expect(Math.max(0, ...tasks.map((t) => t.dur)), `进选歌页的长任务：${JSON.stringify(tasks)}`).toBeLessThan(100)
    expect(errors).toEqual([])
  })
})

function sliderOsz(): Buffer {
  const osu = buildMenuTestOsu({ setId: 1240003, version: 'Slider', previewTimeMs: 1000, lastObjectTimeMs: 1500, title: '124 Slider' }).replace(
    /\[HitObjects\][\s\S]*$/,
    '[HitObjects]\n256,192,1500,1,0,0:0:0:0:\n100,100,3000,2,0,B|200:300|350:50|450:300,1,600\n256,192,7000,1,0,0:0:0:0:\n',
  )
  return buildMenuTestOsz({ 'slider.osu': osu }, toneWav(10))
}
