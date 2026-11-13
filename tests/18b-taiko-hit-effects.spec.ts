// 18b：taiko 命中特效——端到端 spec（真实入口：首页 → 选歌 → 开始，真实键盘输入，读 `window.__owTaikoEffects` 的逐帧录像）。
//
// 做法：页面里挂一个 rAF 录像机，每一帧存一份 `__owTaikoEffects()`（以及可见性钩子里每个物件的 x、失败钩子的读数）；测试在谱面时钟上定时按键，
// 播完之后在 Node 里逐帧与官方公式对。**期望值全部由本文件自己的公式算**，取的自变量是帧里读到的 `trackTimeMs` 与 ruleset 的判定时刻；
// 不 import 产品里的曲线 / 颜色 / 缓动函数（产品代码只以类型出现）。读数是真实 Pixi 状态（层名取自容器的真实父级，alpha / 缩放 / 宽取自真实对象）。
//
// 官方（`pinned-b11b274d`；命中动画开关与随倍速照 `fetched-fc819e0`）：
//   命中变换 `DrawableHit.cs:169-205`（起点 = 判定时刻 `DrawableHitObject.cs:688`）；Argon 爆炸 `ArgonHitExplosion.cs:46-85`；kiai 闪 `ArgonCirclePiece.cs:22-24,55,103-113`；
//   小节线 `DrawableBarLine.cs:24,66-70` + `ArgonBarLine.cs:41,78-79`；鼓卷颜色 `DrawableDrumRoll.cs:30,70-71,140-153,166-175,187-206`；
//   代理层 `TaikoPlayfield.cs:157,168` + `DrawableHit.cs:163-175` + `DrawableSwell.cs:26,187-190`；飞出的小音符 `DrawableFlyingHit.cs`、`TaikoPlayfield.cs:306-313,332-333`；
//   旧版：`LegacyBarLine.cs`、`LegacyHitExplosion.cs`、`TaikoLegacySkinTransformer.cs:30,96-103,165-190`。
//
// 夹具（自造，非社区谱面，纯 ASCII）：120 BPM（拍长 500 ms，小节 2000 ms，大节每 4 小节：0 / 8000 / 16000），整首 kiai，SM 1.4，SV 1，OD 5（Great ±35 ms，Ok ±80 ms），HP 0。
//   4000 咚（按在 +4 ms → Great）；6000 咚（按在 +55 ms → Ok）；8000 咔 + 大音符（按咔键 D 与 K 相继 → Great + 第二击）；9000 咚（不按 → 漏判）；
//   10000–12000 鼓卷（前 8 个 tick 交替按咚 F / 咔 D，之后不按）；14000–16000 摇铃（不按）；18000 咚（垫场）。
//
// 用例：整局录像一条（S1 爆炸亮度、S2 大音符外环、S3 命中变换、S4 kiai 闪、S5 小节线、S6 鼓卷颜色与淡出、S7 代理层、S8 飞出的小音符；八步各自独立判）；
// T2 命中动画开关与设置抽屉两行；T3 DT 倍速；T4 失败时代理层；T5 旧版小节线与爆炸。「拔线即红」由 /tdd 的先红后绿满足（CLAUDE.md「计划与流程」），不另建变异副本。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { getStageBox, importOszAndStart, importSkinViaSettings } from './helpers/catch19f-page'
import { waitForGameplayPlaying, waitUntilTrackTime } from './helpers/gameplayReady'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { buildOsz } from './helpers/visibility22h'
import { buildSolidColorPng, buildTaikoSkinOskFiles } from './helpers/skin39d'
import type { TaikoEffectsSnapshot } from '../src/modes/taiko/effectsHook.ts'
import type { FailDropSnapshot } from '../src/modes/shared/failDropHook.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

// ---------------------------------------------------------------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------------------------------------------------------------

const FX = {
  n1: 4000,
  n2: 6000,
  n3: 8000,
  n4: 9000,
  rollStart: 10000,
  rollEnd: 12000,
  swellStart: 14000,
  swellEnd: 16000,
  tail: 18000,
  audioMs: 19500,
} as const

/** HitResult 的数值（`src/scoring/hitResult.ts` 的 `as const` 表）：Miss 1、Ok 3、Great 5、SmallBonus 11、LargeBonus 12。这里写死，不 import。 */
const RESULT = { miss: 1, ok: 3, great: 5, smallBonus: 11, largeBonus: 12 } as const

function osuText(title: string, objectLines: readonly string[], hp: number): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:18b
ArtistUnicode:18b
Creator:18b
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-18600

[Difficulty]
HPDrainRate:${hp}
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,1

[HitObjects]
${objectLines.join('\n')}
`
}

const hitLine = (t: number, sound = 0): string => `256,192,${t},1,${sound},0:0:0:0:`

/** 完整夹具（见文件头）。 */
function buildFullOsz(): Buffer {
  const lines = [
    hitLine(FX.n1),
    hitLine(FX.n2),
    hitLine(FX.n3, 6), // whistle(2) = 咔，finish(4) = 大音符
    hitLine(FX.n4),
    `256,192,${FX.rollStart},2,0,L|816:192,1,560`, // 560 px / (1.4 × 100 / 500 px/ms) = 2000 ms
    `256,192,${FX.swellStart},12,0,${FX.swellEnd},0:0:0:0:`,
    hitLine(FX.tail),
  ]
  return buildOsz('fixture-18b-full', osuText('18b Taiko Hit Effects', lines, 0), FX.audioMs)
}

/** 简短夹具：4000 一个咚、9000 一个垫场。 */
function buildSimpleOsz(): Buffer {
  return buildOsz('fixture-18b-simple', osuText('18b Taiko Hit Effects Simple', [hitLine(4000), hitLine(9000)], 0), 10500)
}

/** D329 失败夹具：同 21e S9（HP 10、不按键）：鼓卷 1000 起长 700 px、摇铃 1000–3400、打击音符 1000 起每 400 ms 六个与 3300 一个。 */
function buildFailOsz(): Buffer {
  const lines = [
    '256,192,1000,2,0,L|956:192,1,700',
    '256,192,1000,12,0,3400,0:0:0:0:',
    ...Array.from({ length: 6 }, (_, i) => hitLine(1000 + i * 400)),
    hitLine(3300),
  ]
  return buildOsz('fixture-18b-fail', osuText('18b Taiko Fail Proxy', lines, 10), 8000)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 页面侧：录像机、按键
// ---------------------------------------------------------------------------------------------------------------------------------

interface Frame {
  readonly fx: TaikoEffectsSnapshot
  readonly fail: FailDropSnapshot | null
  readonly objs: readonly { readonly kind: string; readonly time: number; readonly x: number }[]
}

async function startRecording(page: Page, withFail = false): Promise<void> {
  await page.evaluate((wantFail) => {
    const w = window as unknown as {
      __owRec?: unknown[]
      __owRecStop?: boolean
      __owTaikoEffects?: () => unknown
      __owVisibility?: () => { objects: { kind: string; time: number; x: number }[] } | null
      __owFailObjects?: () => unknown
    }
    w.__owRec = []
    w.__owRecStop = false
    const loop = (): void => {
      const fx = w.__owTaikoEffects?.()
      if (fx) {
        const vis = w.__owVisibility?.()
        w.__owRec!.push({
          fx,
          fail: wantFail ? (w.__owFailObjects?.() ?? null) : null,
          objs: vis ? vis.objects.map((o) => ({ kind: o.kind, time: o.time, x: o.x })) : [],
        })
      }
      if (!w.__owRecStop) requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  }, withFail)
}

async function stopRecording(page: Page): Promise<Frame[]> {
  await page.evaluate(() => {
    ;(window as unknown as { __owRecStop?: boolean }).__owRecStop = true
  })
  return page.evaluate(() => (window as unknown as { __owRec: Frame[] }).__owRec)
}

/** 页面里用 setTimeout 轮询谱面时钟到点即返回（rAF 轮询在本机约 32 Hz，超调一帧会让按键落出判定窗，见 18g 的同名函数）。 */
async function waitUntilTrackTimePrecise(page: Page, targetMs: number): Promise<number> {
  return page.evaluate(
    (t) =>
      new Promise<number>((resolve, reject) => {
        const w = window as unknown as { __owCurrentTrackTimeMs: () => number }
        const poll = (): void => {
          const now = w.__owCurrentTrackTimeMs()
          if (!Number.isFinite(now)) reject(new Error('waitUntilTrackTimePrecise：__owCurrentTrackTimeMs 没有有限读数'))
          else if (now >= t) resolve(now)
          else setTimeout(poll, 1)
        }
        poll()
      }),
    targetMs,
  )
}

async function tapAt(page: Page, key: string, targetMs: number): Promise<void> {
  await waitUntilTrackTimePrecise(page, targetMs)
  await page.keyboard.press(key)
}

/** 同时按下两个键（大音符的第二击要在 30 ms 内、第一个键还按着时按另一个同色键）。 */
async function chordAt(page: Page, keys: readonly [string, string], targetMs: number): Promise<void> {
  await waitUntilTrackTimePrecise(page, targetMs)
  await page.keyboard.down(keys[0])
  await page.keyboard.down(keys[1])
  await page.keyboard.up(keys[0])
  await page.keyboard.up(keys[1])
}

interface RulesetReading {
  readonly kind: string
  readonly time: number
  readonly endTime: number | null
  readonly result: number | null
  readonly judgedAtMs: number | null
  readonly strongResult: number | null
  readonly strongJudgedAtMs: number | null
  readonly containerJudgedAtMs: number | null
  readonly ticks: readonly { readonly time: number; readonly hitWindowMs: number; readonly judged: boolean; readonly result: number | null; readonly judgedAtMs: number | null }[] | null
}

async function readRuleset(page: Page): Promise<RulesetReading[]> {
  const r = await page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => { objectStates: Record<string, unknown>[] } | null }).__owGameplayRuleset?.()
    if (!rs) return null
    return rs.objectStates.map((o) => ({
      kind: o.kind as string,
      time: o.time as number,
      endTime: (o.endTime as number | undefined) ?? null,
      result: (o.result as number | null | undefined) ?? null,
      judgedAtMs: (o.judgedAtMs as number | null | undefined) ?? null,
      strongResult: (o.strongResult as number | null | undefined) ?? null,
      strongJudgedAtMs: (o.strongJudgedAtMs as number | null | undefined) ?? null,
      containerJudgedAtMs: (o.containerJudgedAtMs as number | null | undefined) ?? null,
      ticks: Array.isArray(o.ticks)
        ? (o.ticks as { time: number; hitWindowMs: number; judged: boolean; result: number | null; judgedAtMs: number | null }[]).map((t) => ({
            time: t.time,
            hitWindowMs: t.hitWindowMs,
            judged: t.judged,
            result: t.result,
            judgedAtMs: t.judgedAtMs,
          }))
        : null,
    }))
  })
  expect(r, '钩子 __owGameplayRuleset 应存在').not.toBeNull()
  return r!
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 官方公式（手写；`pinned-b11b274d` / `fetched-fc819e0`）
// ---------------------------------------------------------------------------------------------------------------------------------

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)
const outQuint = (p: number): number => 1 - Math.pow(1 - p, 5)
const outQuad = (p: number): number => p * (2 - p)

/** `DrawableHit.UpdateHitStateTransforms`（命中、动画开）：L = 300 × (rateAdjusted ? 1 : rate)。 */
function hitCurve(tau: number, rate = 1, rateAdjusted = true): { alpha: number; scale: number; offsetUnits: number; flash: number } {
  const L = 300 * (rateAdjusted ? 1 : rate)
  const offsetUnits = tau <= L ? -200 * outQuad(tau / L) : -200 + 600 * Math.pow(clamp01((tau - L) / (2 * L)), 2)
  return {
    alpha: 1 - clamp01(tau / 800),
    scale: 1 - 0.2 * outQuad(clamp01(tau / (2 * L))),
    offsetUnits,
    flash: 0.9 * (1 - outQuint(clamp01(tau / 500))),
  }
}

/** `ArgonHitExplosion.cs:69-77`。 */
const greatExplosionAlpha = (tau: number): number => (tau < 30 ? Math.pow(tau / 30, 2) : 1 - outQuint(clamp01((tau - 30) / 450)))
const okExplosionAlpha = (tau: number): number => (tau < 30 ? 0.2 * Math.pow(tau / 30, 2) : 0.2 * (1 - outQuint(clamp01((tau - 30) / 200))))

/** 1 个官方单位 = barHeight / 200 px；barHeight 的官方公式（`TaikoPlayfieldAdjustmentContainer.cs:36-56`）。 */
function officialBarHeight(width: number, height: number): number {
  let relativeHeight = 200 / 768
  const aspect = width / height
  if (aspect > 16 / 9) relativeHeight *= aspect / (16 / 9)
  else if (aspect < 5 / 4) relativeHeight *= aspect / (5 / 4)
  return height * Math.min(relativeHeight, 1 / 3)
}

// 鼓卷颜色（`DrawableDrumRoll.cs:30,70-71,140-153,187-206`；框架 `Interpolation.ValueAt` 在线性光里插值）。
const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const toSrgb = (c: number): number => (c < 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)
const linearOf = (hex: number): [number, number, number] => [toLinear(((hex >> 16) & 0xff) / 255), toLinear(((hex >> 8) & 0xff) / 255), toLinear((hex & 0xff) / 255)]
const IDLE = linearOf(0xeeaa00) // YellowDark
const ENGAGED = linearOf(0xcc6600) // YellowDarker

function rollColourChannels(judgements: readonly { at: number; hit: boolean }[], t: number): [number, number, number] {
  const mix = (a: [number, number, number], b: [number, number, number], f: number): [number, number, number] => [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])]
  let hits = 0
  let from = IDLE
  let to = IDLE
  let at = -Infinity
  const at100 = (x: number): [number, number, number] => {
    const e = x - at
    return e <= 0 ? from : e >= 100 ? to : mix(from, to, e / 100)
  }
  for (const j of [...judgements].sort((a, b) => a.at - b.at)) {
    if (j.at > t) break
    hits = Math.min(5, Math.max(0, hits + (j.hit ? 1 : -1)))
    from = at100(j.at)
    to = mix(IDLE, ENGAGED, hits / 5)
    at = j.at
  }
  const v = at100(t)
  return [Math.round(toSrgb(v[0]) * 255), Math.round(toSrgb(v[1]) * 255), Math.round(toSrgb(v[2]) * 255)]
}

const channelsOf = (hex: number): [number, number, number] => [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff]

function expectClose(actual: number, expected: number, tol: number, what: string): void {
  expect(Math.abs(actual - expected), `${what}：期望 ${expected}，实际 ${actual}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// T1 整局录像：S1–S8
// ---------------------------------------------------------------------------------------------------------------------------------

test('18b：真实游玩一局 taiko，逐帧对官方——爆炸亮度、大音符外环、命中变换、kiai 闪、小节线、鼓卷颜色与淡出、代理层、飞出的小音符', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFullOsz(), 'fixture-18b-full')
  const stage = await getStageBox(page)
  const barHeight = officialBarHeight(stage.width, stage.height)
  const unit = barHeight / 200

  // 八个步骤各自独立：一步红不挡住后面的步骤，最后一起报（端到端拔线时能一次看出每一根各红在哪一步）。
  const redSteps: string[] = []
  const step = async (name: string, fn: () => Promise<void>): Promise<void> => {
    try {
      await test.step(name, fn)
    } catch (e) {
      redSteps.push(`${name.split(' ')[0]}：${(e as Error).message.split('\n')[0]}`)
    }
  }

  const ruleBefore = await readRuleset(page)
  const rollTicks = ruleBefore.find((o) => o.kind === 'drumroll')!.ticks!
  expect(rollTicks.length, '鼓卷应有足够多的 tick').toBeGreaterThanOrEqual(12)

  await startRecording(page)
  await tapAt(page, 'f', FX.n1 + 4)
  await tapAt(page, 'j', FX.n2 + 55)
  await chordAt(page, ['d', 'k'], FX.n3 + 4)
  // 鼓卷：前 8 个 tick 各在 tick 之后 12 ms 交替按咚 F、咔 D，之后不按。
  for (let k = 0; k < 8; k++) await tapAt(page, k % 2 === 0 ? 'f' : 'd', rollTicks[k]!.time + 12)
  await waitUntilTrackTime(page, FX.swellEnd + 600)
  const rs = await readRuleset(page)
  const frames = await stopRecording(page)
  expect(frames.length, '录像应有足够的帧').toBeGreaterThan(200)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])

  const idx = (time: number, kind = 'hit'): number => {
    const i = rs.findIndex((o) => o.time === time && o.kind === kind)
    expect(i, `ruleset 里应有 ${kind}@${time}`).toBeGreaterThanOrEqual(0)
    return i
  }
  const [i1, i2, i3, i4, iRoll, iSwell] = [idx(FX.n1), idx(FX.n2), idx(FX.n3), idx(FX.n4), idx(FX.rollStart, 'drumroll'), idx(FX.swellStart, 'swell')]
  const hitReadings = (i: number): { t: number; h: Frame['fx']['hits'][number] }[] => frames.flatMap((f) => f.fx.hits.filter((h) => h.key === `hit:${i}`).map((h) => ({ t: f.fx.trackTimeMs, h })))
  const explosionReadings = (i: number): { t: number; e: Frame['fx']['explosions'][number] }[] => frames.flatMap((f) => f.fx.explosions.filter((e) => e.index === i).map((e) => ({ t: f.fx.trackTimeMs, e })))

  // 判定结果本身（真实输入产生的）：N1 Great、N2 Ok、N3 Great + 第二击、N4 漏判。
  expect(rs[i1]!.result, 'N1 应判 Great').toBe(RESULT.great)
  expect(rs[i2]!.result, 'N2 应判 Ok（按在 +55 ms，Great 窗 35、Ok 窗 80）').toBe(RESULT.ok)
  expect(rs[i3]!.result, 'N3 应判 Great').toBe(RESULT.great)
  expect(rs[i3]!.strongResult, 'N3 应有第二击（LargeBonus）').toBe(RESULT.largeBonus)
  expect(rs[i4]!.result, 'N4 应漏判').toBe(RESULT.miss)

  await step('S1 Argon 爆炸：Great 与 Ok 亮度不同，曲线贴官方；漏判不画；层在判定圈之下', async () => {
    const great = explosionReadings(i1)
    const ok = explosionReadings(i2)
    expect(great.length, 'Great 爆炸应有读数').toBeGreaterThanOrEqual(5)
    expect(ok.length, 'Ok 爆炸应有读数').toBeGreaterThanOrEqual(3)
    for (const { t, e } of great) {
      expect(e.result).toBe('great')
      expect(e.style).toBe('argon')
      expect(e.layer).toBe('taiko-explosions')
      expectClose(e.alpha, greatExplosionAlpha(t - e.judgedAtMs), 2e-3, `Great 爆炸 alpha（t=${t}，判定 ${e.judgedAtMs}）`)
      expectClose(e.diameterPx, barHeight * 0.475, 0.6, 'Argon 外环直径 = barHeight × 0.475')
    }
    for (const { t, e } of ok) {
      expect(e.result).toBe('ok')
      expectClose(e.alpha, okExplosionAlpha(t - e.judgedAtMs), 2e-3, `Ok 爆炸 alpha（t=${t}，判定 ${e.judgedAtMs}）`)
      expect(e.alpha, 'Ok 爆炸的亮度从不超过 0.2').toBeLessThanOrEqual(0.2 + 1e-6)
    }
    expect(Math.max(...great.map((g) => g.e.alpha)), 'Great 爆炸应亮到 Ok 够不着的亮度').toBeGreaterThan(0.3)
    expect(explosionReadings(i4), 'Argon 下漏判不画爆炸').toEqual([])
  })

  await step('S2 大音符第二击：Argon 外环 500 ms OutQuint 放大到 1/0.65', async () => {
    const second = rs[i3]!.strongJudgedAtMs
    expect(second, '读得到第二击的判定时刻').not.toBeNull()
    const samples = explosionReadings(i3)
    expect(samples.length, '大音符的爆炸应有读数').toBeGreaterThanOrEqual(5)
    // 两个键是 Playwright 先后按下的（各一次 CDP 往返），第二键到达之前的帧里第二击还没发生；判定时刻夹到 S，所以环的动画回溯到 S 起算。
    // 这些「第二键还没到」的帧环还是 1（只允许出现在 S 之后 80 ms 内、且只能是开头连续的一段）；第二键一到，之后每一帧都必须对上公式。
    let secondArrived = false
    for (const { t, e } of samples) {
      const tau2 = t - second!
      const want = tau2 < 0 ? 1 : 1 + (1 / 0.65 - 1) * outQuint(clamp01(tau2 / 500))
      if (!secondArrived && want > 1.0001 && e.outerScale === 1) {
        expect(tau2, `第二键未到的帧只允许出现在 S 之后 80 ms 内（t=${t}）`).toBeLessThanOrEqual(80)
        continue
      }
      if (want > 1.0001) secondArrived = true
      expectClose(e.outerScale, want, 3e-3, `外环缩放（t=${t}，第二击 ${second}）`)
      expectClose(e.diameterPx, barHeight * 0.475 * want, 0.8, '外环直径随缩放')
    }
    expect(Math.max(...samples.map((s) => s.e.outerScale)), '外环应明显放大').toBeGreaterThan(1.25)
  })

  await step('S3 命中变换（D298）：从判定时刻起弹跳、淡出、白闪；漏判原地淡出 100 ms', async () => {
    for (const [i, name] of [[i1, 'N1'], [i2, 'N2'], [i3, 'N3']] as const) {
      const rows = hitReadings(i).filter(({ t, h }) => h.judgedAtMs !== null && t - h.judgedAtMs >= 0)
      expect(rows.length, `${name} 判定之后应有足够多的读数`).toBeGreaterThanOrEqual(8)
      for (const { t, h } of rows) {
        const tau = t - h.judgedAtMs!
        const want = hitCurve(tau)
        expectClose(h.alpha, want.alpha, 2e-3, `${name} alpha（τ=${tau.toFixed(1)}）`)
        expectClose(h.scale, want.scale, 2e-3, `${name} 缩放（τ=${tau.toFixed(1)}）`)
        expectClose(h.offsetUnits, want.offsetUnits, 0.05, `${name} 竖直偏移（τ=${tau.toFixed(1)}）`)
        expectClose(h.flashAlpha, want.flash * want.alpha, 4e-3, `${name} 白闪（τ=${tau.toFixed(1)}）`)
      }
      expect(Math.min(...rows.map((r) => r.h.offsetUnits)), `${name} 应上移到明显的高度`).toBeLessThan(-100)
    }
    const miss = hitReadings(i4).filter(({ t, h }) => h.judgedAtMs !== null && t - h.judgedAtMs >= 0)
    expect(miss.length, '漏判的音符应有读数').toBeGreaterThanOrEqual(1)
    for (const { t, h } of miss) {
      const tau = t - h.judgedAtMs!
      expectClose(h.alpha, 1 - clamp01(tau / 100), 2e-3, `漏判 alpha（τ=${tau.toFixed(1)}）`)
      expectClose(h.scale, 1, 1e-6, '漏判不缩放')
      expectClose(h.offsetUnits, 0, 1e-3, '漏判不上移')
      expect(h.layer, '漏判的音符留在物件层').toBe('taiko-objects')
    }
  })

  await step('S4 kiai 逐音符闪：拍前 80 ms 起 0.15，OutSine 淡出 0.75 拍；判定前才闪', async () => {
    const rows = hitReadings(i1).filter(({ t, h }) => h.judgedAtMs === null && t >= FX.n1 - 3500 && t <= FX.n1 - 150)
    expect(rows.length, '判定之前的读数（本机 rAF 约 17–32 帧/秒，3.35 s 里至少几十帧）').toBeGreaterThan(25)
    // 音符进场之前的拍它收不到（官方 `ArgonCirclePiece` 只在存活时收到拍）：第一次读到它的那一帧 `firstSeen` 是进场时刻之后的第一帧，
    // 所以闪起点 f 早于 `firstSeen − 45`（45 ms 大于本机一帧）的拍必不闪，晚于 `firstSeen` 的拍必按公式闪，中间那一段不判。
    const firstSeen = hitReadings(i1)[0]!.t
    let max = 0
    let min = 1
    let checked = 0
    for (const { t, h } of rows) {
      const beat = Math.floor((t + 80) / 500) * 500
      const flashStart = beat - 80
      const tau = t - flashStart
      const formula = tau < 375 ? 0.15 * (1 - Math.sin((Math.PI / 2) * (tau / 375))) : 0
      if (flashStart < firstSeen - 45) expectClose(h.flashAlpha, 0, 1e-6, `kiai 闪：进场之前的拍不闪（t=${t}，拍 ${beat}，首读 ${firstSeen}）`)
      else if (flashStart >= firstSeen) {
        expectClose(h.flashAlpha, formula, 4e-3, `kiai 闪（t=${t}，拍 ${beat}）`)
        checked++
        max = Math.max(max, h.flashAlpha)
        min = Math.min(min, h.flashAlpha)
      }
    }
    expect(checked, '应核过足够多的、起点在进场之后的拍上的帧').toBeGreaterThan(15)
    expect(max, '应读到接近 0.15 的闪').toBeGreaterThan(0.1)
    expect(min, '拍与拍之间应淡完').toBeLessThan(0.002)
  })

  await step('S5 小节线：宽 2 单位、大节 α1 + 锚 0.3、小节 α0.5 无锚、与同速音符同位置、150 ms 线性淡出', async () => {
    const barRows = (time: number): { t: number; b: Frame['fx']['barLines'][number]; f: Frame }[] =>
      frames.flatMap((f) => f.fx.barLines.filter((b) => b.time === time).map((b) => ({ t: f.fx.trackTimeMs, b, f })))
    const minor = barRows(FX.n1) // 4000：第 3 条小节线，小节
    const major = barRows(FX.n3) // 8000：第 5 条，大节
    expect(minor.length, '小节线 4000 应有读数').toBeGreaterThan(40)
    expect(major.length, '小节线 8000 应有读数').toBeGreaterThan(40)
    for (const { b } of minor) {
      expect(b.major).toBe(false)
      expect(b.style).toBe('argon')
      expect(b.layer).toBe('taiko-bar-lines')
      expectClose(b.lineAlpha, 0.5, 1e-6, '小节主线 α')
      expectClose(b.anchorAlpha, 0, 1e-6, '小节没有锚')
      expectClose(b.widthPx, 2 * unit, 0.05, '小节线宽 2 个官方单位')
      expectClose(b.heightPx, barHeight, 0.6, '小节线主线高 = 播放场高')
    }
    for (const { b } of major) {
      expect(b.major).toBe(true)
      expectClose(b.lineAlpha, 1, 1e-6, '大节主线 α')
      expectClose(b.anchorAlpha, 0.3, 1e-6, '大节锚 α')
      expectClose(b.widthPx, 2 * unit, 0.05, '大节线同宽')
    }
    // 与同速音符同位置：同一帧里 4000 的小节线与 4000 的音符（未判定之前）x 相同。
    let aligned = 0
    for (const { t, b, f } of minor) {
      if (t >= FX.n1) continue
      const note = f.objs.find((o) => o.kind === 'hit' && o.time === FX.n1)
      if (!note) continue
      expectClose(b.x, note.x, 0.5, `小节线与音符同位置（t=${t}）`)
      aligned++
    }
    expect(aligned, '应核过足够多的同帧位置').toBeGreaterThan(40)
    // 淡出：S 之前 α1，S 起 150 ms 线性。
    for (const { t, b } of minor) {
      if (t < FX.n1) expectClose(b.alpha, 1, 1e-6, `小节线 S 之前 α1（t=${t}）`)
      else expectClose(b.alpha, 1 - clamp01((t - FX.n1) / 150), 3e-3, `小节线淡出（t=${t}）`)
    }
    expect(minor.some(({ t }) => t > FX.n1 && t < FX.n1 + 150), '应读到淡出中的帧').toBe(true)
  })

  await step('S6 鼓卷颜色（D240）：按 tick 计数，5 次连中到 #cc6600，漏判逐格退；判定后从判定时刻起 100 ms 淡出', async () => {
    const judgements = rs[iRoll]!.ticks!.filter((t) => t.judged).map((t) => ({ at: t.judgedAtMs ?? t.time, hit: t.result === RESULT.smallBonus }))
    expect(judgements.filter((j) => j.hit).length, '前 8 个 tick 应都命中').toBeGreaterThanOrEqual(6)
    const rows = frames.flatMap((f) => f.fx.drumRolls.filter((d) => d.index === iRoll).map((d) => ({ t: f.fx.trackTimeMs, d })))
    expect(rows.length, '鼓卷读数').toBeGreaterThan(40)
    // 官方 HitStateUpdateTime = Result.TimeAbsolute：淡出从容器判定的那一刻起算（容器要等最后一个 tick 定型，可能晚于 endTime）。
    expect(rs[iRoll]!.containerJudgedAtMs, '鼓卷容器应已判定').not.toBeNull()
    const judgedAt = rs[iRoll]!.containerJudgedAtMs!
    expect(judgedAt, '容器判定不早于 endTime').toBeGreaterThanOrEqual(FX.rollEnd)
    let sawIdle = false
    let sawEngaged = false
    for (const { t, d } of rows) {
      const want = rollColourChannels(judgements, t)
      const got = channelsOf(d.colour)
      for (let c = 0; c < 3; c++) expectClose(got[c]!, want[c]!, 1, `鼓卷颜色通道 ${c}（t=${t}）`)
      if (d.colour === 0xeeaa00) sawIdle = true
      if (d.colour === 0xcc6600) sawEngaged = true
      if (t < judgedAt) expectClose(d.alpha, 1, 1e-6, `鼓卷判定之前 alpha 1（t=${t}）`)
    }
    expect(sawIdle, '起初是 idle 色 #eeaa00').toBe(true)
    expect(sawEngaged, '5 次连中之后是 #cc6600').toBe(true)
    const fading = rows.filter(({ t }) => t > judgedAt && t < judgedAt + 100)
    expect(fading.length, '应读到淡出中的帧').toBeGreaterThanOrEqual(1)
    for (const { t, d } of fading) expectClose(d.alpha, 1 - (t - judgedAt) / 100, 3e-3, `鼓卷淡出（t=${t}，判定于 ${judgedAt}）`)
  })

  await step('S7 代理层（D329）：命中的音符与 S−100 起的摇铃在代理层，盖在判定文字层之上', async () => {
    const order = frames[0]!.fx.stageOrder
    expect(order.indexOf('taiko-proxy'), '代理层在判定文字层之上').toBeGreaterThan(order.indexOf('taiko-judgement'))
    expect(order.indexOf('taiko-judgement'), '判定文字层在物件层之上').toBeGreaterThan(order.indexOf('taiko-objects'))
    for (const [i, name] of [[i1, 'N1'], [i2, 'N2'], [i3, 'N3']] as const) {
      for (const { t, h } of hitReadings(i)) {
        const judged = h.judgedAtMs !== null && t >= h.judgedAtMs
        expect(h.layer, `${name} 的层（t=${t}）`).toBe(judged ? 'taiko-proxy' : 'taiko-objects')
      }
    }
    const swellRows = frames.flatMap((f) => f.fx.swells.filter((s) => s.index === iSwell).map((s) => ({ t: f.fx.trackTimeMs, s })))
    expect(swellRows.length, '摇铃读数').toBeGreaterThan(40)
    for (const { t, s } of swellRows) {
      if (t < FX.swellStart - 100 - 1) expect(s.layer, `摇铃在 S−100 之前（t=${t}）`).toBe('taiko-objects')
      else if (t >= FX.swellStart - 100) expect(s.layer, `摇铃从 S−100 起（t=${t}）`).toBe('taiko-proxy')
    }
    expect(swellRows.some(({ s }) => s.layer === 'taiko-objects') && swellRows.some(({ s }) => s.layer === 'taiko-proxy'), '两种层都应读到').toBe(true)
    for (const f of frames) expect(f.fx.layerAlpha.proxy, '不失败时代理层 alpha 同物件层').toBe(f.fx.layerAlpha.objects)
  })

  await step('S8 飞出的小音符（D341）：tick 命中时飞出，类型随按键，走命中曲线', async () => {
    const keys = new Set<string>()
    let rim = 0
    let centre = 0
    for (const f of frames) {
      for (const fly of f.fx.flyingHits) {
        keys.add(fly.key)
        expect(fly.layer, '飞出的小音符在飞出层').toBe('taiko-flying')
        const tau = f.fx.trackTimeMs - fly.time
        expect(tau, '起点之后才画').toBeGreaterThan(0)
        const want = hitCurve(tau)
        expectClose(fly.alpha, want.alpha, 2e-3, `飞出 alpha（τ=${tau.toFixed(1)}）`)
        expectClose(fly.scale, want.scale, 2e-3, `飞出缩放（τ=${tau.toFixed(1)}）`)
        expectClose(fly.offsetUnits, want.offsetUnits, 0.05, `飞出偏移（τ=${tau.toFixed(1)}）`)
        if (fly.hitType === 'rim') rim++
        else centre++
      }
    }
    expect(keys.size, '前 8 个命中的 tick 各飞出一个').toBeGreaterThanOrEqual(6)
    expect(rim, '按咔键的 tick 飞出咔').toBeGreaterThan(0)
    expect(centre, '按咚键的 tick 飞出咚').toBeGreaterThan(0)
    // 起点 = tick 时刻 + 判定偏移（夹在窗内）：这里按键晚 12 ms，偏移 12 < 窗 62.5。
    for (const key of keys) {
      const k = Number(key.split(':')[2])
      const tick = rs[iRoll]!.ticks![k]!
      const fly = frames.flatMap((f) => f.fx.flyingHits).find((x) => x.key === key)!
      expectClose(fly.time, Math.min(tick.judgedAtMs! - tick.time, tick.hitWindowMs) + tick.time, 1e-6, `飞出起点（tick ${k}）`)
    }
  })

  expect(redSteps, '红的步骤（S1–S8 各自独立判）').toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T2 命中动画开关（段 C 的设置抽屉两行 + 渲染器读设置）
// ---------------------------------------------------------------------------------------------------------------------------------

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

async function closeSettings(page: Page): Promise<void> {
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toHaveCount(0)
}

test('18b（裁定 1、段 C）T2：设置抽屉里两行（规则集分区、能搜到），关掉命中动画——随倍速那行置灰；命中的音符立即消失、不弹跳、不进代理层、不飞出小音符', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  const hitToggle = page.getByTestId('settings-taiko-hit-animations-toggle')
  const rateToggle = page.getByTestId('settings-taiko-rate-adjusted-hit-animation-toggle')
  // 原值 → 新值（32d 2b 并入后）：设置页分区与小节照官方重排，两行从「游玩体验」分区（`settings-section-gameplay`）挪到官方放它们的规则集分区（`settings-section-ruleset`，`RulesetSection.cs` + `TaikoSettingsSubsection.cs`）。
  await expect(page.getByTestId('settings-section-ruleset').locator(hitToggle), '命中动画行在「规则集 > osu!taiko」里').toBeVisible()
  await expect(hitToggle).toBeChecked()
  await expect(rateToggle).toBeChecked()
  await expect(rateToggle).toBeEnabled()
  // 搜索：按 taiko 两行都在，其它分区的条目隐藏。
  await page.getByTestId('settings-search').fill('taiko')
  await expect(hitToggle).toBeVisible()
  await expect(rateToggle).toBeVisible()
  await expect(page.getByTestId('settings-volume-master')).toBeHidden()
  await page.getByTestId('settings-search').fill('')
  // 联动：关掉命中动画，随倍速那一行置灰；再打开，恢复。
  await hitToggle.uncheck()
  await expect(rateToggle).toBeDisabled()
  await hitToggle.check()
  await expect(rateToggle).toBeEnabled()
  await hitToggle.uncheck()
  await expect(rateToggle).toBeDisabled()
  await closeSettings(page)

  await importOszAndStart(page, buildSimpleOsz(), 'fixture-18b-simple')
  await startRecording(page)
  await tapAt(page, 'f', 4000 + 5)
  await waitUntilTrackTime(page, 4000 + 900)
  const frames = await stopRecording(page)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  for (const f of frames) expect(f.fx.settings.hitAnimations, '渲染器读到开关已关').toBe(false)
  const rows = frames.flatMap((f) => f.fx.hits.filter((h) => h.key === 'hit:0' && h.judgedAtMs !== null && f.fx.trackTimeMs >= h.judgedAtMs).map((h) => ({ t: f.fx.trackTimeMs, h })))
  expect(rows.length, '判定之后应读到命中的音符（多活 30 ms 的窗口）').toBeGreaterThanOrEqual(1)
  for (const { t, h } of rows) {
    expectClose(h.alpha, 0, 1e-6, `开关关：命中的音符 alpha 0（t=${t}）`)
    expectClose(h.offsetUnits, 0, 1e-6, '开关关：不上移')
    expectClose(h.scale, 1, 1e-6, '开关关：不缩放')
    expect(h.layer, '开关关：不进代理层').toBe('taiko-objects')
    expect(t - h.judgedAtMs!, '开关关：判定后 30 ms 内就离场').toBeLessThanOrEqual(31)
  }
  expect(frames.flatMap((f) => f.fx.flyingHits), '开关关：没有飞出的小音符').toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T3 倍速：DT + rateAdjusted 关 → 弹跳时长随倍速（L = 300 × 1.5）
// ---------------------------------------------------------------------------------------------------------------------------------

test('18b（裁定 1）T3：DT（×1.5）下关掉「命中动画随倍速调整」——弹跳时长 L = 450；曲线逐帧贴官方', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  const rateToggle = page.getByTestId('settings-taiko-rate-adjusted-hit-animation-toggle')
  await rateToggle.uncheck()
  await expect(rateToggle).not.toBeChecked()
  await closeSettings(page)

  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-18b-simple.osz', mimeType: 'application/octet-stream', buffer: buildSimpleOsz() })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await openSongSelectMods(page)
  const dtChip = page.getByTestId('mod-chip-dt')
  await dtChip.click()
  await expect(dtChip).toHaveClass(/active/)
  await closeSongSelectMods(page)
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)

  await startRecording(page)
  await tapAt(page, 'f', 4000 + 3)
  await waitUntilTrackTime(page, 4000 + 1100)
  const frames = await stopRecording(page)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  const last = frames[frames.length - 1]!.fx
  expect(last.settings.rate, 'DT：渲染器读到的倍速').toBeGreaterThan(1.49)
  expect(last.settings.rate).toBeLessThan(1.51)
  expect(last.settings.rateAdjusted, '渲染器读到「随倍速调整」已关').toBe(false)
  const rows = frames.flatMap((f) => f.fx.hits.filter((h) => h.key === 'hit:0' && h.judgedAtMs !== null && f.fx.trackTimeMs >= h.judgedAtMs).map((h) => ({ t: f.fx.trackTimeMs, h })))
  expect(rows.length, '判定之后应有足够多的读数').toBeGreaterThanOrEqual(8)
  for (const { t, h } of rows) {
    const tau = t - h.judgedAtMs!
    const want = hitCurve(tau, 1.5, false)
    expectClose(h.alpha, want.alpha, 2e-3, `DT alpha（τ=${tau.toFixed(1)}）`)
    expectClose(h.scale, want.scale, 2e-3, `DT 缩放（τ=${tau.toFixed(1)}）`)
    expectClose(h.offsetUnits, want.offsetUnits, 0.05, `DT 偏移（τ=${tau.toFixed(1)}）`)
  }
  // 区分 L = 450 与 L = 300：τ > 300 之后 L = 300 已在下落段（τ=330 时 −198.5），L = 450 仍在上升段（τ=330 时 −185.8）；上面逐帧的公式对照已经覆盖，这里确认确实读到过这一段。
  const probe = rows.filter(({ t, h }) => t - h.judgedAtMs! > 310 && t - h.judgedAtMs! < 700)
  expect(probe.length, '应读到 τ∈(310, 700) 的帧（L = 300 与 L = 450 在这一段分得开）').toBeGreaterThanOrEqual(3)
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T4 D329：失败时代理层 alpha 跟物件层，代理出去的摇铃仍随失败掉落
// ---------------------------------------------------------------------------------------------------------------------------------

test('18b（D329）T4：失败时代理层 alpha 跟物件层一起淡出，在代理层里的摇铃仍随失败旋转、缩小、下移', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFailOsz(), 'fixture-18b-fail')
  await startRecording(page, true)
  // 失败发生在约 3.5 s（同 21e S9）；失败之后谱面时钟停了，所以等的是录像里物件层淡完（1250 ms 墙钟）。
  await page.waitForFunction(
    () => {
      const rec = (window as unknown as { __owRec?: { fail: { failStartTrackMs: number | null; layerAlpha: number } | null }[] }).__owRec ?? []
      const last = rec[rec.length - 1]
      return !!last?.fail && last.fail.failStartTrackMs !== null && last.fail.layerAlpha <= 0.02
    },
    null,
    { timeout: 60_000, polling: 200 },
  )
  const frames = await stopRecording(page)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  const failing = frames.filter((f) => f.fail?.failStartTrackMs !== null && f.fail?.failStartTrackMs !== undefined)
  expect(failing.length, '应录到失败之后的帧').toBeGreaterThan(20)
  let fading = 0
  let proxiedSwellFalling = 0
  for (const f of failing) {
    expect(f.fx.layerAlpha.proxy, '代理层 alpha 同物件层').toBe(f.fx.layerAlpha.objects)
    if (f.fx.layerAlpha.objects > 0.05 && f.fx.layerAlpha.objects < 0.95) fading++
    const swell = f.fx.swells[0]
    const dropped = f.fail!.objects.find((o) => o.key.startsWith('swell:') && o.live)
    // 下移量 = 375 px × 进度（官方 400 单位 × barHeight/200）；θ 随机、可能接近 0，所以不用旋转判，用下移。
    if (swell && swell.layer === 'taiko-proxy' && dropped && dropped.pivotFrozen && dropped.containers[0]!.y - dropped.pivotFrozen.y > 2) proxiedSwellFalling++
  }
  expect(fading, '应读到淡出途中的帧').toBeGreaterThan(5)
  expect(proxiedSwellFalling, '代理层里的摇铃应读到掉落（下移）').toBeGreaterThan(0)
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T5 旧版外观：导入皮肤带 taiko-barline 与 taiko-hit300
// ---------------------------------------------------------------------------------------------------------------------------------

test('18b（D334 / D335）T5：导入皮肤带 taiko-barline 与 taiko-hit300——小节线换成 Fill 精灵、Great 爆炸换成旧版（缩放与包络）、判定文字整个藏起来', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const white = (w: number, h: number): Buffer => buildSolidColorPng(w, h, [255, 255, 255, 255])
  await importSkinViaSettings(page, buildTaikoSkinOskFiles({ 'taiko-barline.png': white(4, 100), 'taiko-hit300.png': white(128, 128) }), 'fixture-18b-skin.osk')
  await importOszAndStart(page, buildSimpleOsz(), 'fixture-18b-simple')
  const stage = await getStageBox(page)
  const barHeight = officialBarHeight(stage.width, stage.height)
  await startRecording(page, true)
  await tapAt(page, 'f', 4000 + 4)
  await waitUntilTrackTime(page, 4000 + 600)
  const rs = await readRuleset(page)
  const frames = await stopRecording(page)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  expect(rs.find((o) => o.time === 4000)!.result, '应判 Great').toBe(RESULT.great)

  const bars = frames.flatMap((f) => f.fx.barLines.map((b) => b))
  expect(bars.length, '应读到小节线').toBeGreaterThan(20)
  // 贴图 4×100（宽高比 0.04）：盒 = 2 单位宽 × 0.88 × barHeight 高；Fill：宽 = max(盒宽, 盒高 × 0.04) = 0.0352 × barHeight，高 = 宽 / 0.04 = 0.88 × barHeight。
  for (const b of bars) {
    expect(b.style).toBe('legacy')
    expectClose(b.widthPx, 0.88 * barHeight * 0.04, 0.1, '旧版小节线宽（Fill）')
    expectClose(b.heightPx, 0.88 * barHeight, 0.3, '旧版小节线高 0.88 × 播放场高')
    expectClose(b.anchorAlpha, 0, 1e-6, '旧版不画锚')
  }

  const explosions = frames.flatMap((f) => f.fx.explosions.map((e) => ({ t: f.fx.trackTimeMs, e })))
  expect(explosions.length, '应读到爆炸').toBeGreaterThanOrEqual(5)
  for (const { t, e } of explosions) {
    expect(e.style, '有 taiko-hit300：Great 爆炸是旧版').toBe('legacy')
    const tau = t - e.judgedAtMs
    const envelope = tau < 120 ? tau / 120 : Math.max(0, 1 - (tau - 120) / 180)
    // 缩放关键帧 0.6（0）→ 1.1（96）→ 0.9（144）→ 1（168）。
    const scale = tau < 96 ? 0.6 + (0.5 * tau) / 96 : tau < 144 ? 1.1 - (0.2 * (tau - 96)) / 48 : tau < 168 ? 0.9 + (0.1 * (tau - 144)) / 24 : 1
    expectClose(e.alpha, envelope, 3e-3, `旧版爆炸包络（τ=${tau.toFixed(1)}）`)
    expectClose(e.containerScale, scale, 3e-3, `旧版爆炸缩放（τ=${tau.toFixed(1)}）`)
    // 48e：只有单张时帧序号恒 0（`GetAnimation` 取不到 `-0` 时退回单张，`LegacySkinExtensions.cs:58-109`）。
    expect(e.frameIndex, `单张的帧序号（τ=${tau.toFixed(1)}）`).toBe(0)
  }
  const texts = frames.flatMap((f) => f.fail?.judgementTexts ?? [])
  expect(texts, '有 taiko-hit300：判定文字整个藏起来').toEqual([])
})
