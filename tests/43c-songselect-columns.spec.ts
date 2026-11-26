// 43d迁移：W 筛选栏 = 1、1b、2；FOOT槽0/1/2=Mods/Random/Options；DETAILS去420上限；logo圆按钮接收点击。
// LW/V/C4/TAIL、公差、几何公式保持43c基线；具体动作另由43d spec守护。
// 43c 号追加票：选歌页「工具栏 / 三列 / 页脚」骨架的几何验收。
//
// 期望值全部由本文件**独立**按官方两层缩放链逐步重算（`official()`，不 import 产品的 `songSelectLayout.ts`——
// 产品走的是闭式，这里走逐步链，两边算错不会一起错）。链与出处（`$OW_REF_ROOT/osu` @ pinned-b11b274d）：
//   s1 = min(W/1024, H/768)                         外层 `ScalingContainer`（`osu.Game/OsuGame.cs:940,942`，
//                                                   framework `DrawSizePreservingFillContainer.cs:47-70`）
//   内层 ChildSize = (W/s1, H/s1 − 40)              工具栏 40 单位在外层扣（`OsuGame.cs:183,1722`、`Toolbar.cs:26`）
//   s2 = min(childW/1024, childH/768)               内层 `ScalingContainer(ExcludeOverlays)`（`OsuGame.cs:1108`）
//   u = s1·s2（px / 选歌页单位）；DrawSize = child / s2；bonus = max(0, DW/DH − 2)（`SongSelect.cs:409`）
//   左 = clamp(0.5·DW, 0, 700 + 100·bonus)、右 = clamp(0.5·DW, 500, 700 + 300·bonus)（`SongSelect.cs:413,415`；
//   framework `GridContainer.cs:270-271` 先取比例、`:310` 再夹取），中 = 余量（`:414` Distributed）
//   页脚 50 单位（`Screens/Footer/ScreenFooter.cs:39`），列止于页脚顶（`SongSelect.cs:188`），列表底 = 页脚顶 − 5（`:270`）
//   logo 中心 = (W − 76u, H − 36u)（`ScreenFooter.cs:143-145`），直径 0.4 × 0.94 × 460 单位（`SongSelect.cs:78,785`、
//   `OsuLogo.cs:42`；**460 是代用值**：贴图边长不在代码里、不可核验，出处 `IntroSequence.cs:21`，若实为 480 则偏小 4.3%）
//   页脚按钮槽 i：左缘 (12 + 240 + 60 + 123i)u、宽 116u、可见高 65u（`ScreenFooter.cs:41,93,103-111`、
//   `ScreenFooterButton.cs:29-32`、`ScreenBackButton.cs:20`、`OsuGame.cs:118`）
//   轮播可见半高 vhh = (轮播盒高 + BleedBottom + BleedTop)/2（`Graphics/Carousel/Carousel.cs:963`），轮播盒高 =
//   (DH − 50) − (131 + 5) − 5（`SongSelect.cs:188,269-270`，131 = `FilterControl.cs:38,40` 141 − 10），
//   BleedTop = 131 + 5、BleedBottom = 50 + 5（`SongSelect.cs:276-277`）；最后一项之后留 vhh（`Carousel.cs:858,897`），
//   framework `ScrollContainer.cs:134` 可滚范围 = 内容高 − 可视高 ⇒ 滚到底时最后一项底 = 可视区底 − vhh。
//
// 断言组（与 `.tmp/43c-verify/predictions-v2.md` §6 同名）：
//   LW   三列宽 / 位置 = 官方（0.1 px）；`.ss-body` 横跨 [0, W]。
//   V    两列顶 = 本仓工具栏底；两列底 = 页脚顶 = H − 50u；页脚底 = H；列表底 = H − 55u（0.5 px）。
//        136 起「列表」指占位盒 `beatmap-sets-box`（官方的轮播盒）；滚动元素 `beatmap-sets` 带出血（`SongSelect.cs:276-277`），
//        顶 = 工具栏底（选歌页顶）、底 = H（BLEED，0.5 px）。
//   C4   (a) 列表顶 − 筛选栏底 = 5u【结构类比：官方轮播顶是常数 136 单位，
//        `SongSelect.cs:269`，与筛选栏实际高度无关】；(b) 筛选栏顶 − 右列顶 = 5u；(c) 右列顶 = 工具栏底；
//        (d) 1 份库与 12 份库的列表顶相同（0.5 px）。
//   W    筛选栏固定行（1、2，加 34d 的 1b 滑块行）：每个控件所在行 = 规定的行（与库大小、视口无关）；控件都在本行盒内、都在右列内容盒内；
//        各行 scrollWidth ≤ clientWidth（不溢出）；行与行不重叠。
//   NOSCROLL  文档不滚动：`scrollingElement` 的 scrollHeight ≤ clientHeight、scrollWidth ≤ clientWidth；
//        `main` = [0, 0, W, H]。（headless Chromium 带 `--hide-scrollbars`，看不到滚动条，只能测溢出量。）
//   LOGO facade 中心与直径 = 官方（0.5 px）；装饰穿透，圆按钮pointer-events:auto且中心命中。
//   FOOT Mods / Random / Options = 页脚槽 0 / 1 / 2（0.5 px）；页脚 = [0, H − 50u, W, 50u]。
//   EMPTY 空库：筛选栏照常显示、各控件 disabled；空库提示在右列内；没有详情面板。
//   DETAILS  左列详情：x = 12u、宽 = 左列宽 − 12u、顶 = 工具栏底 + 5u（43d楔形宿主宽度）。
//   TAIL 12 份库滚到底：(a) 列表内容溢出且已在底；(b) DOM 里最后一行就是第 N 项（内容坐标底 = 首部留白 + N × 行高，±1 px；
//        43g 起行高 = 72u（`PanelBeatmapStandalone.cs:32`），首部留白 = 居中线 + 136u，居中线 = 滚动口高 − vhh（136 起滚动元素底 = 屏幕底；
//        之前是滚动口高 + 55u − vhh），`Carousel.cs:858,1017`；43g 之前是 N × 64）；
//        (c) 最后一行底 = 轮播盒底 − vhh·u（±1 px；官方落点）；
//        (d) 最后一行的矩形、以及行内每个按钮的矩形，到 logo 圆心的最近距离 > 半径（整块在圆外）。
//
// 43o 改动（原因码 C1、C6，见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：默认结构（按标题、不分组）里 12 份单难度谱面是 12 个集合面板（72u），
// 选中集合（01）展开一个 45u 的难度面板；`beatmap-row` 只剩那一个。所以：导入后的数量断言按 `beatmap-set` 数（1 份 / 12 份）；
// TAIL 的「最后一行」取列表里**最后一个面板**（`[data-panel-kind]`，此处是第 12 个集合面板）；内容坐标底 = 首部留白 + 12 × 72u + 45u（展开的难度面板）+ 分组标题数 × 54u。
// (d) 里「面板上的每个按钮」：集合面板上没有按钮（leader 裁定 Q1），难度面板上也没有；开始入口（选中面板的文字区）落在 logo 之外由 43g 的 1024×768 用例守；
// 本断言仍量最后一个面板整块的矩形。
//
// 拔线：把列夹取改成纯 50%（ptw-cap）⇒ 1920 / 1280 / 2560 的 LW 红、1440 / 1024 绿；把 bonus 项置 0
// （ptw-bonus）⇒ 只有 2560 的 LW 红；删掉列表末尾留白（ptw-tail）⇒ 五档的 TAIL(c)(d) 都红，1920 / 2560 的 TAIL(a) 也红
// （12 × 64 = 768 不足以溢出 849 px 的滚动口）。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForLogoSettled } from './helpers/sharedLogo05e'
import { officialGapSumUnits, setsWithOneExpanded } from './helpers/songSelectSpacing43n'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'

const POS_TOL = 0.5
const WIDTH_TOL = 0.1
const LOGO_SPRITE_PROXY = 460 // 代用值，见文件头

interface Official {
  u: number
  bonus: number
  left: number
  middle: number
  right: number
  footer: number
  gap: number
  edge: number
  logoD: number
  logoCx: number
  logoCy: number
  slotX: (i: number) => number
  slotW: number
  slotH: number
  /** 轮播可见半高（px）= vhh 单位 × u */
  vhhPx: number
  /** 工具栏高（px）= 40 × s1（46c：本仓工具栏与官方一样在外层缩放里，`--toolbar-height: calc(var(--s1) * 40)`） */
  toolbar: number
}

function official(W: number, H: number): Official {
  const s1 = Math.min(W / 1024, H / 768)
  const childW = W / s1
  const childH = H / s1 - 40
  const s2 = Math.min(childW / 1024, childH / 768)
  const u = s1 * s2
  const DW = childW / s2
  const DH = childH / s2
  const bonus = Math.max(0, DW / DH - 2)
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)
  const leftU = clamp(0.5 * DW, 0, 700 + 100 * bonus)
  const rightU = clamp(0.5 * DW, 500, 700 + 300 * bonus)
  const middleU = Math.max(0, DW - leftU - rightU)
  const carouselBoxU = DH - 50 - (131 + 5) - 5
  const vhhU = (carouselBoxU + (50 + 5) + (131 + 5)) / 2
  return {
    u,
    bonus,
    left: leftU * u,
    middle: middleU * u,
    right: rightU * u,
    footer: 50 * u,
    gap: 5 * u,
    edge: 12 * u,
    logoD: 0.4 * 0.94 * LOGO_SPRITE_PROXY * u,
    logoCx: W - 76 * u,
    logoCy: H - 36 * u,
    slotX: (i) => (12 + 240 + 60 + 123 * i) * u,
    slotW: 116 * u,
    slotH: (75 - 10) * u,
    vhhPx: vhhU * u,
    toolbar: 40 * s1,
  }
}

/** 筛选栏固定行：行号 → 控件 test id。 */
const FILTER_ROWS: Record<string, readonly string[]> = {
  '1': ['search-input'],
  // 34d：星级范围滑块（官方 `FilterControl.cs:141-166` 搜索框与排序行之间的那一行）；行号 `1b` 按字典序排在 1 与 2 之间，不动原有三行的编号与成员。
  '1b': ['star-range-lower', 'star-range-upper'],
  '2': ['sort-select', 'sort-direction', 'group-select'],
}

interface Box {
  x: number
  y: number
  w: number
  h: number
}

interface Snapshot {
  main: Box | null
  toolbar: Box | null
  body: Box | null
  left: Box | null
  right: Box | null
  rightPadRight: number
  controls: Box | null
  /** 136：占位盒（官方的轮播盒）；滚动元素带出血，见 `scroller`。 */
  list: Box | null
  scroller: Box | null
  listScroll: { scrollHeight: number; clientHeight: number } | null
  empty: Box | null
  details: Box | null
  footer: Box | null
  modsBtn: Box | null
  randomBtn: Box | null
  optionsBtn: Box | null
  logo: Box | null
  logoPointerEvents: string
  logoCentreHitInsideFacade: boolean | null
  rows: Record<string, { box: Box; scrollWidth: number; clientWidth: number }>
  members: Record<string, { row: string | null; box: Box; disabled: boolean }>
  doc: { scrollHeight: number; clientHeight: number; scrollWidth: number; clientWidth: number }
}

async function snapshot(page: Page): Promise<Snapshot> {
  // 05e：logo 本体是共享层里的那一个，只有占位（facade）留在选歌页里；等它飞到占位上再量命中。
  await waitForLogoSettled(page)
  return page.evaluate((testIds) => {
    const boxOf = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }
    const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`)
    const right = byId('song-select-right')
    const logo = byId('song-select-logo')
    const logoBox = boxOf(logo)
    // 05e：圆按钮在共享层的 `shared-logo` 里（全站唯一的 logo），占位 `song-select-logo` 只是空盒；「命中圆按钮」改为命中共享层的圆按钮。
    const sharedButton = document.querySelector('[data-testid="shared-logo"] button.menu-logo')
    let logoCentreHitInsideFacade: boolean | null = null
    if (logo && logoBox) {
      const hit = document.elementFromPoint(logoBox.x + logoBox.w / 2, logoBox.y + logoBox.h / 2)
      logoCentreHitInsideFacade = hit && sharedButton ? sharedButton.contains(hit) : null
    }
    const rows: Record<string, { box: { x: number; y: number; w: number; h: number }; scrollWidth: number; clientWidth: number }> = {}
    for (const el of Array.from(document.querySelectorAll('[data-filter-row]'))) {
      rows[el.getAttribute('data-filter-row')!] = {
        box: boxOf(el)!,
        scrollWidth: (el as HTMLElement).scrollWidth,
        clientWidth: (el as HTMLElement).clientWidth,
      }
    }
    const members: Record<string, { row: string | null; box: { x: number; y: number; w: number; h: number }; disabled: boolean }> = {}
    for (const id of testIds) {
      const el = byId(id) as HTMLInputElement | null
      if (!el) continue
      const shown = el
      members[id] = {
        row: el.closest('[data-filter-row]')?.getAttribute('data-filter-row') ?? null,
        box: boxOf(shown)!,
        disabled: el.disabled === true,
      }
    }
    const list = byId('beatmap-sets') as HTMLElement | null
    const listBox = byId('beatmap-sets-box') as HTMLElement | null
    const se = document.scrollingElement as HTMLElement
    return {
      main: boxOf(byId('song-select')),
      toolbar: boxOf(byId('toolbar')),
      body: boxOf(document.querySelector('[data-testid="song-select"] .ss-body')),
      left: boxOf(byId('song-select-left')),
      right: boxOf(right),
      rightPadRight: right ? parseFloat(getComputedStyle(right).paddingRight) : NaN,
      controls: boxOf(byId('song-select-controls')),
      list: boxOf(listBox),
      scroller: boxOf(list),
      listScroll: list ? { scrollHeight: list.scrollHeight, clientHeight: list.clientHeight } : null,
      empty: boxOf(byId('empty-library')),
      details: boxOf(byId('details-panel')),
      footer: boxOf(byId('song-select-footer')),
      modsBtn: boxOf(byId('footer-mods')),
      randomBtn: boxOf(byId('random-button')),
      optionsBtn: boxOf(byId('footer-options')),
      logo: logoBox,
      // 134：按钮自己不接收指针，命中区是它里面随 logo 变换的 `.menu-logo-hit`（官方 `OsuLogo.cs:89`）。
      logoPointerEvents: sharedButton?.querySelector('.menu-logo-hit') ? getComputedStyle(sharedButton.querySelector('.menu-logo-hit')!).pointerEvents : '',
      logoCentreHitInsideFacade,
      rows,
      members,
      doc: { scrollHeight: se.scrollHeight, clientHeight: se.clientHeight, scrollWidth: se.scrollWidth, clientWidth: se.clientWidth },
    }
  }, Object.values(FILTER_ROWS).flat())
}

const near = (label: string, actual: number | undefined, expected: number, tol: number) =>
  expect.soft(Math.abs((actual ?? NaN) - expected), `${label}：实测 ${actual?.toFixed(3)}，期望 ${expected.toFixed(3)}（±${tol}）`).toBeLessThanOrEqual(tol)

function checkCommon(s: Snapshot, W: number, H: number, o: Official, state: string): void {
  const at = `${W}x${H} ${state}`
  // NOSCROLL
  expect.soft(s.doc.scrollHeight, `${at} NOSCROLL：文档纵向溢出 ${s.doc.scrollHeight} > ${s.doc.clientHeight}`).toBeLessThanOrEqual(s.doc.clientHeight)
  expect.soft(s.doc.scrollWidth, `${at} NOSCROLL：文档横向溢出 ${s.doc.scrollWidth} > ${s.doc.clientWidth}`).toBeLessThanOrEqual(s.doc.clientWidth)
  near(`${at} main.x`, s.main?.x, 0, POS_TOL)
  near(`${at} main.y`, s.main?.y, 0, POS_TOL)
  near(`${at} main.w`, s.main?.w, W, POS_TOL)
  near(`${at} main.h`, s.main?.h, H, POS_TOL)

  // LW
  near(`${at} LW .ss-body.x`, s.body?.x, 0, WIDTH_TOL)
  near(`${at} LW .ss-body.w`, s.body?.w, W, WIDTH_TOL)
  near(`${at} LW 左列.x`, s.left?.x, 0, WIDTH_TOL)
  near(`${at} LW 左列.w`, s.left?.w, o.left, WIDTH_TOL)
  near(`${at} LW 右列.x`, s.right?.x, W - o.right, WIDTH_TOL)
  near(`${at} LW 右列.w`, s.right?.w, o.right, WIDTH_TOL)

  // V
  const toolbarBottom = (s.toolbar?.y ?? NaN) + (s.toolbar?.h ?? NaN)
  near(`${at} V 工具栏底（40·s1）`, toolbarBottom, o.toolbar, POS_TOL)
  near(`${at} V 左列顶 = 工具栏底`, s.left?.y, toolbarBottom, POS_TOL)
  near(`${at} V/C4c 右列顶 = 工具栏底`, s.right?.y, toolbarBottom, POS_TOL)
  const footerTop = H - o.footer
  near(`${at} V 左列底 = 页脚顶`, (s.left?.y ?? NaN) + (s.left?.h ?? NaN), footerTop, POS_TOL)
  near(`${at} V 右列底 = 页脚顶`, (s.right?.y ?? NaN) + (s.right?.h ?? NaN), footerTop, POS_TOL)

  // FOOT
  near(`${at} FOOT 页脚.x`, s.footer?.x, 0, POS_TOL)
  near(`${at} FOOT 页脚.y`, s.footer?.y, footerTop, POS_TOL)
  near(`${at} FOOT 页脚.w`, s.footer?.w, W, POS_TOL)
  near(`${at} FOOT 页脚底`, (s.footer?.y ?? NaN) + (s.footer?.h ?? NaN), H, POS_TOL)
  for (const [i, b, name] of [
    [0, s.modsBtn, 'Mods（槽 0）'],
    [1, s.randomBtn, 'Random（槽 1）'],
    [2, s.optionsBtn, 'Options（槽 2）'],
  ] as const) {
    near(`${at} FOOT ${name}.x`, b?.x, o.slotX(i), POS_TOL)
    near(`${at} FOOT ${name}.y`, b?.y, H - o.slotH, POS_TOL)
    near(`${at} FOOT ${name}.w`, b?.w, o.slotW, POS_TOL)
    near(`${at} FOOT ${name}.h`, b?.h, o.slotH, POS_TOL)
  }

  // LOGO
  near(`${at} LOGO 直径`, s.logo?.w, o.logoD, POS_TOL)
  near(`${at} LOGO 中心 x`, (s.logo?.x ?? NaN) + (s.logo?.w ?? NaN) / 2, o.logoCx, POS_TOL)
  near(`${at} LOGO 中心 y`, (s.logo?.y ?? NaN) + (s.logo?.h ?? NaN) / 2, o.logoCy, POS_TOL)
  expect.soft(s.logoPointerEvents, `${at} LOGO button pointer-events`).toBe('auto')
  expect.soft(s.logoCentreHitInsideFacade, `${at} LOGO 中心点应命中圆按钮；频谱装饰不捕获输入`).toBe(true)

  // C4(b) + W
  near(`${at} C4b 筛选栏顶 − 右列顶 = 5u`, (s.controls?.y ?? NaN) - (s.right?.y ?? NaN), o.gap, POS_TOL)
  near(`${at} 右列右内边距 = 12u`, s.rightPadRight, o.edge, POS_TOL)
  const contentLeft = W - o.right
  const contentRight = W - o.edge
  const rowKeys = Object.keys(FILTER_ROWS).sort()
  expect.soft(Object.keys(s.rows).sort(), `${at} W：筛选栏应恰好有 3 行（1、1b、2）`).toEqual(rowKeys)
  for (const key of rowKeys) {
    const row = s.rows[key]
    if (!row) continue
    expect.soft(row.scrollWidth, `${at} W：第 ${key} 行溢出（scrollWidth ${row.scrollWidth} > clientWidth ${row.clientWidth}）`).toBeLessThanOrEqual(row.clientWidth)
    for (const id of FILTER_ROWS[key]!) {
      const m = s.members[id]
      expect.soft(m, `${at} W：找不到控件 ${id}`).toBeDefined()
      if (!m) continue
      expect.soft(m.row, `${at} W：${id} 应在第 ${key} 行`).toBe(key)
      expect.soft(m.box.y, `${at} W：${id} 顶超出第 ${key} 行`).toBeGreaterThanOrEqual(row.box.y - POS_TOL)
      expect.soft(m.box.y + m.box.h, `${at} W：${id} 底超出第 ${key} 行`).toBeLessThanOrEqual(row.box.y + row.box.h + POS_TOL)
      expect.soft(m.box.x, `${at} W：${id} 左缘越出右列内容盒`).toBeGreaterThanOrEqual(contentLeft - POS_TOL)
      expect.soft(m.box.x + m.box.w, `${at} W：${id} 右缘越出右列内容盒（${(m.box.x + m.box.w).toFixed(2)} > ${contentRight.toFixed(2)}）`).toBeLessThanOrEqual(contentRight + POS_TOL)
    }
  }
  for (let i = 1; i < rowKeys.length; i++) {
    const a = s.rows[rowKeys[i - 1]!]
    const b = s.rows[rowKeys[i]!]
    if (a && b) expect.soft(a.box.y + a.box.h, `${at} W：第 ${rowKeys[i - 1]} 行与第 ${rowKeys[i]} 行重叠`).toBeLessThanOrEqual(b.box.y + POS_TOL)
  }
}

function checkLibrary(s: Snapshot, W: number, H: number, o: Official, state: string): void {
  const at = `${W}x${H} ${state}`
  // C4(a) + V 列表底
  near(`${at} C4a 列表顶 − 筛选栏底 = 5u（结构类比）`, (s.list?.y ?? NaN) - ((s.controls?.y ?? NaN) + (s.controls?.h ?? NaN)), o.gap, POS_TOL)
  near(`${at} V 列表底 = H − 55u`, (s.list?.y ?? NaN) + (s.list?.h ?? NaN), H - o.footer - o.gap, POS_TOL)
  near(`${at} 列表左缘 = 右列左缘`, s.list?.x, W - o.right, POS_TOL)
  near(`${at} 列表右缘 = W − 12u`, (s.list?.x ?? NaN) + (s.list?.w ?? NaN), W - o.edge, POS_TOL)
  // BLEED（136）：滚动元素 = 轮播盒上伸到选歌页顶、下伸到屏幕底，左右与轮播盒相同。
  near(`${at} BLEED 滚动元素顶 = 工具栏底`, s.scroller?.y, o.toolbar, POS_TOL)
  near(`${at} BLEED 滚动元素底 = H`, (s.scroller?.y ?? NaN) + (s.scroller?.h ?? NaN), H, POS_TOL)
  near(`${at} BLEED 滚动元素左右 = 轮播盒左右`, s.scroller?.x, s.list?.x ?? NaN, POS_TOL)
  near(`${at} BLEED 滚动元素宽 = 轮播盒宽`, s.scroller?.w, s.list?.w ?? NaN, POS_TOL)
  for (const id of Object.values(FILTER_ROWS).flat()) {
    expect.soft(s.members[id]?.disabled, `${at}：有曲库时 ${id} 应可用`).toBe(false)
  }
  // DETAILS
  near(`${at} DETAILS x = 12u`, s.details?.x, o.edge, POS_TOL)
  near(`${at} DETAILS 宽 = 左列 − 12u`, s.details?.w, o.left - o.edge, POS_TOL)
  near(`${at} DETAILS 顶 = 工具栏底 + 5u`, s.details?.y, o.toolbar + o.gap, POS_TOL)
}

interface TailSnapshot {
  scrollportTop: number
  /** 136：轮播盒（占位盒）底 */
  boxBottom: number
  clientHeight: number
  scrollTop: number
  scrollHeight: number
  lastRow: Box | null
  lastRowButtons: Array<{ id: string; box: Box }>
}

/** 把列表滚到底（直接写 scrollTop，等两帧让虚拟列表按 scroll 事件重排），再量最后一行。 */
async function scrollListToBottom(page: Page): Promise<TailSnapshot> {
  await page.getByTestId('beatmap-sets').evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  return page.getByTestId('beatmap-sets').evaluate((el) => {
    const boxOf = (e: Element) => {
      const r = e.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }
    const rows = el.querySelectorAll('[data-panel-kind]') // 43o：集合面板、难度面板、分组标题都算「面板」
    const last = rows.length > 0 ? rows[rows.length - 1]! : null
    const lr = el.getBoundingClientRect()
    return {
      scrollportTop: lr.y + el.clientTop,
      boxBottom: document.querySelector('[data-testid="beatmap-sets-box"]')!.getBoundingClientRect().bottom,
      clientHeight: el.clientHeight,
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      lastRow: last ? boxOf(last) : null,
      lastRowButtons: last
        ? Array.from(last.querySelectorAll('button')).map((b) => ({ id: b.getAttribute('data-testid') ?? b.className, box: boxOf(b) }))
        : [],
    }
  })
}

/** 矩形到圆心的最近距离（圆心在矩形内时为 0）。 */
function rectToPointDistance(b: Box, cx: number, cy: number): number {
  const dx = Math.max(b.x - cx, 0, cx - (b.x + b.w))
  const dy = Math.max(b.y - cy, 0, cy - (b.y + b.h))
  return Math.hypot(dx, dy)
}

const TAIL_TOL = 1 // 行高 / 留白是小数 px，而滚动偏移可能被取整；实测残差打在日志里

function checkTail(t: TailSnapshot, W: number, H: number, o: Official, contentUnits: number): void {
  const at = `${W}x${H} TAIL`
  expect.soft(t.scrollHeight, `${at}(a) 列表内容应溢出滚动口（scrollHeight ${t.scrollHeight} vs clientHeight ${t.clientHeight}）`).toBeGreaterThan(t.clientHeight)
  expect.soft(t.scrollTop, `${at}(a) 应已滚到底（scrollTop ${t.scrollTop}，最大 ${t.scrollHeight - t.clientHeight}）`).toBeGreaterThanOrEqual(t.scrollHeight - t.clientHeight - 1)
  expect.soft(t.lastRow, `${at}：找不到最后一行`).not.toBeNull()
  if (!t.lastRow) return
  const rowBottom = t.lastRow.y + t.lastRow.h
  // 43g：首部留白 = 居中线 + BleedTop（136u）；136 起滚动元素带出血、底 = 屏幕底，居中线 = 滚动口高 − vhh；行高 72u（见文件头 TAIL）。
  const head = t.clientHeight - o.vhhPx + 136 * o.u
  near(`${at}(b) 最后一个面板的内容坐标底 = 首部留白 + ${contentUnits}u`, rowBottom - t.scrollportTop + t.scrollTop, head + contentUnits * o.u, TAIL_TOL)
  near(`${at}(c) 最后一行底 = 轮播盒底 − vhh（vhh = ${o.vhhPx.toFixed(3)} px）`, rowBottom, t.boxBottom - o.vhhPx, TAIL_TOL)
  const r = o.logoD / 2
  for (const [name, box] of [['行', t.lastRow] as const, ...t.lastRowButtons.map((b) => [`按钮 ${b.id}`, b.box] as const)]) {
    const d = rectToPointDistance(box, o.logoCx, o.logoCy)
    expect.soft(d, `${at}(d) 最后一行的${name}到 logo 圆心最近 ${d.toFixed(2)} px，应大于半径 ${r.toFixed(2)} px`).toBeGreaterThan(r)
  }
}

function setOsz(setId: number, title: string): { name: string; mimeType: string; buffer: Buffer } {
  const osuText = buildMenuTestOsu({ setId, version: `43c-${setId}`, title, previewTimeMs: 500, lastObjectTimeMs: 4000 })
  return { name: `43c-${setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'fixture.osu': osuText }, toneWav(2)) }
}

const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
  { width: 2560, height: 1080 },
  { width: 1024, height: 768 },
] as const

for (const viewport of VIEWPORTS) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport })

    test('官方三列 + 页脚骨架：列宽、纵向铺满、筛选栏固定行、logo 与页脚槽、文档不滚动（空库 / 1 份 / 12 份）', async ({ page }) => {
      test.setTimeout(120_000)
      const errors = collectPageErrors(page)
      const W = viewport.width
      const H = viewport.height
      const o = official(W, H)
      await gotoSongSelect(page)

      // ── 空库 ────────────────────────────────────────────────────────────────
      await expect(page.getByTestId('empty-library')).toBeVisible()
      await expect(page.getByTestId('song-select-controls')).toBeVisible()
      for (const id of Object.values(FILTER_ROWS).flat()) await expect(page.getByTestId(id), `空库：${id} 应禁用`).toBeDisabled()
      const empty = await snapshot(page)
      console.log(`[43c] ${W}x${H} empty ${JSON.stringify(empty)}`)
      checkCommon(empty, W, H, o, '空库')
      expect.soft(empty.details, `${W}x${H} 空库：不应有详情面板`).toBeNull()
      expect.soft(empty.list, `${W}x${H} 空库：不应有列表`).toBeNull()
      expect.soft(empty.empty?.x ?? NaN, `${W}x${H} 空库：提示应在右列内`).toBeGreaterThanOrEqual(W - o.right - POS_TOL)
      expect.soft((empty.empty?.x ?? NaN) + (empty.empty?.w ?? NaN), `${W}x${H} 空库：提示右缘应在右列内容盒内`).toBeLessThanOrEqual(W - o.edge + POS_TOL)
      near(`${W}x${H} 空库：提示顶 − 筛选栏底 = 5u`, (empty.empty?.y ?? NaN) - ((empty.controls?.y ?? NaN) + (empty.controls?.h ?? NaN)), o.gap, POS_TOL)

      // ── 1 份谱面集 ──────────────────────────────────────────────────────────
      await page.getByTestId('osz-file-input').setInputFiles([setOsz(843001, '43c columns fixture 01')])
      await expect(page.getByTestId('beatmap-set')).toHaveCount(1, { timeout: 30_000 })
      await expect(page.getByTestId('details-panel')).toBeVisible()
      const one = await snapshot(page)
      console.log(`[43c] ${W}x${H} one ${JSON.stringify(one)}`)
      checkCommon(one, W, H, o, '1 份')
      checkLibrary(one, W, H, o, '1 份')

      // ── 12 份谱面集（列表在自己内部滚动，文档仍不滚动） ──────────────────────────────
      const more = Array.from({ length: 11 }, (_, i) => setOsz(843002 + i, `43c columns fixture ${String(i + 2).padStart(2, '0')}`))
      await page.getByTestId('osz-file-input').setInputFiles(more)
      await expect(page.getByTestId('beatmap-set')).toHaveCount(12, { timeout: 60_000 })
      const twelve = await snapshot(page)
      console.log(`[43c] ${W}x${H} twelve ${JSON.stringify(twelve)}`)
      checkCommon(twelve, W, H, o, '12 份')
      checkLibrary(twelve, W, H, o, '12 份')
      near(`${W}x${H} C4d 1 份与 12 份列表顶相同`, twelve.list?.y, one.list?.y ?? NaN, POS_TOL)

      // ── TAIL：滚到底（溢出落在列表自己身上——文档不滚动已由上面的 NOSCROLL 验） ──────────────────
      // 43o：12 个集合面板 + 选中集合展开的 1 个难度面板（45u）+ 分组标题（默认不分组 ⇒ 0 个）；43n：再加面板间距。
      // 43n：加上官方面板间距（`GetSpacingBetweenPanels`，独立实现在 helpers/songSelectSpacing43n.ts）；展开的是哪一个集合，滚动之前从挂载的面板里读
      // （标题 `43c columns fixture NN`，NN 即它在按标题排序的表里的位置）。
      const expandedTitle = await page.locator('[data-testid="beatmap-set"][aria-expanded="true"] [data-testid="set-title"]').first().textContent()
      const expandedIndex = Number(/fixture (\d+)/.exec(expandedTitle ?? '')?.[1] ?? Number.NaN) - 1
      const gapUnits = officialGapSumUnits(setsWithOneExpanded(12, expandedIndex, 1), true)
      const contentUnits = 12 * 72 + 45 + (await page.getByTestId('group-header').count()) * 54 + gapUnits
      const tail = await scrollListToBottom(page)
      console.log(`[43c] ${W}x${H} tail ${JSON.stringify(tail)} contentUnits=${contentUnits} vhhPx=${o.vhhPx}`)
      checkTail(tail, W, H, o, contentUnits)
      const afterScroll = await snapshot(page)
      checkCommon(afterScroll, W, H, o, '12 份滚到底')

      expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    })
  })
}
