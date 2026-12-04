// 27-3：观看控制面的端到端夹具与读数（`tests/27-3-*.spec.ts` 共用）。
//
// 夹具全是合成的：谱面按模式生成，回放是播种进成绩库的（形状同 `src/scores/scoreStore.ts`，写法同 `tests/helpers/loader16b.ts` 的
// `seedReplayScore`），入口走真实的「选歌页 → 本地成绩 → 观看」。帧的动作形状与各模式 `applyInput` 的实参一致（`src/replay/types.ts`）。

import { expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect, waitRulesetPersisted } from './navigation'
import { waitForGameplayPlaying } from './gameplayReady'
import { reloadAndSelectFirst, startReplayFromRanking } from './loader16b'

export type WatchMode = 'osu' | 'taiko' | 'catch' | 'mania'

const MODE_NUMBER: Record<WatchMode, number> = { osu: 0, taiko: 1, catch: 2, mania: 3 }
/** mania 夹具固定 4K。 */
const MANIA_KEYS = 4

export interface WatchFixture {
  readonly mode: WatchMode
  readonly setId: number
  readonly label: string
  /** 物件时刻（毫秒，升序）。osu! / taiko / catch 都在 (256,192)（osu! 的 StackLeniency 为 0，不叠放，圆心不挪）；mania 按下标轮流落在 4 列。 */
  readonly objectTimes: readonly number[]
  readonly audioMs: number
  /** HP 难度，缺省 2（不想让夹具半途判负）。 */
  readonly hp?: number
}

export type FrameAction = { timeMs: number; action: unknown }

export function evenTimes(firstMs: number, spacingMs: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => firstMs + i * spacingMs)
}

function objectLine(mode: WatchMode, timeMs: number, index: number): string {
  if (mode === 'mania') return `${Math.round((512 / MANIA_KEYS) * ((index % MANIA_KEYS) + 0.5))},192,${timeMs},1,0,0:0:0:0:`
  return `256,192,${timeMs},1,0,0:0:0:0:`
}

function osuText(f: WatchFixture): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${MODE_NUMBER[f.mode]}
StackLeniency: 0

[TimingPoints]
0,500,4,1,1,100,1,0

[Metadata]
Title:27-3 watch ${f.label}
TitleUnicode:27-3 watch ${f.label}
Artist:27-3
ArtistUnicode:27-3
Creator:27-3
Version:${f.label}
Tags:
BeatmapID:0
BeatmapSetID:${f.setId}

[Difficulty]
HPDrainRate:${f.hp ?? 2}
CircleSize:${f.mode === 'mania' ? MANIA_KEYS : 5}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${f.objectTimes.map((t, i) => objectLine(f.mode, t, i)).join('\n')}
`
}

/** 静音的 16-bit 单声道 WAV（8 kHz，压缩后很小；长谱面也不会把夹具撑大）。 */
export function silentWav(durationMs: number, sampleRate = 8000): Uint8Array {
  const samples = Math.ceil((durationMs / 1000) * sampleRate)
  const bytes = new Uint8Array(44 + samples * 2)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + samples * 2, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, samples * 2, true)
  return bytes
}

export function oszOf(f: WatchFixture): Buffer {
  return Buffer.from(zipSync({ [`${f.label}.osu`]: new TextEncoder().encode(osuText(f)), 'audio.wav': silentWav(f.audioMs) }))
}

/** 在这些时刻各按一次、50 ms 后松开（mania 的列与物件同一轮转）。osu! 按在 (256,192)；catch 按冲刺键（接盘不动，物件就在它正上方）。 */
export function pressFrames(mode: WatchMode, times: readonly number[]): FrameAction[] {
  const out: FrameAction[] = []
  times.forEach((t, i) => {
    const up = t + 50
    switch (mode) {
      case 'osu':
        out.push({ timeMs: t, action: { kind: 'down', x: 256, y: 192, timeMs: t, action: 'primary' } })
        out.push({ timeMs: up, action: { kind: 'up', x: 256, y: 192, timeMs: up } })
        break
      case 'taiko':
        out.push({ timeMs: t, action: { type: 'press', action: 'centreLeft', timeMs: t } })
        out.push({ timeMs: up, action: { type: 'release', action: 'centreLeft', timeMs: up } })
        break
      case 'catch':
        out.push({ timeMs: t, action: { action: 'dash', pressed: true, timeMs: t } })
        out.push({ timeMs: up, action: { action: 'dash', pressed: false, timeMs: up } })
        break
      case 'mania':
        out.push({ timeMs: t, action: { column: i % MANIA_KEYS, action: 'press', timeMs: t } })
        out.push({ timeMs: up, action: { column: i % MANIA_KEYS, action: 'release', timeMs: up } })
        break
    }
  })
  return out
}

// ---- 追帧量测用的高密度长谱（`27-3-seek-budget.spec.ts`、`27-3d-catch-up.spec.ts` 共用）----

/** 约 5 分钟。 */
export const DENSE_DURATION_MS = 300_000
const DENSE_FIRST_MS = 1000
/** 每秒物件数。 */
const DENSITY: Record<WatchMode, number> = { osu: 5, taiko: 8, catch: 6, mania: 10 }

export function denseTimes(mode: WatchMode): number[] {
  const spacing = 1000 / DENSITY[mode]
  const out: number[] = []
  for (let t = DENSE_FIRST_MS; t <= DENSE_DURATION_MS - 2000; t += spacing) out.push(Math.round(t))
  return out
}

/** osu! 的物件位置轮转，避免叠放（叠放会挪动圆心）。 */
function osuPos(i: number): { x: number; y: number } {
  return { x: 64 + ((i * 97) % 384), y: 64 + ((i * 53) % 256) }
}

/** 回放按中每个物件；osu! 另有每 16 ms 一帧的指针移动，接近真实录制的帧密度。 */
export function denseFrames(mode: WatchMode, ts: readonly number[]): FrameAction[] {
  const out: FrameAction[] = []
  ts.forEach((t, i) => {
    const up = t + 40
    switch (mode) {
      case 'osu': {
        const p = osuPos(i)
        const next = ts[i + 1]
        out.push({ timeMs: t, action: { kind: 'down', x: p.x, y: p.y, timeMs: t, action: 'primary' } })
        out.push({ timeMs: up, action: { kind: 'up', x: p.x, y: p.y, timeMs: up } })
        if (next !== undefined) {
          const q = osuPos(i + 1)
          for (let m = up + 16; m < next; m += 16) {
            const r = (m - up) / (next - up)
            out.push({ timeMs: m, action: { kind: 'move', x: p.x + (q.x - p.x) * r, y: p.y + (q.y - p.y) * r, timeMs: m } })
          }
        }
        break
      }
      case 'taiko':
        out.push({ timeMs: t, action: { type: 'press', action: i % 2 === 0 ? 'centreLeft' : 'centreRight', timeMs: t } })
        out.push({ timeMs: up, action: { type: 'release', action: i % 2 === 0 ? 'centreLeft' : 'centreRight', timeMs: up } })
        break
      case 'catch':
        out.push({ timeMs: t, action: { action: 'dash', pressed: true, timeMs: t } })
        out.push({ timeMs: up, action: { action: 'dash', pressed: false, timeMs: up } })
        break
      case 'mania':
        out.push({ timeMs: t, action: { column: i % 4, action: 'press', timeMs: t } })
        out.push({ timeMs: up, action: { column: i % 4, action: 'release', timeMs: up } })
        break
    }
  })
  return out
}

export function denseFixture(mode: WatchMode, setId: number, ts: readonly number[]): WatchFixture {
  return { mode, setId, label: `budget-${mode}`, objectTimes: ts, audioMs: DENSE_DURATION_MS }
}

/** 本次运行 rAF 帧间隔的中位数（120 个间隔）。 */
export async function rafMedianMs(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const stamps: number[] = []
        const frame = (now: number): void => {
          stamps.push(now)
          if (stamps.length < 121) requestAnimationFrame(frame)
          else {
            const d = stamps.slice(1).map((s, i) => s - stamps[i]!).sort((a, b) => a - b)
            resolve(d[Math.floor(d.length / 2)]!)
          }
        }
        requestAnimationFrame(frame)
      }),
  )
}

export async function importWatchFixture(page: Page, f: WatchFixture): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${f.label}.osz`, mimeType: 'application/octet-stream', buffer: oszOf(f) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30000 })
}

/** 播种一条成绩与它的回放。md5、标题、模式从导入后的库元数据读。 */
export async function seedWatchReplay(page: Page, frames: readonly FrameAction[], mods: readonly string[], playedAt = Date.parse('2026-02-01T08:30:00')): Promise<void> {
  const meta = await page.evaluate(async () => {
    return new Promise<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string } | null>((resolve) => {
      const req = indexedDB.open('osu-web-library-meta')
      req.onsuccess = () => {
        const tx = req.result.transaction('meta', 'readonly')
        tx.objectStore('meta').getAll().onsuccess = (event) => {
          const sets = (event.target as IDBRequest).result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string }> }>
          resolve(sets[0]?.sets[0] ?? null)
        }
      }
      req.onerror = () => resolve(null)
    })
  })
  if (!meta) throw new Error('导入后读不到库元数据')
  await page.evaluate(
    async ({ meta, frames, mods, playedAt }) => {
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
      const record = {
        id: 'seed-27-3',
        beatmapMd5: meta.beatmapMd5,
        mode: meta.mode,
        title: meta.title,
        artist: meta.artist,
        version: meta.version,
        accuracy: 0.9,
        highestCombo: 10,
        rank: 3,
        mods: [...mods],
        totalScore: 500_000,
        playedAt,
      }
      await putKv(recordsDb, 'records', record.id, record)
      await putKv(replaysDb, 'replays', record.id, { formatVersion: 1, mode: meta.mode, mods: [...mods], frames })
    },
    { meta, frames, mods, playedAt },
  )
}

/** 导入夹具、播种回放、重载选歌页，从排行榜打开这条回放，等它进入播放。 */
export async function openWatch(page: Page, f: WatchFixture, frames: readonly FrameAction[], mods: readonly string[] = []): Promise<void> {
  await gotoSongSelect(page)
  await importWatchFixture(page, f)
  await seedWatchReplay(page, frames, mods)
  // 345：导入的模式切过去之后，刷新前等它写回设置库。期望值是夹具的模式：工具栏还没切到它时不放行，不会空等一个相等的旧值。
  await waitRulesetPersisted(page, f.mode)
  await reloadAndSelectFirst(page)
  await startReplayFromRanking(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

export const readTrackTime = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs())

export interface WatchProbe {
  userRate: number
  clockRate: number | null
  modRate: number | null
  stepFrameCount: number
  overlayVisible: boolean
  commands: { command: string; atMs: number; trackTimeMs: number }[]
  /** 27-3d：音轨与 playfield 的谱面时刻（挂着回放前跳之后 playfield 按帧去追）。 */
  trackTimeMs: number
  playfieldTimeMs: number
  /** 27-3d：追帧中每一帧的读数：主线程用时、走了几步、这一帧开始时落后多少、`performance.now()`。 */
  catchUps: { elapsedMs: number; steps: number; behindMs: number; atMs: number }[]
}

/** 27-3d：等 playfield 追上音轨（挂着回放前跳之后要多帧）。 */
export async function waitCaughtUp(page: Page, timeout = 10_000): Promise<void> {
  await expect
    .poll(
      async () => {
        const p = await readWatchProbe(page)
        return p.playfieldTimeMs === p.trackTimeMs
      },
      { timeout },
    )
    .toBe(true)
}

export const readWatchProbe = (page: Page): Promise<WatchProbe> =>
  page.evaluate(() => (window as unknown as { __owWatchProbe: () => WatchProbe }).__owWatchProbe())

export interface ScoreSnapshot {
  judgedCount: number
  combo: number
  totalScore: number
  health: number
  accuracy: number
  hasFailed: boolean
}

export const readScore = (page: Page): Promise<ScoreSnapshot> =>
  page.evaluate(() => {
    const s = (window as unknown as { __owGameplayRuleset: () => { getScoreState: () => ScoreSnapshot } }).__owGameplayRuleset().getScoreState()
    return { judgedCount: s.judgedCount, combo: s.combo, totalScore: s.totalScore, health: s.health, accuracy: s.accuracy, hasFailed: s.hasFailed }
  })

export const requestSeekHook = (page: Page, targetMs: number): Promise<void> =>
  page.evaluate((t) => (window as unknown as { __owRequestSeek: (t: number) => void }).__owRequestSeek(t), targetMs)

/**
 * 把进度条拖到最右：右缘内 1 px 处按下，移到右缘外 40 px（> `WatchProgress.svelte` 的 `CLICK_DRAG_DISTANCE_PX = 10`，一次 move 就进入拖动，
 * 指针捕获让条外的移动继续收事件），松开。`progressToTimeMs` 把 relX 钳到 1（`watchProgress.ts:38-41`），目标时刻是精确的 `lastHitMs`。
 * 官方回放里「最大前跳」的入口是进度条（`SongProgressBar.cs`）。
 */
export async function dragProgressToEnd(page: Page): Promise<void> {
  const box = await page.getByTestId('watch-progress').boundingBox()
  if (!box) throw new Error('进度条不可见')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width - 1, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width + 40, y)
  await page.mouse.up()
}

export function playState(page: Page): Promise<string | null> {
  return page.getByTestId('gameplay').getAttribute('data-play-state')
}

/** 进度条上对应谱面时刻 `timeMs` 的视口坐标（`SongProgressBar.cs:80-87` 的反算）。 */
export async function progressPointFor(page: Page, timeMs: number, firstMs: number, lastMs: number): Promise<{ x: number; y: number }> {
  const box = await page.getByTestId('watch-progress').boundingBox()
  if (!box) throw new Error('进度条不可见')
  const rel = (timeMs - firstMs) / (lastMs - firstMs)
  return { x: box.x + rel * box.width, y: box.y + box.height / 2 }
}

/** 把指针移到右缘，等回放面板展开到 290 个官方单位宽（`ReplaySettingsOverlay.cs:24-28`、`:120-128`；50a：单位 = min(宽 / 1024, 高 / 768) 个屏幕像素，与 HUD 同一个量）。 */
export async function expandWatchPanel(page: Page): Promise<void> {
  const viewport = page.viewportSize()
  if (!viewport) throw new Error('没有视口尺寸')
  await page.mouse.move(viewport.width - 4, viewport.height / 2)
  await expect(page.getByTestId('watch-controls')).toHaveAttribute('data-expanded', 'true')
  const unit = Math.min(viewport.width / 1024, viewport.height / 768)
  // 一次 evaluate 读宽度，poll 给 15 s：CI 上 1920 回放时一次协议往返要 2–5 s，`boundingBox()` 要两次往返（同 36:312，#110）。
  await expect.poll(() => page.getByTestId('watch-controls').evaluate((el) => el.getBoundingClientRect().width), { timeout: 15_000 }).toBeCloseTo(290 * unit, 0)
}

/** 经滑块的 `input` 事件设倍速（`<input type="range">` 不能 `fill`）。 */
export async function setRateSlider(page: Page, rate: number): Promise<void> {
  await page.getByTestId('watch-rate-slider').evaluate((el, v) => {
    const input = el as HTMLInputElement
    input.value = String(v)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, rate)
}

/** 在 window 上派发一次带 `repeat: true` 的按下（系统按键重复；Playwright 的 `keyboard.down` 不产生重复）。 */
export async function dispatchRepeatKeydown(page: Page, code: string, key: string, modifiers: { shiftKey?: boolean } = {}): Promise<void> {
  await page.evaluate(
    ({ code, key, shiftKey }) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code, key, repeat: true, shiftKey: shiftKey ?? false, bubbles: true, cancelable: true }))
    },
    { code, key, shiftKey: modifiers.shiftKey },
  )
}
