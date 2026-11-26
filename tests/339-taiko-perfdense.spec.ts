// 339：taiko 密集谱的帧成本，成对测量用（改前、改后各跑 N 轮）。拷自诊断分支的 zz-perfdense.spec.ts，测法不变。
// 合成谱在本文件里生成，走真实按键路径；只记 rAF 时间戳与 rAF 回调里的 JS 耗时（clean 档，不开 CDP tracing）。
// 轮次（测试名里写着）：warm 一次丢弃；clean 按 OW_PERF_ROUNDS（默认 3）轮，每轮结果写进 OW_ARTIFACT_DIR（默认 .tmp/339-perf-art）。
// 只在设了 OW_339_PERF=1 时跑：它是成对测量工具，不进常规门禁。
import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { buildOsz17b } from './helpers/osu17b-fixtures'
import { gotoSongSelect } from './helpers/navigation'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForGameplayPlaying } from './helpers/gameplayReady'

const OUT = process.env.OW_ARTIFACT_DIR ?? path.resolve('.tmp', '339-perf-art')
test.use({ trace: 'off', video: 'off', screenshot: 'off', viewport: { width: 1920, height: 1080 } })

// ---------- 合成谱 ----------
const BEAT = 60000 / 180 // 180 BPM
const LEAD = 2000
const SEC_MS = 10000
let SECTIONS = 5 // 每个场景在 runOne 里按段数改写（测试在同一个 worker 里顺序跑）
type Press = { t: number; end: number; code: string }
type Scenario = { id: string; text: string; presses: Press[]; audioMs: number; sectionNames: string[]; objects: number; measuredObjects: number }
const keyOf = (code: string) => (code === 'Space' ? ' ' : code.slice(3).toLowerCase())

function taikoScenario(): Scenario {
  const lines: string[] = []
  const presses: Press[] = []
  let centre = 0, rim = 0
  const hit = (t: number, kat: boolean, big: boolean) => {
    lines.push(`256,192,${Math.round(t)},${lines.length === 0 ? 5 : 1},${(kat ? 8 : 0) | (big ? 4 : 0)},0:0:0:0:`)
    if (big) {
      for (const code of kat ? ['KeyD', 'KeyK'] : ['KeyF', 'KeyJ']) presses.push({ t, end: t + 30, code })
    } else if (kat) presses.push({ t, end: t + 30, code: rim++ % 2 ? 'KeyK' : 'KeyD' })
    else presses.push({ t, end: t + 30, code: centre++ % 2 ? 'KeyJ' : 'KeyF' })
  }
  // 鼓卷：长度换算 duration = len / (1.4 × 100) × BEAT；tick 间距 BEAT / 4，按 tick 交替敲 F / J。
  const roll = (t: number, beats: number) => {
    lines.push(`256,192,${Math.round(t)},2,0,L|456:192,1,${(beats * 140).toFixed(3)}`)
    for (let k = 0; k <= beats * 4; k++) presses.push({ t: t + (k * BEAT) / 4, end: t + (k * BEAT) / 4 + 30, code: k % 2 ? 'KeyJ' : 'KeyF' })
  }
  let i = 0
  const pattern = (n: number) => (n % 3 === 2) // 每 3 个一咔
  // A：1/2，6/s，无 kiai
  for (let t = LEAD; t < LEAD + SEC_MS - 1; t += BEAT / 2) hit(t, pattern(i++), false)
  // B：1/4，12/s，kiai
  for (let t = LEAD + SEC_MS; t < LEAD + 2 * SEC_MS - 1; t += BEAT / 4) hit(t, pattern(i++), false)
  // C：1/6，18/s，每 8 个一个大音符
  for (let t = LEAD + 2 * SEC_MS, k = 0; t < LEAD + 3 * SEC_MS - 1; t += BEAT / 6, k++) hit(t, pattern(i++), k % 8 === 0)
  // D：1/8 连打，每组 8 个接 1/4 空，平均约 19/s
  for (let t = LEAD + 3 * SEC_MS; t < LEAD + 4 * SEC_MS - 1; ) {
    for (let k = 0; k < 8 && t < LEAD + 4 * SEC_MS - 1; k++, t += BEAT / 8) hit(t, pattern(i++), false)
    t += BEAT / 4
  }
  // E：2 拍鼓卷 + 2 拍 1/4 音符交替（kiai 在 E 段一开一关）
  for (let t = LEAD + 4 * SEC_MS, k = 0; t < LEAD + 5 * SEC_MS - 4 * BEAT; k++) {
    roll(t, 2)
    t += 2 * BEAT + BEAT / 4
    for (let j = 0; j < 7; j++, t += BEAT / 4) hit(t, pattern(i++), false)
  }
  const measured = lines.length
  const endMeasured = LEAD + SECTIONS * SEC_MS
  for (let k = 1; k <= 4; k++) lines.push(`256,192,${endMeasured + k * 1000},1,0,0:0:0:0:`)
  const last = Number(lines[lines.length - 1]!.split(',')[2]) + 2 * BEAT
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:perfdense taiko
TitleUnicode:perfdense
Artist:diag
ArtistUnicode:diag
Creator:diag
Version:taiko
Tags:
BeatmapID:0
BeatmapSetID:933303

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,${BEAT},4,1,1,100,1,0
${LEAD + SEC_MS},-100,4,1,1,100,0,1
${LEAD + 4 * SEC_MS + 5000},-100,4,1,1,100,0,0

[HitObjects]
${lines.join('\n')}
`
  return { id: 'taiko', text, presses: presses.sort((a, b) => a.t - b.t), audioMs: last + 3000, sectionNames: ['A 1/2 6/s', 'B 1/4 12/s kiai', 'C 1/6 18/s kiai+大', 'D 1/8 连打 ~19/s kiai', 'E 鼓卷+1/4 kiai 半段'], objects: lines.length, measuredObjects: measured }
}

// ---------- 统计工具 ----------
const q = (a: number[], p: number) => (a.length ? +[...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))]!.toFixed(2) : null)
const avg = (a: number[]) => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(3) : null)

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

async function installRecorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as any
    // 每帧一条：[rAF 时间戳, 谱面时刻, 本帧 rAF 回调 JS 合计 ms, 本帧新增判定数]
    w.__pd = { on: false, frames: [] as number[][], lastTs: -1, cur: null as number[] | null, lastHits: 0, mut: new Map<string, number>(), errors: [] as string[] }
    window.addEventListener('error', (e) => { if (!/ResizeObserver loop/.test(String(e.message))) w.__pd.errors.push(String(e.message).slice(0, 200)) })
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

async function startInput(page: Page, presses: Press[]): Promise<void> {
  await page.evaluate((list) => {
    const w = window as any
    const ev = (type: string, code: string, key: string) => window.dispatchEvent(new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true }))
    let i = 0, lastRaw = NaN, lastRawAt = 0
    const held: { end: number; code: string; key: string }[] = []
    w.__pdTimer = setInterval(() => {
      const raw = w.__owGameplayTrackTimeMs?.()
      if (typeof raw !== 'number') return
      const nowP = performance.now()
      if (raw !== lastRaw) { lastRaw = raw; lastRawAt = nowP }
      const T = raw + (nowP - lastRawAt) // 钩子只在帧上更新：帧间按墙钟外推
      while (i < list.length && list[i]!.t < T - 60) i++
      for (let h = held.length - 1; h >= 0; h--) if (T >= held[h]!.end) { ev('keyup', held[h]!.code, held[h]!.key); held.splice(h, 1) }
      while (i < list.length && T >= list[i]!.t - 4) {
        const p = list[i++]!
        const hi = held.findIndex((x) => x.code === p.code)
        if (hi >= 0) { ev('keyup', p.code, p.key); held.splice(hi, 1) }
        ev('keydown', p.code, p.key)
        held.push({ end: p.end, code: p.code, key: p.key })
      }
    }, 2)
  }, presses.map((p) => ({ ...p, key: keyOf(p.code) })))
}

function sectionOf(trackMs: number): number {
  if (!Number.isFinite(trackMs) || trackMs < LEAD) return -1
  const s = Math.floor((trackMs - LEAD) / SEC_MS)
  return s >= 0 && s < SECTIONS ? s : -1
}

function summarizeClean(frames: number[][], scn: Scenario) {
  // 刷新周期：相邻 rAF 间隔的 p10（同游戏内帧统计的口径）
  const iv: number[] = []
  for (let i = 1; i < frames.length; i++) iv.push(frames[i]![0]! - frames[i - 1]![0]!)
  const period = q(iv.filter((x) => x > 1), 0.1) ?? 16.67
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
    if (d > 1.5 * period) { b.drop++; longest.push({ at: +frames[i - 1]![1]!.toFixed(0), sec: s, ivMs: +d.toFixed(1), jsPrev: +frames[i - 1]![2]!.toFixed(2) }) }
  }
  return {
    periodMs: period,
    sections: per.map((b, s) => ({ name: scn.sectionNames[s], frames: b.n, hitsPerSec: +(b.hits / (SEC_MS / 1000)).toFixed(1), droppedPct: b.n ? +((b.drop / b.n) * 100).toFixed(2) : null, ivP50: q(b.iv, 0.5), ivP99: q(b.iv, 0.99), ivMax: q(b.iv, 1), rafJsMean: avg(b.js), rafJsP95: q(b.js, 0.95), rafJsP99: q(b.js, 0.99), rafJsMax: q(b.js, 1) })),
    longIntervals: longest.sort((a, b) => b.ivMs - a.ivMs).slice(0, 30),
  }
}

// ---------- 一轮 ----------
// kind：clean 记 rAF 时间戳与回调耗时；warm 同一流程，结果照写，只用来预热。
async function runOne(page: Page, kind: 'clean' | 'warm', round: number) {
  SECTIONS = 5
  const scn = taikoScenario()
  SECTIONS = scn.sectionNames.length
  fs.mkdirSync(OUT, { recursive: true })
  await installRecorder(page)
  await startScenario(page, scn)
  await startInput(page, scn.presses)
  const canvases = await page.evaluate(() => [...document.querySelectorAll('canvas')].map((c) => { const r = c.getBoundingClientRect(); let el: Element | null = c, id = ''; for (let d = 0; el && d < 8 && !id; d++, el = el.parentElement) id = el.getAttribute('data-testid') ?? ''; return `${id || c.className || '?'} ${Math.round(r.width)}x${Math.round(r.height)} ${getComputedStyle(c).visibility}` }))
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const x = gl?.getExtension('WEBGL_debug_renderer_info')
    const r = x ? gl!.getParameter(x.UNMASKED_RENDERER_WEBGL) : null
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return r as string | null
  })
  // 等到 A 段开头前约 0.5 秒再开始记（LEAD = 2000）
  await page.waitForFunction((lead) => ((window as any).__owGameplayTrackTimeMs?.() ?? 0) > lead - 600, LEAD, { timeout: 30000 })
  await page.evaluate(() => {
    const w = window as any
    w.__pd.on = true
    w.__pd.lastHits = w.__owGameplayRuleset?.()?.scoreProcessor?.hitEvents?.length ?? 0
  })
  await page.waitForFunction((end) => ((window as any).__owGameplayTrackTimeMs?.() ?? 0) > end || !document.querySelector('[data-testid="playfield-stage"]'), LEAD + SECTIONS * SEC_MS + 100, { timeout: SECTIONS * SEC_MS + 60000, polling: 500 })
  const { frames, errors, score } = await page.evaluate(() => {
    const w = window as any
    w.__pd.on = false
    clearInterval(w.__pdTimer)
    const r = w.__owGameplayRuleset?.()
    const st = r?.getScoreState?.()
    return { frames: w.__pd.frames as number[][], errors: w.__pd.errors as string[], score: st ? { judged: st.judgedCount, total: st.totalCount, acc: st.accuracy, combo: st.combo, highest: st.highestCombo } : null }
  })
  const t0 = frames.length ? frames[0]![0]! : 0
  const res = { scenario: scn.id, kind, variant: 'base', round, canvases, renderer, objects: scn.objects, measuredObjects: scn.measuredObjects, score, errors, clean: summarizeClean(frames, scn), raw: { raf: frames.map((f) => [+(f[0]! - t0).toFixed(2), +f[1]!.toFixed(1), +f[2]!.toFixed(2), f[3]]) } }
  fs.writeFileSync(path.join(OUT, `pd-${scn.id}-${kind}-base-r${round}.json`), JSON.stringify(res))
  console.log('[pd]', JSON.stringify({ scnId: scn.id, kind, round, renderer, score, errors: errors.length, period: res.clean.periodMs, sec: res.clean.sections.map((s) => [s.droppedPct, s.rafJsMean]) }))
  expect(errors, '页面不应报错').toEqual([])
}

// ---------- 测试清单（339：taiko 密集谱，clean 档）----------
// 成对测量：同一份谱、同一份测法，在改前与改后两个提交上各跑 N 轮（OW_PERF_ROUNDS，默认 3）；warm 一次丢弃。
const PERF_ROUNDS = Number(process.env.OW_PERF_ROUNDS ?? 3)
test.describe('taiko', () => {
  test.skip(process.env.OW_339_PERF !== '1', '成对测量工具，设 OW_339_PERF=1 才跑')
  test('taiko warm', async ({ page }) => { test.setTimeout(240000); await runOne(page, 'warm', 0) })
  for (let r = 0; r < PERF_ROUNDS; r++) test(`taiko clean base r${r}`, async ({ page }) => { test.setTimeout(240000); await runOne(page, 'clean', r) })
})
