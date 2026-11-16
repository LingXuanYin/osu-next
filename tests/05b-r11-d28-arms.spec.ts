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
// ⚠️ **注入位置由 `tagBackdrop` 现场解析，不得写死 `.app-shell`**（规格有效性前提 1 的**订正版**）：
//   规格原文写「`.app-shell` 是条形到根之间唯一画背景的一层」，**2026-10-02 云端实测推翻了它**——
//   在 `r₀=R+34` 处条形的合成底是 **`input.ss-search`**（不透明 `--surface-2` rgb(23,23,28)），
//   不是 `.app-shell`（rgb(14,14,17)）。机理：`.logo-visualiser` 是 `position:absolute`、盒来自
//   `position:relative` 的 `.ss-logo-facade`，而 `input.ss-search` 是 static 在流内元素
//   ⇒ **定位元素画在静态内容之上** ⇒ 条形就是压在搜索框上合成的。
//   ⇒ 当时往 `.app-shell` 注 B 被搜索框整层挡住 ⇒ **恒读到平的 Δ(B)** ⇒ **恒报「加法」**。
//   （`.app-shell` 曾为 D28 加入（05b 修复轮 11），D28 结案后已撤——见 `.scratch/debts/D28.md`
//   「`.app-shell` 撤销」一节。本文件凡提到它之处都是当时的产品结构；②③「切它的 isolation」
//   那段子检查随撤层删除——撤层后它测的是一条不存在的规则。）
//   这是最危险的失败方向（会凭假象关掉 D28）。**不能靠"名字对"来防，只能靠"因果对"来防**：
//   每条臂都先 `tagBackdrop` 解析出那一层，再断言**改它能让采样点动**（正对照），
//   同时断言**改承托层之下那一层不能动它**（反向对照；对照层由 `tagControl` 在采样点动态解析、运行期断言
//   ≠ 承托层——旧版写死 `body`，承托层恰为 `body` 时退化成空对照，05b 关票修复轮二改）。
//   名字错了正对照就红，照样挡得住假平。
//
// ⚠️ 臂间只换 `addStyleTag` / `__owVisualiserProbeBars`，**一次 build 跑完六臂**（build identity 自动成立）。
//
// 复用：`tests/05b-r11-blend-additive.spec.ts`（**只读，不改**——那是另一条线的在制品）已把大部分
// 脚手架做好：`deviceScaleFactor:4`、`THETA_DEG=54`、`GEOMETRY`、`freezeAndNeutralize`、
// `measureLadder`/`anchorCheck`/`iccMidGrayCheck`/`reportLadder` 的口径。这里的同名函数是**逐字复刻**
// （不能 import——那个文件没有 export），口径不许漂。新增的只有：定半径 r₀ 的采样、B 注入、cap 守卫、
// 斜率/功率判读。探针入口 `window.__owVisualiserProbeBars(lengths)` 是产品自带的 5 长度钩子，不改产品源码。
//
// ══ 修复轮 12（2026-10-04）：**只改采样分辨率**，其余一概不动 ══════════════════════════════════
// 改了什么：`bandPeak` 的 5 个垂直采样点从「间隔 1 CSS px（= dpr = 4 个 device px）」改成「间隔
// 1 device px」——旧代码把 `s` 加在 CSS 坐标上再乘 dpr（`round((c + u·r + t·s)·dpr)`），与它自己
// 「±2 device px（共 5 个）」的注释不符。另在 `setupArmPage` 末尾加一条前提：无条形时采样点的
// 5×5 device px 邻域（正好是 5 个采样点的覆盖范围）必须平坦（极差 ≤ 2）。
// **没改**：任何常量、门槛、判读逻辑、B 值、k、r₀、取峰值的口径（仍是 `peak(on) − peak(off)`）。
// 为什么：选歌页条宽只有 ≈3.02 device px，旧的 4 px 步长下 5 个点里**只有 s=0 一个**能落在条上，
// 读数随球心的小数像素相位变。云端验收 C01（`.tmp/05b-acc/C01-d28-arms.log`，撤 `.app-shell` 之后）
// 同一次运行里：⑤ 逐根 20.33–20.67、④（k=2）38.33，而 ① 50.00、⑥ 锚点 26.00；撤层前 d28c4 三次
// ⑤ 都是 25.00–25.33。撤层后 `main` 成了 `#app` 网格里收缩居中的项，宽度随谱面行文字（各臂版本名
// 不同）变，球心落到不同的小数像素上——⑤/④ 恰好落在 s=0 偏离条中线 ≈1.2 device px 的相位
// （覆盖率 ≈0.8，`.tmp/05b-fix-r12/coverage-sim.tmp.mjs`）。逐 device px 取点后，带里必有一个满覆盖
// 像素（同一模拟：渲染偏移 ≤1 device px 时最低覆盖 1.00）。
// （`05b-r11-blend-additive.spec.ts` 的主菜单梯子仍用 CSS px 步长：那里条宽 ≈12.6 device px，
// 4 px 步长下至少两个点落在条内，旧口径有效；它的选歌页用例在修复轮 12 已改成逐 device px。）
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav, decodePng } from './helpers/menu05b'

// 同 `05b-r11-blend-additive.spec.ts`：选歌页条宽 = 48 × BAR_WIDTH_FACTOR ≈ 0.754 CSS px，不足一个
// device pixel；dpr=4 下 ≈3.02 device px，峰值口径才稳定命中一个满覆盖像素。见 CLAUDE.md
//「测量单位必须小于被测对象」。
// （43c 起选歌页 logo 为官方尺寸，1280×720 下 D ≈ 153.70 ⇒ 条宽 ≈ 2.414 CSS px ≈ 9.7 device px；dpr=4 保留不动。）
test.use({ deviceScaleFactor: 4 })

declare global {
  interface Window {
    __owVisualiserProbeBars?: (lengths: readonly number[]) => void
    __owVisualiserFreeze?: () => void
  }
}

/** 每根条形满曝光把底色加亮多少（三通道各 255 × 条 opacity 0.2 × svg opacity 0.5）。 */
const PER_BAR_FULL_CHANNEL = 255 * 0.2 * 0.5 // = 25.5

/** 屏幕采样方向。43c 号追加票：原值 54° → 新值 270°（正上方）。
 *  出处：43c 把选歌页 logo 挪到官方页脚 facade（中心 = 视口右下角向左 76、向上 36 单位，
 *  `osu.Game/Screens/Footer/ScreenFooter.cs:143-145`；直径 0.4 × 0.94 × 460 单位，`SongSelect.cs:78,785`、
 *  `OsuLogo.cs:42`，460 为代用值，见 `src/screens/songSelectLayout.ts` `LOGO_BALL_UNITS`）。1280×720 下球心
 *  (1212.46, 688.01)、R = 76.85 ⇒ 54° 的 r₀ = R+34 在 (1277.62, 777.69)，出视口；探针能点亮的 5 条线
 *  （`270/342/54/126/198`，`LogoVisualiser.svelte` 探针注释）里 342 / 54 / 126 出视口、198 斜穿列表行，
 *  只有 270° 的 r₀ = (1212.46, 577.16) 落在右列列表空白处（1 份谱面集夹具只占第一行）⇒ 承托层 `body`、
 *  对照层 `html`，与 43c 之前几何 B 下相同。5 条线几何等价（D28 的 198°→54° 订正），只换方向、口径与门槛不动。
 *  下面注释里的「54°」是 43c 之前的历史记录。 */
const THETA_DEG = 270

/** 「长条 + 暗区」几何（与基线 spec 逐字一致）：探针 5 个长度逐一对应 5 条 54° 径向线上的角度槽。 */
const GEOMETRY = {
  select: { len: [36, 31, 26, 22, 17], dxs: [14, 19, 24, 29, 34] },
} as const

/** 隔离组 / 壳层机械自检用的基准底——**故意挑一个与暗底不同的中亮值**，好让「壳底是不是最近的底」
 *  有 >40 色阶的可观测差；同时远离 255，不受其它项干扰。 */
const PROBE_BG = 0x808080 // 128
/** ⚠️ `PROBE_BG` 是 **24 bit 字面量**（= 8421504），采样点读数是 **0-255 的通道值**。两者相减 =
 *  纯 bug：云端实测 127.67 被判成「远离 128」而红。**比较必须走这个 0-255 量**。 */
const PROBE_BG_LEVEL = 0x80 // 128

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

/** 判「降」的显著性腿系数：`slope < −SIGMA_DECREASE·SE`。
 *  ⚠️ 从 3 抬到 4（advisor 2026-10-02）：`SE` 若仍被低估，`DECREASING` 腿更容易过 ⇒ 推向
 *  「D28 成立」这个最贵方向。**抬这个系数**是正确的防御；**收窄下面的 FLAT 带**是错的
 *  ——那只把真平推进 UNDERPOWERED，治不了"SE 低估害 DECREASING 腿"这个病。 */
const SIGMA_DECREASE = 4

/** 「真平」的接受带宽：`|slope| < FLATNESS_FRACTION_SE·SE`。**保持 3，不要往下调**（见上）。 */
const FLATNESS_FRACTION_SE = 3

/** `replicateDelta` 的重复数——与函数默认值必须一致（`c4` 无偏修正按它查表）。 */
const REPLICATE_N = 6
/** 正对照：off 图必须随 B **正斜率**，且斜率不得太小（>0.6 色阶/色阶；纯 source-over 底 = 1.0，
 *  辉光只会把它压向 <1，不会压到 0.6 以下——除非注入没落地）。 */
const OFF_SLOPE_MIN = 0.6

/** `Δ = on − off` 的**量化地板**：两个独立 8 bit 截图之差的固有**分辨力**（色阶）。
 *
 *  ⚠️ 2026-10-03 **出数据前**修订判据——这不是事后调参：本臂**至今没有任何有效 B 扫数据**。
 *  前两轮的读数分别是 hex bug 造出的假平、与「注进被搜索框挡住的 `.app-shell`」造出的假平，
 *  两次都作废（见文件头与 §⑥ 的对照）。判据在**还没有数**的时候修，才是预登记。
 *
 *  云端实测：冻结页面上 6 次重复取样得 **σ_Δ = 0.000**（逐位相同）。这不是好消息——
 *  `slopeSe = σ_Δ/(sdB·√n) = 0` ⇒ **两条腿同时坏、方向还相反**：
 *    · FLAT 带 `±3·SE` **宽度为 0** ⇒ 真加法世界永远印不出 `FLAT(additive)`，只掉进 `UNDERPOWERED`；
 *    · DECREASING 腿 `slope < −4·SE` 退化成 `slope < 0` ⇒ **任何负斜率都算显著**。
 *  ⇒ 主判据整个失效（既证不了加法、又拦不住假降）。
 *
 *  ⇒ 补地板：读数差最少分辨 `QUANT_FLOOR` 个色阶。**取 2 而非 1 是朝保守侧取**——
 *  抬 `slopeSe` 让 DECREASING 更难过（那是最贵的方向：假降 ⇒ 凭假象开一张 D28 的工单）；
 *  FLAT 因此变宽的那部分由**效应量门槛** `effectGate = −κ·0.1k` 独立挡住，不会偷走 DECREASING。
 *  量化均匀误差 σ = `q/√12`；LS 斜率的 SE = `σ/(sd_B·√n)` ⇒ 地板 = `QUANT_FLOOR/√12/(sd_B·√n)`。
 *  数值（n=5、B 跨 40..200、sd_B≈56.6）：`3·SE_floor ≈ 0.014`，比 k=2 的效应量门槛 `0.1`
 *  **小 7 倍以上** ⇒ 不会把真 alpha 洗成 FLAT。 */
const QUANT_FLOOR = 2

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

/** 选歌页小 logo 的隔离组：43d 起选歌页 logo 可点，球本体是 `MenuLogo.svelte` 的 `<button data-testid="menu-logo">`（此前是 `menu-logo-facade` div，几何同为 `.menu-logo`）。 */
const SELECT_FACADE = '[data-testid="shared-logo"] [data-testid="menu-logo"]'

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
 *  沿 `THETA_DEG` 径向（43c 起 270°，此前 54°）、半径 `rCss` 处，取垂直于径向的 ±2 device px（共 5 个、相邻 1 device px）里的**最大值**。
 *  修复轮 12：`s` 现在加在 **device px** 坐标上（旧代码加在 CSS px 上再乘 dpr，步长成了 4 device px），
 *  见文件头「修复轮 12」一节。 */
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
  const x = (ball.cx + ux * rCss) * dpr
  const y = (ball.cy + uy * rCss) * dpr
  let peak = 0
  for (let s = -2; s <= 2; s++) {
    const px = Math.round(x + tx * s)
    const py = Math.round(y + ty * s)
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

/** 采样点处**真正承托条形的那一层**的属性名——由 `tagBackdrop` 打上、`setBackdropBg` 认它。 */
const BACKDROP_ATTR = 'data-d28-backdrop'

/** 在采样半径 `r₀` 处解析「这个像素是谁画的」，并给那一层打标。
 *
 *  ⚠️ 2026-10-02 云端诊断**推翻了冻结规格的前提**，这是本 spec 迄今最重要的一次口径订正：
 *  规格 `ARMS-FOR-05B.md` 有效性前提 1 写「`.app-shell` 是条形到根之间唯一画背景的一层」，
 *  实测（⑥ 开头的 probe 输出）在 `r₀=R+34` 处命中的是 **`input.ss-search`**，不是 `.app-shell`：
 *    · `.app-shell`  = `rgb(14,14,17)`（avg 15）
 *    · `.ss-search`  = `rgb(23,23,28)`（avg 24.7）
 *    · 实测 `off`    = **27.00**
 *  ⇒ 该像素是**搜索框的自有背景** + 少量辉光 ⇒ `.app-shell` 的注入被它整层挡住。
 *  铁证：B=transparent / #808080 / #00ff00 / 40…200 **全部读 27.00**——一个不动的东西。
 *  ⇒ 结论：**不能假定背景层是 `.app-shell`**，必须问浏览器那一层是谁。
 *  （上面的 `.app-shell` 是 2026-10-02 时的产品结构；它曾为 D28 加入，D28 结案后已撤。）
 *  探针 `.logo-visualiser` 是 `pointer-events: none`，故 `elementFromPoint` 跳过的正是它本身、
 *  返回的正是它**下面**那一层——**那一层就是条形的合成底**，也正是该被注入 B 的那一层。 */
async function tagBackdrop(
  page: import('@playwright/test').Page,
  ball: Ball,
  dx: number = FIXED_R0_DX,
): Promise<{ hit: string; backdrop: string; bg: string; opaque: boolean; chain: string[] }> {
  return page.evaluate(
    ({ cx, cy, rad, d, attr, theta }) => {
      const a = (theta * Math.PI) / 180 // 43c：原为字面量 54，改为与 `bandPeak` 共用 `THETA_DEG`
      const x = cx + Math.cos(a) * (rad + d)
      const y = cy + Math.sin(a) * (rad + d)
      const hit = document.elementFromPoint(x, y) as HTMLElement | null
      if (!hit) return { hit: '(none)', backdrop: '(none)', bg: '', opaque: false, chain: [] }
      const label = (n: Element): string => {
        const cls = String((n as HTMLElement).className || '').split(' ')[0]
        return `${n.tagName.toLowerCase()}${cls ? '.' + cls : ''}`
      }
      // 背景**不透明**才算「承托层」（透明祖先不是合成底，要一路向上找最近那个画了底的）。
      const isOpaque = (bg: string): boolean => {
        const m = bg.match(/^rgba?\(([^)]+)\)$/)
        if (!m) return false
        const parts = m[1]!.split(',').map((s) => parseFloat(s.trim()))
        return parts.length < 4 || (parts[3] ?? 1) >= 1
      }
      const chain: string[] = []
      let target: HTMLElement | null = null
      let n: HTMLElement | null = hit
      // 43f：上限 6 → 8。这是「向上找最近的不透明祖先」的**步数上限**，不是被测性质。基线（`3ab7990`）里
      // 采样点命中 `div.ss-list` 本身，往上第 6 个元素就是不透明的 `body`；43f 把筛选栏加高后（搜索框 54、
      // 其余控件 30，列表整体下移），同一个采样点落到了列表里的一个无类名 `div`（尾留白）上，`body` 变成第 7 个，
      // 6 的上限在它前面一步截断，误报「没有合成底」。像素底色仍是 `body` 的 rgb(14,14,17)，与基线同一层。
      // 131：上限 8 → 10。屏幕之外多了一层 `.screen-fit`（屏幕舞台跟随工具栏的那一层，静止时无背景、无变换），`body` 又往后推了一步。
      while (n && chain.length < 10) {
        const bg = getComputedStyle(n).backgroundColor
        chain.push(`${label(n)} bg=${bg}`)
        if (target === null && isOpaque(bg)) target = n
        n = n.parentElement
      }
      const t = target ?? hit
      t.setAttribute(attr, '')
      return {
        hit: label(hit),
        backdrop: label(t),
        bg: getComputedStyle(t).backgroundColor,
        opaque: target !== null,
        chain,
      }
    },
    { cx: ball.cx, cy: ball.cy, rad: ball.radius, d: dx, attr: BACKDROP_ATTR, theta: THETA_DEG },
  )
}

/** 改**采样点处承托条形那一层**的底色（**不是**当时的 `.app-shell`——见 `tagBackdrop` 的推导；
 *  `.app-shell` 曾为 D28 加入，D28 结案后已撤）。
 *
 *  必须先 `tagBackdrop`，否则本函数匹配不到任何元素、**什么都不改**——这是刻意保留的失败模式：
 *  没解析背景层就直接注入，正是上一轮"B 恒不可见 ⇒ Δ 恒平 ⇒ 会被误读成加法"的静默假扫来源。 */
async function setBackdropBg(page: import('@playwright/test').Page, hex: string): Promise<void> {
  await page.addStyleTag({ content: `[${BACKDROP_ATTR}]{background:${hex} !important}` })
}

/** 反向对照用的「下层元素」属性名——由 `tagControl` 打上。 */
const CONTROL_ATTR = 'data-d28-control'

/** 反向对照的对照层：采样点处**画在承托层之下**的第一个元素（动态解析，不写死 `body`）。
 *
 *  ⚠️ 05b 关票修复轮二（leader 2026-10-04 item 3）：旧版反向对照写死「改 `body` 必须不动」。
 *  修复轮一的几何 B 让采样点落进透明的 `main`、承托层解析成 **`body` 本身**——此时
 *  `[data-d28-backdrop]{…!important}`（0,1,0）在同一个元素上压过 `body{…!important}`（0,0,1），
 *  「改 body 不动」**靠选择器优先级成立**，测不到任何东西（空对照）。
 *  新判据：用 `document.elementsFromPoint()`（命中顺序 = 绘制顺序，自上而下）在**同一采样点**取承托层
 *  **之后**的第一个元素——它在该点确实有绘制面积、且被承托层盖住。改它的底色：承托层若真是不透明的合成底，
 *  采样点必须不动；若我们解析错了（承托层其实不承托），它就会动 ⇒ 红。
 *  运行期断言「对照层 ≠ 承托层」且「找得到对照层」——空对照的情形**大声失败**，不再静默通过。
 *  （承托层是 `body` 时对照层是 `html`：给 `html` 上底会中止 body 背景向画布的传播，body 改为在自己的盒上
 *  画底——采样点若在 body 盒内，读数不变；不在 ⇒ 读数变 ⇒ 正说明「承托层 = body」这个解析不成立。） */
async function tagControl(
  page: import('@playwright/test').Page,
  ball: Ball,
  dx: number = FIXED_R0_DX,
): Promise<{ found: boolean; sameAsBackdrop: boolean; control: string; backdrop: string; stack: string[] }> {
  return page.evaluate(
    ({ cx, cy, rad, d, bAttr, cAttr, theta }) => {
      const a = (theta * Math.PI) / 180 // 43c：原为字面量 54，改为与 `bandPeak` 共用 `THETA_DEG`
      const x = cx + Math.cos(a) * (rad + d)
      const y = cy + Math.sin(a) * (rad + d)
      const label = (n: Element): string => {
        const cls = String((n as HTMLElement).className || '').split(' ')[0]
        return `${n.tagName.toLowerCase()}${cls ? '.' + cls : ''}`
      }
      const backdropEl = document.querySelector(`[${bAttr}]`)
      const stack = document.elementsFromPoint(x, y)
      const i = backdropEl ? stack.indexOf(backdropEl) : -1
      const control = i >= 0 ? (stack[i + 1] ?? null) : null
      if (control) control.setAttribute(cAttr, '')
      return {
        found: control !== null,
        sameAsBackdrop: control !== null && control === backdropEl,
        control: control ? label(control) : '(none)',
        backdrop: backdropEl ? label(backdropEl) : '(untagged)',
        stack: stack.map(label),
      }
    },
    { cx: ball.cx, cy: ball.cy, rad: ball.radius, d: dx, bAttr: BACKDROP_ATTR, cAttr: CONTROL_ATTR, theta: THETA_DEG },
  )
}

/** 反向对照：解析对照层、断言它非空且 ≠ 承托层，把它改成 #00ff00 后读采样点。 */
async function reverseControlProbe(page: import('@playwright/test').Page, ball: Ball, tag: string): Promise<number> {
  const ctl = await tagControl(page, ball)
  console.log(
    `[${tag} 反向对照] 采样点命中栈（上→下）= ${ctl.stack.join(' > ')}；承托层 = ${ctl.backdrop}；对照层 = ${ctl.control}`,
  )
  expect(ctl.found, `${tag}：承托层（${ctl.backdrop}）之下找不到任何元素 ⇒ 反向对照无对象，不能静默通过`).toBe(true)
  expect(ctl.sameAsBackdrop, `${tag}：对照层就是承托层本身 ⇒ 反向对照是空的（选择器优先级会让它恒通过）`).toBe(false)
  await page.addStyleTag({ content: `[${CONTROL_ATTR}]{background:#00ff00 !important}` })
  return readOff(page, ball)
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

/** 一条 B 扫：只改**采样点处承托条形那一层**的底色 B，其余（半径 r₀、根数 k、条长、方向、
 *  取列规则）全固定。调用方必须已经 `tagBackdrop`。 */
async function sweepB(
  page: import('@playwright/test').Page,
  ball: Ball,
  k: number,
  bValues: readonly number[],
): Promise<BRow[]> {
  const rows: BRow[] = []
  for (const B of bValues) {
    const hex = cssHex((B << 16) | (B << 8) | B)
    await setBackdropBg(page, hex)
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
  // ⚠️ 护栏（advisor 2026-10-02 复核，云端首跑实证）：**没有这条会静默假扫**。
  //   注入完全失效时 `off` 恒为常数 ⇒ `slope≈0` ⇒ `ceiling→+∞` ⇒ `min(B_HARD_CEIL, ∞) = 200`
  //   ⇒ 照常返回 200、不报错，然后拿一组"自变量根本没动"的点去判"Δ 平=加法"。
  //   `usable.length` 那条断言挡不住它（off=27 > 0 照样通过）。⇒ 这里要求 off 确实随 B 上升。
  const offRise = Math.max(...usable.map((r) => r.offMeasured)) - Math.min(...usable.map((r) => r.offMeasured))
  expect(
    offRise,
    `⑥：pilot 里 off 完全不随 B 变（摆幅 ${offRise.toFixed(2)}，B ${usable[0]!.B}..${usable[usable.length - 1]!.B}）` +
      `⇒ **B 注入是死的**，此时"Δ 平"是**假平**、绝不可读作加法。先查采样点是否落在壳底上` +
      `（见本 test 开头的采样点诊断输出）。`,
  ).toBeGreaterThan(10)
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
): Promise<{ sigma: number; range: number; floored: boolean }> {
  const ds: number[] = []
  for (let i = 0; i < n; i++) {
    const off = await readOff(page, ball)
    const on = await readAtFixedRadius(page, ball, barsOfK(ARMS_MAIN_K))
    ds.push(on - off)
  }
  const mean = ds.reduce((a, b) => a + b, 0) / ds.length
  const rawSigma = Math.sqrt(ds.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, ds.length - 1))
  // ⚠️ 地板（leader 2026-10-03，**出数据前**加，见 `QUANT_FLOOR`）：冻结页面上实测 rawSigma=0，
  //   会让 FLAT 带宽度为 0（加法不可达）且让 `−4SE` 腿退化成 `slope<0`（任何负斜率都算显著）。
  //   **在源头抬一次**、两个消费者（功率门与 SE 腿）一起继承，避免只修一处留下另一处坏着。
  const floorSigma = QUANT_FLOOR / Math.sqrt(12)
  const floored = rawSigma < floorSigma
  const sigma = Math.max(rawSigma, floorSigma)
  // E[range of n iid N(0,σ)] ≈ d_n·σ；d_5≈2.33、d_6≈2.53（蒙特卡洛核过）。表外样本量退回保守的 2.33。
  const D_N: Record<number, number> = { 3: 1.69, 4: 2.06, 5: 2.33, 6: 2.53, 7: 2.70, 8: 2.85 }
  const d = D_N[Math.min(Math.max(n, 3), 8)] ?? 2.33
  return { sigma, range: d * sigma, floored }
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
  await expect(page.locator('[data-testid="shared-logo"] .logo-visualiser')).toHaveCount(1)
  await freezeAndNeutralize(page)

  // 43q 之后：选歌页大背景 `.ss-background`（官方 `osu.Game/Screens/Select/SongSelect.cs:841-854` 的谱面背景，
  // 夹具没有背景图 ⇒ 不透明的兜底渐变，外加压暗 0.1 的 `brightness(0.9)`）铺满视口、画在 `body` 之上，且
  // `pointer-events:none` ⇒ `tagBackdrop` 的 `elementFromPoint` 看不见它，承托层仍解析成 `body`，注入被它整层挡住
  // （43q 并入前后正对照 122.00 → 16.00）。它与条形不在同一条祖先链上，不改条形的混合分组，所以在这里把它隐藏
  // （同 `freezeAndNeutralize` 对 `.game-wide-flash` 的中和）：采样点的合成底回到 `body`，与 43q 之前逐位相同。
  // 不改成往它里面注入 B：那一层在压暗滤镜之内，注入值到像素只剩 0.9 倍，正对照「≈128 ±12」就不再成立。
  // 120 / B-07 之后同理：右列的横向渐变底 `.ss-right-gradient`（官方 `SongSelect.cs:257-261`，黑 0 → 0.5，`pointer-events:none`）
  // 铺在轮播列、画在条形之下，采样点正落在它上面（远端实测正对照 128 → 68 ≈ 128 × (1 − 0.47)）。一并隐藏，合成底回到 `body`。
  await page.addStyleTag({ content: `.ss-background, .ss-right-gradient { display: none !important; }` })
  await page.waitForTimeout(150)

  // 修复轮 12 前提：无条形时 r₀ 处 5×5 device px 邻域（= `bandPeak` 5 个点的覆盖范围）平坦。
  // 采样带压在边框/文字上时，峰值会被静态结构顶替（`05b-r11-blend-additive.spec.ts` 修复轮 11 的
  // R+24 锚点就因此读到恰好 0.00）。只取 5×5 而不取更大：本 spec 不关辉光，辉光在 r₀ 附近有
  // ≈0.5 色阶 / CSS px 的径向梯度，5×5（±0.5 CSS px）内不到 1 个色阶。
  const ball = await ballOf(page, SELECT_FACADE)
  const dpr = await page.evaluate(() => window.devicePixelRatio)
  const img = decodePng(await shotWith(page, ZERO_BARS))
  const a = (THETA_DEG * Math.PI) / 180
  const x0 = Math.round((ball.cx + Math.cos(a) * (ball.radius + FIXED_R0_DX)) * dpr)
  const y0 = Math.round((ball.cy + Math.sin(a) * (ball.radius + FIXED_R0_DX)) * dpr)
  let lo = Infinity
  let hi = -Infinity
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const [r, g, b] = img.getPixel(x0 + dx, y0 + dy) as [number, number, number, number]
      const v = (r + g + b) / 3
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
  }
  console.log(`\n[前提 · ${version}] r₀=R+${FIXED_R0_DX} 处无条形 5×5 device px 邻域 ${lo.toFixed(2)}..${hi.toFixed(2)}（极差 ${(hi - lo).toFixed(2)}）`)
  expect(
    hi - lo,
    `r₀ 处无条形时 5×5 device px 邻域就不平（${lo.toFixed(2)}..${hi.toFixed(2)}）⇒ 采样带压在边缘/文字上，读数不可信`,
  ).toBeLessThanOrEqual(2)
}

test('D28 七臂 · 仪表自检（ICC）：白点 + 中灰 + 深灰 = 无色彩管理、封顶在 255', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await iccMidGrayCheck(page)
  expect(errors).toEqual([])
})

test('D28 七臂 · ①②③ 承托层自检：采样点处**确有**一层承托条形的不透明层，且改它能让采样点动（否则全部 B 依赖作废）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await setupArmPage(page, 821201, 'D28ArmsShell')
  const ball = await ballOf(page, SELECT_FACADE)

  // ⚠️ 2026-10-02 云端实测把本臂的**前提**打掉了，这是它的重写版：
  //   旧版断言「采样点读到的必须是 `.app-shell`」，实测在 `r₀=R+34` 处命中 `input.ss-search`
  //   （不透明 `--surface-2` rgb(23,23,28)）⇒ `off` 恒为 27、与 `.app-shell` 无关。
  //   旧版那条 `|bgProbe−NATIVE|>20` 是**对的**——它抓到了真问题，只是把「前提被推翻」误报成
  //   「注入没落地」。新版一度改为「直接把承托层查出来并断言它就是 `.app-shell`」——那也是错的，见下。
  const bd = await tagBackdrop(page, ball)
  console.log(
    `\n[①②③ 承托层] 采样点命中的是 ${bd.hit}；最近的不透明层 = ${bd.backdrop}（bg=${bd.bg}，opaque=${bd.opaque}）\n` +
      bd.chain.map((c) => `    ${c}`).join('\n'),
  )
  expect(bd.opaque, '采样点向上找不到任何不透明层 ⇒ 该点没有合成底，本 spec 全部 B 依赖无从谈起').toBe(true)
  // ⚠️ **不断言承托层必须叫 `.app-shell`**（我一度这么写，是错的）。实测承托层是 `input.ss-search`
  // （不透明 `--surface-2`），而 `#282828…` 作为 B 在**物理上仍然完全有效**——因为
  // `.logo-visualiser` 是 `position:absolute`、`.ss-search` 是 static 在流内元素，
  // **定位元素画在静态元素之上** ⇒ 条形正是在**搜索框**之上合成。旧版之所以读不到 B，
  // 只是因为它把 B 注进了被搜索框整层挡住的 `.app-shell`。
  // ⇒ 正确的判据是「**存在**一个真正承托条形的不透明层，且改它能让采样点动」——由下面的正对照证明。
  console.log(
    `\n[①②③ 承托层] 采样点 ${bd.hit}；承托层 = ${bd.backdrop}（bg=${bd.bg}）。` +
      `B 扫注在这一层上。`,
  )

  // 正对照：改**解析出来的那一层**，采样点必须跟着大幅变化（证注入真的到达了读它的那个像素）。
  await setBackdropBg(page, cssHex(PROBE_BG))
  const bgProbe = await readOff(page, ball)
  console.log(`\n[①②③ 承托层] 把承托层改成 ${cssHex(PROBE_BG)} 后 off=${bgProbe.toFixed(2)}`)
  expect(
    Math.abs(bgProbe - PROBE_BG_LEVEL),
    `把承托层（${bd.backdrop}）改成 ${cssHex(PROBE_BG)} 后采样点仍是 ${bgProbe.toFixed(2)}` +
      `（远离 ${PROBE_BG_LEVEL}）⇒ 注入没到达读它的那个像素，B 扫无效`,
  ).toBeLessThanOrEqual(12)

  // 反向对照：采样点处画在承托层**之下**的那一层（动态解析，见 `tagControl`；旧版写死 `body`，
  // 承托层恰为 `body` 时成了空对照），改它必须**不动**。
  const ctlProbe = await reverseControlProbe(page, ball, '①②③')
  console.log(`[①②③ 承托层] 再把对照层改成 #00ff00 后 off=${ctlProbe.toFixed(2)}（必须不变）`)
  expect(
    Math.abs(ctlProbe - bgProbe),
    '改承托层之下那一层的背景竟然改变采样点 ⇒ 承托层不是我们解析的那一层，本 spec 的全部 B 依赖作废',
  ).toBeLessThanOrEqual(1.5)

  // ②③（「只切 `.app-shell` 的 isolation」）已删：`.app-shell` 曾为 D28 加入，D28 结案后已撤
  // （`.scratch/debts/D28.md`「`.app-shell` 撤销」一节）⇒ 那条子检查测的是一条不存在的规则。

  expect(errors).toEqual([])
})

test('D28 七臂 · ① 无 shell 近似：壳底透明时环形只对着空底做加法（对照臂）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await setupArmPage(page, 821202, 'D28ArmsNoShell')
  const ball = await ballOf(page, SELECT_FACADE)

  // ① 的近似：把**采样点处的承托层**背景设为透明。**如实登记这条近似**——写这臂时真「无 shell」
  // 要删 DOM 节点，那得改源码（派活方禁止改 `src/**`）⇒ 这里只去掉「承托层底色」这一半。
  // （旧版改的是 `.app-shell`；实测采样点承托层是 `input.ss-search` ⇒ 旧版在这一点上什么都没改。）
  // （`.app-shell` 曾为 D28 加入，D28 结案后已撤 ⇒ 现在产品本身就是「无 shell」，本臂只剩
  // 「承托层底色透明」这一条近似。）
  await tagBackdrop(page, ball)
  await setBackdropBg(page, 'transparent')
  const off = await readOff(page, ball)
  const withBars = await readAtFixedRadius(page, ball, barsOfK(ARMS_MAIN_K))
  const measured = withBars - off
  console.log(`\n[① 无 shell 近似] 壳底 transparent ⇒ off=${off.toFixed(2)}，k=${ARMS_MAIN_K} 增量=${measured.toFixed(2)}`)
  // 只登记、不判——这一臂的作用是给出「没有壳底时读数长什么样」的对照，不是判据。
  expect(Number.isFinite(measured), '① 读数非有限值').toBe(true)

  expect(errors).toEqual([])
})

test('D28 七臂 · ⑤ 定半径 k 扫：无级联饱和（辅助判据，非定案级）', async ({ page }) => {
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

test('D28 七臂 · ④ ③+辉光关：直接测辉光对「外层合成」的贡献（归因用）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await setupArmPage(page, 821204, 'D28ArmsGlowOff')
  const ball = await ballOf(page, SELECT_FACADE)

  // 辉光画在条**之上**（`.menu-logo` 是 svg 的后画定位兄弟，`box-shadow` 挂在它上面）
  // ⇒ 它是一层前景 source-over 叠加 `glow(x)=αR·G+(1−αR)·x`，对 on/off **同乘** ⇒
  // 理论上它只压标度、不改 Δ(B) 的斜率。本臂实测它到底占多少。
  const withGlow = await readAtFixedRadius(page, ball, barsOfK(ARMS_MAIN_K)) - (await readOff(page, ball))
  await page.addStyleTag({ content: `.menu-logo, .menu-logo-ball{box-shadow:none !important}` }) // 117：球的外发光在 .menu-logo-ball 上
  await page.waitForTimeout(150)
  const glowOff = await readAtFixedRadius(page, ball, barsOfK(ARMS_MAIN_K)) - (await readOff(page, ball))
  console.log(
    `\n[④ 辉光] 辉光开 Δ=${withGlow.toFixed(2)}；辉光关 Δ=${glowOff.toFixed(2)}；` +
      `辉光压掉的标度 = ${(withGlow - glowOff).toFixed(2)}（$(1−αR) 的量度）`,
  )
  expect(Number.isFinite(glowOff), '④ 读数非有限值').toBe(true)

  expect(errors).toEqual([])
})

test('D28 七臂 · ⑥★ 定半径定 k 扫亮底 B（主判据：Δ(B) 平=加法 / 降=真非加法）', async ({ page }) => {
  // ⚠️ 必须有显式预算（2026-10-02 云端首跑：跑到 pilot 之后的正式扫第一点就被**默认 30s** 掐死，
  // 正对照/功率门/判读**一条都没执行** ⇒ 六臂实际只出了 5 臂）。这条要跑 2 个 k × 两轮扫
  // （pilot 5 点 + 正式 ≥5 点）× 每点两次 dpr=4 全屏截图 + 一次 Δ 重复取样，30s 远远不够。
  test.setTimeout(15 * 60 * 1000)

  const errors = collectPageErrors(page)
  await setupArmPage(page, 821205, 'D28ArmsBSweep')
  const ball = await ballOf(page, SELECT_FACADE)

  // ── 采样点诊断（先问浏览器「这个像素是谁画的」，不要靠读 CSS 猜）+ **在本臂做正/反向对照**。
  // 云端实测的机理（`document.elementFromPoint` 原话）：`r₀=R+34` 处命中 `input.ss-search`
  // （不透明 `--surface-2` rgb(23,23,28)，avg 24.7）⇒ 条形正是压在**搜索框**上合成的。
  // ⇒ **B 必须注进这一层**；当时注 `.app-shell`（曾为 D28 加入、D28 结案后已撤）被搜索框整层挡住
  // ⇒ "Δ 平" 是**假平**。
  // 这里不靠名字自证（名字可以是任何元素），而是**证明因果**：改它 ⇒ 采样点动；改它之下那一层（`tagControl`）⇒ 不动。
  const bd = await tagBackdrop(page, ball)
  console.log(
    `\n[⑥ 承托层] 命中 ${bd.hit}；最近不透明层 = ${bd.backdrop}（bg=${bd.bg}，opaque=${bd.opaque}）\n` +
      bd.chain.map((c) => `    ${c}`).join('\n'),
  )
  expect(bd.opaque, '⑥：采样点向上无任何不透明层 ⇒ 该点没有合成底').toBe(true)

  // 正对照 1：把承托层改成显著不同的值，采样点必须**跟着走到那个值附近**（`(1−αR)≈0.97` ⇒ 差 ≈1 色阶）。
  await setBackdropBg(page, cssHex(PROBE_BG))
  const bgProbe = await readOff(page, ball)
  console.log(`\n[⑥ 承托层] 改成 ${cssHex(PROBE_BG)} 后 off=${bgProbe.toFixed(2)}（应 ≈${PROBE_BG_LEVEL}）`)
  expect(
    Math.abs(bgProbe - PROBE_BG_LEVEL),
    `⑥：把承托层（${bd.backdrop}）改成 ${cssHex(PROBE_BG)} 后采样点读到 ${bgProbe.toFixed(2)}，` +
      `远离 ${PROBE_BG_LEVEL} ⇒ B 注入没有到达读它的那个像素，Δ(B) 扫无效`,
  ).toBeLessThanOrEqual(12)

  // 正对照 2（**这是判别 ⑥ 全部效力所系的那条**）：承托层底色必须**随 B 平移**采样点的读数，
  //   斜率接近 1（辉光把源叠加压到 `1−αR≈0.97`）。若这条不成立，`Δ(B)` 的"平"永远等于"注入是死的"。
  await setBackdropBg(page, '#282828') // B=40，与下面锚点同档
  const probe40 = await readOff(page, ball)
  const offScale = (probe40 - bgProbe) / (40 - PROBE_BG_LEVEL)
  console.log(
    `\n[⑥ 承托层] off 的 B 标度 = ${offScale.toFixed(3)}（` +
      `off(B=40)=${probe40.toFixed(2)}，off(B=${PROBE_BG_LEVEL})=${bgProbe.toFixed(2)}）`,
  )
  expect(
    offScale,
    `⑥：改承托层底色时采样点几乎不动（标度 ${offScale.toFixed(3)}）⇒ **B 注入是死的**，` +
      `此时任何"Δ 平"都是**假平**、绝不可读作加法。查 ${bd.backdrop} 是否真是采样点的合成底。`,
  ).toBeGreaterThan(OFF_SLOPE_MIN)

  // 反向对照：采样点处画在承托层**之下**的那一层（动态解析，见 `tagControl`），改它必须**不动**。
  const ctlProbe = await reverseControlProbe(page, ball, '⑥')
  console.log(`[⑥ 承托层] 再把对照层改成 #00ff00 后 off=${ctlProbe.toFixed(2)}（必须不变）`)
  expect(
    Math.abs(ctlProbe - probe40),
    '⑥：改承托层之下那一层的背景竟然改变了采样点 ⇒ 承托层不是我们解析的那一层，本 spec 全部 B 依赖作废',
  ).toBeLessThanOrEqual(1.5)

  // ── 锚点：必须与 ⑥ 的峰值**同 r₀、同取列规则**（不是旧的 d=len[4]/2=8.5px 那条）。
  const anchorB = 40
  await setBackdropBg(page, cssHex((anchorB << 16) | (anchorB << 8) | anchorB))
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
  const { sigma: deltaSigma, range: noiseRange, floored: sigmaFloored } = await replicateDelta(page, ball)
  console.log(
    `\n[⑥ 功率门] Δ 的重复取样：σ_Δ=${deltaSigma.toFixed(3)} 色阶` +
      `${sigmaFloored ? `（**实测低于量化地板，已抬到 ${QUANT_FLOOR} 色阶的方案值**）` : ''}` +
      ` ⇒ n 点极差尺子 = ${noiseRange.toFixed(3)} 色阶`,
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
    // 斜率的标准误（B 等距、Δ 独立同噪声 σ_Δ）：`SE = σ_Δ / (sd(B)·√n)`，再乘 c4 校正。
    // ⚠️ `deltaSigma` **已在 `replicateDelta` 里抬过量化地板**（见 `QUANT_FLOOR`）——别在这里再抬一次。
    const C4: Record<number, number> = { 2: 0.7979, 3: 0.8862, 4: 0.9213, 5: 0.9400, 6: 0.9515, 7: 0.9594, 8: 0.9650 }
    const c4 = C4[REPLICATE_N] ?? 0.95
    const sdB = (() => {
      const bs = uncapped.map((r) => r.B)
      const m = bs.reduce((a, b) => a + b, 0) / bs.length
      return Math.sqrt(bs.reduce((a, b) => a + (b - m) ** 2, 0) / bs.length)
    })()
    const slopeSe = uncapped.length >= 2 && sdB > 0 ? deltaSigma / c4 / (sdB * Math.sqrt(uncapped.length)) : NaN
    // ⚠️ 判「降」必须**两个都满足**（效应量 AND 显著性），两条都是预登记、不得事后调：
    //   · 效应量：`slope < −κ·0.1k`（κ=0.5，即"至少要降到 alpha 预测斜率的一半"才算降）
    //   · 显著性：`slope < −4·slopeSe`（4σ_斜率；advisor 复核把 3 抬到 4——SE 若仍被低估，
    //     抬系数是**正确的**修法，而"收窄 FLAT 带"是错的方向：收窄 FLAT 带只会把真平推进
    //     UNDERPOWERED，治不了"SE 低估害 DECREASING 腿"这个病）
    // ⚠️ 三态（leader + advisor 2026-10-02 定）：`slope` 贴近 0 才是"真平"；`slope` 够陡但
    //   不够显著是"分不清"，**不该被读成"加法已证"** ⇒ 单列 UNDERPOWERED，不写进 D28 结论。
    //   ⚠️ sign bug 订正：`effectGate` 本身是**负**的（−0.1k），故"靠近 0 的一侧"是
    //   `slope > effectGate`，**不是** `slope > −effectGate`（后者要求 slope 为正 ⇒ 真加法
    //   `slope≈0` 会被误判成 UNDERPOWERED，丢掉 ⑥ 最强那档的结论）。
    const ALPHA_SLOPE = -0.1 * k
    const effectGate = KAPPA_DECREASE * ALPHA_SLOPE // = −κ·0.1k（负数）
    const significantDecrease = slope < effectGate && slope < -SIGMA_DECREASE * slopeSe
    const withinNoise = Math.abs(slope) < FLATNESS_FRACTION_SE * slopeSe && slope > effectGate
    const verdict = significantDecrease
      ? 'DECREASING(non-additive)'
      : withinNoise
        ? 'FLAT(additive)'
        : 'UNDERPOWERED(不做结论)'

    console.log(
      `\n[⑥ k=${k} 判读] off 摆幅=${offSwing.toFixed(2)}（功率门槛 ${(3 * noiseRange).toFixed(2)}）  ` +
        `Δ 极差=${measuredSwing.toFixed(2)}（仅记录；噪声极差 ${noiseRange.toFixed(2)}）  ` +
        `Δ(B) 拟合斜率=${slope.toFixed(4)} ± ${slopeSe.toFixed(4)}(SE, ${SIGMA_DECREASE}σ=${(SIGMA_DECREASE * slopeSe).toFixed(4)})  ` +
        `alpha 预测斜率=${ALPHA_SLOPE.toFixed(2)}，效应量门槛=${effectGate.toFixed(4)}，` +
        `FLAT 带 ±${(FLATNESS_FRACTION_SE * slopeSe).toFixed(4)}`,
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
    console.log(
      `\n[⑥ k=${k} 结论] ${verdict}（斜率 ${slope.toFixed(4)}；` +
        `降需 <${effectGate.toFixed(4)} 且 <${(-SIGMA_DECREASE * slopeSe).toFixed(4)}，` +
        `平需 |slope|<${(FLATNESS_FRACTION_SE * slopeSe).toFixed(4)} 且 >${effectGate.toFixed(4)}）`,
    )
  }

  expect(errors).toEqual([])
})

test('D28 七臂 · ⑦★ 拔线对照：把 plus-lighter 强制改回 normal 后，同一支尺子必须读出**显著负斜率**', async ({
  page,
}) => {
  // ⚠️ 这一臂是 ⑥ 的 **dynamic-range 证明**，不是又一个判据。没有它，`FLAT(additive)` 有两种读法：
  //   「混合真的是加法」与「**这支尺子根本测不出斜率**」——两者在 ⑥ 的输出里**逐位相同**。
  //   ⇒ ⑦ 把产品源码在**运行期**改成已知的 alpha 模型（`mix-blend-mode:normal`），
  //     要求同一套 `sweepB` + `fitDeltaSlope` 给出**明显为负**的斜率。
  //   · ⑦ 绿 + ⑥ 平 ⇒ 「平」这个读数**有分辨力**，可以用作「加法」的证据。
  //   · ⑦ 红       ⇒ 尺子测不出斜率，**⑥ 的 `FLAT` 无意义**，必须先把 ⑦ 修绿再谈 D28。
  //   ⚠️ 只改运行时 CSS、**不改产品源码**（`addStyleTag`），与其余六臂同一份 build ⇒ build identity 不破。
  test.setTimeout(15 * 60 * 1000)

  const errors = collectPageErrors(page)
  await setupArmPage(page, 821207, 'D28ArmsMutation')
  const ball = await ballOf(page, SELECT_FACADE)
  const bd = await tagBackdrop(page, ball)
  expect(bd.opaque, '⑦：采样点向上无任何不透明层 ⇒ 该点没有合成底').toBe(true)

  // 拔线：把**条形自身**与**其父 svg** 的 plus-lighter 都改成 normal。
  // 两层都要改——只改一层仍是半加法（父级那条仍会把组结果按加法并到承托层上），斜率会被削掉一半。
  // 46b：条形从每根一个 `<rect class="logo-visualiser-bar">` 改成每轮一条 `<path class="logo-visualiser-round">`，混合写在路径上。
  await page.addStyleTag({
    content: `.logo-visualiser, .logo-visualiser-round { mix-blend-mode: normal !important; }`,
  })
  await page.waitForTimeout(150)
  const applied = await page.evaluate(() => {
    const v = document.querySelector('.logo-visualiser')
    const b = document.querySelector('.logo-visualiser-round')
    return {
      visualiser: v ? getComputedStyle(v).mixBlendMode : '(none)',
      bar: b ? getComputedStyle(b).mixBlendMode : '(none)',
    }
  })
  console.log(
    `\n[⑦ 拔线] 运行时混合 = svg:${applied.visualiser}  bar:${applied.bar}（两者都应为 normal）`,
  )
  expect(applied.visualiser, '⑦：`.logo-visualiser` 的 mix-blend-mode 没被改成 normal ⇒ 拔线没落地').toBe('normal')
  expect(applied.bar, '⑦：`.logo-visualiser-round` 的 mix-blend-mode 没被改成 normal ⇒ 拔线没落地').toBe('normal')

  // 正对照仍然必须成立（注入是活的）——否则下面那个"负斜率"同样可能是坏的。
  await setBackdropBg(page, cssHex(PROBE_BG))
  const bgProbe = await readOff(page, ball)
  await setBackdropBg(page, cssHex((40 << 16) | (40 << 8) | 40))
  const off40 = await readOff(page, ball)
  const offScale = (off40 - bgProbe) / (40 - PROBE_BG_LEVEL)
  console.log(`[⑦ 拔线] off 的 B 标度 = ${offScale.toFixed(3)}（注入仍须是活的）`)
  expect(offScale, '⑦：拔线臂里 B 注入也是死的 ⇒ 本臂什么都证不了').toBeGreaterThan(OFF_SLOPE_MIN)

  // 用与 ⑥ **完全相同**的扫法/判读量。
  const rows = await sweepB(page, ball, ARMS_MAIN_K, B_CANDIDATES)
  const { slope } = fitDeltaSlope(rows)
  const { sigma: deltaSigma, range: noiseRange } = await replicateDelta(page, ball)
  const C4: Record<number, number> = { 2: 0.7979, 3: 0.8862, 4: 0.9213, 5: 0.9400, 6: 0.9515, 7: 0.9594, 8: 0.9650 }
  const sdB = (() => {
    const bs = rows.filter((r) => !r.capped).map((r) => r.B)
    const m = bs.reduce((a, b) => a + b, 0) / bs.length
    return Math.sqrt(bs.reduce((a, b) => a + (b - m) ** 2, 0) / bs.length)
  })()
  const slopeSe = (deltaSigma / (C4[REPLICATE_N] ?? 0.95)) / (sdB * Math.sqrt(rows.filter((r) => !r.capped).length))
  const ALPHA_SLOPE = -0.1 * ARMS_MAIN_K
  const effectGate = KAPPA_DECREASE * ALPHA_SLOPE
  console.log(
    `\n[⑦ 拔线判读] Δ(B) 斜率=${slope.toFixed(4)} ± ${slopeSe.toFixed(4)}(SE)  ` +
      `alpha 预测=${ALPHA_SLOPE.toFixed(2)}  效应量门槛=${effectGate.toFixed(4)}  ` +
      `（⑥ 在**未拔线**时读到 ≈0.0000 ⇒ 这两者之差就是本尺子的分辨力）`,
  )
  // 拔线后**必须**触发 DECREASING 的两个条件（效应量 AND 显著性）——这正是 ⑥ 用到的同一对门槛。
  expect(
    slope,
    `⑦：把 plus-lighter 拔成 normal 后斜率仍是 ${slope.toFixed(4)}（未越过效应量门槛 ${effectGate.toFixed(4)}）` +
      `⇒ **这支尺子测不出 alpha 模型**，⑥ 的 \`FLAT\` 无分辨力、不可用作 D28 的判据`,
  ).toBeLessThan(effectGate)
  expect(
    slope,
    `⑦：拔线后斜率 ${slope.toFixed(4)} 未达显著性（需 < ${(-SIGMA_DECREASE * slopeSe).toFixed(4)}）`,
  ).toBeLessThan(-SIGMA_DECREASE * slopeSe)

  expect(errors).toEqual([])
})
