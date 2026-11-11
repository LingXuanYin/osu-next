// 21d-2：实况失败演出期间，游戏时钟随音轨频率斜坡减速（E2E）。phase 1 只写不跑。
//
// phase 2 运行：node tools/local/e2e.mjs 21d-2 42281 --gpu --trace off tests/21d-2-fail-clock.spec.ts
//
// 夹具（osu!）：60 个圆，全部在 (256,192)，从 1000 ms 起每 200 ms 一个；不点任何圆 ⇒ 实况自动判负，进入 `failing`。
//
// 预期（闭式，不是实测值）：官方 `FailAnimation` 的频率斜坡是墙钟上 2500 ms 线性 1 → 0，游戏时间随之积分
// （音轨速率 = `AggregateFrequency × AggregateTempo`，framework `Track.cs:110-112`；`onFailComplete` 才停时钟，`Player.cs:1020-1022`）。
//   - 进入 failing 之后墙钟 1250 ms：游戏时间前进 ∫₀^1.25 (1 − τ/2.5) dτ = 937.5 ms；
//   - 墙钟 2500 ms 之后斜坡到 0：游戏时间停住，3000 ms 时总共前进 1250 ms。
// 容差 ±60 ms 按 rAF 采样间隔（本机 RDP 下约 31 ms）留，phase 2 用未改动的基线校准；校准之前不算「已验证」。
//
// 拔线：
//   - 时钟忽略斜坡（失败时不排频率斜坡）→ 用例 1 的两条断言红（墙钟 1.25 s 前进约 1250 ms）。
//   - 斜坡改成游戏时间线性（`rampFrequencyByGameTime`）→ 用例 1 红（实测偏离闭式）。
//   - 斜坡没有乘在基准速率上（`setRate` 不重锚）→ 用例 2 红（WD 下前进量与 base × 937.5 不符）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { sampleFailClock, trackAt, firstWallWhere } from './helpers/failClock'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

const COUNT = 60
const FIRST_MS = 1000
const SPACING_MS = 200
const AUDIO_MS = 16000

/** 闭式预期（墙钟 ms）：1250 ms 处前进 937.5 ms；2500 ms 之后停住，3000 ms 时总共 1250 ms。 */
const EXPECT_AT_1250_MS = 937.5
const EXPECT_TOTAL_MS = 1250
const TOLERANCE_MS = 60

function buildOsu(setId: number, label: string): string {
  const lines: string[] = []
  for (let i = 0; i < COUNT; i++) lines.push(`256,192,${FIRST_MS + i * SPACING_MS},1,0,0:0:0:0:`)
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,500,4,1,1,100,1,0

[Metadata]
Title:21d-2 fail clock ${label}
TitleUnicode:21d-2 fail clock ${label}
Artist:21d-2
ArtistUnicode:21d-2
Creator:21d-2
Version:${label}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${lines.join('\n')}
`
}

function buildOsz(setId: number, label: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: AUDIO_MS, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [`${label}.osu`]: new TextEncoder().encode(buildOsu(setId, label)), 'audio.wav': wavBytes }))
}

/** 导入、（可选）开 mod、开局、等进入播放。不点任何圆：全部自动 miss，血量在约 6 s 打穿。 */
async function importAndStart(page: Page, setId: number, label: string, mods: readonly string[]): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({
    name: `${label}.osz`,
    mimeType: 'application/octet-stream',
    buffer: buildOsz(setId, label),
  })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  if (mods.length > 0) {
    await openSongSelectMods(page)
    for (const acronym of mods) {
      const chip = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
      await chip.click()
      await expect(chip).toHaveClass(/active/)
    }
    await closeSongSelectMods(page)
  }
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

test('直播失败：进入 failing 之后游戏时钟随频率斜坡减速——墙钟 1.25 s 前进约 937.5 ms，2.5 s 之后停住', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await importAndStart(page, 272001, 'nomod', [])

  // 采样从开局起，覆盖「约 6 s 失败」以及之后 3 s 以上。
  const samples = await sampleFailClock(page, 11_000)
  const w0 = firstWallWhere(samples, (s) => s.state === 'failing')
  const g0 = trackAt(samples, w0)
  const at1250 = trackAt(samples, w0 + 1250) - g0
  // 实况演出的 2.5 s 结束后切到结算页，之后采样读不到谱面时间（trackTime 为 NaN），所以读到 2.45 s 为止：
  // 2.45 s 到 2.5 s 之间斜坡的剩余量约 0.5 ms，远小于容差。2.5 s 之后停住在实况里不可观测（页面已离开玩法）。
  const total = trackAt(samples, w0 + 2450) - g0

  expect(Math.abs(at1250 - EXPECT_AT_1250_MS), `墙钟 1.25 s 前进 ${at1250.toFixed(1)} ms，应约 ${EXPECT_AT_1250_MS} ms`).toBeLessThan(TOLERANCE_MS)
  expect(Math.abs(total - EXPECT_TOTAL_MS), `墙钟 2.45 s 前进 ${total.toFixed(1)} ms，应约 ${EXPECT_TOTAL_MS} ms（2.5 s 停住）`).toBeLessThan(TOLERANCE_MS)
  // 验收 3（2026-10-27 订正）：闩锁之后的判定不再改 HP 与计分，掉血照常按谱面时间进行。这条夹具全是 miss、失败时 HP 已为 0，
  // 所以 HP 的读数只说明「不升」；HP > 0 的闩锁检查见下面 AC 用例。失败开始的第一帧与 2.4 s 处的最后一帧比较。
  const failing = samples.filter((s) => s.state === 'failing' && s.w <= w0 + 2400)
  const hp0 = failing[0]?.health ?? Number.NaN
  const hp1 = failing.at(-1)?.health ?? Number.NaN
  const score0 = failing[0]?.score ?? Number.NaN
  const score1 = failing.at(-1)?.score ?? Number.NaN
  expect(hp1, `失败演出期间血量 ${hp0} → ${hp1}（不升）`).toBeLessThanOrEqual(hp0 + 1e-12)
  expect(score1, `失败演出期间计分 ${score0} → ${score1}`).toBe(score0)
  const gaps = samples.slice(1).map((x, i) => x.w - samples[i]!.w).sort((a, b) => a - b)
  const frameMs = gaps[Math.floor(gaps.length / 2)] ?? Number.NaN
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const ext = gl?.getExtension('WEBGL_debug_renderer_info')
    return gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'no webgl2'
  })
  test.info().annotations.push({
    type: 'reading',
    description: `墙钟 1.25 s 前进 ${at1250.toFixed(1)} ms（预期 ${EXPECT_AT_1250_MS}）；墙钟 2.45 s 前进 ${total.toFixed(1)} ms（预期 ${EXPECT_TOTAL_MS}）；失败演出期间血量 ${hp0} → ${hp1}、计分 ${score0} → ${score1}；rAF 中位帧间隔 ${frameMs.toFixed(2)} ms（${samples.length} 帧）；容差 ${TOLERANCE_MS} ms ≈ ${(TOLERANCE_MS / frameMs).toFixed(2)} 帧；GPU：${gpu}`,
  })
  expect(errors).toEqual([])
})

test('WD 变体：失败斜坡乘在 WD 的基准速率上——墙钟 1.25 s 的前进量 ≈ 失败前的基准速率 × 937.5 ms', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await importAndStart(page, 272002, 'wd', ['WD'])

  const samples = await sampleFailClock(page, 11_000)
  const w0 = firstWallWhere(samples, (s) => s.state === 'failing')
  // 失败前 1 s 的游戏速率就是 WD 的基准速率（此时斜坡还没开始）。
  const base = (trackAt(samples, w0) - trackAt(samples, w0 - 1000)) / 1000
  const g0 = trackAt(samples, w0)
  const at1250 = trackAt(samples, w0 + 1250) - g0
  expect(base, `WD 应已使基准速率低于 1（实测 ${base.toFixed(3)}）`).toBeLessThan(0.99)
  expect(Math.abs(at1250 - base * EXPECT_AT_1250_MS), `墙钟 1.25 s 前进 ${at1250.toFixed(1)} ms，应约 ${(base * EXPECT_AT_1250_MS).toFixed(1)} ms`).toBeLessThan(TOLERANCE_MS)
  test.info().annotations.push({
    type: 'reading',
    description: `WD 变体：基准速率 ${base.toFixed(4)}（失败前 1 s 的游戏速率）；墙钟 1.25 s 前进 ${at1250.toFixed(1)} ms，预期 base × ${EXPECT_AT_1250_MS} = ${(base * EXPECT_AT_1250_MS).toFixed(1)} ms；容差 ${TOLERANCE_MS} ms`,
  })
  expect(errors).toEqual([])
})

// 27-2 第二阶段（21d-1b 报告第 5 节，浏览器里没验过的两条 Web Audio 行为）：
//   a. 进行中的 setTargetAtTime 上 cancelScheduledValues(now)，再 setValueAtTime(V, now) + setTargetAtTime(0, now, τ)；
//   b. 同一时刻先 setValueAtTime(V, t) 再 setTargetAtTime(T, t, τ)。
// 用 OfflineAudioContext：在 suspend(t) 的回调里改自动化（等同于现场在 t 时刻调用），采样 ConstantSourceNode 的输出。
test('Web Audio（21d-1b 第 5 节）：进行中的 setTargetAtTime 被 cancelScheduledValues 后接 setValueAtTime + setTargetAtTime，以及同时刻的先后顺序', async ({ page }) => {
  await page.goto('about:blank')
  const got = await page.evaluate(async () => {
    const sr = 48000
    const sample = async (schedule: (ctx: OfflineAudioContext, p: AudioParam) => void, lengthSec: number, times: number[]): Promise<number[]> => {
      const ctx = new OfflineAudioContext(1, Math.round(lengthSec * sr), sr)
      const src = ctx.createConstantSource()
      src.connect(ctx.destination)
      src.start(0)
      schedule(ctx, src.offset)
      const buf = await ctx.startRendering()
      const data = buf.getChannelData(0)
      return times.map((t) => data[Math.round(t * sr)] ?? Number.NaN)
    }
    const a = await sample((ctx, p) => {
      p.setValueAtTime(1, 0)
      p.setTargetAtTime(0, 0.5, 0.2)
      void ctx.suspend(0.7).then(() => {
        p.cancelScheduledValues(0.7)
        p.setValueAtTime(0.5, 0.7)
        p.setTargetAtTime(0, 0.7, 0.5)
        void ctx.resume()
      })
    }, 1.5, [0.6, 0.75, 1.0, 1.2])
    const b = await sample((_ctx, p) => {
      p.setValueAtTime(1, 0)
      p.setValueAtTime(0.25, 0.6)
      p.setTargetAtTime(0, 0.6, 0.3)
    }, 1.5, [0.6005, 0.9, 1.2])
    return { a, b }
  })
  // 期望值按闭式曲线算：a 在 0.7 s 之前是 1→0（τ=0.2，起点 0.5）；0.7 s 起是 0.5→0（τ=0.5）。b 是 0.25→0（τ=0.3，起点 0.6）。
  const expA = [Math.exp(-0.5), 0.5 * Math.exp(-0.1), 0.5 * Math.exp(-0.6), 0.5 * Math.exp(-1)]
  const expB = [0.25 * Math.exp(-0.0005 / 0.3), 0.25 * Math.exp(-1), 0.25 * Math.exp(-2)]
  const TOL = 0.005
  got.a.forEach((v, i) => expect(Math.abs(v - expA[i]!), `a[${i}] = ${v.toFixed(4)}，期望 ${expA[i]!.toFixed(4)}`).toBeLessThan(TOL))
  got.b.forEach((v, i) => expect(Math.abs(v - expB[i]!), `b[${i}] = ${v.toFixed(4)}，期望 ${expB[i]!.toFixed(4)}`).toBeLessThan(TOL))
  test.info().annotations.push({
    type: 'reading',
    description: `a（cancel 进行中的 setTarget 后接 setValueAtTime 0.5 @0.7 + setTarget τ=0.5）：t=0.6/0.75/1.0/1.2 → ${got.a.map((v) => v.toFixed(4)).join(' / ')}；b（同时刻 setValueAtTime 0.25 再 setTarget τ=0.3）：t=0.6005/0.9/1.2 → ${got.b.map((v) => v.toFixed(4)).join(' / ')}`,
  })
})

