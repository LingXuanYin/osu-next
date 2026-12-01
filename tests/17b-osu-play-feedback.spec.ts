// 17b S3：osu 游玩反馈（kiai、内置命中圈）的端到端。
//
// 入口：首页 → 选歌页导入合成 .osz → 点开始 → 游玩（`helpers/osu17b-fixtures.ts` 的 `startPlay17b`）。
// 读数：钩子 `window.__owOsuFeedback()`（渲染器这一帧真正写进 Pixi 节点的值，画布像素）。预测值全部来自 `helpers/osu17b-fixtures.ts` 里
// 从官方源码重写的公式（出处写在公式旁），不 import 产品里的曲线函数。
// 时间：静态量用暂停态 seek 精确定格（`seekPaused`）；要真实输入的（摇晃、判定、转盘、跟随圈）在页内 rAF 逐帧采样整段，
// 每个样本带渲染器自己收到的谱面时间，预测用它。
//
// 拔线：每条用例的拔线写在用例前的注释里（在 `tools/local/mut-copy.mjs` 建的副本里改产品代码，用 `--from` 跑本 spec），都必须红。

import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { pauseOnce, seekPaused } from './helpers/catch19f-page'
import { waitUntilTrackTime } from './helpers/gameplayReady'
import { HitResult } from '../src/scoring/hitResult.ts'
import {
  ARGON_BORDER_THICKNESS,
  ARGON_CIRCLE_SIZE,
  JUDGE_MAP,
  KIAI_MAP,
  hitObjectScale,
  judgeOsz,
  kiaiOsz,
  officialBorderSizeOsu,
  officialKiaiAlpha,
  pressKeyInPageAt,
  readFeedback,
  readFeedbackAt,
  readRuleset,
  startPlay17b,
  startSampler,
  stopSampler,
  type OsuFeedbackSnapshot,
} from './helpers/osu17b-fixtures'

// ───────────────────────────────────────────────────────────────────────────────────────────
// E3 kiai
// 拔线：副本里 `OsuPlayfieldRenderer.ts` 的 `frameKiaiAlpha` 恒为 0（或 `kiaiFlashAlphaAt` 峰值改成 0.5），整条红。
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E3 kiai：拍前 80 ms 淡入到 0.25、拍点到峰值、之后 OutSine 淡出 max(80, 拍长 − 80)；非 kiai 段为 0；暂停时冻结', { tag: '@gpu' }, async ({ page }) => {
  const errors = collectPageErrors(page)
  await startPlay17b(page, kiaiOsz(), '17b-kiai', { breakLighten: false })
  await pauseOnce(page)
  const read = (t: number): Promise<OsuFeedbackSnapshot> => readFeedbackAt(page, (ms) => seekPaused(page, ms), t)
  const L = KIAI_MAP.beatLengthMs
  const K0 = KIAI_MAP.kiaiStartMs
  /** kiai 光现在的值：所有在场圆的 kiai 层读数必须一致，返回它。 */
  const kiaiOf = (snap: OsuFeedbackSnapshot): number => {
    expect(snap.circles.length, `t=${snap.trackTimeMs.toFixed(1)}：至少有一个圆在场（kiai 光是圆身上的一层）`).toBeGreaterThan(0)
    const values = snap.circles.map((c) => c.kiaiAlpha)
    for (const v of values) expect(Math.abs(v - values[0]!), '所有圆的 kiai 光同值').toBeLessThanOrEqual(1e-6)
    return values[0]!
  }
  /** 最近一个已触发的拍（拍点 − 80 起触发），不在 kiai 段内为 null。 */
  const beatFor = (t: number): number | null => {
    if (t + 80 < K0) return null
    const n = Math.floor((t + 80 - K0) / L)
    return K0 + n * L
  }

  // 读数时刻（升序）：非 kiai 段；第一个 kiai 拍（拍点 2000）前 40 ms；第二拍之后的淡出尾巴；拍点 3200 前后的几个点；拍点 + 520（淡出走完）；下一拍的拍点 3800。
  const times = [1500, 1960, 3100, 3140, 3180, 3200, 3330, 3460, 3720, 3800]
  let peak = 0
  for (const t of times) {
    const snap = await read(t)
    const actual = snap.trackTimeMs
    const b = beatFor(actual)
    const want = b === null ? 0 : officialKiaiAlpha(actual, b, L)
    const got = kiaiOf(snap)
    expect(Math.abs(got - want), `t=${actual.toFixed(2)}：kiai 光 ${got.toFixed(5)}，官方 ${want.toFixed(5)}（拍点 ${b}）`).toBeLessThanOrEqual(2e-3)
    peak = Math.max(peak, got)
  }
  expect(peak, '整段读到过峰值 0.25（KiaiFlash.cs:18 flash_opacity）').toBeGreaterThan(0.24)
  expect(peak).toBeLessThanOrEqual(0.2501)
  // 非 kiai 段的读数确实是 0，并且 kiai 层是加色（视觉上叠亮，不是洗屏）：直接从读数验证非 kiai 段。
  expect(kiaiOf(await read(1900)), 'kiai 段开始之前为 0').toBe(0)

  // 暂停期间冻结：同一个暂停态、间隔 500 ms 墙钟读两次，谱面时间与 kiai 读数都不变（官方 `BeatSyncedContainer.cs:94-111`：时钟不在跑时不取新拍）。
  await read(3330)
  const a = await readFeedback(page)
  await page.waitForTimeout(500)
  const b2 = await readFeedback(page)
  expect(b2.trackTimeMs, '暂停时谱面时间不走').toBe(a.trackTimeMs)
  expect(kiaiOf(b2), '暂停时 kiai 读数冻结').toBe(kiaiOf(a))
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E8 内置命中圈
// 拔线（E8）：副本里 `OsuPlayfieldRenderer.ts` 的 `updateArgonCircle` 命中分支，边框外径写成 `diameterCanvasPx`（不缩小）。
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 按 Great / Ok / Meh 三个窗口各按一下（真实键盘），第四个圆不按，滑条不碰；采样整段。目标时刻与允许超出量由判定窗推出（OD 5：Great ±49.5、Ok ±99.5、Meh ±149.5）。 */
async function playJudgeRun(
  page: import('@playwright/test').Page,
  info: import('@playwright/test').TestInfo,
  toClient: (x: number, y: number) => { x: number; y: number },
  presses: ReadonlyArray<{ readonly pos: { x: number; y: number }; readonly targetMs: number; readonly maxOvershootMs: number }>,
  untilMs: number,
): Promise<void> {
  for (const p of presses) {
    await waitUntilTrackTime(page, p.targetMs - 250) // 真实时间推进到目标之前：不 seek，不然前一个判定的文字（寿命 800 ms）会被一帧跳过
    const c = toClient(p.pos.x, p.pos.y)
    await page.mouse.move(c.x, c.y)
    // 47l 验收：页内到点按键（超出量在派发的同一个任务里读，不含协议往返；负载配方下旧写法的 35 次尝试全部超出 128–271 ms），见 `pressKeyInPageAt`。
    await pressKeyInPageAt(page, info, { key: 'z', code: 'KeyZ', targetMs: p.targetMs, maxOvershootMs: p.maxOvershootMs, maxRetries: 6 })
  }
  await waitUntilTrackTime(page, untilMs)
}

test('E8 内置命中圈：命中后边框外径照官方 OutElasticHalf 缩小、屏上边宽保持 BORDER_THICKNESS × 缩放（±2.5%）、边框颜色从白过渡、整圈 800 ms 淡出', { tag: '@gpu' }, async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const { toClient } = await startPlay17b(page, judgeOsz(), '17b-judge')
  await startSampler(page)
  await playJudgeRun(page, info, toClient, [{ pos: JUDGE_MAP.great, targetMs: JUDGE_MAP.great.t, maxOvershootMs: 40 }], JUDGE_MAP.great.t + 1000)
  const samples = await stopSampler(page)
  const brief = await readRuleset(page)
  const hit = brief.circles.find((c) => !c.sliderHead && c.index === 0)!
  expect(hit.result, '前提：第一个圆判 Great').toBe(HitResult.Great)
  const hitMs = hit.judgedAtMs!
  const unit = hitObjectScale(5) * samples[0]!.canvasScale

  // 派发超时会重试：`pressKeyInPageAt` 把时间倒回 150 ms 前重按（`ruleset.seekTo` 撤销第一次的判定）。倒回之前的样本属于被撤销的那次判定，
  // 它的 judgedAtMs 与最终的 `hit.judgedAtMs` 差 1–2 ms，拿最终值去比，dt=2 处的边框外径（斜率约 0.33 px/ms）就差 0.49 px、超出 0.08 的容差
  // （门禁后复跑里 attempt=0 超时 49 ms、attempt=1 成功的那一遍红过一次）。只取最后一次倒回之后的样本。
  let lastRewind = 0
  for (let i = 1; i < samples.length; i++) if (samples[i]!.trackTimeMs < samples[i - 1]!.trackTimeMs - 50) lastRewind = i

  let shrunk = 0
  let banks = new Set<number>()
  for (const s of samples.slice(lastRewind)) {
    const dt = s.trackTimeMs - hitMs
    if (dt < 0 || dt > 1000) continue
    const c = s.circles.find((x) => x.index === 0)
    if (!c) {
      expect(dt, '圈读不到时必须已经淡完（800 ms）').toBeGreaterThanOrEqual(790)
      continue
    }
    expect(c.kind, '没导入皮肤：内置外观（Argon 分层）').toBe('argon')
    // 命中那一帧之前渲染的样本：按键事件的时间戳比这一帧的渲染时刻早 1 ms 左右，事件在这一帧的渲染之后才被处理，
    // 所以样本的 trackTimeMs 已在 judgedAtMs 之后、画面却还是命中前（外径恰是整圈 128 × 缩放、没有闪光）。这一帧不是命中后的画面，跳过；
    // 命中效果压根没起来的 bug 由下面「缩到过 0.9 倍以下 ≥ 3 个样本」抓。
    if (dt < 50 && Math.abs(c.borderWidthPx - ARGON_CIRCLE_SIZE * unit) < 1e-9 && c.flashAlpha === 0) continue
    const wantBorder = officialBorderSizeOsu(dt) * unit
    expect(Math.abs(c.borderWidthPx - wantBorder), `命中后 dt=${dt.toFixed(0)}：边框外径 ${c.borderWidthPx.toFixed(2)}，官方 ${wantBorder.toFixed(2)}`).toBeLessThanOrEqual(0.08)
    // 屏上边宽 = 档纹理里的边宽 × 外径 / 128：档 k 的纹理边宽 = BORDER_THICKNESS / r_k，r_k = 1 − 0.19 × k / 5（`osuTextures.ts` 的厚度档设计常数），要等于 BORDER_THICKNESS × 缩放。
    expect(c.borderBank, '命中后边框用的厚度档').toBeGreaterThanOrEqual(0)
    const rk = 1 - (0.19 * c.borderBank) / 5
    const onScreenOverTarget = (c.borderWidthPx / (ARGON_CIRCLE_SIZE * unit) / rk) * 1
    expect(Math.abs(onScreenOverTarget - 1), `命中后 dt=${dt.toFixed(0)}：屏上边宽 / (BORDER_THICKNESS × 缩放) = ${onScreenOverTarget.toFixed(4)}，容差 2.5%`).toBeLessThanOrEqual(0.025)
    banks.add(c.borderBank)
    if (c.borderWidthPx < 0.9 * c.diameterPx) shrunk += 1
    // 边框颜色：命中那一刻是白；800 ms 线性过渡到强调色并按竖向渐变变淡（底端 alpha = 1 − dt/800）。
    // 线性 RGB 里 800 ms 过渡：dt < 40 时混合比例 ≤ 5%，每个通道仍在 0xE0 以上；dt 在 700–800 时已走完 87% 以上，离白色的最大通道距离大于 0x20。
    const channels = [(c.borderTint >> 16) & 0xff, (c.borderTint >> 8) & 0xff, c.borderTint & 0xff]
    if (dt < 40) expect(Math.min(...channels), `dt=${dt.toFixed(0)}：边框还是（近乎）白色，tint=${c.borderTint.toString(16)}`).toBeGreaterThanOrEqual(0xe0)
    if (dt > 700 && dt < 800) expect(255 - Math.min(...channels), `dt=${dt.toFixed(0)}：边框已离开白色（在向强调色过渡），tint=${c.borderTint.toString(16)}`).toBeGreaterThan(0x20)
    expect(Math.abs(c.borderAlpha - Math.max(0, 1 - dt / 800)), `dt=${dt.toFixed(0)}：边框平铺层 alpha = 1 − dt/800`).toBeLessThanOrEqual(0.02)
    // 整圈 800 ms OutQuad 淡出（`ArgonMainCirclePiece.cs:219`）。
    const wantWhole = 1 - (1 - Math.pow(1 - Math.min(1, dt / 800), 2))
    expect(Math.abs(c.alpha - wantWhole), `dt=${dt.toFixed(0)}：整圈 alpha`).toBeLessThanOrEqual(0.02)
    // 命中后不位移、不放大整圈（缩的是边框，圈体容器不变）。
    expect(c.rotation).toBe(0)
    expect(Math.abs(c.scaleX - 1)).toBeLessThanOrEqual(1e-6)
  }
  expect(shrunk, '边框外径真的缩到过 0.9 倍以下（OutElasticHalf 的终点 0.8 × 128 + 边宽）').toBeGreaterThanOrEqual(3)
  expect(banks.size, '缩小过程中边框换过厚度档（屏上边宽靠换档保持）').toBeGreaterThanOrEqual(2)
  void ARGON_BORDER_THICKNESS
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
