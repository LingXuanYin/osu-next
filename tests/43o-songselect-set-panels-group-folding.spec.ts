// 43o：选歌页轮播的「集合面板 + 展开的难度面板 + 分组标题」（spec 故事 208 展开 / 收起与分组折叠、213 色块）。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d，规则编号 R* / 用例编号 N* 见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md`）：
//   R1  `Screens/Select/BeatmapCarouselFilterGrouping.cs:154-167`  排序 × 分组决定集合面板还是单独难度
//   R7  `BeatmapCarousel.cs:587-704`                                 可见性：分组标题恒可见，分组里的集合要它的分组展开，集内难度要它的集合展开
//   R11 `BeatmapCarouselFilterSorting.cs:52-131,166-181`            集间按集合聚合值（BPM 取最大）排序，聚合不看筛选
//   R14 `BeatmapCarousel.cs:359-374`                                 点分组标题 = 切换展开，不选任何东西
//   R15 `BeatmapCarousel.cs:386-413`                                 点集合面板 = 选推荐难度（离线 = 显示顺序第一个），已展开也不收起
//   R17/R19 `BeatmapCarousel.cs:353-413,477-507`                     选中项变了 ⇒ 展开它的分组与集合；筛选后展开状态保留
//   R22 `DifficultyRecommender.cs:95-118`                            离线推荐器返回 null ⇒ 取显示顺序第一个
//   R27 `BeatmapCarousel.cs:684-704`                                 滚动目标回落：展开集合的顶，再展开分组的顶
//   R31/R33 `BeatmapCarousel.cs:1022,1068`                           随机只在展开的分组里取样；R32 回退不受限
//   R35/R36 `PanelBeatmapSet.SpreadDisplay.cs:116-210`、`OsuColour.cs:33-62`、`ColourUtils.cs:18-35`  色块条与取色
//   面板高度 `PanelGroup.cs:25`（54）、`PanelBeatmapSet.cs:33`（72）、`PanelBeatmap.cs:50`（45）、`PanelBeatmapStandalone.cs:32`（72），× u
//
// 期望值全部由本文件**独立**重算，不 import 产品的 `src/screens/songSelect*.ts`：
//   · 难度的星级由本文件自己用 `src/difficulty` 的计算器对同一份夹具重算（与页面导入时存的星级对照）；
//   · 集内顺序（ruleset，再星级）、集间 BPM 聚合最大值、推荐难度、随机池、取色断点都在这里按官方规则写一遍；
//   · u 与面板高度按官方两层缩放链现算（同 `43g-songselect-carousel-scroll.spec.ts` 文件头）。
//
// 夹具：6 个合成集合、24 个难度，全部现场合成，不含社区谱面——
//   Alpha  4 个难度，**文件顺序 ≠ 星级顺序**，混 osu 与 taiko（taiko 的星级是全集最低）：推荐难度（osu 里星级最低的）既不是文件第一个、也不是星级最低的；
//   Bravo  2 个；Charlie 1 个；Delta 2 个且 BPM 跨度大（60 与 240）：聚合与逐行排序得出不同的集间顺序；Echo 2 个 mania（4K、7K）；
//   Foxtrot 13 个：通过筛选的难度数 > 12 ⇒ 色块条只显数字（R35）。
// 随机源用 `__ow35cRandom` 钉死（带队列）。
import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { parseBeatmap } from '../src/beatmap/parser.ts'
import { getDifficultyCalculator } from '../src/difficulty/registry.ts'
import { gotoSongSelect, revealToolbar } from './helpers/navigation'
import { globalSettled, panelsSettled } from './helpers/songSelect43m'
import { rowBody } from './helpers/songSelect43o'
import { officialGapsUnits, officialGapSumUnits, setsWithOneExpanded, type PanelInfo, type PanelKind } from './helpers/songSelectSpacing43n'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'

// ---- 夹具 -----------------------------------------------------------------------------------------------

type Mode = 0 | 1 | 3
const MODE_NAME = { 0: 'osu', 1: 'taiko', 3: 'mania' } as const

interface DiffDef {
  readonly version: string
  /** `.osu` 的 `Mode`；同时就是官方 ruleset 的 `OnlineID`（osu 0、taiko 1、mania 3），集内排序按它。 */
  readonly mode: Mode
  readonly cs: number
  readonly bpm: number
  readonly spacing: number
  readonly n: number
  readonly jump: boolean
}

interface SetDef {
  readonly key: string
  readonly setId: number
  readonly title: string
  readonly artist: string
  readonly creator: string
  readonly diffs: readonly DiffDef[]
}

const d = (version: string, mode: Mode, cs: number, bpm: number, spacing: number, n: number, jump: boolean): DiffDef => ({ version, mode, cs, bpm, spacing, n, jump })

const ALPHA: SetDef = {
  key: 'Alpha',
  setId: 875001,
  title: '43o Alpha',
  artist: 'Mu Artist',
  creator: 'Cr-A',
  // 文件顺序：Insane（最高星）、Easy、Taiko Easy（全集最低星、但是 taiko）、Hard。
  diffs: [d('A Insane', 0, 4, 180, 150, 120, true), d('A Easy', 0, 4, 100, 600, 20, false), d('A Taiko Easy', 1, 4, 100, 600, 20, false), d('A Hard', 0, 4, 140, 200, 60, true)],
}
const BRAVO: SetDef = { key: 'Bravo', setId: 875002, title: '43o Bravo', artist: 'Mu Artist', creator: 'Zed-B', diffs: [d('B Hard', 0, 4, 140, 200, 60, true), d('B Normal', 0, 4, 140, 300, 40, false)] }
const CHARLIE: SetDef = { key: 'Charlie', setId: 875003, title: '43o Charlie', artist: 'Nu Artist', creator: 'Zed-C', diffs: [d('C Solo', 0, 4, 100, 150, 120, true)] }
const DELTA: SetDef = { key: 'Delta', setId: 875004, title: '43o Delta', artist: 'Nu Artist', creator: 'Zed-D', diffs: [d('D Fast', 0, 4, 240, 120, 200, true), d('D Slow', 0, 4, 60, 600, 20, false)] }
const ECHO: SetDef = { key: 'Echo', setId: 875005, title: '43o Echo', artist: 'Xi Artist', creator: 'Cr-E', diffs: [d('E Key7', 3, 7, 120, 200, 60, true), d('E Key4', 3, 4, 120, 300, 40, false)] }
const FOXTROT: SetDef = {
  key: 'Foxtrot',
  setId: 875006,
  title: '43o Foxtrot',
  artist: 'Xi Artist',
  creator: 'Cr-F',
  // 13 个 osu 难度，间距各不相同 ⇒ 星级各不相同；BPM 全是 90（最小的聚合值）。
  diffs: Array.from({ length: 13 }, (_, i) => d(`F${String(i + 1).padStart(2, '0')}`, 0, 4, 90, 560 - 30 * i, 20 + 2 * i, i % 2 === 0)),
}
const SETS: readonly SetDef[] = [ALPHA, BRAVO, CHARLIE, DELTA, ECHO, FOXTROT]
/** 301：选歌页只列全局模式的谱面，导入后的默认模式是 osu。下面的期望值照 osu 视图：集合只算有 osu 难度的（Echo 是 mania，不在列表里），
 *  难度数只算 osu 的（Alpha 的 taiko 难度不在列表里）。原值：`SETS` 的 6 个集合、24 个难度（列表含全部模式）。 */
const VIEW_SETS: readonly SetDef[] = SETS.map((s) => ({ ...s, diffs: s.diffs.filter((x) => x.mode === 0) })).filter((s) => s.diffs.length > 0)
const DIFF_TOTAL = VIEW_SETS.reduce((n, s) => n + s.diffs.length, 0)
const TITLES = VIEW_SETS.map((s) => s.title)

function osuText(set: SetDef, diff: DiffDef): string {
  const lines: string[] = []
  for (let i = 0; i < diff.n; i++) {
    const t = 1000 + i * diff.spacing
    let x = 256
    let y = 192
    if (diff.mode === 0) {
      x = diff.jump ? (i % 2 === 0 ? 64 : 448) : 100 + (i % 5) * 40
      y = diff.jump ? 100 + (i % 3) * 80 : 192
    } else if (diff.mode === 3) {
      x = Math.floor(((i % diff.cs) + 0.5) * (512 / diff.cs))
    }
    lines.push(`${x},${y},${t},1,0,0:0:0:0:`)
  }
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 0
Mode: ${diff.mode}

[Metadata]
Title:${set.title}
TitleUnicode:${set.title}
Artist:${set.artist}
ArtistUnicode:${set.artist}
Creator:${set.creator}
Version:${diff.version}
Tags:
BeatmapID:0
BeatmapSetID:${set.setId}

[Difficulty]
HPDrainRate:5
CircleSize:${diff.cs}
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,${60000 / diff.bpm},4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`
}

/** `.osu` 文件名带序号：按文件名排序与 zip 条目顺序一致，所以「存储顺序第一个」就是 `diffs[0]`。 */
function oszOf(set: SetDef): { name: string; mimeType: string; buffer: Buffer } {
  const files: Record<string, Uint8Array> = { 'audio.wav': toneWav(1) }
  set.diffs.forEach((diff, i) => {
    files[`${String(i + 1).padStart(2, '0')}-${diff.version.replace(/\s+/g, '-')}.osu`] = new TextEncoder().encode(osuText(set, diff))
  })
  return { name: `43o-${set.key}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

let starTable: Promise<Map<string, number>> | undefined
/** 本文件自己对夹具重算的星级（版本名 → 星级）。 */
function fixtureStars(): Promise<Map<string, number>> {
  starTable ??= (async () => {
    const out = new Map<string, number>()
    for (const set of SETS) {
      for (const diff of set.diffs) {
        const calc = getDifficultyCalculator(MODE_NAME[diff.mode])
        if (!calc) throw new Error(`没有 ${MODE_NAME[diff.mode]} 的难度计算器`)
        out.set(diff.version, (await calc.calculate(parseBeatmap(osuText(set, diff)))).starRating)
      }
    }
    return out
  })()
  return starTable
}

/** 官方显示顺序：集内先 ruleset（OnlineID）、再星级（`BeatmapCarouselFilterSorting.cs:134-142`）。301：列表同一时刻只列全局模式的难度，所以这里先按 `mode` 滤
 *  （默认 osu）；跨模式的 ruleset 那一半在列表里不可见，由单测 `songSelectFilterOrder.test.mts` 的 compareDifficultyInSet 覆盖。 */
async function displayOrder(set: SetDef, mode: Mode = 0): Promise<string[]> {
  const stars = await fixtureStars()
  return set.diffs.filter((x) => x.mode === mode).sort((a, b) => stars.get(a.version)! - stars.get(b.version)!).map((x) => x.version)
}

/** 推荐难度：离线推荐器恒空（`DifficultyRecommender.cs:95-118`）⇒ 显示顺序第一个（R22）。 */
async function recommended(set: SetDef, mode: Mode = 0): Promise<string> {
  return (await displayOrder(set, mode))[0]!
}

const maxBpm = (set: SetDef) => Math.max(...set.diffs.map((x) => x.bpm))

// ---- 页面 -----------------------------------------------------------------------------------------------

/** 钉住随机源（带队列）；队列用完落到 0。 */
async function pinRandom(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = globalThis as { __ow35cRandom?: () => number; __ow43oQueue?: number[] }
    w.__ow43oQueue = []
    w.__ow35cRandom = () => w.__ow43oQueue?.shift() ?? 0
  })
}

async function queueRandom(page: Page, ...values: number[]): Promise<void> {
  await page.evaluate((vs) => {
    ;(globalThis as { __ow43oQueue?: number[] }).__ow43oQueue!.push(...vs)
  }, values)
}

/** 301：选歌页只列全局模式的谱面。把全局模式切到 `mode`（工具栏按钮；aria-pressed 落定才返回）。 */
async function switchMode(page: Page, mode: 'osu' | 'taiko' | 'mania'): Promise<void> {
  await revealToolbar(page)
  await page.getByTestId(`toolbar-ruleset-${mode}`).click()
  await expect(page.getByTestId(`toolbar-ruleset-${mode}`)).toHaveAttribute('aria-pressed', 'true')
}

/** 进选歌页、导入全部夹具。返回时：列表是 osu 模式（导入后的默认），osu 的难度都在列表里；首个导入的集合（Alpha）的推荐难度被选中并展开（⑤ 单结果自动选，导入是串行的）。
 *  301 改动：原值 `24 个匹配` = 全部模式的难度数（列表含全部模式）；选歌页只列全局模式的谱面之后，这里核对的是 osu 的难度数（16 处用例共用，见 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ruleset301.md`）。 */
async function openLibrary(page: Page, sets: readonly SetDef[] = SETS): Promise<void> {
  await pinRandom(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(sets.map(oszOf))
  const osuTotal = sets.reduce((n, s) => n + s.diffs.filter((d) => d.mode === 0).length, 0)
  await expect(page.getByTestId('search-match-count')).toHaveText(`${osuTotal} 个匹配`, { timeout: 120_000 })
  await expect(page.locator('.ss-row.active')).toHaveCount(1)
}

interface Item {
  readonly kind: string
  /** 集合 = 标题；分组 = 分组名；集内难度 = 难度名；单独难度 = 难度行第二行文字。 */
  readonly label: string
  /** `aria-expanded`；没有这个属性的面板为 null。 */
  readonly expanded: boolean | null
  readonly active: boolean
  readonly top: number
  readonly height: number
  readonly left: number
  /** 分组标题上的数量胶囊文字。 */
  readonly count: string | null
}

/** 当前挂载的全部面板（DOM 顺序）。 */
async function items(page: Page): Promise<Item[]> {
  return page.getByTestId('beatmap-sets').evaluate((list) =>
    [...list.querySelectorAll<HTMLElement>('[data-panel-kind]')].map((el) => {
      const kind = el.dataset.panelKind!
      const text = (selector: string) => el.querySelector(selector)?.textContent?.trim() ?? ''
      const label =
        kind === 'group' ? text('[data-testid="group-header-title"]') : kind === 'set' ? text('[data-testid="set-title"]') : kind === 'beatmap' ? text('[data-testid="row-version"]') : text('.ss-row-sub-text')
      const r = el.getBoundingClientRect()
      const aria = el.getAttribute('aria-expanded')
      return {
        kind,
        label,
        expanded: aria === null ? null : aria === 'true',
        active: el.classList.contains('active'),
        top: r.top,
        height: r.height,
        left: r.left,
        count: kind === 'group' ? text('[data-testid="group-header-count"]') : null,
      }
    }),
  )
}

const labelsOf = (all: readonly Item[], kind: string) => all.filter((i) => i.kind === kind).map((i) => i.label)
const expandedLabels = (all: readonly Item[], kind: string) => all.filter((i) => i.kind === kind && i.expanded).map((i) => i.label)

const setPanel = (page: Page, title: string) => page.getByTestId('beatmap-set').filter({ hasText: title })
const groupHeader = (page: Page, name: string) => page.locator('[data-testid="group-header"]').filter({ has: page.locator('[data-testid="group-header-title"]', { hasText: new RegExp(`^${name}$`) }) })
const diffRow = (page: Page, version: string) => page.getByTestId('beatmap-row').filter({ has: page.locator('[data-testid="row-version"]', { hasText: new RegExp(`^${version}$`) }) })
const selectedVersion = (page: Page) => page.getByTestId('selected-version')

/** 等列表滚动停下：连续 8 帧 scrollTop 不变（同 43g 的 `settle`）。 */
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
}

/** 当前焦点元素：优先 `data-testid`，没有就用 id / 标签名（与 `helpers/songSelect43l.ts` 的同名函数同一口径；这里自备一份，免得新 spec 依赖会被迁移改动的共用 helper）。 */
function activeTestId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const a = document.activeElement
    return a ? a.getAttribute('data-testid') || a.id || a.tagName : null
  })
}

async function frames(page: Page, n = 2): Promise<void> {
  await page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
        requestAnimationFrame(step)
      }),
    n,
  )
}

// ---- 官方几何（本文件独立重算）---------------------------------------------------------------------------

const LAYOUT = 1 / 64
const quantise = (v: number) => Math.round(v * 64) / 64
/** 43n：面板间距（官方 `BeatmapCarousel.GetSpacingBetweenPanels`，独立实现在 `helpers/songSelectSpacing43n.ts`）要看的面板信息。 */
const panelInfo = (i: Item): PanelInfo => ({ kind: i.kind as PanelKind, expanded: i.expanded === true, selected: i.active })
const PANEL_UNITS = { group: 54, set: 72, beatmap: 45, standalone: 72 } as const

interface Official {
  u: number
  vhh: number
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
  return { u, vhh: vhhU * u, bleedTop: 136 * u, bleedBottom: 55 * u }
}

/** 136：`top` / `bottom` 是滚动元素（带出血：顶 = 选歌页顶、底 = 屏幕底）；`boxTop` / `boxBottom` 是官方的轮播盒（占位盒 `beatmap-sets-box`），居中线按它算。 */
interface ListGeometry {
  top: number
  bottom: number
  boxTop: number
  boxBottom: number
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  head: number
  tail: number
}

async function listGeometry(page: Page): Promise<ListGeometry> {
  return page.getByTestId('beatmap-sets').evaluate((el) => {
    const r = el.getBoundingClientRect()
    const box = document.querySelector('[data-testid="beatmap-sets-box"]')!.getBoundingClientRect()
    return {
      top: r.top + el.clientTop,
      bottom: r.bottom - parseFloat(getComputedStyle(el).borderBottomWidth),
      boxTop: box.top,
      boxBottom: box.bottom,
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      head: parseFloat(getComputedStyle(el).paddingTop),
      tail: el.querySelector('[data-testid="beatmap-list-tail"]')?.getBoundingClientRect().height ?? Number.NaN,
    }
  })
}

const centreLine = (g: ListGeometry, o: Official) => g.boxBottom + o.bleedBottom - o.vhh

/**
 * 43n：单独成行（每个难度一行）的整张表的面板信息，只为算间距之和——只有「选中项在表里的位置」影响间距（选中项上下各 6u，其余 −3u）。
 * 位置取首 / 末 / 中间三种：滚到顶、滚到底看首 / 末行是不是选中项，都不是就当在中间（上下各有一个 6u）。
 */
async function flatPanels(page: Page, total: number): Promise<PanelInfo[]> {
  const ends = async (scrollTop: 'top' | 'bottom') => {
    await page.getByTestId('beatmap-sets').evaluate((el, where) => (el.scrollTop = where === 'top' ? 0 : el.scrollHeight), scrollTop)
    await panelsSettled(page)
    const all = await items(page)
    return (scrollTop === 'top' ? all[0] : all.at(-1))?.active === true
  }
  const first = await ends('top')
  const last = await ends('bottom')
  const selectedIndex = first ? 0 : last ? total - 1 : Math.floor(total / 2)
  return Array.from({ length: total }, (_, i) => ({ kind: 'standalone' as const, expanded: false, selected: i === selectedIndex }))
}

async function centreOfActive(page: Page): Promise<number> {
  const box = await page.locator('.ss-row.active').boundingBox()
  if (!box) throw new Error('没有选中的难度面板')
  return box.y + box.height / 2
}

function near(what: string, actual: number | undefined, expected: number, tol: number): void {
  expect.soft(actual, `${what}：实测 ${actual}，期望 ${expected.toFixed(4)} ± ${tol.toFixed(4)}`).toBeGreaterThanOrEqual(expected - tol)
  expect.soft(actual, `${what}：实测 ${actual}，期望 ${expected.toFixed(4)} ± ${tol.toFixed(4)}`).toBeLessThanOrEqual(expected + tol)
}

// ---- 取色（R36，线性 RGB）：独立重算 ----------------------------------------------------------------------

/** `OsuColour.cs:33-48` 的断点位置；第 i 个对应 `app.css` 的 `--star-i`。 */
const SPECTRUM = [0.1, 0.1, 1.25, 2.0, 2.5, 3.3, 4.2, 4.9, 5.8, 6.7, 7.7, 9.0, 10.0]

/** `Math.Round(x, 2, MidpointRounding.AwayFromZero)`：这里只会遇到非负星级。 */
const roundStar = (x: number) => Math.round(x * 100 + 1e-9) / 100

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)

/** 官方 `SampleFromLinearGradient`（`ColourUtils.cs:18-35`）+ 框架 `Interpolation.ValueAt`（颜色先转线性、插值、再转回 sRGB，`Interpolation.cs:269-278`）。 */
function expectedStarRgb(star: number, tokens: readonly (readonly [number, number, number])[]): [number, number, number] {
  const point = roundStar(star)
  if (point < SPECTRUM[0]!) return [...tokens[0]!]
  for (let i = 0; i < SPECTRUM.length - 1; i++) {
    if (point >= SPECTRUM[i + 1]!) continue
    const duration = SPECTRUM[i + 1]! - SPECTRUM[i]!
    const current = point - SPECTRUM[i]!
    if (duration === 0 || current === 0) return [...tokens[i]!]
    const t = Math.max(0, Math.min(1, current / duration))
    const a = tokens[i]!
    const b = tokens[i + 1]!
    return [0, 1, 2].map((k) => Math.round(toSrgb(toLinear(a[k]! / 255) * (1 - t) + toLinear(b[k]! / 255) * t) * 255)) as [number, number, number]
  }
  return [...tokens[SPECTRUM.length - 1]!]
}

/** `app.css` 的 13 个 `--star-i` 令牌在浏览器里解析出的 sRGB 整数通道。 */
async function starTokens(page: Page): Promise<[number, number, number][]> {
  return page.evaluate((count) => {
    const probe = document.createElement('span')
    document.body.appendChild(probe)
    const out: [number, number, number][] = []
    for (let i = 0; i < count; i++) {
      probe.style.color = `var(--star-${i})`
      const m = getComputedStyle(probe).color.match(/[\d.]+/g)!.map(Number)
      out.push([m[0]!, m[1]!, m[2]!])
    }
    probe.remove()
    return out
  }, SPECTRUM.length)
}

interface Chip {
  rgb: [number, number, number]
  /** 浏览器给出的计算后背景色原文。`color-mix(in srgb-linear, …)` 的计算值序列化成 `color(srgb-linear r g b)`。 */
  raw: string
  width: number
  height: number
  opacity: number
  star: number
  visible: string | null
}

/** 计算后的背景色 → sRGB 0–255 通道。支持 `rgb()`、`color(srgb …)`、`color(srgb-linear …)`（线性值先转回 sRGB 编码）。 */
async function chipRgb(page: Page, selector: string): Promise<Chip[]> {
  return page.locator(selector).evaluateAll((els) =>
    els.map((el) => {
      const cs = getComputedStyle(el)
      const raw = cs.backgroundColor
      const nums = (raw.match(/-?[0-9.]+(?:e-?[0-9]+)?/g) ?? []).map(Number)
      const toSrgbEncoded = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)
      let m: number[]
      if (raw.startsWith('color(srgb-linear')) m = nums.slice(0, 3).map((c) => toSrgbEncoded(c) * 255)
      else if (raw.startsWith('color(srgb')) m = nums.slice(0, 3).map((c) => c * 255)
      else m = nums.slice(0, 3)
      const r = el.getBoundingClientRect()
      return {
        raw,
        rgb: [m[0]!, m[1]!, m[2]!] as [number, number, number],
        width: r.width,
        height: r.height,
        opacity: parseFloat(cs.opacity),
        star: Number((el as HTMLElement).dataset.star),
        visible: (el as HTMLElement).dataset.visible ?? null,
      }
    }),
  )
}

// ---------------------------------------------------------------------------------------------------------

test.describe('43o 集合面板与分组折叠', () => {
  test.use({ viewport: { width: 1280, height: 720 } })
  test.setTimeout(240_000)

  test('夹具前提：文件顺序 ≠ 显示顺序；taiko 星级全集最低；推荐难度既不是文件第一个也不是星级最低的；页面存的星级 = 本文件重算的星级', async ({ page }) => {
    const errors = collectPageErrors(page)
    const stars = await fixtureStars()
    const order = await displayOrder(ALPHA)
    expect(order, '文件顺序是 Insane、Easy、Taiko Easy、Hard').not.toEqual(ALPHA.diffs.map((x) => x.version))
    // 301：osu 视图里 Alpha 只有三个 osu 难度（A Taiko Easy 是 taiko，列表里看不见）。原值：四个（含 A Taiko Easy）。
    expect(order).toEqual(['A Easy', 'A Hard', 'A Insane'])
    expect(stars.get('A Taiko Easy')!, 'taiko 难度的星级低于 osu 的最低难度').toBeLessThan(stars.get('A Easy')!)
    expect(await recommended(ALPHA)).toBe('A Easy')
    expect(ALPHA.diffs[0]!.version, '存储顺序第一个是 Insane').toBe('A Insane')
    for (const set of SETS) {
      const values = set.diffs.map((x) => stars.get(x.version)!)
      expect(new Set(values.map((v) => v.toFixed(6))).size, `${set.key} 的难度星级各不相同`).toBe(values.length)
    }
    // BPM：聚合最大值与逐行最小值给出不同的集间顺序（Delta 有 60 与 240）。
    const byAggregate = [...SETS].sort((a, b) => maxBpm(a) - maxBpm(b)).map((s) => s.key)
    const byFirstRow = SETS.flatMap((s) => s.diffs.map((x) => ({ key: s.key, bpm: x.bpm }))).sort((a, b) => a.bpm - b.bpm).map((x) => x.key)
    expect(byAggregate).toEqual(['Foxtrot', 'Charlie', 'Echo', 'Bravo', 'Alpha', 'Delta'])
    expect(byFirstRow[0], '逐行排序时 Delta 的 60 BPM 难度排第一').toBe('Delta')

    await openLibrary(page)
    // 页面导入时存的星级：展开每个集合读色块的 data-star（静态星级），与本文件重算的逐个相等。
    for (const set of VIEW_SETS.filter((s) => s.key !== 'Foxtrot')) {
      await setPanel(page, set.title).click()
      await expect(setPanel(page, set.title)).toHaveAttribute('aria-expanded', 'true')
      const chips = await chipRgb(page, `[data-testid="beatmap-set"][aria-expanded="true"] [data-testid="set-spread-chip"]`)
      const expected = (await displayOrder(set)).map((v) => stars.get(v)!)
      expect(chips.map((c) => c.star), `${set.key} 的色块星级（顺序 = 显示顺序）`).toHaveLength(expected.length)
      chips.forEach((c, i) => near(`${set.key} 色块 ${i} 的星级`, c.star, expected[i]!, 1e-6))
    }
    expect(errors).toEqual([])
  })

  test('N1 默认结构（按标题、不分组）：每个集合一个集合面板，难度面板只在展开的集合里（R7）；集合面板不用 ss-row', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)
    const all = await items(page)
    expect(labelsOf(all, 'set'), '集合面板按标题升序，一个集合一个（osu 视图里的集合）').toEqual(TITLES)
    expect(expandedLabels(all, 'set'), '只有选中的集合展开').toEqual(['43o Alpha'])
    expect(labelsOf(all, 'beatmap'), '难度面板只有展开的 Alpha 的三个 osu 难度，顺序 = 显示顺序').toEqual(await displayOrder(ALPHA))
    expect(
      all.filter((i) => i.kind !== 'set' && i.kind !== 'beatmap'),
      '默认结构里没有分组标题、没有单独成行的难度',
    ).toEqual([])
    expect(all, '集合面板数 = 视图里的集合数，加上 Alpha 的三个 osu 难度面板，别的难度节点不存在').toHaveLength(TITLES.length + 3)
    await expect(page.locator('.ss-row.active')).toHaveCount(1)
    await expect(page.locator('.ss-row.active [data-testid="row-version"]')).toHaveText('A Easy')
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('A Easy')
    await expect(page.locator('.ss-set.ss-row'), '集合面板不带 ss-row（否则 .ss-row.active 的计数会翻倍）').toHaveCount(0)
    for (const other of [BRAVO, CHARLIE, DELTA, ECHO]) {
      for (const diff of other.diffs) await expect(page.getByTestId('beatmap-row').filter({ hasText: diff.version }), `${diff.version} 不在 DOM 里`).toHaveCount(0)
    }
    // 集合面板的内容：标题、艺术家取集合元数据（存储顺序第一个难度，Q4），两行加色块条；不放按钮（Q1）。
    const alpha = setPanel(page, '43o Alpha')
    await expect(alpha.getByTestId('set-title')).toHaveText('43o Alpha')
    await expect(alpha.getByTestId('set-artist')).toHaveText('Mu Artist')
    await expect(alpha.getByTestId('set-spread')).toBeVisible()
    // 43v 之后色块条在展开的集合上可点：官方 `PanelBeatmapSet.SpreadDisplay : OsuAnimatedButton`（`PanelBeatmapSet.SpreadDisplay.cs:27`），
    // 点它 = `ScopeToBeatmapSet`（`:208`），只在集合展开且不处于「仅看这一集」时可用（`:214`）。Q1 的「不放按钮」说的是面板上的按钮，色块条不在其列。
    // 49p：面板自己是 `role="button"`，里面不能再放 `<button>`——色块条是 `span`（鼠标路径），键盘 / 读屏入口是面板后面紧跟的 `set-spread-key` 按钮（面板的兄弟）。
    await expect(alpha.getByTestId('set-spread'), 'Alpha 是展开的集合：色块条可点（官方 SpreadDisplay 可点）').toHaveClass(/is-actionable/)
    await expect(alpha.getByTestId('set-spread'), '色块条在面板里面，是 span，不是按钮（49p）').toHaveJSProperty('tagName', 'SPAN')
    await expect(alpha.locator('button'), '集合面板与分组标题上不放按钮（49p 之后色块条也不是按钮）').toHaveCount(0)
    await expect(page.getByTestId('set-spread-key'), '键盘 / 读屏入口：展开的集合有一颗，在面板之外').toHaveCount(1)
    // 难度面板的内容（R37）：ruleset 图标、难度名、谱师、星级显示、星级计数器；面板上没有按钮（官方 `PanelBeatmap.cs` 没有，动作在右键菜单里）。
    const row = diffRow(page, 'A Easy')
    await expect(row.getByTestId('ruleset-icon')).toHaveAttribute('data-mode', 'osu')
    // 原值 `'Cr-A'` → `/Cr-A$/`：340 第 2 项在套内难度面板加了「谱师」前缀（显示「谱师 Cr-A」，票面 340 第 2 项）；这里只断言谱师名。
    await expect(row.getByTestId('row-mapper')).toHaveText(/Cr-A$/)
    await expect(row.getByTestId('row-star')).toHaveText(/^\d+\.\d\d$/)
    await expect(row.getByTestId('star-counter-star')).toHaveCount(10)
    await expect(row.locator('button'), '难度面板上没有按钮（官方 PanelBeatmap.cs 没有）').toHaveCount(0)
    // 原值：`A Taiko Easy` 的 ruleset 图标 = taiko（混合列表）。301 之后 osu 视图里这一行不在 DOM，所以切到 taiko 视图再断言这一句（原断言不丢）。
    await expect(page.getByTestId('beatmap-row').filter({ hasText: 'A Taiko Easy' }), 'osu 视图里没有 taiko 难度（301）').toHaveCount(0)
    await switchMode(page, 'taiko')
    await expect(diffRow(page, 'A Taiko Easy').getByTestId('ruleset-icon')).toHaveAttribute('data-mode', 'taiko')
    expect(errors).toEqual([])
  })

  test('N2 展开与收起：点未展开的集合 = 选推荐难度并展开它、旧集合收起；点已展开的集合不收起，选中回到推荐难度（R15、R17、R22）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)
    const charlie = setPanel(page, '43o Charlie')

    await charlie.click()
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('C Solo')
    await expect(charlie).toHaveAttribute('aria-expanded', 'true')
    await expect(setPanel(page, '43o Alpha'), '旧集合收起').toHaveAttribute('aria-expanded', 'false')
    let all = await items(page)
    expect(expandedLabels(all, 'set')).toEqual(['43o Charlie'])
    expect(labelsOf(all, 'beatmap'), '旧集合的难度节点消失，只剩 Charlie 自己的一个').toEqual(['C Solo'])

    // Alpha 的推荐难度 = 显示顺序第一个 = A Easy：不是文件第一个（A Insane），也不是星级最低的（A Taiko Easy）。
    await setPanel(page, '43o Alpha').click()
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText(await recommended(ALPHA))
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('A Easy')
    all = await items(page)
    expect(expandedLabels(all, 'set')).toEqual(['43o Alpha'])
    expect(labelsOf(all, 'beatmap')).toEqual(await displayOrder(ALPHA))

    // 选第二个难度，再点已展开的 Alpha：不收起；选中回到推荐难度。
    await rowBody(diffRow(page, 'A Hard')).click() // 43n：点文字区，见 helpers/songSelect43o.ts 的 `rowBody`
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('A Hard')
    await expect(page.locator('.ss-row.active')).toHaveCount(1)
    await setPanel(page, '43o Alpha').click()
    await globalSettled(page)
    await expect(selectedVersion(page), '点集合面板重新选推荐难度').toHaveText('A Easy')
    await expect(setPanel(page, '43o Alpha'), '已展开的集合不收起').toHaveAttribute('aria-expanded', 'true')
    expect(labelsOf(await items(page), 'beatmap'), '难度面板仍在').toEqual(await displayOrder(ALPHA))
    await expect(page.locator('.ss-row.active [data-testid="row-version"]')).toHaveText('A Easy')

    // Echo（mania）：301 之后列表是 osu，先切到 mania 才看得见 Echo。推荐难度 = 星级低的那个（同 ruleset 内按星级）。
    await switchMode(page, 'mania')
    await setPanel(page, '43o Echo').click()
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText(await recommended(ECHO, 3))
    await expect(diffRow(page, 'E Key4').getByTestId('row-variant'), 'mania 难度面板的变体文字').toHaveText('[4K]')
    await expect(diffRow(page, 'E Key7').getByTestId('row-variant')).toHaveText('[7K]')
    expect(errors).toEqual([])
  })

  test('N3 顺序：集内 = ruleset 再星级；集间在 BPM 排序下 = 集合聚合最大值，且聚合不看筛选（R11）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)
    expect(labelsOf(await items(page), 'beatmap'), '集内顺序').toEqual(await displayOrder(ALPHA))

    await selectOption(page.getByTestId('sort-select'), 'bpm')
    // 聚合值取整个集合（含 taiko、mania 难度，官方 BPM 聚合不看模式），只留 osu 视图里看得见的集合。
    const byBpm = [...SETS].sort((a, b) => maxBpm(a) - maxBpm(b)).filter((s) => TITLES.includes(s.title)).map((s) => s.title)
    await expect.poll(async () => labelsOf(await items(page), 'set'), { message: 'BPM 排序：集间按聚合最大值升序' }).toEqual(byBpm)
    expect(byBpm.at(-1), 'Delta 的聚合最大值 240 最大，排最后').toBe('43o Delta')
    expect(labelsOf(await items(page), 'beatmap'), 'BPM 排序下集内顺序不变').toEqual(await displayOrder(ALPHA))

    // 筛掉 Delta 的高 BPM 难度（240）：Delta 还在（60 的那个通过），聚合不看筛选 ⇒ 位置不变。
    await page.getByTestId('search-input').fill('bpm<200')
    await expect(page.getByTestId('search-match-count')).toHaveText(`${DIFF_TOTAL - 1} 个匹配`)
    await expect.poll(async () => labelsOf(await items(page), 'set'), { message: '筛选之后集合位置不变' }).toEqual(byBpm)

    // 反方向：BPM 降序把整个官方顺序反过来，集内顺序仍是 ruleset 再星级（方向开关不管集内）。
    await page.getByTestId('search-input').fill('')
    await page.getByTestId('sort-direction').click()
    await expect.poll(async () => labelsOf(await items(page), 'set')).toEqual([...byBpm].reverse())
    expect(labelsOf(await items(page), 'beatmap'), '降序时集内顺序仍不变').toEqual(await displayOrder(ALPHA))
    expect(errors).toEqual([])
  })

  test('N4 分组折叠：同一时刻只展开一个分组；点已展开的标题全部收起；点标题不改选中（R14）；数量胶囊 = 集合数（R6）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)
    await selectOption(page.getByTestId('group-select'), 'artist')

    // 选中（A Easy）在分组 M 里 ⇒ M 展开、集合 Alpha 展开。
    await expect.poll(async () => labelsOf(await items(page), 'group')).toEqual(['M', 'N', 'X'])
    let all = await items(page)
    // 301：原值 ['2','2','2']（X 组里还有 Echo，mania）；osu 视图里 Echo 不在列表，X 组只剩 Foxtrot。
    expect(all.filter((i) => i.kind === 'group').map((i) => i.count), '数量胶囊 = 分组里的集合数（成组时，R6），不是难度数').toEqual(['2', '2', '1'])
    expect(expandedLabels(all, 'group')).toEqual(['M'])
    expect(labelsOf(all, 'set'), '只有展开的分组里有集合面板').toEqual(['43o Alpha', '43o Bravo'])
    expect(labelsOf(all, 'beatmap')).toEqual(await displayOrder(ALPHA))
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('A Easy')

    // 点 N：N 展开、M 收起；选中不变（A Easy 还在详情里，但它所在的分组收起了，没有高亮行）。
    await groupHeader(page, 'N').click()
    await expect(groupHeader(page, 'N')).toHaveAttribute('aria-expanded', 'true')
    await expect(groupHeader(page, 'M')).toHaveAttribute('aria-expanded', 'false')
    all = await items(page)
    expect(expandedLabels(all, 'group'), '同一时刻只有一个分组展开').toEqual(['N'])
    expect(labelsOf(all, 'set')).toEqual(['43o Charlie', '43o Delta'])
    expect(labelsOf(all, 'beatmap'), '集合的展开位不动（还指着 Alpha），N 里没有展开的集合').toEqual([])
    await globalSettled(page)
    await expect(selectedVersion(page), '点标题不改选中').toHaveText('A Easy')
    await expect(page.locator('.ss-row.active')).toHaveCount(0)

    // 再点 N：全部收起。
    await groupHeader(page, 'N').click()
    await expect(groupHeader(page, 'N')).toHaveAttribute('aria-expanded', 'false')
    all = await items(page)
    expect(expandedLabels(all, 'group')).toEqual([])
    expect(all.filter((i) => i.kind !== 'group'), '全部收起：只剩三个分组标题').toEqual([])
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('A Easy')

    // 点 M（选中项所在的分组）：展开后选中项重新可见、带高亮。
    await groupHeader(page, 'M').click()
    await expect(groupHeader(page, 'M')).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.ss-row.active [data-testid="row-version"]')).toHaveText('A Easy')
    expect(errors).toEqual([])
  })

  test('N5 选中跟随与筛选保留：选中到别的分组 ⇒ 新组展开、旧组收起；筛选后展开的集合与分组保留，选中难度被筛掉时无高亮、详情保留（R17、R19）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)

    // 默认结构：选 A Insane（星级 6.87），筛掉星级 ≥ 6 的难度：Alpha 仍展开，剩 2 个 osu 难度（301：原为 3 个，含 taiko）、没有高亮行，详情仍是 A Insane。
    await rowBody(diffRow(page, 'A Insane')).click()
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('A Insane')
    await page.getByTestId('search-input').fill('star<6')
    // 301：原值 ['A Easy','A Hard','A Taiko Easy']；osu 视图里 A Taiko Easy 不在列表，只剩 osu 的两个。
    await expect.poll(async () => labelsOf(await items(page), 'beatmap')).toEqual(['A Easy', 'A Hard'])
    await expect(setPanel(page, '43o Alpha'), '集合仍展开').toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.ss-row.active'), '选中难度被筛掉：没有高亮行').toHaveCount(0)
    await globalSettled(page)
    await expect(selectedVersion(page), '详情保留（官方 CurrentSelection 不因筛掉而重置）').toHaveText('A Insane')
    await expect(setPanel(page, '43o Charlie'), 'Charlie 只有一个 6.87 的难度，整集被筛掉').toHaveCount(0)
    await page.getByTestId('search-input').fill('')
    await expect(page.getByTestId('search-match-count')).toHaveText(`${DIFF_TOTAL} 个匹配`)
    await expect(page.locator('.ss-row.active [data-testid="row-version"]'), '清掉筛选：选中难度回来，仍高亮').toHaveText('A Insane')

    // 分组（艺术家）下同样保留：先分组（选中项 A Insane 在 M ⇒ M、Alpha 展开），再筛：M 与 Alpha 都仍展开，没有高亮行。
    await selectOption(page.getByTestId('group-select'), 'artist')
    await expect.poll(async () => expandedLabels(await items(page), 'group')).toEqual(['M'])
    await expect(setPanel(page, '43o Alpha')).toHaveAttribute('aria-expanded', 'true')
    await page.getByTestId('search-input').fill('star<6')
    // 301：原值 ['A Easy','A Hard','A Taiko Easy']；osu 视图里 A Taiko Easy 不在列表，只剩 osu 的两个。
    await expect.poll(async () => labelsOf(await items(page), 'beatmap')).toEqual(['A Easy', 'A Hard'])
    expect(expandedLabels(await items(page), 'group'), '分组 M 仍展开（存储 anchor 记着选中项所在的分组）').toEqual(['M'])
    await expect(setPanel(page, '43o Alpha')).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.ss-row.active')).toHaveCount(0)
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('A Insane')
    await page.getByTestId('search-input').fill('')
    await expect(page.getByTestId('search-match-count')).toHaveText(`${DIFF_TOTAL} 个匹配`)
    await expect(page.locator('.ss-row.active [data-testid="row-version"]')).toHaveText('A Insane')

    // 选中跟随：M 展开时 F2 取样限制在 M（记下 A Insane，池 [Bravo] ⇒ B Normal）；点 X 标题、再点 Foxtrot ⇒ 选中进了 X；
    // Shift+F2 回到历史里最后一条（A Insane，在 M）⇒ 新组 M 展开、旧组 X 收起。
    await queueRandom(page, 0.99)
    await page.keyboard.press('F2')
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('B Normal')
    await groupHeader(page, 'X').click()
    await expect(groupHeader(page, 'X')).toHaveAttribute('aria-expanded', 'true')
    await expect(groupHeader(page, 'M')).toHaveAttribute('aria-expanded', 'false')
    await setPanel(page, '43o Foxtrot').click()
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText(await recommended(FOXTROT))
    await expect(groupHeader(page, 'X')).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Shift+F2')
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('A Insane')
    await expect(groupHeader(page, 'M'), '选中跟到 M：M 展开').toHaveAttribute('aria-expanded', 'true')
    await expect(groupHeader(page, 'X'), '旧组 X 收起').toHaveAttribute('aria-expanded', 'false')
    await expect(setPanel(page, '43o Alpha')).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.ss-row.active [data-testid="row-version"]')).toHaveText('A Insane')
    expect(expandedLabels(await items(page), 'group')).toEqual(['M'])
    expect(errors).toEqual([])
  })

  test('N5b 运行时探针（MutationObserver）：一串跨分组的操作里，任何一批 DOM 变更之后——高亮行的分组与集合都展开，且同一时刻至多一个分组、一个集合展开', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)
    await selectOption(page.getByTestId('group-select'), 'artist')
    await expect.poll(async () => expandedLabels(await items(page), 'group')).toEqual(['M'])
    await page.getByTestId('beatmap-sets').evaluate((list) => {
      const w = globalThis as { __ow43oBatches?: number; __ow43oActiveBatches?: number; __ow43oVirtualizedBatches?: number; __ow43oViolations?: string[] }
      w.__ow43oBatches = 0
      w.__ow43oActiveBatches = 0
      w.__ow43oVirtualizedBatches = 0
      w.__ow43oViolations = []
      const check = () => {
        w.__ow43oBatches!++
        const headers = [...list.querySelectorAll<HTMLElement>('[data-testid="group-header"]')]
        const sets = [...list.querySelectorAll<HTMLElement>('[data-testid="beatmap-set"]')]
        const expandedGroups = headers.filter((h) => h.getAttribute('aria-expanded') === 'true')
        const expandedSets = sets.filter((s) => s.getAttribute('aria-expanded') === 'true')
        if (expandedGroups.length > 1) w.__ow43oViolations!.push(`同时展开 ${expandedGroups.length} 个分组`)
        if (expandedSets.length > 1) w.__ow43oViolations!.push(`同时展开 ${expandedSets.length} 个集合`)
        const active = list.querySelector<HTMLElement>('.ss-row.active')
        if (!active) return
        w.__ow43oActiveBatches!++
        // 往前找最近的集合面板与分组标题（DOM 顺序 = 显示顺序）。
        // 列表是虚拟化的（官方同样只显示视口 ± 预载距离内的面板，`Graphics/Carousel/Carousel.cs:1052-1105`，`BeatmapCarousel.cs:98`）：
        // 列表滚下去之后，高亮行还在上方的预留里，它的集合面板、分组标题已经在挂载窗口之上、没有挂载。往前走到首部 spacer（第一个不是面板的元素）还没找到
        // ⇒ 只有 spacer 有高度（上面确实有被省掉的项）才算「没挂载」，否则仍是违规。
        let node: Element | null = active.previousElementSibling
        let set: Element | null = null
        let group: Element | null = null
        let virtualizedAbove = false
        while (node) {
          // 49p：展开的集合面板后面紧跟着色块条的键盘入口（不占版面的按钮），它不是面板也不是首部 spacer，往前走时跳过它。
          if ((node as HTMLElement).dataset?.testid === 'set-spread-key') {
            node = node.previousElementSibling
            continue
          }
          const kind = (node as HTMLElement).dataset?.panelKind
          if (kind === undefined) {
            virtualizedAbove = node.getBoundingClientRect().height > 0
            break
          }
          if (!set && kind === 'set') set = node
          if (kind === 'group') {
            group = node
            break
          }
          node = node.previousElementSibling
        }
        if (virtualizedAbove) w.__ow43oVirtualizedBatches!++
        if (set ? set.getAttribute('aria-expanded') !== 'true' : !virtualizedAbove) w.__ow43oViolations!.push('高亮行所在的集合没有展开')
        if (group ? group.getAttribute('aria-expanded') !== 'true' : !virtualizedAbove) w.__ow43oViolations!.push('高亮行所在的分组没有展开')
      }
      new MutationObserver(check).observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-expanded', 'class'] })
    })

    // 一串操作：随机（限展开的分组）、点标题换组、点集合、回退、收起再展开、筛选、清筛选。
    await queueRandom(page, 0.99)
    await page.keyboard.press('F2')
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('B Normal')
    await groupHeader(page, 'N').click()
    await setPanel(page, '43o Delta').click()
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText(await recommended(DELTA))
    await groupHeader(page, 'N').click() // 收起
    await groupHeader(page, 'N').click() // 展开：选中项重新可见
    await expect(page.locator('.ss-row.active')).toHaveCount(1)
    await page.keyboard.press('Shift+F2') // 历史里只有 F2 记下的 A Easy
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('A Easy')
    // 把列表滚到底（滚轮、拖滚动条都会到这里）：M 标题与 Alpha 面板滚出挂载窗口，高亮行 A Easy 留在视口上方的预留里、不在屏幕上。
    // 不写这一步，下一行点 X 也会间歇地走到这里：居中 A Easy 的动画走完时 X 标题下缘露出列表底边，Playwright 点击前的 scrollIntoViewIfNeeded
    // 就把列表滚到底；机器越慢，动画越常在点击前走完，所以这条以前远端时红时绿。写成固定的一步，让探针每次都检查这个状态。
    await settle(page)
    await page.getByTestId('beatmap-sets').evaluate((list) => {
      list.scrollTop = list.scrollHeight
    })
    await frames(page, 4)
    await groupHeader(page, 'X').click()
    // 301：原为点 Echo（mania，同在 X 组）。osu 视图里 X 组只剩 Foxtrot，同样是 X 组里的一个集合，换它来走同一条路径。
    await setPanel(page, '43o Foxtrot').click()
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText(await recommended(FOXTROT))
    await page.getByTestId('search-input').fill('star<1.2')
    await frames(page, 6)
    await page.getByTestId('search-input').fill('')
    await frames(page, 6)
    await page.getByTestId('sort-direction').click()
    await frames(page, 6)
    await settle(page)

    const result = await page.evaluate(() => {
      const w = globalThis as { __ow43oBatches?: number; __ow43oActiveBatches?: number; __ow43oVirtualizedBatches?: number; __ow43oViolations?: string[] }
      return { batches: w.__ow43oBatches!, active: w.__ow43oActiveBatches!, virtualized: w.__ow43oVirtualizedBatches!, violations: [...new Set(w.__ow43oViolations!)] }
    })
    expect(result.batches, '探针确实收到了变更批次').toBeGreaterThan(10)
    expect(result.active, '探针确实在「有高亮行」的状态下检查过').toBeGreaterThan(5)
    expect(result.virtualized, '探针确实在「高亮行的集合与分组滚出挂载窗口」的状态下检查过（滚到底那一步）').toBeGreaterThan(0)
    expect(result.violations).toEqual([])
    expect(errors).toEqual([])
  })

  test('N6 随机取样：有分组展开时 Next 只在它里面取；全部收起时可落在任意分组；Previous 不受展开分组限制（R31、R32、R33）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)
    await selectOption(page.getByTestId('group-select'), 'artist')
    await expect.poll(async () => expandedLabels(await items(page), 'group')).toEqual(['M'])
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('A Easy')

    // M 展开：池 = M 里的集合 [Alpha, Bravo]，Alpha（当前、已访问）排除 ⇒ [Bravo]；0.99 ⇒ Bravo。不限制时池 = 另外 5 个集合，0.99 ⇒ 最后一个 Foxtrot。
    await queueRandom(page, 0.99)
    await page.keyboard.press('F2')
    await globalSettled(page)
    await expect(selectedVersion(page), '只在展开的分组 M 里取样').toHaveText(await recommended(BRAVO))
    await expect(groupHeader(page, 'M')).toHaveAttribute('aria-expanded', 'true')

    // 全部收起：池 = 全部集合去掉已访问的 {Alpha, Bravo} = [Charlie, Delta, Echo, Foxtrot]；0.99 ⇒ 第 4 个 Foxtrot（在 X）。
    await groupHeader(page, 'M').click()
    await expect(groupHeader(page, 'M')).toHaveAttribute('aria-expanded', 'false')
    await queueRandom(page, 0.99)
    await page.keyboard.press('F2')
    await globalSettled(page)
    await expect(selectedVersion(page), '全部收起：落在池末的 Foxtrot').toHaveText(await recommended(FOXTROT))
    await expect(groupHeader(page, 'X')).toHaveAttribute('aria-expanded', 'true')

    // 点 N（X 收起、N 展开，选中不动）；Shift+F2 回退到历史里最后一条（Bravo，在 M）——不受展开分组 N 限制。
    await groupHeader(page, 'N').click()
    await expect(groupHeader(page, 'N')).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Shift+F2')
    await globalSettled(page)
    await expect(selectedVersion(page), 'Previous 不限制在展开的分组').toHaveText(await recommended(BRAVO))
    await expect(groupHeader(page, 'M')).toHaveAttribute('aria-expanded', 'true')
    expect(errors).toEqual([])
  })

  test('N7 面板高度随 u：分组标题 54u、集合面板 72u、集内难度 45u、单独难度 72u（四档视口）；内容总高 = 首部 + 各面板高之和 + 尾部；面板首尾相接', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await openLibrary(page)
    await selectOption(page.getByTestId('group-select'), 'artist')
    await expect.poll(async () => expandedLabels(await items(page), 'group')).toEqual(['M'])
    // 此刻可见：3 个分组标题、M 里 2 个集合面板、Alpha 展开的 3 个集内难度（301：osu 视图，原为 4 个，含 taiko 那个）。

    const viewports = [
      { width: 1024, height: 768 },
      { width: 1280, height: 720 },
      { width: 1920, height: 1080 },
      { width: 2560, height: 1440 },
    ]
    for (const vp of viewports) {
      await page.setViewportSize(vp)
      const o = official(vp.width, vp.height)
      const expected = { group: quantise(PANEL_UNITS.group * o.u), set: quantise(PANEL_UNITS.set * o.u), beatmap: quantise(PANEL_UNITS.beatmap * o.u), standalone: quantise(PANEL_UNITS.standalone * o.u) }
      await expect.poll(async () => Math.abs((await items(page)).find((i) => i.kind === 'group')!.height - expected.group), { message: `${vp.width}x${vp.height} 等布局随视口更新` }).toBeLessThan(LAYOUT * 1.5)
      await panelsSettled(page) // 43n：视口变了之后面板用约 500 ms 滑到新位置（位置阻尼），停下之后再量
      const all = await items(page)
      for (const item of all) near(`${vp.width}x${vp.height} ${item.kind}「${item.label}」高度`, item.height, expected[item.kind as keyof typeof expected], LAYOUT)
      expect(new Set(all.map((i) => i.kind)), '四种里本状态有三种').toEqual(new Set(['group', 'set', 'beatmap']))
      // 相邻面板之间隔着官方的面板间距（43n：`GetSpacingBetweenPanels`，难度按集合聚在一起的结构；单位 u，负数 = 重叠）。
      const gapUnits = officialGapsUnits(all.map(panelInfo), true)
      for (let i = 1; i < all.length; i++) near(`${vp.width}x${vp.height} 第 ${i} 个面板顶 = 上一个的底 + 间距 ${gapUnits[i]}u`, all[i]!.top, all[i - 1]!.top + all[i - 1]!.height + quantise(gapUnits[i]! * o.u), 2 * LAYOUT)
      // 内容总高 = 首部留白 + 全部可见面板的高之和 + 面板间距之和 + 尾部留白（虚拟化只挂载一部分，其余是 spacer，总和不变）。
      const g = await listGeometry(page)
      const sum = 3 * expected.group + 2 * expected.set + 3 * expected.beatmap + officialGapSumUnits(all.map(panelInfo), true) * o.u
      near(`${vp.width}x${vp.height} scrollHeight = 首部 + ${sum.toFixed(2)} + 尾部`, g.scrollHeight, g.head + sum + g.tail, 1.5)
      // 尾部留白取决于最后一项：最后一项是分组标题（54u），尾部 = min(vhh + 55u, 滚动口高 − 54u)（136：滚动元素带下出血 55u，未夹取时尾部 = vhh + BleedBottom）。
      near(`${vp.width}x${vp.height} 尾部留白`, g.tail, Math.max(0, Math.min(o.vhh + o.bleedBottom, g.clientHeight - expected.group)), 1.5)
    }

    // 单独成行：排序成「按星级」——每个难度一行，72u，没有集合面板、没有分组标题。
    await page.setViewportSize({ width: 1280, height: 720 })
    await selectOption(page.getByTestId('group-select'), 'none')
    await selectOption(page.getByTestId('sort-select'), 'difficulty')
    await expect.poll(async () => (await items(page)).some((i) => i.kind === 'standalone')).toBe(true)
    const o = official(1280, 720)
    const flat = await items(page)
    expect(new Set(flat.map((i) => i.kind))).toEqual(new Set(['standalone']))
    for (const item of flat) near('单独难度高度 = 72u', item.height, quantise(72 * o.u), LAYOUT)
    const g = await listGeometry(page)
    // 43n：难度各自成行时，间距 = 选中项的上下各 6u、其余 −3u（`GetSpacingBetweenPanels`）；选中项在表里的位置决定有几个 6u。
    const flatGapUnits = officialGapSumUnits(await flatPanels(page, DIFF_TOTAL), false)
    near(`单独成行：scrollHeight = 首部 + ${DIFF_TOTAL} × 72u + 间距 ${flatGapUnits}u + 尾部`, g.scrollHeight, g.head + DIFF_TOTAL * quantise(72 * o.u) + flatGapUnits * o.u + g.tail, 1.5)
    expect(errors).toEqual([])
  })

  test('N8 居中与回落：点集合 ⇒ 选中的难度面板（45u）居中；点标题收起 ⇒ 标题居中，展开含选中项的分组 ⇒ 选中项居中；选中被筛掉 ⇒ 回落到展开集合的顶，再回落到分组的顶；居中是动画（R14、R27）', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await openLibrary(page)
    const o = official(1280, 720)
    const SCROLL = 1 // scrollTop 取整误差（≤ 0.5）与量化的余量

    // ① 点一个多难度集合：选中它的推荐难度（45u 的难度面板）居中——统一按 72u 一半算会差 13.5u。
    //    301：原为点 Echo（mania，两个难度，选 E Key4）；osu 视图里 Echo 不在列表，换 Foxtrot（osu 多难度集合），同一个几何断言。
    await setPanel(page, '43o Foxtrot').click()
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText(await recommended(FOXTROT))
    await settle(page)
    let g = await listGeometry(page)
    near('点集合后：选中难度面板中心 = 居中线', await centreOfActive(page), centreLine(g, o), SCROLL + LAYOUT * 2)

    // ②a 展开 / 收起不是「显示项变了」（R29）：用户没有动过滚动条（上一步是程序居中、`userScrolling` 为假），点另一个集合——居中仍是动画。
    //     触发 2（模型变化 ⇒ 立即居中，仅当不在用户滚动）依赖的是模型；绑到可见层时，这一步的展开 / 收起会触发立即居中，一步到位。
    const animation = page.getByTestId('beatmap-sets').evaluate(
      (el) =>
        new Promise<number[]>((resolve) => {
          const seen: number[] = []
          let still = 0
          let moved = false
          const step = () => {
            const last = seen.at(-1)
            seen.push(el.scrollTop)
            if (last !== undefined && last !== el.scrollTop) moved = true
            still = last === el.scrollTop ? still + 1 : 0
            if ((moved && still >= 8) || seen.length > 900) resolve(seen)
            else requestAnimationFrame(step)
          }
          requestAnimationFrame(step)
        }),
    )
    await setPanel(page, '43o Alpha').click()
    const seqA = [...new Set(await animation)]
    expect(seqA.length, `用户没滚过时点另一个集合，居中也是动画：scrollTop 序列 ${JSON.stringify(seqA.slice(0, 12))}`).toBeGreaterThanOrEqual(4)
    await settle(page)
    await setPanel(page, '43o Foxtrot').click()
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText(await recommended(FOXTROT))
    await settle(page)

    // ② 居中是动画：滚回顶部（用户滚动），再点 Alpha（它的选中难度离顶部滚动位置有一段距离）——scrollTop 序列有多个不同值、逐帧逼近。
    await page.getByTestId('beatmap-sets').evaluate((el) => (el.scrollTop = 0))
    await settle(page)
    const samples = page.getByTestId('beatmap-sets').evaluate(
      (el) =>
        new Promise<number[]>((resolve) => {
          const seen: number[] = []
          let still = 0
          let moved = false
          const step = () => {
            const last = seen.at(-1)
            seen.push(el.scrollTop)
            if (last !== undefined && last !== el.scrollTop) moved = true
            still = last === el.scrollTop ? still + 1 : 0
            // 先等它动起来（点击在采样开始之后才发生），再等它停下。
            if ((moved && still >= 8) || seen.length > 900) resolve(seen)
            else requestAnimationFrame(step)
          }
          requestAnimationFrame(step)
        }),
    )
    await setPanel(page, '43o Alpha').click()
    const seq = [...new Set(await samples)]
    expect(seq.length, `点集合触发的居中是动画（不是一步到位）：scrollTop 序列 ${JSON.stringify(seq.slice(0, 12))}`).toBeGreaterThanOrEqual(4)
    await settle(page)
    g = await listGeometry(page)
    near('点 Alpha 后：选中难度面板中心 = 居中线', await centreOfActive(page), centreLine(g, o), SCROLL + LAYOUT * 2)

    // ③ 分组：选中项所在的分组 M 展开。点 M 的标题收起 ⇒ 标题居中；再点展开 ⇒ 选中项居中（R14 把滚动焦点拉回选中项）。
    await selectOption(page.getByTestId('group-select'), 'artist')
    await expect.poll(async () => expandedLabels(await items(page), 'group')).toEqual(['M'])
    await settle(page)
    await groupHeader(page, 'M').click()
    await expect(groupHeader(page, 'M')).toHaveAttribute('aria-expanded', 'false')
    await settle(page)
    g = await listGeometry(page)
    let box = await groupHeader(page, 'M').boundingBox()
    near('收起后：分组标题中心 = 居中线', box!.y + box!.height / 2, centreLine(g, o), SCROLL + LAYOUT * 2)
    await groupHeader(page, 'M').click()
    await expect(groupHeader(page, 'M')).toHaveAttribute('aria-expanded', 'true')
    await settle(page)
    g = await listGeometry(page)
    near('展开含选中项的分组：选中项居中（不是标题）', await centreOfActive(page), centreLine(g, o), SCROLL + LAYOUT * 2)

    // ④ 回落一：选中 A Easy，筛掉 star<3 的难度（A Easy、A Taiko Easy）——A Easy 被筛掉但 Alpha 还在（Hard、Insane）⇒ 回落到展开集合的顶。
    await selectOption(page.getByTestId('group-select'), 'none')
    await expect.poll(async () => (await items(page)).some((i) => i.kind === 'group')).toBe(false)
    await settle(page)
    await page.getByTestId('search-input').fill('star>3')
    await expect.poll(async () => labelsOf(await items(page), 'beatmap')).toEqual(['A Hard', 'A Insane'])
    await settle(page)
    g = await listGeometry(page)
    box = await setPanel(page, '43o Alpha').boundingBox()
    near('选中被筛掉、集合还在：展开集合的顶落在居中线', box!.y, centreLine(g, o), SCROLL + LAYOUT * 2)

    // ⑤ 回落二：分组下，筛成「谱师含 Zed」（Bravo、Charlie、Delta；Alpha 整集消失，展开的集合不在了，但分组 M 还有 Bravo）
    //    ⇒ 回落到展开分组 M 的标题顶。可见集合不止一个，所以不会触发单结果自动选，选中保留在详情里。
    await page.getByTestId('search-input').fill('')
    await selectOption(page.getByTestId('group-select'), 'artist')
    await expect.poll(async () => expandedLabels(await items(page), 'group')).toEqual(['M'])
    await page.getByTestId('search-input').fill('Zed')
    await expect.poll(async () => labelsOf(await items(page), 'set')).toEqual(['43o Bravo'])
    await settle(page)
    g = await listGeometry(page)
    box = await groupHeader(page, 'M').boundingBox()
    await globalSettled(page)
    await expect(selectedVersion(page), '选中保留在详情里（没有单结果自动选）').toHaveText('A Easy')
    expect(expandedLabels(await items(page), 'group'), '分组 M 仍展开（它还有 Bravo）').toEqual(['M'])
    near('展开集合不在了：展开分组标题的顶落在居中线', box!.y, centreLine(g, o), SCROLL + LAYOUT * 2)
    expect(errors).toEqual([])
  })

  test('N9 色块（R35、R36）：个数 = 难度数、按 ruleset 再星级排序、颜色 = 独立按线性 RGB 重算、被筛掉的 5×10 且半透明、通过的 > 12 个只显数字', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await openLibrary(page)
    const o = official(1280, 720)
    const tokens = await starTokens(page)
    const stars = await fixtureStars()
    expect(tokens, '13 个 --star-i 令牌').toHaveLength(13)

    // Alpha 展开着：色块 = osu 视图里的三个难度，按星级升序。301：原值 4 个色块、顺序 = ruleset 再星级（osu 三个升序，再 taiko）；
    // taiko 那一块在 osu 视图里不列出，跨模式的 ruleset 顺序由单测 songSelectFilterOrder.test.mts 覆盖。
    const selector = '[data-testid="beatmap-set"][aria-expanded="true"] [data-testid="set-spread-chip"]'
    let chips = await chipRgb(page, selector)
    const order = await displayOrder(ALPHA)
    expect(chips).toHaveLength(3)
    chips.forEach((c, i) => near(`色块 ${i}（${order[i]}）星级`, c.star, stars.get(order[i]!)!, 1e-6))
    expect(chips.map((c) => c.visible), '全部通过筛选').toEqual(['true', 'true', 'true'])
    for (const [i, c] of chips.entries()) {
      near(`色块 ${i} 宽 = 7u`, c.width, 7 * o.u, 0.5)
      near(`色块 ${i} 高 = 12u`, c.height, 12 * o.u, 0.5)
      near(`色块 ${i} 不透明`, c.opacity, 1, 1e-6)
      const want = expectedStarRgb(c.star, tokens)
      for (const k of [0, 1, 2]) near(`色块 ${i}（${c.star.toFixed(2)}★）通道 ${'RGB'[k]} = 线性 RGB 独立重算`, c.rgb[k], want[k]!, 2)
    }
    // 取色确实在线性 RGB 里做：浏览器把 `color-mix(in srgb-linear, …)` 的计算值序列化成 `color(srgb-linear …)`——落在两个令牌之间的色块都是这个形式；
    // 在 `in srgb` 里混的会序列化成 `rgb(…)` 或 `color(srgb …)`。
    const between = chips.filter((c) => {
      const p = roundStar(c.star)
      return SPECTRUM.some((s, i) => i < SPECTRUM.length - 1 && p > s && p < SPECTRUM[i + 1]!)
    })
    expect(between.length, '至少一个色块落在两个断点之间，否则「线性 RGB」没有判别力').toBeGreaterThan(0)
    for (const c of between) expect(c.raw, `星级 ${c.star.toFixed(2)} 的色块是 srgb-linear 混色的计算值`).toMatch(/^color\(srgb-linear /)
    // 色块各不相同（颜色不是恒定的）。
    expect(new Set(chips.map((c) => c.rgb.join(','))).size, '三个 osu 难度的颜色互不相同（原为四个）').toBe(3)

    // 色块条的图标段：osu 视图里只有 osu 一段（原为 osu、taiko 两段）。
    await expect(setPanel(page, '43o Alpha').locator('[data-testid="set-spread"] [data-testid="ruleset-icon"]')).toHaveCount(1)

    // 筛选：star>3 ⇒ A Easy 没通过（5×10、半透明），其余 osu 难度通过（7×12、不透明）；总数 ≤ 12 所以未通过的块照画。
    // 301：原为 A Easy 与 A Taiko Easy 两块没通过；taiko 那块在 osu 视图里不列出。
    await page.getByTestId('search-input').fill('star>3')
    await expect.poll(async () => (await chipRgb(page, selector)).filter((c) => c.visible === 'false').length).toBe(1)
    chips = await chipRgb(page, selector)
    expect(chips).toHaveLength(3)
    const passing = new Set((await displayOrder(ALPHA)).filter((v) => stars.get(v)! > 3))
    ;(await displayOrder(ALPHA)).forEach((v, i) => {
      const c = chips[i]!
      const visible = passing.has(v)
      expect(c.visible, `${v} 通过筛选？`).toBe(String(visible))
      near(`${v} 宽`, c.width, (visible ? 7 : 5) * o.u, 0.5)
      near(`${v} 高`, c.height, (visible ? 12 : 10) * o.u, 0.5)
      near(`${v} 不透明度`, c.opacity, visible ? 1 : 0.5, 1e-6)
    })

    // Charlie 单难度：一个色块（osu 视图）。
    await page.getByTestId('search-input').fill('')
    await expect(page.getByTestId('search-match-count')).toHaveText(`${DIFF_TOTAL} 个匹配`)
    await expect(setPanel(page, '43o Charlie').getByTestId('set-spread-chip')).toHaveCount(1)
    // Echo 两个 mania 难度：两个色块、一个图标段。301：列表只列当前模式，切到 mania 才看得见 Echo。
    await switchMode(page, 'mania')
    await expect(setPanel(page, '43o Echo').getByTestId('set-spread-chip')).toHaveCount(2)
    await expect(setPanel(page, '43o Echo').locator('[data-testid="ruleset-icon"]')).toHaveCount(1)

    // Foxtrot：13 个难度全部通过 ⇒ 「通过的数量 > 12」只显数字 13，没有圆块；总数 13 > 12 ⇒ 未通过的块也不画。
    // 301：Foxtrot 是 osu，先切回 osu（上面切到了 mania 看 Echo）。
    await switchMode(page, 'osu')
    await setPanel(page, '43o Foxtrot').click()
    await expect(setPanel(page, '43o Foxtrot')).toHaveAttribute('aria-expanded', 'true')
    await expect(setPanel(page, '43o Foxtrot').getByTestId('set-spread-chip'), '通过的 > 12 个：不画圆块').toHaveCount(0)
    await expect(setPanel(page, '43o Foxtrot').getByTestId('set-spread-count')).toHaveText('13')
    expect(errors).toEqual([])
  })

  test('N9b 星级胶囊与 ruleset 图标的字色：纯黑或纯白，等于「对胶囊底色对比度高的那一档」，且 ≥ 4.5:1（PILLTONE-6035）', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await openLibrary(page)
    // 独立判据（不 import 产品）：读胶囊 / 图标自己的计算后背景色与文字色，算相对亮度，黑白两档里对比度高的一档就是预期；
    // 夹具覆盖三类底色：深档（Alpha 1.0–6.9、Bravo、Charlie 6.87 亮橄榄）、浅档（Delta 的 D Fast 8.86 深紫），Foxtrot 13 个难度 1.2–4.8。
    const read = () =>
      page.evaluate(() => {
        const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        const parse = (raw: string): [number, number, number] => {
          const nums = (raw.match(/-?[0-9.]+(?:e-?[0-9]+)?/g) ?? []).map(Number)
          const enc = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)
          if (raw.startsWith('color(srgb-linear')) return [enc(nums[0]!) * 255, enc(nums[1]!) * 255, enc(nums[2]!) * 255]
          if (raw.startsWith('color(srgb')) return [nums[0]! * 255, nums[1]! * 255, nums[2]! * 255]
          return [nums[0]!, nums[1]!, nums[2]!]
        }
        const lum = (c: number[]) => 0.2126 * lin(c[0]! / 255) + 0.7152 * lin(c[1]! / 255) + 0.0722 * lin(c[2]! / 255)
        const out: Array<{ what: string; star: string; bg: number[]; text: string; textAlpha: number; ratio: number; expected: string }> = []
        for (const row of document.querySelectorAll('[data-testid="beatmap-row"]')) {
          const pill = row.querySelector('[data-testid="row-star"]') as HTMLElement | null
          const icon = row.querySelector('.ss-diff-icon') as HTMLElement | null
          for (const [what, el] of [['胶囊', pill], ['图标', icon]] as const) {
            if (!el) continue
            const cs = getComputedStyle(el)
            const bg = parse(cs.backgroundColor)
            const l = lum(bg)
            const black = (l + 0.05) / 0.05
            const white = 1.05 / (l + 0.05)
            const text = parse(cs.color)
            // Chromium 把半透明颜色序列化成 `rgba(r, g, b, a)`（逗号写法）；`rgb(r g b / a)`（斜杠写法）也兼容。不透明时没有 alpha 分量。
            const alphaMatch = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/.exec(cs.color) ?? /\/\s*([\d.]+)\s*\)$/.exec(cs.color)
            const alpha = Number(alphaMatch?.[1] ?? 1)
            const tl = lum(text)
            out.push({
              what,
              star: row.querySelector('[data-testid="row-star"]')?.textContent ?? '',
              bg: bg.map((v) => Math.round(v)),
              text: text.map((v) => Math.round(v)).join(','),
              textAlpha: alpha,
              ratio: (Math.max(l, tl) + 0.05) / (Math.min(l, tl) + 0.05),
              expected: white > black ? '255,255,255' : '0,0,0',
            })
          }
        }
        return out
      })

    const seen = new Set<string>()
    let darkCount = 0
    let lightCount = 0
    for (const title of ['43o Alpha', '43o Charlie', '43o Delta', '43o Foxtrot']) {
      await setPanel(page, title).first().click()
      await expect(setPanel(page, title).first()).toHaveAttribute('aria-expanded', 'true')
      await settle(page)
      for (const r of await read()) {
        const key = `${r.what}:${r.star}:${r.bg.join(',')}`
        if (seen.has(key)) continue
        seen.add(key)
        expect(r.textAlpha, `${r.what} ${r.star}：字色不透明`).toBe(1)
        expect(r.text, `${r.what} ${r.star}（底色 ${r.bg}）：字色应是对比度高的那一档`).toBe(r.expected)
        expect(r.ratio, `${r.what} ${r.star}：对比度 ${r.ratio.toFixed(3)}`).toBeGreaterThanOrEqual(4.5)
        if (r.text === '0,0,0') darkCount++
        else lightCount++
      }
    }
    expect(darkCount, '夹具里要有用深字的胶囊 / 图标').toBeGreaterThan(0)
    expect(lightCount, '夹具里要有用浅字的胶囊 / 图标（D Fast 8.86 星，深紫底）——否则这条用例分辨不出「一律黑字」').toBeGreaterThan(0)
    expect(errors).toEqual([])
  })

  test('N10 排序 × 分组：哪些组合成集合面板、哪些单独成行（R1；完整 80 格表在单测）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)
    const kindsNow = async () => new Set((await items(page)).map((i) => i.kind))
    const apply = async (sort: string, group: string) => {
      await selectOption(page.getByTestId('sort-select'), sort)
      await selectOption(page.getByTestId('group-select'), group)
      await frames(page, 4)
    }
    await apply('title', 'none')
    expect(await kindsNow(), '标题 × 不分组 ⇒ 集合面板').toEqual(new Set(['set', 'beatmap']))
    await apply('difficulty', 'none')
    await expect.poll(kindsNow, { message: '按星级 × 不分组 ⇒ 单独成行' }).toEqual(new Set(['standalone']))
    await apply('title', 'difficulty')
    await expect.poll(kindsNow, { message: '标题 × 按星级分组 ⇒ 单独成行（加分组标题）' }).toEqual(new Set(['group', 'standalone']))
    await apply('lastPlayed', 'lastPlayed')
    await expect.poll(kindsNow, { message: '最近游玩 × 最近游玩 ⇒ 单独成行' }).toEqual(new Set(['group', 'standalone']))
    await apply('lastPlayed', 'none')
    await expect.poll(kindsNow, { message: '最近游玩 × 不分组 ⇒ 集合面板（只有「同为最近游玩」才拆）' }).toEqual(new Set(['set', 'beatmap']))
    await apply('artist', 'artist')
    await expect.poll(kindsNow, { message: '艺术家 × 艺术家分组 ⇒ 集合面板（加分组标题）' }).toEqual(new Set(['group', 'set', 'beatmap']))
    // 单独成行时分组标题的数量 = 难度数（R6）：按星级分组，每个区间里的难度数之和 = 全部。
    await apply('title', 'difficulty')
    await expect.poll(kindsNow).toEqual(new Set(['group', 'standalone']))
    // 收起展开的那个分组，只剩分组标题（虚拟化下才能一次读到全部标题）。
    const open = (await items(page)).find((i) => i.kind === 'group' && i.expanded)
    if (open) await groupHeader(page, open.label).click()
    await expect.poll(async () => (await items(page)).every((i) => i.kind === 'group')).toBe(true)
    const counts = (await items(page)).filter((i) => i.kind === 'group').map((i) => Number(i.count!.replace(/,/g, '')))
    expect(counts.reduce((a, b) => a + b, 0), '各分组数量之和 = 难度总数').toBe(DIFF_TOTAL)
    expect(errors).toEqual([])
  })

  test('N11 边界：单难度集合 = 集合面板加一个难度面板；按标题分组 ⇒ 「0-9」（D192）；筛到只剩一个集合 ⇒ 自动选推荐难度并展开', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)
    await setPanel(page, '43o Charlie').click()
    await expect(setPanel(page, '43o Charlie')).toHaveAttribute('aria-expanded', 'true')
    let all = await items(page)
    expect(labelsOf(all, 'beatmap'), '单难度集合展开：一个难度面板').toEqual(['C Solo'])

    // 标题都以数字开头 ⇒ 全在「0-9」一个分组里，数量 = 视图里的集合数（301：osu 视图里 5 个，原为 6 个）；没有空键分组。
    await selectOption(page.getByTestId('group-select'), 'title')
    await expect.poll(async () => labelsOf(await items(page), 'group')).toEqual(['0-9'])
    all = await items(page)
    expect(all.find((i) => i.kind === 'group')!.count).toBe(String(TITLES.length))
    expect(expandedLabels(all, 'group')).toEqual(['0-9'])
    await selectOption(page.getByTestId('group-select'), 'none')

    // 筛到只剩 Bravo：选中 C Solo 不在可见项里 ⇒ 单结果自动选，选推荐难度，并展开 Bravo。
    // 301：原值是 Echo（mania）。默认视图是 osu，Bravo 是 osu 的集合，原来的前提（选中项不在可见项里）在这个视图里照样能造出来。
    await page.getByTestId('search-input').fill('Bravo')
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText(await recommended(BRAVO, 0))
    await expect(setPanel(page, '43o Bravo')).toHaveAttribute('aria-expanded', 'true')
    expect(labelsOf(await items(page), 'beatmap')).toEqual(await displayOrder(BRAVO, 0))
    expect(errors).toEqual([])
  })

  test('N11b 虚拟化：约 40 个单难度集合——挂载的面板数远小于总数，静止 1 s 内列表没有 DOM 变更、scrollTop 没有被写', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await pinRandom(page)
    await gotoSongSelect(page)
    const files = Array.from({ length: 40 }, (_, i) => {
      const n = i + 1
      const osu = buildMenuTestOsu({ setId: 876000 + n, version: `V${n}`, title: `43o bulk ${String(n).padStart(2, '0')}`, previewTimeMs: 0, lastObjectTimeMs: 1500 })
      return { name: `43o-bulk-${n}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'bulk.osu': osu }, toneWav(1)) }
    })
    await page.getByTestId('osz-file-input').setInputFiles(files)
    await expect(page.getByTestId('search-match-count')).toHaveText('40 个匹配', { timeout: 120_000 })
    await expect(page.locator('.ss-row.active')).toHaveCount(1)
    await settle(page)
    // 43n：面板在布局变化之后用约 500 ms 滑到目标位置（位置阻尼，`transform` 逐帧写）——「静止」要等面板也停下，再数 1 s 里的 DOM 变更。
    await panelsSettled(page)
    const mounted = (await items(page)).length
    // 40 个集合面板 + 展开的 1 个难度面板 = 41 项，滚动口只放得下 7–8 项 + 8 项 overscan。
    expect(mounted, `挂载 ${mounted} 个面板`).toBeLessThan(25)
    expect(mounted).toBeGreaterThan(5)
    const g = await listGeometry(page)
    const o = official(1280, 720)
    // 43n：加上面板间距。展开的是哪一个集合，从挂载的面板里读（它的标题是 `43o bulk NN`，NN 即它在按标题排序的表里的位置）。
    const expandedTitle = (await items(page)).find((i) => i.kind === 'set' && i.expanded)?.label ?? ''
    const expandedIndex = Number(/bulk (\d+)/.exec(expandedTitle)?.[1] ?? Number.NaN) - 1
    const bulkGapUnits = officialGapSumUnits(setsWithOneExpanded(40, expandedIndex, 1), true)
    near(`内容总高 = 首部 + 40 × 72u + 45u + 间距 ${bulkGapUnits}u + 尾部`, g.scrollHeight, g.head + 40 * quantise(72 * o.u) + quantise(45 * o.u) + bulkGapUnits * o.u + g.tail, 1.5)

    // 静止 1 s：没有 DOM 变更，没有 scrollTop 写入。
    const quiet = await page.getByTestId('beatmap-sets').evaluate(
      (el) =>
        new Promise<{ mutations: number; scrollEvents: number }>((resolve) => {
          let mutations = 0
          let scrollEvents = 0
          const observer = new MutationObserver((records) => (mutations += records.length))
          observer.observe(el, { subtree: true, childList: true, attributes: true, characterData: true })
          const onScroll = () => scrollEvents++
          el.addEventListener('scroll', onScroll)
          setTimeout(() => {
            observer.disconnect()
            el.removeEventListener('scroll', onScroll)
            resolve({ mutations, scrollEvents })
          }, 1000)
        }),
    )
    expect(quiet, '静止 1 s').toEqual({ mutations: 0, scrollEvents: 0 })
    expect(errors).toEqual([])
  })

  test('N11c 虚拟化（变高）：一个展开的 24 难度集合夹在 30 个单难度集合里——滚到各个位置，挂载的面板盖满滚动口中段，相邻面板首尾相接，挂载数远小于总数', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await pinRandom(page)
    await gotoSongSelect(page)
    // 集合 M：标题 '43o 000 multi'（排在最前）、24 个难度；其余 30 个单难度集合。展开 M 之后：1 + 24 个面板（72u 与 45u）加 30 个 72u 的集合面板。
    const multiFiles: Record<string, string> = {}
    for (let i = 1; i <= 24; i++) {
      multiFiles[`${String(i).padStart(2, '0')}.osu`] = buildMenuTestOsu({ setId: 877000, version: `M${String(i).padStart(2, '0')}`, title: '43o 000 multi', previewTimeMs: 0, lastObjectTimeMs: 1500 })
    }
    const files = [
      { name: '43o-multi.osz', mimeType: 'application/octet-stream', buffer: buildMenuTestOsz(multiFiles, toneWav(1)) },
      ...Array.from({ length: 30 }, (_, i) => {
        const n = i + 1
        const osu = buildMenuTestOsu({ setId: 877100 + n, version: `V${n}`, title: `43o mixed ${String(n).padStart(2, '0')}`, previewTimeMs: 0, lastObjectTimeMs: 1500 })
        return { name: `43o-mixed-${n}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'mixed.osu': osu }, toneWav(1)) }
      }),
    ]
    await page.getByTestId('osz-file-input').setInputFiles(files)
    await expect(page.getByTestId('search-match-count')).toHaveText('54 个匹配', { timeout: 120_000 })
    await setPanel(page, '43o 000 multi').click()
    await expect(setPanel(page, '43o 000 multi')).toHaveAttribute('aria-expanded', 'true')
    await settle(page)
    const o = official(1280, 720)
    const g0 = await listGeometry(page)
    // 43n：加上面板间距（展开的 M 在最前面，后面跟它的 24 个集内难度）。
    const multiGapUnits = officialGapSumUnits([...setsWithOneExpanded(31, 0, 24)], true)
    near(`内容总高 = 首部 + 31 × 72u + 24 × 45u + 间距 ${multiGapUnits}u + 尾部`, g0.scrollHeight, g0.head + 31 * quantise(72 * o.u) + 24 * quantise(45 * o.u) + multiGapUnits * o.u + g0.tail, 1.5)

    for (const fraction of [0.2, 0.4, 0.6, 0.8]) {
      await page.getByTestId('beatmap-sets').evaluate((el, f) => (el.scrollTop = (el.scrollHeight - el.clientHeight) * f), fraction)
      await frames(page, 4)
      await panelsSettled(page) // 43n：滚动让新面板挂载，阻尼停下之后再量覆盖与间隙
      const probe = await page.getByTestId('beatmap-sets').evaluate((el) => {
        // 136：滚动元素带出血、上下压在筛选栏与页脚下面；「滚动口中段」取轮播盒（占位盒，面板露在外面的那块）的中段。
        const r = document.querySelector('[data-testid="beatmap-sets-box"]')!.getBoundingClientRect()
        const panels = [...el.querySelectorAll<HTMLElement>('[data-panel-kind]')].map((p) => p.getBoundingClientRect()).sort((a, b) => a.top - b.top)
        const x = r.left + r.width / 2
        // 滚动口中段（上下各让出 25%）逐 24px 取一个点：每个点下面都必须是某个面板，或落在相邻面板之间的空隙里（43n：官方间距 > 0 的地方，见下）。
        const holes: number[] = []
        for (let y = r.top + r.height * 0.25; y < r.bottom - r.height * 0.25; y += 24) {
          const hit = document.elementFromPoint(x, y)
          if (hit?.closest('[data-panel-kind]')) continue
          const inGap = panels.slice(1).some((p, i) => y >= panels[i]!.bottom - 0.5 && y <= p.top + 0.5)
          if (!inGap) holes.push(Math.round(y))
        }
        const gaps = panels.slice(1).map((p, i) => p.top - panels[i]!.bottom)
        return { mounted: panels.length, holes, gaps }
      })
      expect(probe.holes, `滚到 ${fraction}：滚动口中段没有被面板或面板间隙盖住的点 ${JSON.stringify(probe.holes)}（挂载 ${probe.mounted} 个）`).toEqual([])
      // 相邻面板之间只有官方间距的三种值：重叠 3u、空隙 3u（难度面板与难度面板、集合面板与它的难度面板）、空隙 6u（展开的集合面板之前、集内最后一个难度面板与下一个集合面板之间）。
      const allowed = [-3, 3, 6].map((n) => n * o.u)
      const stray = probe.gaps.filter((g) => !allowed.some((a) => Math.abs(g - a) < 2 * LAYOUT + 0.01))
      expect(stray, `滚到 ${fraction}：相邻面板的间隙只有 −3u / 3u / 6u（u = ${o.u.toFixed(4)} px）`).toEqual([])
      expect(probe.mounted, `滚到 ${fraction}：挂载 ${probe.mounted} 个，总数 55`).toBeLessThan(30)
    }
    expect(errors).toEqual([])
  })

  test('N12 43l 焦点：点集合面板、点分组标题之后焦点回到搜索框、静息态仍在；Tab 到集合面板按 Enter 展开', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)
    await setPanel(page, '43o Bravo').click()
    await expect(setPanel(page, '43o Bravo')).toHaveAttribute('aria-expanded', 'true')
    await expect.poll(() => activeTestId(page), { message: '点集合面板之后焦点在搜索框' }).toBe('search-input')
    await expect(page.locator('.ss-search')).toHaveClass(/\bis-resting\b/)

    await selectOption(page.getByTestId('group-select'), 'artist')
    await expect.poll(async () => labelsOf(await items(page), 'group')).toEqual(['M', 'N', 'X'])
    await groupHeader(page, 'N').click()
    await expect(groupHeader(page, 'N')).toHaveAttribute('aria-expanded', 'true')
    await expect.poll(() => activeTestId(page), { message: '点分组标题之后焦点在搜索框' }).toBe('search-input')
    await expect(page.locator('.ss-search')).toHaveClass(/\bis-resting\b/)

    // 键盘：焦点放到集合面板上按 Enter ⇒ 选中并展开它（Charlie 在展开的分组 N 里）。
    await setPanel(page, '43o Charlie').focus()
    await expect.poll(() => activeTestId(page)).toBe('beatmap-set')
    await page.keyboard.press('Enter')
    await expect(setPanel(page, '43o Charlie')).toHaveAttribute('aria-expanded', 'true')
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('C Solo')
    // 标题上 Enter 与 Space：收起、再展开，不改选中。
    await groupHeader(page, 'N').focus()
    await page.keyboard.press('Enter')
    await expect(groupHeader(page, 'N')).toHaveAttribute('aria-expanded', 'false')
    await groupHeader(page, 'N').focus()
    await page.keyboard.press('Space')
    await expect(groupHeader(page, 'N')).toHaveAttribute('aria-expanded', 'true')
    await globalSettled(page)
    await expect(selectedVersion(page)).toHaveText('C Solo')
    expect(errors).toEqual([])
  })

  test.describe('1024x768', () => {
    test.use({ viewport: { width: 1024, height: 768 } })

    test('N13 D161：1024×768 下星级不被省略号吃掉——集内难度与单独难度的星级显示整块可见、不被截断', async ({ page }) => {
      const errors = collectPageErrors(page)
      await openLibrary(page)
      const check = async (what: string) => {
        await panelsSettled(page) // 43n：展开 / 换排序之后面板还在滑向目标位置，滑动中间别的面板会盖在星级上
        // 只看完整落在轮播盒里的星级（滚动口外的挂载行被 overflow 裁掉；136 起滚动元素带出血，压在筛选栏、页脚下面的那段 elementFromPoint 命中的也不是它们）。
        const verdicts = await page.getByTestId('row-star').evaluateAll((pills) =>
          pills.flatMap((pill) => {
            const r = pill.getBoundingClientRect()
            const list = document.querySelector('[data-testid="beatmap-sets-box"]')!.getBoundingClientRect()
            if (r.top < list.top || r.bottom > list.bottom) return []
            const row = pill.closest('[data-testid="beatmap-row"]')!.getBoundingClientRect()
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
            return [{ hitDesc: hit ? `${hit.tagName}.${hit.className} [${hit.getAttribute('data-testid') ?? ''}] ${hit.getBoundingClientRect().left.toFixed(1)}..${hit.getBoundingClientRect().right.toFixed(1)} vs pill ${r.left.toFixed(1)}..${r.right.toFixed(1)}` : 'null', text: pill.textContent ?? '', width: r.width, inside: r.left >= row.left - 0.5 && r.right <= row.right + 0.5, hit: hit === pill || pill.contains(hit), clipped: pill.scrollWidth > pill.clientWidth + 0.5 }]
          }),
        )
        expect(verdicts.length, `${what}：有星级显示`).toBeGreaterThan(0)
        for (const v of verdicts) {
          expect(v.text, `${what}：星级文字完整`).toMatch(/^\d+\.\d\d$/)
          expect(v.inside, `${what}：星级在行内`).toBe(true)
          expect(v.hit, `${what}：星级中心没被别的元素（省略号裁剪）盖住：${v.hitDesc}`).toBe(true)
          expect(v.clipped, `${what}：星级自己没有被截断`).toBe(false)
        }
      }
      await check('集内难度')
      await selectOption(page.getByTestId('sort-select'), 'difficulty')
      await expect.poll(async () => (await items(page)).some((i) => i.kind === 'standalone')).toBe(true)
      await check('单独难度')
      // 252 / B-N3：单独难度面板改成官方四行（标题 / 艺术家 / 难度行 / 星级行），副行不再是「文件名 · 版本 · 谱师 · 模式」一整段可被省略号截断的文字——
      // 星级在自己的一行里，文字截断吃不到它。原先靠「副行文字被截断」给这条用例判别力；现在的判别力是结构：每个单独难度面板里，星级行在难度行的下面（不与任何可截断的文字同排）。
      const stacked = await page.locator('.ss-row[data-panel-kind="standalone"]').evaluateAll((rows) =>
        rows.map((row) => {
          const line = row.querySelector('.ss-row-diffline')?.getBoundingClientRect()
          const pill = row.querySelector('[data-testid="row-star"]')?.getBoundingClientRect()
          return line && pill ? pill.top >= line.bottom - 1 : false
        }),
      )
      expect(stacked.length, '有单独难度面板').toBeGreaterThan(0)
      expect(stacked.every(Boolean), '星级行都在难度行下面').toBe(true)
      expect(errors).toEqual([])
    })
  })
})
