// 25e 号票（回放 / 自动游玩 / 真实输入的按键反馈同一入口）端到端 spec 的共用夹具与页面侧 helper。
//
// 产品里没有 autoplay 入口（D126 → 22g），所以「注入的动作」用播种进成绩库的回放给：回放与 autoplay 走同一条路（`ReplayPlayer` →
// `originalApplyInput` → ruleset 的输入通知），autoplay 的帧只是生成器替你写好的回放帧（生成器本身由 `src/replay/autoplay/*.test.mts` 覆盖）。
// 纪律同 39j / 18e：预期值手写（谱面 / 帧里的时刻与动作、官方的 40 ms + 750 ms 曲线），不 import 产品里的计算函数。夹具全是脚本生成的。

import { expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './navigation'
import { installTrackTimeCapture } from './trackTime'
import { collectPageErrors } from './pageErrors'
import { waitForGameplayPlaying } from './gameplayReady'
import { reloadAndSelectFirst, startReplayFromRanking } from './loader16b'
import { buildOsz } from './visibility22h'
import { closeSongSelectMods, openSongSelectMods } from './songSelect43d'
import { parkPointerOffLoaderColumn } from './loaderPointer'

// ---------------------------------------------------------------------------------------------------------------------------------
// 谱面
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * 一份自造的单难度谱面（`mode` 0 osu、1 taiko、2 catch、3 mania）。`objects` 是 `[HitObjects]` 的行。HP 0：全部漏接也不会失败；红线缺省 120 BPM（拍长 500 ms、4/4，一小节 2000 ms）。OD 缺省 5。
 *
 * `beatLengthMs`（79）：红线的拍长，缺省 500，缺省时输出与加这个参数之前逐字节相同。拍长同时决定小节线的间隔（官方 `BarLineGenerator.cs:51` 每小节一条，小节长 = 拍长 × 拍号 4）：
 * 要让一段取样时段里没有小节线进入舞台的 spec（20j 键区像素对照）把它调大，把小节线挪到取样时段之外。
 */
export function mapOsz25e(spec: { mode: 0 | 1 | 2 | 3; setId: number; objects: readonly string[]; audioMs: number; cs?: number; od?: number; beatLengthMs?: number }): Buffer {
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${spec.mode}

[Metadata]
Title:25e Fixture ${spec.setId}
TitleUnicode:25e Fixture ${spec.setId}
Artist:25e
ArtistUnicode:25e
Creator:25e
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${spec.setId}

[Difficulty]
HPDrainRate:0
CircleSize:${spec.cs ?? 4}
OverallDifficulty:${spec.od ?? 5}
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,${spec.beatLengthMs ?? 500},4,1,0,100,1,0

[HitObjects]
${spec.objects.join('\n')}
`
  return buildOsz(`fixture-25e-${spec.setId}`, text, spec.audioMs)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 回放播种与进入
// ---------------------------------------------------------------------------------------------------------------------------------

export type ReplayFrame25e = { timeMs: number; action: unknown }

/** 往本地成绩库写一条成绩与它的回放（形状同 `tests/helpers/failMods22e.ts` 的 `seedReplay`，但模式可选）。前置：谱面已导入。 */
export async function seedReplay25e(page: Page, mode: 'osu' | 'taiko' | 'catch' | 'mania', frames: readonly ReplayFrame25e[], mods: readonly string[] = []): Promise<void> {
  const meta = await page.evaluate(async () => {
    return new Promise<{ title: string; artist: string; version: string; beatmapMd5: string } | null>((resolve) => {
      const req = indexedDB.open('osu-web-library-meta')
      req.onsuccess = () => {
        const tx = req.result.transaction('meta', 'readonly')
        tx.objectStore('meta').getAll().onsuccess = (event) => {
          const sets = (event.target as IDBRequest).result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string }> }>
          resolve(sets[0]?.sets[0] ?? null)
        }
      }
      req.onerror = () => resolve(null)
    })
  })
  if (!meta) throw new Error('导入后读不到库元数据')
  await page.evaluate(
    async ({ meta, mode, frames, mods }) => {
      function openWithStore(dbName: string, storeName: string): Promise<IDBDatabase> {
        return new Promise((resolve, reject) => {
          const req = indexedDB.open(dbName, 1)
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName)
          }
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      }
      function putKv(db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> {
        return new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      }
      const recordsDb = await openWithStore('osu-web-scores', 'records')
      const replaysDb = await openWithStore('osu-web-scores-replays', 'replays')
      const record = { id: 'seed-25e', beatmapMd5: meta.beatmapMd5, mode, title: meta.title, artist: meta.artist, version: meta.version, accuracy: 0.5, highestCombo: 1, rank: 3, mods: [...mods], totalScore: 1000, playedAt: Date.parse('2026-02-01') }
      await putKv(recordsDb, 'records', record.id, record)
      await putKv(replaysDb, 'replays', record.id, { formatVersion: 1, mode, mods: [...mods], frames })
    },
    { meta, mode, frames, mods },
  )
}

/** 选歌页 → 打开设置 → 勾「按键计数器」→ 关设置（设置存在 localStorage，之后刷新仍在）。 */
export async function enableKeyCounter(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-key-counter-toggle').check()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
}

/** 导入谱面并等到它可开始（唯一一首被自动选中）。 */
export async function importMap25e(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-25e.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
}

/** 新页面 → 开按键计数器 → 导入谱面 → 播种回放 → 从排行榜进入回放，等到游玩态。 */
export async function startSeededReplay(page: Page, spec: { osz: Buffer; mode: 'osu' | 'taiko' | 'catch' | 'mania'; frames: readonly ReplayFrame25e[]; mods?: readonly string[] }): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await enableKeyCounter(page)
  await importMap25e(page, spec.osz)
  await seedReplay25e(page, spec.mode, spec.frames, spec.mods ?? [])
  await reloadAndSelectFirst(page)
  await startReplayFromRanking(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(300) // `ResizeObserver` 追加纠正画布尺寸是异步的
}

/** 新页面 → 开按键计数器 → 导入谱面 →（可选）选 mod → 开局，等到游玩态。 */
export async function startLive25e(page: Page, spec: { osz: Buffer; mods?: readonly string[] }): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await enableKeyCounter(page)
  await importMap25e(page, spec.osz)
  for (const acronym of spec.mods ?? []) {
    await openSongSelectMods(page)
    await page.getByTestId(`mod-chip-${acronym.toLowerCase()}`).click()
    await closeSongSelectMods(page)
    const summary = await page.getByTestId('footer-mods-summary-mods').textContent()
    expect((summary ?? '').split(/\s+/).includes(acronym), `页脚摘要应含 ${acronym}，实际「${summary}」`).toBe(true)
  }
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(300)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 页面侧读数：每个 rAF 一条（谱面时刻、鼓面四象限 alpha、旧版鼓面按键 alpha、mania 各列按下态、catch 残影条数、按键计数器各行）
// ---------------------------------------------------------------------------------------------------------------------------------

export type Quadrants25e = { rimLeft: number; centreLeft: number; centreRight: number; rimRight: number }

export interface Sample25e {
  /** 渲染器本帧收到的谱面时刻（`__owVisibility().trackTimeMs`）。 */
  readonly track: number
  readonly drum: Quadrants25e | null
  /** 旧版鼓面各按键的 alpha（没导入旧版皮肤为 null）。 */
  readonly legacy: Record<string, number> | null
  /** mania：每列键位区本帧画的是不是按下态。 */
  readonly pressed: boolean[] | null
  /** catch：存活的残影条数。 */
  readonly trails: number | null
  /** 按键计数器各行（`data-action` → 数字）；没开计数器时为空对象。 */
  readonly counts: Record<string, number>
}

type TraceWindow = { __ow25eTrace?: Sample25e[]; __ow25eTraceOn?: boolean }

export async function startTrace25e(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as TraceWindow & {
      __owVisibility?: () => { trackTimeMs: number; drum?: { alpha: Quadrants25e; legacy?: { keys: Record<string, { alpha: number }> } | null } } | null
      __owManiaColumns?: () => readonly { keyPressed: boolean }[]
      __owCatchTrails?: () => readonly unknown[]
    }
    w.__ow25eTrace = []
    w.__ow25eTraceOn = true
    const tick = (): void => {
      if (!w.__ow25eTraceOn) return
      const vis = w.__owVisibility?.()
      if (vis) {
        const counts: Record<string, number> = {}
        for (const row of document.querySelectorAll('[data-testid="key-counter-row"]')) counts[row.getAttribute('data-action') ?? ''] = Number(row.querySelector('.count')?.textContent ?? 'NaN')
        const legacyKeys = vis.drum?.legacy?.keys ?? null
        w.__ow25eTrace!.push({
          track: vis.trackTimeMs,
          drum: vis.drum ? { ...vis.drum.alpha } : null,
          legacy: legacyKeys ? Object.fromEntries(Object.entries(legacyKeys).map(([k, v]) => [k, v.alpha])) : null,
          pressed: w.__owManiaColumns ? w.__owManiaColumns().map((c) => c.keyPressed) : null,
          trails: w.__owCatchTrails ? w.__owCatchTrails().length : null,
          counts,
        })
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

export async function stopTrace25e(page: Page): Promise<Sample25e[]> {
  return page.evaluate(() => {
    const w = window as unknown as TraceWindow
    w.__ow25eTraceOn = false
    return w.__ow25eTrace ?? []
  })
}

/** 谱面时刻 ≥ `ms`（rAF 轮询，读 `__owVisibility().trackTimeMs`）。 */
export async function waitTrack25e(page: Page, ms: number, timeout = 60_000): Promise<void> {
  await page.waitForFunction((t) => ((window as unknown as { __owVisibility?: () => { trackTimeMs: number } | null }).__owVisibility?.()?.trackTimeMs ?? -1) >= t, ms, { polling: 'raf', timeout })
}

/** 当前按键计数器各行（`data-action` → 数字）。 */
export async function readCounts25e(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const counts: Record<string, number> = {}
    for (const row of document.querySelectorAll('[data-testid="key-counter-row"]')) counts[row.getAttribute('data-action') ?? ''] = Number(row.querySelector('.count')?.textContent ?? 'NaN')
    return counts
  })
}

export function samplesBetween(samples: readonly Sample25e[], fromMs: number, toMs: number): Sample25e[] {
  return samples.filter((s) => s.track >= fromMs && s.track <= toMs)
}

export { collectPageErrors }
