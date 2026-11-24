// 342：判定误差条的成对读数。mania 7K 密集合成谱，不开 tracing，`clean` 档：只在页面里记 rAF 时间戳与 rAF 回调里的 JS 耗时；另在同一个测量窗口前后各读一次 CDP `Performance.getMetrics`，相减得到主线程忙碌时间（TaskDuration）。
// 合成谱在本文件里生成（不用社区谱），分 5 段密度、每段 10 秒，走真实按键路径（keydown / keyup 发到 window，节奏跟谱面时间走），不用 autoplay。
// 变体：base（正常画面）；nem（整个误差条 `display:none`，即诊断里「隐藏误差线」的上限，每一批里当对照，用来看机器这一刻的负载）。
// 每轮写一份 JSON 到 OW_ARTIFACT_DIR（`pd-<变体>-r<轮>.json`），控制台打一行摘要。断言只有「页面不报错」，读数不断言。
import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { buildOsz17b } from './helpers/osu17b-fixtures'
import { gotoSongSelect } from './helpers/navigation'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForGameplayPlaying } from './helpers/gameplayReady'

const OUT = process.env.OW_ARTIFACT_DIR ?? path.resolve('.tmp', 'c-meter342-art')
test.use({ trace: 'off', video: 'off', screenshot: 'off', viewport: { width: 1920, height: 1080 } })

const BEAT = 60000 / 180 // 180 BPM
const LEAD = 2000
const SEC_MS = 10000
const SECTIONS = 5
type Press = { t: number; end: number; code: string }
interface Scenario {
  id: string
  text: string
  presses: Press[]
  audioMs: number
  sectionNames: string[]
  objects: number
  measuredObjects: number
}
const keyOf = (code: string) => (code === 'Space' ? ' ' : code.slice(3).toLowerCase())

/** mania 7K：五段，密度逐段加；第 E 段是长条。物件之后各留几个稀疏的，免得测量窗口结束前就进结算。 */
function mania7k(): Scenario {
  const keys = 7
  const codes = ['KeyS', 'KeyD', 'KeyF', 'Space', 'KeyJ', 'KeyK', 'KeyL']
  const colX = (c: number) => Math.floor(((c + 0.5) * 512) / keys)
  const lines: string[] = []
  const presses: Press[] = []
  const tap = (t: number, c: number) => {
    lines.push(`${colX(c)},192,${Math.round(t)},${lines.length === 0 ? 5 : 1},0,0:0:0:0:`)
    presses.push({ t, end: t + 40, code: codes[c]! })
  }
  const hold = (t: number, c: number, len: number) => {
    lines.push(`${colX(c)},192,${Math.round(t)},128,0,${Math.round(t + len)}:0:0:0:0:`)
    presses.push({ t, end: t + len, code: codes[c]! })
  }
  // 每段：[snap（每拍几行）, 每行几个键, 长条长度（0 = 单点）]
  const plan: [number, number, number][] = [
    [2, 2, 0],
    [4, 2, 0],
    [4, 4, 0],
    [4, 5, 0],
    [4, 2, BEAT * 0.75],
  ]
  let row = 0
  for (let s = 0; s < SECTIONS; s++) {
    const [snap, chord, ln] = plan[s]!
    const step = BEAT / snap
    for (let t = LEAD + s * SEC_MS; t < LEAD + (s + 1) * SEC_MS - 1; t += step, row++) {
      const start = ln > 0 ? (row * chord) % keys : (row * 3) % keys
      for (let k = 0; k < chord; k++) {
        const c = (start + k * (ln > 0 ? 1 : Math.max(1, Math.floor(keys / chord)))) % keys
        if (ln > 0) hold(t, c, Math.min(ln, (keys / chord) * step - 60))
        else tap(t, c)
      }
    }
  }
  const measured = lines.length
  const endMeasured = LEAD + SECTIONS * SEC_MS
  for (let k = 1; k <= 4; k++) lines.push(`${colX(k % keys)},192,${endMeasured + k * 1000},1,0,0:0:0:0:`)
  const last = Number(lines[lines.length - 1]!.split(',')[2])
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:synthetic mania 7K dense
TitleUnicode:synthetic
Artist:synthetic
ArtistUnicode:synthetic
Creator:synthetic
Version:7K
Tags:
BeatmapID:0
BeatmapSetID:933302

[Difficulty]
HPDrainRate:0
CircleSize:7
OverallDifficulty:8
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,${BEAT},4,1,1,100,1,0
${LEAD + SEC_MS},-100,4,1,1,100,0,1

[HitObjects]
${lines.join('\n')}
`
  return {
    id: 'mania7k',
    text,
    presses: presses.sort((a, b) => a.t - b.t),
    audioMs: last + 3000,
    sectionNames: ['A 双押 12/s', 'B 双押 24/s', 'C 四押 48/s', 'D 五押 60/s', 'E 长条 24/s'],
    objects: lines.length,
    measuredObjects: measured,
  }
}

async function startScenario(page: Page, scn: Scenario): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${scn.id}.osz`, mimeType: 'application/octet-stream', buffer: buildOsz17b(scn.text, `${scn.id}.osu`, scn.audioMs) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30000 })
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 40000 })
  await waitForGameplayPlaying(page)
}

/** 每帧一条：[rAF 时间戳, 谱面时刻, 本帧 rAF 回调 JS 合计 ms, 本帧新增判定数]。只在开始记之后才记。 */
async function installRecorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as any
    w.__pd = { on: false, frames: [] as number[][], lastTs: -1, cur: null as number[] | null, lastHits: 0, errors: [] as string[] }
    window.addEventListener('error', (e) => {
      if (!/ResizeObserver loop/.test(String(e.message))) w.__pd.errors.push(String(e.message).slice(0, 200))
    })
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb: FrameRequestCallback) =>
      raf((ts) => {
        const pd = w.__pd
        const t0 = performance.now()
        if (ts !== pd.lastTs) {
          pd.lastTs = ts
          if (pd.on) {
            const track = w.__owGameplayTrackTimeMs?.()
            const r = w.__owGameplayRuleset?.()
            const n = r?.scoreProcessor?.hitEvents?.length ?? 0
            pd.cur = [ts, typeof track === 'number' ? track : NaN, 0, Math.max(0, n - pd.lastHits)]
            pd.lastHits = n
            pd.frames.push(pd.cur)
          } else pd.cur = null
        }
        try {
          cb(ts)
        } finally {
          if (pd.cur) pd.cur[2] += performance.now() - t0
        }
      })
  })
}

/** 按谱面时刻发按键（同 `tests/zz-perfdense` 的做法：钩子只在帧上更新，帧间按墙钟外推）。 */
async function startInput(page: Page, presses: Press[]): Promise<void> {
  await page.evaluate((list) => {
    const w = window as any
    const ev = (type: string, code: string, key: string) => window.dispatchEvent(new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true }))
    let i = 0
    let lastRaw = NaN
    let lastRawAt = 0
    const held: { end: number; code: string; key: string }[] = []
    w.__pdTimer = setInterval(() => {
      const raw = w.__owGameplayTrackTimeMs?.()
      if (typeof raw !== 'number') return
      const nowP = performance.now()
      if (raw !== lastRaw) {
        lastRaw = raw
        lastRawAt = nowP
      }
      const T = raw + (nowP - lastRawAt)
      while (i < list.length && list[i]!.t < T - 60) i++
      for (let h = held.length - 1; h >= 0; h--)
        if (T >= held[h]!.end) {
          ev('keyup', held[h]!.code, held[h]!.key)
          held.splice(h, 1)
        }
      while (i < list.length && T >= list[i]!.t - 4) {
        const p = list[i++]!
        const hi = held.findIndex((x) => x.code === p.code)
        if (hi >= 0) {
          ev('keyup', p.code, p.key)
          held.splice(hi, 1)
        }
        ev('keydown', p.code, p.key)
        held.push({ end: p.end, code: p.code, key: p.key })
      }
    }, 2)
  }, presses.map((p) => ({ ...p, key: keyOf(p.code) })))
}

const q = (a: number[], p: number) => (a.length ? +[...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))]!.toFixed(2) : null)
const avg = (a: number[]) => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(3) : null)

function sectionOf(trackMs: number): number {
  if (!Number.isFinite(trackMs) || trackMs < LEAD) return -1
  const s = Math.floor((trackMs - LEAD) / SEC_MS)
  return s >= 0 && s < SECTIONS ? s : -1
}

function summarizeClean(frames: number[][], scn: Scenario) {
  // 刷新周期：相邻 rAF 间隔的 p10（同游戏内帧统计的口径）
  const iv: number[] = []
  for (let i = 1; i < frames.length; i++) iv.push(frames[i]![0]! - frames[i - 1]![0]!)
  const period = q(
    iv.filter((x) => x > 1),
    0.1,
  ) ?? 16.67
  const per = Array.from({ length: SECTIONS }, () => ({ n: 0, drop: 0, js: [] as number[], iv: [] as number[], hits: 0 }))
  const longest: { at: number; sec: number; ivMs: number; jsPrev: number }[] = []
  for (let i = 1; i < frames.length; i++) {
    const s = sectionOf(frames[i - 1]![1]!)
    const d = frames[i]![0]! - frames[i - 1]![0]!
    if (s < 0 || d > 250) continue
    const b = per[s]!
    b.n++
    b.iv.push(d)
    b.js.push(frames[i - 1]![2]!)
    b.hits += frames[i - 1]![3]!
    if (d > 1.5 * period) {
      b.drop++
      longest.push({ at: +frames[i - 1]![1]!.toFixed(0), sec: s, ivMs: +d.toFixed(1), jsPrev: +frames[i - 1]![2]!.toFixed(2) })
    }
  }
  return {
    periodMs: period,
    sections: per.map((b, s) => ({
      name: scn.sectionNames[s],
      frames: b.n,
      hitsPerSec: +(b.hits / (SEC_MS / 1000)).toFixed(1),
      droppedPct: b.n ? +((b.drop / b.n) * 100).toFixed(2) : null,
      ivP50: q(b.iv, 0.5),
      ivP99: q(b.iv, 0.99),
      ivMax: q(b.iv, 1),
      rafJsMean: avg(b.js),
      rafJsP95: q(b.js, 0.95),
      rafJsP99: q(b.js, 0.99),
      rafJsMax: q(b.js, 1),
    })),
    longIntervals: longest.sort((a, b) => b.ivMs - a.ivMs).slice(0, 30),
  }
}

async function runOne(page: Page, variant: 'base' | 'nem', round: number): Promise<void> {
  const scn = mania7k()
  fs.mkdirSync(OUT, { recursive: true })
  await installRecorder(page)
  await startScenario(page, scn)
  if (variant === 'nem') await page.addStyleTag({ content: '[data-testid^="hud-hit-error-"]{display:none!important}' })
  await startInput(page, scn.presses)
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const x = gl?.getExtension('WEBGL_debug_renderer_info')
    const r = x ? gl!.getParameter(x.UNMASKED_RENDERER_WEBGL) : null
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return r as string | null
  })
  // 等到 A 段开头前约 0.5 秒再开始记
  await page.waitForFunction((lead) => ((window as any).__owGameplayTrackTimeMs?.() ?? 0) > lead - 600, LEAD, { timeout: 30000 })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const metricsOf = async (): Promise<Record<string, number>> =>
    Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
  const m0 = await metricsOf()
  const wall0 = await page.evaluate(() => {
    const w = window as any
    w.__pd.on = true
    w.__pd.lastHits = w.__owGameplayRuleset?.()?.scoreProcessor?.hitEvents?.length ?? 0
    return performance.now()
  })
  await page.waitForFunction((end) => ((window as any).__owGameplayTrackTimeMs?.() ?? 0) > end || !document.querySelector('[data-testid="playfield-stage"]'), LEAD + SECTIONS * SEC_MS + 100, {
    timeout: SECTIONS * SEC_MS + 60000,
    polling: 500,
  })
  const { frames, errors, score, wall1 } = await page.evaluate(() => {
    const w = window as any
    w.__pd.on = false
    clearInterval(w.__pdTimer)
    const r = w.__owGameplayRuleset?.()
    const st = r?.getScoreState?.()
    return {
      frames: w.__pd.frames as number[][],
      errors: w.__pd.errors as string[],
      score: st ? { judged: st.judgedCount, total: st.totalCount, acc: st.accuracy, combo: st.combo, highest: st.highestCombo } : null,
      wall1: performance.now(),
    }
  })
  const m1 = await metricsOf()
  // 秒 → 毫秒；busy 是这一窗口里主线程任务占墙钟的比例（TaskDuration 含所有主线程任务：脚本、样式、布局、绘制提交等）。
  const busy = {
    wallMs: wall1 - wall0,
    taskMs: (m1.TaskDuration! - m0.TaskDuration!) * 1000,
    scriptMs: (m1.ScriptDuration! - m0.ScriptDuration!) * 1000,
    styleMs: (m1.RecalcStyleDuration! - m0.RecalcStyleDuration!) * 1000,
    layoutMs: (m1.LayoutDuration! - m0.LayoutDuration!) * 1000,
  }
  await cdp.detach()
  const t0 = frames.length ? frames[0]![0]! : 0
  const res = {
    scenario: scn.id,
    variant,
    round,
    renderer,
    objects: scn.objects,
    measuredObjects: scn.measuredObjects,
    score,
    errors,
    clean: summarizeClean(frames, scn),
    busy,
    raw: frames.map((f) => [+(f[0]! - t0).toFixed(2), +f[1]!.toFixed(1), +f[2]!.toFixed(2), f[3]]),
  }
  fs.writeFileSync(path.join(OUT, `pd-${scn.id}-${variant}-r${round}.json`), JSON.stringify(res))
  console.log(
    '[342-perf]',
    JSON.stringify({
      variant,
      round,
      renderer,
      score,
      errors: errors.length,
      period: res.clean.periodMs,
      busyPct: +((busy.taskMs / busy.wallMs) * 100).toFixed(2),
      busy: { scriptPct: +((busy.scriptMs / busy.wallMs) * 100).toFixed(2), stylePct: +((busy.styleMs / busy.wallMs) * 100).toFixed(2), layoutPct: +((busy.layoutMs / busy.wallMs) * 100).toFixed(2) },
      sec: res.clean.sections.map((s) => [s.droppedPct, s.rafJsMean]),
    }),
  )
  expect(errors, '页面不应报错').toEqual([])
}

// 每轮 base 与 nem 交替，同一批里各占一轮，尽量让两者碰到的负载一样。
for (let round = 0; round < 3; round++) {
  for (const variant of ['base', 'nem'] as const) {
    test(`mania 7K clean ${variant} r${round}`, async ({ page }) => {
      test.setTimeout(300_000)
      await runOne(page, variant, round)
    })
  }
}
