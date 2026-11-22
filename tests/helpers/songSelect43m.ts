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
 * 289：等不到时不只报「waitForFunction 超时」，把两个探针、期望键与轮播选中（`.ss-row.active` 的键）写进错误消息：
 * 「待决一直为真」（防抖不到点）、「待决已清但全局不是期望行」（被别的写入口改走）、「轮播选中都不是期望行」（点击没生效）三种红一眼分得开。
 */
export async function globalSettled(page: Page, expectedDiffKey?: string): Promise<void> {
  await frames(page, 2)
  try {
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
  } catch (err) {
    const seen = await page
      .evaluate(() => {
        const main = document.querySelector('[data-testid="song-select"]')
        return {
          pending: main?.getAttribute('data-global-pending') ?? '（没有选歌页）',
          diffKey: main?.getAttribute('data-global-diff-key') ?? '',
          active: [...document.querySelectorAll('.ss-row.active')].map((r) => r.getAttribute('data-diff-key') ?? '?'),
        }
      })
      .catch(() => null)
    const detail = seen
      ? `data-global-pending=${seen.pending}，data-global-diff-key=${JSON.stringify(seen.diffKey)}，期望=${JSON.stringify(expectedDiffKey ?? '（任意）')}，轮播选中=${JSON.stringify(seen.active)}`
      : '页面读不到探针'
    throw new Error(`全局选中 15 s 内没有落定：${detail}`, { cause: err })
  }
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

/**
 * 137：排序 / 分组 / 星级与搜索共用 250 ms 防抖（官方 `SongSelect.cs:870-885`），控件改完之后列表要等防抖到点才变。
 * 改完控件、紧接着要读列表（顺序、分组标题、选中项）而没有别的东西可等时，先调这个：等过防抖窗口再多留 100 ms，然后等列表静止。
 * 能等到具体结果的（`toHaveCount`、`toHaveText` 这类自动重试断言）不要用它。
 */
export async function filterDebounced(page: Page): Promise<void> {
  await page.waitForTimeout(350)
  await settle(page)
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

/**
 * 列表几何。136 起滚动元素（`beatmap-sets`）带出血：上伸到选歌页顶、下伸到屏幕底（官方 `SongSelect.cs:276-277`）；
 * 官方的轮播盒（出血之前的那块）是占位盒 `beatmap-sets-box`。`top` / `bottom` 是滚动元素（内容坐标的原点、虚拟化与横向偏移夹取用的滚动口），
 * `boxTop` / `boxBottom` 是轮播盒——居中线、绝对滚动这些官方按轮播盒算的量读它（= 滚动元素减去出血）。
 */
export interface ListGeometry {
  top: number
  bottom: number
  boxTop: number
  boxBottom: number
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  head: number
}

export async function listGeometry(page: Page): Promise<ListGeometry> {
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
    }
  })
}

/** 居中线（官方 `Carousel.cs:1017`，同 43g）：轮播盒底 + BleedBottom − vhh（= 选歌页正中；136 起滚动元素底 = 屏幕底 = 轮播盒底 + BleedBottom）。 */
export const centreLine = (g: ListGeometry, o: Official) => g.boxBottom + o.bleedBottom - o.vhh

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

/** 一项在轮播里的样子：种类、可见、（集合面板）展开。 */
export interface LayoutItem {
  readonly kind: PanelKindName
  readonly visible: boolean
  readonly expanded?: boolean
}

/** 官方 `BeatmapCarousel.SPACING`（`BeatmapCarousel.cs:53`）。 */
export const SPACING_UNITS = 3

/**
 * 官方 `BeatmapCarousel.GetSpacingBetweenPanels(top, bottom)`（`BeatmapCarousel.cs:66-93`）的「难度按集合聚在一起」一支（单位，负数 = 重叠），本文件独立写一遍。
 * 本文件用到的结构都是这一支；难度各自成面板的那一支（`:84-88`，看选中项）不在这里。
 *   恰有一个是分组标题 ⇒ 2S；下方是展开的集合面板 ⇒ 2S；上方是难度、下方是集合面板 ⇒ 2S；二者之一是难度 ⇒ S；其余 ⇒ −S。
 */
export function spacingUnitsSetsTogether(top: LayoutItem, bottom: LayoutItem): number {
  const S = SPACING_UNITS
  if ((top.kind === 'group') !== (bottom.kind === 'group')) return 2 * S
  if (bottom.kind === 'set' && bottom.expanded === true) return 2 * S
  if (top.kind === 'beatmap' && bottom.kind === 'set') return 2 * S
  if (top.kind === 'beatmap' || bottom.kind === 'beatmap') return S
  return -S
}

/**
 * 官方 `updateYPositions`（`Carousel.cs:428-457`）：每一项的 `CarouselYPosition`（px，从 `start` 起）。
 * 可见项之前加它与上一个可见项之间的间距（首个可见项不加），再占自己的高；不可见项高 0、不加间距，位置取当时的累计值（= 上一个可见项的底）。
 * 高与间距各按布局单位 1/64 px 量化一次（Chromium LayoutUnit）。
 */
export function officialPositions(items: readonly LayoutItem[], o: Official, start = 0): number[] {
  const positions: number[] = []
  let y = start
  let previous: LayoutItem | null = null
  for (const item of items) {
    if (item.visible && previous !== null) y += quantise(spacingUnitsSetsTogether(previous, item) * o.u)
    positions.push(y)
    if (item.visible) {
      y += quantise(PANEL_UNITS[item.kind] * o.u)
      previous = item
    }
  }
  return positions
}

/**
 * 官方 `Math.Max(1, Scroll.Panels.Count / 2)`：`Scroll.Panels` 是显示窗口 `[first, last]` 里**可见**面板的个数。
 *   · 官方 y 坐标：首项 y = vhh，之后按 `officialPositions`（43n 起含面板间距，`BeatmapCarousel.cs:66-93`）。
 *   · 窗口：`visibleUpperBound = Scroll.Current − BleedTop`、`visibleBottomBound = Scroll.Current + Scroll.DrawHeight + BleedBottom`，两头各外扩 100 单位（`:1057-1063`、`BeatmapCarousel.cs:98`）；
 *     `Scroll.DrawHeight = 2·vhh − BleedTop − BleedBottom`（`:963`）。`Scroll.Current` 与本仓的 scrollTop 同一量（选中项居中时两边的滚动位置相等，见 `Carousel.cs:1017`）。
 *   · 取窗口：.NET `List.BinarySearch`（命中返回命中下标，未命中返回插入点的按位取反），两头各退一项（`:1068-1069`）。
 */
export function pageSizeExpected(items: readonly LayoutItem[], o: Official, scrollTop: number): number {
  const positions = officialPositions(items, o, o.vhh)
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

/**
 * 等面板的绘制位置追上目标位置（43n）：官方面板的绘制位置每帧向目标做阻尼（`Carousel.cs:996-997`，半衰期 50 ms），新出现的面板从上一块面板下面「长出来」
 * （`Carousel.cs:1100-1146`）。`settle` 只等滚动停下；量面板的绘制位置、点面板上的东西之前还要等每块面板的剩余距离归零。
 * 读法：产品把剩余距离写成面板 `transform: translate(弧形偏移, 剩余距离)` 的第二个分量，到位后是 `0px`（`songSelectPanelDamping.ts` 文件头）。
 */
export async function panelsSettled(page: Page): Promise<void> {
  await page.getByTestId('beatmap-sets').evaluate(
    (list) =>
      new Promise<void>((resolve, reject) => {
        const started = performance.now()
        const step = (): void => {
          const moving = [...list.querySelectorAll<HTMLElement>('[data-panel-kind]')].some((el) => !/,\s*0px\)$/.test(el.style.transform))
          if (!moving) resolve()
          else if (performance.now() - started > 5000) reject(new Error('面板的绘制位置 5 s 内没有追上目标位置'))
          else requestAnimationFrame(step)
        }
        step()
      }),
  )
}

// ---- 43m-b：滚轮与右键绝对滚动的读法 ------------------------------------------------------------------------------
//
// 官方出处：`Graphics/Carousel/Carousel.ScrollContainer.cs:51,104-123,171-231,247`、`Graphics/Containers/OsuScrollContainer.cs:60-82`、`Screens/Select/LeftSideInteractionContainer.cs:27-32`
// （规则表见 `.scratch/rebuild/lane-reports-2026-10-01/43m-evidence/phase1-design.md` §1.5 与 §4.6）。本文件独立写一遍绝对滚动的公式，不 import 产品的 `src/screens/songSelect*.ts`。

/** 选歌页上各个落点的视口坐标。每个点都是从 DOM 的矩形算出来的（`u` 是官方单位，取自 `official()`）。 */
export interface PointerPoints {
  /** 中列：`.ss-body` 的 grid 空轨道，下面没有元素。 */
  readonly middle: { x: number; y: number }
  /** 右列右边距：`.ss-col-right` 的 padding 区，在列表盒之外。 */
  readonly rightEdge: { x: number; y: number }
  /** 列表盒内的一个集合面板上。 */
  readonly list: { x: number; y: number }
  /** 左列矩形（左列去掉右侧 40 单位）内。 */
  readonly left: { x: number; y: number }
  /** 筛选栏（`.ss-controls`）里，尽量落在没有可交互控件的空处（找不到取中心）。 */
  readonly controls: { x: number; y: number }
  /** 页脚（`.ss-footer`）里没有按钮的空处（按钮上的右键归按钮自己的 `contextmenu` 处理器）。 */
  readonly footer: { x: number; y: number }
}

export async function pointerPoints(page: Page, u: number): Promise<PointerPoints> {
  return page.evaluate((unit) => {
    const rect = (testid: string) => {
      const el = document.querySelector<HTMLElement>(`[data-testid="${testid}"]`)
      if (!el) throw new Error(`找不到 ${testid}`)
      return el.getBoundingClientRect()
    }
    const left = rect('song-select-left')
    const right = rect('song-select-right')
    const listEl = document.querySelector<HTMLElement>('[data-testid="beatmap-sets"]')
    if (!listEl) throw new Error('找不到列表')
    const list = listEl.getBoundingClientRect()
    const controlsEl = document.querySelector<HTMLElement>('[data-testid="song-select-controls"]')
    if (!controlsEl) throw new Error('找不到筛选栏')
    const controls = controlsEl.getBoundingClientRect()
    // 筛选栏里没有可交互控件的空处（右键开始条件里「可交互元素」与「筛选栏区」是两道独立的排除，点在控件上会被前一道先挡掉，看不出后一道）：从左起每 6 px 试一次；找不到就取中心点。
    const interactive = 'button, input, select, textarea, a[href], summary, label, [role="button"], [role="slider"], [contenteditable="true"]'
    const controlsY = controls.top + controls.height / 2
    let controlsX = controls.left + controls.width / 2
    for (let x = controls.left + 4; x < controls.right - 4; x += 6) {
      const hit = document.elementFromPoint(x, controlsY)
      if (hit && controlsEl.contains(hit) && !hit.closest(interactive)) {
        controlsX = x
        break
      }
    }
    const footerEl = document.querySelector<HTMLElement>('[data-testid="song-select-footer"]')
    if (!footerEl) throw new Error('找不到页脚')
    const footer = footerEl.getBoundingClientRect()
    // 136：列表带出血、上下伸进筛选栏与页脚下面；纵向的「列表中部」取轮播盒（占位盒）的中线，那里才是列表露在外面、接指针的地方。
    const box = document.querySelector<HTMLElement>('[data-testid="beatmap-sets-box"]')!.getBoundingClientRect()
    const centreY = box.top + box.height / 2
    // 136：挂载的面板有的在出血区（筛选栏、页脚下面），取中心落在轮播盒里的第一块集合面板。
    const panel = [...listEl.querySelectorAll<HTMLElement>('[data-panel-kind="set"]')].find((el) => {
      const r = el.getBoundingClientRect()
      const cy = r.top + r.height / 2
      return cy > box.top && cy < box.bottom
    })
    if (!panel) throw new Error('轮播盒里没有挂载的集合面板')
    const pr = panel.getBoundingClientRect()
    // 页脚的空处：从页脚水平中点起向右每 12 px 试一次，直到最上层元素就是页脚本身。
    const footerY = footer.top + footer.height / 2
    let footerX = NaN
    for (let x = footer.left + footer.width / 2; x < footer.right - 4; x += 12) {
      if (document.elementFromPoint(x, footerY) === footerEl) {
        footerX = x
        break
      }
    }
    if (Number.isNaN(footerX)) throw new Error('页脚里找不到没有按钮的空处')
    return {
      middle: { x: (left.right + right.left) / 2, y: centreY },
      rightEdge: { x: (list.right + right.right) / 2, y: centreY },
      list: { x: pr.left + pr.width / 2, y: pr.top + pr.height / 2 },
      left: { x: left.left + (left.width - 40 * unit) / 2, y: centreY },
      controls: { x: controlsX, y: controlsY },
      footer: { x: footerX, y: footerY },
    }
  }, u)
}

/** 视口点下的最上层元素属于哪个区（夹具自检：点没落到预期的区里，后面的读数就没有意义）。 */
export type PointRegion = 'ss-body' | 'ss-col-right' | 'list' | 'left' | 'controls' | 'footer' | 'panel'

export async function elementAt(page: Page, point: { x: number; y: number }, region: PointRegion): Promise<boolean> {
  return page.evaluate(
    ([x, y, kind]) => {
      const el = document.elementFromPoint(x as number, y as number)
      if (!el) return false
      switch (kind) {
        case 'ss-body':
          return el.classList.contains('ss-body')
        case 'ss-col-right':
          return el.classList.contains('ss-col-right')
        case 'list':
          return el.closest('[data-testid="beatmap-sets"]') !== null
        case 'left':
          return el.closest('.ss-col-left') !== null
        case 'controls':
          return el.closest('.ss-controls') !== null
        case 'footer':
          return el.closest('.ss-footer') !== null
        default:
          return el.closest('[data-panel-kind]') !== null
      }
    },
    [point.x, point.y, region] as const,
  )
}

/** 列表当前的 scrollTop、可滚范围（`scrollHeight − clientHeight`）、视口高（`clientHeight`）：全是 DOM 读数。 */
export async function listScroll(page: Page): Promise<{ scrollTop: number; max: number; clientHeight: number }> {
  return page.getByTestId('beatmap-sets').evaluate((el) => ({ scrollTop: el.scrollTop, max: el.scrollHeight - el.clientHeight, clientHeight: el.clientHeight }))
}

export interface WheelRecord {
  deltaY: number
  deltaMode: number
  altKey: boolean
  defaultPrevented: boolean
}

/** 窗口冒泡阶段（比 `<main>` 上的处理器晚）的 `wheel` 记录：读到的 `defaultPrevented` 是页面里的处理器都跑完之后的结果。 */
export async function recordWheels(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as { __ow43mbWheels?: WheelRecord[] }
    g.__ow43mbWheels = []
    window.addEventListener('wheel', (e) => g.__ow43mbWheels!.push({ deltaY: e.deltaY, deltaMode: e.deltaMode, altKey: e.altKey, defaultPrevented: e.defaultPrevented }), { passive: true })
  })
}

export async function takeWheels(page: Page): Promise<WheelRecord[]> {
  return page.evaluate(() => (globalThis as { __ow43mbWheels?: WheelRecord[] }).__ow43mbWheels!.splice(0))
}

export interface ContextMenuRecord {
  defaultPrevented: boolean
  trusted: boolean
  /** 事件目标在带 `data-has-context-menu` 的元素里（43r 的菜单宿主：轮播面板——官方 `Panel` 是 `IHasContextMenu`，`Panel.cs:29`）。 */
  onMenuHost: boolean
}

/** 窗口冒泡阶段的 `contextmenu` 记录：`defaultPrevented` 为假 ⇒ 原生菜单会出现。 */
export async function recordContextMenus(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as { __ow43mbCtx?: ContextMenuRecord[] }
    g.__ow43mbCtx = []
    window.addEventListener(
      'contextmenu',
      (e) =>
        g.__ow43mbCtx!.push({
          defaultPrevented: e.defaultPrevented,
          trusted: e.isTrusted,
          onMenuHost: e.target instanceof Element && e.target.closest('[data-has-context-menu]') !== null,
        }),
      { passive: true },
    )
  })
}

export async function takeContextMenus(page: Page): Promise<ContextMenuRecord[]> {
  return page.evaluate(() => (globalThis as { __ow43mbCtx?: ContextMenuRecord[] }).__ow43mbCtx!.splice(0))
}

/**
 * 在视口点下的最上层元素（`selector` 给了就在那个元素）上同步派发一个合成 `wheel` 或 `contextmenu`，返回事件有没有被 `preventDefault`。
 * 合成事件没有原生默认动作，所以「会不会被转发」只看产品的处理器；`deltaMode` 行 / 页、Ctrl / Shift 修饰键用它——真实滚轮（`page.mouse.wheel`）只有像素模式，Ctrl 还会触发浏览器缩放。
 */
export async function dispatchSynthetic(
  page: Page,
  at: { x: number; y: number },
  event: { type: 'wheel'; deltaY: number; deltaMode?: number; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; metaKey?: boolean } | { type: 'contextmenu' },
  selector: string | null = null,
): Promise<{ prevented: boolean }> {
  return page.evaluate(
    ([x, y, spec, target]) => {
      const el = target ? document.querySelector(target as string) : document.elementFromPoint(x as number, y as number)
      if (!el) throw new Error('没有可派发事件的元素')
      const { type, ...rest } = spec as { type: string }
      const init = { bubbles: true, cancelable: true, composed: true, clientX: x as number, clientY: y as number, ...rest }
      const ev = type === 'wheel' ? new WheelEvent('wheel', init) : new MouseEvent('contextmenu', init)
      el.dispatchEvent(ev)
      return { prevented: ev.defaultPrevented }
    },
    [at.x, at.y, event, selector] as const,
  )
}

/**
 * 官方绝对滚动（`OsuScrollContainer.cs:76-82`、`Carousel.ScrollContainer.cs:104-123`、框架 `ScrollContainer.cs:134,142,149,573`）的目标 scrollTop：
 *   E = max(内容 − 视口, 0)；bar = clamp(视口/内容, min(30u/视口, 1), 1) · 视口；M = max(视口 − bar, 0)；
 *   F(p) = M ≈ 0 ? 0 : E · (p − 5u) / (M − 75u)（75 = 上留白 5 + 下留白 70）；目标 = clamp(F(localY) − F(bar) / 2, 0, E)。
 * `viewport` 取列表盒边框盒高 − 上下边框，`content` 取 `scrollHeight`（DOM 读数，整数）。
 */
export function absoluteScrollExpected(g: { viewport: number; content: number; u: number }, localY: number): number {
  const E = Math.max(g.content - g.viewport, 0)
  const bar = g.viewport * Math.min(Math.max(g.viewport / g.content, Math.min((30 * g.u) / g.viewport, 1)), 1)
  const M = Math.max(g.viewport - bar, 0)
  const F = (p: number): number => (Math.abs(M) <= 1e-3 ? 0 : (E * (p - 5 * g.u)) / (M - 75 * g.u))
  return Math.min(Math.max(F(localY) - F(bar) / 2, 0), E)
}

/**
 * 绝对滚动读数的公差（px）：滚动位置写入时取整一次、读回时取整一次（各 0.5）；`scrollHeight` 是整数而产品的内容高是 1/64 px 量化的小数，
 * 内容高最多差 0.5，它对目标的影响取同一公式对内容高 ±1 的差分的一半，再乘 0.5。
 */
export function absoluteScrollTolerance(g: { viewport: number; content: number; u: number }, localY: number): number {
  const sensitivity = Math.abs(absoluteScrollExpected({ ...g, content: g.content + 1 }, localY) - absoluteScrollExpected({ ...g, content: g.content - 1 }, localY)) / 2
  return 0.5 + 0.5 + 0.5 * sensitivity
}

/** 指针在视口 y = `clientY` 时，绝对滚动应落在哪、公差多大：此刻读一次 DOM 几何，算好。 */
export async function absoluteScrollPrediction(page: Page, u: number, clientY: number): Promise<{ expected: number; tolerance: number }> {
  // 136：官方的滚动容器 = 轮播盒（出血只扩可视区，不扩 `DrawHeight`，`Carousel.cs:316-319`）⇒ 视口 = 轮播盒高（占位盒），指针 y 从轮播盒顶量；
  // 可滚范围 = 列表的 `scrollHeight − clientHeight`（与官方逐值相等），官方内容高 = 轮播盒高 + 可滚范围。
  const g = await page.getByTestId('beatmap-sets').evaluate((el) => {
    const box = document.querySelector('[data-testid="beatmap-sets-box"]')!.getBoundingClientRect()
    return { viewport: box.height, content: box.height + (el.scrollHeight - el.clientHeight), top: box.top }
  })
  const geometry = { viewport: g.viewport, content: g.content, u }
  const localY = clientY - g.top
  return { expected: absoluteScrollExpected(geometry, localY), tolerance: absoluteScrollTolerance(geometry, localY) }
}

// ---- 43m-b（DEBTS D223）：把回放读取拖在手里 ----------------------------------------------------------------------
//
// `SongSelect.handleWatch` 先 `await getReplay`（回放库 `osu-web-scores-replays` 的一次 `IDBObjectStore.get`），再 `loadArchive`、`handle.load()`。要证明「入口取一次全局选中的行」，
// 回放读取必须在用户点了别的难度、全局落定之后才返回。做法（只在测试侧，产品代码一个字节不改；写法同 `jukeboxLoadWindow.ts`）：
// 页面里包一层 `IDBObjectStore.prototype.get`，**武装之后**对回放库发出的每一次读，success 回调被扣下，直到测试放行。
// 用法：`page.addInitScript(installReplayReadGate)`（必须在 goto 之前）→ `armReplayReadGate` → 触发读 → 做别的事 → `releaseReplayReadGate`。

interface ReplayGateState {
  armed: boolean
  held: number
  released: number
  pending: Array<() => void>
}

/** 序列化后在浏览器里执行，不能引用本文件的任何外部标识符。 */
export function installReplayReadGate(): void {
  const state: ReplayGateState = { armed: false, held: 0, released: 0, pending: [] }
  ;(window as unknown as { __ow43mbReplayGate: ReplayGateState }).__ow43mbReplayGate = state
  const originalGet = IDBObjectStore.prototype.get
  IDBObjectStore.prototype.get = function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
    const request = originalGet.call(this, key)
    if (!state.armed || this.transaction.db.name !== 'osu-web-scores-replays') return request
    state.held++
    let handler: ((this: IDBRequest, ev: Event) => unknown) | null = null
    Object.defineProperty(request, 'onsuccess', {
      configurable: true,
      get: () => handler,
      set: (fn: ((this: IDBRequest, ev: Event) => unknown) | null) => {
        handler = fn
        if (fn === null) return
        request.addEventListener('success', (ev: Event) => {
          state.pending.push(() => {
            state.released++
            fn.call(request, ev)
          })
        })
      },
    })
    return request
  }
}

export async function armReplayReadGate(page: Page): Promise<void> {
  await page.evaluate(() => {
    const s = (window as unknown as { __ow43mbReplayGate?: ReplayGateState }).__ow43mbReplayGate
    if (!s) throw new Error('没装 installReplayReadGate：要在 page.goto 之前 page.addInitScript(installReplayReadGate)')
    s.armed = true
  })
}

export async function replayReadGateStatus(page: Page): Promise<{ held: number; released: number }> {
  return page.evaluate(() => {
    const s = (window as unknown as { __ow43mbReplayGate?: ReplayGateState }).__ow43mbReplayGate
    return s ? { held: s.held, released: s.released } : { held: -1, released: -1 }
  })
}

/** 放行扣下的读（按发出顺序）并解除武装。返回放行了几个。 */
export async function releaseReplayReadGate(page: Page): Promise<number> {
  return page.evaluate(() => {
    const s = (window as unknown as { __ow43mbReplayGate?: ReplayGateState }).__ow43mbReplayGate
    if (!s) throw new Error('没装 installReplayReadGate')
    s.armed = false
    const pending = s.pending.splice(0)
    for (const release of pending) release()
    return pending.length
  })
}

/**
 * 给 `version` 难度写一条本地成绩与它的回放（直接写 IndexedDB，手法同 `local-scores.spec.ts` 的排序用例：跳过「真打一局」这个与本用例无关的前置）。
 * 回放没有输入帧、mods 为空。返回成绩 id。
 */
export async function seedScore(page: Page, version: string): Promise<string> {
  const id = `seed-43mb-${version}`
  await page.evaluate(
    async ([diffVersion, recordId]) => {
      const meta = await new Promise<{ title: string; artist: string; version: string; beatmapMd5: string }>((resolve, reject) => {
        const req = indexedDB.open('osu-web-library-meta')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const getAll = req.result.transaction('meta', 'readonly').objectStore('meta').getAll()
          getAll.onerror = () => reject(getAll.error)
          getAll.onsuccess = () => {
            const sets = getAll.result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string }> }>
            const found = sets.flatMap((s) => s.sets).find((d) => d.version === diffVersion)
            if (found) resolve(found)
            else reject(new Error(`库里没有难度 ${diffVersion}`))
          }
        }
      })
      const open = (dbName: string, storeName: string) =>
        new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open(dbName, 1)
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName)
          }
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      const put = (db: IDBDatabase, storeName: string, key: string, value: unknown) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const record = {
        id: recordId,
        beatmapMd5: meta.beatmapMd5,
        mode: 'osu',
        title: meta.title,
        artist: meta.artist,
        version: meta.version,
        totalScore: 700_000,
        accuracy: 0.9,
        highestCombo: 10,
        rank: 2,
        mods: [],
        playedAt: Date.parse('2026-02-01'),
      }
      await put(await open('osu-web-scores', 'records'), 'records', recordId, record)
      await put(await open('osu-web-scores-replays', 'replays'), 'replays', recordId, { formatVersion: 1, mode: 'osu', mods: [], frames: [] })
    },
    [version, id] as const,
  )
  return id
}

/** 夹具里某个难度的物件数（全是圆圈，所以也是游玩屏 HUD「已判定 / 总数」的总数）。用它认「游玩屏里加载的是哪个难度」。 */
export function objectCountOf(version: string): number {
  const found = SETS.flatMap((s) => s.diffs).find((x) => x.version === version)
  if (!found) throw new Error(`夹具里没有难度 ${version}`)
  return found.n
}
