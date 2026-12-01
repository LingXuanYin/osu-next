// 48e：内置外观的鼓卷与摇铃在 kiai 拍上闪；导入旧版皮肤的命中爆炸按帧序列播——端到端 spec（真实入口：首页 → 选歌 → 开始，真实键盘输入，读 `window.__owTaikoEffects` 的逐帧录像）。
//
// 合同：`.scratch/rebuild/issues/48e-taiko-missing-hit-effects.md` 文末 Agent Brief。
// 断言纪律：期望值全部由本文件手写的官方公式算（自变量是帧里读到的 `trackTimeMs` 与 ruleset 的判定时刻），不 import 产品里的曲线或帧序号函数；读数是真实 Pixi 状态
// （闪层 alpha 取自闪层 Graphics 本身、帧序号取自爆炸精灵上真实的贴图在帧表里的位置、宽取自精灵的世界包围盒）。
//
// 官方（`pinned-b11b274d`）：
//   kiai 闪 `ArgonCirclePiece.cs:22`（提前 80 ms）、`:24`（0.15）、`:103-115`（只在 Idle 时闪，0.75 拍 OutSine 淡出），`:88`（命中白闪只给 `Hit`）；
//   鼓卷 `ArgonElongatedCirclePiece.cs:10`、摇铃 `ArgonSwellCirclePiece.cs:13` 都继承 `ArgonCirclePiece`。
//   旧版爆炸 `TaikoLegacySkinTransformer.cs:30`（判定文字的门只看单张 `taiko-hit300`）、`:171-190`（`GetAnimation(名, true, false)`）；
//   `LegacySkinExtensions.cs:58-109`（`-0` 起的帧序列优先）、`:225-240`（帧长 1000/60）；`LegacyHitExplosion.cs:65-75`（从第 0 帧起播，帧数 > 1 不缩放）。
//
// 夹具（自造，非社区谱面，纯 ASCII）：120 BPM（拍长 500 ms）。
//   T1：kiai 2000–4400（拍 2000、2500、3000、3500、4000 是 kiai 拍），鼓卷 2100–3100（不按），摇铃 3300–3700（不按，3700 判漏），垫场咚 5500。
//   T2：无 kiai，咚 3000（按在 +4 ms → Great），垫场咚 5500；皮肤只带 `taiko-hit300-0/1/2`（红 128 / 绿 100 / 蓝 80 px 见方），没有单张 `taiko-hit300`。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { getStageBox, importOszAndStart, importSkinViaSettings } from './helpers/catch19f-page'
import { waitUntilTrackTime } from './helpers/gameplayReady'
import { buildOsz } from './helpers/visibility22h'
import { buildSolidColorPng, buildTaikoSkinOskFiles } from './helpers/skin39d'
import type { TaikoEffectsSnapshot } from '../src/modes/taiko/effectsHook.ts'
import type { FailDropSnapshot } from '../src/modes/shared/failDropHook.ts'

// ---------------------------------------------------------------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------------------------------------------------------------

const BEAT_MS = 500
const KIAI = { start: 2000, end: 4400 } as const
const ROLL = { start: 2100, end: 3100 } as const
const SWELL = { start: 3300, end: 3700 } as const
const GREAT_AT = 3000

/** HitResult 的数值（`src/scoring/hitResult.ts` 的 `as const` 表）：Great 5。这里写死，不 import。 */
const RESULT_GREAT = 5

function osuText(title: string, timingLines: readonly string[], objectLines: readonly string[]): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:48e
ArtistUnicode:48e
Creator:48e
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-48500

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
${timingLines.join('\n')}

[HitObjects]
${objectLines.join('\n')}
`
}

const hitLine = (t: number): string => `256,192,${t},1,0,0:0:0:0:`

/** T1：kiai 段里一条鼓卷与一个摇铃（见文件头）。鼓卷长 280 px = 1000 ms × (1.4 × 100 / 500) px/ms。 */
function buildKiaiOsz(): Buffer {
  const timing = [`0,${BEAT_MS},4,1,0,100,1,0`, `${KIAI.start},-100,4,1,0,100,0,1`, `${KIAI.end},-100,4,1,0,100,0,0`]
  const objects = [`256,192,${ROLL.start},2,0,L|536:192,1,280`, `256,192,${SWELL.start},12,0,${SWELL.end},0:0:0:0:`, hitLine(5500)]
  return buildOsz('fixture-48e-kiai', osuText('48e Taiko Kiai Flash', timing, objects), 6500)
}

/** T2：一个咚（Great），没有 kiai。 */
function buildExplosionOsz(): Buffer {
  return buildOsz('fixture-48e-explosion', osuText('48e Taiko Explosion Frames', [`0,${BEAT_MS},4,1,0,100,1,0`], [hitLine(GREAT_AT), hitLine(5500)]), 6500)
}

/** 只带帧序列的旧版爆炸（没有单张）：每帧不同色、不同大小，帧序号与每帧尺寸都能从读数里分辨出来。 */
const FRAME_SIZES = [128, 100, 80] as const
function buildFramesOnlySkin(): Buffer {
  const colours: [number, number, number, number][] = [
    [255, 0, 0, 255],
    [0, 255, 0, 255],
    [0, 0, 255, 255],
  ]
  const files: Record<string, Buffer> = {}
  FRAME_SIZES.forEach((size, i) => {
    files[`taiko-hit300-${i}.png`] = buildSolidColorPng(size, size, colours[i]!)
  })
  return buildTaikoSkinOskFiles(files)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 页面侧：录像机、按键、ruleset
// ---------------------------------------------------------------------------------------------------------------------------------

interface Frame {
  readonly fx: TaikoEffectsSnapshot
  readonly fail: FailDropSnapshot | null
}

async function startRecording(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __owRec?: unknown[]; __owRecStop?: boolean; __owTaikoEffects?: () => unknown; __owFailObjects?: () => unknown }
    w.__owRec = []
    w.__owRecStop = false
    const loop = (): void => {
      const fx = w.__owTaikoEffects?.()
      if (fx) w.__owRec!.push({ fx, fail: w.__owFailObjects?.() ?? null })
      if (!w.__owRecStop) requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
}

async function stopRecording(page: Page): Promise<Frame[]> {
  await page.evaluate(() => {
    ;(window as unknown as { __owRecStop?: boolean }).__owRecStop = true
  })
  return page.evaluate(() => (window as unknown as { __owRec: Frame[] }).__owRec)
}

/** 页面里用 setTimeout 轮询谱面时钟到点即按（rAF 轮询会超调一帧，见 18b 同名函数）。 */
async function tapAt(page: Page, key: string, targetMs: number): Promise<void> {
  await page.evaluate(
    (t) =>
      new Promise<void>((resolve, reject) => {
        const w = window as unknown as { __owCurrentTrackTimeMs: () => number }
        const poll = (): void => {
          const now = w.__owCurrentTrackTimeMs()
          if (!Number.isFinite(now)) reject(new Error('tapAt：__owCurrentTrackTimeMs 没有有限读数'))
          else if (now >= t) resolve()
          else setTimeout(poll, 1)
        }
        poll()
      }),
    targetMs,
  )
  await page.keyboard.press(key)
}

interface RulesetReading {
  readonly kind: string
  readonly time: number
  readonly result: number | null
  readonly judged: boolean
  readonly judgedAtMs: number | null
  readonly containerJudgedAtMs: number | null
}

async function readRuleset(page: Page): Promise<RulesetReading[]> {
  const r = await page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => { objectStates: Record<string, unknown>[] } | null }).__owGameplayRuleset?.()
    if (!rs) return null
    return rs.objectStates.map((o) => ({
      kind: o.kind as string,
      time: o.time as number,
      result: (o.result as number | null | undefined) ?? null,
      judged: o.judged === true,
      judgedAtMs: (o.judgedAtMs as number | null | undefined) ?? null,
      containerJudgedAtMs: (o.containerJudgedAtMs as number | null | undefined) ?? null,
    }))
  })
  expect(r, '钩子 __owGameplayRuleset 应存在').not.toBeNull()
  return r!
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 官方公式（手写）
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * `ArgonCirclePiece.cs:103-115` + `BeatSyncedContainer.cs:107-150`：t 时刻最近一次触发的拍 b = floor((t + 80) / 拍长) × 拍长（本夹具红线在 0），
 * 闪起点 f = b − 80；b 是 kiai 拍时 alpha = 0.15 · (1 − sin(π/2 · τ / (0.75 · 拍长)))，τ = t − f ∈ [0, 0.75 · 拍长)，否则 0。
 * 非 kiai 拍不碰变换（`:105-106`），而上一拍的淡出（375 ms）总在下一拍的闪起点（500 ms 后）之前结束，所以最近一拍不是 kiai 时恒 0。
 */
function beatOf(t: number): { beat: number; flashStart: number; kiai: boolean } {
  const beat = Math.floor((t + 80) / BEAT_MS) * BEAT_MS
  return { beat, flashStart: beat - 80, kiai: beat >= KIAI.start && beat < KIAI.end }
}

function kiaiFlash(t: number): number {
  const { flashStart, kiai } = beatOf(t)
  if (!kiai) return 0
  const tau = t - flashStart
  const fade = 0.75 * BEAT_MS
  return tau >= 0 && tau < fade ? 0.15 * (1 - Math.sin((Math.PI / 2) * (tau / fade))) : 0
}

const SIXTY_FRAME_MS = 1000 / 60

function expectClose(actual: number, expected: number, tol: number, what: string): void {
  expect(Math.abs(actual - expected), `${what}：期望 ${expected}，实际 ${actual}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// T1 内置外观：鼓卷与摇铃的 kiai 闪
// ---------------------------------------------------------------------------------------------------------------------------------

test('48e T1：内置外观——未判定的鼓卷与摇铃在 kiai 拍上闪（拍前 80 ms 起 0.15，0.75 拍 OutSine 淡到 0），非 kiai 拍与判定之后恒为 0，没有 0.9 的命中白闪', { tag: '@gpu' }, async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildKiaiOsz(), 'fixture-48e-kiai')
  await startRecording(page)
  await waitUntilTrackTime(page, SWELL.end + 500)
  const rs = await readRuleset(page)
  const frames = await stopRecording(page)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  expect(frames.length, '录像应有足够的帧').toBeGreaterThan(100)

  const iRoll = rs.findIndex((o) => o.kind === 'drumroll')
  const iSwell = rs.findIndex((o) => o.kind === 'swell')
  expect(iRoll, 'ruleset 里应有鼓卷').toBeGreaterThanOrEqual(0)
  expect(iSwell, 'ruleset 里应有摇铃').toBeGreaterThanOrEqual(0)
  const rollJudged = rs[iRoll]!.containerJudgedAtMs
  const swellJudged = rs[iSwell]!.judged ? SWELL.end : null
  expect(rollJudged, '鼓卷应在结束时判定（容器判定）').not.toBeNull()
  expect(swellJudged, '摇铃没按，结束时判漏').not.toBeNull()

  const check = (name: string, rows: { t: number; flash: number | null }[], judgedAt: number): void => {
    expect(rows.length, `${name} 应有读数`).toBeGreaterThan(50)
    // 物件进场之前的拍它收不到（官方只在存活时收到拍，见 18b S4）：闪起点早于首读 − 45 ms 的拍必不闪，晚于首读的拍按公式，中间不判。
    const firstSeen = rows[0]!.t
    let peak = 0
    let kiaiChecked = 0
    let plainChecked = 0
    let judgedChecked = 0
    for (const { t, flash } of rows) {
      expect(flash, `${name} 内置外观应有闪层读数（t=${t}）`).not.toBeNull()
      const { beat, flashStart, kiai } = beatOf(t)
      if (t >= judgedAt) {
        // 判定之后恒 0（`:108-109` 只在 Idle 时闪；命中白闪只给 Hit，`:88`）。判定那一帧可能晚一帧（判定在 ruleset 的同一帧更新里），留 20 ms。
        if (t >= judgedAt + 20) {
          expectClose(flash!, 0, 1e-6, `${name} 判定之后不闪（t=${t}，拍 ${beat}）`)
          if (kiaiFlash(t) > 0) judgedChecked++
        }
        continue
      }
      if (flashStart < firstSeen - 45) expectClose(flash!, 0, 1e-6, `${name} 进场之前的拍不闪（t=${t}，拍 ${beat}，首读 ${firstSeen}）`)
      else if (flashStart >= firstSeen) {
        expectClose(flash!, kiaiFlash(t), 4e-3, `${name} kiai 闪（t=${t}，拍 ${beat}${kiai ? '，kiai' : '，非 kiai'}）`)
        if (kiai) kiaiChecked++
        else plainChecked++
        peak = Math.max(peak, flash!)
      }
    }
    expect(kiaiChecked, `${name} 应核过足够多 kiai 拍上的帧`).toBeGreaterThan(20)
    expect(plainChecked, `${name} 应核过非 kiai 拍上的帧`).toBeGreaterThan(5)
    expect(judgedChecked, `${name} 应核过「判定之后、公式本该还在闪」的帧`).toBeGreaterThan(0)
    expect(peak, `${name} 应读到接近 0.15 的峰值`).toBeGreaterThan(0.1)
    expect(peak, `${name} 不应出现 0.9 的命中白闪`).toBeLessThanOrEqual(0.15 + 1e-6)
  }

  check(
    '鼓卷',
    frames.flatMap((f) => f.fx.drumRolls.filter((d) => d.index === iRoll).map((d) => ({ t: f.fx.trackTimeMs, flash: d.flashAlpha }))),
    rollJudged!,
  )
  check(
    '摇铃',
    frames.flatMap((f) => f.fx.swells.filter((s) => s.index === iSwell).map((s) => ({ t: f.fx.trackTimeMs, flash: s.flashAlpha }))),
    swellJudged!,
  )
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T2 只带帧序列的旧版爆炸
// ---------------------------------------------------------------------------------------------------------------------------------

test('48e T2：皮肤只带 taiko-hit300-0..2（没有单张）——Great 爆炸用旧版图，帧序号 floor(τ / (1000/60)) 走到 2 停住、每帧尺寸随这一帧、没有缩放动画；判定文字照常显示', { tag: '@gpu' }, async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFramesOnlySkin(), 'fixture-48e-frames.osk')
  await importOszAndStart(page, buildExplosionOsz(), 'fixture-48e-explosion')
  const stage = await getStageBox(page)
  // 1 个官方单位 = barHeight / 200 px（`TaikoPlayfieldAdjustmentContainer.cs:36-56`）。
  let relativeHeight = 200 / 768
  const aspect = stage.width / stage.height
  if (aspect > 16 / 9) relativeHeight *= aspect / (16 / 9)
  else if (aspect < 5 / 4) relativeHeight *= aspect / (5 / 4)
  const unit = (stage.height * Math.min(relativeHeight, 1 / 3)) / 200

  await startRecording(page)
  await tapAt(page, 'f', GREAT_AT + 4)
  await waitUntilTrackTime(page, GREAT_AT + 600)
  const rs = await readRuleset(page)
  const frames = await stopRecording(page)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  const iHit = rs.findIndex((o) => o.kind === 'hit' && o.time === GREAT_AT)
  expect(rs[iHit]?.result, '应判 Great').toBe(RESULT_GREAT)

  const explosions = frames.flatMap((f) => f.fx.explosions.filter((e) => e.index === iHit).map((e) => ({ t: f.fx.trackTimeMs, e })))
  expect(explosions.length, '应读到爆炸').toBeGreaterThanOrEqual(5)
  const seen = new Set<number>()
  for (const { t, e } of explosions) {
    expect(e.style, '有 taiko-hit300-0：Great 爆炸是旧版').toBe('legacy')
    const tau = t - e.judgedAtMs
    const position = tau / SIXTY_FRAME_MS
    // 帧边界上 ±1e-3 帧以内不判（浮点）。
    if (Math.abs(position - Math.round(position)) < 1e-3) continue
    const want = Math.min(2, Math.floor(position))
    expect(e.frameIndex, `帧序号（τ=${tau.toFixed(2)}）`).toBe(want)
    seen.add(e.frameIndex)
    expectClose(e.containerScale, 1, 1e-6, `帧数 > 1 不缩放（τ=${tau.toFixed(1)}）`)
    expectClose(e.diameterPx, FRAME_SIZES[want]! * unit, 0.5, `第 ${want} 帧的显示宽 = 这一帧的贴图宽 × 单位（τ=${tau.toFixed(1)}）`)
    // 包络照旧：120 ms 线性淡入、180 ms 线性淡出（`LegacyHitExplosion.cs:68`）。
    const envelope = tau < 120 ? tau / 120 : Math.max(0, 1 - (tau - 120) / 180)
    expectClose(e.alpha, envelope, 3e-3, `旧版爆炸包络（τ=${tau.toFixed(1)}）`)
  }
  expect(seen.has(2), '应读到停在最后一帧').toBe(true)
  const lastFrames = explosions.filter(({ t, e }) => t - e.judgedAtMs > 3 * SIXTY_FRAME_MS)
  expect(lastFrames.length, '三帧之后仍应有读数（停在第 2 帧）').toBeGreaterThan(3)

  const texts = frames.flatMap((f) => f.fail?.judgementTexts ?? [])
  expect(texts.length, '判定文字的门只看单张 taiko-hit300：只带帧序列时判定文字照常显示').toBeGreaterThan(0)
})
