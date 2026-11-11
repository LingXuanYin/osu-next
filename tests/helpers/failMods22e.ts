// 22e-3 端到端（失败条件类 mod：NF / SD / PF 与 EZ 的额外命）的夹具与读数。
//
// 纪律：
//   1. 进游玩只走真实入口（首页 → 选歌 → 面板点芯片 → 开始），芯片用 `mod-chip-xx`，不改存储；
//   2. 读数读真实对象：`window.__owGameplayRuleset()` 的 `getScoreState()`（血量、是否失败、判定数、命中事件）、
//      `window.__owLiveFailProbe()`（实况失败音效的起播次数、演出开始时刻）、`[data-testid="gameplay"]` 的 `data-play-state`；
//      重开用「ruleset 实例换了」认（`requestRestart` 每次新建一台，见 `Gameplay.svelte`），不往产品里加钩子；
//   3. 期望值不从产品里 import 公式；只 import 枚举名 `HitResult`（读数的单位），判定窗的数字照官方 `OsuHitWindows` / `ManiaHitWindows` 写在用例里。
//
// 夹具全部自造、纯 ASCII，不用社区谱面。

import { zipSync } from 'fflate'
import type { Page } from '@playwright/test'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'
import { osuToCanvas, stageBox } from './visibility22h4'

export { beginPlay } from './visibility22h4'
export { MANIA_KEY_CODES } from './visibility22h4-fixtures'

// ───────────────────────────────────────────────────────────────────────────────────────────
// 夹具
// ───────────────────────────────────────────────────────────────────────────────────────────

export interface Fixture {
  readonly osz: Buffer
  readonly name: string
}

export interface Circle {
  readonly x: number
  readonly y: number
  readonly timeMs: number
}

function wavBytes(durationMs: number): Uint8Array {
  const uri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  return Uint8Array.from(Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64'))
}

function mapText(o: { mode: 0 | 3; setId: number; title: string; hp: number; od: number; cs: number; objects: readonly string[] }): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${o.mode}
StackLeniency: 0

[Metadata]
Title:${o.title}
TitleUnicode:${o.title}
Artist:22e
ArtistUnicode:22e
Creator:22e
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${o.setId}

[Difficulty]
HPDrainRate:${o.hp}
CircleSize:${o.cs}
OverallDifficulty:${o.od}
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${o.objects.join('\n')}
`
}

function pack(name: string, text: string, audioMs: number): Fixture {
  return { osz: Buffer.from(zipSync({ [`${name}.osu`]: new TextEncoder().encode(text), 'audio.wav': wavBytes(audioMs) })), name }
}

/** osu! 圆圈谱。`od` 0：GREAT 半窗 80 ms、OK 140 ms、MEH 200 ms（官方 `OsuHitWindows`）。 */
export function osuMap(o: { setId: number; title: string; hp: number; od: number; circles: readonly Circle[]; audioMs: number }): Fixture {
  const objects = o.circles.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`)
  return pack(`fixture-22e-${o.setId}`, mapText({ mode: 0, setId: o.setId, title: o.title, hp: o.hp, od: o.od, cs: 4, objects }), o.audioMs)
}

/** mania 4K 单点谱。x = 128·列 + 64。 */
export function maniaMap(o: { setId: number; title: string; hp: number; od: number; taps: readonly { column: number; timeMs: number }[]; audioMs: number }): Fixture {
  const objects = o.taps.map((t) => `${t.column * 128 + 64},192,${t.timeMs},1,0,0:0:0:0:`)
  return pack(`fixture-22e-${o.setId}`, mapText({ mode: 3, setId: o.setId, title: o.title, hp: o.hp, od: o.od, cs: 4, objects }), o.audioMs)
}

/** 一串同位置的圆（谱面 `StackLeniency: 0`，不堆叠）。一个都不点，每个都会自动 miss。 */
export function circleRow(count: number, firstMs: number, spacingMs: number): Circle[] {
  return Array.from({ length: count }, (_, i) => ({ x: 256, y: 192, timeMs: firstMs + i * spacingMs }))
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 读数
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 实况失败音效的读数（`window.__owLiveFailProbe`，见 `Gameplay.svelte`）。 */
export interface LiveFailProbe {
  soundStarts: number
  soundStops: number
  soundCalledAtMs: number | null
  sequenceStartedAtMs: number | null
  clockPlaying: number | null
  lowpassHz: number | null
}

export function liveFailProbe(page: Page): Promise<LiveFailProbe> {
  return page.evaluate(() => (window as unknown as { __owLiveFailProbe: () => LiveFailProbe }).__owLiveFailProbe())
}

export function playState(page: Page): Promise<string | null> {
  return page.evaluate(() => document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') ?? null)
}

/** 当前这一台 ruleset 的成绩快照（只取可序列化的字段）。 */
export interface RulesetReading {
  health: number
  hasFailed: boolean
  failTimeMs: number | null
  judgedCount: number
  /** 逐个命中事件：`HitResult` 的数值与相对物件的偏移（提前为负）。 */
  hits: { result: number; offsetMs: number }[]
}

export function readRuleset(page: Page): Promise<RulesetReading> {
  return page.evaluate(() => {
    type Rs = { getScoreState(): { health: number; hasFailed: boolean; failTimeMs: number | null; judgedCount: number; hitEvents: readonly { result: number; timeOffsetMs: number }[] } }
    const rs = (window as unknown as { __owGameplayRuleset?: () => Rs | null }).__owGameplayRuleset?.()
    if (!rs) throw new Error('window.__owGameplayRuleset() 读不到 ruleset')
    const s = rs.getScoreState()
    return { health: s.health, hasFailed: s.hasFailed, failTimeMs: s.failTimeMs, judgedCount: s.judgedCount, hits: s.hitEvents.map((e) => ({ result: e.result, offsetMs: e.timeOffsetMs })) }
  })
}

/** 采样器的一条记录（只在读数变化时追加，含 `data-play-state` 的每一次变化）。 */
export interface RunSample {
  /** `performance.now()`。 */
  t: number
  /** ruleset 实例的序号，从 1 起；重开换实例（`requestRestart` 新建 ruleset）。读不到为 null（加载中、已卸载）。 */
  run: number | null
  state: string | null
  health: number | null
  hasFailed: boolean | null
  judged: number | null
  /** 失败层（`fail-menu`）此刻在不在 DOM 里。 */
  failMenu: boolean
  soundStarts: number | null
  sequenceStartedAtMs: number | null
}

/**
 * 在页面里装一个采样器：每 15 ms 与每次 `data-play-state` 变化时读一次，只把变化记下来。装在游玩开始之后；`readRunSamples` 取，`stopRunSampler` 停。
 *
 * 另记「哪几台 ruleset 被产品读到过 `hasFailed` 为真」（`readFailedRuns`）：采样器第一次看到某台 ruleset 时，给它的 `getScoreState` 套一层只记录、不改返回值的包装。
 * 失败即重开（PF 的 Restart）时，产品在同一帧里读到 `hasFailed` 为真、派发重开、卸载这一局，`window.__owGameplayRuleset` 随之清掉：
 * 15 ms 的定时采样与 DOM 变化观察都未必能落进「判定提交 → 下一帧卸载」这一小段（慢机器上稳定落空），所以不能靠采样去证明「第一局失败过」。
 */
export async function installRunSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    type Rs = { getScoreState(): { health: number; hasFailed: boolean; judgedCount: number } }
    type W = {
      __owGameplayRuleset?: () => Rs | null
      __owLiveFailProbe?: () => { soundStarts: number; sequenceStartedAtMs: number | null }
      __e22Samples?: RunSample[]
      __e22FailedRuns?: Set<number>
      __e22Stop?: () => void
    }
    const w = window as unknown as W
    w.__e22Stop?.()
    const samples: RunSample[] = []
    w.__e22Samples = samples
    const failedRuns = new Set<number>()
    w.__e22FailedRuns = failedRuns
    const ids = new WeakMap<object, number>()
    let nextId = 1
    let last = ''
    const snap = (): void => {
      const rs = w.__owGameplayRuleset?.() ?? null
      let run: number | null = null
      let health: number | null = null
      let hasFailed: boolean | null = null
      let judged: number | null = null
      if (rs) {
        if (!ids.has(rs)) {
          const id = nextId++
          ids.set(rs, id)
          const original = rs.getScoreState
          rs.getScoreState = function (this: Rs) {
            const state = original.call(this)
            if (state.hasFailed) failedRuns.add(id)
            return state
          }
        }
        run = ids.get(rs)!
        const s = rs.getScoreState()
        health = s.health
        hasFailed = s.hasFailed
        judged = s.judgedCount
      }
      const probe = w.__owLiveFailProbe?.() ?? null
      const sample: RunSample = {
        t: performance.now(),
        run,
        state: document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') ?? null,
        health,
        hasFailed,
        judged,
        failMenu: document.querySelector('[data-testid="fail-menu"]') !== null,
        soundStarts: probe?.soundStarts ?? null,
        sequenceStartedAtMs: probe?.sequenceStartedAtMs ?? null,
      }
      const sig = JSON.stringify([sample.run, sample.state, sample.health, sample.hasFailed, sample.judged, sample.failMenu, sample.soundStarts, sample.sequenceStartedAtMs])
      if (sig === last) return
      last = sig
      samples.push(sample)
    }
    const timer = window.setInterval(snap, 15)
    const observer = new MutationObserver(snap)
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-play-state'] })
    w.__e22Stop = () => {
      window.clearInterval(timer)
      observer.disconnect()
    }
    snap()
  })
}

export function readRunSamples(page: Page): Promise<RunSample[]> {
  return page.evaluate(() => (window as unknown as { __e22Samples?: RunSample[] }).__e22Samples ?? [])
}

/** 采样期间被产品读到过 `hasFailed` 为真的 ruleset 序号（与 `RunSample.run` 同一套，从 1 起）。 */
export function readFailedRuns(page: Page): Promise<number[]> {
  return page.evaluate(() => [...((window as unknown as { __e22FailedRuns?: Set<number> }).__e22FailedRuns ?? [])])
}

export async function stopRunSampler(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __e22Stop?: () => void }).__e22Stop?.())
}

/** 采样序列里血量「向上跳」的次数。一个都不点的局里血量只会降，向上跳只有一种来源：EZ 额外命的回满血。 */
export function countRefills(samples: readonly RunSample[]): number {
  let n = 0
  let prev: number | null = null
  let prevRun: number | null = null
  for (const s of samples) {
    if (s.health === null || s.run === null) continue
    if (prev !== null && s.run === prevRun && s.health > prev + 0.3) n++
    prev = s.health
    prevRun = s.run
  }
  return n
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 定时输入：seek 到「物件时刻 + 偏移」再派发真实的指针 / 按键事件，读回派发那一刻的谱面时刻核对落点
// （做法同 `playCirclesPreciselyUntilTimedIn`：`__owRequestSeek` 同步、不经 rAF 调度；落点出了半窗就报错，不拿判定结果当重试条件）
// ───────────────────────────────────────────────────────────────────────────────────────────

interface TimedDispatch {
  readonly dispatchedAtMs: number
  readonly overshootMs: number
}

function assertOnTime(what: string, wantMs: number, r: TimedDispatch, maxOvershootMs: number): number {
  if (!Number.isFinite(r.dispatchedAtMs) || Math.abs(r.overshootMs) > maxOvershootMs) {
    throw new Error(`${what}：想在谱面时刻 ${wantMs} ms 派发，实际 ${r.dispatchedAtMs} ms（偏 ${r.overshootMs} ms，上限 ${maxOvershootMs} ms）。这次落点证明不了任何判定窗，不拿它算数；重跑。`)
  }
  return r.overshootMs
}

/** 在谱面时刻 `timeMs` 点一下 osu! 圆圈（`x`、`y` 是 osu!pixel）。返回落点偏差（ms）。 */
export async function clickAt(page: Page, circle: { x: number; y: number }, timeMs: number, maxOvershootMs: number): Promise<number> {
  const stage = await stageBox(page)
  const p = osuToCanvas(stage, circle.x, circle.y)
  const r = await page.evaluate(
    ({ timeMs, clientX, clientY }) => {
      const w = window as unknown as { __owRequestSeek: (t: number) => void; __owCurrentTrackTimeMs: () => number }
      const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      w.__owRequestSeek(timeMs)
      const init = { clientX, clientY, button: 0, bubbles: true, cancelable: true }
      el.dispatchEvent(new PointerEvent('pointerdown', init))
      el.dispatchEvent(new PointerEvent('pointerup', init))
      const dispatchedAtMs = w.__owCurrentTrackTimeMs()
      return { dispatchedAtMs, overshootMs: dispatchedAtMs - timeMs }
    },
    { timeMs, clientX: stage.left + p.x, clientY: stage.top + p.y },
  )
  return assertOnTime('clickAt', timeMs, r, maxOvershootMs)
}

/** 在谱面时刻 `timeMs` 按一下并松开一个键（mania）。返回落点偏差（ms）。 */
export async function pressKeyAt(page: Page, key: { code: string; key: string }, timeMs: number, maxOvershootMs: number): Promise<number> {
  const r = await page.evaluate(
    ({ timeMs, code, key }) => {
      const w = window as unknown as { __owRequestSeek: (t: number) => void; __owCurrentTrackTimeMs: () => number }
      w.__owRequestSeek(timeMs)
      const init = { key, code, bubbles: true, cancelable: true }
      window.dispatchEvent(new KeyboardEvent('keydown', init))
      window.dispatchEvent(new KeyboardEvent('keyup', init))
      const dispatchedAtMs = w.__owCurrentTrackTimeMs()
      return { dispatchedAtMs, overshootMs: dispatchedAtMs - timeMs }
    },
    { timeMs, code: key.code, key: key.key },
  )
  return assertOnTime('pressKeyAt', timeMs, r, maxOvershootMs)
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 回放（E8）：播种一条带 mod 的成绩与它的回放，再从排行榜打开
// ───────────────────────────────────────────────────────────────────────────────────────────

export type ReplayFrame = { timeMs: number; action: unknown }

/** 一次按下与松开（osu! 回放帧，形状同 `tests/27-2-replay-fail.spec.ts`）。 */
export function pressFrames(atMs: number, x: number, y: number, holdMs = 50): ReplayFrame[] {
  return [
    { timeMs: atMs, action: { kind: 'down', x, y, timeMs: atMs, action: 'primary' } },
    { timeMs: atMs + holdMs, action: { kind: 'up', x, y, timeMs: atMs + holdMs } },
  ]
}

/** 往本地成绩库写一条 osu! 成绩与它的回放（形状与 `src/scores/scoreStore.ts` 一致；md5、标题、难度名从导入后的库元数据读）。 */
export async function seedReplay(page: Page, frames: readonly ReplayFrame[], mods: readonly string[]): Promise<void> {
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
    async ({ meta, frames, mods }) => {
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
        id: 'seed-22e',
        beatmapMd5: meta.beatmapMd5,
        mode: 'osu',
        title: meta.title,
        artist: meta.artist,
        version: meta.version,
        accuracy: 0.5,
        highestCombo: 1,
        rank: -1,
        mods: [...mods],
        totalScore: 1000,
        playedAt: Date.parse('2026-02-01'),
      }
      await putKv(recordsDb, 'records', record.id, record)
      await putKv(replaysDb, 'replays', record.id, { formatVersion: 1, mode: 'osu', mods: [...mods], frames })
    },
    { meta, frames, mods },
  )
}

/** 回放失败指示器的读数（`window.__owReplayFailState`，27-2）。 */
export interface ReplayFailState {
  visible: boolean
  failTimeMs: number | null
  soundStarts: number
}

export function readReplayFail(page: Page): Promise<ReplayFailState> {
  return page.evaluate(() => (window as unknown as { __owReplayFailState: () => ReplayFailState }).__owReplayFailState())
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 面板
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 面板上芯片当前是不是选中（`.active`）。 */
export function chipActive(page: Page, acronym: string): Promise<boolean> {
  return page.getByTestId(`mod-chip-${acronym.toLowerCase()}`).evaluate((el) => el.classList.contains('active'))
}

/** 底栏的 mod 摘要（`footer-mods-summary-mods`），按空格拆成 acronym 序列。 */
export async function footerModSequence(page: Page): Promise<string[]> {
  const text = (await page.getByTestId('footer-mods-summary-mods').textContent()) ?? ''
  return text.split(/\s+/).filter(Boolean)
}
