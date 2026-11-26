// 141：游玩用的 Pixi 应用跨局复用（官方渲染器进程内只有一个，着色器启动时编一次，`osu.Game/Screens/Loader.cs:117-144`）。
// 一个页面里连打：同一份 osu 难度三局到结算 → 第四局途中暂停「重开」、重开后打到结算 → 同集的 taiko 难度一局，途中暂停「退出」。
// 判据：Pixi 的应用初始化钩子（pixi.js 8.19 `globalThis.__PIXI_APP_INIT__`）整页只触发一次、各局是同一块 canvas；
// 局间（结算 / 选歌页）canvas 不在 DOM 里；第 3 局还在 GPU 上的纹理源（`renderer.texture.managedTextures` 里非空的那些，等 213 的延后销毁队列排空后读）不多于第 2 局（不泄漏）；taiko 局的舞台确实是 taiko 渲染器。
// 读数（不设门槛）：每局「点开始 → 开局」的装配耗时与这段时间里的 long-animation-frame（带脚本归因），写进 `OW_ARTIFACT_DIR/141-reuse.json`。
import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect, revealToolbar, useRealLoaderClock } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { toneWav } from './helpers/menu05b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { installLongTaskProbe, readLongTasks } from './helpers/longTaskProbe'
import { clickUnlessSelected, difficultyRow } from './helpers/songSelect43o'
import { GAMEPLAY_CANVAS, expectGameplayCanvasDetached, rememberGameplayCanvas } from './helpers/gameplayCanvas'

const ART = process.env.OW_ARTIFACT_DIR

const OSU_VERSION = 'P141 Circles'
const TAIKO_VERSION = 'P141 Drums'

function osuText(mode: 0 | 1, version: string): string {
  // 6 个物件，400 ms 起每 220 ms 一个（与 `gameplay-osu-pooling.spec.ts` 同一种短谱）：谁也不按，osu 局全部被动 miss 后进结算。
  const objects = Array.from({ length: 6 }, (_, i) => {
    const x = mode === 1 ? 256 : 80 + (i % 3) * 180
    const y = mode === 1 ? 192 : 80 + Math.floor(i / 3) * 180
    return `${x},${y},${400 + i * 220},${i === 0 ? 5 : 1},0,0:0:0:0:`
  }).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${mode}

[Metadata]
Title:141 Reuse
TitleUnicode:141 Reuse
Artist:141
ArtistUnicode:141
Creator:141
Version:${version}
Tags:
BeatmapID:0
BeatmapSetID:1410001

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:0
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,50,1,0

[HitObjects]
${objects}
`
}

function reuseOsz(): Buffer {
  const enc = new TextEncoder()
  return Buffer.from(zipSync({ 'circles.osu': enc.encode(osuText(0, OSU_VERSION)), 'drums.osu': enc.encode(osuText(1, TAIKO_VERSION)), 'audio.wav': toneWav(3) }))
}

interface Probe {
  inits: number
  sameCanvas: boolean | null
  canvases: number
  textures: number | null
  taiko: boolean
  /** 226：池的决策记录（`PixiApp.ts` 的 `PoolLogEntry`）与上下文丢失时刻。只在初始化次数不对时进断言消息，平时进 `141-reuse.json`。 */
  pool: unknown
}

/** 初始化次数断言的消息：次数不对时带上池的决策记录（226：远端曾偶发读到 2，当时没有证据说明哪条路另建了应用）。 */
function initsMessage(label: string, p: Probe): string {
  return p.inits === 1 ? label : `${label}（实际 ${p.inits} 次）池记录：${JSON.stringify(p.pool)}`
}

/** 页内读：初始化钩子次数、当前 canvas 是不是第一局那一块、DOM 里 canvas 数、纹理源数、舞台里有没有 taiko 渲染器的物件层。 */
async function probe(page: Page): Promise<Probe> {
  return page.evaluate((sel) => {
    type Node = { label?: string; children?: Node[] }
    const w = window as unknown as {
      __inits141: number
      __canvas141?: HTMLCanvasElement
      // 应用被销毁之后 `stage` / `renderer` 是 null（复用之前，每局结束都销毁）。
      __owPixiPoolLog?: () => unknown
      __owTestPixiApp?: { stage: Node | null; renderer: { texture: { managedTextures: unknown[] } } | null }
    }
    const canvas = document.querySelector<HTMLCanvasElement>(sel)
    if (canvas && !w.__canvas141) w.__canvas141 = canvas
    const has = (n: Node, label: string): boolean => n.label === label || (n.children ?? []).some((c) => has(c, label))
    const app = w.__owTestPixiApp
    return {
      inits: w.__inits141,
      sameCanvas: canvas ? canvas === w.__canvas141 : null,
      canvases: document.querySelectorAll(sel).length,
      // `managedTextures` 是 `GCManagedHash.items` 的值：移除的纹理留下 null 墓碑（`GCManagedHash.remove`），只数还在 GPU 上的。
      textures: app?.renderer ? app.renderer.texture.managedTextures.filter(Boolean).length : null,
      taiko: app?.stage ? has(app.stage, 'taiko-objects') : false,
      pool: w.__owPixiPoolLog?.() ?? null,
    }
  }, GAMEPLAY_CANVAS)
}

async function waitTrackAtLeast(page: Page, ms: number): Promise<void> {
  await page.waitForFunction((t) => ((window as unknown as { __owGameplayTrackTimeMs?: () => number }).__owGameplayTrackTimeMs?.() ?? -1) >= t, ms, { timeout: 20_000 })
}

async function playing(page: Page): Promise<void> {
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
}

/** 选中这份难度（等面板就位）再按 Enter 开局（开的是轮播选中，43m-c E6）。从结算回来时面板还在滑入，直接点选中的面板开局会点到移动中的别的元素（本机第一次跑，第二局没开起来）。
 *  返回按下 Enter 的页内时刻，作装配耗时的起点。 */
async function start(page: Page, version: string): Promise<{ t0: number }> {
  await clickUnlessSelected(difficultyRow(page, version))
  const t0 = await page.evaluate(() => performance.now())
  await page.keyboard.press('Enter')
  await parkPointerOffLoaderColumn(page)
  return { t0 }
}

async function assembly(page: Page, label: string, t0: number): Promise<{ label: string; assembleMs: number; loafs: unknown[] }> {
  const t1 = await page.evaluate(() => (window as unknown as { __playing141: number[] }).__playing141.filter((t) => t > 0).at(-1) ?? performance.now())
  const loafs = ((await readLongTasks(page)) ?? []).filter((r) => r.kind === 'loaf' && r.start >= t0 && r.start <= t1)
  return { label, assembleMs: Math.round(t1 - t0), loafs }
}

test('141 连打五局（osu ×3 到结算、osu 重开、taiko 退出）：Pixi 应用只初始化一次、同一块 canvas，局间 canvas 不在 DOM 里，相邻同样的两局 GPU 纹理源不增长', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  useRealLoaderClock(page)
  await page.addInitScript(installLongTaskProbe)
  await page.addInitScript(() => {
    const w = window as unknown as { __inits141: number; __owTestPixiApp?: unknown; __playing141: number[] }
    w.__inits141 = 0
    w.__playing141 = []
    ;(globalThis as unknown as { __PIXI_APP_INIT__?: (app: unknown) => void }).__PIXI_APP_INIT__ = (app: unknown) => {
      w.__inits141++
      w.__owTestPixiApp = app
    }
    // 每次进入 playing 记一个页内时刻（装配耗时的终点）。
    let was = false
    new MutationObserver(() => {
      const now = document.querySelector('[data-testid="gameplay"][data-play-state="playing"]') !== null
      if (now && !was) w.__playing141.push(performance.now())
      was = now
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-play-state'], childList: true })
  })
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '141.osz', mimeType: 'application/octet-stream', buffer: reuseOsz() })
  await expect(difficultyRow(page, OSU_VERSION)).toBeVisible({ timeout: 30_000 })
  // 301：选歌页只列全局模式的谱面。原值：导入后两行都可见；现在导入后是 osu，taiko 行不在列表里（官方 BeatmapCarouselFilterMatching.cs:56-62）。
  await expect(difficultyRow(page, TAIKO_VERSION)).toHaveCount(0)

  const readings: unknown[] = []
  const samples: Record<string, Probe> = {}

  /** 一局 osu 打到结算：track 1500 时读一次（游玩中）、结算页读一次（归还后）。 */
  const osuToResults = async (label: string): Promise<{ during: Probe; after: Probe }> => {
    const s = await start(page, OSU_VERSION)
    await playing(page)
    readings.push(await assembly(page, label, s.t0))
    await waitTrackAtLeast(page, 1500)
    const during = await probe(page)
    expect(during.inits, initsMessage(`${label}：Pixi 应用整页只初始化一次`, during)).toBe(1)
    expect(during.sameCanvas, `${label}：用的是第一局那一块 canvas`).toBe(true)
    expect(during.canvases, `${label}：游玩中 canvas 恒为 1 个`).toBe(1)
    await rememberGameplayCanvas(page)
    expect(during.taiko).toBe(false)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
    // canvas 在卸载那一刻就同步摘出（`PixiAppHandle.detach()`），不等队列；纹理源要等 213 的延后销毁队列排空再读
    // （220：结算页刚露面时队列里还排着 4–5 步，读到的是做到一半的数，同一套操作下 7 / 18 / 20 都出现过，排空后 30 局全是 7）。
    await expectGameplayCanvasDetached(page, `${label}：结算页上游玩画布已移出 DOM`)
    await page.waitForFunction(() => (window as unknown as { __owPendingDisposals?: () => number }).__owPendingDisposals?.() === 0, null, { timeout: 10_000 })
    const after = await probe(page)
    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
    samples[`${label}-during`] = during
    samples[`${label}-after`] = after
    return { during, after }
  }

  // 第 1–3 局：同一份 osu 难度、同一套操作（不按，自动 miss 到结算）。
  await osuToResults('osu-1')
  const b = await osuToResults('osu-2')
  const c = await osuToResults('osu-3')
  // 泄漏判据：同一套操作的相邻两局，同一时刻还在 GPU 上的纹理源不增长（每局漏一张就红）。比第 2、3 局而不是第 1、2 局：
  // 滤镜的离屏纹理池（`TexturePool`，按尺寸取用、局间复用）到第 2 局才补齐（本机诊断：第 2 局多出两张 2048×1024 的池纹理，之后不再增长），第 1 局不是稳态。
  expect(c.during.textures!, `游玩中纹理源：第 3 局 ${c.during.textures}、第 2 局 ${b.during.textures}`).toBeLessThanOrEqual(b.during.textures!)
  expect(c.after.textures!, `归还后纹理源：第 3 局 ${c.after.textures}、第 2 局 ${b.after.textures}`).toBeLessThanOrEqual(b.after.textures!)

  // 第 4 局：同一份 osu 难度，开局后暂停 → 重开（重开走归还 → 再取），重开后打到结算。
  let s = await start(page, OSU_VERSION)
  await playing(page)
  readings.push(await assembly(page, 'osu-4', s.t0))
  await waitTrackAtLeast(page, 600)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  const tRestart = await page.evaluate(() => performance.now())
  await page.getByTestId('pause-restart').click()
  await page.waitForFunction((t) => (window as unknown as { __playing141: number[] }).__playing141.some((p) => p > t), tRestart, { timeout: 30_000 })
  readings.push(await assembly(page, 'osu-4-restart', tRestart))
  await waitTrackAtLeast(page, 1500)
  const restarted = await probe(page)
  samples['osu-4-restarted'] = restarted
  expect(restarted.inits, initsMessage('重开之后不再创建 Pixi 应用', restarted)).toBe(1)
  expect(restarted.sameCanvas).toBe(true)
  expect(restarted.canvases).toBe(1)
  await rememberGameplayCanvas(page)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
  await expectGameplayCanvasDetached(page)
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()

  // 第 5 局：同集的 taiko 难度（模式不同，同一个渲染器）；开局后暂停 → 退出。
  // 301：taiko 局前切到 taiko 模式（工具栏按钮），taiko 行随之出现。
  await revealToolbar(page)
  await page.getByTestId('toolbar-ruleset-taiko').click()
  await expect(page.getByTestId('toolbar-ruleset-taiko')).toHaveAttribute('aria-pressed', 'true')
  await expect(difficultyRow(page, TAIKO_VERSION)).toBeVisible()
  s = await start(page, TAIKO_VERSION)
  await playing(page)
  readings.push(await assembly(page, 'taiko-5', s.t0))
  await waitTrackAtLeast(page, 600)
  const taiko = await probe(page)
  samples['taiko-5'] = taiko
  expect(taiko.taiko, '第 5 局舞台是 taiko 渲染器').toBe(true)
  expect(taiko.inits, initsMessage('taiko 局也不再创建 Pixi 应用', taiko)).toBe(1)
  expect(taiko.sameCanvas).toBe(true)
  await rememberGameplayCanvas(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
  await expectGameplayCanvasDetached(page, '退出后游玩画布已移出 DOM')
  const last = await probe(page)
  samples['last'] = last
  expect(last.inits, initsMessage('退出后 Pixi 应用仍只初始化过一次', last)).toBe(1)

  if (ART) {
    fs.mkdirSync(ART, { recursive: true })
    fs.writeFileSync(path.join(ART, '141-reuse.json'), JSON.stringify({ samples, readings }, null, 1))
  }
  console.log('141 readings', JSON.stringify({ textures: Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, v.textures])), assemble: readings.map((r) => (r as { label: string; assembleMs: number }).label + ':' + (r as { assembleMs: number }).assembleMs) }))
  expect(errors).toEqual([])
})
