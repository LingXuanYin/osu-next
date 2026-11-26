// 43g：选歌页列表 → 官方轮播的滚动几何（首尾留白、选中居中、离中心横向偏移）+ D74（行随 u 缩放）+ D77（首行不再压在通知卡下）。
//
// 期望值全部由本文件**独立**按官方逐步重算（不 import 产品的 `songSelectLayout.ts`），出处（`../ppy-osu-ref/osu` @ pinned-b11b274d）：
//   u、s1      两层缩放链，同 `tests/43c-songselect-columns.spec.ts` 文件头（`OsuGame.cs:940,942,1108,183,1722`）
//   vhh        `Graphics/Carousel/Carousel.cs:963` (轮播盒高 + BleedBottom + BleedTop)/2；轮播盒高 = (DH − 50) − (131 + 5) − 5
//              （`Screens/Select/SongSelect.cs:188,269-270`），BleedTop = 136、BleedBottom = 55（`:276-277`）
//   居中线     `Carousel.cs:1017` ScrollTo(选中项中心 − vhh + BleedTop) ⇒ 选中项中心落在可见区 [轮播顶 − BleedTop, 轮播底 + BleedBottom]
//              的正中，即轮播底 + BleedBottom − vhh。本仓的轮播盒 = 占位盒 `beatmap-sets-box`（底 = 官方轮播底，43c V 组），所以：
//              居中线 y = 轮播盒底 + 55u − vhh（= 官方屏幕 y = H − vhh）
//   出血       136 起滚动元素 `beatmap-sets` 带出血（`SongSelect.cs:276-277`）：顶 = 选歌页顶、底 = 屏幕底，即轮播盒上下各伸出 BleedTop / BleedBottom。
//              内容坐标、虚拟化、横向偏移的夹取按滚动元素（`top` / `bottom`）；居中线、滚到底的落点按轮播盒（`boxTop` / `boxBottom`）
//   首部       `Carousel.cs:858` 首项 y = vhh ⇒ 滚到顶时首项顶 = 居中线 + BleedTop（136u）
//   尾部       `Carousel.cs:897` 末项后留 vhh ⇒ 滚到底时末项底 = 轮播盒底 − vhh（43c TAIL(c) 同一条）；滚动元素多出下出血，尾部留白 = vhh + 55u
//   夹取       本仓自定：居中线夹到 [行高/2, 滚动口 − 行高/2]，尾部留白夹到 [0, 滚动口 − 行高]（`songSelectLayout.ts` `carouselGeometry`）。
//              本文件各视口下夹取不生效。
//   横向偏移   `Carousel.cs:1028-1034,1044-1050` offsetX = (3 − √max(0, 9 − d²))·vhh，d = |行中心 − 居中线| / vhh
//   行高       `Screens/Select/PanelBeatmapStandalone.cs:32` 45 × 1.6 = 72 单位；字号 标题 18（`:128` Heading2）、副行 14（Caption1）、
//              `Graphics/OsuFont.cs:41,51`
//   动画       framework `ScrollContainer.cs:110,474,555`：Current = Lerp(Target, Current, e^(−0.01·elapsed))；
//              立即（筛选完成，`Carousel.cs:418`）= 一步到位
//
// 43o 改动（原因码 C6、C1、C2，见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3；leader 裁定 Q6）：
//   轮播改成官方的「集合面板（72u）+ 展开集合的难度面板（45u）+ 分组标题（54u）」后，默认结构（按标题、不分组）的行高不再统一。本文件量的是**统一行高 72u** 下的
//   滚动几何、虚拟化挂载算式、首尾留白与夹取——那是排序为「按星级」时每个难度单独成行（官方 `ShouldGroupBeatmapsTogether` 为假，`BeatmapCarouselFilterGrouping.cs:154-167`）的结构。
//   所以除 D77 外，每个用例在导入后用 `useFlatCarousel` 切到「按星级排序」（`helpers/songSelect43o.ts`，这是 `useFlatCarousel` 唯一有理由用的地方：
//   统一行高几何本身就是被测对象，不是借它当「每难度一行」的便利）。夹具每个集合单难度、星级相同，同星级按标题排序，行序 = 标题序，原有的「第 n 行」下标不变。
//   变高几何（45u / 54u / 72u 混排的首尾留白、居中、回落、虚拟化）由 `43o-songselect-set-panels-group-folding.spec.ts` 的 N7、N8、N11b、N11c 守。
//   D77 用例不量行高，只看「选中难度的开始入口（= 选中难度面板的文字区，测试钩子 `start-difficulty`）不在通知卡内」，留在默认结构：单集合自动选中并展开，难度面板就是那一行（标题在集合面板上，所以按唯一的难度面板取，不再按曲名筛）。
//
// 43n 改动（面板间距与选中态位移，见 `.scratch/rebuild/issues/43n-songselect-panel-selection-motion.md` 第 2、1 条）：
//   相邻两行不再等距：官方 `BeatmapCarousel.GetSpacingBetweenPanels`（`BeatmapCarousel.cs:66-93`，SPACING = 3）——本文件的结构是按星级排序（难度各自成面板，不按集合聚在一起），
//   上或下是当前选中行 ⇒ 2 × SPACING（+6u），其余 ⇒ −SPACING（−3u，重叠 3u）。行距 = 行高 + 间距，内容坐标、滚动目标、虚拟化范围、尾部留白都读这一份几何；
//   本文件在下面 `pitchUnits` / `topUnits` 里独立写出这一条，不 import 产品。
//   横向位置 = 弧形偏移 + 状态位移（`Panel.updateXOffset`，`Panel.cs:320-336`）：单独难度面板 PanelXOffset 20 + CORNER_RADIUS 10，未选中再加 2 × 25，不是键盘选中项再加 25 ⇒
//   选中行（点击后也是键盘选中项）30u，其余 105u。43g 原先用 `margin-left` 让出偏移，现在整块平移（`translate` 属性，400 ms OutQuint），所以量到的 `box.x` 是两者之和，
//   且状态位移有过渡——`settle` 同时等行上的 `translate` 过渡走完。
//
// 公差（都是算式）：
//   LAYOUT = 1/64 px —— Chromium 的 LayoutUnit；几何里每一段高度量化到它（产品与浏览器各量化一次时取 2·LAYOUT）。
//   SCROLL = 实测滚动偏移的取整误差：滚动位置以整数 device px 保存时 ≤ 0.5（DPR 1），保存小数时为 0；用本次运行读到的
//            scrollTop 是否为整数来选（`scrollRounding()`），不预设。
//   FONT   = 0.001 px —— computed font-size 的序列化精度（Chromium 保留到 1e-4 级）。
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuBackgroundOsk, buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { filterDebounced } from './helpers/songSelect43m'
import { useFlatCarousel } from './helpers/songSelect43o'
import { importSkinFileInSettingsNoSwitch } from './helpers/skinImport'

const LAYOUT = 1 / 64
const FONT = 0.001
/** `src/shell/notifications.ts` `DEFAULT_AUTO_DISMISS_MS`：通知卡 12 s 后自动消失；点击超时取它的一半以下，
 *  点得到就说明不是等卡片自己消失才点到的。 */
const TOAST_AUTO_DISMISS_MS = 12_000
const CLICK_WITHIN_MS = TOAST_AUTO_DISMISS_MS / 2 - 1_000
/** 动画衰减率只用剩余距离 ≥ 这个值的样本（越近取整误差占比越大，见那条断言的公差式）。 */
const MIN_DECAY_SAMPLE_PX = 20

interface Official {
  u: number
  vhh: number
  rowH: number
  bleedTop: number
  bleedBottom: number
}

function official(W: number, H: number): Official {
  const s1 = Math.min(W / 1024, H / 768)
  const childW = W / s1
  const childH = H / s1 - 40
  const s2 = Math.min(childW / 1024, childH / 768)
  const u = s1 * s2
  const drawH = childH / s2
  const carouselBoxU = drawH - 50 - (131 + 5) - 5
  const vhhU = (carouselBoxU + (50 + 5) + (131 + 5)) / 2
  return { u, vhh: vhhU * u, rowH: 72 * u, bleedTop: 136 * u, bleedBottom: 55 * u }
}

const offsetX = (d: number, vhh: number) => (3 - Math.sqrt(Math.max(0, 9 - d * d))) * vhh

/** 官方 `BeatmapCarousel.SPACING`（`BeatmapCarousel.cs:53`）。 */
const SPACING = 3
/** 第 `i` 行与第 `i + 1` 行的行距（单位）= 行高 72 + 间距；`selected` 是选中行的下标（0 起）。 */
const pitchUnits = (selected: number, i: number) => 72 + (i === selected || i + 1 === selected ? 2 * SPACING : -SPACING)
/** 第 `index` 行的顶，相对第 0 行的顶（单位）。 */
function topUnits(selected: number, index: number): number {
  let y = 0
  for (let i = 0; i < index; i++) y += pitchUnits(selected, i)
  return y
}
/** 状态位移（单位，见文件头 43n 段）：选中行（也是键盘选中项）30，其余 105。 */
const stateXUnits = (active: boolean) => (active ? 30 : 105)
/** 内容坐标里每个量化项的取整累计公差：每一项的高与间距各量化一次（≤ 1/128 px），`index` 项累计 ≤ index/64。 */
const accumTol = (index: number) => (index + 3) * LAYOUT

interface Box {
  x: number
  y: number
  w: number
  h: number
}

interface RowSnap {
  title: string
  active: boolean
  box: Box
  /** 难度面板的文字区（`.ss-row-text`）：没选中时点它 = 选中，选中时点它 = 开始（293，钩子 `start-difficulty` 只在选中行上）。 */
  text: Box
  titleFont: number
  subFont: number
}

interface ListSnap {
  /** 滚动元素（带出血）的顶：内容坐标的原点 */
  top: number
  /** 滚动元素底（小数 px）= 边框盒底 − 下边框（`clientHeight` 是取整的整数，不用它算居中线） */
  bottom: number
  /** 轮播盒（占位盒 `beatmap-sets-box`，= 滚动元素减去出血）的顶与底 */
  boxTop: number
  boxBottom: number
  left: number
  clientHeight: number
  clientWidth: number
  scrollTop: number
  scrollHeight: number
  leading: number
  tail: number
  rows: RowSnap[]
}

async function snap(page: Page): Promise<ListSnap> {
  return page.getByTestId('beatmap-sets').evaluate((el) => {
    const box = (e: Element | null) => {
      const r = (e ?? el).getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }
    const font = (e: Element | null) => (e ? parseFloat(getComputedStyle(e).fontSize) : NaN)
    const r = el.getBoundingClientRect()
    const b = document.querySelector('[data-testid="beatmap-sets-box"]')!.getBoundingClientRect()
    return {
      top: r.y + el.clientTop,
      bottom: r.bottom - parseFloat(getComputedStyle(el).borderBottomWidth),
      boxTop: b.top,
      boxBottom: b.bottom,
      left: r.x + el.clientLeft,
      clientHeight: el.clientHeight,
      clientWidth: el.clientWidth,
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      leading: (el.firstElementChild as HTMLElement | null)?.getBoundingClientRect().height ?? NaN,
      tail: el.querySelector('[data-testid="beatmap-list-tail"]')?.getBoundingClientRect().height ?? NaN,
      rows: [...el.querySelectorAll('[data-testid="beatmap-row"]')].map((row) => ({
        title: row.querySelector('.ss-row-title')?.textContent ?? '',
        active: row.classList.contains('active'),
        box: box(row),
        text: box(row.querySelector('.ss-row-text')),
        titleFont: font(row.querySelector('.ss-row-title')),
        subFont: font(row.querySelector('.ss-row-sub')),
      })),
    }
  })
}

/** 等列表滚动停下：连续 8 帧 scrollTop 不变（居中动画按帧逼近，取整后最多连续 4–5 帧读到同一个整数再跳一格）。 */
async function settle(page: Page): Promise<void> {
  await page.getByTestId('beatmap-sets').evaluate(
    (el) =>
      new Promise<void>((resolve) => {
        let last = el.scrollTop
        let still = 0
        const step = () => {
          if (el.scrollTop === last) still++
          else {
            still = 0
            last = el.scrollTop
          }
          if (still >= 8) resolve()
          else requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
  )
  // 43n：行的状态位移是 400 ms OutQuint 的 `translate` 过渡，滚动停下时可能还在走；量 `box.x` 之前等它走完。
  await page.getByTestId('beatmap-sets').evaluate(async (el) => {
    const running = el.getAnimations({ subtree: true }).filter((a) => a instanceof CSSTransition && a.transitionProperty === 'translate')
    await Promise.allSettled(running.map((a) => a.finished))
  })
}

/** 本次运行滚动偏移的取整误差（见文件头 SCROLL）：任取一次非整数目标的落点，读回是整数 ⇒ 0.5，否则 0。 */
function scrollRounding(s: ListSnap): number {
  return Number.isInteger(s.scrollTop) ? 0.5 : 0
}

const centreLine = (s: ListSnap, o: Official) => s.boxBottom + o.bleedBottom - o.vhh
const centreOf = (b: Box) => b.y + b.h / 2
const rowByTitle = (s: ListSnap, title: string) => s.rows.find((r) => r.title.endsWith(title))

function fixtureTitle(n: number): string {
  return `43g fixture ${String(n).padStart(2, '0')}`
}

function fixtures(count: number, from = 1): Array<{ name: string; mimeType: string; buffer: Buffer }> {
  return Array.from({ length: count }, (_, i) => {
    const n = from + i
    const osu = buildMenuTestOsu({ setId: 843900 + n, version: `43g-${n}`, title: fixtureTitle(n), previewTimeMs: 0, lastObjectTimeMs: 1500 })
    return { name: `43g-${n}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'fixture.osu': osu }, toneWav(2)) }
  })
}

async function importLibrary(page: Page, count: number): Promise<void> {
  await gotoSongSelect(page)
  await expect(page.getByTestId('empty-library')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles(fixtures(count))
  // 43o（C6，leader 裁定 Q6）：本文件量的是**统一行高**（72u）下的滚动几何、虚拟化算式与首尾留白，那是「按星级排序」时每个难度单独成行（R1）的结构；
  // 默认结构（按标题、不分组）里集合内有 45u 的难度面板、还有集合面板，统一行高的几何在那上面不成立（变高几何由 43o 的 N7、N8 守）。
  // 所以本文件全程在「按星级排序」下跑——切换发生在导入之后（此时筛选控件才可用），且每个用例各自切一次（选歌页重挂载后排序回默认）。
  await useFlatCarousel(page)
  // 导入是串行的：搜到最后一份就说明前面都处理完了。
  await page.getByTestId('search-input').fill(fixtureTitle(count))
  // 120 / B-08：筛选防抖 250 ms，导入早期库里恰好只有一行时「1 行」会先成立；按标题认准是最后一份。
  await expect(page.getByTestId('beatmap-row').filter({ hasText: fixtureTitle(count) })).toHaveCount(1, { timeout: 60_000 })
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)
  await clearSearchAndWait(page)
}

/**
 * 清空搜索、等全量列表真的换上来。120 / B-08：搜索文字防抖 250 ms 才生效（官方 `SongSelect.cs:870-885`），清空的那一刻列表还是上一次的单行结果，
 * 「第一行可见」立刻成立；随后整表重挂、新面板带着阻尼余量入场。不等它就往下量，会把这次重挂的余量量进几何（远端 270@1024 读到行高 68.25003）。
 */
async function clearSearchAndWait(page: Page): Promise<void> {
  await page.getByTestId('search-input').fill('')
  await expect.poll(() => page.getByTestId('beatmap-row').count()).toBeGreaterThan(1)
}

/** 虚拟列表只挂载可见行：目标行没挂载时，用滚轮朝它的方向滚（真实用户滚动），直到它挂载出来。 */
async function revealByTitle(page: Page, n: number): Promise<void> {
  const row = page.getByTestId('beatmap-row').filter({ hasText: fixtureTitle(n) })
  for (let i = 0; i < 40 && (await row.count()) === 0; i++) {
    const mounted = (await page.getByTestId('beatmap-row').locator('.ss-row-title').allTextContents()).map((t) => Number(t.slice(-2)))
    await wheelList(page, n < Math.min(...mounted) ? -200 : 200)
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  }
}

async function selectByTitle(page: Page, n: number): Promise<void> {
  await revealByTitle(page, n)
  await clickUnlessSelected(page.getByTestId('beatmap-row').filter({ hasText: fixtureTitle(n) }).locator('.ss-row-title')) // 43m-a：已经是选中行时不再点（点它 = 开局）
  await expect(page.getByTestId('beatmap-row').filter({ hasText: fixtureTitle(n) })).toHaveClass(/active/)
  await settle(page)
}

/** 每个渲染帧一条读数：`t` = 这一帧的 rAF 时间戳（产品的居中动画用同一个 `now` 步进），`y` = 这一帧画完之后（排版之后、绘制之前）的 `scrollTop`，
 *  `asc` = 挂载的前两行标题是否升序（排序方向到点换上之后翻转；少于两行为 null）。 */
interface FrameSample {
  t: number
  y: number
  asc: boolean | null
}

/**
 * 逐帧采样列表的滚动位置。读法同 `helpers/motion118.ts` 的 `afterFrame`：rAF 回调里改一个看不见的探针元素的宽，`ResizeObserver` 的回调在同一帧排版之后、绘制之前跑，
 * 读到的就是这一帧要画的值，时刻仍记这一帧的 rAF 时间戳。不在 rAF 回调里直接读：采样循环登记在产品的动画回调之前，读到的是上一帧写的值（晚一帧）；
 * 也不用滚动事件的 `timeStamp`：它是事件派发时刻，比写入晚一帧，且帧间隔不均时两端的偏差不会在差值里消掉（本文件原先的 k 公差里要为它留 25% 抖动）。
 */
async function startFrameSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    type Sample = { t: number; y: number; asc: boolean | null }
    const w = window as unknown as { __ow43gFrames?: { stop: boolean; samples: Sample[] } }
    if (w.__ow43gFrames) w.__ow43gFrames.stop = true
    const state = { stop: false, samples: [] as Sample[] }
    w.__ow43gFrames = state
    const list = document.querySelector<HTMLElement>('[data-testid="beatmap-sets"]')!
    const probe = document.createElement('div')
    probe.setAttribute('aria-hidden', 'true')
    probe.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none'
    document.body.append(probe)
    let pendingT: number | null = null
    let flip = false
    const observer = new ResizeObserver(() => {
      if (pendingT === null) return
      const t = pendingT
      pendingT = null
      const titles = [...list.querySelectorAll('[data-testid="beatmap-row"] .ss-row-title')].slice(0, 2).map((e) => e.textContent ?? '')
      state.samples.push({ t, y: list.scrollTop, asc: titles.length < 2 ? null : titles[0]! < titles[1]! })
    })
    observer.observe(probe)
    const frame = (now: number): void => {
      if (state.stop) {
        observer.disconnect()
        probe.remove()
        return
      }
      pendingT = now
      flip = !flip
      probe.style.width = flip ? '2px' : '1px'
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
}

async function stopFrameSampler(page: Page): Promise<FrameSample[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __ow43gFrames: { stop: boolean; samples: Array<{ t: number; y: number; asc: boolean | null }> } }
    w.__ow43gFrames.stop = true
    return w.__ow43gFrames.samples.slice()
  })
}

async function wheelList(page: Page, dy: number): Promise<void> {
  const b = await page.getByTestId('beatmap-sets-box').boundingBox() // 136：轮播盒的中心（列表露在外面的那块；带出血的滚动元素上下压在筛选栏与页脚下面）
  if (!b) throw new Error('列表不可见')
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.wheel(0, dy)
}

function near(what: string, actual: number | undefined, expected: number, tol: number): void {
  expect.soft(actual, `${what}：实测 ${actual}，期望 ${expected.toFixed(4)} ± ${tol.toFixed(4)}`).toBeGreaterThanOrEqual(expected - tol)
  expect.soft(actual, `${what}：实测 ${actual}，期望 ${expected.toFixed(4)} ± ${tol.toFixed(4)}`).toBeLessThanOrEqual(expected + tol)
}

const intersectArea = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

const GEOMETRY_VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
] as const

for (const viewport of GEOMETRY_VIEWPORTS) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport })

    test('几何：行高与字号随 u（D74）、选中行中心落在居中线、滚到顶时首行落点、滚到底时末行落点、离中心的横向偏移', async ({ page }) => {
      test.setTimeout(150_000)
      const errors = collectPageErrors(page)
      const W = viewport.width
      const H = viewport.height
      const o = official(W, H)
      const N = 12
      await importLibrary(page, N)

      // ── 选中中间一行（第 6 行），等居中动画停下 ──────────────────────────────────
      await selectByTitle(page, 6)
      const mid = await snap(page)
      console.log(`[43g] ${W}x${H} mid ${JSON.stringify({ ...mid, rows: mid.rows.map((r) => ({ t: r.title.slice(-2), a: r.active, y: r.box.y, x: r.box.x, h: r.box.h })) })}`)
      const SCROLL = scrollRounding(mid)
      const c = centreLine(mid, o)

      // D74：统一行高 = 72u（产品量化到 1/64 px），所有挂载行相同，内容坐标 = 首部 + index × 行高。
      const rowH = mid.rows[0]!.box.h
      const SEL = 5 // 选中的是第 6 行（下标 5）
      near(`${W}x${H} D74 行高 = 72u`, rowH, o.rowH, LAYOUT / 2)
      for (const r of mid.rows) near(`${W}x${H} D74 ${r.title.slice(-2)} 行高相同`, r.box.h, rowH, 0)
      for (let i = 1; i < mid.rows.length; i++) {
        const above = Number(mid.rows[i - 1]!.title.slice(-2)) - 1
        near(`${W}x${H} 相邻行顶差（第 ${above + 1} → ${above + 2} 行）= 行高 + 间距`, mid.rows[i]!.box.y - mid.rows[i - 1]!.box.y, pitchUnits(SEL, above) * o.u, LAYOUT)
      }
      const head = c - mid.top + o.bleedTop
      for (const r of mid.rows) {
        const index = Number(r.title.slice(-2)) - 1
        near(`${W}x${H} ${r.title.slice(-2)} 内容坐标 = 首部 + 前面各行行距之和`, r.box.y - mid.top + mid.scrollTop, head + topUnits(SEL, index) * o.u, SCROLL + accumTol(index))
      }
      for (const r of mid.rows) {
        near(`${W}x${H} D74 标题字号 = 18u`, r.titleFont, 18 * o.u, FONT)
        near(`${W}x${H} D74 副行字号 = 14u`, r.subFont, 14 * o.u, FONT)
      }

      // 居中：选中行中心 = 居中线（量出的滚动口底 + 55u − vhh），且与官方屏幕 y（H − vhh）只差 1 px 边框。
      const active = mid.rows.find((r) => r.active)
      expect(active?.title, '第 6 行应为选中行').toContain(fixtureTitle(6))
      near(`${W}x${H} 选中行中心 = 居中线`, centreOf(active!.box), c, SCROLL + 2 * LAYOUT)
      near(`${W}x${H} 选中行中心 ≈ 官方屏幕 y = H − vhh（1 px 边框）`, centreOf(active!.box), H - o.vhh, 1 + SCROLL + 2 * LAYOUT)

      // 横向位置：每一行按它此刻的中心到居中线的距离，offsetX 公式预测弧形偏移，再加上状态位移（选中行 30u、其余 105u）。完全在滚动口外的行（虚拟化 overscan，
      // 看不见）按本仓自定规则取「滚动口边缘外半行」处的值（`songSelectLayout.ts` `carouselPanelXOffset` 注释）。
      let curved = 0
      for (const r of mid.rows) {
        const yc = centreOf(r.box)
        const visible = r.box.y < mid.bottom && r.box.y + r.box.h > mid.top
        const ycClamped = Math.max(mid.top - r.box.h / 2, Math.min(yc, mid.bottom + r.box.h / 2))
        const d = Math.abs(ycClamped - c) / o.vhh
        const predicted = offsetX(d, o.vhh)
        if (visible && predicted > 1) curved++
        near(`${W}x${H} 横向位置 ${r.title.slice(-2)}（${visible ? '可见' : '滚动口外'}，d = ${d.toFixed(3)}，${r.active ? '选中' : '未选中'}）`, r.box.x - mid.left, predicted + stateXUnits(r.active) * o.u, 2 * LAYOUT)
      }
      expect(curved, '至少 4 个可见行有弧形偏移（> 1 px），否则偏移断言没有判别力').toBeGreaterThanOrEqual(4)

      // ── 滚到顶（滚轮 = 用户滚动）：首行顶 = 居中线 + BleedTop ──────────────────────────
      await wheelList(page, -100_000)
      await expect.poll(async () => (await snap(page)).scrollTop).toBe(0)
      await settle(page)
      const top = await snap(page)
      const first = rowByTitle(top, fixtureTitle(1))
      expect(first, '滚到顶时第 1 行应已挂载').toBeDefined()
      near(`${W}x${H} 滚到顶：首行顶 = 居中线 + 136u`, first!.box.y, centreLine(top, o) + o.bleedTop, 3 * LAYOUT)
      near(`${W}x${H} 滚到顶：首行顶 ≈ 官方屏幕 y = H − vhh + 136u（1 px 边框）`, first!.box.y, H - o.vhh + o.bleedTop, 1 + 3 * LAYOUT)

      // ── 选中末行：居中；再滚到底：末行底 = 轮播盒底 − vhh（43c TAIL(c) 不回退） ─────────────────
      await selectByTitle(page, N)
      const lastSel = await snap(page)
      const lastRow = rowByTitle(lastSel, fixtureTitle(N))
      near(`${W}x${H} 末行选中：中心 = 居中线`, centreOf(lastRow!.box), centreLine(lastSel, o), SCROLL + 2 * LAYOUT)
      await wheelList(page, 100_000)
      await expect.poll(async () => {
        const s = await snap(page)
        return s.scrollTop >= s.scrollHeight - s.clientHeight - 1
      }).toBe(true)
      await settle(page)
      const bottom = await snap(page)
      const tailRow = rowByTitle(bottom, fixtureTitle(N))
      // scrollHeight 是取整后的整数，最大滚动量因此有 ≤ 1 px 的取整（43c TAIL_TOL 同一理由）。
      near(`${W}x${H} 滚到底：末行底 = 轮播盒底 − vhh`, tailRow!.box.y + tailRow!.box.h, bottom.boxBottom - o.vhh, 1)
      // 136：滚动元素比轮播盒多出下出血 55u，尾部留白跟着多 55u，末行的屏幕落点不变（上一条）。
      near(`${W}x${H} 滚到底：尾部留白 = vhh + 55u（不夹取）`, bottom.tail, o.vhh + o.bleedBottom, LAYOUT / 2)
      // 136：出血本身——滚动元素顶 = 选歌页顶（H − 2·vhh）、底 = 屏幕底；轮播盒上下各让出 BleedTop / BleedBottom 之内的筛选栏与页脚。
      near(`${W}x${H} 136 滚动元素顶 = 选歌页顶`, bottom.top, H - 2 * o.vhh, 0.5)
      near(`${W}x${H} 136 滚动元素底 = 屏幕底`, bottom.bottom, H, 0.5)
      near(`${W}x${H} 136 轮播盒底 = 屏幕底 − 55u`, bottom.boxBottom, H - o.bleedBottom, 0.5)

      expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    })
  })
}

test.describe('1280x720', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('D77：导入皮肤 + .osz 后，选中行的开始入口（文字区）不在任何通知卡内，不关通知也能直接点到', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const o = official(1280, 720)
    await gotoSongSelect(page)
    await expect(page.getByTestId('empty-library')).toBeVisible()
    // 皮肤导入（设置页的真实入口）留一张「已导入皮肤…，点击使用」卡（导入只进库，不点它就一直在）。
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await importSkinFileInSettingsNoSwitch(page, buildMenuBackgroundOsk(), '43g.osk') // 47e：等导入真的完成（成功卡出现）——下面断言「皮肤卡与导入卡都还在」要的就是这张卡，所以不点它
    const close = page.getByTestId('settings-close')
    if (await close.count()) await close.click()
    else await page.keyboard.press('Escape')
    await expect(page.getByTestId('song-select')).toBeVisible()
    // .osz 导入留进度卡（完成后变「导入完成」）。
    await page.getByTestId('osz-file-input').setInputFiles(fixtures(1))
    // 38h：原值 `filter({ has: notification-dismiss })`（原先只有完成态的进度卡有关闭钮，借它认「完成」）→ 按文字认「导入完成」。理由：进行中的进度卡现在也有关闭钮，原选择器会在导入还没完成时就满足。
    await expect(page.locator('[data-testid="notification-item"][data-kind="progress"]').filter({ hasText: '导入完成' }).first()).toBeVisible({ timeout: 20_000 })
    const row = page.getByTestId('beatmap-row') // 43o：默认结构，单集合已展开，唯一的难度面板
    await expect(row).toHaveCount(1)
    await expect(row).toHaveClass(/active/)
    await settle(page)
    const s = await snap(page)
    const cards = await page.getByTestId('notification-item').evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect()
        return { x: r.x, y: r.y, w: r.width, h: r.height }
      }),
    )
    const start = s.rows.find((r) => r.active)!.text
    console.log(`[43g] D77 cards=${JSON.stringify(cards)} start=${JSON.stringify(start)} centreLine=${centreLine(s, o)}`)
    expect(cards.length, '前提：皮肤卡与导入卡都还在（否则本条不判别任何东西）').toBeGreaterThanOrEqual(2)
    for (const card of cards) expect(intersectArea(card, start), `开始入口 ${JSON.stringify(start)} 与通知卡 ${JSON.stringify(card)} 不相交`).toBe(0)
    // 不关通知，直接点：点击超时远小于通知自动消失的 12 s。
    await row.getByTestId('start-difficulty').click({ timeout: CLICK_WITHIN_MS })
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('触发时机：选中变化 = 动画（官方指数逼近）、显示项变化 = 立即；用户滚过之后显示项变化不再居中；鼠标进左列重新居中', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    const o = official(1280, 720)
    await importLibrary(page, 12)
    await selectByTitle(page, 1)
    const recorder = () =>
      page.getByTestId('beatmap-sets').evaluate((el) => {
        const w = window as unknown as { __ow43gSamples: Array<[number, number]> }
        w.__ow43gSamples = []
        el.addEventListener('scroll', (e) => w.__ow43gSamples.push([e.timeStamp, el.scrollTop]))
      })
    const samples = () => page.evaluate(() => (window as unknown as { __ow43gSamples: Array<[number, number]> }).__ow43gSamples.slice())

    // 动画：点第 5 行。此刻第 1 行居中，第 5 行在居中线下方 4 行、整行可见 ⇒ Playwright 点它之前不需要把它滚进视野
    // （那一步是瞬时滚动，会吃掉动画的距离），动画走满 D = 第 5 行（选中后）的顶 − 第 1 行的顶 = 3 个 69u 行距 + 1 个贴着选中行的 78u 行距 = 285u。
    const before = await snap(page)
    // 逐帧读（`startFrameSampler`）：每帧一条「这一帧的 rAF 时间戳 + 这一帧画完的 scrollTop」；产品的动画就是按同一个 `now` 步进的，所以 r(ts) = D·e^(−k·(ts − ts₀)) 在帧序列上精确成立。
    await startFrameSampler(page)
    await selectByTitle(page, 5)
    const frames = await stopFrameSampler(page)
    expect(frames.length, '帧采样有数据').toBeGreaterThan(2)
    const target = frames.at(-1)!.y
    const SCROLL = Number.isInteger(target) ? 0.5 : 0
    const firstMoved = frames.findIndex((f) => f.y !== frames[0]!.y)
    expect(firstMoved, '选中第 5 行后列表发生了滚动').toBeGreaterThan(0)
    // 动画帧 = 第一次动起来到最终到位的那一帧；到位之后的帧（`settle` 等的静止帧）不算。
    const anim = frames.slice(firstMoved, frames.findIndex((f, i) => i >= firstMoved && f.y === target) + 1)
    const D = Math.abs(target - before.scrollTop)
    const dts = anim.slice(1).map((p, i) => p.t - anim[i]!.t).sort((a, b) => a - b)
    const dtMedian = dts[Math.floor(dts.length / 2)] ?? NaN
    near('动画总距离 = 前 4 个行距之和（第 5 行选中后的布局）', D, topUnits(4, 4) * o.u, 2 * SCROLL + accumTol(4))
    // 第一帧就是动画的第一步（不是一步跳到目标附近）：剩余距离 ≥ 走了两帧之后的值 D·e^(−0.01·2Δt)。
    const remaining = (y: number) => Math.abs(target - y)
    expect(remaining(anim[0]!.y), `动画第一帧的剩余距离（D = ${D}，Δt = ${dtMedian}）`).toBeGreaterThanOrEqual(D * Math.exp(-0.01 * 2 * dtMedian) - 2 * SCROLL)
    // 衰减率：framework `ScrollContainer.cs:555` 每帧 Current = Lerp(Target, Current, e^(−k·elapsed))，k = `DistanceDecayJump` = 0.01 / ms（`:110`）
    // ⇒ 剩余距离 r(t) = D·e^(−k·t)。取剩余距离 ≥ MIN_DECAY_SAMPLE_PX 的帧的首尾两点：k = ln(r首 / r尾) / (t尾 − t首)，t 是帧的 rAF 时间戳。
    const used = anim.filter((p) => remaining(p.y) >= MIN_DECAY_SAMPLE_PX)
    // 帧数：按 0.01 / ms 与本次帧间隔，r 从 D 衰减到 MIN 要 ln(D / MIN) / (0.01·Δt) 帧；至少要有一半，否则首尾两点离得太近。
    const expectedFrames = Math.log(D / MIN_DECAY_SAMPLE_PX) / (0.01 * dtMedian)
    console.log(`[43g] anim frames=${JSON.stringify(anim.map((f) => [f.t, f.y]))} used=${used.length} expectedFrames=${expectedFrames.toFixed(2)} dtMedian=${dtMedian}`)
    expect(used.length, `动画：剩余距离 ≥ ${MIN_DECAY_SAMPLE_PX} px 的帧数（按 0.01 / ms 应约 ${expectedFrames.toFixed(1)} 个）`).toBeGreaterThanOrEqual(Math.floor(expectedFrames / 2))
    const { t: tFirst, y: yFirst } = used[0]!
    const { t: tLast, y: yLast } = used.at(-1)!
    const T = tLast - tFirst
    const k = Math.log(remaining(yFirst) / remaining(yLast)) / T
    // 公差（只剩读数取整，时间上没有误差：帧时间戳就是产品步进用的 `now`）：每个 r 有「帧读数取整 + 目标取整」≤ 2·ROUND 的误差
    // ⇒ |δ ln(r首/r尾)| ≤ 2·ROUND/r首 + 2·ROUND/r尾，除以 T 即 k 的公差。ROUND = SCROLL（整数 device px 时 0.5）；scrollTop 是小数时 Chromium 按 LayoutUnit 存，取 LAYOUT / 2。
    // 原式在这之上还加了「滚动事件时间戳抖动 25% 帧间隔」一项（本机 3 次红 2 次、远端红 1 次，k 读到 0.0087 / 0.0084 / 0.0109）：那一项是替不精确的事件时间戳留的余量，
    // 换成帧时间戳之后它没有来源，所以去掉；公差比原来更紧，没有放宽。
    const ROUND = SCROLL > 0 ? SCROLL : LAYOUT / 2
    const kTol = ((2 * ROUND) / remaining(yFirst) + (2 * ROUND) / remaining(yLast)) / T
    console.log(`[43g] anim k=${k} tol=${kTol} T=${T} rFirst=${remaining(yFirst)} rLast=${remaining(yLast)}`)
    near('动画衰减率 k（/ms）', k, 0.01, kTol)
    const afterAnim = await snap(page)
    near('动画停下后：第 5 行中心 = 居中线', centreOf(rowByTitle(afterAnim, fixtureTitle(5))!.box), centreLine(afterAnim, o), SCROLL + 2 * LAYOUT)

    // 立即：切换排序方向 ⇒ 显示项重排，选中行换了位置 ⇒ 一步跳到新目标（只有 1 个新位置）。
    // 注意这一条的起点是静止的、选中行本来就在居中线上：此时「立即居中」（`SongSelect.svelte` 显示项变了的那条 effect）与「键盘焦点项 Y 变了就平移滚动」
    // （`offsetScrollPosition`，官方 `Carousel.cs:899-902`）写出同一个值，本条分不开两条路径（去掉任何一条它都绿，240 的变异读数）。
    // 它守的是「排序变化之后落点在居中线上、只写一次」；两条路径各自的归属由下面两个用例守（起点是动画进行中 / 用户滚过）。
    // 137：排序方向走 250 ms 筛选防抖（官方 `SongSelect.cs:870` `filter_delay`、`:874-885`），列表（显示项）到点才变，居中的那一步跳随后才发生；
    // 只 `settle`（滚动连续 8 帧不动）会在防抖窗口里就返回，读到空的样本。`filterDebounced` 先等过防抖再等静止。
    await recorder()
    await page.getByTestId('sort-direction').click()
    await filterDebounced(page)
    const jump = await samples()
    console.log(`[43g] immediate samples=${JSON.stringify(jump)}`)
    expect(new Set(jump.map((p) => p[1])).size, '立即：排序变化后只有一个新的滚动位置').toBe(1)
    const afterJump = await snap(page)
    expect(afterJump.scrollTop, '立即：排序变化确实挪动了滚动位置（否则上一条不判别）').not.toBe(afterAnim.scrollTop)
    near('立即：第 5 行中心 = 居中线', centreOf(rowByTitle(afterJump, fixtureTitle(5))!.box), centreLine(afterJump, o), SCROLL + 2 * LAYOUT)

    // 用户滚过（滚轮）之后，显示项再变化不居中（`Carousel.cs:417` 只在 !UserScrolling 时）。
    await wheelList(page, -100_000)
    await expect.poll(async () => (await snap(page)).scrollTop).toBe(0)
    await settle(page)
    await page.getByTestId('sort-direction').click()
    await filterDebounced(page) // 137：防抖到点之前列表没变，「保持在顶」读在窗口里是空判
    expect((await snap(page)).scrollTop, '用户滚到顶之后改排序：滚动位置保持在顶').toBe(0)

    // 鼠标进入左列（`SongSelect.cs:226-230`）⇒ 动画居中回到选中行。
    await page.mouse.move(100, 360)
    await settle(page)
    const back = await snap(page)
    near('鼠标进左列：第 5 行中心回到居中线', centreOf(rowByTitle(back, fixtureTitle(5))!.box), centreLine(back, o), SCROLL + 2 * LAYOUT)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  // 242：显示项变化时滚动位置有两条会写同一个值的路径，上一个用例的静止起点分不开它们，这里各给一个只有它自己能解释的起点。
  //   ① 立即居中（`SongSelect.svelte` 显示项变了的那条 effect，官方 `Carousel.cs:414-418`，仅 `!UserScrolling`）：写绝对目标，把选中行放回居中线。
  //   ② 焦点项平移（`offsetScrollPosition`，官方 `Carousel.cs:899-902`）：键盘焦点项（缺省 = 选中项）的 Y 变了 Δ，滚动位置（连同进行中的动画目标与当前值）一起平移 Δ，不看 `UserScrolling`。
  // 选中行本来就在居中线上时两条写同一个值（居中线 + Δ）；要分开，选中行必须不在居中线上：
  //   起点 A（动画进行中，`userScrolling` 为假）：① 把它放回居中线，② 只把「离居中线还差多少」原样平移过去 ⇒ 排序方向换上的那一帧，滚动位置要么已在居中线（①）、要么还差 R（只剩 ②）。
  //   起点 B（用户滚过，`userScrolling` 为真，①不做）：② 把滚动位置平移 Δ，选中行留在屏幕上原来的位置；只剩 ① 时位置纹丝不动。
  // 两个用例各自只有一条路径能让它绿；变异读数在 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-43gk.md`。
  const FLIP_N = 12
  const FLIP_PICK = 9
  /** 第 `FLIP_PICK` 行在升序（下标 `FLIP_PICK − 1`）与降序（下标 `FLIP_N − FLIP_PICK`）里被选中时，它的中心在内容坐标里的位移（官方行距，`pitchUnits`；首部留白在两边相同，消掉）。 */
  const flipDelta = (u: number) => (topUnits(FLIP_N - FLIP_PICK, FLIP_N - FLIP_PICK) - topUnits(FLIP_PICK - 1, FLIP_PICK - 1)) * u

  test('242 起点 A：居中动画进行中排序变化（选中行不在居中线、用户没滚过）⇒ 排序换上的那一帧滚动位置就在居中线，之后不再动（立即居中；只剩焦点项平移会差 R）', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    const o = official(1280, 720)
    await importLibrary(page, FLIP_N)
    await selectByTitle(page, 1)
    const start = await snap(page)
    await startFrameSampler(page)
    // 同一个任务里先点第 9 行（居中动画起步）再点排序方向（250 ms 防抖开始计时）：防抖到点时动画才走了约 250 ms，
    // 按 0.01 / ms 还剩 e^(−2.5) ≈ 8% 的距离（D ≈ 8 个行距 ≈ 500 px ⇒ 约 40 px），选中行此刻离居中线还有这么远。
    const clickedAt = await page.evaluate((title) => {
      const row = [...document.querySelectorAll<HTMLElement>('[data-testid="beatmap-row"]')].find((r) => r.querySelector('.ss-row-title')?.textContent?.endsWith(title))
      if (!row) throw new Error(`第 ${title} 行没有挂载`)
      row.querySelector<HTMLElement>('.ss-row-title')!.click()
      document.querySelector<HTMLElement>('[data-testid="sort-direction"]')!.click()
      return performance.now()
    }, fixtureTitle(FLIP_PICK))
    await filterDebounced(page)
    const frames = await stopFrameSampler(page)
    const final = await snap(page)
    const SCROLL = scrollRounding(final)
    const F = final.scrollTop
    near('落定后：第 9 行中心 = 居中线', centreOf(rowByTitle(final, fixtureTitle(FLIP_PICK))!.box), centreLine(final, o), SCROLL + 2 * LAYOUT)
    expect(final.rows.map((r) => r.title), '前提：排序方向换成了降序').toEqual([...final.rows.map((r) => r.title)].sort().reverse())

    // 点第 9 行的居中动画的目标 T0（升序布局下）= 起点 + 第 9 行（选中后）的顶 − 第 1 行的顶；排序换上之前的最后一帧 yPre 离它还差 R。
    const flip = frames.findIndex((f) => f.asc === false)
    expect(flip, '采样里见到了降序（排序方向到点换上）').toBeGreaterThan(0)
    expect(frames[flip - 1]!.asc, '换上之前是升序').toBe(true)
    const yPre = frames[flip - 1]!.y
    const T0 = start.scrollTop + topUnits(FLIP_PICK - 1, FLIP_PICK - 1) * o.u
    const R = Math.abs(T0 - yPre)
    const flipAt = frames[flip]!.t - clickedAt
    console.log(`[43g] 242A start=${start.scrollTop} T0=${T0} yPre=${yPre} R=${R} F=${F} delta=${flipDelta(o.u)} flipFrame=+${flipAt.toFixed(0)}ms frames=${JSON.stringify(frames.slice(Math.max(0, flip - 3), flip + 4).map((f) => [Math.round(f.t - clickedAt), f.y, f.asc]))}`)
    // 算式自洽：落定位置 = T0 + Δ（居中目标随选中行在内容里的位移一起平移）。
    near('落定位置 = 升序目标 + 选中行位移', F, T0 + flipDelta(o.u), 2 * SCROLL + accumTol(FLIP_PICK))
    expect(Math.sign(T0 - yPre) === Math.sign(T0 - start.scrollTop), `前提：换上之前动画在从起点 ${start.scrollTop} 走向 ${T0} 的路上（yPre = ${yPre}）`).toBe(true)
    expect(R, `前提：换上之前的最后一帧，选中行离居中线还有 R = ${R.toFixed(1)} px（动画进行中；≥ 10 px 才分得开「立即居中」与「只剩焦点项平移」：后者落点会差 0.85·R）`).toBeGreaterThanOrEqual(10)
    // 判据：换上的那一帧滚动位置已经是落定位置，之后每一帧都是。只剩焦点项平移时这一帧落在 F ± 0.85·R，之后还要走十几帧。
    const after = frames.slice(flip)
    expect([...new Set(after.map((f) => f.y))], '立即居中：排序换上之后的每一帧滚动位置都是同一个值（跳变那一帧就到位）').toEqual([F])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('242 起点 B：用户滚过之后排序变化 ⇒ 滚动位置平移选中行的位移（焦点项平移），不被居中拉回（立即居中不做）', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    const o = official(1280, 720)
    await importLibrary(page, FLIP_N)
    await selectByTitle(page, FLIP_PICK)
    const centred = await snap(page)
    const SCROLL = scrollRounding(centred)
    // 用户滚动（滚轮）：`userScrolling` 置真，选中行离开居中线。
    await wheelList(page, 120)
    await settle(page)
    const wheeled = await snap(page)
    const moved = wheeled.scrollTop - centred.scrollTop
    expect(Math.abs(moved), '前提：滚轮把选中行挪离了居中线（否则「立即居中」和「平移」又写同一个值）').toBeGreaterThanOrEqual(40)
    const delta = flipDelta(o.u)
    expect(wheeled.scrollTop + delta, '前提：平移之后仍在可滚动范围内（浏览器不会把它夹住）').toBeGreaterThan(0)
    expect(wheeled.scrollTop + delta, '前提：平移之后仍在可滚动范围内').toBeLessThan(wheeled.scrollHeight - wheeled.clientHeight)
    await page.getByTestId('sort-direction').click()
    await filterDebounced(page)
    const flipped = await snap(page)
    expect(flipped.rows.map((r) => r.title), '前提：排序方向换成了降序').toEqual([...flipped.rows.map((r) => r.title)].sort().reverse())
    console.log(`[43g] 242B centred=${centred.scrollTop} wheeled=${wheeled.scrollTop} moved=${moved} delta=${delta} flipped=${flipped.scrollTop}`)
    near('用户滚过后排序变化：滚动位置 = 原位置 + 选中行位移（不是居中目标）', flipped.scrollTop, wheeled.scrollTop + delta, 2 * SCROLL + accumTol(FLIP_PICK))
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('虚拟化：只挂载可见行（挂载数 = computeVisibleRange 的算式），静止时列表没有任何写入', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    const o = official(1280, 720)
    // 记录列表 scrollTop 的每一次写入（产品唯一的逐帧机制就是居中动画写 scrollTop）。
    await page.addInitScript(() => {
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!
      const w = window as unknown as { __ow43gScrollWrites: number }
      w.__ow43gScrollWrites = 0
      Object.defineProperty(Element.prototype, 'scrollTop', {
        configurable: true,
        get(this: Element) {
          return desc.get!.call(this)
        },
        set(this: Element, v: number) {
          if ((this as HTMLElement).dataset?.testid === 'beatmap-sets') w.__ow43gScrollWrites++
          desc.set!.call(this, v)
        },
      })
    })
    const N = 40
    await importLibrary(page, N)
    await selectByTitle(page, 20)
    const s = await snap(page)
    // 可见范围（`songSelectVirtualList.ts` computeVisibleRange，overscan 4）按「去掉首部留白」的滚动量算。
    // 43o（C6）原值 → 新值 + 理由：原式 `end = floor(eff/行高) + ceil(H/行高) + 1 + 4`（34 号票的固定行高估计）；新式 `end = 最后一个与视口相交的项 + 2 + 4`，
    // 最后相交项 = ceil((eff + H)/行高) − 1。变高度的面板表没有「视口高 / 行高」可估，改成精确的「相交」定义（见 `songSelectVirtualList.ts` 文件头）；
    // 统一行高下新式 = 原式，或比原式多 1 项（`ceil(a + b) ≤ floor(a) + ceil(b) + 1`，视口底之下的预留一项）。start 的定义不变。两式都在这里独立写出，不 import 产品。
    // 43n：行距不再相等，「相交」按每行自己的顶与底判：顶 = topUnits × u（选中第 20 行，下标 19），底 = 顶 + 行高。leading spacer = 第 start − 1 行的底。
    const head = centreLine(s, o) - s.top + o.bleedTop
    const rowH = s.rows[0]!.box.h
    const SEL = 19
    const topPx = (i: number) => topUnits(SEL, i) * o.u
    const eff = Math.max(0, s.scrollTop - head)
    let firstVisible = 0
    while (firstVisible < N && topPx(firstVisible) + rowH <= eff) firstVisible++
    let afterLast = firstVisible
    while (afterLast < N && topPx(afterLast) < eff + s.clientHeight) afterLast++
    const lastVisible = afterLast - 1
    const startIdx = Math.min(N, Math.max(0, firstVisible - 4))
    const endIdx = Math.min(N, lastVisible + 2 + 4)
    console.log(`[43g] virtual scrollTop=${s.scrollTop} head=${head} rowH=${rowH} H=${s.clientHeight} range=[${startIdx},${endIdx}) mounted=${s.rows.length} leading=${s.leading}`)
    expect(s.rows.length, `挂载行数 = ${endIdx} − ${startIdx}`).toBe(endIdx - startIdx)
    expect(s.rows.length, '挂载行数 < 总行数').toBeLessThan(N)
    near('leading spacer = 第 start − 1 行的底', s.leading, startIdx === 0 ? 0 : topPx(startIdx - 1) + rowH, accumTol(startIdx))
    expect(s.rows[0]!.title).toContain(fixtureTitle(startIdx + 1))

    // 静止 1 s：列表子树没有 DOM 变更，scrollTop 没有被写。
    const idle = await page.getByTestId('beatmap-sets').evaluate(
      (el) =>
        new Promise<{ mutations: number; writes: number }>((resolve) => {
          const w = window as unknown as { __ow43gScrollWrites: number }
          const before = w.__ow43gScrollWrites
          let mutations = 0
          const mo = new MutationObserver((records) => (mutations += records.length))
          mo.observe(el, { subtree: true, attributes: true, childList: true, characterData: true })
          setTimeout(() => {
            mo.disconnect()
            resolve({ mutations, writes: w.__ow43gScrollWrites - before })
          }, 1000)
        }),
    )
    console.log(`[43g] idle ${JSON.stringify(idle)}`)
    expect(idle, '静止 1 s：0 次 DOM 变更、0 次 scrollTop 写入').toEqual({ mutations: 0, writes: 0 })
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})

test.describe('1024x768', () => {
  test.use({ viewport: { width: 1024, height: 768 } })

  test('静止落点（43f 截图那一态：8 行、选中第 1 行）：各行落点照几何预测，压在 logo 包围盒下的文字区（开始入口）恰是预测的那些；点那一行后它离开 logo', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const o = official(1024, 768)
    await importLibrary(page, 8)
    await selectByTitle(page, 1)
    const s = await snap(page)
    const lb = (await page.getByTestId('song-select-logo').boundingBox())!
    const logo: Box = { x: lb.x, y: lb.y, w: lb.width, h: lb.height }
    const c = centreLine(s, o)
    const rowH = s.rows[0]!.box.h
    const SCROLL = scrollRounding(s)
    // 136：滚动元素带出血、伸到页脚后面；「可见」= 露在页脚顶（轮播盒底 + 5u）之上、筛选栏底（轮播盒顶 − 5u）之下。
    const scrollportBottom = s.boxBottom + 5 * o.u
    const predictedUnder: string[] = []
    const measuredUnder: string[] = []
    for (const r of s.rows) {
      const k = Number(r.title.slice(-2)) - 1
      const predictedCentre = c + topUnits(0, k) * o.u // 选中第 1 行（下标 0）：它与第 2 行之间是 78u 行距，其余 69u
      near(`第 ${k + 1} 行中心 = 居中线 + 前 ${k} 个行距之和`, centreOf(r.box), predictedCentre, SCROLL + accumTol(k))
      // 预测：按预测的行中心放文字区（选中行点它 = 开始；在行内垂直居中，宽高与横向位置取实测），与 logo 包围盒相交且在滚动口内可见。
      const predictedText = { x: r.text.x, y: predictedCentre - r.text.h / 2, w: r.text.w, h: r.text.h }
      const visible = (b: Box) => b.y < scrollportBottom && b.y + b.h > s.boxTop - 5 * o.u
      if (intersectArea(predictedText, logo) > 0 && visible(predictedText)) predictedUnder.push(r.title.slice(-2))
      if (intersectArea(r.text, logo) > 0 && visible(r.text)) measuredUnder.push(r.title.slice(-2))
    }
    console.log(`[43g] rest1024 logo=${JSON.stringify(logo)} centre=${c} rowH=${rowH} predictedUnder=${predictedUnder} measuredUnder=${measuredUnder}`)
    expect(measuredUnder, '压在 logo 包围盒下（且可见）的文字区 = 几何预测的那些行').toEqual(predictedUnder)
    expect(predictedUnder.length, '本态下确有被 logo 压住的文字区（报告要写明是哪一行）').toBeGreaterThan(0)
    // 点那一行（点标题选中它）：它居中，文字区离开 logo 包围盒，再点它（= 开始）可直接点到。
    const victim = Number(predictedUnder[0])
    await selectByTitle(page, victim)
    const after = await snap(page)
    const moved = rowByTitle(after, fixtureTitle(victim))!
    near(`第 ${victim} 行被点后中心 = 居中线`, centreOf(moved.box), centreLine(after, o), SCROLL + 2 * LAYOUT)
    expect(intersectArea(moved.text, logo), '居中后文字区与 logo 包围盒不相交').toBe(0)
    await page.getByTestId('beatmap-row').filter({ hasText: fixtureTitle(victim) }).getByTestId('start-difficulty').click({ timeout: CLICK_WITHIN_MS })
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})
