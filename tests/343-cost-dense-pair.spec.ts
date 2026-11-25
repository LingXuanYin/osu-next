// 343 第 4 处：成对成本（mania 7K、taiko 密集合成谱）：命中帧主线程均值与掉帧占比，不开 tracing。
// 合成谱与采样方式取自诊断分支 `diag/c-perfdense` 的 spec（拷贝，未并入）：按键走真实的 keydown / keyup 路径，节奏跟谱面时钟走，不用 autoplay。
// 运行：同一个 spec 放在「改前」与「改后」两个提交上，两个作业同时占两个槽位（同一批次、同一负载），逐对比较。
import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { buildOsz17b } from './helpers/osu17b-fixtures'
import { gotoSongSelect } from './helpers/navigation'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForGameplayPlaying } from './helpers/gameplayReady'

test.use({ trace: 'off', video: 'off', screenshot: 'off', viewport: { width: 1920, height: 1080 } })


// ---------- 合成谱 ----------
const BEAT = 60000 / 180 // 180 BPM
const LEAD = 2000
const SEC_MS = 10000
let SECTIONS = 5 // 每个用例开头按谱面的段数改写
type Press = { t: number; end: number; code: string }
type Scenario = { id: string; text: string; presses: Press[]; audioMs: number; sectionNames: string[]; objects: number; measuredObjects: number }
const keyOf = (code: string) => (code === 'Space' ? ' ' : code.slice(3).toLowerCase())

function maniaScenario(keys: 4 | 7, pad: boolean): Scenario {
  const codes = keys === 4 ? ['KeyD', 'KeyF', 'KeyJ', 'KeyK'] : ['KeyS', 'KeyD', 'KeyF', 'Space', 'KeyJ', 'KeyK', 'KeyL']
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
  const plan: [number, number, number][] = keys === 4
    ? [[2, 1, 0], [4, 1, 0], [4, 2, 0], [4, 3, 0], [4, 1, BEAT * 0.75]]
    : [[2, 2, 0], [4, 2, 0], [4, 4, 0], [4, 5, 0], [4, 2, BEAT * 0.75]]
  let row = 0
  for (let s = 0; s < SECTIONS; s++) {
    const [snap, chord, ln] = plan[s]!
    const step = BEAT / snap
    for (let t = LEAD + s * SEC_MS; t < LEAD + (s + 1) * SEC_MS - 1; t += step, row++) {
      // 长条段：两个键一组，按列轮转，同一列下一次按下之前已经松开
      const start = ln > 0 ? (row * chord) % keys : (row * (keys === 4 ? 1 : 3)) % keys
      for (let k = 0; k < chord; k++) {
        const c = (start + k * (ln > 0 ? 1 : Math.max(1, Math.floor(keys / chord)))) % keys
        if (ln > 0) hold(t, c, Math.min(ln, (keys / chord) * step - 60))
        else tap(t, c)
      }
    }
  }
  const measured = lines.length
  const endMeasured = LEAD + SECTIONS * SEC_MS
  for (let k = 1; k <= 4; k++) lines.push(`${colX(k % keys)},192,${endMeasured + k * 1000},1,0,0:0:0:0:`) // 段后留几个稀疏物件，免得测量窗口结束前就进结算
  if (pad) for (let t = endMeasured + 6000, r = 0; lines.length < measured + 4000; t += BEAT / 4, r++) for (let k = 0; k < 2; k++) lines.push(`${colX((r + k * 3) % keys)},192,${Math.round(t)},1,0,0:0:0:0:`)
  const last = Number(lines[lines.length - 1]!.split(',')[2])
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:perfdense mania ${keys}K${pad ? ' pad' : ''}
TitleUnicode:perfdense
Artist:diag
ArtistUnicode:diag
Creator:diag
Version:${keys}K${pad ? '-pad' : ''}
Tags:
BeatmapID:0
BeatmapSetID:${keys === 4 ? 933301 : 933302}${pad ? 0 : ''}

[Difficulty]
HPDrainRate:0
CircleSize:${keys}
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
  const names = keys === 4 ? ['A 单点 6/s', 'B 单点 12/s', 'C 双押 24/s', 'D 三押 36/s', 'E 长条 12/s'] : ['A 双押 12/s', 'B 双押 24/s', 'C 四押 48/s', 'D 五押 60/s', 'E 长条 24/s']
  return { id: `mania${keys}k${pad ? '-pad' : ''}`, text, presses: presses.sort((a, b) => a.t - b.t), audioMs: last + 3000, sectionNames: names, objects: lines.length, measuredObjects: measured }
}

function taikoScenario(pad: boolean): Scenario {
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
  if (pad) for (let t = endMeasured + 6000; lines.length < measured + 2500; t += BEAT / 4) lines.push(`256,192,${Math.round(t)},1,${pattern(i++) ? 8 : 0},0:0:0:0:`)
  const last = Number(lines[lines.length - 1]!.split(',')[2]) + 2 * BEAT
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:perfdense taiko${pad ? ' pad' : ''}
TitleUnicode:perfdense
Artist:diag
ArtistUnicode:diag
Creator:diag
Version:taiko${pad ? '-pad' : ''}
Tags:
BeatmapID:0
BeatmapSetID:93330${pad ? 4 : 3}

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
  return { id: `taiko${pad ? '-pad' : ''}`, text, presses: presses.sort((a, b) => a.t - b.t), audioMs: last + 3000, sectionNames: ['A 1/2 6/s', 'B 1/4 12/s kiai', 'C 1/6 18/s kiai+大', 'D 1/8 连打 ~19/s kiai', 'E 鼓卷+1/4 kiai 半段'], objects: lines.length, measuredObjects: measured }
}

const q = (a: number[], p: number) => (a.length ? +[...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))]!.toFixed(2) : null)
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

// ---------- 成对成本：命中帧主线程均值、掉帧占比 ----------
// 命中帧：本帧里判定数增加了的 rAF 帧。命中帧主线程均值：这些帧里 rAF 回调的 JS 耗时（毫秒）的均值。
// 掉帧占比：相邻 rAF 间隔超过 1.5 个刷新周期（周期取间隔的 p10）的帧，占计入的全部帧；命中帧上的掉帧占比单列。
const CHARTS: Array<{ id: string; build: () => Scenario }> = [
  { id: 'mania7k', build: () => maniaScenario(7, false) },
  { id: 'taiko', build: () => taikoScenario(false) },
]

function costSummary(frames: number[][]) {
  const iv: number[] = []
  for (let i = 1; i < frames.length; i++) iv.push(frames[i]![0]! - frames[i - 1]![0]!)
  const period = q(iv.filter((x) => x > 1), 0.1) ?? 16.67
  let n = 0
  let drop = 0
  let hitN = 0
  let hitJs = 0
  let hitDrop = 0
  let allJs = 0
  for (let i = 1; i < frames.length; i++) {
    const t = frames[i - 1]![1]!
    if (!Number.isFinite(t) || t < LEAD || t >= LEAD + SECTIONS * SEC_MS) continue
    const d = frames[i]![0]! - frames[i - 1]![0]!
    if (d > 250) continue
    const js = frames[i - 1]![2]!
    const dropped = d > 1.5 * period
    n++
    allJs += js
    if (dropped) drop++
    if (frames[i - 1]![3]! > 0) {
      hitN++
      hitJs += js
      if (dropped) hitDrop++
    }
  }
  return {
    periodMs: period,
    frames: n,
    hitFrames: hitN,
    hitFrameJsMeanMs: hitN ? +(hitJs / hitN).toFixed(3) : null,
    allFrameJsMeanMs: n ? +(allJs / n).toFixed(3) : null,
    droppedPct: n ? +((drop / n) * 100).toFixed(2) : null,
    hitFrameDroppedPct: hitN ? +((hitDrop / hitN) * 100).toFixed(2) : null,
  }
}

const OUT_COST = process.env.OW_ARTIFACT_DIR ?? path.resolve('.tmp', 'c-style343-cost-art')

for (const chart of CHARTS) {
  test(`343 成本：${chart.id}（命中帧主线程均值、掉帧占比，成对）`, async ({ page }) => {
    test.setTimeout(480000)
    SECTIONS = 5
    const scn = chart.build()
    SECTIONS = scn.sectionNames.length
    await installRecorder(page)
    await startScenario(page, scn)
    await startInput(page, scn.presses)
    await page.waitForFunction((lead) => ((window as any).__owGameplayTrackTimeMs?.() ?? 0) > lead - 600, LEAD, { timeout: 30000 })
    await page.evaluate(() => {
      const w = window as any
      w.__pd.on = true
      w.__pd.lastHits = w.__owGameplayRuleset?.()?.scoreProcessor?.hitEvents?.length ?? 0
    })
    await page.waitForFunction(
      (end) => ((window as any).__owGameplayTrackTimeMs?.() ?? 0) > end || !document.querySelector('[data-testid="playfield-stage"]'),
      LEAD + SECTIONS * SEC_MS + 100,
      { timeout: SECTIONS * SEC_MS + 60000, polling: 500 },
    )
    const got = await page.evaluate(() => {
      const w = window as any
      w.__pd.on = false
      clearInterval(w.__pdTimer)
      const r = w.__owGameplayRuleset?.()
      const st = r?.getScoreState?.()
      return {
        frames: w.__pd.frames as number[][],
        errors: w.__pd.errors as string[],
        judged: (st?.judgedCount ?? null) as number | null,
        total: (st?.totalCount ?? null) as number | null,
      }
    })
    const summary = costSummary(got.frames)
    const reading = { chart: chart.id, sections: SECTIONS, ...summary, judged: got.judged, total: got.total, errors: got.errors.length }
    test.info().annotations.push({ type: '343-cost', description: JSON.stringify(reading) })
    console.log('[343-cost]', JSON.stringify(reading))
    fs.mkdirSync(OUT_COST, { recursive: true })
    fs.writeFileSync(path.join(OUT_COST, `343-cost-${chart.id}.json`), JSON.stringify(reading, null, 2))
    expect(got.errors, '页面不应报错').toEqual([])
    expect(summary.hitFrames, '应有命中帧（否则读数无意义）').toBeGreaterThan(0)
  })
}
