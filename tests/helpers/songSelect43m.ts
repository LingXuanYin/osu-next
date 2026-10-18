// 43m：选歌页键盘遍历 spec 的共用辅助——夹具、面板快照、官方几何、页大小公式。
//
// 夹具生成器的最小部分取自 `tests/43o-songselect-set-panels-group-folding.spec.ts` 的 `osuText` / `oszOf`（注明出处，不改 43o 的 spec）：
// 16 个集合、19 个难度，全部现场合成，不含社区谱面；艺术家 ≥ 3 种（首字母分别是 A / B / C，分组标题就是首字母），
// 集合标题带两位序号，所以「按标题排序」的集间顺序就是序号顺序；星级各不相同（本文件自己用 `src/difficulty` 的计算器重算，不读页面）。
//
// 期望值全部由 spec 与本文件**独立**写出，不 import 产品的 `src/screens/songSelect*.ts`。
import { expect, type Locator, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { parseBeatmap } from '../../src/beatmap/parser.ts'
import { getDifficultyCalculator } from '../../src/difficulty/registry.ts'
import { gotoSongSelect } from './navigation'
import { toneWav } from './menu05b'

// ---- 夹具 -----------------------------------------------------------------------------------------------

export interface DiffDef {
  readonly version: string
  readonly spacing: number
  readonly n: number
  readonly jump: boolean
}

export interface SetDef {
  readonly key: string
  readonly setId: number
  readonly title: string
  readonly artist: string
  readonly creator: string
  /** 文件（存储）顺序；显示顺序是星级升序（本文件的 `displayOrder` 重算）。 */
  readonly diffs: readonly DiffDef[]
}

const d = (version: string, spacing: number, n: number, jump: boolean): DiffDef => ({ version, spacing, n, jump })

const single = (index: number, key: string, artist: string): SetDef => ({
  key,
  setId: 876000 + index,
  title: `43m ${String(index).padStart(2, '0')} ${key}`,
  artist,
  creator: `Cr-${key}`,
  diffs: [d(`${key}-S`, 520 - 24 * index, 24 + 3 * index, index % 2 === 0)],
})

/** 01 Ash：文件顺序 Hard、Easy、Normal，**≠** 星级顺序（Easy < Normal < Hard），所以推荐难度（显示顺序第一个）既不是文件第一个也不是文件最后一个。 */
const ASH: SetDef = {
  key: 'Ash',
  setId: 876001,
  title: '43m 01 Ash',
  artist: 'Aa Artist',
  creator: 'Cr-Ash',
  diffs: [d('Ash-H', 150, 120, true), d('Ash-E', 600, 20, false), d('Ash-N', 300, 40, false)],
}
const BIRCH: SetDef = { key: 'Birch', setId: 876002, title: '43m 02 Birch', artist: 'Aa Artist', creator: 'Cr-Birch', diffs: [d('Birch-H', 180, 100, true), d('Birch-E', 600, 22, false)] }

/** 03–06 艺术家 B、07–10 艺术家 C、11–16 艺术家 A：「按艺术家分组」时 A 组在标题序里不连续（Ash、Birch，再 Kauri…Pine）。 */
export const SETS: readonly SetDef[] = [
  ASH,
  BIRCH,
  single(3, 'Cedar', 'Bb Artist'),
  single(4, 'Dogwood', 'Bb Artist'),
  single(5, 'Elm', 'Bb Artist'),
  single(6, 'Fir', 'Bb Artist'),
  single(7, 'Gum', 'Cc Artist'),
  single(8, 'Holly', 'Cc Artist'),
  single(9, 'Ivy', 'Cc Artist'),
  single(10, 'Juniper', 'Cc Artist'),
  single(11, 'Kauri', 'Aa Artist'),
  single(12, 'Larch', 'Aa Artist'),
  single(13, 'Maple', 'Aa Artist'),
  single(14, 'Nettle', 'Aa Artist'),
  single(15, 'Oak', 'Aa Artist'),
  single(16, 'Pine', 'Aa Artist'),
]

export const DIFF_TOTAL = SETS.reduce((n, s) => n + s.diffs.length, 0)
export const ALL_VERSIONS: readonly string[] = SETS.flatMap((s) => s.diffs.map((x) => x.version))
export const setByKey = (key: string): SetDef => SETS.find((s) => s.key === key)!

/** 一个版本名属于哪个集合。 */
export const setOfVersion = (version: string): SetDef => SETS.find((s) => s.diffs.some((x) => x.version === version))!

function osuText(set: SetDef, diff: DiffDef, objects = diff.n): string {
  const lines: string[] = []
  for (let i = 0; i < objects; i++) {
    const t = 1000 + i * diff.spacing
    const x = diff.jump ? (i % 2 === 0 ? 64 : 448) : 100 + (i % 5) * 40
    const y = diff.jump ? 100 + (i % 3) * 80 : 192
    lines.push(`${x},${y},${t},1,0,0:0:0:0:`)
  }
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 0
Mode: 0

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
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,600,4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`
}

export interface OszFile {
  name: string
  mimeType: string
  buffer: Buffer
}

/** `.osu` 文件名带序号：存储顺序 = `diffs` 的顺序。 */
export function oszOf(set: SetDef, objects?: number): OszFile {
  const files: Record<string, Uint8Array> = { 'audio.wav': toneWav(1) }
  set.diffs.forEach((diff, i) => {
    files[`${String(i + 1).padStart(2, '0')}-${diff.version}.osu`] = new TextEncoder().encode(osuText(set, diff, objects))
  })
  return { name: `43m-${set.key}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

/** 零物件的单难度集合：`start()` 拒绝开局（`startError`）、页面不卸载，用来同时读「开局被调用」与「选中行仍居中」。 */
export const ZERO_SET: SetDef = { key: 'Zero', setId: 876100, title: '43m Zero', artist: 'Zz Artist', creator: 'Cr-Zero', diffs: [d('Zero-S', 300, 0, false)] }

export const ZERO_OSZ: OszFile = oszOf(ZERO_SET, 0)

let starTable: Promise<Map<string, number>> | undefined
/** 本文件自己对夹具重算的星级（版本名 → 星级）。 */
export function fixtureStars(): Promise<Map<string, number>> {
  starTable ??= (async () => {
    const out = new Map<string, number>()
    for (const set of SETS) {
      for (const diff of set.diffs) {
        const calc = getDifficultyCalculator('osu')
        if (!calc) throw new Error('没有 osu 的难度计算器')
        out.set(diff.version, (await calc.calculate(parseBeatmap(osuText(set, diff)))).starRating)
      }
    }
    const values = [...out.values()]
    if (new Set(values).size !== values.length) throw new Error('夹具的星级必须互不相同（排序才有确定的期望）')
    return out
  })()
  return starTable
}

/** 官方显示顺序：集内按星级升序（同一 ruleset，`BeatmapCarouselFilterSorting.cs:134-142`）。 */
export async function displayOrder(set: SetDef): Promise<string[]> {
  const stars = await fixtureStars()
  return [...set.diffs].sort((a, b) => stars.get(a.version)! - stars.get(b.version)!).map((x) => x.version)
}

/** 推荐难度：离线推荐器恒空 ⇒ 显示顺序第一个（R22，`DifficultyRecommender.cs:95-118`）。 */
export async function recommended(set: SetDef): Promise<string> {
  return (await displayOrder(set))[0]!
}

/** 「按难度排序」时每个难度单独成行，全库按星级升序。 */
export async function flatOrder(): Promise<string[]> {
  const stars = await fixtureStars()
  return [...ALL_VERSIONS].sort((a, b) => stars.get(a)! - stars.get(b)!)
}

// ---- 页面 -----------------------------------------------------------------------------------------------

/** 钉住随机源（带队列）；队列用完落到 0。导入后单结果自动选中走的不是随机，但「没有选中项」的回落会用到。 */
async function pinRandom(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = globalThis as { __ow35cRandom?: () => number }
    w.__ow35cRandom = () => 0
  })
}

/**
 * 进选歌页、按 `files` 的顺序导入。返回时：全部难度都在库里，首个导入的集合的推荐难度被选中并展开（35c ⑤ 单结果自动选，导入是串行的），
 * 键盘光标跟着选中项。焦点是入口放回去的搜索框静息焦点（真实玩家的状态），要别的焦点由用例自己挪。
 */
export async function openLibrary(page: Page, files: readonly OszFile[] = SETS.map((s) => oszOf(s)), total = DIFF_TOTAL): Promise<void> {
  await pinRandom(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles([...files])
  await expect(page.getByTestId('search-match-count')).toHaveText(`${total} 个匹配`, { timeout: 120_000 })
  await expect(page.locator('.ss-row.active')).toHaveCount(1)
  await settle(page)
}

export interface Panel {
  /** 'set' | 'group' | 'diff'（集内与单独成行的难度面板都叫 diff）。 */
  readonly kind: 'set' | 'group' | 'diff'
  /** 集合 = 标题；分组 = 分组名；难度 = 版本名。 */
  readonly label: string
  readonly expanded: boolean | null
  readonly active: boolean
  readonly cursor: boolean
  readonly top: number
  readonly height: number
}

/** 当前挂载的全部面板（DOM 顺序）。难度的版本名从文本里按已知版本名认（版本名互不为子串）。 */
export async function panels(page: Page): Promise<Panel[]> {
  return page.getByTestId('beatmap-sets').evaluate((list, versions) => {
    return [...list.querySelectorAll<HTMLElement>('[data-panel-kind]')].map((el) => {
      const rawKind = el.dataset.panelKind!
      const text = (selector: string) => el.querySelector(selector)?.textContent?.trim() ?? ''
      let kind: 'set' | 'group' | 'diff'
      let label: string
      if (rawKind === 'group') {
        kind = 'group'
        label = text('[data-testid="group-header-title"]')
      } else if (rawKind === 'set') {
        kind = 'set'
        label = text('[data-testid="set-title"]')
      } else {
        kind = 'diff'
        const haystack = rawKind === 'beatmap' ? text('[data-testid="row-version"]') : text('.ss-row-sub-text')
        label = versions.find((v) => haystack.includes(v)) ?? `?${haystack}`
      }
      const r = el.getBoundingClientRect()
      const aria = el.getAttribute('aria-expanded')
      return {
        kind,
        label,
        expanded: aria === null ? null : aria === 'true',
        active: el.classList.contains('active'),
        cursor: el.getAttribute('data-keyboard-selected') === 'true',
        top: r.top,
        height: r.height,
      }
    })
  }, [...ALL_VERSIONS, ...ZERO_SET.diffs.map((x) => x.version)])
}

/** 键盘光标所在的面板：`kind:label`（`set:43m 02 Birch`、`diff:Ash-E`、`group:A`）；没有挂载的光标面板时返回 null；多于一个直接抛错（唯一探针必须唯一）。 */
export async function cursorId(page: Page): Promise<string | null> {
  const all = (await panels(page)).filter((p) => p.cursor)
  if (all.length > 1) throw new Error(`键盘光标面板不止一个：${all.map((p) => `${p.kind}:${p.label}`).join('、')}`)
  return all.length === 0 ? null : `${all[0]!.kind}:${all[0]!.label}`
}

/** 选中的难度版本名（楔形的 `selected-version`）。 */
export function selectedVersion(page: Page) {
  return page.getByTestId('selected-version')
}

/** 当前展开的面板（集合标题 / 分组名），DOM 顺序。 */
export async function expandedLabels(page: Page, kind: 'set' | 'group'): Promise<string[]> {
  return (await panels(page)).filter((p) => p.kind === kind && p.expanded === true).map((p) => p.label)
}

/** 挂载的可见面板的 `kind:label` 列表（DOM 顺序）。 */
export async function mountedIds(page: Page): Promise<string[]> {
  return (await panels(page)).map((p) => `${p.kind}:${p.label}`)
}

/** 等 n 个动画帧。 */
export async function frames(page: Page, n = 2): Promise<void> {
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

// ---- 43m-c：全局选中的探针与注入帧源 ---------------------------------------------------------------------------------
//
// 轮播选中立即变（`.ss-row.active`、键盘光标），全局选中（楔形、详情、排行榜、Mods / Options、点唱机）经防抖后才变（官方 `SongSelect.cs:63-69,427-467`）。
// 探针都在 `<main data-testid="song-select">` 上：`data-global-pending`（有待决项）、`data-global-diff-key`（全局选中的难度，`<集合 id>|<难度文件名>`）、`data-global-commits`（真换了身份的次数）。
// 难度行带 `data-diff-key`（同一个格式），所以「点哪一行 ⇒ 全局应落到哪一个键」不需要知道随机生成的集合 id。

/** `<main>` 上的三个全局选中探针。 */
export async function globalProbe(page: Page): Promise<{ pending: boolean; diffKey: string; commits: number }> {
  return page.getByTestId('song-select').evaluate((main) => ({
    pending: main.getAttribute('data-global-pending') === 'true',
    diffKey: main.getAttribute('data-global-diff-key') ?? '',
    commits: Number(main.getAttribute('data-global-commits') ?? '0'),
  }))
}

/**
 * 等全局选中落定：先让每帧合并槽里排着的遍历执行（遍历键进槽、下一帧才处理，一进来就看 `pending` 会在动作还没被处理时返回），
 * 再等 `data-global-pending="false"`；给了 `expectedDiffKey` 时还要等 `data-global-diff-key` 等于它（点行的 helper 都传期望值）。
 * 只用在真实 rAF 的页面上；注入了帧源的用例由用例自己推帧（`stepFrames`）。
 */
export async function globalSettled(page: Page, expectedDiffKey?: string): Promise<void> {
  await frames(page, 2)
  await page.waitForFunction(
    (expected) => {
      const main = document.querySelector('[data-testid="song-select"]')
      if (!main) return false
      if (main.getAttribute('data-global-pending') !== 'false') return false
      return expected === undefined || main.getAttribute('data-global-diff-key') === expected
    },
    expectedDiffKey,
    { timeout: 15_000 },
  )
}

/** 一行的全局键（行上的 `data-diff-key` 探针）。 */
export async function rowDiffKey(row: Locator): Promise<string> {
  const key = await row.first().getAttribute('data-diff-key')
  if (key === null) throw new Error('难度行没有 data-diff-key')
  return key
}

export interface FrameSourceControl {
  /** 当前注入时钟（毫秒）。 */
  clock(): Promise<number>
  /** 待决的帧请求数（`request` 调用数减去已触发、已取消的）。 */
  outstanding(): Promise<number>
  /** `request` / `cancel` 的累计调用数。 */
  counts(): Promise<{ requested: number; cancelled: number }>
  /** 推 n 帧，每帧 `dt` 毫秒：每帧先把时钟前进 `dt`，再触发当时登记的全部回调（回调里新请求的帧留到下一次）。 */
  step(n: number, dt?: number): Promise<void>
}

/**
 * 装注入帧源（`globalThis.__ow43mcFrameSource`，产品代码每次启动循环时读一遍）。装在页面已经加载之后：循环只在有待决项时才跑，装之前的循环不受影响。
 * 时钟与 rAF 的 `time` 是同一个：`now()` 返回注入时钟，回调收到的也是它——与浏览器里 `performance.now()` 同一个时间基的约定一致。
 */
export async function installFrameSource(page: Page): Promise<FrameSourceControl> {
  await page.evaluate(() => {
    let nextHandle = 1
    let clock = 1000
    let requested = 0
    let cancelled = 0
    const queue = new Map<number, (time: number) => void>()
    const control = {
      clock: () => clock,
      outstanding: () => queue.size,
      counts: () => ({ requested, cancelled }),
      step: (n: number, dt: number) => {
        for (let i = 0; i < n; i++) {
          clock += dt
          const due = [...queue.entries()]
          queue.clear()
          for (const [, cb] of due) cb(clock)
        }
      },
    }
    ;(globalThis as { __ow43mcFrameControl?: unknown }).__ow43mcFrameControl = control
    ;(globalThis as { __ow43mcFrameSource?: unknown }).__ow43mcFrameSource = {
      request: (cb: (time: number) => void) => {
        const handle = nextHandle++
        queue.set(handle, cb)
        requested++
        return handle
      },
      cancel: (handle: number) => {
        if (queue.delete(handle)) cancelled++
      },
      now: () => clock,
    }
  })
  type Control = { clock(): number; outstanding(): number; counts(): { requested: number; cancelled: number }; step(n: number, dt: number): void }
  return {
    clock: () => page.evaluate(() => (globalThis as unknown as { __ow43mcFrameControl: Control }).__ow43mcFrameControl.clock()),
    outstanding: () => page.evaluate(() => (globalThis as unknown as { __ow43mcFrameControl: Control }).__ow43mcFrameControl.outstanding()),
    counts: () => page.evaluate(() => (globalThis as unknown as { __ow43mcFrameControl: Control }).__ow43mcFrameControl.counts()),
    step: (n, dt = 31.25) =>
      page.evaluate(([count, delta]) => (globalThis as unknown as { __ow43mcFrameControl: Control }).__ow43mcFrameControl.step(count!, delta!), [n, dt] as const),
  }
}

/** 去掉注入帧源（之后新启动的循环走真实 rAF）。 */
export async function removeFrameSource(page: Page): Promise<void> {
  await page.evaluate(() => {
    delete (globalThis as { __ow43mcFrameSource?: unknown }).__ow43mcFrameSource
  })
}

/** 等列表滚动停下：连续 8 帧 scrollTop 不变（同 43g 的 `settle`）。 */
export async function settle(page: Page): Promise<void> {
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

/** 按一个键，等遍历在下一帧执行、居中动画停稳。 */
export async function press(page: Page, key: string): Promise<void> {
  await page.keyboard.press(key)
  await frames(page, 3)
  await settle(page)
}

/** 当前焦点元素：优先 `data-testid`，没有就用 id / 标签名。 */
export function activeTestId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const a = document.activeElement
    return a ? a.getAttribute('data-testid') || a.id || a.tagName : null
  })
}

// ---- 官方几何（本文件独立重算，同 43g / 43o 文件头的两层缩放链）-----------------------------------------------

export const PANEL_UNITS = { group: 54, set: 72, beatmap: 45, standalone: 72 } as const
const quantise = (v: number) => Math.round(v * 64) / 64

export interface Official {
  u: number
  vhh: number
  bleedTop: number
  bleedBottom: number
}

export function official(W: number, H: number): Official {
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

export interface ListGeometry {
  top: number
  bottom: number
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  head: number
}

export async function listGeometry(page: Page): Promise<ListGeometry> {
  return page.getByTestId('beatmap-sets').evaluate((el) => {
    const r = el.getBoundingClientRect()
    return {
      top: r.top + el.clientTop,
      bottom: r.bottom - parseFloat(getComputedStyle(el).borderBottomWidth),
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      head: parseFloat(getComputedStyle(el).paddingTop),
    }
  })
}

/** 居中线（官方 `Carousel.cs:1017`，同 43g）：滚动口底 + BleedBottom − vhh。 */
export const centreLine = (g: ListGeometry, o: Official) => g.bottom + o.bleedBottom - o.vhh

/** 光标面板的中心 y 与居中线的差（px）。 */
export async function cursorOffsetFromCentre(page: Page, o: Official): Promise<number> {
  const g = await listGeometry(page)
  const cursor = (await panels(page)).find((p) => p.cursor)
  if (!cursor) throw new Error('没有挂载的键盘光标面板')
  return cursor.top + cursor.height / 2 - centreLine(g, o)
}

/** 居中的公差：布局单位 1/64 px 的量化各一次，加上滚动位置取整 0.5。 */
export const CENTRE_TOL = 2 / 64 + 0.5

// ---- 页大小（官方 `Carousel.cs:652,1052-1082`，本文件独立写一遍）-------------------------------------------------

export type PanelKindName = keyof typeof PANEL_UNITS

/**
 * 官方 `Math.Max(1, Scroll.Panels.Count / 2)`：`Scroll.Panels` 是显示窗口 `[first, last]` 里**可见**面板的个数。
 *   · 官方 y 坐标：首项 y = vhh；可见项高 = 面板高、之间不加间距（43n 才有）；不可见项高 0、位置取当时的累计值（`:436-457`）。
 *   · 窗口：`visibleUpperBound = Scroll.Current − BleedTop`、`visibleBottomBound = Scroll.Current + Scroll.DrawHeight + BleedBottom`，两头各外扩 100 单位（`:1057-1063`、`BeatmapCarousel.cs:98`）；
 *     `Scroll.DrawHeight = 2·vhh − BleedTop − BleedBottom`（`:963`）。`Scroll.Current` 与本仓的 scrollTop 同一量（选中项居中时两边的滚动位置相等，见 `Carousel.cs:1017`）。
 *   · 取窗口：.NET `List.BinarySearch`（命中返回命中下标，未命中返回插入点的按位取反），两头各退一项（`:1068-1069`）。
 */
export function pageSizeExpected(items: readonly { kind: PanelKindName; visible: boolean }[], o: Official, scrollTop: number): number {
  const positions: number[] = []
  let y = o.vhh
  for (const item of items) {
    positions.push(y)
    if (item.visible) y += quantise(PANEL_UNITS[item.kind] * o.u)
  }
  const drawHeight = 2 * o.vhh - o.bleedTop - o.bleedBottom
  const upper = scrollTop - o.bleedTop - 100 * o.u
  const lower = scrollTop + drawHeight + o.bleedBottom + 100 * o.u
  // .NET BinarySearch 的二分路径（命中重复值时返回哪一个由路径决定）。
  const binarySearch = (value: number): number => {
    let lo = 0
    let hi = positions.length - 1
    while (lo <= hi) {
      const i = lo + ((hi - lo) >> 1)
      const c = positions[i]! - value
      if (c === 0) return i
      if (c < 0) lo = i + 1
      else hi = i - 1
    }
    return ~lo
  }
  let first = binarySearch(upper)
  if (first < 0) first = ~first
  let last = binarySearch(lower)
  if (last < 0) last = ~last
  first = Math.max(0, first - 1)
  last = Math.max(0, last - 1)
  let count = 0
  for (let i = first; i <= last; i++) if (items[i]!.visible) count++
  return Math.max(1, Math.floor(count / 2))
}
