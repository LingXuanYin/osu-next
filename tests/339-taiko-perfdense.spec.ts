// 339：taiko 密集谱的帧成本，成对测量用（改前、改后各跑 N 轮）。拷自诊断分支 diag/c-perfdense 的 zz-perfdense.spec.ts，测法不变：
// 合成谱在本文件里生成，走真实按键路径；clean 档不开 CDP tracing，只记 rAF 时间戳与回调 JS 耗时。trace / prof 与其他场景的注册保留在文件里，本段的清单不跑它们。
// 轮次种类（测试名里写着）：
//   clean   不开 CDP tracing，只在页面里记 rAF 时间戳与 rAF 回调里的 JS 耗时（长帧、掉帧占比用这一档）；
//   trace   开轻量 tracing（devtools.timeline + toplevel，不带调用栈），量主线程每帧任务与各切片 self time，并列出长帧期间的任务（归因用）；
//   prof    tracing 带调用栈 + CPU 采样，函数级排名（单独一轮，读数偏高，只看占比）。
// 变体（上限实验）：base；nem 隐藏误差线；nohud 隐藏整个 HUD；nobg 隐藏背后的选歌页；nohover 打桩 getAnimations / elementFromPoint。
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { test, expect, type Page, type Browser } from '@playwright/test'
import { buildOsz17b } from './helpers/osu17b-fixtures'
import { gotoSongSelect } from './helpers/navigation'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForGameplayPlaying } from './helpers/gameplayReady'

const req = createRequire(import.meta.url)
const { SourceMapConsumer } = req('source-map-js') as { SourceMapConsumer: new (m: unknown) => { originalPositionFor(p: { line: number; column: number }): { source: string | null; line: number | null; name: string | null } } }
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

// 普通密度（问题 2）：8 段 × 10 秒，约 7 下/秒。mania 4K：1/2 单点，每 4 拍一组 1/4 三连；taiko：同样节奏。
function normalScenario(mode: 'mania' | 'taiko'): Scenario {
  const N = 8
  const lines: string[] = []
  const presses: Press[] = []
  const codes4 = ['KeyD', 'KeyF', 'KeyJ', 'KeyK']
  let i = 0
  const add = (t: number) => {
    if (mode === 'mania') {
      const c = [0, 2, 1, 3][i % 4]!
      lines.push(`${Math.floor(((c + 0.5) * 512) / 4)},192,${Math.round(t)},${i === 0 ? 5 : 1},0,0:0:0:0:`)
      presses.push({ t, end: t + 40, code: codes4[c]! })
    } else {
      const kat = i % 3 === 2
      lines.push(`256,192,${Math.round(t)},${i === 0 ? 5 : 1},${kat ? 8 : 0},0:0:0:0:`)
      presses.push({ t, end: t + 30, code: kat ? (i % 2 ? 'KeyK' : 'KeyD') : i % 2 ? 'KeyJ' : 'KeyF' })
    }
    i++
  }
  for (let t = LEAD, beat = 0; t < LEAD + N * SEC_MS - BEAT; beat++, t += BEAT) {
    if (beat % 4 === 3) for (let k = 0; k < 3; k++) add(t + (k * BEAT) / 4)
    else { add(t); add(t + BEAT / 2) }
  }
  const measured = lines.length
  for (let k = 1; k <= 4; k++) lines.push(mode === 'mania' ? `64,192,${LEAD + N * SEC_MS + k * 1000},1,0,0:0:0:0:` : `256,192,${LEAD + N * SEC_MS + k * 1000},1,0,0:0:0:0:`)
  const last = LEAD + N * SEC_MS + 4000
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${mode === 'mania' ? 3 : 1}

[Metadata]
Title:perfdense normal ${mode}
TitleUnicode:perfdense
Artist:diag
ArtistUnicode:diag
Creator:diag
Version:normal
Tags:
BeatmapID:0
BeatmapSetID:${mode === 'mania' ? 933305 : 933306}

[Difficulty]
HPDrainRate:0
CircleSize:${mode === 'mania' ? 4 : 5}
OverallDifficulty:7
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,${BEAT},4,1,1,100,1,0
${LEAD + 4 * SEC_MS},-100,4,1,1,100,0,1

[HitObjects]
${lines.join('\n')}
`
  return { id: `${mode}-normal`, text, presses: presses.sort((a, b) => a.t - b.t), audioMs: last + 3000, sectionNames: Array.from({ length: N }, (_, k) => `N${k + 1}${k >= 4 ? ' kiai' : ''}`), objects: lines.length, measuredObjects: measured }
}

// 长串鼓卷：每条 16 拍（约 5.3 秒），间隔 1 拍；A、B 无 kiai，C–E kiai。按 tick（1/4）交替敲 F / J。
function taikoRollScenario(): Scenario {
  const lines: string[] = []
  const presses: Press[] = []
  for (let t = LEAD; t < LEAD + 5 * SEC_MS - 17 * BEAT; t += 17 * BEAT) {
    lines.push(`256,192,${Math.round(t)},${lines.length === 0 ? 6 : 2},0,L|456:192,1,${(16 * 140).toFixed(3)}`)
    for (let k = 0; k <= 16 * 4; k++) presses.push({ t: t + (k * BEAT) / 4, end: t + (k * BEAT) / 4 + 30, code: k % 2 ? 'KeyJ' : 'KeyF' })
  }
  const measured = lines.length
  for (let k = 1; k <= 4; k++) lines.push(`256,192,${LEAD + 5 * SEC_MS + k * 1000},1,0,0:0:0:0:`)
  const last = LEAD + 5 * SEC_MS + 4000
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:perfdense taiko roll
TitleUnicode:perfdense
Artist:diag
ArtistUnicode:diag
Creator:diag
Version:roll
Tags:
BeatmapID:0
BeatmapSetID:933307

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,${BEAT},4,1,1,100,1,0
${LEAD + 2 * SEC_MS},-100,4,1,1,100,0,1

[HitObjects]
${lines.join('\n')}
`
  return { id: 'taiko-roll', text, presses, audioMs: last + 3000, sectionNames: ['A 鼓卷', 'B 鼓卷', 'C 鼓卷 kiai', 'D 鼓卷 kiai', 'E 鼓卷 kiai'], objects: lines.length, measuredObjects: measured }
}

const SCENARIOS: Record<string, () => Scenario> = {
  'mania-normal': () => normalScenario('mania'),
  'taiko-normal': () => normalScenario('taiko'),
  'taiko-roll': () => taikoRollScenario(),
  mania4k: () => maniaScenario(4, false),
  mania7k: () => maniaScenario(7, false),
  'mania7k-pad': () => maniaScenario(7, true),
  taiko: () => taikoScenario(false),
  'taiko-pad': () => taikoScenario(true),
}

const ABLATE_CSS: Record<string, string> = {
  nem: '[data-testid^="hud-hit-error-"]{display:none!important}',
  nohud: '[data-testid="hud-root"]{display:none!important}',
  nobg: '[data-testid="song-select"]{display:none!important}',
  // 误差线保留，只去掉加法混合 / 只去掉 CSS 动画（线静止在 0.6 不透明度，仍按原时长增删）
  nemblend: '[data-testid="hit-error-line"]{mix-blend-mode:normal!important}',
  nemanim: '[data-testid="hit-error-line"]{animation:none!important;opacity:.6!important}',
}

// ---------- 统计工具 ----------
const q = (a: number[], p: number) => (a.length ? +[...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))]!.toFixed(2) : null)
const avg = (a: number[]) => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(3) : null)
type Ev = { name: string; ph: string; ts: number; dur?: number; pid: number; tid: number; args?: Record<string, any>; cat?: string }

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
    // 记下页面建的 MutationObserver（游玩中只有 hoverWatch 一个在观察整页），供 nohw 变体整段摘掉
    const MO = window.MutationObserver
    w.__pdMOs = [] as MutationObserver[]
    window.MutationObserver = class extends MO { constructor(cb: MutationCallback) { super(cb); w.__pdMOs.push(this) } } as any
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

async function applyVariant(page: Page, variant: string): Promise<number | null> {
  let matched: number | null = null
  if (ABLATE_CSS[variant]) {
    await page.addStyleTag({ content: ABLATE_CSS[variant]! })
    matched = await page.evaluate((css) => document.querySelectorAll(css.slice(0, css.indexOf('{'))).length, ABLATE_CSS[variant]!)
  }
  if (variant === 'nohover') {
    await page.evaluate(() => {
      Document.prototype.getAnimations = function () { return [] }
      Document.prototype.elementFromPoint = function () { return null }
      Document.prototype.elementsFromPoint = function () { return [] }
    })
    matched = 1
  }
  if (STUBS[variant]) matched = await page.evaluate(STUBS[variant]!)
  return matched
}

// JS 打桩（上限实验，经测试钩子打到运行中的对象上；不改 src）。返回值 = 打上的个数，0 表示没打上。
const STUBS: Record<string, () => number> = {
  // 不放打击音：游玩开始之后新建的 AudioBufferSourceNode 都不 start（音乐的源已经在跑）
  // 游玩中整段不做悬停检测（F4 的上限）：断开所有 MutationObserver、以后也不再挂，getAnimations / elementFromPoint 打桩
  nohw: () => { const w = window as any; for (const o of w.__pdMOs) o.disconnect(); MutationObserver.prototype.observe = function () {}; Document.prototype.getAnimations = function () { return [] }; Document.prototype.elementFromPoint = function () { return null }; return w.__pdMOs.length },
  nemhw: () => { const w = window as any; for (const o of w.__pdMOs) o.disconnect(); MutationObserver.prototype.observe = function () {}; Document.prototype.getAnimations = function () { return [] }; Document.prototype.elementFromPoint = function () { return null }; const st = document.createElement('style'); st.textContent = '[data-testid^="hud-hit-error-"]{display:none!important}'; document.head.appendChild(st); return w.__pdMOs.length },
  nohs: () => { AudioBufferSourceNode.prototype.start = function () {}; return 1 },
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

// ---------- trace 归因 ----------
const TRACKED = new Set(['FireAnimationFrame', 'UpdateLayoutTree', 'Layout', 'PrePaint', 'Paint', 'Layerize', 'Commit', 'MinorGC', 'MajorGC', 'V8.GC_SCAVENGER', 'HitTest', 'IntersectionObserverController::computeIntersections', 'FunctionCall', 'TimerFire', 'EventDispatch', 'RunMicrotasks', 'v8.run', 'ParseHTML', 'ResourceReceivedData', 'FireIdleCallback', 'HandlePostMessage', 'RasterTask'])

function bucketOf(source: string | null, fn: string, url: string): string {
  if (fn === '(garbage collector)') return 'GC（采样）'
  if (fn === '(program)') return '浏览器原生（program）'
  if (fn === '(idle)') return '空闲'
  if (!source) return url ? '未映射 JS' : `原生：${fn || 'anonymous'}`
  const s = source.replace(/\\/g, '/')
  const nm = s.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\/(.*)/)
  if (nm) {
    if (nm[1] === 'pixi.js') {
      const sub = nm[2]!
      if (/batcher|Batch/.test(sub)) return 'Pixi：合批'
      if (/geometry|Geometry|buffer|Buffer/.test(sub)) return 'Pixi：几何与缓冲'
      if (/graphics/i.test(sub)) return 'Pixi：Graphics'
      if (/text|Text/.test(sub)) return 'Pixi：文字'
      if (/scene\/container|Container|transform|Matrix|matrix|bounds/i.test(sub)) return 'Pixi：场景树与变换'
      if (/filters?\//.test(sub)) return 'Pixi：滤镜 / 离屏'
      return 'Pixi：其他'
    }
    return nm[1] === 'svelte' ? 'Svelte 运行时' : `库：${nm[1]}`
  }
  const f = s.replace(/^.*?\bsrc\//, 'src/')
  if (/hoverWatch/.test(f)) return 'hoverWatch'
  if (/shell\//.test(f)) return 'shell（光标、三角形等）'
  if (/hitErrorMeter/i.test(f)) return 'HUD：误差线'
  if (/screens\/hud\//.test(f)) return 'HUD：其他'
  if (/modes\/mania\/(Mania(Playfield|Argon|Legacy)|argon|legacy|columns|judgementDisplay|scroll|holdNote|maniaHit|beatSnap|barLines|skinTexture|maniaColumnTex)/.test(f)) return 'mania 绘制'
  if (/modes\/mania\//.test(f)) return 'mania 判定与其他'
  if (/modes\/taiko\/(Taiko(Playfield)|legacy|argon|skinTexture|taikoPreempt|drum|kiai|beatSync)/i.test(f)) return 'taiko 绘制'
  if (/modes\/taiko\//.test(f)) return 'taiko 判定与其他'
  if (/scoring\//.test(f)) return '判定与计分（scoring）'
  if (/^src\/audio\//.test(f)) return '音频'
  if (/engine\//.test(f)) return '引擎（时钟 / 输入 / Pixi 宿主）'
  if (/screens\/Gameplay/.test(f)) return 'Gameplay 主循环'
  if (/perf\//.test(f)) return '帧统计'
  return f
}

async function analyzeTrace(page: Page, buf: Buffer, syncPerf: number, rafFrames: number[][], profile: any, scn: Scenario) {
  const trace = JSON.parse(buf.toString('utf8')) as { traceEvents: Ev[] }
  const evs = trace.traceEvents
  const threadName = new Map<string, string>()
  for (const e of evs) if (e.ph === 'M' && e.name === 'thread_name') threadName.set(`${e.pid}:${e.tid}`, e.args?.name)
  const faf = evs.filter((e) => e.ph === 'X' && e.name === 'FireAnimationFrame')
  const byThread = new Map<string, number>()
  for (const e of faf) byThread.set(`${e.pid}:${e.tid}`, (byThread.get(`${e.pid}:${e.tid}`) ?? 0) + 1)
  const main = [...byThread.entries()].sort((a, b) => b[1] - a[1])[0]![0]
  const onMain = evs.filter((e) => `${e.pid}:${e.tid}` === main && e.ph === 'X' && typeof e.dur === 'number')
  const sync = evs.find((e) => e.name === '__pd_sync' && `${e.pid}:${e.tid}` === main)
  if (!sync) throw new Error('trace 里没有同步标记')
  const toTrace = (ms: number) => sync.ts + (ms - syncPerf) * 1000
  const tasks = onMain.filter((e) => /RunTask$/.test(e.name) || e.name === 'ThreadControllerImpl::RunTask').sort((a, b) => a.ts - b.ts)
  const mainFaf = faf.filter((e) => `${e.pid}:${e.tid}` === main).sort((a, b) => a.ts - b.ts)
  // 帧 = 含 FireAnimationFrame 的顶层任务；用 rAF 记录里的谱面时刻给它分段（按时间对齐）。
  const frames: { ts: number; end: number; ms: number; sec: number; hits: number }[] = []
  let ti = 0, ri = 0
  for (const f of mainFaf) {
    while (ti < tasks.length && tasks[ti]!.ts + tasks[ti]!.dur! < f.ts + f.dur!) ti++
    const t = tasks[ti]
    if (!t || t.ts > f.ts) continue
    if (frames.length && frames[frames.length - 1]!.ts === t.ts) continue
    while (ri + 1 < rafFrames.length && toTrace(rafFrames[ri + 1]![0]!) <= f.ts + 50) ri++
    const rf = rafFrames[ri]
    frames.push({ ts: t.ts, end: t.ts + t.dur!, ms: t.dur! / 1000, sec: rf ? sectionOf(rf[1]!) : -1, hits: 0 })
  }
  // 判定落在哪一帧：rAF 记录里本帧新增判定 → 对应 trace 帧
  {
    let k = 0
    for (const rf of rafFrames) {
      if (!rf[3]) continue
      const tt = toTrace(rf[0]!)
      while (k < frames.length && frames[k]!.end < tt) k++
      if (k < frames.length) frames[k]!.hits += rf[3]!
    }
  }
  // 每帧各切片名的 self time
  const nameSelf: Map<string, number>[] = frames.map(() => new Map())
  {
    const inFrames = onMain.filter((e) => e.dur! > 0).sort((a, b) => a.ts - b.ts || b.dur! - a.dur!)
    const st: { e: Ev; child: number; frame: number }[] = []
    const close = (ts: number) => {
      while (st.length && st[st.length - 1]!.e.ts + st[st.length - 1]!.e.dur! <= ts) {
        const top = st.pop()!
        const m = nameSelf[top.frame]!
        m.set(top.e.name, (m.get(top.e.name) ?? 0) + Math.max(0, top.e.dur! - top.child) / 1000)
        if (st.length) st[st.length - 1]!.child += top.e.dur!
      }
    }
    let k = 0
    for (const e of inFrames) {
      close(e.ts)
      while (k < frames.length && frames[k]!.end <= e.ts) k++
      const fr = frames[k]
      if (!fr || e.ts < fr.ts || e.ts + e.dur! > fr.end) continue
      st.push({ e, child: 0, frame: k })
    }
    close(Infinity)
  }
  const rankNames = (idx: number[]) => {
    const total = new Map<string, number>()
    for (const i of idx) for (const [k, v] of nameSelf[i]!) total.set(k, (total.get(k) ?? 0) + v)
    return [...total.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18).map(([k, v]) => ({ k, msPerFrame: +(v / (idx.length || 1)).toFixed(3) }))
  }
  const COLS = ['FunctionCall', 'ThreadControllerImpl::RunTask', 'Layerize', 'UpdateLayoutTree', 'Layout', 'HitTest', 'PrePaint', 'Paint', 'Commit', 'MinorGC', 'MajorGC', 'EventDispatch', 'v8.callFunction']
  const rawFrames = { cols: ['ms', 'sec', 'hits', ...COLS], rows: frames.map((f, i) => [+f.ms.toFixed(2), f.sec, f.hits, ...COLS.map((c) => +(nameSelf[i]!.get(c) ?? 0).toFixed(2))]) }
  // 帧任务之外的主线程时间（按键处理、定时器、GC 等），按段；以及其他线程按段的忙碌时间
  const secOfTs = (() => {
    const pts = rafFrames.map((rf) => [toTrace(rf[0]!), sectionOf(rf[1]!)] as [number, number])
    return (ts: number) => { let lo = 0, hi = pts.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (pts[m]![0] <= ts) { r = m; lo = m + 1 } else hi = m - 1 } return r < 0 ? -1 : pts[r]![1] }
  })()
  const inAnyFrame = (ts: number) => { let lo = 0, hi = frames.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (frames[m]!.end <= ts) lo = m + 1; else if (frames[m]!.ts > ts) hi = m - 1; else return true } return false }
  const nonFrame = Array.from({ length: SECTIONS }, () => ({ tasksMs: 0, keyDispatchMs: 0, gcMs: 0, timerMs: 0 }))
  for (const e of onMain) {
    const s = secOfTs(e.ts)
    if (s < 0 || inAnyFrame(e.ts)) continue
    if (/RunTask$/.test(e.name)) nonFrame[s]!.tasksMs += e.dur! / 1000
    else if (e.name === 'EventDispatch' && /^key/.test(e.args?.data?.type ?? '')) nonFrame[s]!.keyDispatchMs += e.dur! / 1000
    else if (e.name === 'MinorGC' || e.name === 'MajorGC') nonFrame[s]!.gcMs += e.dur! / 1000
    else if (e.name === 'TimerFire') nonFrame[s]!.timerMs += e.dur! / 1000
  }
  const secSpanS = SEC_MS / 1000
  const otherBySec = Array.from({ length: SECTIONS }, () => new Map<string, number>())
  for (const e of evs) {
    if (e.ph !== 'X' || typeof e.dur !== 'number' || !/RunTask$/.test(e.name) || `${e.pid}:${e.tid}` === main) continue
    const s = secOfTs(e.ts)
    if (s < 0) continue
    const n = threadName.get(`${e.pid}:${e.tid}`) ?? String(e.tid)
    if (!/CrGpuMain|Compositor|VizCompositor|Raster|ThreadPoolForeground/.test(n)) continue
    otherBySec[s]!.set(n, (otherBySec[s]!.get(n) ?? 0) + e.dur! / 1000)
  }
  const secIdx = (s: number) => frames.map((f, i) => (f.sec === s ? i : -1)).filter((i) => i >= 0)
  const sections = Array.from({ length: SECTIONS }, (_, s) => {
    const idx = secIdx(s)
    const ms = idx.map((i) => frames[i]!.ms)
    const hitIdx = idx.filter((i) => frames[i]!.hits > 0)
    const awayIdx = idx.filter((i) => frames[i]!.hits === 0)
    return {
      name: scn.sectionNames[s], frames: idx.length, mean: avg(ms), p50: q(ms, 0.5), p95: q(ms, 0.95), p99: q(ms, 0.99), max: q(ms, 1),
      hitFrameMean: avg(hitIdx.map((i) => frames[i]!.ms)), otherFrameMean: avg(awayIdx.map((i) => frames[i]!.ms)), hitFramePct: idx.length ? +((hitIdx.length / idx.length) * 100).toFixed(1) : null,
      names: rankNames(idx), namesHit: rankNames(hitIdx).slice(0, 12), namesOther: rankNames(awayIdx).slice(0, 12),
      nonFrameMsPerSec: Object.fromEntries(Object.entries(nonFrame[s]!).map(([k, v]) => [k, +(v / secSpanS).toFixed(2)])),
      otherThreadsMsPerSec: Object.fromEntries([...otherBySec[s]!.entries()].map(([k, v]) => [k, +(v / secSpanS).toFixed(1)])),
    }
  })

  // 长帧（rAF 间隔 > 1.5 × 周期）期间主线程与其他线程上的任务
  const iv: number[] = []
  for (let i = 1; i < rafFrames.length; i++) iv.push(rafFrames[i]![0]! - rafFrames[i - 1]![0]!)
  const period = q(iv.filter((x) => x > 1), 0.1) ?? 16.67
  const topLevel = evs.filter((e) => e.ph === 'X' && typeof e.dur === 'number' && /RunTask$/.test(e.name) && e.dur! > 300).sort((x, y) => x.ts - y.ts)
  const gcEvs = onMain.filter((e) => (e.name === 'MinorGC' || e.name === 'MajorGC' || e.name === 'V8.GC_SCAVENGER') && e.dur! > 1000).sort((x, y) => x.ts - y.ts)
  const MAXTASK = 300000 // 顶层任务最长按 300 ms 回看
  const longWindows: any[] = []
  const longKinds = new Map<string, { n: number; ms: number }>()
  for (let i = 1; i < rafFrames.length; i++) {
    const d = rafFrames[i]![0]! - rafFrames[i - 1]![0]!
    if (d <= 1.5 * period || d > 250) continue
    const s = sectionOf(rafFrames[i - 1]![1]!)
    if (s < 0) continue
    const a = toTrace(rafFrames[i - 1]![0]!), b = toTrace(rafFrames[i]![0]!)
    let lo = 0, hi = topLevel.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (topLevel[m]!.ts < a - MAXTASK) lo = m + 1; else hi = m }
    const inWin: Ev[] = []
    for (let k = lo; k < topLevel.length && topLevel[k]!.ts < b; k++) if (topLevel[k]!.ts + topLevel[k]!.dur! > a) inWin.push(topLevel[k]!)
    const mainTasks = inWin.filter((e) => `${e.pid}:${e.tid}` === main)
    // 每个主线程任务的「主要内容」：它下面 self time 最大的切片名
    const describe = (t: Ev) => {
      const kids = onMain.filter((e) => e !== t && e.ts >= t.ts && e.ts + e.dur! <= t.ts + t.dur! && e.dur! > 200)
      const named = kids.filter((e) => TRACKED.has(e.name)).sort((x, y) => y.dur! - x.dur!).slice(0, 4)
      return { ms: +(t.dur! / 1000).toFixed(2), isFrame: mainFaf.some((f) => f.ts >= t.ts && f.ts < t.ts + t.dur!), top: named.map((e) => `${e.name}${e.args?.data?.functionName ? ':' + e.args.data.functionName : ''}${e.args?.data?.type ? ':' + e.args.data.type : ''} ${(e.dur! / 1000).toFixed(1)}`) }
    }
    const others = inWin.filter((e) => `${e.pid}:${e.tid}` !== main).sort((x, y) => y.dur! - x.dur!).slice(0, 4).map((e) => `${threadName.get(`${e.pid}:${e.tid}`) ?? e.tid} ${(e.dur! / 1000).toFixed(1)}`)
    const main_ = longWindows.length < 40 ? mainTasks.sort((x, y) => y.dur! - x.dur!).slice(0, 4).map(describe) : []
    const mainBusy = mainTasks.reduce((acc, e) => acc + Math.min(e.ts + e.dur!, b) - Math.max(e.ts, a), 0) / 1000
    // 粗分类：主线程忙满了 → 主线程；否则看是否有别的线程长任务
    const frameTaskMs = Math.max(0, ...mainTasks.filter((t) => mainFaf.length && t.dur! > 0 && frames.some((f) => f.ts === t.ts)).map((t) => t.dur! / 1000))
    let kind = '主线程不忙（合成 / GPU / 调度）'
    if (mainBusy > 1.2 * period) kind = frameTaskMs > period ? '帧任务本身超周期' : '主线程被非帧任务占住'
    const gcIn = gcEvs.some((e) => e.ts < b && e.ts + e.dur! > a)
    if (gcIn) kind += '（含 >1 ms GC）'
    const lk = longKinds.get(kind) ?? { n: 0, ms: 0 }
    lk.n++
    lk.ms += d
    longKinds.set(kind, lk)
    if (longWindows.length < 40) longWindows.push({ sec: s, ivMs: +d.toFixed(1), mainBusyMs: +mainBusy.toFixed(1), kind, main: main_, others })
  }

  // 强制同步排版（只有带调用栈的轮次有）
  const maps = new Map<string, InstanceType<typeof SourceMapConsumer> | null>()
  const urls = new Set<string>()
  for (const n of profile?.nodes ?? []) if (/\/assets\/.*\.js$/.test(n.callFrame.url)) urls.add(n.callFrame.url)
  for (const e of onMain) for (const f of e.args?.beginData?.stackTrace ?? e.args?.stackTrace ?? []) if (/\/assets\/.*\.js$/.test(f.url)) urls.add(f.url)
  for (const url of urls) {
    const r = await page.request.get(`${url}.map`).catch(() => null)
    maps.set(url, r && r.ok() ? new SourceMapConsumer(await r.json()) : null)
  }
  const locate = (url: string, line: number, column: number) => {
    const m = maps.get(url)
    if (!m || line < 0) return null
    return m.originalPositionFor({ line: line + 1, column: Math.max(0, column) })
  }
  const short = (src: string | null) => (src ? src.replace(/\\/g, '/').replace(/^.*?node_modules\//, '').replace(/^.*?\bsrc\//, 'src/') : null)
  const forced = new Map<string, { n: number; ms: number }>()
  for (const e of onMain) {
    if (e.name !== 'Layout' && e.name !== 'UpdateLayoutTree') continue
    const st = e.args?.beginData?.stackTrace ?? e.args?.stackTrace
    if (!Array.isArray(st) || !st.length) continue
    const k = st.slice(0, 3).map((f: any) => { const p = locate(f.url, f.lineNumber - 1, f.columnNumber - 1); return `${f.functionName || 'anonymous'} @ ${p?.source ? short(p.source) + ':' + p.line : (f.url || '').split('/').pop()}` }).join(' < ')
    const v = forced.get(`${e.name}| ${k}`) ?? { n: 0, ms: 0 }
    v.n++
    v.ms += e.dur! / 1000
    forced.set(`${e.name}| ${k}`, v)
  }
  // CPU 采样 → 函数 / 分桶，按段
  let fnBySec: any = null, bucketBySec: any = null, fnHitOther: any = null, longFrameFns: any = null
  if (profile && profile.nodes?.length) {
    const nodeInfo = new Map<number, { bucket: string; fn: string }>()
    for (const n of profile.nodes) {
      const c = n.callFrame
      const p = locate(c.url, c.lineNumber, c.columnNumber)
      const src = p?.source ?? null
      nodeInfo.set(n.id, { bucket: bucketOf(src, c.functionName, c.url), fn: `${c.functionName || p?.name || 'anonymous'} @ ${short(src) ?? (c.url.split('/').pop() || '(native)')}${p?.line ? ':' + p.line : ''}` })
    }
    const fnS = Array.from({ length: SECTIONS }, () => new Map<string, number>())
    const bkS = Array.from({ length: SECTIONS }, () => new Map<string, number>())
    const longFn = new Map<number, Map<string, number>>()
    const fnHit = new Map<string, number>(), fnOth = new Map<string, number>(), bkHit = new Map<string, number>(), bkOth = new Map<string, number>()
    let t = profile.startTime as number
    let sf = 0
    for (let i = 0; i < profile.samples.length; i++) {
      const d = profile.timeDeltas[i] as number
      t += d
      while (sf < frames.length && frames[sf]!.end <= t) sf++
      const fr = frames[sf]
      const info = nodeInfo.get(profile.samples[i])!
      if (!fr || t < fr.ts) {
        const s2 = secOfTs(t)
        if (s2 >= 0 && info.bucket !== '空闲') { const key = `非帧｜${info.bucket}`; bkS[s2]!.set(key, (bkS[s2]!.get(key) ?? 0) + d / 1000); fnS[s2]!.set(`非帧｜${info.fn}`, (fnS[s2]!.get(`非帧｜${info.fn}`) ?? 0) + d / 1000) }
        continue
      }
      if (fr.sec < 0) continue
      fnS[fr.sec]!.set(info.fn, (fnS[fr.sec]!.get(info.fn) ?? 0) + d / 1000)
      if (fr.ms > 25) {
        let m = longFn.get(sf)
        if (!m) { m = new Map(); longFn.set(sf, m) }
        m.set(info.fn, (m.get(info.fn) ?? 0) + d / 1000)
      }
      const ho = fr.hits > 0 ? fnHit : fnOth
      ho.set(info.fn, (ho.get(info.fn) ?? 0) + d / 1000)
      const hb = fr.hits > 0 ? bkHit : bkOth
      hb.set(info.bucket, (hb.get(info.bucket) ?? 0) + d / 1000)
      bkS[fr.sec]!.set(info.bucket, (bkS[fr.sec]!.get(info.bucket) ?? 0) + d / 1000)
    }
    const nf = (s: number) => secIdx(s).length || 1
    const nHit = frames.filter((f) => f.sec >= 0 && f.hits > 0).length || 1, nOth = frames.filter((f) => f.sec >= 0 && f.hits === 0).length || 1
    const top = (m: Map<string, number>, n: number, k: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map(([x, v]) => ({ k: x, msPerFrame: +(v / n).toFixed(3) }))
    longFrameFns = [...longFn.entries()].sort((a, b) => frames[b[0]]!.ms - frames[a[0]]!.ms).slice(0, 12).map(([i, m]) => ({ ms: +frames[i]!.ms.toFixed(1), sec: frames[i]!.sec, atMs: +((frames[i]!.ts - sync.ts) / 1000).toFixed(0), fns: [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k}=${v.toFixed(1)}`) }))
    fnHitOther = { hitFrames: nHit, otherFrames: nOth, fnHit: top(fnHit, nHit, 40), fnOther: top(fnOth, nOth, 40), bucketHit: top(bkHit, nHit, 20), bucketOther: top(bkOth, nOth, 20) }
    fnBySec = fnS.map((m, s) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => ({ k, msPerFrame: +(v / nf(s)).toFixed(3) })))
    bucketBySec = bkS.map((m, s) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => ({ k, msPerFrame: +(v / nf(s)).toFixed(3) })))
  }
  // 其他线程每帧耗时（GPU 进程主线程、合成线程）
  const threadTotals = new Map<string, number>()
  const span = frames.length ? (frames[frames.length - 1]!.end - frames[0]!.ts) / 1000 : 1
  for (const e of topLevel) {
    if (`${e.pid}:${e.tid}` === main) continue
    const n = threadName.get(`${e.pid}:${e.tid}`) ?? String(e.tid)
    threadTotals.set(n, (threadTotals.get(n) ?? 0) + e.dur! / 1000)
  }
  return {
    periodMs: period,
    sections,
    longKinds: [...longKinds.entries()].map(([k, v]) => ({ k, n: v.n })),
    longWindows,
    forcedLayout: [...forced.entries()].sort((a, b) => b[1].ms - a[1].ms).slice(0, 12).map(([k, v]) => ({ k, n: v.n, msPerFrame: +(v.ms / (frames.length || 1)).toFixed(3) })),
    otherThreadsMsPerSec: [...threadTotals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => ({ k, msPerSec: +(v / (span / 1000)).toFixed(1) })),
    fnBySec, bucketBySec, fnHitOther, longFrameFns, rawFrames,
  }
}

async function runOne(page: Page, browser: Browser, scnId: string, kind: 'clean' | 'trace' | 'prof' | 'warm', variant: string, round: number) {
  SECTIONS = 5
  const scn = SCENARIOS[scnId]!()
  SECTIONS = scn.sectionNames.length
  fs.mkdirSync(OUT, { recursive: true })
  await installRecorder(page)
  const cdp = kind === 'trace' || kind === 'prof' ? await page.context().newCDPSession(page) : null
  await startScenario(page, scn)
  const ablationMatched = await applyVariant(page, variant)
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
  if (cdp && kind === 'prof') {
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
  }
  if (cdp) await browser.startTracing(page, { categories: ['devtools.timeline', 'toplevel', 'v8', 'blink.user_timing', ...(kind === 'prof' ? ['disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.stack'] : [])] })
  if (cdp && kind === 'prof') await cdp.send('Profiler.start')
  const syncPerf = await page.evaluate(() => {
    const w = window as any
    w.__pd.on = true
    w.__pd.lastHits = w.__owGameplayRuleset?.()?.scoreProcessor?.hitEvents?.length ?? 0
    performance.mark('__pd_sync')
    return performance.now()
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
  const profile = cdp && kind === 'prof' ? ((await cdp.send('Profiler.stop')) as any).profile : null
  const buf = cdp ? await browser.stopTracing() : null
  const t0 = frames.length ? frames[0]![0]! : 0
  const res: any = { scenario: scnId, kind, variant, round, ablationMatched, canvases, renderer, objects: scn.objects, measuredObjects: scn.measuredObjects, score, errors, clean: summarizeClean(frames, scn) }
  if (buf) res.trace = await analyzeTrace(page, buf, syncPerf, frames, profile, scn)
  res.raw = { raf: frames.map((f) => [+(f[0]! - t0).toFixed(2), +f[1]!.toFixed(1), +f[2]!.toFixed(2), f[3]]), traceFrames: res.trace?.rawFrames ?? null }
  if (res.trace) delete res.trace.rawFrames
  const file = path.join(OUT, `pd-${scnId}-${kind}-${variant}-r${round}.json`)
  fs.writeFileSync(file, JSON.stringify(res))
  console.log('[pd]', JSON.stringify({ scnId, kind, variant, round, renderer, score, errors: errors.length, period: res.clean.periodMs, sec: res.clean.sections.map((s: any) => [s.droppedPct, s.rafJsMean]), tr: res.trace?.sections.map((s: any) => s.mean) }))
  expect(errors, '页面不应报错').toEqual([])
}

// ---------- 测试清单（339：只跑 taiko 密集谱，clean 档，base 变体）----------
// 成对测量：同一份谱、同一份测法，在改前与改后两个提交上各跑 N 轮（OW_PERF_ROUNDS，默认 3）；warm 一次丢弃。
const PERF_ROUNDS = Number(process.env.OW_PERF_ROUNDS ?? 3)
test.describe('taiko', () => {
  test('taiko warm', async ({ page, browser }) => { test.setTimeout(240000); await runOne(page, browser, 'taiko', 'warm', 'base', 0) })
  for (let r = 0; r < PERF_ROUNDS; r++) test(`taiko clean base r${r}`, async ({ page, browser }) => { test.setTimeout(240000); await runOne(page, browser, 'taiko', 'clean', 'base', r) })
})
