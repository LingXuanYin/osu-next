// 17b S3：osu 游玩反馈（摇晃、跟随点、kiai、miss、转盘 RPM、判定层、跟随圈四态、内置命中圈）的端到端。
//
// 入口：首页 → 选歌页导入合成 .osz → 点开始 → 游玩（`helpers/osu17b-fixtures.ts` 的 `startPlay17b`）。
// 读数：钩子 `window.__owOsuFeedback()`（渲染器这一帧真正写进 Pixi 节点的值，画布像素）。预测值全部来自 `helpers/osu17b-fixtures.ts` 里
// 从官方源码重写的公式（出处写在公式旁），不 import 产品里的曲线函数。
// 时间：静态量用暂停态 seek 精确定格（`seekPaused`）；要真实输入的（摇晃、判定、转盘、跟随圈）在页内 rAF 逐帧采样整段，
// 每个样本带渲染器自己收到的谱面时间，预测用它。
//
// 拔线：每条用例的拔线写在用例前的注释里（在 `tools/local/mut-copy.mjs` 建的副本里改产品代码，用 `--from` 跑本 spec），都必须红。

import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { pauseOnce, seekPaused } from './helpers/catch19f-page'
import { hidePauseMenuForPixels } from './helpers/pauseMenu'
import { seekToTrackTime, waitUntilTrackTime } from './helpers/gameplayReady'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import {
  ARGON_BORDER_THICKNESS,
  ARGON_CIRCLE_SIZE,
  FOLLOWCIRCLE_MAP,
  FOLLOW_AREA,
  JUDGE_MAP,
  KIAI_MAP,
  MISS_MAP,
  RING_LARGE_SIZE,
  RING_SMALL_SIZE,
  RING_SPEC,
  SHAKE_MAP,
  SHAKE_MAGNITUDE_OSU,
  SHAKE_TOTAL_MS,
  SPIN_MAP,
  TICK_MISS_DOT_SIZE_OSU,
  driveSlider,
  driveSpinner,
  dropUndoneSamples,
  followCircleOsz,
  followOsz,
  hitObjectScale,
  judgeOsz,
  kiaiOsz,
  missOsz,
  officialBorderSizeOsu,
  officialHitText,
  officialKiaiAlpha,
  officialMissText,
  officialRingAlpha,
  officialRingRatio,
  officialShakeUnit,
  officialTickMissDot,
  outQuint,
  pressKeyInPageAt,
  readFeedback,
  readFeedbackAt,
  readRuleset,
  shakeOsz,
  spinOsz,
  startPlay17b,
  startSampler,
  stopSampler,
  stopSamplerWithBrief,
  sampleHasTransition,
  type OsuFeedbackSnapshot,
  type SampleWithRejected,
  type SampleWithTransitions,
} from './helpers/osu17b-fixtures'

const SCALE_CS5 = hitObjectScale(5)

// ───────────────────────────────────────────────────────────────────────────────────────────
// E1 摇晃
// 拔线：副本里 `OsuPlayfieldRenderer.ts` 的 `shakeOffsetCanvas` 恒返回 0（或 `indexRejectedPresses` 不填），整条红。
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E1 摇晃：被 note lock 挡回、太早的按下，被点的圆在 120 ms 内走官方四段（振幅 8 × Scale）；滑条头被拒时滑条身体一起摇', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const { toClient } = await startPlay17b(page, shakeOsz(), '17b-shake')
  await startSampler(page, { recordRejected: true }) // 55（c）：每个样本带「这一帧开始时哪些按下已被 ruleset 记下」
  const moveTo = async (x: number, y: number): Promise<void> => {
    const p = toClient(x, y)
    await page.mouse.move(p.x, p.y)
  }

  // 按键在页内到点派发（`pressKeyInPageAt`，超出量在派发的同一个任务里读）：旧写法 `pressZAt` 的「等时刻 → keyboard.press → 读时刻」要过三次协议往返，远端 / 16 个忙等进程下第一下（900）
  // 晚到 A 的 miss 窗（1149.5）之后，A 已判、B 不再被 note lock 挡，第一条记录变成 `tooEarly`，前提断言红（本机负载配方 5 次里 1 次）。超出量上限 100：三下各自的窗口都容得下（见下）。
  const pressAt = async (atMs: number): Promise<void> => void (await pressKeyInPageAt(page, info, { key: 'z', code: 'KeyZ', targetMs: atMs, maxOvershootMs: 100 }))
  // 1) 900 按 B（1500）：A（1000）没判且更早，note lock 挡回（A 在 1149.5 之前一直没判，超出量 ≤ 100 时按下落在 900–1000）。
  await seekToTrackTime(page, SHAKE_MAP.pressB.atMs - 150)
  await moveTo(SHAKE_MAP.pressB.x, SHAKE_MAP.pressB.y)
  await pressAt(SHAKE_MAP.pressB.atMs)
  await waitUntilTrackTime(page, SHAKE_MAP.pressB.atMs + 330)
  // 2) 3000 按 C（4000）：太早（result None；C 的 Meh 窗从 3850 起）。
  await seekToTrackTime(page, SHAKE_MAP.pressC.atMs - 150)
  await moveTo(SHAKE_MAP.pressC.x, SHAKE_MAP.pressC.y)
  await pressAt(SHAKE_MAP.pressC.atMs)
  await waitUntilTrackTime(page, SHAKE_MAP.pressC.atMs + 330)
  // 3) 5600 按滑条头（6400）：D（6000）没判且更早，note lock 挡回（D 在 6149.5 之前一直没判）；头被拒，身体一起摇。
  await seekToTrackTime(page, SHAKE_MAP.pressHead.atMs - 150)
  await moveTo(SHAKE_MAP.pressHead.x, SHAKE_MAP.pressHead.y)
  await pressAt(SHAKE_MAP.pressHead.atMs)
  await waitUntilTrackTime(page, SHAKE_MAP.pressHead.atMs + 330)

  // 页内派发超时会倒回重按（`ruleset.seekTo` 把被撤销那一次的 `rejectedPresses` 一并滤掉）：倒回之前的样本属于被撤销的按下，丢掉；没有倒回时原样。
  const samples = dropUndoneSamples((await stopSampler(page)) as SampleWithRejected[])
  const brief = await readRuleset(page)
  expect(
    brief.rejected.map((p) => [p.kind, p.circleIndex, p.sliderHead]),
    '前提：三下按下各被挡回一次，种类与被点的物件如夹具所设',
  ).toEqual([
    ['noteLock', 1, false],
    ['tooEarly', 2, false],
    ['noteLock', 4, true],
  ])

  const canvasScale = samples[0]!.canvasScale
  for (const press of brief.rejected) {
    const near = samples.filter((s) => s.trackTimeMs - press.timeMs > -60 && s.trackTimeMs - press.timeMs < 200)
    info.annotations.push({
      type: `e1-samples-press-${press.timeMs.toFixed(0)}`,
      description: JSON.stringify(near.map((s) => [Math.round(s.trackTimeMs - press.timeMs), s.circles.map((c) => `${c.index}:${c.shakeX.toFixed(2)}`), s.sliders.map((sl) => sl.bodyShakeX.toFixed(2))])),
    })
  }
  const circleAmp = SHAKE_MAGNITUDE_OSU * SCALE_CS5 * canvasScale
  const sliderAmp = SHAKE_MAGNITUDE_OSU * canvasScale // `DrawableSlider.cs:103-120`：滑条的 shakeContainer 没有缩放
  const TOL_PX = 0.03

  for (const press of brief.rejected) {
    let moving = 0
    let sliderMoving = 0
    // 55（c）：按下之后、但这一帧开始时 ruleset 还没记下这次按下的样本，画的是「还没有这次按下」的一帧：按键事件的时间戳比帧时刻早 2 ms 左右，事件却在这一帧的渲染之后才被处理
    // （远端负载下派发延迟，「圆 4」按下后 dt 2–6 ms 的样本读到位移 0，与曲线差约 1.2 px，约等于官方第一段 OutSine(2/15) × 振幅）。这样的帧不拿去和曲线比，只记账；
    // 已被记下之后的样本照旧逐个和官方曲线比，容差 0.03 px 不变——渲染器没把已记下的按下画出来（拔线）仍然红。
    const beforeProcessed: number[] = []
    for (const s of samples) {
      const dt = s.trackTimeMs - press.timeMs
      if (dt < -200 || dt > SHAKE_TOTAL_MS + 200) continue
      if (dt > 0 && !s.rejectedTimesMs.includes(press.timeMs)) {
        beforeProcessed.push(Math.round(dt))
        continue
      }
      const unit = officialShakeUnit(dt)
      const target = s.circles.find((c) => c.index === press.circleIndex)
      if (!target) continue
      expect(Math.abs(target.shakeX - circleAmp * unit), `按下 ${press.timeMs.toFixed(1)}（圆 ${press.circleIndex}）后 dt=${dt.toFixed(1)}：shakeX 应为 8 × Scale × 官方曲线`).toBeLessThanOrEqual(TOL_PX)
      if (Math.abs(target.shakeX) > 0.02 * circleAmp) moving += 1
      // 别的圆不动，物件容器的位置（掉落用的）不动。
      for (const other of s.circles) if (other.index !== press.circleIndex) expect(other.shakeX, `圆 ${other.index} 没被挡回，不摇`).toBe(0)
      // 滑条身体：只在头被拒时摇，振幅 8（不乘 Scale）。
      for (const sl of s.sliders) {
        const expectBody = press.sliderHead ? sliderAmp * unit : 0
        expect(Math.abs(sl.bodyShakeX - expectBody), `dt=${dt.toFixed(1)}：滑条身体 x`).toBeLessThanOrEqual(TOL_PX)
        expect(Math.abs(sl.partsShakeX - expectBody), `dt=${dt.toFixed(1)}：滑条其余部件 x`).toBeLessThanOrEqual(TOL_PX)
        if (press.sliderHead && Math.abs(sl.bodyShakeX) > 0.02 * sliderAmp) sliderMoving += 1
      }
    }
    info.annotations.push({ type: `e1-before-processed-press-${press.timeMs.toFixed(0)}`, description: `skipped=${beforeProcessed.length} dt=${JSON.stringify(beforeProcessed)}` })
    // 帧间隔本机 RDP 会话下约 32 ms，120 ms 窗口里只有 3–4 个样本，采样相位随机：单次按下不一定正负两个方向都采到，
    // 所以每次按下只要求至少 2 个样本偏离 0，正负两个方向放到整段样本上查（下面）；曲线形状由上面的逐样本比对保证。
    expect(moving, `按下 ${press.timeMs.toFixed(1)} 之后的 120 ms 里至少 2 个帧样本读到了位移`).toBeGreaterThanOrEqual(2)
    if (press.sliderHead) expect(sliderMoving, '滑条头被拒时，滑条身体至少 2 个帧样本在摇').toBeGreaterThanOrEqual(2)
  }
  // 摇晃是双向的（官方 +8、−8 各来回）：整段样本里既有正位移也有负位移。
  const all = samples.flatMap((s) => s.circles.map((c) => c.shakeX))
  expect(Math.max(...all), '读到过正向位移').toBeGreaterThan(0.1 * circleAmp)
  expect(Math.min(...all), '读到过负向位移').toBeLessThan(-0.1 * circleAmp)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E2 跟随点
// 拔线：副本里 `OsuPlayfieldRenderer.ts` 的 `renderFollowPoints` 整个不执行（或 `followPointsOf` 返回 []），整条红。
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E2 跟随点：两个连击物件之间出现 4 个点（首点 48、步长 32），新连击处没有点；出现时机 = 官方 fadeIn', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box } = await startPlay17b(page, followOsz(), '17b-follow', { breakLighten: false })
  await pauseOnce(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const read = (t: number): Promise<OsuFeedbackSnapshot> => readFeedbackAt(page, (ms) => seekPaused(page, ms), t)

  // 官方几何（`FollowPointConnection.cs:63-73`）：A(100,100) → B(300,100)，距离 200；d = 48、80、112、144（d < 200 − 32）；x = 100 + d。
  // 出现时机（`:114-122`）：fadeOut = A.time + d/200 × 800，fadeIn = fadeOut − 800（preempt = 800 × min(1, AR5 的 1200 / 450) = 800）。
  // 首点 fadeIn = 1000 + 0.24 × 800 − 800 = 392；第二点 520。
  const early = await read(300)
  expect(early.followPoints.length, 't=300：还没有点').toBe(0)
  const first = await read(500)
  expect(first.followPoints.length, 't=500：只有首点（fadeIn 392），第二点 520 才出现').toBe(1)
  // 全部点都落定、首点还没开始消失（它 1192 起消失，最后一点 776 + 400 落定）：t=1185。
  const settled = await read(1185)
  expect(settled.followPoints.length, 'A→B 之间 4 个点').toBe(4)
  const xs = settled.followPoints
    .map((p) => transform.toOsuPixel(p.x, p.y))
    .sort((a, b) => a.x - b.x)
  const wantX = [148, 180, 212, 244]
  xs.forEach((p, i) => {
    expect(Math.abs(p.x - wantX[i]!), `第 ${i + 1} 个点 x（osu!px）`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(p.y - 100), `第 ${i + 1} 个点 y`).toBeLessThanOrEqual(0.5)
  })
  for (const p of settled.followPoints) {
    expect(Math.abs(p.rotationDeg), '连线水平，箭头旋转 0°').toBeLessThanOrEqual(0.01)
    expect(p.alpha, '落定的点完全不透明').toBeGreaterThan(0.97)
    // Argon 箭头：12 × 8 osu 单位，乘 HitObject.Scale 与画布缩放，加色混合（`ArgonFollowPoint.cs:13-38`）。
    expect(Math.abs(p.widthPx - 12 * SCALE_CS5 * settled.canvasScale), '箭头宽').toBeLessThanOrEqual(0.05)
    expect(Math.abs(p.heightPx - 8 * SCALE_CS5 * settled.canvasScale), '箭头高').toBeLessThanOrEqual(0.05)
    expect(p.blend, 'Argon 箭头加色').toBe('add')
  }
  // 新连击：B → C（C 在 2600 是新连击）不连。A→B 的点最迟 1976 消失，之后到 C 出现之前整个屏上没有点。
  const afterAB = await read(2100)
  expect(afterAB.followPoints.length, 't=2100：A→B 的点已消失，B→C 因新连击不连').toBe(0)
  const beforeC = await read(2500)
  expect(beforeC.followPoints.length, 't=2500：C 即将出现，仍没有 B→C 的点').toBe(0)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E3 kiai
// 拔线：副本里 `OsuPlayfieldRenderer.ts` 的 `frameKiaiAlpha` 恒为 0（或 `kiaiFlashAlphaAt` 峰值改成 0.5），整条红。
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E3 kiai：拍前 80 ms 淡入到 0.25、拍点到峰值、之后 OutSine 淡出 max(80, 拍长 − 80)；非 kiai 段为 0；暂停时冻结', async ({ page }) => {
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
// E4 miss
// 拔线：副本里 `OsuPlayfieldRenderer.ts` 的 `updateArgonCircle` miss 分支，把 `missAlphaAt('circle', …)` 换成 `1 - 0.5 * progress` 并加 `v.piece.rotation`，整条红。
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E4 miss：圆与滑条头原地线性淡出 100 ms，不旋转、不缩放、不位移；内置滑条尾不画圆；滑条身体结束后线性淡出 240 ms', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box } = await startPlay17b(page, missOsz(), '17b-miss', { breakLighten: false })
  await pauseOnce(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const seek = (ms: number): Promise<void> => seekPaused(page, ms)
  const read = (t: number): Promise<OsuFeedbackSnapshot> => readFeedbackAt(page, seek, t)

  // 先在物件还活着、没判的时候读一次位置与整圈直径，作为「原地」的基线。
  const alive = await read(MISS_MAP.circleMs - 100)
  const base = alive.circles.find((c) => c.index === 0)!
  const c0 = transform.toCanvas(MISS_MAP.circle.x, MISS_MAP.circle.y)
  expect(Math.abs(base.x - c0.x) + Math.abs(base.y - c0.y), '基线位置在圆心').toBeLessThanOrEqual(0.05)
  expect(base.alpha, '没判之前完全不透明').toBeGreaterThan(0.99)

  /** 推进到判定发生（miss 在晚于圆时刻 149.5 ms 之后由推进步长判出），返回 ruleset 里记下的 judgedAtMs。 */
  const advanceUntilJudged = async (circleIndex: number, fromMs: number): Promise<number> => {
    for (let t = fromMs; t < fromMs + 400; t += 15) {
      await seek(t)
      const brief = await readRuleset(page)
      const c = brief.circles.find((x) => x.index === circleIndex)!
      if (c.judged && c.judgedAtMs !== null) return c.judgedAtMs
    }
    throw new Error(`圆 ${circleIndex} 一直没有被判`)
  }
  const checkFade = async (circleIndex: number, judgedAt: number, dtTarget: number, label: string): Promise<void> => {
    const snap = await read(judgedAt + dtTarget)
    const dt = snap.trackTimeMs - judgedAt
    const c = snap.circles.find((x) => x.index === circleIndex)
    const want = Math.max(0, 1 - dt / 100)
    if (!c) {
      expect(dt, `${label}：读不到这个圆时，淡出必须已经走完（dt=${dt.toFixed(1)}）`).toBeGreaterThanOrEqual(100)
      return
    }
    expect(Math.abs(c.alpha - want), `${label} dt=${dt.toFixed(1)}：alpha ${c.alpha.toFixed(4)}，官方线性 ${want.toFixed(4)}（DrawableHitCircle.cs:220-222 FadeOut(100)）`).toBeLessThanOrEqual(0.01)
    expect(c.rotation, `${label}：不旋转`).toBe(0)
    expect(Math.abs(c.scaleX - 1), `${label}：不缩放`).toBeLessThanOrEqual(1e-6)
    expect(c.shakeX, `${label}：不位移（摇晃）`).toBe(0)
    expect(Math.abs(c.diameterPx - base.diameterPx), `${label}：整圈直径不变`).toBeLessThanOrEqual(1e-3)
  }

  const j0 = await advanceUntilJudged(0, MISS_MAP.circleMs + 150)
  expect(j0, '圆是被动 miss：判定时刻在圆时刻之后 149.5 ms 起').toBeGreaterThan(MISS_MAP.circleMs + 149)
  const brief0 = await readRuleset(page)
  expect(brief0.circles.find((c) => c.index === 0)!.result, '前提：判定结果是 Miss（HitResult.Miss = 1）').toBe(1)
  for (const dt of [0, 45, 75, 95, 100, 130]) await checkFade(0, j0, dt, `圆 miss`)
  // 位置：淡出期间中心没动（取淡出中段那一帧）。
  const mid = await read(j0 + 40)
  const mc = mid.circles.find((c) => c.index === 0)
  if (mc) expect(Math.abs(mc.x - c0.x) + Math.abs(mc.y - c0.y), 'miss 淡出期间原地不动').toBeLessThanOrEqual(0.05)

  // 滑条头：头 miss 比滑条结束早得多，头的淡出就是 100 ms 线性（头圈的 alpha 还要乘滑条结束后的 240 ms，那时头早已淡完）。
  const headIndex = (await readRuleset(page)).circles.find((c) => c.sliderHead)!.index
  const jh = await advanceUntilJudged(headIndex, MISS_MAP.sliderMs + 150)
  for (const dt of [0, 45, 75, 95, 100]) await checkFade(headIndex, jh, dt, '滑条头 miss')
  // 内置外观下滑条尾不画圆（`DrawableSliderTail.cs:65` 缺省 `Empty()`，Argon 没有 SliderTailHitCircle 分支）。
  for (const t of [MISS_MAP.sliderMs + 400, MISS_MAP.sliderMs + 800, MISS_MAP.sliderMs + 1050]) {
    const snap = await read(t)
    expect(snap.sliders.length, `t=${t}：滑条在场`).toBe(1)
    expect(snap.sliders[0]!.tailVisible, `t=${t}：内置外观下尾不画圆`).toBe(false)
  }
  // 滑条身体在结束后 240 ms 线性淡出（`DrawableSlider.cs:351-355`）：终点 = 3500 + 300 / (1.4 × 100 / 500) = 4571.43。
  const sliderEnd = (await readRuleset(page)).sliders[0]!.endTime
  for (const dt of [0, 60, 120, 200]) {
    const snap = await read(sliderEnd + dt)
    const actualDt = snap.trackTimeMs - sliderEnd
    const want = Math.max(0, 1 - actualDt / 240)
    expect(Math.abs(snap.sliders[0]!.bodyAlpha - want), `滑条身体结束后 dt=${actualDt.toFixed(1)}：alpha 线性 1 − dt/240`).toBeLessThanOrEqual(0.01)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E5 转盘 RPM
// 拔线：副本里 `OsuPlayfieldRenderer.ts` 的 `updateSpinnerVisual`，把 `visual.rpmNumber.text = spinnerRpmText(s.rpm)` 改成固定 '0'（或 `showReadout` 恒 false），整条红。
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E5 转盘：RPM 数字（取整）随转速变化——慢转约 60、快转约 240、停转归 0；暂停时数字 = ruleset 的 rpm 向零取整；标签 SPINS PER MINUTE', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { toClient } = await startPlay17b(page, spinOsz(), '17b-spin')
  await startSampler(page)
  await seekToTrackTime(page, SPIN_MAP.startMs + 100)
  const centre = toClient(256, 192)
  // 阶段（轨道时刻）：1300–3300 以 60 rpm 转；–4800 以 240 rpm；–5800 光标按住不动；–6600 以 150 rpm，最后暂停。
  await driveSpinner(page, {
    cx: centre.x,
    cy: centre.y,
    r: 120,
    startMs: 1300,
    phases: [
      { untilMs: 3300, rpm: 60 },
      { untilMs: 4800, rpm: 240 },
      { untilMs: 5800, rpm: 0 },
      { untilMs: 6600, rpm: 150 },
    ],
    pauseAtEnd: true,
  })
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  const samples = await stopSampler(page)
  await hidePauseMenuForPixels(page)
  const spinner = (s: OsuFeedbackSnapshot) => s.spinners[0]
  const within = (from: number, to: number): OsuFeedbackSnapshot[] => samples.filter((s) => s.trackTimeMs >= from && s.trackTimeMs < to && spinner(s))
  const numbers = (list: OsuFeedbackSnapshot[]): number[] => list.map((s) => Number(spinner(s)!.rpmText))

  for (const s of samples) {
    const sp = spinner(s)
    if (!sp) continue
    expect(sp.rpmText, '读数是整数文字（Math.Truncate，不带小数）').toMatch(/^\d+$/)
    expect(sp.labelText, '标签').toBe('SPINS PER MINUTE')
  }
  // 还没开始转之前读数不可见（淡入从 TimeStarted 起，`ArgonSpinner.cs:122-128`）。
  for (const s of within(0, 1290)) expect(spinner(s)!.rpmAlpha, `t=${s.trackTimeMs.toFixed(0)}：还没开始转`).toBe(0)
  const slow = numbers(within(2500, 3300))
  const fast = numbers(within(4400, 4800))
  const stopped = numbers(within(5500, 5800))
  expect(slow.length, '慢转段有样本').toBeGreaterThan(5)
  expect(fast.length, '快转段有样本').toBeGreaterThan(5)
  expect(stopped.length, '停转段有样本').toBeGreaterThan(3)
  for (const v of slow) expect(v, `慢转读数 ${v}：60 rpm 的 ±12%`).toBeGreaterThanOrEqual(52)
  for (const v of slow) expect(v).toBeLessThanOrEqual(68)
  for (const v of fast) expect(v, `快转读数 ${v}：240 rpm 的 ±12%`).toBeGreaterThanOrEqual(210)
  for (const v of fast) expect(v).toBeLessThanOrEqual(270)
  for (const v of stopped) expect(v, '停转 595 ms 之后读数归 0（`SpinnerSpmCalculator.cs:47-53`）').toBe(0)
  expect(Math.min(...fast), '快转读数大于慢转读数').toBeGreaterThan(Math.max(...slow))
  // 暂停那一刻：数字 = ruleset 里的 rpm 向零取整（同一份状态，渲染器没有自己再算）。
  const finalSnap = await readFeedback(page)
  const brief = await readRuleset(page)
  const rpm = brief.spinners[0]!.rpm
  expect(rpm, '暂停时 ruleset 的 rpm 在 150 附近').toBeGreaterThan(130)
  expect(finalSnap.spinners[0]!.rpmText, `暂停时读数 = trunc(${rpm})`).toBe(String(Math.trunc(rpm)))
  expect(finalSnap.spinners[0]!.rpmVisible).toBe(true)
  expect(finalSnap.spinners[0]!.rpmAlpha, '开始转之后读数淡入完成').toBeGreaterThan(0.95)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E6 判定层（文字、环爆、tick miss 圆点）与 E8 内置命中圈
// 拔线（E6）：副本里 `osuJudgementLayer.ts` 的 `render` 整个不执行（或 `updateText` 里 `text.alpha` 恒 0）。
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

test('E6 判定层：GREAT / OK / MEH / MISS 的文字、位置、字号、alpha、环爆；miss 漂移与旋转；tick miss 圆点；每帧读数与官方公式逐帧吻合', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const { box: stageBox, toClient } = await startPlay17b(page, judgeOsz(), '17b-judge')
  await startSampler(page)
  await playJudgeRun(
    page,
    info,
    toClient,
    [
      { pos: JUDGE_MAP.great, targetMs: JUDGE_MAP.great.t, maxOvershootMs: 40 },
      // Ok 窗 (49.5, 99.5]：目标 +60、最多再晚 38 → 最晚 98，仍在 Ok；Meh 窗 (99.5, 149.5]：目标 +110、最多晚 38 → 148。
      // 派发后读时刻要过一次协议往返，机器忙时往返变长；允许量原先 25，在别的会话同时构建时有一遍用尽 6 次重试，所以放到窗内能容的最大值。
      { pos: JUDGE_MAP.ok, targetMs: JUDGE_MAP.ok.t + 60, maxOvershootMs: 38 },
      { pos: JUDGE_MAP.meh, targetMs: JUDGE_MAP.meh.t + 110, maxOvershootMs: 38 },
    ],
    // 滑条尾在 ≈5714 判完，最后一个物件判完后 RESULTS_DISPLAY_DELAY_MS（1 s）游玩屏就结算、钩子消失：停在 6000，留足读 ruleset 的余量（5.9 min 复跑里 +1500 有一遍读不到）。
    JUDGE_MAP.slider.t + 1000,
  )
  // 47l：停采样与读摘要在同一个页内任务里完成（两次协议往返在远端负载下会超过上面那点余量）。
  const { samples: allSamples, brief } = await stopSamplerWithBrief(page)
  // 派发超时会倒回重按（`pressKeyInPageAt`，`ruleset.seekTo` 撤销第一次的判定）：倒回之前的样本属于被撤销的那次，它们里的判定时刻（hitMs）与最终摘要里的
  // judgedAtMs 差 1–2 ms，下面「文字判定的来源圆」就找不到（本机慢时一遍复跑里 3 次有 1 次红在这里）。E8 同一个原因已经这样处理过，这里只取没被撤销的时间线。
  const samples = dropUndoneSamples(allSamples)
  info.annotations.push({ type: 'e6-undone-samples-dropped', description: `${allSamples.length - samples.length} of ${allSamples.length}` })
  const results = brief.circles.filter((c) => !c.sliderHead).map((c) => c.result)
  expect(results, '前提：四个圆的结果 = Great、Ok、Meh、Miss').toEqual([HitResult.Great, HitResult.Ok, HitResult.Meh, HitResult.Miss])

  const canvasScale = samples[0]!.canvasScale
  const k = hitObjectScale(5) * canvasScale
  // 舞台尺寸用开局时量好的那份（`startPlay17b` 返回的 box，`toClient` 用的也是它）：停采样之后游玩屏随时可能结算卸载，那时 `playfield-stage` 已经不在（47l）。
  const toCanvas = createOsuPlayfieldTransform(stageBox.width, stageBox.height).toCanvas
  const words: Record<number, string> = { [HitResult.Great]: 'GREAT', [HitResult.Ok]: 'OK', [HitResult.Meh]: 'MEH', [HitResult.Miss]: 'MISS' }
  // 判定色：页面里的 --judgement-* 令牌（生产构建里是 #rrggbb），由 2D 画布归一化成 0xRRGGBB。
  // 17b S3 视觉循环发现：渲染器只认 hsl() 写法时，生产构建里每个字都是白的；节点测试注入了颜色表，抓不到，只有真浏览器读得到。
  const tokenColours = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d')!
    const style = getComputedStyle(document.documentElement)
    const read = (name: string): number => {
      ctx.fillStyle = '#000001'
      ctx.fillStyle = style.getPropertyValue(name).trim()
      return parseInt(String(ctx.fillStyle).slice(1), 16)
    }
    return { great: read('--judgement-great'), ok: read('--judgement-ok'), meh: read('--judgement-meh'), miss: read('--judgement-miss'), gray: read('--judgement-ignore-miss') }
  })
  for (const [name, value] of Object.entries(tokenColours)) expect(value, `前提：令牌 ${name} 读得出，且不是白`).not.toBe(0xffffff)
  const tintOf = (result: number): number =>
    result === HitResult.Great ? tokenColours.great : result === HitResult.Ok ? tokenColours.ok : result === HitResult.Meh ? tokenColours.meh : result === HitResult.IgnoreMiss ? tokenColours.gray : tokenColours.miss
  const seenText = new Map<number, number>()
  const seenDot = new Map<number, number>()
  let maxRingRadiusSeen = 0

  for (const s of samples) {
    for (const j of s.judgements) {
      const dt = s.trackTimeMs - j.hitMs
      if (j.kind === 'text') {
        // 滑条头也是一个会出判定文字的圆（头 miss 出 MISS）。
        const circle = brief.circles.find((c) => Math.abs((c.judgedAtMs ?? -1) - j.hitMs) < 1e-6)
        expect(circle, `文字判定 ${j.text} 的来源圆（判定时刻 ${j.hitMs}）`).toBeDefined()
        const centre = toCanvas(circle!.x, circle!.y)
        expect(j.text, '文字').toBe(words[j.result])
        expect(j.tint.toString(16), `${j.text} 的颜色 = 令牌色（官方 OsuColour.ForHitResult 的位置，色值是本仓自己的）`).toBe(tintOf(j.result).toString(16))
        seenText.set(j.result, (seenText.get(j.result) ?? 0) + 1)
        expect(j.x, `${j.text} x 在圆心`).toBeCloseTo(centre.x, 1)
        if (j.result === HitResult.Miss) {
          const m = officialMissText(dt)
          expect(Math.abs(j.alpha - m.alpha), `MISS dt=${dt.toFixed(0)} alpha`).toBeLessThanOrEqual(0.02)
          expect(Math.abs(j.sizePx - 20 * k * m.scale), `MISS dt=${dt.toFixed(0)} 字号`).toBeLessThanOrEqual(0.06)
          expect(Math.abs(j.y - (centre.y + m.offsetY * k)), `MISS dt=${dt.toFixed(0)} 下落`).toBeLessThanOrEqual(0.06)
          expect(Math.abs(j.rotation - (m.rotationDeg * Math.PI) / 180), `MISS dt=${dt.toFixed(0)} 旋转`).toBeLessThanOrEqual(1e-4)
          expect(j.rings.length, 'MISS 没有环爆').toBe(0)
        } else {
          const h = officialHitText(dt)
          expect(Math.abs(j.alpha - h.alpha), `${j.text} dt=${dt.toFixed(0)} alpha`).toBeLessThanOrEqual(0.02)
          expect(Math.abs(j.sizePx - 20 * k * h.scale), `${j.text} dt=${dt.toFixed(0)} 字号 = 20 × Scale × 画布缩放 × 放大`).toBeLessThanOrEqual(0.06)
          expect(Math.abs(j.y - centre.y), `${j.text} y 在圆心`).toBeLessThanOrEqual(0.06)
          expect(j.rotation, '命中文字不旋转').toBe(0)
          const spec = j.result === HitResult.Great ? RING_SPEC.great : j.result === HitResult.Ok ? RING_SPEC.ok : RING_SPEC.meh
          expect(j.rings.length, `${j.text} 的环数（RingExplosion：Meh 3、Ok 4、Great 4 小 + 4 大）`).toBe(spec.count)
          const ringAlpha = officialRingAlpha(dt) * (1 - Math.min(1, dt / 800))
          const ratio = officialRingRatio(dt)
          const smallCount = j.result === HitResult.Great ? 4 : spec.count
          j.rings.forEach((ring, i) => {
            expect(Math.abs(ring.alpha - ringAlpha), `${j.text} 环 ${i} dt=${dt.toFixed(0)} alpha`).toBeLessThanOrEqual(0.02)
            const wantSize = (i < smallCount ? RING_SMALL_SIZE : RING_LARGE_SIZE) * k
            expect(Math.abs(ring.widthPx - wantSize), `${j.text} 环 ${i} 外径`).toBeLessThanOrEqual(0.06)
            const r = Math.hypot(ring.x - j.x, ring.y - centre.y)
            // 方向与距离是随机的：距离 ∈ [travel/2, travel]，现在位置 = 方向 × 距离 × ratio(dt)（再乘 k）。
            expect(r, `${j.text} 环 ${i} dt=${dt.toFixed(0)} 离圆心不超过行程`).toBeLessThanOrEqual(spec.travel * ratio * k + 0.1)
            expect(r, `${j.text} 环 ${i} dt=${dt.toFixed(0)} 至少走了半个行程`).toBeGreaterThanOrEqual((spec.travel / 2) * ratio * k - 0.1)
            maxRingRadiusSeen = Math.max(maxRingRadiusSeen, r)
          })
        }
      } else {
        // tick miss 圆点：tick 与尾各一个（LargeTickMiss、IgnoreMiss），在各自的位置。
        seenDot.set(j.result, (seenDot.get(j.result) ?? 0) + 1)
        expect(j.tint.toString(16), `圆点（结果 ${j.result}）的颜色 = 令牌色`).toBe(tintOf(j.result).toString(16))
        const d = officialTickMissDot(dt)
        expect(Math.abs(j.alpha - d.alpha), `圆点 dt=${dt.toFixed(0)} alpha`).toBeLessThanOrEqual(0.02)
        expect(Math.abs(j.sizePx - TICK_MISS_DOT_SIZE_OSU * k * d.scale), `圆点 dt=${dt.toFixed(0)} 直径`).toBeLessThanOrEqual(0.06)
        const slider = brief.sliders[0]!
        const nested = slider.nested.find((n) => n.judgedAtMs !== null && Math.abs(n.judgedAtMs - j.hitMs) < 1e-6 && n.result === j.result)
        expect(nested, `圆点对应的嵌套物件（判定时刻 ${j.hitMs}，结果 ${j.result}）`).toBeDefined()
        const p = toCanvas(nested!.x, nested!.y)
        expect(Math.abs(j.x - p.x) + Math.abs(j.y - p.y), '圆点在嵌套物件的位置').toBeLessThanOrEqual(0.1)
      }
    }
  }
  for (const r of [HitResult.Great, HitResult.Ok, HitResult.Meh, HitResult.Miss]) expect(seenText.get(r) ?? 0, `读到过 ${words[r]} 的文字样本`).toBeGreaterThanOrEqual(8)
  expect(seenDot.get(HitResult.LargeTickMiss) ?? 0, '读到过 tick miss 圆点（LargeTickMiss）').toBeGreaterThanOrEqual(3)
  expect(seenDot.get(HitResult.IgnoreMiss) ?? 0, '读到过滑条尾的圆点（IgnoreMiss）').toBeGreaterThanOrEqual(3)
  expect(maxRingRadiusSeen, '环真的飞出去了').toBeGreaterThan(5 * k)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E8 内置命中圈：命中后边框外径照官方 OutElasticHalf 缩小、屏上边宽保持 BORDER_THICKNESS × 缩放（±2.5%）、边框颜色从白过渡、整圈 800 ms 淡出', async ({ page }, info) => {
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

// ───────────────────────────────────────────────────────────────────────────────────────────
// E7 跟随圈四态
// 拔线一：副本里 `OsuPlayfieldRenderer.ts` 的 `updateSliderVisual`，内置分支的 `visual.follow.alpha = fc.alpha` 改成 `s.tracking ? 0.9 : 0.4`（旧两态写法），整条红。
// 拔线二（65 号票 f，「晚一帧」）：副本里 `followEventsOf` 只用「上一帧已经看到的」追踪切换（对新出现的切换晚一帧才起跟随圈动画）→ 按下段红：已记下这次按下的第一个样本画面还没有它（alpha 0，曲线要 > 0.03）。
//   按下段、脱手段只拿「这一帧开始时 ruleset 已记下这次切换」的样本去比曲线（`startSampler` 的 `recordTransitions`、`sampleHasTransition`）：按下的时间戳比渲染这一帧的时刻早、事件却在这一帧之后才被处理时，
//   这一帧的画面里还没有这次按下，不是渲染的错；没记下的样本只计数，写进 annotation `e7-unprocessed`。容差与各段样本数下限不变。
// 起点夹到 StartTime（65 号票 f 的第二个原因）：追踪切换的时刻是 ruleset 处理这次按下那一帧的时刻，帧恰好落在开始时刻 s1.t 之前几毫秒时它比 s1.t 早；
//   官方 `FollowCircle.cs:39` 与本仓 `followEventsOf` 都把动画起点夹到 `max(切换时刻, StartTime)`，期望曲线的起点也要夹（`pressFx`）。不夹时，按下比 s1.t 早 2.3 ms 以上的运行里按下段的 alpha 差就超过 0.03 的容差
//   （实测的红：早 2.6 / 2.9 / 8.4 ms，差 0.038 / 0.039 / 0.110）。反过来「渲染器不夹起点」（副本里 `followEventsOf` 取 `tr.timeMs` 不取 `max(tr.timeMs, s.startTime)`）只在 press1 早于 s1.t 约 2.3 ms 以上的运行里才红：帧落在 s1.t 之前几毫秒是随机的，造不出必现；
//   远端 ×10 里 press1 早 3.6 / 4.4 / 3.2 ms 的 3 次都红（dt=4 / 3 / 8），晚于 s1.t 的 6 次全绿（65 号票报告）。
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E7 跟随圈：未抓取 alpha 0；按下 300 ms OutQuint 放大到 2.4、alpha → 1；tick 脉冲；脱手 150 ms 放大到 2.88、alpha → 0；滑条结束 scale → 1；LargeTickHit / SliderTailHit 不出判定', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const { box, toClient } = await startPlay17b(page, followCircleOsz(), '17b-followcircle')
  await startSampler(page, { recordTransitions: true }) // 65（f）：每个样本带「这一帧开始时各滑条已有的追踪切换」
  const { s1, s2 } = FOLLOWCIRCLE_MAP
  const head1 = toClient(s1.x, s1.y)
  const head2 = toClient(s2.x, s2.y)
  await seekToTrackTime(page, s1.t - 300)
  const drive1 = await driveSlider(page, { headX: head1.x, headY: head1.y, boxLeft: box.left, boxTop: box.top, sliderIndex: 0, pressAtMs: s1.t, releaseAtMs: s1.t + 800, untilMs: s1.t + 1500 })
  await seekToTrackTime(page, s2.t - 300)
  const drive2 = await driveSlider(page, { headX: head2.x, headY: head2.y, boxLeft: box.left, boxTop: box.top, sliderIndex: 1, pressAtMs: s2.t, releaseAtMs: null, untilMs: s2.t + 1600 })
  // 82：取证——S2「尾也被追踪命中」前提远端并发时 10 次掉 1 次，推断是页面停顿时光标落后球超过跟随区；把停顿与落后量留在 annotation 里，下次复现时对账（未复现，判据没动）。
  info.annotations.push({ type: 'e7-drive', description: `S1 ${JSON.stringify(drive1)} S2 ${JSON.stringify(drive2)}（steps / 相邻步进最大间隔 ms / 一次步进里球相对上一次光标位置的最大距离 px）` })
  // 47l：S2 在 ≈5393 结束、游玩屏 ≈6393 结算；`untilMs` 离它只有几百毫秒，停采样与读摘要在同一个页内任务里完成。
  const { samples: rawSamples, brief } = await stopSamplerWithBrief(page)
  const samples = rawSamples as SampleWithTransitions[]
  const [r1, r2] = brief.sliders as [(typeof brief.sliders)[number], (typeof brief.sliders)[number]]
  info.annotations.push({ type: 'e7-transitions', description: JSON.stringify({ s1: r1.transitions, s2: r2.transitions }) })

  const followOf = (s: OsuFeedbackSnapshot, index: number): { scale: number; alpha: number; visible: boolean } | null => {
    const sl = s.sliders.find((x) => x.index === index)
    return sl ? { scale: sl.followScale, alpha: sl.followAlpha, visible: sl.followVisible } : null
  }

  // —— S1：按下、tick 脉冲、脱手 ——
  const press1 = r1.transitions.find((t) => t.tracking)!.timeMs
  const release1 = r1.transitions.find((t, i) => !t.tracking && i > 0)!.timeMs
  const tick1 = r1.nested.find((n) => n.kind === 'tick' && n.judgedAtMs !== null && n.result === HitResult.LargeTickHit)!
  expect(press1, '前提：头被按住、开始追踪').toBeGreaterThan(s1.t - 60)
  expect(release1, '前提：约 +800 脱手').toBeGreaterThan(s1.t + 700)
  expect(tick1, '前提：S1 的 tick 被追踪命中').toBeDefined()
  const tickT = tick1.judgedAtMs!
  // 跟随圈动画的起点：官方 `FollowCircle.cs:39` 是 `BeginAbsoluteSequence(Math.Max(Time.Current, StartTime))`，本仓 `OsuPlayfieldRenderer.ts` 的 `followEventsOf` 同取 `max(切换时刻, StartTime)`。
  // 追踪切换的时刻（press1）是 ruleset 处理这次按下那一帧的时刻，帧落在 s1.t 之前几毫秒时 press1 < s1.t，动画仍从 s1.t 起算；曲线要按这个时刻比。
  // 65 号票 f：远端 / 负载下 `dt=10` 差 0.038、`dt=17` 差 0.039、`dt=21` 差 0.110，恰是「press1 早于 1500 的 2.6 / 2.9 / 8.4 ms × 此处曲线斜率」，不是「还没处理到」的一帧（那样的帧 alpha 是 0，差 ≥ 0.15）。
  const pressFx = Math.max(press1, s1.t)
  let sawPulse = 0
  let phases = { before: 0, rise: 0, hold: 0, release: 0, after: 0 }
  const unprocessed: { press: number[]; release: number[] } = { press: [], release: [] }
  for (const s of samples) {
    const f = followOf(s, 0)
    if (!f) continue
    const t = s.trackTimeMs
    if (t < s1.t - 5) {
      expect(f.visible, `t=${t.toFixed(0)}：滑条还没开始，跟随圈不画`).toBe(false)
    } else if (t < pressFx - 1) {
      // 跟随圈只在 `t >= 滑条开始时刻` 才画（`OsuPlayfieldRenderer.ts` 的 `showFollow`，`visible = showFollow`）；t 落在 [s1.t - 5, s1.t) 的帧里它没画，精灵的 alpha 是初值 1，
      // 不是状态机的值（暂停态读 s1.t - 1 得 visible=false、alpha=1，见 `47l` 报告）。没画的帧没有「alpha 0」可断言；画出来的帧（≥ s1.t、还没按下）照旧要求 alpha 0。
      if (f.visible) {
        expect(f.alpha, `t=${t.toFixed(0)}：还没抓取（按下之前），alpha 0`).toBeLessThanOrEqual(0.001)
        phases.before += 1
      }
    } else if (t >= s1.t && t - pressFx < 300 && t < tickT - 5) {
      const dt = Math.max(0, t - pressFx)
      // 65（f）：这一帧开始时 ruleset 还没记下这次按下的样本，画的是「还没有这次按下」的一帧：追踪切换的时刻取输入时间戳，事件在这一帧的渲染之后才被处理时，样本的 trackTimeMs 已晚于它、画面却还没有它（alpha 0）。
      // 这样的帧不拿去和曲线比，只记账（annotation `e7-unprocessed`）；已记下之后的样本照旧逐个比，容差、样本数下限都不变——渲染器没把已记下的按下画出来（拔线、晚一帧）仍然红。
      if (!sampleHasTransition(s, 0, press1, true)) {
        unprocessed.press.push(Math.round(dt))
        continue
      }
      expect(Math.abs(f.alpha - outQuint(dt / 300)), `按下后 dt=${dt.toFixed(0)}：alpha = OutQuint(dt/300)`).toBeLessThanOrEqual(0.03)
      expect(Math.abs(f.scale - (1 + (FOLLOW_AREA - 1) * outQuint(dt / 300))), `按下后 dt=${dt.toFixed(0)}：scale 1 → 2.4（OutQuint）`).toBeLessThanOrEqual(0.04)
      phases.rise += 1
    } else if (t >= pressFx + 300 && (t < tickT - 5 || t > tickT + 245) && t < release1) {
      expect(Math.abs(f.alpha - 1), `追踪中 t=${t.toFixed(0)}：alpha 1`).toBeLessThanOrEqual(0.02)
      expect(Math.abs(f.scale - FOLLOW_AREA), `追踪中 t=${t.toFixed(0)}：scale 2.4`).toBeLessThanOrEqual(0.02)
      phases.hold += 1
    } else if (t >= tickT && t <= tickT + 240) {
      expect(f.scale, `tick 脉冲 t=${t.toFixed(0)}：不低于 2.4`).toBeGreaterThanOrEqual(FOLLOW_AREA - 0.02)
      expect(f.scale, `tick 脉冲 t=${t.toFixed(0)}：不高于 2.4 × 1.08`).toBeLessThanOrEqual(FOLLOW_AREA * 1.08 + 0.02)
      if (f.scale > FOLLOW_AREA + 0.04) sawPulse += 1
    } else if (t >= release1 && t - release1 < 150) {
      const dt = t - release1
      // 同上：脱手段只拿已经记下这次脱手的样本。
      if (!sampleHasTransition(s, 0, release1, false)) {
        unprocessed.release.push(Math.round(dt))
        continue
      }
      expect(Math.abs(f.alpha - (1 - outQuint(dt / 150))), `脱手后 dt=${dt.toFixed(0)}：alpha 1 → 0（OutQuint 150）`).toBeLessThanOrEqual(0.04)
      expect(Math.abs(f.scale - (FOLLOW_AREA + FOLLOW_AREA * 0.2 * outQuint(dt / 150))), `脱手后 dt=${dt.toFixed(0)}：scale 2.4 → 2.88`).toBeLessThanOrEqual(0.05)
      phases.release += 1
    } else if (t >= release1 + 150 && t < r1.endTime) {
      expect(f.alpha, `脱手 150 ms 之后：alpha 0`).toBeLessThanOrEqual(0.01)
      expect(Math.abs(f.scale - FOLLOW_AREA * 1.2), `脱手 150 ms 之后：scale 2.88`).toBeLessThanOrEqual(0.02)
      phases.after += 1
    }
  }
  info.annotations.push({ type: 'e7-unprocessed', description: `press（按下后 dt，ms，这一帧开始时还没记下按下）=${JSON.stringify(unprocessed.press)} release（脱手后 dt）=${JSON.stringify(unprocessed.release)} phases=${JSON.stringify(phases)}` })
  expect(phases.before + phases.rise, '读到过按下前后的样本').toBeGreaterThanOrEqual(3)
  expect(phases.hold, '读到过追踪中的稳态样本').toBeGreaterThanOrEqual(5)
  expect(phases.release, '读到过脱手过渡样本').toBeGreaterThanOrEqual(2)
  expect(phases.after, '读到过脱手后的稳态样本').toBeGreaterThanOrEqual(3)
  expect(sawPulse, '读到过 tick 脉冲（scale 超过 2.44）').toBeGreaterThanOrEqual(1)

  // —— S2：按住直到结束：结束时 scale 回到 1、alpha 淡出（`ArgonFollowCircle.cs:81-87`）——
  const nestedHits = r2.nested.filter((n) => n.result === HitResult.LargeTickHit || n.result === HitResult.SliderTailHit).map((n) => n.result)
  expect(nestedHits, '前提：S2 的 tick 与尾都被追踪命中').toContain(HitResult.LargeTickHit)
  expect(nestedHits).toContain(HitResult.SliderTailHit)
  let ending = 0
  for (const s of samples) {
    const f = followOf(s, 1)
    if (!f) continue
    const dt = s.trackTimeMs - r2.endTime
    if (dt < 0 || dt > 300) continue
    ending += 1
    expect(Math.abs(f.scale - (FOLLOW_AREA + (1 - FOLLOW_AREA) * outQuint(dt / 300))), `S2 结束后 dt=${dt.toFixed(0)}：scale 2.4 → 1（OutQuint 300）`).toBeLessThanOrEqual(0.05)
    // 325：跟随圈是滑条的孩子，乘滑条整体的 240 ms 淡出（`ArgonFollowCircle.cs:62-97`；整体 `FadeOut(240)` 在 `DrawableSlider.cs:351-366`）。
    // 原值只有 1 − OutQuint(dt/150)：dt = 27 时差 0.042，超出容差 0.04（即 0.371 × 27/240，正是整体淡出的那一层）。
    expect(Math.abs(f.alpha - (1 - outQuint(dt / 150)) * Math.max(0, 1 - dt / 240)), `S2 结束后 dt=${dt.toFixed(0)}：alpha 1 → 0（OutQuint 150），再乘滑条整体 240 ms 淡出`).toBeLessThanOrEqual(0.04)
  }
  expect(ending, '读到过 S2 结束动画的样本').toBeGreaterThanOrEqual(3)

  // —— Argon 下 LargeTickHit、SliderTailHit 不出判定（`OsuArgonSkinTransformer.cs:32-34`）；内置滑条尾不画圆 ——
  for (const s of samples) {
    for (const j of s.judgements) {
      expect([HitResult.LargeTickHit, HitResult.SliderTailHit], `判定层不该出 result=${j.result} 的东西`).not.toContain(j.result)
    }
    for (const sl of s.sliders) expect(sl.tailVisible, '内置外观下尾不画圆').toBe(false)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})