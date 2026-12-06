// 22h-1 单测：可见性类 mod 的纯规则（`visibility.ts`）。U 编号对应 phase1-design.md §4.1。
// 期望值一律手算（字面量，或在测试里写出的手算算式），不调用被测函数去算期望值。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  COVER_DAMP_HALF_TIME_MS,
  CATCH_HD_FADE_OUT_DURATION,
  CATCH_HD_FADE_OUT_OFFSET,
  FLASHLIGHT_DEFAULT_SIZE,
  FLASHLIGHT_FADE_DURATION_MS,
  FlashlightSizeTween,
  buildVisibilityConfig,
  catchHdAlpha,
  coverDamp,
  coverFilledPx,
  coverFilledStartPx,
  coverGradientPx,
  coverGradientStartPx,
  flashlightComboScale,
  flashlightBreakMultiplier,
  flashlightShapeOf,
  flashlightSizeAt,
  flashlightTransitionDurationMs,
  flashlightSmoothness,
  flashlightTargetSizePx,
  maniaCoverFilledFraction,
  maniaHdCoverage,
  maniaHdFilledFraction,
  osuDefaultFadeInMs,
  osuFlashlightFollowStep,
  osuHdCircleAlpha,
  osuHdHidesApproachCircle,
  osuHdSliderBodyAlpha,
  osuHdSpinnerAlpha,
  osuHdTickAlpha,
  OSU_FLASHLIGHT_DEFAULT_FOLLOW_DELAY_MS,
  taikoFlashlightCentrePx,
  taikoHdAlpha,
  taikoHdAlphaForObject,
} from './visibility.ts'

const EPS = 1e-9

function near(actual: number, expected: number, msg = '', eps = EPS): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} actual=${actual} expected=${expected}`)
}

// ── U1 osu! HD：圆圈 ──────────────────────────────────────────────────────

test('U1 osu HD 圆圈 alpha：P=600、S=0 时 t−S 为 −600/−480/−360/−270/−180，alpha 为 0/0.5/1/0.5/0（手算：淡入 0.4P=240，淡出自 0.6P 起、时长 0.3P=180）', () => {
  const S = 0
  const P = 600
  near(osuHdCircleAlpha(-600, S, P), 0, 'U1 t=-600')
  near(osuHdCircleAlpha(-480, S, P), 0.5, 'U1 t=-480')
  near(osuHdCircleAlpha(-360, S, P), 1, 'U1 t=-360')
  near(osuHdCircleAlpha(-270, S, P), 0.5, 'U1 t=-270')
  near(osuHdCircleAlpha(-180, S, P), 0, 'U1 t=-180')
})

test('U1 osu HD 圆圈：淡入中段 t=−420 为 0.75（(−420+600)/240）；淡出起点 S−0.6P=−360 之后 30ms 为 1−30/180', () => {
  near(osuHdCircleAlpha(-420, 0, 600), 0.75, 'U1 淡入中段')
  near(osuHdCircleAlpha(-330, 0, 600), 1 - 30 / 180, 'U1 淡出开始后 30ms')
})

// ── U1b：滑条本体、tick、转盘 ───────────────────────────────────────────────

test('U1b 滑条本体：P=600、F=400、S=0、E=1000，t=S 时 u=200/1200，alpha=(5/6)²=25/36；淡入 t=S−400 为 0.5', () => {
  near(osuHdSliderBodyAlpha(0, 0, 600, 400, 1000), 25 / 36, 'U1b 滑条 t=S')
  near(osuHdSliderBodyAlpha(-400, 0, 600, 400, 1000), 0.5, 'U1b 滑条淡入中段')
  near(osuHdSliderBodyAlpha(1000, 0, 600, 400, 1000), 0, 'U1b 滑条终点')
})

test('U1b 滑条 tick：P=600 时 d=min(450,1000)=450，中点 T−225 处 alpha=0.5，T−450 处为 1，T 处为 0', () => {
  const T = 1000
  near(osuHdTickAlpha(T - 225, T, 600), 0.5, 'U1b tick 中点')
  near(osuHdTickAlpha(T - 450, T, 600), 1, 'U1b tick 淡出起点')
  near(osuHdTickAlpha(T, T, 600), 0, 'U1b tick 终点')
})

test('U1b tick 的 d 有 1000 上限：P=1800 时 d=min(1650,1000)=1000，中点 T−500 处为 0.5', () => {
  near(osuHdTickAlpha(1000 - 500, 1000, 1800), 0.5, 'U1b tick 上限中点')
})

test('U1b 转盘：淡出自 E 起、时长 0.3P=180（P=600）；E+90 为 0.5，E+180 为 0', () => {
  near(osuHdSpinnerAlpha(1000, 1000, 600), 1, 'U1b 转盘 E 处')
  near(osuHdSpinnerAlpha(1090, 1000, 600), 0.5, 'U1b 转盘中点')
  near(osuHdSpinnerAlpha(1180, 1000, 600), 0, 'U1b 转盘结束')
})

// ── U1c：默认淡入 ──────────────────────────────────────────────────────────

test('U1c 默认淡入 400·min(1, P/450)：AR>10 即 P<450 时缩短（P=300 为 400·300/450），P≥450 为 400', () => {
  near(osuDefaultFadeInMs(300), (400 * 300) / 450, 'U1c P=300')
  near(osuDefaultFadeInMs(225), 200, 'U1c P=225')
  near(osuDefaultFadeInMs(450), 400, 'U1c P=450')
  near(osuDefaultFadeInMs(600), 400, 'U1c P=600')
})

// ── U1d：首个物件增强可见 ───────────────────────────────────────────────────

test('U1d 增强可见：普通 HD 在 S−P 隐藏 approach circle，增强的第一个物件保留它（osu!）', () => {
  assert.equal(osuHdHidesApproachCircle(false), true)
  assert.equal(osuHdHidesApproachCircle(true), false)
})

test('U1d taiko 第一个物件：增强态 alpha 恒为 1；普通态按 preempt=1000、S=2000 在 1000/1187.5/1375 为 1/0.5/0', () => {
  const S = 2000
  const preempt = 1000
  for (const t of [1000, 1187.5, 1375, 2500]) near(taikoHdAlphaForObject(t, S, preempt, true), 1, `U1d 增强 t=${t}`)
  near(taikoHdAlphaForObject(1000, S, preempt, false), 1, 'U1d 普通 t=1000')
  near(taikoHdAlphaForObject(1187.5, S, preempt, false), 0.5, 'U1d 普通 t=1187.5')
  near(taikoHdAlphaForObject(1375, S, preempt, false), 0, 'U1d 普通 t=1375')
})

// ── U2：taiko ─────────────────────────────────────────────────────────────

test('U2 taiko HD：preempt 由调用方给（16:9、SV=1 的手算值 (16/9·480−160)/100·1000/1.4 ≈ 4952.38）；alpha 在 S−p、+0.1875p、+0.375p 为 1/0.5/0', () => {
  const p = ((16 / 9) * 480 - 160) / 100 * 1000 / 1.4
  near(p, 4952.380952380952, 'U2 手算 preempt', 1e-6)
  const S = 10000
  near(taikoHdAlpha(S - p, S, p), 1, 'U2 起点')
  near(taikoHdAlpha(S - p + 0.1875 * p, S, p), 0.5, 'U2 中点')
  near(taikoHdAlpha(S - p + 0.375 * p, S, p), 0, 'U2 终点')
})

test('U2 taiko HD：SV=2 时 preempt 减半，淡出起点与时长随之减半（S−p/2 为 1，+0.1875·p/2 为 0.5）', () => {
  const p = ((16 / 9) * 480 - 160) / 100 * 1000 / 1.4 / 2
  const S = 10000
  near(taikoHdAlpha(S - p, S, p), 1, 'U2 SV=2 起点')
  near(taikoHdAlpha(S - p + 0.1875 * p, S, p), 0.5, 'U2 SV=2 中点')
  near(taikoHdAlpha(S, S, p), 0, 'U2 SV=2 命中时刻已不可见')
})

// ── U3：catch ─────────────────────────────────────────────────────────────

test('U3 catch HD：AR9（P=600）时 S−360 为 1，S−312 为 0.5，S−264 为 0（offset=0.6P=360，时长 0.16P=96）', () => {
  near(catchHdAlpha(-360, 0, 600), 1, 'U3 AR9 起点')
  near(catchHdAlpha(-312, 0, 600), 0.5, 'U3 AR9 中点')
  near(catchHdAlpha(-264, 0, 600), 0, 'U3 AR9 终点')
})

test('U3 catch HD：AR5（P=1200）时起点 S−720，时长 192；S−624 为 0.5，S−528 为 0', () => {
  near(catchHdAlpha(-720, 0, 1200), 1, 'U3 AR5 起点')
  near(catchHdAlpha(-624, 0, 1200), 0.5, 'U3 AR5 中点')
  near(catchHdAlpha(-528, 0, 1200), 0, 'U3 AR5 终点')
  assert.equal(CATCH_HD_FADE_OUT_OFFSET, 0.6)
  assert.equal(CATCH_HD_FADE_OUT_DURATION, 0.44)
})

// ── U4：mania 覆盖量 ───────────────────────────────────────────────────────

test('U4 mania HD 覆盖量（相对 768）：combo 0/120/240/480/1000 → 160/220/280/400/400 px；休息时为 0（手算 min(400, 160+0.5c)）', () => {
  near(maniaHdCoverage(0, false) * 768, 160, 'U4 combo 0')
  near(maniaHdCoverage(120, false) * 768, 220, 'U4 combo 120')
  near(maniaHdCoverage(240, false) * 768, 280, 'U4 combo 240')
  near(maniaHdCoverage(480, false) * 768, 400, 'U4 combo 480（达上限）')
  near(maniaHdCoverage(1000, false) * 768, 400, 'U4 combo 1000（仍是上限）')
  near(maniaHdCoverage(240, true) * 768, 0, 'U4 休息时段')
  near(maniaHdCoverage(0, true), 0, 'U4 休息时段 combo 0')
})

test('U4b 默认布局（hitPosition=150，scrollLength=558）下的覆盖区像素：combo 0 为 160·558/618，combo 120 为 220·558/618，combo 480 为 400·558/618', () => {
  const scroll = 558
  near(coverFilledPx(maniaHdFilledFraction(maniaHdCoverage(0, false), 150), scroll), (160 * 558) / 618, 'U4b combo 0')
  near(coverFilledPx(maniaHdFilledFraction(maniaHdCoverage(120, false), 150), scroll), (220 * 558) / 618, 'U4b combo 120')
  near(coverFilledPx(maniaHdFilledFraction(maniaHdCoverage(480, false), 150), scroll), (400 * 558) / 618, 'U4b combo 480')
  near(coverFilledPx(maniaHdFilledFraction(maniaHdCoverage(240, true), 150), scroll), 0, 'U4b 休息')
})

// ── U5：Cover 遮罩几何 ─────────────────────────────────────────────────────

test('U5 Cover 填充高度：coverage 0.2/0.5/0.8 → 0.2·558=111.6、279、446.4；渐变高恒为 0.25·558=139.5', () => {
  near(coverFilledPx(maniaCoverFilledFraction(0.2), 558), 0.2 * 558, 'U5 0.2')
  near(coverFilledPx(maniaCoverFilledFraction(0.5), 558), 279, 'U5 0.5')
  near(coverFilledPx(maniaCoverFilledFraction(0.8), 558), 0.8 * 558, 'U5 0.8')
  near(coverGradientPx(558), 139.5, 'U5 渐变高')
  near(coverGradientPx(100), 25, 'U5 渐变高（另一滚动长度）')
})

test('U5 方向（along）：filled 贴出生侧 [0, 111.6]，渐变在其外侧 [111.6, 251.1]', () => {
  const f = 0.2 * 558
  near(coverFilledStartPx('along', f, 558), 0, 'U5 along filled 起点')
  near(coverGradientStartPx('along', f, 558), f, 'U5 along 渐变起点')
  near(coverGradientStartPx('along', f, 558) + coverGradientPx(558), 111.6 + 139.5, 'U5 along 渐变终点')
})

test('U5 方向（against）：filled 贴判定线侧 [446.4, 558]，渐变在其外侧 [306.9, 446.4]', () => {
  const f = 0.8 * 558
  near(coverFilledStartPx('against', f, 558), 558 - 446.4, 'U5 against filled 起点')
  near(coverGradientStartPx('against', f, 558), 558 - 446.4 - 139.5, 'U5 against 渐变起点')
  near(coverGradientStartPx('against', f, 558) + coverGradientPx(558), 558 - 446.4, 'U5 against 渐变终点贴 filled 起点')
})

// ── U5b：阻尼 ─────────────────────────────────────────────────────────────

test('U5b 阻尼：半衰期 25ms；Δt=25 时剩余一半，Δt=50 时剩余四分之一，|Δt| 取绝对值', () => {
  assert.equal(COVER_DAMP_HALF_TIME_MS, 25)
  near(coverDamp(1, 0, 25), 0.5, 'U5b Δt=25')
  near(coverDamp(1, 0, 50), 0.25, 'U5b Δt=50')
  near(coverDamp(1, 0, -25), 0.5, 'U5b 负 Δt 按绝对值')
  near(coverDamp(0, 1, 25), 0.5, 'U5b 向上收敛')
})

test('U5b 阻尼：Δt=0 不移动；Δt 很大时收敛到目标（0.5^40 ≈ 9.1e-13）', () => {
  near(coverDamp(1, 0, 0), 1, 'U5b Δt=0')
  near(coverDamp(1, 0, 25 * 40), 0, 'U5b 收敛', 1e-11)
})

// ── U6：FL 尺寸 ───────────────────────────────────────────────────────────

test('U6 FL 默认尺寸：osu 125、taiko 200、catch 203.125、mania 50（官方 DefaultFlashlightSize）', () => {
  assert.equal(FLASHLIGHT_DEFAULT_SIZE.osu, 125)
  assert.equal(FLASHLIGHT_DEFAULT_SIZE.taiko, 200)
  assert.equal(FLASHLIGHT_DEFAULT_SIZE.catch, 203.125)
  assert.equal(FLASHLIGHT_DEFAULT_SIZE.mania, 50)
})

test('U6 osu! FL：combo 99 → 125；100 → 125·0.8125=101.5625；199 → 101.5625；200 → 125·0.625=78.125；休息 → 125·2.5=312.5；倍率 2 → 250', () => {
  const sz = (combo: number, isBreak = false, mult = 1) => flashlightTargetSizePx('osu', mult, true, combo, isBreak)
  near(sz(99), 125, 'U6 osu combo 99')
  near(sz(100), 101.5625, 'U6 osu combo 100')
  near(sz(199), 101.5625, 'U6 osu combo 199')
  near(sz(200), 78.125, 'U6 osu combo 200')
  near(sz(0, true), 312.5, 'U6 osu 休息')
  near(sz(0, false, 2), 250, 'U6 osu 倍率 2')
  near(sz(200, true), 312.5, 'U6 osu 休息优先于连击（不是 78.125·2.5）')
})

test('U6 taiko FL：combo 0/100/200 → 200/162.5/125', () => {
  const sz = (combo: number) => flashlightTargetSizePx('taiko', 1, true, combo, false)
  near(sz(0), 200, 'U6 taiko combo 0')
  near(sz(100), 162.5, 'U6 taiko combo 100')
  near(sz(200), 125, 'U6 taiko combo 200')
})

test('U6 catch FL：combo 0/100/200 → 203.125/179.765625/156.40625（catch 覆写为 0.885、0.770）', () => {
  const sz = (combo: number) => flashlightTargetSizePx('catch', 1, true, combo, false)
  near(sz(0), 203.125, 'U6 catch combo 0', 1e-9)
  near(sz(100), 203.125 * 0.885, 'U6 catch combo 100', 1e-6)
  near(sz(200), 203.125 * 0.77, 'U6 catch combo 200', 1e-6)
  near(sz(100), 179.765625, 'U6 catch combo 100 的小数字面值', 1e-6)
  near(sz(200), 156.40625, 'U6 catch combo 200 的小数字面值', 1e-6)
})

test('U6 mania FL：comboBasedSize 默认关（默认不随连击），开启后 combo 200 → 50·0.625=31.25，休息 → 125 不论开关', () => {
  near(flashlightTargetSizePx('mania', 1, false, 200, false), 50, 'U6 mania 默认不随连击')
  near(flashlightTargetSizePx('mania', 1, true, 200, false), 31.25, 'U6 mania 开启后 combo 200')
  near(flashlightTargetSizePx('mania', 1, false, 0, true), 125, 'U6 mania 休息 关')
  near(flashlightTargetSizePx('mania', 1, true, 0, true), 125, 'U6 mania 休息 开')
})

test('A8 休息倍率：catch 1.538（203.125 × 1.538 = 312.4...），osu!、taiko、mania 仍 2.5；休息优先于连击（ppy/osu 44f9665）', () => {
  near(flashlightBreakMultiplier('catch'), 1.538, 'A8 catch 倍率')
  near(flashlightBreakMultiplier('osu'), 2.5, 'A8 osu 倍率')
  near(flashlightBreakMultiplier('taiko'), 2.5, 'A8 taiko 倍率')
  near(flashlightBreakMultiplier('mania'), 2.5, 'A8 mania 倍率')
  near(flashlightTargetSizePx('catch', 1, true, 0, true), 203.125 * 1.538, 'A8 catch 休息尺寸', 1e-9)
  near(flashlightTargetSizePx('catch', 1, true, 200, true), 203.125 * 1.538, 'A8 catch 休息优先于连击', 1e-9)
  near(flashlightTargetSizePx('catch', 1.5, true, 0, true), 203.125 * 1.5 * 1.538, 'A8 catch 休息 × 尺寸倍率', 1e-9)
  near(flashlightTargetSizePx('taiko', 1, true, 0, true), 500, 'A8 taiko 休息 200 × 2.5')
})

test('A8 过渡时长恒速（44f9665）：|Δ| / DefaultFlashlightSize / 速度；osu!、taiko 速度 1.875/1000，catch 1.154/1000，mania 固定 800', () => {
  // osu!：125 → 101.5625，Δ = 23.4375，相对 0.1875，÷ 0.001875 = 100 ms。
  near(flashlightTransitionDurationMs('osu', 125, 101.5625), 100, 'A8 osu 连击 100', 1e-9)
  // osu!：125 → 312.5，Δ = 187.5，相对 1.5，÷ 0.001875 = 800 ms（官方 PR 说的「0~100 连击且休息起止时恰好 800」）。
  near(flashlightTransitionDurationMs('osu', 125, 312.5), 800, 'A8 osu 休息', 1e-9)
  near(flashlightTransitionDurationMs('osu', 312.5, 125), 800, 'A8 osu 出休息', 1e-9)
  // 速度只看相对默认尺寸的差，与 SizeMultiplier 无关：倍率 2：250 → 312.5 Δ 62.5，相对 0.5，÷ 0.001875。
  near(flashlightTransitionDurationMs('osu', 250, 312.5), 0.5 / 0.001875, 'A8 osu 倍率 2')
  // taiko：200 → 162.5，相对 0.1875，÷ 0.001875 = 100 ms；200 → 500 相对 1.5 → 800 ms。
  near(flashlightTransitionDurationMs('taiko', 200, 162.5), 100, 'A8 taiko 连击 100', 1e-9)
  near(flashlightTransitionDurationMs('taiko', 200, 500), 800, 'A8 taiko 休息', 1e-9)
  // catch：203.125 → 203.125 × 0.885，相对 0.115，÷ 0.001154。
  near(flashlightTransitionDurationMs('catch', 203.125, 203.125 * 0.885), 0.115 / 0.001154, 'A8 catch 连击 100', 1e-9)
  // catch：203.125 → 203.125 × 1.538，相对 0.538，÷ 0.001154 = 466.2 ms。
  near(flashlightTransitionDurationMs('catch', 203.125, 203.125 * 1.538), 0.538 / 0.001154, 'A8 catch 休息', 1e-9)
  // mania 固定 800，不论差多少。
  near(flashlightTransitionDurationMs('mania', 50, 51), 800, 'A8 mania 固定')
  near(flashlightTransitionDurationMs('mania', 50, 125), 800, 'A8 mania 固定（休息）')
  // 没有差就没有过渡。
  near(flashlightTransitionDurationMs('osu', 125, 125), 0, 'A8 无差')
})

test('A8 taiko FL 光斑中心：208 × 1.6 × Scale.X，x、y 同值，Scale.X = barHeight / 200（ppy/osu 9f227ed）', () => {
  // 1920×1080（16:9）：barHeight = 1080 × 200/768 = 281.25，Scale.X = 1.40625，中心 = 332.8 × 1.40625 = 468。
  near(taikoFlashlightCentrePx(281.25), 468, 'A8 taiko 1080p', 1e-9)
  // 1280×720：barHeight = 187.5，Scale.X = 0.9375，中心 = 312。
  near(taikoFlashlightCentrePx(187.5), 312, 'A8 taiko 720p', 1e-9)
  // barHeight = 200（Scale.X = 1）：就是 332.8。
  near(taikoFlashlightCentrePx(200), 332.8, 'A8 taiko Scale 1', 1e-9)
})

test('A8 flashlightSizeAt 的时长参数：50 ms 的过渡在 25 ms 时走一半；时长 0 直接到终点', () => {
  near(flashlightSizeAt(100, 200, 1000, 1025, 50), 150, 'A8 半程')
  near(flashlightSizeAt(100, 200, 1000, 1000, 0), 200, 'A8 零时长（起点处即终点）')
  near(flashlightSizeAt(100, 200, 1000, 999, 0), 100, 'A8 零时长，早于起点')
})

test('U6 连击缩放：基类 ≥200 取 0.625、≥100 取 0.8125；catch 为 0.77、0.885', () => {
  near(flashlightComboScale('osu', 199), 0.8125, 'U6 基类 199')
  near(flashlightComboScale('osu', 200), 0.625, 'U6 基类 200')
  near(flashlightComboScale('catch', 99), 1, 'U6 catch 99')
  near(flashlightComboScale('catch', 100), 0.885, 'U6 catch 100')
  near(flashlightComboScale('catch', 200), 0.77, 'U6 catch 200')
})

test('U6 形状与平滑度：osu!、taiko、catch 为圆斑、平滑 1.4；mania 为带、平滑 1.1（未覆写即基类默认）', () => {
  assert.equal(flashlightShapeOf('osu'), 'circle')
  assert.equal(flashlightShapeOf('taiko'), 'circle')
  assert.equal(flashlightShapeOf('catch'), 'circle')
  assert.equal(flashlightShapeOf('mania'), 'band')
  near(flashlightSmoothness('osu'), 1.4, 'U6 osu 平滑')
  near(flashlightSmoothness('taiko'), 1.4, 'U6 taiko 平滑')
  near(flashlightSmoothness('catch'), 1.4, 'U6 catch 平滑')
  near(flashlightSmoothness('mania'), 1.1, 'U6 mania 平滑')
})

// ── U7：尺寸过渡 ───────────────────────────────────────────────────────────

test('U7 尺寸过渡（mania 的固定 800 ms；其余模式见 A8 的恒速用例）：800ms 线性，中点为一半；早于起点钳在起点，晚于终点钳在终点', () => {
  assert.equal(FLASHLIGHT_FADE_DURATION_MS, 800)
  near(flashlightSizeAt(125, 250, 1000, 1400), 187.5, 'U7 中点')
  near(flashlightSizeAt(125, 250, 1000, 1000), 125, 'U7 起点')
  near(flashlightSizeAt(125, 250, 1000, 1800), 250, 'U7 终点')
  near(flashlightSizeAt(125, 250, 1000, 900), 125, 'U7 早于起点')
  near(flashlightSizeAt(125, 250, 1000, 3000), 250, 'U7 晚于终点')
})

test('U7 中途改目标从当前值重起：125→250 在 1000ms 起、到 1400 为 187.5；在 1400 改为 62.5，1800 为 125，2200 为 62.5', () => {
  const tw = new FlashlightSizeTween(125, 0, 'mania')
  near(tw.valueAt(5000), 125, 'U7 初次到位瞬时（不过渡）')
  tw.setTarget(250, 1000)
  near(tw.valueAt(1400), 187.5, 'U7 第一段中点')
  tw.setTarget(62.5, 1400)
  near(tw.valueAt(1400), 187.5, 'U7 改目标处连续')
  near(tw.valueAt(1800), 125, 'U7 第二段中点')
  near(tw.valueAt(2200), 62.5, 'U7 第二段终点')
})

test('U7 同一目标不重起：在 1400 的第二段中途再次 setTarget(62.5)，2000 的值仍按原段 (2000−1400)/800=0.75 算为 93.75', () => {
  const tw = new FlashlightSizeTween(125, 0, 'mania')
  tw.setTarget(250, 1000)
  tw.setTarget(62.5, 1400)
  tw.setTarget(62.5, 1600)
  near(tw.valueAt(2000), 93.75, 'U7 同一目标不重起')
})

test('U7 snapTo 直接跳到目标：seek 后 3000 与 3500 都是 100', () => {
  const tw = new FlashlightSizeTween(125, 0, 'mania')
  tw.setTarget(250, 1000)
  tw.snapTo(100, 3000)
  near(tw.valueAt(3000), 100, 'U7 snap 处')
  near(tw.valueAt(3500), 100, 'U7 snap 之后')
})

// ── U8：osu! 跟随 ──────────────────────────────────────────────────────────

test('U8 osu! 跟随步进：dt=8、delay=120 时系数 (8/120)·(2−8/120)≈0.12889（手算），从 0 走到 100 的 12.889', () => {
  near(osuFlashlightFollowStep(0, 100, 8, 120), 100 * (8 / 120) * (2 - 8 / 120), 'U8 dt=8')
  near(osuFlashlightFollowStep(50, 150, 8, 120), 50 + 100 * (8 / 120) * (2 - 8 / 120), 'U8 dt=8 非零起点')
})

test('U8 osu! 跟随步进：dt=120 与 dt=500 都到达终点（系数夹到 1）；负 dt 按绝对值', () => {
  near(osuFlashlightFollowStep(0, 100, 120, 120), 100, 'U8 dt=120')
  near(osuFlashlightFollowStep(0, 100, 500, 120), 100, 'U8 dt=500')
  near(osuFlashlightFollowStep(0, 100, -8, 120), 100 * (8 / 120) * (2 - 8 / 120), 'U8 负 dt')
})

// ── 配置：buildVisibilityConfig ───────────────────────────────────────────

test('配置：只给 HD 时 hidden=true、其余为空，官方默认 increaseFirstObjectVisibility=true（OsuConfigManager.cs:162）', () => {
  const c = buildVisibilityConfig('osu', ['HD'])
  assert.equal(c.hidden, true)
  assert.equal(c.flashlight, null)
  assert.equal(c.cover, null)
  assert.equal(c.fadeIn, false)
  assert.equal(c.onlyFadeApproachCircles, false)
  assert.equal(c.increaseFirstObjectVisibility, true)
  assert.deepEqual(c.breaks, [])
  assert.equal(c.gameplayStartTimeMs, null)
})

test('配置：没有可见性 mod 时全部为空', () => {
  const c = buildVisibilityConfig('osu', ['DT', 'NC'])
  assert.equal(c.hidden, false)
  assert.equal(c.flashlight, null)
  assert.equal(c.cover, null)
})

test('配置：FL 的默认值照官方——mania 不随连击（comboBasedSize=false），其它模式随连击；followDelay 默认 120', () => {
  assert.deepEqual(buildVisibilityConfig('osu', ['FL']).flashlight, { sizeMultiplier: 1, comboBasedSize: true, followDelayMs: 120 })
  assert.deepEqual(buildVisibilityConfig('taiko', ['FL']).flashlight, { sizeMultiplier: 1, comboBasedSize: true, followDelayMs: 120 })
  assert.deepEqual(buildVisibilityConfig('catch', ['FL']).flashlight, { sizeMultiplier: 1, comboBasedSize: true, followDelayMs: 120 })
  assert.deepEqual(buildVisibilityConfig('mania', ['FL']).flashlight, { sizeMultiplier: 1, comboBasedSize: false, followDelayMs: 120 })
})

test('配置：设置超出官方范围时夹紧并吸附精度（size 范围按模式；mania 上限 3）', () => {
  assert.equal(buildVisibilityConfig('osu', ['FL'], { flashlightSizeMultiplier: 5 }).flashlight?.sizeMultiplier, 2)
  assert.equal(buildVisibilityConfig('taiko', ['FL'], { flashlightSizeMultiplier: 5 }).flashlight?.sizeMultiplier, 1.5)
  assert.equal(buildVisibilityConfig('mania', ['FL'], { flashlightSizeMultiplier: 5 }).flashlight?.sizeMultiplier, 3)
  assert.equal(buildVisibilityConfig('mania', ['FL'], { flashlightSizeMultiplier: 0.01 }).flashlight?.sizeMultiplier, 0.5)
  near(buildVisibilityConfig('osu', ['FL'], { flashlightSizeMultiplier: 1.04 }).flashlight!.sizeMultiplier, 1.0, 'U 吸附 1.04→1.0')
  near(buildVisibilityConfig('osu', ['FL'], { flashlightSizeMultiplier: 1.06 }).flashlight!.sizeMultiplier, 1.1, 'U 吸附 1.06→1.1')
})

test('配置：osu! 的 follow_delay 默认 120（OsuModFlashlight.cs:24）；夹到 [120, 1200]，精度 120（400→360，9999→1200，50→120）', () => {
  assert.equal(OSU_FLASHLIGHT_DEFAULT_FOLLOW_DELAY_MS, 120)
  assert.equal(buildVisibilityConfig('osu', ['FL']).flashlight?.followDelayMs, 120)
  assert.equal(buildVisibilityConfig('osu', ['FL'], { flashlightFollowDelayMs: 400 }).flashlight?.followDelayMs, 360)
  assert.equal(buildVisibilityConfig('osu', ['FL'], { flashlightFollowDelayMs: 9999 }).flashlight?.followDelayMs, 1200)
  assert.equal(buildVisibilityConfig('osu', ['FL'], { flashlightFollowDelayMs: 50 }).flashlight?.followDelayMs, 120)
})

test('配置：CO 的 coverage 默认 0.5，范围 [0.2, 0.8]，精度 0.1；direction 默认 along', () => {
  assert.deepEqual(buildVisibilityConfig('mania', ['CO']).cover, { coverage: 0.5, direction: 'along' })
  assert.equal(buildVisibilityConfig('mania', ['CO'], { coverCoverage: 0.95 }).cover?.coverage, 0.8)
  assert.equal(buildVisibilityConfig('mania', ['CO'], { coverCoverage: 0.05 }).cover?.coverage, 0.2)
  assert.equal(buildVisibilityConfig('mania', ['CO'], { coverCoverage: 0.33 }).cover?.coverage, 0.3)
  assert.equal(buildVisibilityConfig('mania', ['CO'], { coverDirection: 'against' }).cover?.direction, 'against')
})

test('配置：mania 的 HD、FI、CO 三者的标志位互不混淆；FI 只在 mania 生效', () => {
  const hd = buildVisibilityConfig('mania', ['HD'])
  assert.equal(hd.hidden, true)
  assert.equal(hd.fadeIn, false)
  assert.equal(hd.cover, null)
  const fi = buildVisibilityConfig('mania', ['FI'])
  assert.equal(fi.hidden, true)
  assert.equal(fi.fadeIn, true)
  assert.equal(fi.cover, null)
  const co = buildVisibilityConfig('mania', ['CO'])
  assert.equal(co.hidden, false)
  assert.equal(co.fadeIn, false)
  assert.notEqual(co.cover, null)
  assert.equal(buildVisibilityConfig('osu', ['FI', 'CO']).fadeIn, false)
  assert.equal(buildVisibilityConfig('osu', ['FI', 'CO']).cover, null)
})

test('配置：onlyFadeApproachCircles 只在 osu! 的 HD 下生效；首个物件增强可见可由设置关掉', () => {
  assert.equal(buildVisibilityConfig('osu', ['HD'], { onlyFadeApproachCircles: true }).onlyFadeApproachCircles, true)
  assert.equal(buildVisibilityConfig('taiko', ['HD'], { onlyFadeApproachCircles: true }).onlyFadeApproachCircles, false)
  assert.equal(buildVisibilityConfig('osu', ['HD'], { increaseFirstObjectVisibility: false }).increaseFirstObjectVisibility, false)
})
