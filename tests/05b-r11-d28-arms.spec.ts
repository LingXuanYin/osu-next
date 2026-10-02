// 05b 修复轮 11 / DEBTS D28 —— **六臂单变量实验**（冻结规格：`.tmp/d28-3arm/ARMS-FOR-05B.md`）。
//
// 这不是「再测一遍 D28」的 spec。它的目的是**唯一能做定案级判别的那一件事**：
//   固定半径 r₀、固定根数 k，只扫**壳层底色 B** —— 看「有条形 − 无条形」的增量 Δ(B) 是
//   **平**（plus-lighter 加法生效 ⇒ D28 的前提假）还是**降**（对外真在做 source-over alpha ⇒ D28 成立）。
//
// 为什么别的判据不行（规格 §⑥ 开头三条，逐条抄下来防后来人重犯）：
//   · 暗底上两模型**逐位相同**：source-over 的预测 `Δ=a(S−B)`，B≈15 ⇒ 每根差 a·B≈1.5 色阶，
//     低于噪声 ⇒ 那是「零灵敏度实验」，不是「零效应实验」。
//   · **⑤ 的 k 扫读线性不能排除 alpha 模型**：固定 r₀ 下加法与 alpha 都是 k 的**线性函数**、只差斜率。
//   · 只有 B 依赖能分开它们。且固定 r₀ 同时免疫三个 confound（k↔半径反相关、辉光同乘、条宽覆盖恒定）。
//
// 系数（leader 推导、advisor 复核）：每根白条 premult 51、alpha 0.2，组内 plus-lighter 对 premult 与
// alpha 同时求和 ⇒ 组 alpha=0.2k；再乘 svg 自己的 opacity 0.5 ⇒ **层 alpha=0.1k**
// ⇒ alpha 模型 `Δ_alpha(B) = 25.5k − 0.1k·B`（**斜率 −0.1k**），加法模型 `Δ_add(B) = 25.5k`（平）。
// ⇒ B=0 时两模型逐位相同，分离量 = `0.1·k·B`。**这就是上一轮「零功率」的机制，不是「灵敏度低」。**
//
// ⚠️ **撞顶只可能发生在加法臂**（advisor 核，leader 复算）：
//   · 加法臂 `B > 255 − 25.5k` 处封顶，封顶后 `Δ_add = 255 − B` ⇒ 斜率 **−1**，**比真 alpha 的
//     −0.1k 更陡** ⇒ 按「平=加法/斜=alpha」读，**被撞顶的真加法会伪装成 alpha**（朝向「D28 成立」
//     的假阳性，最贵的方向）。本 spec 的处置：**逐点判 cap、把撞顶点标 `CAP-SUSPECT(additive arm)`
//     并排除出斜率拟合**，绝不让它进判别。
//   · alpha 臂：`out = C_s + (1−a_s)·B ≤ 255` 对**任意**源色/底/alpha 恒成立（有界性，与条色无关）
//     ⇒ **结构性不可能撞顶**。alpha 臂若出现陡降，**不是 cap**，标 `UNEXPLAINED-NONLINEARITY`，
//     另查 ICC/量化/辉光梯度。
//
// ⚠️ **注入位置必须是 `.app-shell`，绝不能是 `body`**（规格有效性前提 1）：链路
// `svg → .menu-logo-wrap → .ss-logo-facade → .ss-header → main → #app → .app-shell → body` 中
// 除 `.app-shell` 外**无一层画背景**。把 B 画在 `body` 上**不是「退化成 source-over」，而是
// 「完全不可见」**——`.app-shell` 有不透明 `background: var(--surface-1)` 挡着
// ⇒ 会**恒读到平的 Δ(B)**，即**恒报「加法」**。这是最危险的失败方向（会凭假象关掉 D28）。
// ⇒ 本 spec 有一条**独立的正对照**先证明「壳底真的是那条最近的底」：把 `.app-shell` 背景改成一个
//   显著不同的值，采样点读数必须跟着变；只改 `body` 的背景则**必须不变**。
//
// ⚠️ 臂间只换 `addStyleTag` / `__owVisualiserProbeBars`，**一次 build 跑完六臂**（build identity 自动成立）。
//
// 复用：`tests/05b-r11-blend-additive.spec.ts`（**只读，不改**——那是另一条线的在制品）已把大部分
// 脚手架做好：`deviceScaleFactor:4`、`THETA_DEG=54`、`GEOMETRY`、`freezeAndNeutralize`、
// `measureLadder`/`anchorCheck`/`iccMidGrayCheck`/`reportLadder` 的口径。这里的同名函数是**逐字复刻**
// （不能 import——那个文件没有 export），口径不许漂。新增的只有：定半径 r₀ 的采样、B 注入、cap 守卫、
// 斜率/功率判读。探针入口 `window.__owVisualiserProbeBars(lengths)` 是产品自带的 5 长度钩子，不改产品源码。
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav, decodePng } from './helpers/menu05b'

// 同 `05b-r11-blend-additive.spec.ts`：选歌页条宽 = 48 × BAR_WIDTH_FACTOR ≈ 0.754 CSS px，不足一个
// device pixel；dpr=4 下 ≈3.02 device px，峰值口径才稳定命中一个满覆盖像素。见 CLAUDE.md
//「测量单位必须小于被测对象」。
test.use({ deviceScaleFactor: 4 })

declare global {
  interface Window {
    __owVisualiserProbeBars?: (lengths: readonly number[]) => void
    __owVisualiserFreeze?: () => void
  }
}

/** 每根条形满曝光把底色加亮多少（三通道各 255 × 条 opacity 0.2 × svg opacity 0.5）。 */
const PER_BAR_FULL_CHANNEL = 255 * 0.2 * 0.5 // = 25.5

/** 屏幕方向 54°（推导见 `05b-r11-blend-additive.spec.ts` 文件头与 DEBTS D28 的 198°→54° 订正）。 */
const THETA_DEG = 54

/** 「长条 + 暗区」几何（与基线 spec 逐字一致）：探针 5 个长度逐一对应 5 条 54° 径向线上的角度槽。 */
const GEOMETRY = {
  select: { len: [36, 31, 26, 22, 17], dxs: [14, 19, 24, 29, 34] },
} as const

/** 隔离组 / 壳层机械自检用的基准底——**故意挑一个与暗底不同的中亮值**，好让「壳底是不是最近的底」
 *  有 >40 色阶的可观测差；同时远离 255，不受其它项干扰。 */
const PROBE_BG = 0x808080 // 128

/** ⑥ 的攻击档：主档 k=2（离 cap 与组 alpha 饱和都远，最稳健），标度档 k=5（组 alpha=1.0 的自然顶档，
 *  测「斜率随 k 线性放大」的标度律：k=5 vs k=2 的 alpha 系数差 2.5×，对比度最强）。 */
const ARMS_MAIN_K = 2
const ARMS_SCALE_K = 5

/** 定半径几何：`r₀ = R + 34`（沿用旧梯子最外一档的半径 ⇒ 与 k=1 的已知采样同半径、同辉光带、同暗区）。
 *  注入条长 L=40 使**每根被点亮的条都伸过 r₀**（40 > 34）⇒ 采样点恰好叠 k 根，与「哪几个索引被点亮」
 *  无关（5 条线几何等价，见 D28 的 54° 订正）。k=5 时最大加法读数 127.5++off·(1−αR) < 255，无需 cap。 */
const FIXED_R0_DX = 34
const FIXED_BAR_LEN = 40

/** 0xRRGGBB → `#rrggbb`（6 位）。
 *
 *  ⚠️ 2026-10-02 云端首跑抓到的 harness bug：`#${PROBE_BG.toString(16).repeat(3)}` 里
 *  `0x808080.toString(16)` = `"808080"`（**6 位，不是 2 位**，因为常量本身就是 24 bit），
 *  `.repeat(3)` ⇒ `"808080808080808080"` **18 位** ⇒ CSS 非法 ⇒ **声明被整条丢弃**（静默 no-op）。
 *  后果不是"报错"而是"读数恒为原生背景"：壳层自检读到 27（原生）而非注入值，13 < 20 触发断言；
 *  **更危险的是**任何用同一坏串注入 B 的读数都会**恒定不变** ⇒ ⑥ 那种"平 ⇒ 判加法"的判据
 *  会从"自变量根本没动"的数据里印出 `FLAT(additive)`。⇒ 统一走这个函数，别再手搓 hex。 */
function cssHex(rgb: number): string {
  return `#${rgb.toString(16).padStart(6, '0')}`
}

/** 底色 B 的候选扫描点（CSS 色阶）。范围**不写死上限**——上限由 off_measured 经 cap 判据推出来。 */
const B_CANDIDATES = [40, 80, 120, 160, 200] as const
/** 用户要求每档 ≥5 个有效点（⑤ 的判据是「B 扫 ≥5 档」）。 */
const MIN_B_POINTS = 5
/** 加法臂 cap 守卫：`25.5k + off_measured < CAP_LIMIT`。留 5 色阶余量给「白点/量化」这类不可见残差。 */
const CAP_LIMIT = 250
/** cap-safe 主档的 k=2 理论上限（规格：k=2 B<204）；k=5 的上限由 off_measured 现场推。 */
const B_HARD_CEIL = 200
/** 判读量（斜率）判「降」的效应量系数 κ：要求 `slope < −κ·(alpha 预测斜率)`，即至少要降到
 *  alpha 预测斜率的一半。**预登记常量，不得事后调**（调它就是调判据）。 */
const KAPPA_DECREASE = 0.5
/** 正对照：off 图必须随 B **正斜率**，且斜率不得太小（>0.6 色阶/色阶；纯 source-over 底 = 1.0，
 *  辉光只会把它压向 <1，不会压到 0.6 以下——除非注入没落地）。 */
const OFF_SLOPE_MIN = 0.6

interface ProbeRow {
  k: number
  radius: number
  measured: number
  predicted: number
  bg: number
}

interface Ball {
  cx: number
  cy: number
  radius: number
}

interface BRow {
  B: number
  /** off 图在 ⑤ 采样点的峰值（含辉光常量，**不是**名义 B）——cap 判据与正对照都用它。 */
  offMeasured: number
  /** on 图在 ⑤ 采样点的峰值（k 根条叠加）。 */
  onMeasured: number
  /** 判读量：`on − off` = 条形的对外贡献。 */
  delta: number
  /** 该点是否撞顶（`25.5k + offMeasured >= CAP_LIMIT`）——撞顶点**排除出斜率拟合**。 */
  capped: boolean
}

// ─────────────────────────────────────────────────────────────────────────────
// 脚手架（逐字复刻 `05b-r11-blend-additive.spec.ts`；该文件未 export，只能复刻，口径不许漂）
// ─────────────────────────────────────────────────────────────────────────────

/** 冻结动画、中和整屏 `.game-wide-flash`（进屏 1s 内它会整屏 +34/通道），等它 detached。 */
async function freezeAndNeutralize(page: import('@playwright/test').Page): Promise<void> {
  await page.addStyleTag({
    content: `*, *::before, *::after { animation-play-state: paused !important; transition: none !important; }
              .game-wide-flash { display: none !important; }`,
  })
  await page.waitForSelector('[data-testid="game-wide-flash"]', { state: 'detached', timeout: 3000 }).catch(() => {})
  await page.waitForTimeout(1100)
  await page.evaluate(() => window.__owVisualiserFreeze?.())
  await page.waitForTimeout(150)
}

/** 选歌页小 logo 的隔离组（`MenuLogo.svelte` 的 `data-testid="menu-logo-facade"` 是球本体所在元素）。 */
const SELECT_FACADE = '[data-testid="song-select-logo"] [data-testid="menu-logo-facade"]'

async function ballOf(page: import('@playwright/test').Page, sel: string): Promise<Ball> {
  const ball = await page.evaluate((s) => {
    const el = document.querySelector(s)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { cx: r.x + r.width / 2, cy: r.y + r.height / 2, radius: r.width / 2 }
  }, sel)
  expect(ball, `${sel} 取不到几何`).not.toBeNull()
  return ball!
}

/** ⑥ 的**取列规则**（全 spec 唯一实现，锚点/正对照/峰值都必须走它，否则「同取列规则」不成立）：
 *  沿 54° 径向、半径 `rCss` 处，取垂直于径向的 ±2 device px（共 5 个）里的**最大值**。 */
function bandPeak(
  img: ReturnType<typeof decodePng>,
  ball: Ball,
  rCss: number,
  dpr: number,
): number {
  const a = (THETA_DEG * Math.PI) / 180
  const ux = Math.cos(a)
  const uy = Math.sin(a)
  const tx = -uy
  const ty = ux
  let peak = 0
  for (let s = -2; s <= 2; s++) {
    const px = Math.round((ball.cx + ux * rCss + tx * s) * dpr)
    const py = Math.round((ball.cy + uy * rCss + ty * s) * dpr)
    if (px < 0 || py < 0 || px >= img.width || py >= img.height) return 0
    const [r, g, b] = img.getPixel(px, py) as [number, number, number, number]
    const v = (r + g + b) / 3
    if (v > peak) peak = v
  }
  return peak
}

async function shotWith(page: import('@playwright/test').Page, lengths: readonly number[]): Promise<Buffer> {
  await page.evaluate((l) => window.__owVisualiserProbeBars?.(l), lengths)
  await page.waitForTimeout(180)
  return page.screenshot()
}

const ZERO_BARS = [0, 0, 0, 0, 0] as const

/** ⑤ 用的构型：k 根被点亮、每根长 L，其余 0——**5 个长度都相等** ⇒ 半径固定、只有根数变。 */
function barsOfK(k: number, len = FIXED_BAR_LEN): number[] {
  return [0, 1, 2, 3, 4].map((i) => (i < k ? len : 0))
}

/** 定半径读数：注入构型、在 `r₀ = R + FIXED_R0_DX` 上取峰值。 */
async function readAtFixedRadius(
  page: import('@playwright/test').Page,
  ball: Ball,
  lengths: readonly number[],
): Promise<number> {
  const dpr = await page.evaluate(() => window.devicePixelRatio)
  const img = decodePng(await shotWith(page, lengths))
  return bandPeak(img, ball, ball.radius + FIXED_R0_DX, dpr)
}

/** 注入壳层底色（**必须是 `.app-shell`，绝不能是 body**——规格有效性前提 1）。返回注入的 style 句柄。 */
async function setShellBg(page: import('@playwright/test').Page, hex: string): Promise<void> {
  await page.addStyleTag({ content: `.app-shell{background:${hex} !important}` })
}

/** 切换 `isolation`（运行时注入，不改产品源码）。 */
async function setIsolation(page: import('@playwright/test').Page, on: boolean): Promise<void> {
  await page.addStyleTag({ content: `.app-shell{isolation:${on ? 'isolate' : 'auto'} !important}` })
}

/** 读「无条形」时 ⑤ 采样点的底色（含辉光常量）——正对照与 cap 判据都用它。 */
async function readOff(page: import('@playwright/test').Page, ball: Ball): Promise<number> {
  return readAtFixedRadius(page, ball, ZERO_BARS)
}

// ─────────────────────────────────────────────────────────────────────────────
// 旧脚手架（臂 ② 的 k 梯子仍用 54° 长条梯子，口径与基线 spec 一致，逐字复刻）
// ─────────────────────────────────────────────────────────────────────────────

async function measureLadder(
  page: import('@playwright/test').Page,
  ballSelector: string,
  geo: { len: readonly number[]; dxs: readonly number[] },
): Promise<ProbeRow[]> {
  const ball = await ballOf(page, ballSelector)
  const dpr = await page.evaluate(() => window.devicePixelRatio)
  const withBars = decodePng(await shotWith(page, geo.len))
  const withoutBars = decodePng(await shotWith(page, ZERO_BARS))
  const rows: ProbeRow[] = []
  for (let i = 0; i < 5; i++) {
    const rCss = ball.radius + geo.dxs[i]!
    const measured = bandPeak(withBars, ball, rCss, dpr) - bandPeak(withoutBars, ball, rCss, dpr)
    rows.push({
      k: 5 - i,
      radius: rCss,
      measured,
      predicted: PER_BAR_FULL_CHANNEL * (5 - i),
      bg: bandPeak(withoutBars, ball, rCss, dpr),
    })
  }
  return rows
}

/** 报告块（逐字复刻基线 spec 的 reportLadder）。 */
function reportLadder(rows: ProbeRow[], label: string): void {
  const asc = [...rows].sort((x, y) => x.k - y.k)
  const lines = asc.map(
    (r) =>
      `    k=${r.k}  ①实测 ${r.measured.toFixed(2)}  ②逐根 ${(r.measured / r.k).toFixed(2)}  ③与25.5差 ${(r.measured - PER_BAR_FULL_CHANNEL * r.k).toFixed(2)}  (预测 ${r.predicted.toFixed(1)}, 底 ${r.bg.toFixed(1)})`,
  )
  console.log(`\n[${label}] 逐档报告（① 绝对值 ② 逐根 ③ 与加法差）：\n${lines.join('\n')}`)
}

/** (e′) ICC 自检：白点 + **中灰**（白点是任何色彩变换的不动点，只验白点排不掉中调压缩）。 */
async function iccMidGrayCheck(page: import('@playwright/test').Page): Promise<void> {
  const inject = (css: string) =>
    page.evaluate((c) => {
      const d = document.createElement('div')
      d.id = '__ow_icc'
      d.style.cssText = `position:fixed;left:300px;top:500px;width:40px;height:40px;z-index:99999;pointer-events:none;${c}`
      document.body.appendChild(d)
    }, css)
  const read = async (css: string): Promise<[number, number, number]> => {
    await page.evaluate(() => document.getElementById('__ow_icc')?.remove())
    await inject(css)
    await page.waitForTimeout(120)
    const img = decodePng(await page.screenshot())
    await page.evaluate(() => document.getElementById('__ow_icc')?.remove())
    const dpr = await page.evaluate(() => window.devicePixelRatio)
    const px = img.getPixel(Math.round(320 * dpr), Math.round(520 * dpr))
    return [px[0], px[1], px[2]]
  }
  const white = await read('background:#fff')
  const gray = await read('background:#808080')
  const low = await read('background:#404040')
  expect(white, `不透明白块应恰为 255（封顶无色彩管理），实测 ${white.join(',')}`).toEqual([255, 255, 255])
  for (const c of gray) {
    expect(Math.abs(c - 128), `中灰块应 ≈128（中调线性、无色彩管理），实测 ${gray.join(',')}`).toBeLessThanOrEqual(2)
  }
  for (const c of low) {
    expect(Math.abs(c - 64), `深灰块应 ≈64（第二点定线），实测 ${low.join(',')}`).toBeLessThanOrEqual(2)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ⑥ 的判读工具：cap 守卫、正对照斜率、功率门、Δ( B ) 的趋势
// ─────────────────────────────────────────────────────────────────────────────

/** 一条 B 扫：只改壳层底色 B，其余（半径 r₀、根数 k、条长、方向、取列规则）全固定。 */
async function sweepB(
  page: import('@playwright/test').Page,
  ball: Ball,
  k: number,
  bValues: readonly number[],
): Promise<BRow[]> {
  const rows: BRow[] = []
  for (const B of bValues) {
    const hex = cssHex((B << 16) | (B << 8) | B)
    await setShellBg(page, hex)
    const offMeasured = await readOff(page, ball)
    const onMeasured = await readAtFixedRadius(page, ball, barsOfK(k))
    const delta = onMeasured - offMeasured
    const capped = PER_BAR_FULL_CHANNEL * k + offMeasured >= CAP_LIMIT
    rows.push({ B, offMeasured, onMeasured, delta, capped })
    console.log(
      `\n[⑥ k=${k}] B=${B}(${hex})  off_measured=${offMeasured.toFixed(2)}  on=${onMeasured.toFixed(2)}  ` +
        `Δ=${delta.toFixed(2)}  预测(加法)=${(PER_BAR_FULL_CHANNEL * k).toFixed(1)}  预测(alpha)=${(PER_BAR_FULL_CHANNEL * k - 0.1 * k * B).toFixed(1)}  ` +
        `${capped ? '⚠️ CAP-SUSPECT(additive arm)' : '未撞顶'}`,
    )
  }
  return rows
}

/** 一次 pilot（前 5 个候选点）之后，用 `off_measured` 推 cap-safe 的 B 上限（**不写死 B_max**）。
 *
 *  ⚠️ advisor 复核订正（2026-10-02）：这段拟合**只为选扫描范围、不承载判据**（判据是逐点 cap 断言 +
 *  未撞顶点的斜率），所以风险受控；但仍要**排除已撞顶的 pilot 点**再拟合——否则那些落在
 *  `255−25.5k` 以上的点会把 affine 外推拉错。也正因为它是 affine 的、只作选程，2 点也够。 */
function deriveBMax(k: number, pilot: readonly BRow[]): number {
  const usable = pilot.filter((r) => r.offMeasured > 0 && !r.capped)
  expect(usable.length, '⑥：off_measured 读数为 0——注入没落地或采样点没落在壳底上').toBeGreaterThanOrEqual(2)
  // off(B) 是 source-over 的仿射函数 `αR·G + (1−αR)·B`（辉光是恒定的前景叠加）⇒ 线性外推是物理正确的。
  const n = usable.length
  const sx = usable.reduce((s, r) => s + r.B, 0)
  const sy = usable.reduce((s, r) => s + r.offMeasured, 0)
  const sxx = usable.reduce((s, r) => s + r.B * r.B, 0)
  const sxy = usable.reduce((s, r) => s + r.B * r.offMeasured, 0)
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx)
  const intercept = (sy - slope * sx) / n
  const ceiling = Math.floor(((CAP_LIMIT - PER_BAR_FULL_CHANNEL * k - intercept) / slope) / 10) * 10
  return Math.min(B_HARD_CEIL, Math.max(0, ceiling))
}

/** 在 [40, bMax] 上等距取 ≥5 个点（bMax 太小则把候选点交给调用方断言失败并报告）。 */
function bValuesUpTo(bMax: number): number[] {
  if (bMax <= 40) return [40]
  const span = bMax - 40
  return Array.from({ length: MIN_B_POINTS }, (_, i) => Math.round(40 + (span * i) / (MIN_B_POINTS - 1)))
}

/** 最小二乘斜率（Δ vs B），只吃**未撞顶**的点。 */
function fitDeltaSlope(rows: readonly BRow[]): { slope: number; intercept: number } {
  const usable = rows.filter((r) => !r.capped)
  expect(usable.length, '⑥：所有点都撞顶——B 扫程必须整体下调').toBeGreaterThanOrEqual(2)
  const n = usable.length
  const sx = usable.reduce((s, r) => s + r.B, 0)
  const sy = usable.reduce((s, r) => s + r.delta, 0)
  const sxx = usable.reduce((s, r) => s + r.B * r.B, 0)
  const sxy = usable.reduce((s, r) => s + r.B * r.delta, 0)
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx)
  return { slope, intercept: (sy - slope * sx) / n }
}

/** 判读量的**噪声**——必须在 **Δ = on − off** 上量，不是只在 on 上量（leader 2026-10-02 修）。
 *
 *  ⚠️ 旧版只反复读 on（`readAtFixedRadius`）取其标准差，拿它当 Δ 的噪声底。两处系统性错误：
 *   1. Δ 是**两张独立截图之差** ⇒ `var(Δ) = var(on) + var(off)` ⇒ 用 `σ_on` 当 `σ_Δ` 至少**低估 √2 倍**；
 *      而 off 图走的是另一条合成路径（无条形、只有壳底+辉光），其量化/合成噪声未必与 on 同量级。
 *   2. 门要的是 **n 点极差**的尺子，不是单点 σ：n 个 iid 正态的**期望极差 ≈ 2.33σ**（n=5，蒙特卡洛核过；
 *      95 分位 ≈ 3.86σ）⇒ 拿 σ 直接与极差比会把阈值定低约 2.3 倍。
 *  ⇒ 这里返回 `{ sigma, range }`：对**同一 B、同 r₀** 反复整对取样（每次重算 on 与 off），
 *     取 Δ 的样本 σ，再给出 n 点极差的期望 `2.33σ`（由样本量推，不是常数表）。 */
async function replicateDelta(
  page: import('@playwright/test').Page,
  ball: Ball,
  n = 6,
): Promise<{ sigma: number; range: number }> {
  const ds: number[] = []
  for (let i = 0; i < n; i++) {
    const off = await readOff(page, ball)
    const on = await readAtFixedRadius(page, ball, barsOfK(ARMS_MAIN_K))
    ds.push(on - off)
  }
  const mean = ds.reduce((a, b) => a + b, 0) / ds.length
  const sigma = Math.sqrt(ds.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, ds.length - 1))
  // E[range of n iid N(0,σ)] ≈ d_n·σ；d_5≈2.33、d_6≈2.53（蒙特卡洛核过）。表外样本量退回保守的 2.33。
  const D_N: Record<number, number> = { 3: 1.69, 4: 2.06, 5: 2.33, 6: 2.53, 7: 2.70, 8: 2.85 }
  const d = D_N[Math.min(Math.max(n, 3), 8)] ?? 2.33
  return { sigma, range: d * sigma }
}

// ─────────────────────────────────────────────────────────────────────────────
// 六臂
// ─────────────────────────────────────────────────────────────────────────────

/** 准备：进选歌页、导入夹具、冻结。六臂共用这一步。 */
async function setupArmPage(
  page: import('@playwright/test').Page,
  setId: number,
  version: string,
): Promise<void> {
  await gotoSongSelect(page)
  const osuText = buildMenuTestOsu({ setId, version, previewTimeMs: 500, lastObjectTimeMs: 6000 })
  const osz = buildMenuTestOsz({ 'fixture.osu': osuText }, toneWav(8))
  await page
    .getByTestId('osz-file-input')
    .setInputFiles({ name: `${version}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await expect(page.locator('[data-testid="song-select-logo"] .logo-visualiser')).toHaveCount(1)
  await freezeAndNeutralize(page)
}

test('D28 六臂 · 仪表自检（ICC）：白点 + 中灰 + 深灰 = 无色彩管理、封顶在 255', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await iccMidGrayCheck(page)
  expect(errors).toEqual([])
})

test('D28 六臂 · ①②③ 壳层机械自检：`.app-shell` 是条形到根之间唯一画背景的一层，且 isolation 在此底色下惰性', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await setupArmPage(page, 821201, 'D28ArmsShell')
  const ball = await ballOf(page, SELECT_FACADE)

  // 正对照（防「注入没落地」，规格有效性前提 1、2）：只改 `.app-shell` 的背景，采样点必须跟着变。
  const NATIVE = 0x0e // --surface-1 = --gray-950 ≈ #0e0e11
  await setShellBg(page, cssHex(PROBE_BG))
  const bgProbe = await readOff(page, ball)

  // 反向对照：只改 `body` 的背景则**必须不变**——`.app-shell` 有不透明背景挡着
  // （App.svelte:637 `background: var(--surface-1)`），body 根本不是那条底。
  await page.addStyleTag({ content: `body{background:#00ff00 !important}` })
  const bodyProbe = await readOff(page, ball)
  console.log(
    `\n[①②③ 壳层] 壳底改成 ${cssHex(PROBE_BG)} 时 off=${bgProbe.toFixed(2)}；` +
      `再把 body 改成 #00ff00 时 off=${bodyProbe.toFixed(2)}（必须与前者相同）`,
  )
  expect(Math.abs(bgProbe - NATIVE), '⑤ 采样点读不到壳底 ⇒ 注入没落在最近的隔离边界上').toBeGreaterThan(20)
  expect(
    Math.abs(bodyProbe - bgProbe),
    '改 `body` 背景竟然改变了采样点 ⇒ 壳底不是 `.app-shell`（或它在采样点处是透明的），本 spec 的全部 B 依赖都作废',
  ).toBeLessThanOrEqual(1.5)

  // ②③：**同一亮底**下只切 `isolation`。规格预测：在不透明同色壳底上，isolation 惰性 ⇒ 逐位相同。
  await setShellBg(page, '#0e0e11')
  await setIsolation(page, true)
  await page.waitForTimeout(150)
  const isoOn = decodePng(await shotWith(page, ZERO_BARS))
  const isoOnPeak = bandPeak(isoOn, ball, ball.radius + FIXED_R0_DX, await page.evaluate(() => window.devicePixelRatio))
  await setIsolation(page, false)
  await page.waitForTimeout(150)
  const isoOff = decodePng(await shotWith(page, ZERO_BARS))
  const isoOffPeak = bandPeak(isoOff, ball, ball.radius + FIXED_R0_DX, await page.evaluate(() => window.devicePixelRatio))
  console.log(`\n[②③] isolation=isolate 时 off=${isoOnPeak.toFixed(2)}；isolation=auto 时 off=${isoOffPeak.toFixed(2)}`)
  expect(
    Math.abs(isoOnPeak - isoOffPeak),
    `在唯一的画背景层上（同色不透明壳底）切 isolation 竟改变了读数 ⇒ 记录该事实后重读 D28 的「惰性」结论`,
  ).toBeLessThanOrEqual(2)

  expect(errors).toEqual([])
})

test('D28 六臂 · ① 无 shell 近似：壳底透明时环形只对着空底做加法（对照臂）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await setupArmPage(page, 821202, 'D28ArmsNoShell')
  const ball = await ballOf(page, SELECT_FACADE)

  // ① 的近似：把 `.app-shell` 背景设为透明。**如实登记这条近似**——真「无 shell」要删 DOM 节点，
  // 那要靠 sed 改源码（派活方明确禁止改 src/**）⇒ 这里只去掉「壳底」这一半，保留隔离组本身。
  // 臂 ① 在规格里只是对照，不承载任何判据。
  await setShellBg(page, 'transparent')
  const off = await readOff(page, ball)
  const withBars = await readAtFixedRadius(page, ball, barsOfK(ARMS_MAIN_K))
  const measured = withBars - off
  console.log(`\n[① 无 shell 近似] 壳底 transparent ⇒ off=${off.toFixed(2)}，k=${ARMS_MAIN_K} 增量=${measured.toFixed(2)}`)
  // 只登记、不判——这一臂的作用是给出「没有壳底时读数长什么样」的对照，不是判据。
  expect(Number.isFinite(measured), '① 读数非有限值').toBe(true)

  expect(errors).toEqual([])
})

test('D28 六臂 · ⑤ 定半径 k 扫：无级联饱和（辅助判据，非定案级）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await setupArmPage(page, 821203, 'D28ArmsKsweep')
  const ball = await ballOf(page, SELECT_FACADE)

  // 用真实底色（不注入 B）——⑤ 只证「增加根数不饱和」，与底色无关。
  const rows: Array<{ k: number; delta: number }> = []
  let prevOff = 0
  for (let k = 1; k <= 5; k++) {
    const inj = barsOfK(k)
    const off = k === 1 ? await readOff(page, ball) : prevOff
    if (k === 1) prevOff = off
    const on = await readAtFixedRadius(page, ball, inj)
    rows.push({ k, delta: on - off })
    console.log(`\n[⑤ 定半径 k 扫] r₀=R+${FIXED_R0_DX}px  k=${k}  Δ=${(on - off).toFixed(2)}  预测(加法)=${(PER_BAR_FULL_CHANNEL * k).toFixed(1)}`)
  }
  // 单调性护栏（挡住「所有 k 都测成 0」这类怎么错都绿的退化）。
  for (let i = 1; i < rows.length; i++) {
    expect(rows[i]!.delta, `⑤：k=${rows[i]!.k} 的增量应大于 k=${rows[i - 1]!.k}`).toBeGreaterThan(
      rows[i - 1]!.delta,
    )
  }
  // 逐根归一（**只作仪表读数**：加法与「加法×覆盖率」的归一形态逐位相同，形状判据区分不了）。
  for (const r of rows) console.log(`\n[⑤] k=${r.k} 逐根 ${(r.delta / r.k).toFixed(2)}`)

  expect(errors).toEqual([])
})

test('D28 六臂 · ④ ③+辉光关：直接测辉光对「外层合成」的贡献（归因用）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await setupArmPage(page, 821204, 'D28ArmsGlowOff')
  const ball = await ballOf(page, SELECT_FACADE)

  // 辉光画在条**之上**（`.menu-logo` 是 svg 的后画定位兄弟，`box-shadow` 挂在它上面）
  // ⇒ 它是一层前景 source-over 叠加 `glow(x)=αR·G+(1−αR)·x`，对 on/off **同乘** ⇒
  // 理论上它只压标度、不改 Δ(B) 的斜率。本臂实测它到底占多少。
  const withGlow = await readAtFixedRadius(page, ball, barsOfK(ARMS_MAIN_K)) - (await readOff(page, ball))
  await page.addStyleTag({ content: `.menu-logo{box-shadow:none !important}` })
  await page.waitForTimeout(150)
  const glowOff = await readAtFixedRadius(page, ball, barsOfK(ARMS_MAIN_K)) - (await readOff(page, ball))
  console.log(
    `\n[④ 辉光] 辉光开 Δ=${withGlow.toFixed(2)}；辉光关 Δ=${glowOff.toFixed(2)}；` +
      `辉光压掉的标度 = ${(withGlow - glowOff).toFixed(2)}（$(1−αR) 的量度）`,
  )
  expect(Number.isFinite(glowOff), '④ 读数非有限值').toBe(true)

  expect(errors).toEqual([])
})

test('D28 六臂 · ⑥★ 定半径定 k 扫亮底 B（主判据：Δ(B) 平=加法 / 降=真非加法）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await setupArmPage(page, 821205, 'D28ArmsBSweep')
  const ball = await ballOf(page, SELECT_FACADE)

  // ── 锚点：必须与 ⑥ 的峰值**同 r₀、同取列规则**（不是旧的 d=len[4]/2=8.5px 那条）。
  const anchorB = 40
  await setShellBg(page, cssHex((anchorB << 16) | (anchorB << 8) | anchorB))
  const anchorOff = await readOff(page, ball)
  const anchorOn = await readAtFixedRadius(page, ball, barsOfK(1))
  const anchorDelta = anchorOn - anchorOff
  console.log(
    `\n[⑥ 锚点] r₀=R+${FIXED_R0_DX}px、B=${anchorB}：单根满曝光 Δ=${anchorDelta.toFixed(2)}（理论上界 25.5，` +
      `实测低于它是辉光的源叠加 (1−αR) 所致）、底=${anchorOff.toFixed(2)}`,
  )
  // 锚点作**仪表读数**：必须在「可辨识为单根满曝光」的量级内（防取错半径/取错列/注入没落地）。
  expect(anchorDelta, '⑥ 锚点：单根满曝光读到的量级不对——先查 r₀/取列规则/探针是否落地').toBeGreaterThan(5)
  expect(anchorDelta, '⑥ 锚点：单根不可能超过 25.5（+1 容差）——尺子或取列规则坏了').toBeLessThanOrEqual(
    PER_BAR_FULL_CHANNEL + 1,
  )

  // ── 噪声底 + 功率门（go/no-go，不是事后解释）。
  // 自校准：`Δ_swing = 0.1k × off_swing` ⇒ 辉光在比值里抵消、无需知道 αR——这是功率门用比值的原因。
  // ⚠️ 噪声必须在 **Δ** 上量（leader 2026-10-02 修）：门需要的是「Δ 的 n 点极差」这把尺子。
  const { sigma: deltaSigma, range: noiseRange } = await replicateDelta(page, ball)
  console.log(
    `\n[⑥ 功率门] Δ 的重复取样：σ_Δ=${deltaSigma.toFixed(3)} 色阶 ⇒ n 点极差尺子 = ${noiseRange.toFixed(3)} 色阶`,
  )

  const results: Array<{ k: number; rows: BRow[] }> = []
  for (const k of [ARMS_MAIN_K, ARMS_SCALE_K]) {
    // pilot（前 5 个候选点）→ 由 off_measured 推 cap-safe 上限 → 在 [40, bMax] 上等距重扫。
    const pilot = await sweepB(page, ball, k, B_CANDIDATES)
    const bMax = deriveBMax(k, pilot)
    const bValues = bValuesUpTo(bMax)
    console.log(`\n[⑥ k=${k}] 由 off_measured 推出的 cap-safe B 上限 = ${bMax} ⇒ 正式扫 ${bValues.join(', ')}`)
    expect(bValues.length, `⑥ k=${k}：cap-safe 的 B 扫程不足 ${MIN_B_POINTS} 档（bMax=${bMax}）——放大 B 扫程或换 k`).toBeGreaterThanOrEqual(
      MIN_B_POINTS,
    )
    const rows = await sweepB(page, ball, k, bValues)
    results.push({ k, rows })
  }

  for (const { k, rows } of results) {
    const uncapped = rows.filter((r) => !r.capped)
    const cappedRows = rows.filter((r) => r.capped)
    const offSwing = Math.max(...uncapped.map((r) => r.offMeasured)) - Math.min(...uncapped.map((r) => r.offMeasured))
    const predictedSwing = 0.1 * k * offSwing // alpha 模型在同样扫程上的摆幅（辉光在比值里抵消）
    const measuredSwing = Math.max(...uncapped.map((r) => r.delta)) - Math.min(...uncapped.map((r) => r.delta))
    const { slope } = fitDeltaSlope(rows)
    // ⚠️ 判读用**拟合斜率**，不用极差（leader 2026-10-02 修，(d)）。
    //   极差（`measuredSwing`）只由 max/min 两点决定 ⇒ 对一个落在 cap 边缘（封顶前 Δ 已被压、
    //   但 `25.5k+off<250` 还没触发）的点、或一次截图噪声尖峰**最敏感**，会被单点抬高 ⇒ 真加法
    //   被判 DECREASING（假阳性，朝向「D28 成立」）。斜率吃**全部**点，稳健得多，且它正是 alpha 的指纹。
    //   ⇒ `measuredSwing` 降级为**记录值**（与噪声极差对照，供报告判「平得是否干净」），不进判据。
    // 斜率的标准误（B 等距、Δ 独立同噪声 σ_Δ）：`SE = σ_Δ / (sd(B)·√n)`。
    const sdB = (() => {
      const bs = uncapped.map((r) => r.B)
      const m = bs.reduce((a, b) => a + b, 0) / bs.length
      return Math.sqrt(bs.reduce((a, b) => a + (b - m) ** 2, 0) / bs.length)
    })()
    const slopeSe = uncapped.length >= 2 && sdB > 0 ? deltaSigma / (sdB * Math.sqrt(uncapped.length)) : NaN
    // ⚠️ 判「降」必须**两个都满足**（效应量 AND 显著性），两条都是预登记、不得事后调：
    //   · 效应量：`slope < −κ·0.1k`（κ=0.5，即"至少要降到 alpha 预测斜率的一半"才算降）
    //   · 显著性：`slope < −3·slopeSe`（3σ_斜率）
    // 只用前者会漏掉量纲不匹配（predictedSwing 刚过功率门时 0.25·predicted ≪ 2.33σ 噪声极差 ⇒
    // 真加法被判 DECREASING）；只用后者会在极低噪声下把 −0.01 的斜率也判成"降"。
    const ALPHA_SLOPE = -0.1 * k
    const effectGate = KAPPA_DECREASE * ALPHA_SLOPE // = −κ·0.1k
    const decreasing = slope < effectGate && slope < -3 * slopeSe
    const verdict = decreasing ? 'DECREASING(non-additive)' : 'FLAT(additive)'

    console.log(
      `\n[⑥ k=${k} 判读] off 摆幅=${offSwing.toFixed(2)}（功率门槛 ${(3 * noiseRange).toFixed(2)}）  ` +
        `Δ 极差=${measuredSwing.toFixed(2)}（仅记录；噪声极差 ${noiseRange.toFixed(2)}）  ` +
        `Δ(B) 拟合斜率=${slope.toFixed(4)} ± ${slopeSe.toFixed(4)}(SE, 3σ=${(3 * slopeSe).toFixed(4)})  ` +
        `alpha 预测斜率=${ALPHA_SLOPE.toFixed(2)}，降门槛 max(${effectGate.toFixed(3)}, ${(-3 * slopeSe).toFixed(3)})=${Math.max(effectGate, -3 * slopeSe).toFixed(4)}`,
    )
    if (cappedRows.length) {
      console.error(
        `\n[⑥ k=${k}] ⚠️ CAP-SUSPECT(additive arm)：${cappedRows.map((r) => `B=${r.B}`).join(', ')} 处 ` +
          `25.5k + off_measured ≥ ${CAP_LIMIT} ⇒ 若这些点 Δ(B) 陡降，那是**加法臂封顶**（斜率趋 −1），` +
          `**不得**读成「D28 成立」——它们已被排除出本判读。`,
      )
    }

    // (1) 正对照：off 图随 B **正斜率**。
    const offFit = (() => {
      const n = uncapped.length
      const sx = uncapped.reduce((s, r) => s + r.B, 0)
      const sy = uncapped.reduce((s, r) => s + r.offMeasured, 0)
      const sxx = uncapped.reduce((s, r) => s + r.B * r.B, 0)
      const sxy = uncapped.reduce((s, r) => s + r.B * r.offMeasured, 0)
      const s = (n * sxy - sx * sy) / (n * sxx - sx * sx)
      return { slope: s, intercept: (sy - s * sx) / n }
    })()
    expect(
      offFit.slope,
      `⑥ k=${k} 正对照：off 图必须随 B 正斜率（当前 ${offFit.slope.toFixed(3)}）——否则 B 注入没落地，` +
        `「Δ 平」在「加法」与「注入没生效」之间不可分辨`,
    ).toBeGreaterThan(OFF_SLOPE_MIN)
    expect(
      uncapped[uncapped.length - 1]!.offMeasured,
      `⑥ k=${k} 正对照：扫程内 off 必须单调上升到显著值（末点 ${uncapped[uncapped.length - 1]!.offMeasured.toFixed(1)}）`,
    ).toBeGreaterThan(40)

    // (2) 功率门（go/no-go）：**用预测摆幅对噪声极差**——这是冻结规格 `:106` 的口径。
    // ⚠️ 旧版把它写成「实测摆幅 > 0.25 × 预测摆幅」，断言对象被换掉了：真值为加法时实测摆幅≈噪声
    //    ⇒ **加法世界永远不可能绿**，`FLAT` 分支不可达，且 predictedSwing 越大越易失败——与功率门语义反号。
    //    （leader 2026-10-02 修；advisor 独立复核确认原断言无反例读法。）
    expect(
      0.1 * k * offSwing,
      `⑥ k=${k} 欠功率：alpha 预测摆幅 ${(0.1 * k * offSwing).toFixed(2)} 未超过 3×Δ 噪声极差 ` +
        `${(3 * noiseRange).toFixed(2)} ⇒ 此扫程上「平」与「平不了」不可分辨，**不得收口**，` +
        `必须加大 B 扫程或换更大的 k`,
    ).toBeGreaterThan(3 * noiseRange)

    // (3) 主判读（(d)）：**用拟合斜率**——平 ⇒ 加法生效；降 ⇒ 真非加法。
    // 两种结论都是**有效结论**，测试保持绿；红只留给有效性失败（正对照 / 功率 / 锚点 / cap 污染）。
    console.log(`\n[⑥ k=${k} 结论] ${verdict}（斜率 ${slope.toFixed(4)} vs 降门槛 ${Math.max(effectGate, -3 * slopeSe).toFixed(4)}）`)
  }

  expect(errors).toEqual([])
})
