// 05b 修复轮 11 item 3 —— 选歌页小 logo（及主菜单大 logo 对照组）频谱条的**逐根满曝光读数回归护栏**。
//
// ══ 修复轮 12（2026-10-04）改写选歌页用例 ═══════════════════════════════════════════════════════
// 云端验收（`.tmp/05b-acc/` C02，撤层与否逐位相同）里旧选歌页用例的锚点读到**恰好 0.00、底 62.7**。
// 机理（逐项核过，不是猜）：
//   · 旧锚点采在 `R+24`（54° 方向）。选歌页球心 y≈64、球半径 24 ⇒ 采样点 y ≈ 64 + 48·sin54° ≈ 102.8；
//     `.ss-search` 上边框（1px `--border-default` = hsl(245 8% 24%) ≈ rgb(56,56,66)，均值 ≈59，叠一点
//     辉光就是 62.7）在 y≈104。
//   · 旧「±2px 带」的实现是 `round((c + u·r + t·s) · dpr)`，`s` 加在 **CSS px** 上 ⇒ 5 个采样点间隔
//     **4 个 device px**（注释写的「±2 device px」与代码不符）。选歌页条宽只有 0.754 CSS px
//     ≈ 3.02 device px ⇒ **只有 s=0 一个点能落在条上**，s=+2 那个点（+1.18 CSS px 纵向）正好压在
//     搜索框上边框上。
//   · 口径是 `peak(on) − peak(off)`：两张图的峰值都是那根边框像素（62.7 > 暗底 15 + 条 25.5），
//     ⇒ Δ = 62.7 − 62.7 = **0.00**。同一半径也是旧梯子的 k=3 档，所以旧梯子即使过了锚点也会在 k=3 红。
//   ⇒ 「恰好 0」是采样点错配（结构性），与混合模式、与 `.app-shell` 都无关。
//
// 为什么**没有删**这条用例（leader 默认取向是删、指向 d28-arms ⑤；改由本轮论证保留）：
//   · d28-arms ⑤ 只断言 **k 单调递增**，逐根读数**只打日志、不断言**；⑥ 的锚点只断言 `5 < Δ ≤ 26.5`。
//     ⇒ 删掉本用例后，**选歌页逐根满曝光的绝对标度（25.5k）没有任何断言守着**——例如选歌页的
//     svg alpha 默认值被改、或有半透明层压在条上，⑤ 照样绿。主菜单对照组守不住这个：主菜单显式传
//     `visualiserAlpha`，选歌页走的是 `LogoVisualiser` 的默认值。
//   · 而且 ⑤ **现在**就读不到 25.5：验收 C01 里 ⑤ 逐根 20.33–20.58（撤层前 d28c4 三次都是 25.00–25.33），
//     ④ 19.2；同一次运行里 ①/⑥/⑦ 仍是 25（`.tmp/05b-acc/C01-d28-arms.log`）。⑤ 只验单调，所以没红。
//     本轮的判断：这是**仪表**问题——撤层后 `main` 成了 `#app` 网格（`place-items:center`）里收缩居中的
//     项，宽度随谱面行文字变，球心落到任意小数像素；svg 绘制按像素对齐而采样点按 `getBoundingClientRect`
//     的小数坐标算，s=0 那一个点偏离条中线 ~1.2 device px 时覆盖率正好 ≈0.8
//     （`.tmp/05b-fix-r12/coverage-sim.tmp.mjs`：4 px 步长在渲染偏移 ≤1 px 时最低覆盖 0.07，
//     1 px 步长最低 1.00）。**这是推断，未经实测**——下面的新用例同时记录两种口径，一次运行即可判：
//     新口径 ≈25.5/根而旧口径 ≈20/根 ⇒ 仪表问题；两者都 ≈20 ⇒ 选歌页条形真的变暗了（产品问题，另报）。
//
// 新选歌页用例（参照 d28-arms ⑤ 的定半径做法）：
//   · **定半径 r₀ = R+34**、每根条长 40（`barsOfK`）⇒ 采样点恰好叠 k 根，半径不随 k 变（去掉旧梯子的
//     k↔半径反相关）。r₀=R+34 落在 `.ss-search` 内部（d28-arms 的 `tagBackdrop` 已在云端解析过这一点，
//     承托层是不透明的 `input.ss-search`）。
//   · **逐 device px 的垂直带**（±2 device px，5 个相邻像素）+ **逐像素差** `max_s(on_s − off_s)`：
//     0.754 CSS px 的细条必有一个满覆盖像素落进带里，且带外的静态结构不进读数。
//   · **前提断言：采样点邻域平坦**（off 图 9×9 device px 极差 ≤ 2）——旧 R+24 压边框的失败模式在这里
//     直接报「采样点有边缘」，不会再伪装成「Δ=0」。
//   · **关掉 `.menu-logo` 的辉光**：辉光是画在 svg **之上**的前景层（d28-arms ④/⑥ 测得 `1−αR≈0.977`），
//     k=5 时压掉 ≈2.9 色阶，大于 ±2 的容差——旧预测 25.5k 从来没把它算进去。关掉它，25.5k 才是
//     物理上精确的预测（d28c4 的 ④：辉光关时 k=2 读 51.00 = 2×25.5）。这是去掉一个已知混杂，不是放宽容差。
//   · 判据沿用修复轮 11：k=1 锚点 ±1、k=2..5 对 25.5k ±2、单调；另加 off 图前后两次一致（冻结有效）。
//   · 夹具行文字刻意与 d28-arms ⑤ 相同（版本名 / 文件名 `D28ArmsKsweep`）⇒ 撤层后的收缩居中版面、
//     也就是小数像素相位，与 ⑤ 当时读到 20.4 的那次相同——让上面的两口径对照落在同一相位上。
//
// 主菜单对照组当时沿用旧口径：主菜单条宽 3.14 CSS px ≈ 12.6 device px，旧的 4 px 步长至少有两个
// 采样点落在条内（验收 C02 主菜单读 26.00/50.33/76.33/101.00/127.00，与历史基线 26/51/77/101/126 逐档差 ≤1）。
// 117 起主菜单按屏幕单位缩放，TopLevel 条宽只剩 ≈ 5.6 device px，主菜单梯子也改成逐 device px、逐像素差（见 `measureLadder`）。
// ══════════════════════════════════════════════════════════════════════════════════════════════
//
// ⚠️ **主菜单那份 k 梯子不能区分「对外加法」与「对外 alpha」，不是 D28 的判据。** 梯子里 **k 与半径
// 完全反相关**（k=5 采在 R+60、k=1 采在 R+140）⇒ 径向因子 f(r) 与「随 k 变的项」在这份数据里是同一个
// 自由度，永远分不开——给两种模型各一个径向自由度，它们是同一个单参数族、都能完美拟合。旧读数
// 84/70/54/36/18 曾被读成「对外 alpha」，正是这个混杂造成的，不是证据。
// D28 的定案证据是 `tests/05b-r11-d28-arms.spec.ts` 的 **⑥**（固定半径、固定 k、只扫承托层亮度 B：
// Δ(B) 平 ⇒ 加法）与 **⑦**（拔线对照，证明同一支尺子测得出 alpha 的斜率）；结论（对外即加性）见
// `.scratch/debts/D28.md` 结案一节。（选歌页的新用例是定半径的，但同样**不扫 B**，同样不是 D28 判据：
// 暗底上加法与 alpha 只差 0.1·k·B ≈ 2.5k 色阶以内。）
// ⇒ 本 spec 的作用只是：**逐根满曝光读数（25.5k）的回归护栏**——条形 opacity、svg alpha、几何或采样
// 口径任一处被改坏，读数就会离开这条线。
//
// 历史：本文件最初是「修复轮 11 item 3 修法」的守护，那个修法是在 `main` 与 `body` 之间补一层
// `.app-shell`（`isolation: isolate` + 与 body 同色背景）。D28 前提被推翻后该层已撤
// （`.scratch/debts/D28.md`「`.app-shell` 撤销」一节）。主菜单 test 标题里的「修法不得只在选歌页生效」
// 是当时的措辞，**以本段为准**：它只证读数落在 25.5k ±2，不证混合模型。
//
// 合成链（口径说明）：`.logo-visualiser`（频谱环的 `<svg>`）自己带 `opacity` + `transform` ⇒ 自成
// 隔离组；组内 5 根条形用 `mix-blend-mode: plus-lighter` 彼此线性求和，「整个组」这一层也挂
// `plus-lighter` 对外合成。
//
// 主菜单梯子的口径与几何对齐 2026-10-02 的那组单变量实测（`.tmp/05b-r11-bexp.tmp.mjs`，
// 它逐位复现了历史菜单基线 126/101/77/51/26）：
//   · 方向 **54°**（屏幕角）：五个非零索引 [160,120,80,40,0] 在 5 轮里各点亮一条线，落点是
//     `{198,270,342,54,126}` 五条**完全等价**的线。选 **54°** 是因为它两个 logo 都朝向屏幕内、
//     采样点不出界（198° 对左上角的选歌页 logo 最外点会落到 x<0）。43c 起仅主菜单；选歌页改用 270°，
//     五条径向线等价（选歌页 logo 移到右下角页脚，见下面的 `SELECT_THETA_DEG`）。
//   · 几何：**长条 + 暗区采样**：菜单 D=200 → 条长 150/130/110/90/70，采 R+60..R+140。
//   · 口径：**峰值**（垂直于径向、步长 1 CSS px 的 5 个采样点里取最大值），不是 7px 带均值。
//   · 预测：峰值口径下**每根满曝光 = 255 × 0.2 × 0.5 = 25.5 个色阶**。
//
// 断言形态（leader 2026-10-02 裁定）：主判据取 **k=2..5**、容差 **±2**；**k=1 只作单调性护栏**
// （主菜单 k=1 的绝对读数在亚像素下有 ~1 LSB 的口径残差，单独拿它判会过严）。
//
// ⚠️ 全部数值断言都在**真实屏幕像素**上做（`page.screenshot()` 解码 PNG），且测量点在条形
// **真正所在的半径**（球半径 + 条长），不是修复轮 10 那个失效的 48×48 facade 盒子（±24px）。
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav, decodePng } from './helpers/menu05b'
import { holdLogoMotion } from './helpers/screenUnit117'

// ⚠️ 必须 dpr=4：选歌页小 logo（D=48）的条宽 = 48 × 0.0157073 ≈ 0.754 CSS px，**不足 1 个
// device pixel**。dpr=1 时条形只落进 1~2 个像素列，覆盖列数随亚像素相位跳变，任何口径都测不稳
// （核实第 7 轮的旧读数 84/70/54/36/18 正是 dpr=1 下的产物）。dpr=4 时条宽 ≈3.02 device px，
// 逐 device px 的带才能稳定命中一个满覆盖像素。见 CLAUDE.md「测量单位必须小于被测对象」。
test.use({ deviceScaleFactor: 4 })

declare global {
  interface Window {
    __owVisualiserProbeBars?: (lengths: readonly number[]) => void
    __owVisualiserFreeze?: () => void
  }
}

type DecodedPng = ReturnType<typeof decodePng>

/** 每根条形把底色加亮多少（三通道各 255 × 条形 opacity 0.2 × svg opacity 0.5）。 */
const PER_BAR_FULL_CHANNEL = 255 * 0.2 * 0.5 // = 25.5

/** 屏幕方向 54°（主菜单梯子用）——推导见文件头注释。 */
const THETA_DEG = 54
const UX = Math.cos((THETA_DEG * Math.PI) / 180)
const UY = Math.sin((THETA_DEG * Math.PI) / 180)
/** 垂直于径向的单位向量。 */
const TX = -UY
const TY = UX

/** 43c 号追加票：**选歌页**采样方向 原值 54° → 新值 270°（正上方）；主菜单仍是 54°（上面的 `THETA_DEG`）。
 *  出处：43c 把选歌页 logo 挪到官方页脚 facade（中心 = 视口右下角向左 76、向上 36 单位，
 *  `osu.Game/Screens/Footer/ScreenFooter.cs:143-145`），直径 0.4 × 0.94 × 460 单位（`SongSelect.cs:78,785`、
 *  `OsuLogo.cs:42`，460 为代用值，见 `src/screens/songSelectLayout.ts` `LOGO_BALL_UNITS`）。1280×720 下球心
 *  (1212.46, 688.01)、R = 76.85 ⇒ 旧方向 54° 的 r₀ = R+34 落在 (1277.62, 777.69)，出视口。探针只能点亮
 *  5 条屏幕径向线（`270/342/54/126/198`，`LogoVisualiser.svelte` 探针注释），342 / 54 / 126 都出视口，198 斜穿
 *  列表行；270° 的 r₀ = (1212.46, 577.16) 落在右列列表**空白处**（1 份谱面集夹具只占列表第一行）⇒
 *  承托层 = `body`（透明的列表 / 列 / `main` 之下），与 43c 之前几何 B 下的承托层相同。5 条线几何等价，
 *  所以只换方向、不换任何口径与门槛。 */
const SELECT_THETA_DEG = 270
const SUX = Math.cos((SELECT_THETA_DEG * Math.PI) / 180)
const SUY = Math.sin((SELECT_THETA_DEG * Math.PI) / 180)
const STX = -SUY
const STY = SUX

/** 主菜单「长条 + 暗区」几何 + 采样半径偏移（与 `.tmp/05b-r11-bexp.tmp.mjs` 的 MENU 逐字一致）。
 *  （修复轮 11 的 `select` 几何——36/31/26/22/17 采 R+14..R+34——随旧选歌页用例一起删除，见文件头。） */
const GEOMETRY = {
  menu: { len: [150, 130, 110, 90, 70], dxs: [60, 80, 100, 120, 140] },
} as const

interface ProbeRow {
  k: number
  radius: number
  measured: number
  predicted: number
  bg: number
}

/** 冻结动画、中和整屏 `.game-wide-flash`（进屏 1s 内它会整屏 +34/通道），等它 detached。 */
async function freezeAndNeutralize(page: import('@playwright/test').Page): Promise<void> {
  await page.addStyleTag({
    content: `*, *::before, *::after { animation-play-state: paused !important; transition: none !important; }
              .game-wide-flash { display: none !important; }`,
  })
  await page.waitForSelector('[data-testid="game-wide-flash"]', { state: 'detached', timeout: 3000 }).catch(() => {})
  await page.waitForTimeout(1100)
  await page.evaluate(() => window.__owVisualiserFreeze?.())
  // 117：官方频谱环在振幅层与节拍层里随拍缩放（`OsuLogo.cs:149-165`）；两张截图相减之前让 logo 的变换停在恒等，否则两张之间条形半径不同。
  await holdLogoMotion(page)
  await page.waitForTimeout(150)
}

/**
 * 主菜单梯子：沿 54° 方向、半径 `R+dxs[i]` 处，垂直于径向逐 device px 走 ±2 CSS px，取同一像素「有条 − 无条」的**最大增量**
 * （117 起；此前是步长 1 CSS px 的 5 个点、两张图各取峰值相减，条变细后会落在半覆盖的边缘上）。
 * 由于 5 根条形都从球边缘 R 向外长、长度递减，半径 R+dxs[i] 处恰好有 `5-i` 根重叠（i=0..4 ⇒ k=5..1）。
 * 返回每档的「有条形 − 无条形」三通道均值增量（峰值口径）。
 */
async function measureLadder(
  page: import('@playwright/test').Page,
  ballSelector: string,
  geo: { len: readonly number[]; dxs: readonly number[] },
): Promise<ProbeRow[]> {
  const ball = await page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { cx: r.x + r.width / 2, cy: r.y + r.height / 2, radius: r.width / 2 }
  }, ballSelector)
  expect(ball, `${ballSelector} 取不到几何`).not.toBeNull()

  const shotWith = async (lengths: readonly number[]): Promise<Buffer> => {
    await page.evaluate((l) => window.__owVisualiserProbeBars?.(l), lengths)
    await page.waitForTimeout(180)
    return page.screenshot()
  }

  const dpr = await page.evaluate(() => window.devicePixelRatio)

  const withBars = decodePng(await shotWith(geo.len))
  const withoutBars = decodePng(await shotWith([0, 0, 0, 0, 0]))

  const lumAt = (img: DecodedPng, px: number, py: number): number => {
    const [r, g, b] = img.getPixel(px, py) as [number, number, number, number]
    return (r + g + b) / 3
  }
  // 117：垂直于径向、**逐 device px** 走 ±2 CSS px，取同一像素「有条 − 无条」的最大值（与选歌页定半径用例的新口径相同）。
  // 原先是步长 1 CSS px（= dpr 个 device px）、两张图各取峰值再相减：主菜单 logo 改按屏幕单位后 TopLevel 直径 100u（1280×720 时 88.9 px），
  // 条宽 = 直径 × 0.0157 ≈ 1.40 CSS px = 5.6 device px，比步长只宽 1.6 个 device px，5 个采样点可能都落在条的半覆盖边缘上，
  // 读数随亚像素相位跳（远端 k=4 读到 70 / 102，本机同一用例 k=3 准、k=1 差 7.5）——量具的单位要小于被测对象。
  const bandDelta = (rCss: number): { delta: number; bg: number } => {
    const x0 = (ball!.cx + UX * rCss) * dpr
    const y0 = (ball!.cy + UY * rCss) * dpr
    let delta = -Infinity
    for (let s = -2 * dpr; s <= 2 * dpr; s++) {
      const px = Math.round(x0 + TX * s)
      const py = Math.round(y0 + TY * s)
      delta = Math.max(delta, lumAt(withBars, px, py) - lumAt(withoutBars, px, py))
    }
    return { delta, bg: lumAt(withoutBars, Math.round(x0), Math.round(y0)) }
  }

  const rows: ProbeRow[] = []
  for (let i = 0; i < 5; i++) {
    const k = 5 - i
    const rCss = ball!.radius + geo.dxs[i]!
    const { delta, bg } = bandDelta(rCss)
    rows.push({ k, radius: rCss, measured: delta, predicted: PER_BAR_FULL_CHANNEL * k, bg })
  }
  return rows
}

const TOLERANCE = 2 // 峰值口径、主判据 k=2..5

/** 报告块：逐档同时给出 ① 实测绝对值 ② 逐根 = 实测/k ③ 与 25.5 的差。
 *  ② 只作**仪表读数**（看尺子稳不稳），不作判据——因为加法与"加法×覆盖率"的归一形态逐位相同
 *  （都是 [1,2,3,4,5]），只有**绝对标度**能分开它们（leader 2026-10-02 裁定，见 D28）。 */
function reportLadder(rows: ProbeRow[], label: string): void {
  const asc = [...rows].sort((x, y) => x.k - y.k)
  const lines = asc.map(
    (r) =>
      `    k=${r.k}  ①实测 ${r.measured.toFixed(2)}  ②逐根 ${(r.measured / r.k).toFixed(2)}  ③与25.5差 ${(r.measured - PER_BAR_FULL_CHANNEL * r.k).toFixed(2)}  (预测 ${r.predicted.toFixed(1)}, 底 ${r.bg.toFixed(1)})`,
  )
  console.log(`\n[${label}] 逐档报告（① 绝对值 ② 逐根 ③ 与加法差）：\n${lines.join('\n')}`)
}

function assertLadder(rows: ProbeRow[], label: string): void {
  reportLadder(rows, label)
  // 主判据：k=2..5 逐条对官方加法 25.5k，容差 ±2。k=1 单独作单调性护栏。
  for (const row of rows) {
    if (row.k === 1) continue
    expect(
      Math.abs(row.measured - row.predicted),
      `${label} k=${row.k}（半径 ${row.radius.toFixed(0)}px，54°）：实测 ${row.measured.toFixed(2)}，` +
        `官方加法预测 ${row.predicted.toFixed(1)}，容差 ±${TOLERANCE}。若实测≈加法的一半，说明对外仍是普通 alpha 合成（D28 未兑现）`,
    ).toBeLessThanOrEqual(TOLERANCE)
  }
  // 单调性护栏（k=5..1 应逐档递增）——同时挡住"所有 k 都测成 0"这种怎么错都绿的退化。
  const asc = [...rows].sort((x, y) => x.k - y.k)
  for (let i = 1; i < asc.length; i++) {
    expect(asc[i]!.measured, `${label}：k=${asc[i]!.k} 的增量应大于 k=${asc[i - 1]!.k}`).toBeGreaterThan(
      asc[i - 1]!.measured,
    )
  }
}

/** (e) ICC 自检：白点 + **中灰**。只验白点排不掉中调压缩（白块在任何色彩变换下都是 255）。 */
async function iccMidGrayCheck(page: import('@playwright/test').Page): Promise<void> {
  await freezeAndNeutralize(page)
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
  expect(white, `不透明白块应恰为 255（封顶无色彩管理），实测 ${white.join(',')}`).toEqual([255, 255, 255])
  // #808080：sRGB 不透明中灰。若被色彩管理拉扯，中调会偏——这里允许 ±2。
  for (const c of gray) {
    expect(Math.abs(c - 128), `中灰块应 ≈128（中调线性、无色彩管理），实测 ${gray.join(',')}`).toBeLessThanOrEqual(2)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 修复轮 12：选歌页定半径测量（口径与理由见文件头「修复轮 12」一节）
// ─────────────────────────────────────────────────────────────────────────────

/** 定半径：`r₀ = R + 34`（与 d28-arms ⑤ 相同）。43c 前该点在 `.ss-search` 内部；43c 起沿 270° 落在右列列表的空白处
 *  （见 `SELECT_THETA_DEG`）。 */
const SELECT_FIXED_R0_DX = 34
/** 每根被点亮的条长 40 > 34 ⇒ 每根都伸过 r₀ ⇒ 采样点恰好叠 k 根。 */
const SELECT_FIXED_BAR_LEN = 40
const ZERO_BARS = [0, 0, 0, 0, 0] as const
/** 锚点（k=1）容差：沿用修复轮 11 的 ±1。 */
const ANCHOR_TOLERANCE = 1
/** 采样点邻域（off 图）允许的读数极差：纯色承托层 + 关掉辉光后应为 0；2 给量化留余量。 */
const FLATNESS_MAX_RANGE = 2

interface Ball {
  cx: number
  cy: number
  radius: number
}

/** `[k 根条长 40, 其余 0]`——5 个长度相等 ⇒ 半径固定、只有根数变。 */
function barsOfK(k: number): number[] {
  return [0, 1, 2, 3, 4].map((i) => (i < k ? SELECT_FIXED_BAR_LEN : 0))
}

function lum(img: DecodedPng, px: number, py: number): number {
  const [r, g, b] = img.getPixel(px, py)
  return (r + g + b) / 3
}

/** 新口径：采样点 `(c + u·r)·dpr`（device px）处，沿垂直方向**逐 device px** 取 5 个像素（±2 device px）。
 *  本函数与下面的 `cssBand` / `patchRange` 只服务选歌页用例 ⇒ 方向取 `SELECT_THETA_DEG`（43c）。 */
function deviceBand(img: DecodedPng, ball: Ball, rCss: number, dpr: number): number[] {
  const x = (ball.cx + SUX * rCss) * dpr
  const y = (ball.cy + SUY * rCss) * dpr
  return [-2, -1, 0, 1, 2].map((s) => lum(img, Math.round(x + STX * s), Math.round(y + STY * s)))
}

/** 旧口径（修复轮 11 / d28-arms 现行）：步长 1 CSS px = dpr 个 device px。**只作诊断对照，不进判据。** */
function cssBand(img: DecodedPng, ball: Ball, rCss: number, dpr: number): number[] {
  return [-2, -1, 0, 1, 2].map((s) =>
    lum(img, Math.round((ball.cx + SUX * rCss + STX * s) * dpr), Math.round((ball.cy + SUY * rCss + STY * s) * dpr)),
  )
}

/** 以采样点为中心、边长 `2·half+1` device px 的方块里读数的 [最小, 最大]。 */
function patchRange(img: DecodedPng, ball: Ball, rCss: number, dpr: number, half: number): [number, number] {
  const x0 = Math.round((ball.cx + SUX * rCss) * dpr)
  const y0 = Math.round((ball.cy + SUY * rCss) * dpr)
  let lo = Infinity
  let hi = -Infinity
  for (let dy = -half; dy <= half; dy++) {
    for (let dx = -half; dx <= half; dx++) {
      const v = lum(img, x0 + dx, y0 + dy)
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
  }
  return [lo, hi]
}

async function shotWithBars(page: import('@playwright/test').Page, lengths: readonly number[]): Promise<DecodedPng> {
  await page.evaluate((l) => window.__owVisualiserProbeBars?.(l), lengths)
  await page.waitForTimeout(180)
  return decodePng(await page.screenshot())
}

test('修复轮 11 item 3（仪表自检）：白点 + 中灰 = 无色彩管理、封顶在 255', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await iccMidGrayCheck(page)
  expect(errors).toEqual([])
})

test('修复轮 12：选歌页小 logo 频谱条在定半径 R+34 上逐根满曝光 = 25.5k（逐 device px 口径、辉光关；回归护栏，非 D28 判据）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 夹具行文字与 d28-arms ⑤ 相同（版本名、文件名都是 `D28ArmsKsweep`）——理由见文件头。
  const version = 'D28ArmsKsweep'
  const osuText = buildMenuTestOsu({ setId: 821001, version, previewTimeMs: 500, lastObjectTimeMs: 6000 })
  const osz = buildMenuTestOsz({ 'fixture.osu': osuText }, toneWav(8))
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${version}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await expect(page.locator('[data-testid="shared-logo"] .logo-visualiser')).toHaveCount(1)

  await freezeAndNeutralize(page)
  // 辉光是画在条之上的前景层，关掉它 25.5k 才是精确预测（见文件头）。
  await page.addStyleTag({ content: '.menu-logo, .menu-logo-ball{box-shadow:none !important}' }) // 117：球的外发光在 .menu-logo-ball 上
  await page.waitForTimeout(150)
  // 探针缺席时 `?.()` 会静默跳过 ⇒ 所有 Δ 恒为 0；先确认它在。
  expect(await page.evaluate(() => typeof window.__owVisualiserProbeBars), '探针 __owVisualiserProbeBars 不在').toBe('function')

  const sel = '[data-testid="shared-logo"] [data-testid="menu-logo"]'
  const ball = await page.evaluate((s) => {
    const el = document.querySelector(s)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { cx: r.x + r.width / 2, cy: r.y + r.height / 2, radius: r.width / 2 }
  }, sel)
  expect(ball, `${sel} 取不到几何`).not.toBeNull()
  const b = ball!
  const dpr = await page.evaluate(() => window.devicePixelRatio)
  const r0 = b.radius + SELECT_FIXED_R0_DX

  // 诊断：采样点处是谁（不断言名字——承托层由因果对照判，见 d28-arms `tagBackdrop`；这里只留档）。
  const hit = await page.evaluate(
    ({ x, y }) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null
      if (!el) return '(none)'
      const cls = String(el.className || '').split(' ')[0]
      return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''} bg=${getComputedStyle(el).backgroundColor}`
    },
    { x: b.cx + SUX * r0, y: b.cy + SUY * r0 },
  )

  const off0 = await shotWithBars(page, ZERO_BARS)

  // 前提：采样点邻域平坦（旧 R+24 压在搜索框上边框，就是这条前提不成立）。
  const [nearLo, nearHi] = patchRange(off0, b, r0, dpr, 4) // 9×9 device px ≈ ±1 CSS px，覆盖新口径的全部 5 个点
  const [wideLo, wideHi] = patchRange(off0, b, r0, dpr, 8) // 17×17 ≈ ±2 CSS px，旧口径的覆盖范围，只留档
  console.log(
    `\n[选歌页 定半径] r₀=R+${SELECT_FIXED_R0_DX}=${r0.toFixed(3)}px  dpr=${dpr}  球心=(${b.cx.toFixed(4)}, ${b.cy.toFixed(4)})` +
      `  方向=${SELECT_THETA_DEG}°  device px 小数相位=(${((b.cx + SUX * r0) * dpr % 1).toFixed(3)}, ${((b.cy + SUY * r0) * dpr % 1).toFixed(3)})` +
      `\n    采样点命中 ${hit}；off 邻域 9×9 极差 ${(nearHi - nearLo).toFixed(2)}（${nearLo.toFixed(2)}..${nearHi.toFixed(2)}），` +
      `17×17 极差 ${(wideHi - wideLo).toFixed(2)}`,
  )
  expect(
    nearHi - nearLo,
    `采样点 R+${SELECT_FIXED_R0_DX} 的 9×9 device px 邻域在无条形时就不平（${nearLo.toFixed(2)}..${nearHi.toFixed(2)}）` +
      ' ⇒ 采样点压在边缘/文字上，读数会被静态结构顶替（修复轮 11 的 R+24 锚点读到恰好 0.00 就是这样）',
  ).toBeLessThanOrEqual(FLATNESS_MAX_RANGE)

  const offDev = deviceBand(off0, b, r0, dpr)
  const offCss = cssBand(off0, b, r0, dpr)
  const rows: Array<{ k: number; dev: number; css: number }> = []
  for (let k = 1; k <= 5; k++) {
    const on = await shotWithBars(page, barsOfK(k))
    const onDev = deviceBand(on, b, r0, dpr)
    const onCss = cssBand(on, b, r0, dpr)
    rows.push({
      k,
      // 新口径：逐像素差的最大值。
      dev: Math.max(...onDev.map((v, i) => v - offDev[i]!)),
      // 旧口径：peak(on) − peak(off)，步长 1 CSS px。
      css: Math.max(...onCss) - Math.max(...offCss),
    })
  }
  const off1 = await shotWithBars(page, ZERO_BARS)
  const offDrift = Math.max(...deviceBand(off1, b, r0, dpr).map((v, i) => Math.abs(v - offDev[i]!)))

  console.log(
    `\n[选歌页 定半径] 逐档（新口径 = 逐 device px、逐像素差；旧口径 = 步长 1 CSS px、峰值差，只作对照）：\n` +
      rows
        .map(
          (r) =>
            `    k=${r.k}  新口径 Δ=${r.dev.toFixed(2)}（逐根 ${(r.dev / r.k).toFixed(2)}，与 25.5k 差 ${(r.dev - PER_BAR_FULL_CHANNEL * r.k).toFixed(2)}）` +
            `  旧口径 Δ=${r.css.toFixed(2)}（逐根 ${(r.css / r.k).toFixed(2)}）  旧/新=${r.dev > 0 ? (r.css / r.dev).toFixed(3) : 'n/a'}`,
        )
        .join('\n') +
      `\n    off 图前后漂移 ${offDrift.toFixed(2)}；判读：新≈25.5/根 且 旧≈20/根 ⇒ 旧口径的相位问题；两者都≈20 ⇒ 条形真的变暗（产品问题）`,
  )

  expect(offDrift, `无条形的两次截图在采样点处不一致（漂移 ${offDrift.toFixed(2)}）⇒ 页面没冻住，读数不可比`).toBeLessThanOrEqual(1)

  // 锚点：单根满曝光 = 25.5（±1）。先证尺子准，再信 k=2..5。
  const anchor = rows[0]!
  expect(
    Math.abs(anchor.dev - PER_BAR_FULL_CHANNEL),
    `锚点：R+${SELECT_FIXED_R0_DX} 上单根满曝光实测 ${anchor.dev.toFixed(2)}，应 ≈25.5（±${ANCHOR_TOLERANCE}）`,
  ).toBeLessThanOrEqual(ANCHOR_TOLERANCE)
  for (const row of rows) {
    if (row.k === 1) continue
    expect(
      Math.abs(row.dev - PER_BAR_FULL_CHANNEL * row.k),
      `选歌页 k=${row.k}（定半径 R+${SELECT_FIXED_R0_DX}）：实测 ${row.dev.toFixed(2)}，预测 25.5×${row.k}=${(PER_BAR_FULL_CHANNEL * row.k).toFixed(1)}，容差 ±${TOLERANCE}`,
    ).toBeLessThanOrEqual(TOLERANCE)
  }
  for (let i = 1; i < rows.length; i++) {
    expect(rows[i]!.dev, `选歌页：k=${rows[i]!.k} 的增量应大于 k=${rows[i - 1]!.k}`).toBeGreaterThan(rows[i - 1]!.dev)
  }

  expect(errors).toEqual([])
})

test('修复轮 11 item 3（对照组）：主菜单大 logo 频谱条同样对齐官方加法 25.5k——修法不得只在选歌页生效', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await freezeAndNeutralize(page)
  const rows = await measureLadder(page, '[data-testid="shared-logo"] [data-testid="menu-logo"]', GEOMETRY.menu)
  assertLadder(rows, '主菜单')
  expect(errors).toEqual([])
})
