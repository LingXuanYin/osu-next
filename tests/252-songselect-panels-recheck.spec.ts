// 252：选歌页轮播面板与标题楔形（模块级复查 B-13 残余、B-N3 … B-N7）。
//
// 官方出处（`../ppy-osu-ref/osu` @ pinned-b11b274d；逐条写在用例标题与注释里）：
//   N3  `Screens/Select/PanelBeatmapStandalone.cs:104-176`（标题 / 艺术家 / 状态·键数·难度名·谱师 / 星级 + 色块条）
//   N4  `Beatmaps/Drawables/StarRatingDisplay.cs:162-165` + `Graphics/OsuColour.cs:67-76`（≥ 9 星文字走文字谱）
//   N5  `Screens/Select/BeatmapTitleWedge.cs:57-59,125,141` + `Overlays/MarqueeContainer.cs`（停 1000 ms，50 单位 / 秒，间距 50）
//   N6  `Screens/Select/SongSelect.cs:908-936` + `NoResultsPlaceholder.cs:42-52,128-134`（筛选完成才弹一次）
//   B-13 `PanelBeatmap.cs:136-162`（难度名与作者横排，两者都要看得见）
//
// 夹具全部现场合成（不含社区谱面）。长标题 / 长谱师名 / 长难度名是对真实谱面形态的合成，≥ 9 星那份是 400 个 100 ms 间隔的大跳。
// 本文件不 import 产品的 `src/screens/*`；期望值按官方常数独立写出。
import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { openLibrary, type OszFile } from './helpers/songSelect43m'
import { clickAtRest, dismissNotifications, quiet } from './helpers/songSelect43v'
import { selectOption } from './helpers/dropdown'
import { toneWav } from './helpers/menu05b'

test.setTimeout(150_000)

interface Diff {
  version: string
  creator: string
  /** 物件数与间隔：决定星级。 */
  n: number
  spacing: number
  jump: number
}

interface Set {
  id: number
  title: string
  artist: string
  diffs: Diff[]
}

const LONG_TITLE = 'Yuuaku no Inori - Anima immortalis Extended Collaboration Mix 2026 Remastered Edition'
const LONG_ARTIST = 'Hatsune Miku feat. Kagamine Rin and Kagamine Len and Megurine Luka (Vocaloid Collab)'
const HARD = 'Collab Hard Assorted Extended Hyper Expert Version'

const LONG: Set = {
  id: 252001,
  title: LONG_TITLE,
  artist: LONG_ARTIST,
  diffs: [
    { version: 'Normal', creator: 'Nanashi_no_Gonbee_and_Friends', n: 30, spacing: 600, jump: 80 },
    { version: 'Insane', creator: 'Cr-LongMapperName-ABCDEFGH', n: 120, spacing: 220, jump: 200 },
    { version: HARD, creator: 'Another_Very_Long_Mapper_Name', n: 400, spacing: 100, jump: 400 },
  ],
}
const SHORT: Set = {
  id: 252002,
  title: '252 Short',
  artist: 'Aa Short',
  diffs: [
    { version: 'Short-E', creator: 'Cr-S', n: 24, spacing: 500, jump: 60 },
    { version: 'Short-H', creator: 'Cr-S', n: 60, spacing: 300, jump: 150 },
  ],
}

function osuText(set: Set, d: Diff): string {
  const lines: string[] = []
  for (let i = 0; i < d.n; i++) {
    const t = 1000 + i * d.spacing
    const x = i % 2 === 0 ? 40 : 40 + d.jump
    const y = 60 + ((i * 37) % 3) * 100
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
Creator:${d.creator}
Version:${d.version}
Tags:
BeatmapID:0
BeatmapSetID:${set.id}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:9
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,600,4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`
}

function oszOf(set: Set): OszFile {
  const files: Record<string, Uint8Array> = { 'audio.wav': toneWav(1) }
  set.diffs.forEach((d, i) => {
    files[`${String(i + 1).padStart(2, '0')}-${set.id}.osu`] = new TextEncoder().encode(osuText(set, d))
  })
  return { name: `252-${set.id}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

/** 设了 `OW_ARTIFACT_DIR`（远端门禁 / 本机取证）时把整页截图写进去，供报告与视觉三轮引用。 */
async function keep(page: Page, name: string): Promise<void> {
  const dir = process.env.OW_ARTIFACT_DIR
  if (!dir) return
  mkdirSync(join(dir, '252'), { recursive: true })
  await page.screenshot({ path: join(dir, '252', `${name}.png`) }).catch(() => undefined)
  // 元件级（右列轮播盒 / 左列楔形）的放大截图：版式细节看这两张。
  await page.getByTestId('song-select-right').screenshot({ path: join(dir, '252', `${name}-right.png`) }).catch(() => undefined)
  await page.getByTestId('song-select-left').screenshot({ path: join(dir, '252', `${name}-left.png`) }).catch(() => undefined)
}

async function open(page: Page, sets: readonly Set[]): Promise<void> {
  await openLibrary(page, sets.map(oszOf), sets.reduce((n, s) => n + s.diffs.length, 0))
  await dismissNotifications(page)
  await quiet(page)
}

// ---- B-N3 ------------------------------------------------------------------------------------------------------------

test.describe('B-N3 单独成行的难度面板', () => {
  test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 })
  test('官方三 / 四行结构：标题、艺术家、[键数] 难度名 + 谱师、星级；没有文件名也没有模式文字（PanelBeatmapStandalone.cs:104-176）', async ({ page }) => {
    await open(page, [SHORT, LONG])
    await selectOption(page.getByTestId('sort-select'), 'difficulty')
    await quiet(page)
    await keep(page, 'N3-standalone-1280')
    const rows = await page.locator('.ss-row[data-panel-kind="standalone"]').evaluateAll((els) =>
      els.map((row) => {
        const rect = (sel: string) => row.querySelector<HTMLElement>(sel)?.getBoundingClientRect() ?? null
        const text = (sel: string) => row.querySelector<HTMLElement>(sel)?.textContent?.trim() ?? null
        const r = row.getBoundingClientRect()
        return {
          full: row.textContent ?? '',
          title: text('.ss-row-title'),
          artist: text('[data-testid="row-artist"]'),
          version: text('[data-testid="row-version"]'),
          mapper: text('[data-testid="row-mapper"]'),
          top: r.top,
          bottom: r.bottom,
          y: { title: rect('.ss-row-title')?.top ?? null, artist: rect('[data-testid="row-artist"]')?.top ?? null, version: rect('[data-testid="row-version"]')?.top ?? null, star: rect('[data-testid="row-star"]')?.top ?? null },
          starBottom: rect('[data-testid="row-star"]')?.bottom ?? null,
          testIdCount: row.querySelectorAll('[data-testid="row-star"]').length,
        }
      }),
    )
    expect(rows.length, '5 个难度各自成行（至少挂载了可见的几行）').toBeGreaterThanOrEqual(3)
    for (const r of rows) {
      expect(r.full, '面板上没有 .osz 文件名').not.toContain('.osz')
      expect(r.full, '面板上没有模式文字').not.toMatch(/\bosu\b\s*·|·\s*osu\b/)
      const set = [SHORT, LONG].find((s) => s.diffs.some((d) => d.version === r.version))!
      expect(set, `找得到「${r.version}」所属集合`).toBeTruthy()
      expect(r.title, '第一行只有标题').toBe(set.title)
      expect(r.artist, '第二行只有艺术家').toBe(set.artist)
      expect(r.mapper ?? '', '谱师接在难度名之后').toContain(set.diffs.find((d) => d.version === r.version)!.creator)
      expect(r.y.title!, '标题在艺术家之上').toBeLessThan(r.y.artist!)
      expect(r.y.artist!, '艺术家在难度行之上').toBeLessThan(r.y.version!)
      expect(r.y.version!, '难度行在星级行之上').toBeLessThan(r.y.star!)
      expect(r.starBottom!, '星级行没被面板裁掉').toBeLessThanOrEqual(r.bottom + 0.5)
    }
  })
})

// ---- B-N4 ------------------------------------------------------------------------------------------------------------

test.describe('B-N4 标题楔形星级胶囊字色', () => {
  test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 })
  test('≥ 9 星时楔形胶囊与轮播行胶囊同一个文字谱颜色（StarRatingDisplay.cs:162-165；OsuColour.cs:67-76）', async ({ page }) => {
    await open(page, [LONG])
    await selectOption(page.getByTestId('sort-select'), 'difficulty')
    await quiet(page)
    const row = page.locator('.ss-row[data-panel-kind="standalone"]').filter({ hasText: HARD })
    await clickAtRest(page, row.first().locator('.ss-row-title'))
    await expect(page.getByTestId('selected-version')).toHaveText(HARD)
    await expect(page.getByTestId('selected-star')).not.toHaveClass(/is-unknown/)
    await keep(page, 'N4-wedge-star')
    const read = await page.evaluate(() => {
      const wedge = document.querySelector<HTMLElement>('[data-testid="selected-star"]')!
      const pill = [...document.querySelectorAll<HTMLElement>('.ss-row')].find((r) => r.textContent?.includes('Collab Hard'))!.querySelector<HTMLElement>('[data-testid="row-star"]')!
      return { wedge: getComputedStyle(wedge).color, pill: getComputedStyle(pill).color, wedgeText: wedge.textContent }
    })
    expect(parseFloat(read.wedgeText ?? '0'), '夹具确实 ≥ 9 星').toBeGreaterThanOrEqual(9)
    expect(read.wedge, '楔形胶囊字色 = 轮播行胶囊字色').toBe(read.pill)
  })
})

// ---- B-N5 ------------------------------------------------------------------------------------------------------------

test.describe('B-N5 标题楔形跑马灯', () => {
  test.use({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 2 })
  test('长标题 / 艺术家溢出时按官方滚：先停 1000 ms，再 50 单位 / 秒左移（内容宽 + 50 单位），循环；放得下的不滚（MarqueeContainer.cs:35,62,125-138；BeatmapTitleWedge.cs:57-59,125,141）', async ({ page }) => {
    await open(page, [LONG])
    const wedge = page.getByTestId('title-wedge')
    const marquees = wedge.getByTestId('marquee')
    await keep(page, 'N5-wedge-1024')
    await expect(marquees, '标题与艺术家各一个跑马灯').toHaveCount(2)
    const dbg = await marquees.evaluateAll((els) => els.map((el) => ({ root: el.clientWidth, pad: getComputedStyle(el).paddingLeft, text: el.querySelector<HTMLElement>('.marquee-text')?.offsetWidth, probe: getComputedStyle(el.querySelector('.marquee-probe')!).width, btn: el.parentElement!.getBoundingClientRect().width, scrolling: el.getAttribute('data-scrolling') })))
    test.info().annotations.push({ type: '252:N5dbg', description: JSON.stringify(dbg) })
    console.log('N5dbg', JSON.stringify(dbg))
    await expect(marquees.nth(0)).toHaveAttribute('data-scrolling', 'true')
    await expect(marquees.nth(1)).toHaveAttribute('data-scrolling', 'true')
    const timelines = await marquees.evaluateAll((els) => {
      const probe = document.createElement('div')
      probe.style.cssText = 'position:absolute;visibility:hidden;width:var(--ss-u);height:1px'
      els[0]!.appendChild(probe)
      const u = probe.getBoundingClientRect().width
      probe.remove()
      return els.map((el) => {
        const flow = el.querySelector<HTMLElement>('.marquee-flow')!
        const content = el.querySelector<HTMLElement>('.marquee-main .marquee-text')!.offsetWidth
        const anim = flow.getAnimations()[0]
        const timing = anim?.effect?.getComputedTiming()
        const kf = anim?.effect && 'getKeyframes' in anim.effect ? (anim.effect as KeyframeEffect).getKeyframes() : []
        return { u, content, duration: Number(timing?.duration ?? 0), iterations: timing?.iterations ?? 0, stayOffset: Number(kf[1]?.offset ?? -1), endTranslate: String(kf[2]?.translate ?? ''), gap: parseFloat(getComputedStyle(flow).columnGap) }
      })
    })
    for (const tl of timelines) {
      const travel = tl.content + 50 * tl.u
      const cycle = 1000 + (travel * 1000) / (50 * tl.u)
      expect(tl.iterations, '无限循环').toBe(Infinity)
      expect(Math.abs(tl.duration - cycle), `一圈 = 停 1000 ms + (内容宽 + 50 单位) ÷ 50 单位每秒：期望 ${cycle.toFixed(1)}，实际 ${tl.duration}`).toBeLessThan(2)
      expect(Math.abs(tl.stayOffset - 1000 / cycle), '停留占一圈的 1000 ms').toBeLessThan(0.002)
      expect(Math.abs(parseFloat(tl.endTranslate) + travel), '终点位移 = −(内容宽 + 50 单位)').toBeLessThan(1)
      expect(Math.abs(tl.gap - 50 * tl.u), '两份内容之间的间距 50 单位').toBeLessThan(1)
    }
    // 放得下的短标题：不滚。
    await page.getByTestId('beatmap-sets').scrollIntoViewIfNeeded()
  })

  test('放得下的标题与艺术家不滚动', async ({ page }) => {
    await open(page, [SHORT])
    const marquees = page.getByTestId('title-wedge').getByTestId('marquee')
    await expect(marquees).toHaveCount(2)
    await expect(marquees.nth(0)).toHaveAttribute('data-scrolling', 'false')
    await expect(marquees.nth(1)).toHaveAttribute('data-scrolling', 'false')
  })
})

// ---- B-N6 ------------------------------------------------------------------------------------------------------------

test.describe('B-N6 无结果占位的回弹', () => {
  test.use({ viewport: { width: 1280, height: 720 } })
  test('已显示占位时再敲一个字：250 ms 防抖内不弹，筛选完成后才弹一次（SongSelect.cs:908-936；NoResultsPlaceholder.cs:128-134）', async ({ page }) => {
    await open(page, [SHORT])
    const search = page.getByTestId('search-input')
    await search.fill('zzzzzzzz')
    const body = page.getByTestId('no-results-body')
    await expect(body).toBeVisible()
    // 等进场（600 ms 淡入、1000 ms 回弹）走完。
    await page.waitForTimeout(1500)
    await page.evaluate(() => {
      const w = window as unknown as { __n6: { t: number; s: number }[]; __n6run: boolean }
      w.__n6 = []
      w.__n6run = true
      const t0 = performance.now()
      const step = () => {
        // 每帧重新取：筛选条件变化时 `{#key}` 会换掉元素。
        const el = document.querySelector<HTMLElement>('[data-testid="no-results-body"]')
        if (!el) {
          if (w.__n6run) requestAnimationFrame(step)
          return
        }
        const m =new DOMMatrixReadOnly(getComputedStyle(el).transform === 'none' ? 'matrix(1,0,0,1,0,0)' : getComputedStyle(el).transform)
        w.__n6.push({ t: performance.now() - t0, s: m.a })
        if (w.__n6run) requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    })
    await search.pressSequentially('qqq', { delay: 60 })
    await page.waitForTimeout(1500)
    const samples = await page.evaluate(() => {
      const w = window as unknown as { __n6: { t: number; s: number }[]; __n6run: boolean }
      w.__n6run = false
      return w.__n6
    })
    // 敲键在 0 ~ 180 ms 内完成，最后一个字落在约 120 ms；防抖 250 ms 后才筛选 ⇒ 在最后一键后 250 ms（≈ 370 ms）之前不该有任何缩放。
    const early = samples.filter((s) => s.t < 330)
    expect(early.length, '前 330 ms 有采样').toBeGreaterThan(3)
    expect(Math.min(...early.map((s) => s.s)), '防抖期间不缩放').toBeGreaterThan(0.999)
    const late = samples.filter((s) => s.t >= 330)
    expect(Math.min(...late.map((s) => s.s)), '筛选完成后弹一次（0.9 → 1）').toBeLessThan(0.97)
  })
})

// ---- B-13 ------------------------------------------------------------------------------------------------------------

test.describe('B-13 残余：1024 宽下难度名与谱师名都看得见', () => {
  test.use({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 2 })
  test('集内难度面板：长难度名被截断时谱师名仍至少露出一截（PanelBeatmap.cs:136-162）', async ({ page }) => {
    await open(page, [LONG])
    const rows = await page.locator('.ss-row.ss-row-in-set').evaluateAll((els) =>
      els.map((row) => {
        const title = row.querySelector<HTMLElement>('.ss-row-title')!.getBoundingClientRect()
        const versionEl = row.querySelector<HTMLElement>('[data-testid="row-version"]')!
        const mapperEl = row.querySelector<HTMLElement>('[data-testid="row-mapper"]')!
        const version = versionEl.getBoundingClientRect()
        const mapper = mapperEl.getBoundingClientRect()
        const u = parseFloat(getComputedStyle(row).getPropertyValue('--ss-u')) || row.getBoundingClientRect().height / 45
        // 自然宽（`scrollWidth`）比 40 单位短的名字（如「Normal」）只要完整露出就行。
        return {
          version: versionEl.textContent,
          titleRight: title.right,
          versionWidth: version.width,
          versionNatural: versionEl.scrollWidth,
          versionRight: version.right,
          mapperLeft: mapper.left,
          mapperRight: mapper.right,
          mapperWidth: mapper.width,
          mapperNatural: mapperEl.scrollWidth,
          u,
        }
      }),
    )
    await keep(page, 'B13-1024')
    expect(rows.length).toBe(3)
    for (const r of rows) {
      expect(r.mapperRight, `${r.version} 的谱师名没被行裁掉`).toBeLessThanOrEqual(r.titleRight + 0.5)
      expect(r.mapperWidth, `${r.version} 的谱师名至少露出 40 单位宽（或完整）`).toBeGreaterThanOrEqual(Math.min(r.mapperNatural, r.u * 40) - 1)
      expect(r.versionWidth, `${r.version} 的难度名至少露出 40 单位宽（或完整）`).toBeGreaterThanOrEqual(Math.min(r.versionNatural, r.u * 40) - 1)
      expect(r.versionRight, `${r.version} 的难度名不压到谱师名上`).toBeLessThanOrEqual(r.mapperLeft + 0.5)
    }
  })
})
