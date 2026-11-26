// 152：选歌页「先试听、再点开始」不再读库、不再解整份归档。
//
// 官方试听和开局是同一个 `WorkingBeatmap`（`BeatmapManager.GetWorkingBeatmap` 带缓存，`WorkingBeatmapCache.cs`）：试听用的音轨就是开局的音轨，开局不为它再读一次存储。
// 本仓 124 / F-01 之后试听只在后台线程解出音频与这一份难度；152 起它解出的文件进选歌页的单份归档缓存，开局只补解还缺的那部分（`songSelectArchiveCache.ts`）。
//
//   P  试听 → 开始：点开始到过渡屏出现的这段时间里，谱面集原始字节库（`osu-web-library`）一次都没被读。
//   D  不试听直接开始（选中的是另一集，从这一集难度面板的右键菜单点「开始」——官方 `SoloSongSelect.cs:63-95` 的 Play 项）：
//      照常读一次库、解整份归档。只记读数，是 P 的对照。
//
// 两种都分冷暖（`tools/local/README.md`「量长帧先分冷暖」）：冷 = 新浏览器里的第一次开局；暖 = 同一浏览器先在轻集上走一遍「试听 → 开始 → 返回」再量。
// 读数（点开始 → 过渡屏出现、→ 装配完成，与这段时间里读库的次数）写进 `OW_ARTIFACT_DIR`（远端 队列 跑完拉回 `<gate-dir>/<标签>-art/`）。
//
// 用 `useFlatCarousel`（每个难度单独成行）：D 要右键一行「没被选中」的难度，集合面板收起时那一行不存在。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect, useRealLoaderClock } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { clickUnlessSelected, difficultyRow, useFlatCarousel } from './helpers/songSelect43o'
import { openRowMenu } from './helpers/panelMenu293'

const ART = process.env.OW_ARTIFACT_DIR

function artifact(name: string, data: unknown): void {
  if (!ART) return
  fs.mkdirSync(ART, { recursive: true })
  fs.writeFileSync(path.join(ART, name), JSON.stringify(data, null, 1))
}

const LIGHT_SET = 1520001
const TYPICAL_SET = 1520002

/** 一份 `objects` 个圆圈的 osu! 难度（约 30 字节一行）。 */
function circlesOsu(setId: number, version: string, title: string, objects: number): string {
  const lines: string[] = []
  for (let i = 0; i < objects; i++) lines.push(`${64 + (i % 12) * 32},${96 + (i % 7) * 32},${1500 + i * 150},1,0,0:0:0:0:`)
  return buildMenuTestOsu({ setId, version, previewTimeMs: 1000, lastObjectTimeMs: 1500, title }).replace(/\[HitObjects\][\s\S]*$/, `[HitObjects]\n${lines.join('\n')}\n`)
}

/** 轻集：一份难度、10 s 的 8 kHz 正弦。暖场用，D 里也是「此刻选中的另一集」。 */
function lightOsz(): Buffer {
  return buildMenuTestOsz({ 'light.osu': circlesOsu(LIGHT_SET, 'Light', '152 Light', 20) }, toneWav(10))
}

/**
 * 常见的谱面集：音频 120 s 的 44.1 kHz 正弦（解压后约 10 MB，对照常见 mp3 条目），一份很小的难度「Tiny」（被试听、被开局的那一份），
 * 外加三份中等难度（各 2 万个物件）。开局要的是整份归档（背景、故事板、谱面自带音效都从这里取），试听只要音频与 Tiny。
 */
function typicalOsz(): Buffer {
  return buildMenuTestOsz(
    {
      'tiny.osu': circlesOsu(TYPICAL_SET, 'Tiny', '152 Typical', 40),
      'normal.osu': circlesOsu(TYPICAL_SET, 'Normal', '152 Typical', 20_000),
      'hard.osu': circlesOsu(TYPICAL_SET, 'Hard', '152 Typical', 20_001),
      'insane.osu': circlesOsu(TYPICAL_SET, 'Insane', '152 Typical', 20_002),
    },
    toneWav(120, 44100),
  )
}

/**
 * 导航前装：记下谱面集原始字节库（`src/storage/library.ts` 的 `raw`，idb-keyval 落到 `IDBObjectStore.prototype.get`）每一次读的时刻，
 * 与每一次 `HTMLMediaElement.play()` 兑现（真正开始播）的时刻——点唱机试听用 `<audio>` 元素放（`src/shell/jukebox.ts`）。
 */
function installRawReadLog(): void {
  const w = window as unknown as { __raw152: number[]; __play152: number[] }
  w.__raw152 = []
  w.__play152 = []
  const originalGet = IDBObjectStore.prototype.get
  IDBObjectStore.prototype.get = function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
    if (this.transaction.db.name === 'osu-web-library') w.__raw152.push(performance.now())
    return originalGet.call(this, key)
  }
  const originalPlay = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    const result = originalPlay.call(this)
    result.then(() => w.__play152.push(performance.now())).catch(() => undefined)
    return result
  }
}

/**
 * 试听首响：在页面里点 `version` 那一行（文字区，同 `rowBody`），记下点击时刻；等 3 s，取点击之后第一次 `play()` 兑现的时刻。
 * 含全局选中的 150 ms 防抖（官方 `SongSelect.cs:577-586`），改前改后相同。
 */
async function measurePreview(page: Page, version: string): Promise<number | null> {
  const t0 = await page.evaluate((v) => {
    const row = [...document.querySelectorAll<HTMLElement>('[data-testid="beatmap-row"]')].find((el) => el.textContent?.includes(v))
    const body = row?.querySelector<HTMLElement>('.ss-row-text')
    if (!body) throw new Error(`找不到「${v}」行`)
    const t = performance.now()
    body.click()
    return t
  }, version)
  await page.waitForTimeout(3000)
  const first = await page.evaluate((t) => (window as unknown as { __play152: number[] }).__play152.find((p) => p >= t) ?? null, t0)
  return first === null ? null : Math.round(first - t0)
}

interface StartReading {
  /** 点开始 → 过渡屏挂上（ms）。 */
  readonly toLoader: number
  /** 点开始 → 游玩屏装配完成（`data-loader-assembled="true"`，ms）。 */
  readonly toAssembled: number
  /** 点开始到过渡屏挂上这段时间里读库的次数。 */
  readonly rawReads: number
}

/**
 * 开 `version` 那一行，同一个任务里记下点击时刻；过渡屏挂上、装配完成的时刻用 MutationObserver 记（不受 Playwright 轮询间隔影响）。
 * 选中的面板再点 = 开始（钩子 `start-difficulty` 在它的文字区上）；没选中的先右键打开菜单（不改选中），在页内点菜单的「开始」，点击时刻从那一下起算。
 */
async function measureStart(page: Page, version: string): Promise<StartReading> {
  const viaMenu = (await difficultyRow(page, version).getByTestId('start-difficulty').count()) === 0
  if (viaMenu) await openRowMenu(page, version)
  const marks = await page.evaluate(
    ({ v, menu }) =>
      new Promise<{ t0: number; loader: number; assembled: number; reads: number[] }>((resolve, reject) => {
        const w = window as unknown as { __raw152: number[] }
        const row = [...document.querySelectorAll<HTMLElement>('[data-testid="beatmap-row"]')].find((el) => el.textContent?.includes(v))
        const button = menu
          ? document.querySelector<HTMLElement>('[data-testid="context-menu-item-play"]')
          : row?.querySelector<HTMLElement>('[data-testid="start-difficulty"]')
        if (!button) {
          reject(new Error(`找不到「${v}」的开始入口（${menu ? '右键菜单' : '选中面板'}）`))
          return
        }
        let loader = 0
        let t0 = 0
        const check = (): void => {
          const el = document.querySelector<HTMLElement>('[data-testid="player-loader"]')
          if (el && loader === 0) loader = performance.now()
          if (el?.dataset.loaderAssembled === 'true') {
            observer.disconnect()
            resolve({ t0, loader, assembled: performance.now(), reads: w.__raw152.filter((t) => t >= t0 && t <= loader) })
          }
        }
        const observer = new MutationObserver(check)
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-loader-assembled'] })
        setTimeout(() => {
          observer.disconnect()
          reject(new Error('30 s 内过渡屏没有装配完成'))
        }, 30_000)
        t0 = performance.now()
        button.click()
      }),
    { v: version, menu: viaMenu },
  )
  return { toLoader: Math.round(marks.loader - marks.t0), toAssembled: Math.round(marks.assembled - marks.t0), rawReads: marks.reads.length }
}

async function importSets(page: Page): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles([
    { name: 'light.osz', mimeType: 'application/octet-stream', buffer: lightOsz() },
    { name: 'typical.osz', mimeType: 'application/octet-stream', buffer: typicalOsz() },
  ])
  await useFlatCarousel(page)
  await expect(difficultyRow(page, 'Tiny')).toHaveCount(1, { timeout: 120_000 })
  await expect(difficultyRow(page, 'Light')).toHaveCount(1)
}

/** 暖场：同一浏览器先在轻集上走一遍「试听 → 开始 → 过渡屏 → 返回选歌页」（Worker、IndexedDB、过渡屏与游玩屏的代码都走过一次）。 */
async function warmUp(page: Page): Promise<void> {
  await clickUnlessSelected(difficultyRow(page, 'Light'))
  await page.waitForTimeout(2000)
  await measureStart(page, 'Light')
  await page.getByTestId('loader-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
  await expect(difficultyRow(page, 'Tiny')).toHaveCount(1, { timeout: 10_000 })
  await page.waitForTimeout(1500)
}

async function setUp(page: Page): Promise<string[]> {
  const errors = collectPageErrors(page)
  useRealLoaderClock(page) // 过渡屏照真实时长停留：装配完成之前不会自己放行进游玩
  await page.addInitScript(installRawReadLog)
  await gotoSongSelect(page)
  await importSets(page)
  return errors
}

for (const warm of [false, true]) {
  const phase = warm ? 'warm' : 'cold'
  test.describe(`152 试听后开局（${warm ? '暖' : '冷'}）`, () => {
    test(`P ${phase} 试听 → 开始：开局不读库`, async ({ page }, info) => {
      test.setTimeout(180_000)
      const errors = await setUp(page)
      if (warm) await warmUp(page)
      // 先停在轻集上（点唱机在放它），再选中 Tiny：点唱机读这一集、解出音频与 Tiny（量试听首响）；等它与详情、背景都读完。
      await clickUnlessSelected(difficultyRow(page, 'Light'))
      await page.waitForTimeout(2000)
      const previewToPlay = await measurePreview(page, 'Tiny')
      expect(previewToPlay, '选中 Tiny 之后点唱机开始放它').not.toBeNull()
      const reading = await measureStart(page, 'Tiny')
      artifact(`P-${phase}-${info.repeatEachIndex}.json`, { ...reading, previewToPlay })
      expect(reading.rawReads, `试听之后点开始，开局期间读库的次数（官方试听与开局同一个 WorkingBeatmap）：${JSON.stringify(reading)}`).toBe(0)
      expect(errors).toEqual([])
    })

    test(`D ${phase} 不试听直接开始（对照）`, async ({ page }, info) => {
      test.setTimeout(180_000)
      const errors = await setUp(page)
      if (warm) await warmUp(page)
      // 选中的是轻集（点唱机在放它），直接从 Tiny 的右键菜单点「开始」：这一集没被试听过。
      await clickUnlessSelected(difficultyRow(page, 'Light'))
      await page.waitForTimeout(3000)
      const reading = await measureStart(page, 'Tiny')
      artifact(`D-${phase}-${info.repeatEachIndex}.json`, reading)
      // 至少一次（开局读整份归档）；选中随开局落到 Tiny，详情区自己的那一次读可能也落在这段时间里。
      expect(reading.rawReads, `没试听过的集合开局要读库：${JSON.stringify(reading)}`).toBeGreaterThanOrEqual(1)
      expect(errors).toEqual([])
    })
  })
}
