// 20h 段 4：mania 判定字的端到端（票面「段 4」、设计笔记 notes-03 §5 的 E2E-1、E2E-3 至 E2E-6；
// 另加颜色、同舞台连判两条）。E2E-2（方向）由 20b B 段补上（D410）：设置页切到上行，读判定字的 y 与 alpha。
//
// 真实入口：选歌页导入 `.osz` → 开局；导入皮肤走设置页（共用 helper `tests/helpers/skinImport.ts` 的 `importSkinViaSettings`，等导入真的完成）。
// 读数：`window.__owManiaJudgements()`（渲染器里的只读钩子，字段见 `ManiaJudgementReading`）。
// 时间：开局后用 `playCirclesPreciselyUntilTimedIn` 在音符时刻派发真实按键（Perfect、Good），再按 Escape 暂停；
// 之后 `seekPaused` 精确定格（`AudioClock.seek()` 的暂停分支），读数的 `ageMs` 就是「谱面时刻 − 判定的处理时刻」。
// 判定的处理时刻 T0 从 `ruleset.judgementAt(i)` 取，公式与 `src/scoring/judgementResult.ts` 的
// `judgementProcessedTimeMs` 同式（官方 `JudgementResult.cs:55` 的 TimeAbsolute）。Miss 是被动判定，T0 = 音符时刻 + meh 窗。
//
// 期望值：本文件按 notes-03 §2 的算式独立手写一份（不 import 生产模块的公式）。
// 几何：gameScale = min(W/1024, H/768)，W、H 是 `playfield-stage` 的 CSS 尺寸（同 22h4 的 `gameScale`）；
// 判定线的画布 y：Down 取 `__owManiaColumns` 的 `lineBottomY`，并校验它等于 gameOffsetY + 628·gs（内置外观 = 20j 的 Argon：628 = 768 − 30 − 110，
// 舞台上下各留 30 `ManiaArgonSkinTransformer.cs`、判定线位置 `Stage.HIT_TARGET_POSITION` = 110）；Up（20b）取 `lineTopY`，校验等于 gameOffsetY + 140·gs（30 + 110）。
// 容差：alpha、scale、scale 类数值 1e-3（notes-03 §2 的约定）；画布坐标 0.05 px（浮点与取整误差远小于它）。

import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { playCirclesPreciselyUntilTimedIn, waitForGameplayPlaying, type PreciseActionTarget } from './helpers/gameplayReady'
import { waitForSkipOverlayClear } from './helpers/skipIntroFixtures'
import { waitForStartClickable } from './helpers/skin39c-catch'
import { buildSolidColorPng, decodePng } from './helpers/skin39c-mania'
import { disableBreakLighten, pauseOnce, seekPaused } from './helpers/catch19f-page'
import { importSkinViaSettings } from './helpers/skinImport'
import { MANIA_KEY_CODES, buildOsz22h4, stageBox } from './helpers/visibility22h4'
import { closeSettings, openSettings, setScrollDirection } from './helpers/maniaScroll20b'
import { HitResult } from '../src/scoring/hitResult.ts'

test.setTimeout(240_000)

type Rgb = [number, number, number]

/** 谱面的音频长度：比最晚的读数时刻长（读数最晚到 7000 ms）。 */
const AUDIO_MS = 12000
/** 4K 的 Perfect 音符（按键）、被动 Miss 音符；末尾的远端音符让谱面不在用例中途结束（同 39h）。 */
const NOTE_A = 3000
const NOTE_B = 5500
const NOTE_END = 40000
/** 读数时刻（判定之后多少 ms）：与 notes-03 §5 E2E-1 一致。 */
const AGES = [0, 50, 150, 300, 600] as const

interface NoteAt {
  readonly column: number
  readonly ms: number
}

/** `.osu` 文本：mania，`keys` 键，每个音符落在列中心（x = 512/keys × (列 + 0.5)），HP 0 不会因漏接失败。 */
function osuOf(keys: number, notes: readonly NoteAt[]): string {
  const all = [...notes, { column: keys - 1, ms: NOTE_END }]
  const lines = all.map((n) => `${Math.round((512 / keys) * (n.column + 0.5))},192,${n.ms},1,0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:20h judgements
TitleUnicode:20h judgements
Artist:20h
ArtistUnicode:20h
Creator:20h
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-20401

[Difficulty]
HPDrainRate:0
CircleSize:${keys}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${lines}
`
}

function oszOf(name: string, keys: number, notes: readonly NoteAt[]): Buffer {
  return buildOsz22h4(name, osuOf(keys, notes), AUDIO_MS)
}

/** 一份 `.osk`：`skin.ini` + 若干 PNG（纯色块，本仓生成，不用 osu-resources）。 */
function oskOf(skinIni: string, files: Record<string, Uint8Array>): Buffer {
  const zipFiles: Record<string, Uint8Array> = { 'skin.ini': new TextEncoder().encode(skinIni) }
  for (const [name, bytes] of Object.entries(files)) zipFiles[name] = bytes
  return Buffer.from(zipSync(zipFiles))
}

function pngOf(rgb: Rgb): Uint8Array {
  return buildSolidColorPng(48, 24, [rgb[0], rgb[1], rgb[2], 255])
}

/** 选歌页导入 `.osz` 并开局（真实入口，同 39h）。 */
async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await disableBreakLighten(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-20h.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await waitForStartClickable(page, startButton)
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  await waitForSkipOverlayClear(page)
}

// ---- 读数 ----

interface JudgementReading {
  readonly stage: number
  readonly result: number
  readonly text: string
  readonly family: 'argon' | 'legacy'
  readonly artwork: 'text' | 'frames'
  readonly frame: number
  readonly visible: boolean
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly childScale: number
  readonly alpha: number
  readonly rotationRad: number
  readonly rotationDeg: number
  readonly tint: number
  readonly ageMs: number
  readonly lifetimeMs: number
  readonly rings: ReadonlyArray<{ readonly x: number; readonly y: number; readonly alpha: number }>
}

async function readJudgements(page: Page): Promise<JudgementReading[]> {
  const list = await page.evaluate(() => {
    const fn = (window as unknown as { __owManiaJudgements?: () => unknown }).__owManiaJudgements
    return fn ? fn() : null
  })
  expect(list, '渲染器应当已经把 window.__owManiaJudgements 装上').not.toBeNull()
  return list as JudgementReading[]
}

/**
 * 本舞台可见的判定件。官方每个舞台同一时刻只显示一条：新判定进来，旧的就清掉（Stage.cs:213-220 的 Clear(false) 再 Add）。
 * 读数里同一舞台出现两条可见的件就是缺陷（旧件没释放、叠在一起），这里直接失败。
 */
function ofStage(list: readonly JudgementReading[], stage: number): JudgementReading | null {
  const here = list.filter((j) => j.stage === stage)
  expect(here.length, `舞台 ${stage} 同一时刻应当至多一条可见的判定（实际 ${here.map((j) => j.text).join('、')}）`).toBeLessThanOrEqual(1)
  return here[0] ?? null
}

interface ColumnLite {
  readonly stage: number
  readonly x: number
  readonly width: number
  readonly lineBottomY: number
  readonly lineTopY: number
}

async function readColumns(page: Page): Promise<ColumnLite[]> {
  const cols = await page.evaluate(() => {
    const fn = (window as unknown as { __owManiaColumns?: () => unknown }).__owManiaColumns
    return fn ? fn() : null
  })
  expect(cols, '渲染器应当已经把 window.__owManiaColumns 装上').not.toBeNull()
  return cols as ColumnLite[]
}

interface Geometry {
  /** 画布像素 / 逻辑单位。 */
  readonly gs: number
  /** 画布高（CSS 像素，DPR 1 时即画布像素）。 */
  readonly H: number
  /** 判定线的画布 y（Down：`gameOffsetY + 628·gs`；Up：`gameOffsetY + 140·gs`）。 */
  readonly hitLineY: number
  /** 上行（20b）：判定字的中心在判定线之下 180，不是之上。 */
  readonly up: boolean
  /** 每个舞台中心的画布 x（由它的列推出）。 */
  readonly centreX: readonly number[]
}

/** 几何：`hitLineLogical` 给定时（内置外观，判定线 = 628）校验判定线的画布 y；旧版皮肤的判定线由皮肤定，件的位置不取它，传 null 跳过。 */
async function geometryOf(page: Page, hitLineLogical: number | null = 628, direction: 'down' | 'up' = 'down'): Promise<Geometry> {
  const box = await stageBox(page)
  const gs = Math.min(box.width / 1024, box.height / 768)
  const cols = await readColumns(page)
  const hitLineY = direction === 'up' ? cols[0]!.lineTopY : cols[0]!.lineBottomY
  if (hitLineLogical !== null) {
    // 判定线的画布 y = gameOffsetY + hitLine·gs，gameOffsetY = (H − 768·gs)/2（createLayout）。
    const expected = (box.height - 768 * gs) / 2 + hitLineLogical * gs
    expect(Math.abs(hitLineY - expected), `判定线的画布 y 应为 gameOffsetY + ${hitLineLogical}·gs（期望 ${expected}），实际 ${hitLineY}`).toBeLessThan(0.05)
  }
  const centreX = [0, 1].map((s) => {
    const own = cols.filter((c) => c.stage === s)
    if (own.length === 0) return Number.NaN
    const left = Math.min(...own.map((c) => c.x))
    const right = Math.max(...own.map((c) => c.x + c.width))
    return (left + right) / 2
  })
  return { gs, H: box.height, hitLineY, up: direction === 'up', centreX }
}

interface JudgedEntry {
  readonly column: number
  readonly type: number
  /** 处理时刻（官方 TimeAbsolute，`judgementProcessedTimeMs` 同式）：渲染器从它起算判定的年龄。 */
  readonly processedMs: number
  /** 入栈的原始判定时刻（`JudgementStackEntry.judgedAtMs`）：倒带时栈按它撤销，所以读数要从它之后才看得到这条。 */
  readonly judgedAtMs: number
  /** 读数可见的起点 = max(处理时刻, 入栈时刻)：暂停态 seek 到它之后的任何时刻，这一条都在栈里。 */
  readonly visibleFromMs: number
}

/** 栈里所有判定（按入栈顺序）的列、结果与时刻。处理时刻的公式与 `judgementProcessedTimeMs` 同式。 */
async function judgedEntries(page: Page): Promise<JudgedEntry[]> {
  const raw = await page.evaluate(() => {
    type JR = { type: number; endTimeMs: number; timeOffsetMs: number; maxJudgementOffsetMs?: number; passiveThresholdMs?: number }
    const r = (window as unknown as {
      __owGameplayRuleset: () => { judgementCount: number; judgementAt: (i: number) => { column?: number; judgedAtMs: number; result: JR } | undefined } | null
    }).__owGameplayRuleset()
    const out: { column: number; type: number; processedMs: number; judgedAtMs: number }[] = []
    if (!r) return out
    for (let i = 0; i < r.judgementCount; i++) {
      const e = r.judgementAt(i)
      if (!e) continue
      const jr = e.result
      const processedMs =
        jr.passiveThresholdMs !== undefined ? jr.endTimeMs + jr.passiveThresholdMs : jr.endTimeMs + Math.min(jr.timeOffsetMs, jr.maxJudgementOffsetMs ?? Number.POSITIVE_INFINITY)
      out.push({ column: e.column ?? -1, type: jr.type, processedMs, judgedAtMs: e.judgedAtMs })
    }
    return out
  })
  return raw.map((e) => ({ ...e, visibleFromMs: Math.max(e.processedMs, e.judgedAtMs) }))
}

interface HitWindows {
  readonly perfect: number
  readonly great: number
  readonly good: number
  readonly ok: number
  readonly meh: number
  readonly miss: number
}

/** 当前谱面的判定窗（ManiaRuleset.hitWindowsMs，即 OD 5 的 odToManiaHitWindows）。 */
async function hitWindowsOf(page: Page): Promise<HitWindows> {
  const w = await page.evaluate(() => {
    const r = (window as unknown as { __owGameplayRuleset: () => { hitWindowsMs: HitWindows } | null }).__owGameplayRuleset()
    return r ? r.hitWindowsMs : null
  })
  expect(w, '__owGameplayRuleset 应当已经可用').not.toBeNull()
  return w as HitWindows
}

// ---- 期望值（notes-03 §2，本文件独立手写） ----

const outQuint = (p: number): number => (p - 1) ** 5 + 1
const inQuint = (p: number): number => p ** 5
const inQuad = (p: number): number => p * p
const outQuad = (p: number): number => p * (2 - p)

/** 旧版件的 alpha（§2(e)）：淡入 OutQuad 20 ms，停 160 ms，淡出 In 40 ms，寿命 220。 */
function legacyAlpha(t: number): number {
  if (t < 20) return outQuad(t / 20)
  if (t < 180) return 1
  if (t < 220) return 1 - inQuad((t - 180) / 40)
  return 0
}

/** 旧版子件的 scale（§2(e)）。 */
function legacyChildScale(t: number): number {
  if (t < 40) return 0.8 + (0.2 * t) / 40
  if (t < 80) return 0.85 + ((0.7 - 0.85) * (t - 40)) / 40
  if (t < 180) return 0.7
  if (t < 220) return 0.7 + (0.4 - 0.7) * inQuad((t - 180) / 40)
  return 0.4
}

function expectClose(label: string, actual: number, expected: number, tol: number): void {
  // 每条检查的实际值与算式值都写进 JSON 的 annotations（报告要「每条读到的关键数值与手算值」）。
  test.info().annotations.push({ type: 'check', description: `${label}: 实际 ${actual}，算式 ${expected}，容差 ${tol}` })
  expect.soft(Math.abs(actual - expected), `${label}：实际 ${actual}，算式 ${expected}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}

/** Argon 的 Perfect、Great、Good、Ok、Meh（§2(c)）：件 alpha 线性淡出，文字 scale 1 → 1.4，件中心 = 判定线 − 180（Down），无漂移。 */
function expectArgonHit(j: JudgementReading, g: Geometry, centreX: number, rings: number, label: string): void {
  const t = j.ageMs
  expect.soft(j.family, `${label} 外观支`).toBe('argon')
  expect.soft(j.artwork, `${label} 文字件`).toBe('text')
  expect.soft(j.visible, `${label} 应当可见`).toBe(true)
  expect.soft(j.lifetimeMs, `${label} 寿命`).toBe(800)
  expectClose(`${label} 件 alpha@${t}`, j.alpha, 1 - t / 800, 1e-3)
  expectClose(`${label} 文字 scale@${t}`, j.childScale, 1 + 0.4 * outQuint(t / 1800), 1e-3)
  expectClose(`${label} 件 scale`, j.scale, 1, 1e-3)
  expectClose(`${label} 转角`, j.rotationDeg, 0, 1e-3)
  expectClose(`${label} x`, j.x, centreX, 0.05)
  expectClose(`${label} y@${t}`, j.y, g.hitLineY + (g.up ? 180 : -180) * g.gs, 0.05)
  expect.soft(j.rings.length, `${label} 环数`).toBe(rings)
}

/** Argon 的 Miss（§2(d)）：件 scale 1.6 → 1（100 ms In），件中心 = 判定线 − 180 再加 100·InQuint(t/800)（不随方向），转角 40·InQuint。 */
function expectArgonMiss(j: JudgementReading, g: Geometry, centreX: number, label: string): void {
  const t = j.ageMs
  const p = Math.min(t, 800) / 800
  expect.soft(j.family, `${label} 外观支`).toBe('argon')
  expect.soft(j.artwork, `${label} 文字件`).toBe('text')
  expect.soft(j.visible, `${label} 应当可见`).toBe(true)
  expectClose(`${label} 件 scale@${t}`, j.scale, t < 100 ? 1.6 - 0.6 * inQuad(t / 100) : 1, 1e-3)
  expectClose(`${label} 文字 scale`, j.childScale, 1, 1e-3)
  expectClose(`${label} 件 alpha@${t}`, j.alpha, 1 - t / 800, 1e-3)
  expectClose(`${label} 转角@${t}`, j.rotationDeg, 40 * inQuint(p), 1e-3)
  expectClose(`${label} x`, j.x, centreX, 0.05)
  // 漂移（+100·InQuint）不随方向翻转（官方 `ArgonJudgementPiece.cs:94`：`MoveToOffset(new Vector2(0, 100), 800, Easing.InQuint)` 不分方向），Up 时也是往屏幕下方。
  expectClose(`${label} y@${t}`, j.y, g.hitLineY + (g.up ? 180 : -180) * g.gs + 100 * inQuint(p) * g.gs, 0.05)
  expect.soft(j.rings.length, `${label} 环数`).toBe(0)
}

/** 旧版件（§2(e)）：中心 y = 768 框架的 scorePosition（画布 = gameOffsetY + sp·gs），件 alpha、子件 scale 按旧版动画，帧图按 50 ms 循环。 */
function expectLegacyHit(j: JudgementReading, g: Geometry, centreX: number, scorePositionLogical: number, frames: number, label: string): void {
  const t = j.ageMs
  expect.soft(j.family, `${label} 外观支`).toBe('legacy')
  expect.soft(j.visible, `${label} 应当可见`).toBe(true)
  expect.soft(j.lifetimeMs, `${label} 寿命`).toBe(220)
  if (frames > 0) {
    expect.soft(j.artwork, `${label} 应当用导入的帧图`).toBe('frames')
    expect.soft(j.frame, `${label} 帧下标@${t}`).toBe(Math.floor(t / 50) % frames)
  } else {
    expect.soft(j.artwork, `${label} 应当回落成自绘文字`).toBe('text')
  }
  expectClose(`${label} 件 alpha@${t}`, j.alpha, legacyAlpha(t), 1e-3)
  expectClose(`${label} 子件 scale@${t}`, j.childScale, legacyChildScale(t), 1e-3)
  expectClose(`${label} x`, j.x, centreX, 0.05)
  expectClose(`${label} y`, j.y, (g.H - 768 * g.gs) / 2 + scorePositionLogical * g.gs, 0.05)
}

/**
 * 暂停态精确定格读一次。读数的起点是 `visibleFromMs`（见 `JudgedEntry`），定格目标在它之上再加 `SETTLE_MS`（0.1 ms）。
 * 读数的 `ageMs` 是「谱面时刻 − 处理时刻」（`processedMs`）；定格后谱面时刻就是目标加 `SETTLE_MS`，所以
 * `ageMs − age = (visibleFromMs − processedMs) + SETTLE_MS`，`age` 是相对起点的偏移。实测（20h ×5，185 次带基准的读数）残差
 * 最大 4e-13 ms；起点与处理时刻之差实测最大 1.1 ms（投递键晚于处理时刻的情形，见 `deliveryKeyMs`）。
 */
const SETTLE_MS = 0.1
/** 读数 `ageMs` 的期望（见上）：`base` 是同一次判定的起点与处理时刻。 */
function expectedAgeMs(base: Pick<JudgedEntry, 'visibleFromMs' | 'processedMs'>, age: number): number {
  return base.visibleFromMs - base.processedMs + age + SETTLE_MS
}
/** 容差：实测残差远小于它（4e-13 ms）；取 0.05 ms，覆盖注释里说的音频采样定格量化（约 0.02 ms）两倍的余量。 */
const AGE_TOL_MS = 0.05
// 像素容差（逐通道最大差，0–255）。令牌色的文字核心像素与期望的差，47j 在可用构建上逐次读 annotation（`colour`，颜色用例每次写进去的「像素最接近 … 逐通道差 N」）：
//   · 本机 `--gpu`：ANGLE D3D11，RTX 4060 Laptop（`tools/local/chromium-gpu-args.mjs` 的 Windows 支），×8 次，Good 与 Perfect 每次都是 1（共 16 个读数，没有 0、没有 ≥ 2）；
//   · 远端 `<remote-runner>`：ANGLE gl-egl，RTX 4090 D，×1 次，Good 与 Perfect 都是 1。
//   差 1 是 8 位通道的取整（令牌取整成 tint、加色混合与列背景相加后再截断），不是系统性偏低。更早记在这里的「差 1 与 3」和门禁修 20j 转述的「3–6」都没有复现，也没有留下
//   当时的读数（构建、读数时刻、后端都无记录），来由查不到，这里不做推断；本次所有读数都远低于 6，所以没有需要追查的偏差。
// 白字或灰字在缺陷构建上实测差 34 与 53（副本 20h-d2 的颜色用例），所以 8 仍能分开它们（40 会把浅紫令牌的白字也当成通过）；容差不动。
const PIXEL_TOL = 8

async function seekAndRead(page: Page, targetMs: number): Promise<JudgementReading[]> {
  await seekPaused(page, targetMs + SETTLE_MS)
  return readJudgements(page)
}

/** 开局后在 `note` 派发一次真实按键（Perfect），再暂停；返回 Perfect 的读数起点（见 `JudgedEntry.visibleFromMs`）。 */
async function pressPerfectThenPause(page: Page, testInfo: TestInfo, note = NOTE_A): Promise<JudgedEntry> {
  const targets: PreciseActionTarget[] = [{ kind: 'key', timeMs: note, code: MANIA_KEY_CODES[0]!, key: 'd' }]
  await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: 5 })
  await pauseOnce(page)
  const perfect = (await judgedEntries(page)).find((e) => e.type === HitResult.Perfect)
  expect(perfect, '按键应当判出一条 Perfect').toBeDefined()
  expect(Math.abs(perfect!.processedMs - note), `Perfect 的处理时刻应当贴着音符时刻（偏移 ${perfect!.processedMs - note} ms）`).toBeLessThan(5)
  return perfect!
}

// ---- 颜色 ----

/** `hsl(h s% l%)` 或 `hsl(h, s%, l%)`（令牌的写法，与 `cssHslToPixi` 认的一致）转 RGB。 */
function hslToRgb(h: number, sPct: number, lPct: number): Rgb {
  const s = sPct / 100
  const l = lPct / 100
  const a = s * Math.min(l, 1 - l)
  const f = (n: number): number => {
    const k = (n + h / 30) % 12
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [Math.round(255 * f(0)), Math.round(255 * f(8)), Math.round(255 * f(4))]
}

function parseCssColour(css: string): Rgb {
  const hsl = /hsl\(\s*([\d.]+)[,\s]+([\d.]+)%[,\s]+([\d.]+)%/.exec(css)
  if (hsl) return hslToRgb(Number(hsl[1]), Number(hsl[2]), Number(hsl[3]))
  // 生产构建会把 #99eeff 压成 #9ef（127：判定色改成官方 hex 之后第一次出现可压缩的值），三位写法每位重复一次。
  const hex = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.exec(css.trim())
  if (hex) {
    const digits = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join('') : hex[1]!
    const v = parseInt(digits, 16)
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
  }
  throw new Error(`无法解析的颜色令牌：「${css}」`)
}

async function tokenRgb(page: Page, name: string): Promise<Rgb> {
  const css = await page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)
  expect(css, `令牌 ${name} 应当已经定义`).not.toBe('')
  return parseCssColour(css)
}

/**
 * 判定字的文字颜色（像素）：在文字中心附近的截图里，找与令牌颜色最接近的像素（逐通道最大差）。
 * 文字是 Additive 叠在背景上，核心像素 = 截断(背景 + 颜色)。内置外观（20j，Argon）的列背景是带槽位色相的暗色（量到约 (50,28,13) 一档），不再近黑，
 * 所以期望值取「令牌 + 同一帧里同一 x、文字上方 60 个单位处（列背景纵向均匀、那里没有文字）的背景像素」，再逐通道取最大差。
 */
async function closestToToken(page: Page, centreX: number, centreY: number, rgb: Rgb): Promise<{ diff: number; pixel: Rgb; png: Buffer }> {
  const bytes = await page.getByTestId('playfield-stage').screenshot()
  const png = decodePng(bytes)
  const size = await page.getByTestId('playfield-stage').evaluate((el) => ({ width: (el as HTMLElement).clientWidth, height: (el as HTMLElement).clientHeight }))
  const sx = png.width / size.width
  const sy = png.height / size.height
  let best = { diff: Number.POSITIVE_INFINITY, pixel: [0, 0, 0] as Rgb }
  const refY = Math.round((centreY - 60) * sy)
  for (let y = Math.round((centreY - 25) * sy); y <= Math.round((centreY + 25) * sy); y++) {
    for (let x = Math.round((centreX - 60) * sx); x <= Math.round((centreX + 60) * sx); x++) {
      const px = png.getPixel(x, y)
      if (px[3] < 200) continue
      const bg = png.getPixel(x, refY)
      const diff = Math.max(Math.abs(px[0] - Math.min(255, rgb[0] + bg[0])), Math.abs(px[1] - Math.min(255, rgb[1] + bg[1])), Math.abs(px[2] - Math.min(255, rgb[2] + bg[2])))
      if (diff < best.diff) best = { diff, pixel: [px[0], px[1], px[2]] }
    }
  }
  return { ...best, png: Buffer.from(bytes) }
}

// ---- 用例 ----

test('E2E-1 内置皮肤（Argon）：Perfect 与 Miss 的位置、件 alpha、文字 scale、Miss 的漂移与转角等于算式；+800 ms 后不再显示', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, oszOf('fixture-20h-e1', 4, [{ column: 0, ms: NOTE_A }, { column: 1, ms: NOTE_B }]))
  const g = await geometryOf(page)
  const perfect = await pressPerfectThenPause(page, testInfo)
  const perfectBase = perfect.visibleFromMs

  // Perfect：0、50、150、300、600 ms 读数（件 alpha、文字 scale、位置），+800 不再显示。
  for (const age of AGES) {
    const list = await seekAndRead(page, perfectBase + age)
    const j = ofStage(list, 0)
    if (j === null) {
      const now = await page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs())
      const entries = await judgedEntries(page)
      throw new Error(`判定后 ${age} ms 应当有 Perfect 读数。perfectBase=${perfectBase} now=${now} readings=${JSON.stringify(list)} entries=${JSON.stringify(entries)}`)
    }
    expect.soft(j.text, `判定后 ${age} ms 的文字`).toBe('PERFECT')
    expect.soft(Math.abs(j.ageMs - expectedAgeMs(perfect, age)), `判定后 ${age} ms 的 ageMs（${j.ageMs}）`).toBeLessThan(AGE_TOL_MS)
    expectArgonHit(j, g, g.centreX[0]!, 8, `Perfect@${age}`)
  }
  expect(await seekAndRead(page, perfectBase + 800), 'Perfect 寿命 800 ms 到了，不应再有可见的判定').toEqual([])

  // Miss：不按键，被动判定，处理时刻 = 音符时刻 + meh 窗（ManiaRuleset.passivePass 以 meh 为被动阈值）。
  const meh = (await hitWindowsOf(page)).meh
  await seekPaused(page, NOTE_B + meh + 1)
  const missed = (await judgedEntries(page)).find((e) => e.type === HitResult.Miss && Math.abs(e.processedMs - (NOTE_B + meh)) < 1e-6)
  expect(missed, `被动 Miss 的处理时刻应当是 ${NOTE_B} + meh（${meh}）`).toBeDefined()
  const missBase = missed!.visibleFromMs
  for (const age of AGES) {
    const list = await seekAndRead(page, missBase + age)
    const j = ofStage(list, 0)
    expect(j, `Miss 后 ${age} ms 应当有读数`).not.toBeNull()
    expect.soft(j!.text, `Miss 后 ${age} ms 的文字`).toBe('MISS')
    expect.soft(Math.abs(j!.ageMs - expectedAgeMs(missed!, age)), `Miss 后 ${age} ms 的 ageMs（${j!.ageMs}）`).toBeLessThan(AGE_TOL_MS)
    expectArgonMiss(j!, g, g.centreX[0]!, `Miss@${age}`)
  }
  expect(await seekAndRead(page, missBase + 800), 'Miss 寿命 800 ms 到了，不应再有可见的判定').toEqual([])

  expect(errors, `E2E-1 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E2E-2 上行（设置页切到上行）：Perfect 与 Miss 的位置（判定线 140 之下 180）、件 alpha、文字 scale 等于算式；Miss 的竖直漂移不随方向翻转', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await setScrollDirection(page, 'up')
  await closeSettings(page)
  await importOszAndStart(page, oszOf('fixture-20h-e2', 4, [{ column: 0, ms: NOTE_A }, { column: 1, ms: NOTE_B }]))
  const g = await geometryOf(page, 140, 'up')
  const perfect = await pressPerfectThenPause(page, testInfo)
  const perfectBase = perfect.visibleFromMs

  for (const age of AGES) {
    const list = await seekAndRead(page, perfectBase + age)
    const j = ofStage(list, 0)
    expect(j, `上行：判定后 ${age} ms 应当有 Perfect 读数`).not.toBeNull()
    expect.soft(j!.text, `判定后 ${age} ms 的文字`).toBe('PERFECT')
    expect.soft(Math.abs(j!.ageMs - expectedAgeMs(perfect, age)), `判定后 ${age} ms 的 ageMs（${j!.ageMs}）`).toBeLessThan(AGE_TOL_MS)
    expectArgonHit(j!, g, g.centreX[0]!, 8, `上行 Perfect@${age}`)
  }
  expect(await seekAndRead(page, perfectBase + 800), 'Perfect 寿命 800 ms 到了，不应再有可见的判定').toEqual([])

  const meh = (await hitWindowsOf(page)).meh
  await seekPaused(page, NOTE_B + meh + 1)
  const missed = (await judgedEntries(page)).find((e) => e.type === HitResult.Miss && Math.abs(e.processedMs - (NOTE_B + meh)) < 1e-6)
  expect(missed, `被动 Miss 的处理时刻应当是 ${NOTE_B} + meh（${meh}）`).toBeDefined()
  const missBase = missed!.visibleFromMs
  for (const age of AGES) {
    const list = await seekAndRead(page, missBase + age)
    const j = ofStage(list, 0)
    expect(j, `上行：Miss 后 ${age} ms 应当有读数`).not.toBeNull()
    expect.soft(j!.text, `Miss 后 ${age} ms 的文字`).toBe('MISS')
    expect.soft(Math.abs(j!.ageMs - expectedAgeMs(missed!, age)), `Miss 后 ${age} ms 的 ageMs（${j!.ageMs}）`).toBeLessThan(AGE_TOL_MS)
    expectArgonMiss(j!, g, g.centreX[0]!, `上行 Miss@${age}`)
  }
  // 漂移不翻：+600 ms 时 y 比 +0 ms 时大（往屏幕下方），而不是小（拔线：漂移随方向翻转 → 这里红）。
  const early = ofStage(await seekAndRead(page, missBase), 0)!
  const late = ofStage(await seekAndRead(page, missBase + 600), 0)!
  expect(late.y, '上行 Miss 的 y 随时间增大（屏幕下方）').toBeGreaterThan(early.y + 10)
  expect(errors, `E2E-2 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E2E-3a 导入皮肤（ScorePosition 300、默认名判定贴图）：中心 y = 480、帧按 50 ms 换帧、旧版件的 alpha 与子件 scale', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const frameColours: Rgb[] = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
  ]
  const osk = oskOf('[General]\nName: 20h frames\n\n[Mania]\nKeys: 4\nScorePosition: 300\n', {
    'mania-hit300g-0.png': pngOf(frameColours[0]!),
    'mania-hit300g-1.png': pngOf(frameColours[1]!),
    'mania-hit300g-2.png': pngOf(frameColours[2]!),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, oszOf('fixture-20h-e3a', 4, [{ column: 0, ms: NOTE_A }]))
  // 帧图是异步解码的：第一次判定前要已经在内存里（渲染器在每帧开头催解码，见 `ensureJudgementFrames`）。
  await page.waitForTimeout(1000)
  const g = await geometryOf(page, null)
  const perfect = await pressPerfectThenPause(page, testInfo)
  const perfectBase = perfect.visibleFromMs
  for (const age of [0, 10, 60, 100, 200]) {
    const list = await seekAndRead(page, perfectBase + age)
    const j = ofStage(list, 0)
    expect(j, `判定后 ${age} ms 应当有读数`).not.toBeNull()
    expect.soft(Math.abs(j!.ageMs - expectedAgeMs(perfect, age)), `判定后 ${age} ms 的 ageMs（${j!.ageMs}）`).toBeLessThan(AGE_TOL_MS)
    expectLegacyHit(j!, g, g.centreX[0]!, 300 * 1.6, 3, `旧版@${age}`)
  }
  expect(errors, `E2E-3a 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E2E-3b 导入皮肤（ScorePosition 200、skin.ini 的 Hit300g 自定义名）：中心 y = 320，帧用自定义名', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const osk = oskOf('[General]\nName: 20h custom\n\n[Mania]\nKeys: 4\nScorePosition: 200\nHit300g: 20hcustom\n', {
    '20hcustom-0.png': pngOf([255, 128, 0]),
    '20hcustom-1.png': pngOf([0, 128, 255]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, oszOf('fixture-20h-e3b', 4, [{ column: 0, ms: NOTE_A }]))
  await page.waitForTimeout(1000)
  const g = await geometryOf(page, null)
  const perfect = await pressPerfectThenPause(page, testInfo)
  const perfectBase = perfect.visibleFromMs
  for (const age of [0, 60, 100, 150]) {
    const list = await seekAndRead(page, perfectBase + age)
    const j = ofStage(list, 0)
    expect(j, `判定后 ${age} ms 应当有读数`).not.toBeNull()
    expect.soft(Math.abs(j!.ageMs - expectedAgeMs(perfect, age)), `判定后 ${age} ms 的 ageMs（${j!.ageMs}）`).toBeLessThan(AGE_TOL_MS)
    expectLegacyHit(j!, g, g.centreX[0]!, 200 * 1.6, 2, `自定义名@${age}`)
  }
  expect(errors, `E2E-3b 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E2E-4 导入皮肤没有判定贴图：回落成本仓自绘文字，位置与动画仍是旧版件（不回落到 Argon 件，不什么也不显示）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const osk = oskOf('[General]\nName: 20h no judgement\n\n[Mania]\nKeys: 4\nScorePosition: 300\n', {})
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, oszOf('fixture-20h-e4', 4, [{ column: 0, ms: NOTE_A }]))
  await page.waitForTimeout(1000)
  const g = await geometryOf(page, null)
  const perfectBase = (await pressPerfectThenPause(page, testInfo)).visibleFromMs
  for (const age of [0, 60, 100, 200]) {
    const list = await seekAndRead(page, perfectBase + age)
    const j = ofStage(list, 0)
    expect(j, `判定后 ${age} ms 应当有读数（缺贴图时仍要显示自绘文字）`).not.toBeNull()
    expect.soft(j!.text, `判定后 ${age} ms 的文字`).toBe('PERFECT')
    expectLegacyHit(j!, g, g.centreX[0]!, 300 * 1.6, 0, `回落文字@${age}`)
  }
  // 回落的自绘文字真的画在画布上（读数只说渲染器「想画」什么，像素才证明画出来了）：100 ms 时旧版件 alpha 为 1，
  // 文字中心附近应有令牌颜色的像素（旧版文字是 Normal 混合，核心像素 = 颜色）。
  await seekAndRead(page, perfectBase + 100)
  const perfectRgb = await tokenRgb(page, '--judgement-perfect')
  const px = await closestToToken(page, g.centreX[0]!, (g.H - 768 * g.gs) / 2 + 480 * g.gs, perfectRgb)
  testInfo.annotations.push({ type: 'pixel', description: `回落文字：像素最接近 ${px.pixel.join(',')}，逐通道差 ${px.diff}` })
  expect.soft(px.diff, `回落文字的像素（最接近的 ${px.pixel}）与令牌 ${perfectRgb} 的逐通道差`).toBeLessThanOrEqual(PIXEL_TOL)
  expect(errors, `E2E-4 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E2E-5 倒带与快进：seek 到判定之前，读数里没有这条；从判定之前直接快进到很久之后，不冒出旧判定', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, oszOf('fixture-20h-e5', 4, [{ column: 0, ms: NOTE_A }, { column: 1, ms: NOTE_B }]))
  const perfectBase = (await pressPerfectThenPause(page, testInfo)).visibleFromMs
  const meh = (await hitWindowsOf(page)).meh

  // 1) 判定之后正常读一次（确认 Perfect 在栈里、可见）。
  const shown = await seekAndRead(page, perfectBase + 50)
  expect(ofStage(shown, 0)?.text ?? null, '判定之后 50 ms 应当可见').toBe('PERFECT')
  // 2) 倒带：从 Perfect 还可见的时刻倒到判定之前。栈撤销，读数里没有任何判定；旧件也不能留着（M10：未释放的件在这里冒出来）。
  const before = await seekAndRead(page, NOTE_A - 200)
  expect(before, `判定之前的时刻不应有读数（实际 ${JSON.stringify(before.map((j) => ({ stage: j.stage, text: j.text })))}）`).toEqual([])
  // 3) 从判定之前直接快进到它的寿命之外（音符 A + 2000 ms，Miss 还没到）：读数里不能有可见的判定，旧的 Perfect 不冒出来。
  const jumped = await seekAndRead(page, NOTE_A + 2000)
  expect(jumped, '快进到 Perfect 寿命之外，读数里不应有可见的判定').toEqual([])
  // 4) 倒带之后：按下的那一下不会自己重放（栈撤销即真的撤销，seek 不重放输入）；被动的 Miss 按时重新判定、重新出现。
  const afterRewind = await seekAndRead(page, NOTE_B + meh + 100)
  expect(afterRewind.filter((j) => j.text === 'PERFECT'), '倒带撤销的按键不应重放出 Perfect').toEqual([])
  expect(ofStage(afterRewind, 0)?.text ?? null, '被动 Miss 应当按时重新出现').toBe('MISS')

  expect(errors, `E2E-5 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E2E-6 双舞台：2 舞台的谱面，每个舞台各一条，互不清掉', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  // 12K 切成两个舞台（每舞台 6 列）：列 0 在舞台 0，列 6 在舞台 1。两条都是被动 Miss，不需要按键。
  await importOszAndStart(page, oszOf('fixture-20h-e6', 12, [{ column: 0, ms: NOTE_A }, { column: 6, ms: NOTE_A + 200 }]))
  await pauseOnce(page)
  const g = await geometryOf(page)
  const meh = (await hitWindowsOf(page)).meh
  // 舞台 1 的 Miss 之后（它在 NOTE_A + 200 + meh 判定），舞台 0 的那条还在寿命之内：两条都在。
  const both = await seekAndRead(page, NOTE_A + 200 + meh + 50)
  expect(both.length, `两个舞台各恰好一条可见的判定（实际 ${both.map((j) => `舞台${j.stage}:${j.text}`).join('、')}）`).toBe(2)
  const s0 = ofStage(both, 0)
  const s1 = ofStage(both, 1)
  expect(s0, '舞台 0 应当有一条').not.toBeNull()
  expect(s1, '舞台 1 应当有一条').not.toBeNull()
  expect.soft(s0!.text, '舞台 0 的文字').toBe('MISS')
  expect.soft(s1!.text, '舞台 1 的文字').toBe('MISS')
  expect.soft(s0!.visible, '舞台 0 的那条应当可见').toBe(true)
  expect.soft(s1!.visible, '舞台 1 的那条应当可见').toBe(true)
  expect.soft(Math.abs(s0!.ageMs - (NOTE_A + 200 + meh + 50 + SETTLE_MS - (NOTE_A + meh))), `舞台 0 的 ageMs（${s0!.ageMs}）`).toBeLessThan(AGE_TOL_MS)
  expect.soft(Math.abs(s1!.ageMs - (50 + SETTLE_MS)), `舞台 1 的 ageMs（${s1!.ageMs}）`).toBeLessThan(AGE_TOL_MS)
  expectArgonMiss(s0!, g, g.centreX[0]!, '舞台0 Miss')
  expectArgonMiss(s1!, g, g.centreX[1]!, '舞台1 Miss')
  // 舞台 0 寿命到了（800 ms 之后），舞台 1 还在：两个舞台互不清掉，也互不影响寿命。
  const later = await seekAndRead(page, NOTE_A + meh + 850)
  expect.soft(ofStage(later, 0), '舞台 0 寿命到了，不应有可见的判定').toBeNull()
  expect.soft(ofStage(later, 1), '舞台 1 还在寿命之内，应有一条').not.toBeNull()
  expect(errors, `E2E-6 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('同一舞台连判两条：读数只剩后一条（官方 Clear(false) 再 Add，Stage.cs:213-220）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  // 列 0 的 Perfect（按键）与列 1 的被动 Miss 同在舞台 0，Miss 的判定在 Perfect 寿命之内。
  await importOszAndStart(page, oszOf('fixture-20h-e7', 4, [{ column: 0, ms: NOTE_A }, { column: 1, ms: NOTE_A + 200 }]))
  const perfect = await pressPerfectThenPause(page, testInfo)
  const perfectBase = perfect.visibleFromMs
  const meh = (await hitWindowsOf(page)).meh
  expect(perfectBase).toBeLessThan(NOTE_A + 200 + meh)
  const list = await seekAndRead(page, NOTE_A + 200 + meh + 10)
  const onStage0 = list.filter((j) => j.stage === 0)
  expect(onStage0.length, `舞台 0 只应有一条（实际 ${onStage0.map((j) => j.text).join('、')}）`).toBe(1)
  expect(onStage0[0]!.text, '剩下的应当是后判的 Miss').toBe('MISS')
  expect(errors, `连判用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('颜色：内置皮肤 Perfect 与 Good 的文字颜色读像素，等于令牌 --judgement-perfect、--judgement-good（getComputedStyle 现取）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const NOTE_G = 5000
  await importOszAndStart(page, oszOf('fixture-20h-col', 4, [{ column: 0, ms: NOTE_A }, { column: 1, ms: NOTE_G }]))
  const perfectRgb = await tokenRgb(page, '--judgement-perfect')
  const goodRgb = await tokenRgb(page, '--judgement-good')
  const win = await hitWindowsOf(page)
  // Good：按在音符后 (great + good) / 2，判定落在 Great 之外、Good 之内。
  const goodOffset = (win.great + win.good) / 2
  // 两次按键必须在同一次调用里派发（47j）：派发落在半窗之外时，这个 helper 会退到选歌页整局重开，分开两次调用的话，第二次的重开会把第一次已经判出的 Perfect 一起丢掉
  // （本机 ×10 里 2 次红在「应当判出 Perfect」，那两次的 annotation 都是第一次派发 ok、第二次派发 invalid 后重开）。一次调用里任何一次越界都整体重开，两条判定总是同一局的。
  await playCirclesPreciselyUntilTimedIn(
    page,
    [
      { kind: 'key', timeMs: NOTE_A, code: MANIA_KEY_CODES[0]!, key: 'd' },
      { kind: 'key', timeMs: NOTE_G + goodOffset, code: MANIA_KEY_CODES[1]!, key: 'f' },
    ],
    testInfo,
    { maxOvershootMs: 5 },
  )
  await pauseOnce(page)
  const entries = await judgedEntries(page)
  const perfect = entries.find((e) => e.type === HitResult.Perfect)
  const good = entries.find((e) => e.type === HitResult.Good)
  expect(perfect, '应当判出 Perfect').toBeDefined()
  expect(good, `应当判出 Good（偏移 ${goodOffset} ms）`).toBeDefined()

  const g = await geometryOf(page)
  const centreX = g.centreX[0]!
  const centreY = g.hitLineY - 180 * g.gs
  // 先读 Good 再读 Perfect：读 Perfect 要倒带到它的时刻，倒带会撤销之后的按键（Good），所以从新到旧读。
  for (const [label, entry, rgb] of [
    ['Good', good!, goodRgb],
    ['Perfect', perfect!, perfectRgb],
  ] as const) {
    const list = await seekAndRead(page, entry.visibleFromMs)
    const j = ofStage(list, 0)
    expect(j?.text, `${label} 的文字`).toBe(label === 'Perfect' ? 'PERFECT' : 'GOOD')
    // 读数的 tint 来自渲染器里的令牌（`create()` 里 getPropertyValue 取的同一个值）：允许 ±2 的取整差。
    const tint = j!.tint
    const tintRgb: Rgb = [(tint >> 16) & 255, (tint >> 8) & 255, tint & 255]
    testInfo.annotations.push({ type: 'colour', description: `${label}: 读数 tint=${tintRgb.join(',')}，令牌=${rgb.join(',')}` })
    expect.soft(Math.max(...tintRgb.map((c, i) => Math.abs(c - rgb[i]!))), `${label} 读数的 tint ${tintRgb} 应等于令牌 ${rgb}`).toBeLessThanOrEqual(2)
    const pixel = await closestToToken(page, centreX, centreY, rgb)
    testInfo.annotations.push({ type: 'colour', description: `${label}: 像素最接近 ${pixel.pixel.join(',')}，逐通道差 ${pixel.diff}` })
    await testInfo.attach(`${label}-stage`, { body: pixel.png, contentType: 'image/png' })
    expect.soft(pixel.diff, `${label} 文字的像素（最接近的 ${pixel.pixel}）与令牌 ${rgb} 的逐通道差`).toBeLessThanOrEqual(PIXEL_TOL)
  }
  expect(errors, `颜色用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})
