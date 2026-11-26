// 43n：选歌页轮播面板的选中态整块横移、面板间距、位置阻尼、各层的动效（悬停 / 选中 / 键盘选中 / 激活闪光 / 边缘阴影 / 节拍脉动）与页脚按钮闪光。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：
//   整块横移   `Screens/Select/Panel.cs:320-336` `updateXOffset`（`MoveToX(x, 400, OutQuint)`），`PanelXOffset` 分组 0 / 集合 20 / 单独难度 20 / 集内难度 60
//   间距       `Screens/Select/BeatmapCarousel.cs:53,66-93` `SPACING = 3`、`GetSpacingBetweenPanels`
//   阻尼       `Graphics/Carousel/Carousel.cs:996-997` `DampContinuously(…, 50, …)`
//   各层       `Panel.cs:136-162,171-206,225-237,286-318,338-348,391-394`；页脚 `Screens/Footer/ScreenFooterButton.cs:177-181,207-215`
// 期望值全部由本文件**独立**按官方重算（不 import 产品的 `src/screens/songSelect*.ts`）：u 与 vhh 按两层缩放链现算（同 `43g-songselect-carousel-scroll.spec.ts` 文件头）；
// 缓动用真公式（OutQuint = 1 − (1 − t)^5、Out = 1 − (1 − t)^2），与产品用的三次贝塞尔近似有 ≤ 0.05 的差（`EASE_TOL`）。
//
// 拔线对照：每组断言的量法写成一个返回「违规列表」的函数；正常页面要求列表为空，注入「拔线」CSS 之后的页面要求列表非空（量法本身有判别力）。
// 过渡与动画的读数一律取 Web Animations 的 `currentTime`（与同一时刻读到的计算样式配对），不靠挂钟；按帧采样，帧间隔取本次运行实测（本机 `--gpu` 下 rAF 约 31 ms，见 `tools/local/README.md`）。
import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { useFlatCarousel } from './helpers/songSelect43o'
import { measureGlyphContrast } from './helpers/glyphContrast'

const LAYOUT = 1 / 64
/** 真公式与产品里 `cubic-bezier` 近似之间的容差（占变化量的比例）。 */
const EASE_TOL = 0.05

// ---- 官方公式（独立实现） ---------------------------------------------------------------------------------------------

interface Official {
  u: number
  vhh: number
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
  return { u, vhh: vhhU * u }
}

const arcOffset = (d: number, vhh: number) => (3 - Math.sqrt(Math.max(0, 9 - d * d))) * vhh
const outQuint = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 5
const outQuad = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 2

type Kind = 'group' | 'set' | 'beatmap' | 'standalone'
const PANEL_X: Record<Kind, number> = { group: 0, set: 20, standalone: 20, beatmap: 60 }
/** `Panel.updateXOffset`（`Panel.cs:320-336`）。 */
function officialStateUnits(kind: Kind, f: { selected: boolean; expanded: boolean; keyboard: boolean }): number {
  let x = PANEL_X[kind] + 10
  if (!f.expanded && !f.selected) x += 25 * (kind === 'beatmap' || kind === 'standalone' ? 2 : 4)
  if (!f.keyboard) x += 25
  return x
}

/** `BeatmapCarousel.GetSpacingBetweenPanels`（`:66-93`），单位。 */
interface PanelInfo {
  kind: Kind
  expanded: boolean
  selected: boolean
}
function officialSpacingUnits(top: PanelInfo, bottom: PanelInfo, setsTogether: boolean): number {
  if ((top.kind === 'group') !== (bottom.kind === 'group')) return 6
  const isDiff = (k: Kind) => k === 'beatmap' || k === 'standalone'
  if (setsTogether) {
    if (bottom.kind === 'set' && bottom.expanded) return 6
    if (isDiff(top.kind) && bottom.kind === 'set') return 6
    if (isDiff(top.kind) || isDiff(bottom.kind)) return 3
  } else if (top.selected || bottom.selected) {
    return 6
  }
  return -3
}

// ---- 夹具与页面 -------------------------------------------------------------------------------------------------------

const SET_COUNT = 8

function title(n: number): string {
  return `43n fixture ${String(n).padStart(2, '0')}`
}

/** 102：加色层（悬停 / 选中 / 键盘光标）颜色 alpha 的本仓强度系数 `--panel-layer-gain`（`app.css`）：各层 alpha = 官方值 × 它。 */
async function layerGain(page: Page): Promise<number> {
  const gain = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.querySelector('.ss-row')!).getPropertyValue('--panel-layer-gain')))
  expect(gain > 0 && gain <= 1, `--panel-layer-gain 应在 (0, 1]：${gain}`).toBe(true)
  return gain
}

/** `audioSeconds`：每个集合音频的长度。节拍脉动的用例要音频比采样窗口长（短音频在点唱机里循环，节拍序号每圈归零，分组标题与集合面板的闪法分不开）。 */
function fixtures(audioSeconds: number): Array<{ name: string; mimeType: string; buffer: Buffer }> {
  return Array.from({ length: SET_COUNT }, (_, i) => {
    const n = i + 1
    // 艺术家按 3 个一组（1–3、4–6、7–8），首字母 A / B / C：按艺术家分组是按首字母分（官方 `GroupMode.Artist`），要有 3 个分组（单一分组不显示分组标题）。
    const osu = (version: string) =>
      buildMenuTestOsu({ setId: 843800 + n, version, title: title(n), previewTimeMs: 0, lastObjectTimeMs: 1500 }).replace(/^(Artist(?:Unicode)?):.*$/gm, `$1:${'ABC'[Math.ceil(n / 3) - 1]} 43n artist`)
    return { name: `43n-${n}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'a.osu': osu(`43n-${n}-A`), 'b.osu': osu(`43n-${n}-B`) }, toneWav(audioSeconds)) }
  })
}

async function importLibrary(page: Page, audioSeconds = 2): Promise<void> {
  await gotoSongSelect(page)
  await expect(page.getByTestId('empty-library')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles(fixtures(audioSeconds))
  // 导入是串行的：搜到最后一份就说明前面都处理完了。
  await page.getByTestId('search-input').fill(title(SET_COUNT))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1, { timeout: 60_000 })
  await page.getByTestId('search-input').fill('')
  await expect(page.getByTestId('beatmap-set').first()).toBeVisible()
}

/** 等列表静止：滚动位置与每块面板的盒子在相隔 4 帧的两次读数里完全一致、且没有面板上的过渡在跑（阻尼 / 位移 / 阴影）。 */
async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const list = document.querySelector('[data-testid="beatmap-sets"]') as HTMLElement
        const snap = () =>
          list.scrollTop + '|' + [...list.querySelectorAll('.ss-set, .ss-row, .ss-group-header')].map((el) => { const r = el.getBoundingClientRect(); return `${r.x.toFixed(3)},${r.y.toFixed(3)}` }).join(';')
        let last = snap()
        let still = 0
        const step = () => {
          const now = snap()
          const running = list.getAnimations({ subtree: true }).some((a) => a.playState === 'running' && a instanceof CSSTransition && ['translate', 'box-shadow'].includes(a.transitionProperty))
          if (now === last && !running) still++
          else {
            still = 0
            last = now
          }
          if (still >= 8) resolve()
          else requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
  )
}

interface PanelSnap {
  kind: Kind
  testid: string
  title: string
  box: { x: number; y: number; w: number; h: number }
  selected: boolean
  expanded: boolean
  keyboard: boolean
  /** 标题文字的 x（只有难度面板有）。 */
  textX: number | null
  stateX: number
}

interface ListSnap {
  left: number
  /** 滚动元素（136 起带出血：顶 = 选歌页顶、底 = 屏幕底）的上下沿 */
  top: number
  bottom: number
  /** 官方轮播盒（占位盒 `beatmap-sets-box`）的底：居中线按它算 */
  boxBottom: number
  panels: PanelSnap[]
}

async function snapshot(page: Page): Promise<ListSnap> {
  return page.getByTestId('beatmap-sets').evaluate((list) => {
    const lr = list.getBoundingClientRect()
    const panels = [...list.querySelectorAll<HTMLElement>('.ss-set, .ss-row, .ss-group-header')].map((el) => {
      const r = el.getBoundingClientRect()
      const kind = el.getAttribute('data-panel-kind') as 'group' | 'set' | 'beatmap' | 'standalone'
      const text = el.querySelector('.ss-row-title')?.getBoundingClientRect()
      return {
        kind,
        testid: el.getAttribute('data-testid') ?? '',
        title: (el.textContent ?? '').trim().slice(0, 24),
        box: { x: r.x, y: r.y, w: r.width, h: r.height },
        selected: el.classList.contains('active'),
        expanded: el.getAttribute('aria-expanded') === 'true',
        keyboard: el.getAttribute('data-keyboard-selected') === 'true',
        textX: text ? text.x : null,
        stateX: parseFloat(getComputedStyle(el).translate.split(' ')[0] ?? '0') || 0,
      }
    })
    const boxBottom = document.querySelector('[data-testid="beatmap-sets-box"]')!.getBoundingClientRect().bottom
    return { left: lr.x + list.clientLeft, top: lr.y + list.clientTop, bottom: lr.bottom - parseFloat(getComputedStyle(list).borderBottomWidth), boxBottom, panels }
  })
}

// ---- 量法：每个返回违规列表 ---------------------------------------------------------------------------------------------

/** 每块面板的 x = 弧形偏移（按它此刻中心算）+ 状态位移 × u，且选中 / 展开 / 键盘选中三个状态位照 `updateXOffset` 取值。 */
function checkPanelX(s: ListSnap, o: Official, centreLine: number): string[] {
  const bad: string[] = []
  for (const p of s.panels) {
    const yc = p.box.y + p.box.h / 2
    const ycClamped = Math.max(s.top - p.box.h / 2, Math.min(yc, s.bottom + p.box.h / 2))
    const d = Math.abs(ycClamped - centreLine) / o.vhh
    const predicted = arcOffset(d, o.vhh) + officialStateUnits(p.kind, p) * o.u
    const actual = p.box.x - s.left
    if (Math.abs(actual - predicted) > 3 * LAYOUT + 0.05) bad.push(`${p.kind}「${p.title}」x 实测 ${actual.toFixed(3)}，期望 ${predicted.toFixed(3)}（选中 ${p.selected} 展开 ${p.expanded} 键盘 ${p.keyboard}）`)
  }
  return bad
}

/** 整块平移：同种类、不同状态的两块面板，宽度相同，左右边缘移动同一段距离，面板里的文字随之同距平移。 */
function checkWholeBlock(s: ListSnap, a: PanelSnap, b: PanelSnap): string[] {
  const bad: string[] = []
  const dLeft = b.box.x - a.box.x
  const dRight = b.box.x + b.box.w - (a.box.x + a.box.w)
  // 两块面板的弧形偏移不同（中心位置不同）：把各自的弧形偏移从两边扣掉之后，剩下的才是状态位移之差——所以这里只比「内部」：宽度、相对位置。
  if (Math.abs(b.box.w - a.box.w) > 3 * LAYOUT) bad.push(`宽度变了：${a.box.w.toFixed(3)} → ${b.box.w.toFixed(3)}`)
  if (Math.abs(dLeft - dRight) > 3 * LAYOUT) bad.push(`左缘移动 ${dLeft.toFixed(3)}、右缘移动 ${dRight.toFixed(3)}，不是同一段`)
  if (a.textX !== null && b.textX !== null && Math.abs(b.textX - b.box.x - (a.textX - a.box.x)) > 3 * LAYOUT) bad.push('标题文字相对面板左缘的位置变了（没有随整块平移）')
  void s
  return bad
}

async function centreLineOf(page: Page, o: Official): Promise<number> {
  const s = await snapshot(page)
  // 居中线 = 轮播盒底 + 55u − vhh（43g 的 `centreLine`；136 起滚动元素带出血，轮播盒是占位盒）
  return s.boxBottom + 55 * o.u - o.vhh
}

// ---- 夹具共用：一个页面导入一次，按需切模式 -----------------------------------------------------------------------------

async function openGrouped(page: Page, viewport: { width: number; height: number }): Promise<{ o: Official; errors: string[] }> {
  const errors = collectPageErrors(page)
  await importLibrary(page)
  // 展开第 3 个集合：选推荐难度并展开
  await page.getByTestId('beatmap-set').filter({ hasText: title(3) }).click()
  await expect(page.getByTestId('beatmap-set').filter({ hasText: title(3) })).toHaveAttribute('aria-expanded', 'true')
  await settle(page)
  return { o: official(viewport.width, viewport.height), errors }
}

for (const viewport of [
  { width: 1024, height: 768 },
  { width: 1920, height: 1080 },
] as const) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport })

    test('整块横移（默认结构：集合面板 + 集内难度面板）：每块面板的 x = 弧形偏移 + 官方状态位移；选中且键盘选中的难度面板比同种类未选中的多突出 75u；整块平移、按钮随动', async ({ page }) => {
      test.setTimeout(150_000)
      const { o, errors } = await openGrouped(page, viewport)
      const c = await centreLineOf(page, o)
      const s = await snapshot(page)
      expect(checkPanelX(s, o, c)).toEqual([])

      const kbRow = s.panels.find((p) => p.kind === 'beatmap' && p.selected && p.keyboard)
      const idleRow = s.panels.find((p) => p.kind === 'beatmap' && !p.selected && !p.keyboard)
      const expandedSet = s.panels.find((p) => p.kind === 'set' && p.expanded)
      const idleSet = s.panels.find((p) => p.kind === 'set' && !p.expanded)
      expect(kbRow, '选中且键盘选中的集内难度面板').toBeDefined()
      expect(idleRow, '未选中的集内难度面板').toBeDefined()
      expect(expandedSet && idleSet, '展开的与未展开的集合面板').toBeTruthy()
      // 状态位移（单位）：官方字面值（票面 Desired behavior 第 1 条）：集内难度 70 / 145，集合面板 展开不是键盘选中 55 / 未展开 155。
      expect(kbRow!.stateX / o.u).toBeCloseTo(70, 3)
      expect(idleRow!.stateX / o.u).toBeCloseTo(145, 3)
      expect(idleRow!.stateX / o.u - kbRow!.stateX / o.u).toBeCloseTo(75, 3)
      expect(expandedSet!.stateX / o.u).toBeCloseTo(55, 3)
      expect(idleSet!.stateX / o.u).toBeCloseTo(155, 3)
      expect(checkWholeBlock(s, idleRow!, kbRow!)).toEqual([])
      expect(checkWholeBlock(s, idleSet!, expandedSet!)).toEqual([])
      expect(errors).toEqual([])
    })

    test('拔线：改回只用左边距让出（右缘不动、面板变窄），整块平移的量法变红', async ({ page }) => {
      test.setTimeout(150_000)
      const { o } = await openGrouped(page, viewport)
      await page.addStyleTag({
        content: `.ss-set, .ss-row, .ss-group-header { translate: none !important; transition: none !important; margin-left: calc(var(--ss-u) * var(--ss-panel-x, 0)) !important; }`,
      })
      await settle(page)
      const s = await snapshot(page)
      const kbRow = s.panels.find((p) => p.kind === 'beatmap' && p.selected && p.keyboard)!
      const idleRow = s.panels.find((p) => p.kind === 'beatmap' && !p.selected && !p.keyboard)!
      void o
      expect(checkWholeBlock(s, idleRow, kbRow).length, '只让左边距让出时，宽度 / 左右缘 / 按钮随动至少有一条不成立').toBeGreaterThan(0)
    })
  })
}

test.describe('1280x720', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('整块横移（每难度单独成行）：单独难度 选中且键盘选中 30、未选中 105（差 75u）', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await importLibrary(page)
    await useFlatCarousel(page)
    const pick = (await pickRows(page))[0]!
    await clickPick(page, pick)
    await expect(page.locator(sel(pick.key))).toHaveClass(/active/)
    await settle(page)
    const o = official(1280, 720)
    const s = await snapshot(page)
    expect(checkPanelX(s, o, await centreLineOf(page, o))).toEqual([])
    const kb = s.panels.find((p) => p.kind === 'standalone' && p.selected && p.keyboard)!
    const idle = s.panels.find((p) => p.kind === 'standalone' && !p.selected && !p.keyboard)!
    expect(kb.stateX / o.u).toBeCloseTo(30, 3)
    expect(idle.stateX / o.u).toBeCloseTo(105, 3)
    expect(checkWholeBlock(s, idle, kb)).toEqual([])
    expect(errors).toEqual([])
  })

  test('整块横移（分组标题）：展开且键盘选中 10、未展开 135', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await importLibrary(page)
    // 夹具里 8 个集合同一艺术家 ⇒ 只有一个分组；再多一个分组需要不同艺术家，这里只量单个标题：未展开（135）→ 点开（键盘选中且展开，10）。
    await selectOption(page.getByTestId('group-select'), 'artist')
    const header = page.getByTestId('group-header').first()
    await expect(header).toBeVisible()
    await settle(page)
    const o = official(1280, 720)
    const before = await snapshot(page)
    const h0 = before.panels.find((p) => p.kind === 'group')!
    // 选中的难度所在分组默认就是展开的；先收起再点开，量两种状态
    if (h0.expanded) {
      await header.click()
      await expect(header).toHaveAttribute('aria-expanded', 'false')
      await settle(page)
    }
    const collapsed = (await snapshot(page)).panels.find((p) => p.kind === 'group')!
    expect(collapsed.expanded).toBe(false)
    expect(collapsed.stateX / o.u, '未展开、不是键盘选中：0 + 10 + 100 + 25').toBeCloseTo(135, 3)
    await header.click()
    await expect(header).toHaveAttribute('aria-expanded', 'true')
    await settle(page)
    const opened = (await snapshot(page)).panels.find((p) => p.kind === 'group')!
    expect(opened.keyboard, '点分组标题 ⇒ 键盘光标落在标题上').toBe(true)
    expect(opened.stateX / o.u, '展开且键盘选中：0 + 10').toBeCloseTo(10, 3)
    expect(errors).toEqual([])
  })
})

// ============================================================================================================================
// 第二部分：间距、阻尼、过渡与各层的动效
// ============================================================================================================================

interface Samples<T> {
  samples: T[]
  times: number[]
}

/** 在页面里按 rAF 帧采样 `readSrc`（函数源码，参数是该帧的时间戳；返回 `undefined` 的帧丢掉），先开始采样、再做 `action`，之后再采 `ms` 毫秒。帧间隔读 `times`。 */
async function sampleWhile<T>(page: Page, readSrc: string, ms: number, action: () => Promise<void>): Promise<Samples<T>> {
  await page.evaluate((src) => {
    const read = new Function('now', `return (${src})(now)`) as (n: number) => unknown
    const w = window as unknown as { __s43n: { samples: unknown[]; times: number[]; stop: boolean } }
    w.__s43n = { samples: [], times: [], stop: false }
    const tick = (now: number) => {
      if (w.__s43n.stop) return
      const v = read(now)
      if (v !== undefined) {
        w.__s43n.samples.push(v)
        w.__s43n.times.push(now)
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, readSrc)
  await action()
  await page.waitForTimeout(ms)
  return page.evaluate(() => {
    const w = window as unknown as { __s43n: { samples: unknown[]; times: number[]; stop: boolean } }
    w.__s43n.stop = true
    return { samples: w.__s43n.samples, times: w.__s43n.times }
  }) as Promise<Samples<T>>
}

const meanFrame = (times: number[]): number => (times.length > 1 ? (times[times.length - 1]! - times[0]!) / (times.length - 1) : NaN)

/** 注入一段「拔线」CSS，之后等它生效。 */
async function mutate(page: Page, css: string): Promise<void> {
  await page.addStyleTag({ content: css })
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
}

async function flatLibrary(page: Page): Promise<string[]> {
  const errors = collectPageErrors(page)
  await importLibrary(page)
  await useFlatCarousel(page)
  await settle(page)
  return errors
}

/** 平铺结构里挑一个未选中的面板点开（不是已选中的：点已选中的难度面板是开局），返回它的 `data-diff-key`。 */
async function clickOtherRow(page: Page, preferred: number): Promise<{ key: string; index: number }> {
  const rows = page.getByTestId('beatmap-row')
  const count = await rows.count()
  for (const index of [preferred, preferred + 3, 2]) {
    if (index >= count) continue
    const cls = (await rows.nth(index).getAttribute('class')) ?? ''
    if (cls.includes('active')) continue
    const key = (await rows.nth(index).getAttribute('data-diff-key')) ?? ''
    await rows.nth(index).click()
    return { key, index }
  }
  throw new Error('找不到可点的未选中面板')
}

const sel = (key: string) => `[data-diff-key="${key}"]`

interface Pick {
  key: string
  x: number
  y: number
}

/** 当前挂载的未选中难度面板里，标题中心真能命中自己（没被别的面板、滤镜栏盖住，也在列表可见区内）的那些，按离列表中心的远近排序；`exclude` 里的键不要。
 *  按键挑、按坐标点：列表重排或滚动之后 `nth(i)` 指到别的面板，坐标与键不会。 */
async function pickRows(page: Page, exclude: string[] = []): Promise<Pick[]> {
  return page.evaluate((exclude) => {
    const list = document.querySelector('[data-testid="beatmap-sets"]') as HTMLElement
    const lr = list.getBoundingClientRect()
    const mid = lr.top + lr.height / 2
    const out: Array<{ key: string; x: number; y: number; d: number }> = []
    for (const row of document.querySelectorAll<HTMLElement>('.ss-row')) {
      const key = row.getAttribute('data-diff-key') ?? ''
      if (row.classList.contains('active') || exclude.includes(key)) continue
      const title = row.querySelector('.ss-row-title')
      if (!title) continue
      const tr = title.getBoundingClientRect()
      const x = tr.left + Math.min(tr.width, 120) / 2
      const y = tr.top + tr.height / 2
      if (y < lr.top + 4 || y > lr.bottom - 4 || x < lr.left + 4 || x > lr.right - 4) continue
      const hit = document.elementFromPoint(x, y)
      if (!hit || !row.contains(hit)) continue
      out.push({ key, x, y, d: Math.abs(y - mid) })
    }
    return out.sort((a, b) => a.d - b.d).map(({ key, x, y }) => ({ key, x, y }))
  }, exclude)
}

/** 点一个坐标（真实鼠标）。 */
async function clickPick(page: Page, pick: Pick): Promise<void> {
  await page.mouse.click(pick.x, pick.y)
}

test.describe('1280x720 间距、阻尼、过渡与各层', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('间距：相邻面板之间的空隙 = 官方 GetSpacingBetweenPanels（两种分组模式各一组）', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await importLibrary(page)
    const o = official(1280, 720)
    const gapsOf = async (setsTogether: boolean): Promise<string[]> => {
      await settle(page)
      const s = await snapshot(page)
      const panels = [...s.panels].sort((a, b) => a.box.y - b.box.y)
      const bad: string[] = []
      for (let i = 1; i < panels.length; i++) {
        const top = panels[i - 1]!
        const bottom = panels[i]!
        const actual = bottom.box.y - (top.box.y + top.box.h)
        const expected = officialSpacingUnits(top, bottom, setsTogether) * o.u
        if (Math.abs(actual - expected) > 3 * LAYOUT + 0.05) bad.push(`${top.kind}→${bottom.kind}：实测 ${(actual / o.u).toFixed(3)}u，期望 ${(expected / o.u).toFixed(3)}u`)
      }
      expect(panels.length, '至少有 5 块相邻面板可量').toBeGreaterThanOrEqual(5)
      return bad
    }
    // 成组（默认）：集合面板 + 集内难度面板，展开第 3 个
    await page.getByTestId('beatmap-set').filter({ hasText: title(3) }).click()
    await expect(page.getByTestId('beatmap-set').filter({ hasText: title(3) })).toHaveAttribute('aria-expanded', 'true')
    expect(await gapsOf(true)).toEqual([])
    // 拔线：任何一处间距被改掉，量法必须红
    await mutate(page, `.ss-set, .ss-row { margin-top: 5px !important; }`)
    expect((await gapsOf(true)).length, '间距被改掉后量法应当报违规').toBeGreaterThan(0)
    // 每难度单独成行：选中项两侧 +6，其余 −3
    await page.reload()
    await gotoSongSelect(page).catch(() => undefined)
    await useFlatCarousel(page)
    const picked = (await pickRows(page))[0]!
    await clickPick(page, picked)
    await expect(page.locator(sel(picked.key))).toHaveClass(/active/)
    expect(await gapsOf(false)).toEqual([])
    expect(errors).toEqual([])
  })

  test('位置阻尼：布局变化后面板不跳变，剩余距离每 50 ms 减半（与帧率无关）；静止后不再有写入', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = await flatLibrary(page)
    // 探针 = 当前选中的面板：点它旁边的面板之后，选中项两侧的官方间距（+6u）挪到新选中项两侧，原选中项与新选中项各移 9u，其余面板不动（`BeatmapCarousel.cs:66-93`）。
    // 136 之前这里取第 8 个挂载的面板，恰好就是选中项；出血之后滚动元素上伸、上方多挂载两三块面板，第 8 块落到选中项上方、点了之后它不动，读不到任何衰减。
    const probeKey = (await page.locator('.ss-row.active').getAttribute('data-diff-key')) ?? ''
    expect(probeKey, '前提：有选中的难度面板').not.toBe('')
    const clickTarget = (await pickRows(page, [probeKey]))[0]!
    const readSrc = `(now) => { const el = document.querySelector('${sel(probeKey)}'); if (!el) return undefined; return { now, ty: new DOMMatrix(getComputedStyle(el).transform).f } }`
    const out = await sampleWhile<{ now: number; ty: number }>(page, readSrc, 1200, async () => {
      await clickPick(page, clickTarget)
    })
    const moving = out.samples.filter((s) => Math.abs(s.ty) > 0.5)
    expect(moving.length, '点另一个面板之后，探针面板的剩余距离是连续衰减的若干帧，不是跳变').toBeGreaterThanOrEqual(3)
    const o = official(1280, 720)
    // 起点的量级不超过两处间距变化之和（2 × 9u）；之后逐帧衰减比 = 2^(−Δt/50)
    expect(Math.abs(moving[0]!.ty)).toBeLessThanOrEqual(2 * 9 * o.u + 0.5)
    const bad: string[] = []
    // 同一帧里采样器的 rAF 回调与产品的 rAF 回调谁先谁后不定：采样器读到的可能是「这一帧」的步进结果，也可能是「上一帧」的（晚一帧）。
    // 前一种这一步的耗时是 now[i] − now[i−1]，后一种是 now[i−1] − now[i−2]；两种预测都不吻合才算违规。
    for (let i = 1; i < moving.length; i++) {
      const dtSame = moving[i]!.now - moving[i - 1]!.now
      const dtLag = i >= 2 ? moving[i - 1]!.now - moving[i - 2]!.now : dtSame
      const tol = 0.02 * Math.abs(moving[0]!.ty) + 0.05
      if (i === 1) {
        // 第一步的耗时是「布局变化 → 第一次绘制」，在 0 到一帧之间不定（再加采样器晚一帧的可能）：只要求落在「没衰减」与「衰减两帧」之间。
        const lo = moving[0]!.ty * 0.5 ** ((2 * dtSame) / 50)
        const [a, b] = lo < moving[0]!.ty ? [lo, moving[0]!.ty] : [moving[0]!.ty, lo]
        if (moving[1]!.ty < a - tol || moving[1]!.ty > b + tol) bad.push(`第 1 帧（首步）：实测 ${moving[1]!.ty.toFixed(3)}，应在 ${a.toFixed(3)} 与 ${b.toFixed(3)} 之间`)
        continue
      }
      const errs =[dtSame, dtLag].map((dt) => Math.abs(moving[i]!.ty - moving[i - 1]!.ty * 0.5 ** (dt / 50)))
      if (Math.min(...errs) > tol) bad.push(`第 ${i} 帧：dt=${dtSame.toFixed(1)} / ${dtLag.toFixed(1)}ms，实测 ${moving[i]!.ty.toFixed(3)}，期望 ${(moving[i - 1]!.ty * 0.5 ** (dtSame / 50)).toFixed(3)} / ${(moving[i - 1]!.ty * 0.5 ** (dtLag / 50)).toFixed(3)}`)
    }
    expect(bad, `帧间隔实测约 ${meanFrame(out.times).toFixed(1)} ms；每帧的剩余距离按半衰期 50 ms 衰减`).toEqual([])
    // 静止：之后的 transform 不再变（没有写入）
    await settle(page)
    const rest = await page.evaluate((s) => getComputedStyle(document.querySelector(s)!).transform, sel(probeKey))
    await page.waitForTimeout(300)
    expect(await page.evaluate((s) => getComputedStyle(document.querySelector(s)!).transform, sel(probeKey))).toBe(rest)
    expect(errors).toEqual([])
  })

  test('状态位移的过渡：选中切换时 translate 用 400 ms OutQuint 走到新位置，按帧采样的中段值与曲线一致；首次挂载的面板不过渡', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = await flatLibrary(page)
    const o = official(1280, 720)
    const rows = page.getByTestId('beatmap-row')
    const target = (await pickRows(page))[0]!
    const key = target.key
    void rows
    const readSrc = `(now) => { const el = document.querySelector('${sel(key)}'); if (!el) return undefined; const a = el.getAnimations().find((x) => x instanceof CSSTransition && x.transitionProperty === 'translate'); if (!a) return undefined; const kf = a.effect.getKeyframes(); return { now, t: a.currentTime, dur: a.effect.getTiming().duration, from: parseFloat(kf[0].translate), to: parseFloat(kf[kf.length - 1].translate), at: parseFloat(getComputedStyle(el).translate) } }`
    const out = await sampleWhile<{ now: number; t: number; dur: number; from: number; to: number; at: number }>(page, readSrc, 700, async () => {
      await clickPick(page, target)
    })
    expect(out.samples.length, '过渡期间至少 3 帧').toBeGreaterThanOrEqual(3)
    const first = out.samples[0]!
    expect(first.dur).toBe(400)
    expect(first.from / o.u).toBeCloseTo(105, 1)
    expect(first.to / o.u).toBeCloseTo(30, 1)
    const bad: string[] = []
    let mid = 0
    for (const s of out.samples) {
      const predicted = s.from + (s.to - s.from) * outQuint(s.t / 400)
      if (s.t > 40 && s.t < 360) mid++
      if (Math.abs(s.at - predicted) > EASE_TOL * Math.abs(s.to - s.from)) bad.push(`t=${s.t.toFixed(0)}：实测 ${s.at.toFixed(2)}，期望 ${predicted.toFixed(2)}`)
    }
    expect(bad, `帧间隔实测约 ${meanFrame(out.times).toFixed(1)} ms`).toEqual([])
    expect(mid, '中段（40–360 ms）至少采到 1 帧').toBeGreaterThanOrEqual(1)

    // 首次挂载不过渡：把已选中（带阴影、带位移）的面板用搜索筛掉（卸载）再清空搜索（重新挂载），重新挂载的那一帧起就没有 translate / box-shadow 的过渡在跑
    await settle(page)
    await page.getByTestId('search-input').fill('no-such-title-43n')
    await expect.poll(async () => page.locator(sel(key)).count(), { message: '筛掉之后选中的面板已卸载' }).toBe(0)
    const remount = await sampleWhile<{ n: number; shadow: string }>(
      page,
      `(now) => { const el = document.querySelector('${sel(key)}'); if (!el) return undefined; return { n: el.getAnimations().filter((x) => x instanceof CSSTransition && (x.transitionProperty === 'translate' || x.transitionProperty === 'box-shadow')).length, shadow: getComputedStyle(el).boxShadow } }`,
      // 120 / B-08：清空搜索照官方要等 250 ms 防抖才重筛（`SongSelect.cs:870-885`），面板在那之后才重新挂载；窗口在原 400 ms 上加这 250 ms。
      650,
      async () => {
        await page.getByTestId('search-input').fill('')
      },
    )
    expect(remount.samples.length, '重新挂载后采到样本').toBeGreaterThanOrEqual(1)
    expect(remount.samples.every((s) => s.n === 0), '首次出现的面板：位移与阴影都没有过渡').toBe(true)
    expect(errors).toEqual([])
  })

  test('激活闪光：面板被激活时白色（自带 0.4）加色层从 1 起 1000 ms OutQuint 降到 0，有效亮度从 0.4 起；拔线：改成不透明纯白，量法变红', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = await flatLibrary(page)
    const firstPick = (await pickRows(page))[0]!
    const key = firstPick.key
    const readSrc = `(now) => { const el = document.querySelector('${sel(key)} [data-testid="panel-activation-flash"]'); if (!el) return undefined; const a = el.getAnimations()[0]; const cs = getComputedStyle(el); const bg = cs.backgroundColor; const alphaMatch = /\\/\\s*([0-9.]+)\\s*\\)/.exec(bg) || /,\\s*([0-9.]+)\\)$/.exec(bg); return { now, t: a ? a.currentTime : null, opacity: parseFloat(cs.opacity), alpha: alphaMatch ? parseFloat(alphaMatch[1]) : 1, blend: cs.mixBlendMode, dur: a ? a.effect.getTiming().duration : null } }`
    interface Flash {
      now: number
      t: number | null
      opacity: number
      alpha: number
      blend: string
      dur: number | null
    }
    const measure = async (pick: Pick, flashKey: string): Promise<{ bad: string[]; peak: number; n: number }> => {
      const src = readSrc.replace(sel(key), sel(flashKey))
      const out = await sampleWhile<Flash>(page, src, 1300, async () => {
        await clickPick(page, pick)
      })
      const bad: string[] = []
      let peak = 0
      let n = 0
      for (const s of out.samples) {
        if (s.t === null) continue
        n++
        const effective = s.opacity * s.alpha
        peak = Math.max(peak, effective)
        const predicted = 0.4 * (1 - outQuint(s.t / 1000))
        if (s.blend !== 'plus-lighter') bad.push(`混合方式 ${s.blend}`)
        if (Math.abs(s.alpha - 0.4) > 0.005) bad.push(`颜色自带的不透明度 ${s.alpha}，应为 0.4`)
        if (s.dur !== 1000) bad.push(`时长 ${s.dur}`)
        if (Math.abs(effective - predicted) > EASE_TOL * 0.4 + 0.004) bad.push(`t=${s.t.toFixed(0)}：有效亮度 ${effective.toFixed(3)}，期望 ${predicted.toFixed(3)}`)
      }
      return { bad: [...new Set(bad)], peak, n }
    }
    const first = await measure(firstPick, key)
    expect(first.n, '闪光期间采到样本').toBeGreaterThanOrEqual(3)
    expect(first.bad).toEqual([])
    expect(first.peak, '有效亮度从 0.4 起，不是不透明的纯白').toBeLessThanOrEqual(0.4 + 0.005)
    expect(first.peak).toBeGreaterThan(0.2)
    // 拔线：层改成不透明纯白，量法要红（再点一次同一个面板 = 开局，换点另一个）
    await settle(page)
    await mutate(page, `[data-testid="panel-activation-flash"] { background: #fff !important; }`)
    const secondPick = (await pickRows(page, [key]))[0]!
    const second = await measure(secondPick, secondPick.key)
    expect(second.n, '拔线之后也采到了闪光样本').toBeGreaterThanOrEqual(1)
    expect(second.bad.length, '不透明纯白的闪光层，量法应报违规').toBeGreaterThan(0)
    expect(errors).toEqual([])
  })

  test('页脚按钮闪光：可用时点击，白色（自带 0.9）加色层 800 ms OutQuint 降到 0；禁用时不闪', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    // 禁用的：空库时随机按钮禁用，强制点击也不闪
    await gotoSongSelect(page)
    await expect(page.getByTestId('empty-library')).toBeVisible()
    const random = page.getByTestId('random-button')
    await expect(random).toBeDisabled()
    await random.click({ force: true })
    await page.waitForTimeout(300)
    expect(await random.locator('.ss-footer-flash').evaluate((el) => el.getAnimations().length), '禁用的按钮被点击：没有闪光动画').toBe(0)
    // 可用的：选项按钮
    const readSrc = `(now) => { const el = document.querySelector('[data-testid="footer-options"] .ss-footer-flash'); if (!el) return undefined; const a = el.getAnimations()[0]; if (!a) return undefined; const cs = getComputedStyle(el); const alphaMatch = /\\/\\s*([0-9.]+)\\s*\\)/.exec(cs.backgroundColor) || /,\\s*([0-9.]+)\\)$/.exec(cs.backgroundColor); return { t: a.currentTime, dur: a.effect.getTiming().duration, opacity: parseFloat(cs.opacity), alpha: alphaMatch ? parseFloat(alphaMatch[1]) : 1, blend: cs.mixBlendMode } }`
    const out = await sampleWhile<{ t: number; dur: number; opacity: number; alpha: number; blend: string }>(page, readSrc, 1000, async () => {
      await page.getByTestId('footer-options').click()
    })
    expect(out.samples.length).toBeGreaterThanOrEqual(3)
    const bad: string[] = []
    for (const s of out.samples) {
      if (s.blend !== 'plus-lighter') bad.push(`混合方式 ${s.blend}`)
      if (Math.abs(s.alpha - 0.9) > 0.005) bad.push(`自带不透明度 ${s.alpha}`)
      if (s.dur !== 800) bad.push(`时长 ${s.dur}`)
      const predicted = 0.9 * (1 - outQuint(s.t / 800))
      if (Math.abs(s.opacity * s.alpha - predicted) > EASE_TOL * 0.9 + 0.005) bad.push(`t=${s.t.toFixed(0)}：有效亮度 ${(s.opacity * s.alpha).toFixed(3)}，期望 ${predicted.toFixed(3)}`)
    }
    expect([...new Set(bad)]).toEqual([])
    expect(Math.max(...out.samples.map((s) => s.opacity * s.alpha))).toBeLessThanOrEqual(0.9 + 0.005)
    expect(errors).toEqual([])
  })

  test('键盘选中层：成为键盘选中项 80 ms Out 升到 1、再 2000 ms OutQuint 降到 0.5；不再是 1000 ms OutQuint 降到 0', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = await flatLibrary(page)
    const kbPick = (await pickRows(page))[0]!
    const key = kbPick.key
    const inSrc = `(now) => { const el = document.querySelector('${sel(key)}'); if (!el) return undefined; const a = document.getAnimations().find((x) => x.effect && x.effect.target === el && x.effect.pseudoElement === '::after'); if (!a) return undefined; return { t: a.currentTime, at: parseFloat(getComputedStyle(el, '::after').opacity), blend: getComputedStyle(el, '::after').mixBlendMode } }`
    const fadeIn = await sampleWhile<{ t: number; at: number; blend: string }>(page, inSrc, 2300, async () => {
      await clickPick(page, kbPick)
    })
    expect(fadeIn.samples.length).toBeGreaterThanOrEqual(10)
    const expectedIn = (t: number) => (t < 80 ? outQuad(t / 80) : 1 - 0.5 * outQuint((t - 80) / 2000))
    const bad: string[] = []
    for (const s of fadeIn.samples) {
      if (s.blend !== 'plus-lighter') bad.push(`混合方式 ${s.blend}`)
      if (Math.abs(s.at - expectedIn(Math.min(s.t, 2080))) > 0.04) bad.push(`t=${s.t.toFixed(0)}：实测 ${s.at.toFixed(3)}，期望 ${expectedIn(Math.min(s.t, 2080)).toFixed(3)}`)
    }
    expect([...new Set(bad)]).toEqual([])
    expect(Math.max(...fadeIn.samples.map((s) => s.at)), '升到 1 附近').toBeGreaterThan(0.9)
    // 稳态 0.5
    expect(await page.evaluate((k) => parseFloat(getComputedStyle(document.querySelector(`[data-diff-key="${k}"]`)!, '::after').opacity), key)).toBeCloseTo(0.5, 2)
    // 不再是键盘选中项：换一个别的面板，旧的那层 1000 ms OutQuint 淡出，从层此刻的值起（官方 `FadeOut` 相对当前值）。
    // 层的淡出是面板 `::after` 上的 Web Animations（`PanelLayers.svelte`），时长 1000 ms 的那一条；起点读它第一帧的值。
    const outSrcFor = (k: string): string =>
      `(now) => { const el = document.querySelector('${sel(k)}'); if (!el) return { gone: true }; const all = document.getAnimations().filter((x) => x.effect && x.effect.target === el && x.effect.pseudoElement === '::after'); const a = all.find((x) => x.effect.getTiming().duration === 1000); const at = parseFloat(getComputedStyle(el, '::after').opacity); if (!a) return { diag: { kb: el.getAttribute('data-keyboard-selected'), at, anims: all.map((x) => x.constructor.name + ':' + x.effect.getTiming().duration + ':' + x.playState) } }; return { t: a.currentTime, dur: a.effect.getTiming().duration, from: Number(a.effect.getKeyframes()[0].opacity), at } }`
    type Out = { t?: number; dur?: number; from?: number; at?: number; gone?: boolean; diag?: unknown }
    const outCheck = (all: Out[], what: string): { from: number; first: number; firstT: number; bad: string[] } => {
      const samples = all.filter((s): s is { t: number; dur: number; from: number; at: number } => s.t !== undefined)
      expect(samples.length, `${what}：旧行上的淡出动画采到的样本；现场：${JSON.stringify(all.slice(0, 6))}`).toBeGreaterThanOrEqual(3)
      const bad: string[] = []
      for (const s of samples) {
        if (s.dur !== 1000) bad.push(`时长 ${s.dur}`)
        const predicted = s.from * (1 - outQuint(s.t / 1000))
        if (Math.abs(s.at - predicted) > s.from * EASE_TOL + 0.01) bad.push(`t=${s.t.toFixed(0)}：实测 ${s.at.toFixed(3)}，期望 ${predicted.toFixed(3)}`)
      }
      return { from: samples[0]!.from, first: samples[0]!.at, firstT: samples[0]!.t, bad: [...new Set(bad)] }
    }
    const otherPick = (await pickRows(page, [key]))[0]!
    const fadeOutAll = await sampleWhile<Out>(page, outSrcFor(key), 1200, async () => {
      await clickPick(page, otherPick)
    })
    const settled = outCheck(fadeOutAll.samples, '稳态后')
    expect(settled.bad).toEqual([])
    expect(settled.from, '稳态（淡入走完）之后淡出的起点是 0.5').toBeCloseTo(0.5, 2)
    // 连按：刚成为键盘选中项 250 ms（淡入还在 1 → 0.5 的下降段上，值约 0.8）就换走——淡出要从那一刻的值接着走，不能先跳到别的值（拔线：用 CSS 动画 + 过渡时，旧行的层瞬间消失）
    const [quickA, quickB] = (await pickRows(page, [key, otherPick.key])).slice(0, 2)
    expect(quickA && quickB, '还有两个可点的面板').toBeTruthy()
    await clickPick(page, quickA!)
    await page.waitForTimeout(250)
    const quickOut = await sampleWhile<Out>(page, outSrcFor(quickA!.key), 1200, async () => {
      await clickPick(page, quickB!)
    })
    const quick = outCheck(quickOut.samples, '连按')
    expect(quick.bad).toEqual([])
    expect(quick.from, '淡入进行中换走：淡出的起点是那一刻的值（0.6–1）').toBeGreaterThan(0.6)
    expect(quick.from).toBeLessThan(1.0001)
    // 281：淡出动画在点击之后那一帧的 rAF 里建（起点回填到点击时刻，画出来的第一帧已是淡出曲线上的值），本采样器的 rAF 排在它前面，
    // 第一份带淡出动画的样本晚一帧，淡出已经走了一两帧的量。所以「没有跳变」按样本自己的时刻比：第一份样本落在淡出开始后 3 帧内，
    // 值与淡出曲线在那一刻的值相差不大（拔线：CSS 动画 + 过渡时旧行的层瞬间消失，值是 0）。
    const frame = meanFrame(quickOut.times)
    expect(quick.firstT, `第一份淡出样本在淡出开始后 3 帧内（帧间隔 ${frame.toFixed(1)} ms）`).toBeLessThanOrEqual(3 * frame + 1)
    expect(Math.abs(quick.first - quick.from * (1 - outQuint(quick.firstT / 1000))), '第一帧的值在淡出曲线上（没有跳变）').toBeLessThan(0.08)
    expect(errors).toEqual([])
  })

  test('悬停层：鼠标进入 100 ms OutQuint 淡入、离开 1000 ms OutQuint 淡出；加色混合，蓝色系 0.1（× 加色层强度系数）不透明度', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = await flatLibrary(page)
    const hoverPick = (await pickRows(page))[0]!
    const key = hoverPick.key
    await page.mouse.move(2, 2)
    await settle(page)
    const readSrc = `(now) => { const el = document.querySelector('${sel(key)} [data-testid="panel-hover-layer"]'); if (!el) return undefined; const a = el.getAnimations().find((x) => x instanceof CSSTransition && x.transitionProperty === 'opacity'); const cs = getComputedStyle(el); const m = /color\\(srgb ([0-9.e-]+) ([0-9.e-]+) ([0-9.e-]+)(?: \\/ ([0-9.e-]+))?\\)/.exec(cs.backgroundColor) || /rgba?\\(([0-9.]+), ([0-9.]+), ([0-9.]+)(?:, ([0-9.]+))?\\)/.exec(cs.backgroundColor); return { t: a ? a.currentTime : null, dur: a ? a.effect.getTiming().duration : null, at: parseFloat(cs.opacity), blend: cs.mixBlendMode, rgb: m ? [m[1], m[2], m[3], m[4] ?? '1'].map(Number) : null } }`
    type Hover = { t: number | null; dur: number | null; at: number; blend: string; rgb: number[] | null }
    const inn = await sampleWhile<Hover>(page, readSrc, 400, async () => {
      await page.mouse.move(hoverPick.x, hoverPick.y)
    })
    const bad: string[] = []
    for (const s of inn.samples) {
      if (s.blend !== 'plus-lighter') bad.push(`混合方式 ${s.blend}`)
      if (s.t === null) continue
      if (s.dur !== 100) bad.push(`淡入时长 ${s.dur}`)
      if (Math.abs(s.at - outQuint(s.t / 100)) > EASE_TOL) bad.push(`淡入 t=${s.t.toFixed(0)}：实测 ${s.at.toFixed(3)}，期望 ${outQuint(s.t / 100).toFixed(3)}`)
    }
    expect([...new Set(bad)]).toEqual([])
    const colour = inn.samples.find((s) => s.rgb)!.rgb!
    const scale = colour[0]! > 1 ? 255 : 1
    // 102：官方 0.1 × 本仓的加色层强度系数（`app.css` 的 `--panel-layer-gain`）。
    const gain = await layerGain(page)
    expect(colour[3], `0.1 × 强度系数 ${gain} 的不透明度`).toBeCloseTo(0.1 * gain, 2)
    expect(colour[2]! / scale, '蓝色系：蓝分量大于红分量').toBeGreaterThan(colour[0]! / scale)
    expect(inn.samples[inn.samples.length - 1]!.at, '淡入之后到 1').toBeCloseTo(1, 2)
    const out = await sampleWhile<Hover>(page, readSrc, 1200, async () => {
      await page.mouse.move(2, 2)
    })
    const badOut: string[] = []
    for (const s of out.samples) {
      if (s.t === null) continue
      if (s.dur !== 1000) badOut.push(`淡出时长 ${s.dur}`)
      if (Math.abs(s.at - (1 - outQuint(s.t / 1000))) > EASE_TOL) badOut.push(`淡出 t=${s.t.toFixed(0)}：实测 ${s.at.toFixed(3)}，期望 ${(1 - outQuint(s.t / 1000)).toFixed(3)}`)
    }
    expect([...new Set(badOut)]).toEqual([])
    // 拔线：悬停改回直接换底色（层不过渡）⇒ 采不到 100 ms 的淡入
    await mutate(page, `[data-testid="panel-hover-layer"] { transition: none !important; }`)
    const cut = await sampleWhile<Hover>(page, readSrc, 300, async () => {
      await page.mouse.move(hoverPick.x, hoverPick.y)
    })
    expect(cut.samples.filter((s) => s.t !== null).length, '没有过渡了：采不到 100 ms 的淡入').toBe(0)
    expect(errors).toEqual([])
  })

  test('选中层与边缘阴影：宽 0.8 倍面板、贴右缘、左 0 右 0.5（× 加色层强度系数）的强调色渐变、加色；100 / 200 ms OutQuint 开关；阴影半径 2 / 4；拔线对照', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = await flatLibrary(page)
    const o = official(1280, 720)
    const selPick = (await pickRows(page))[0]!
    const key = selPick.key
    const readSrc = `(now) => { const el = document.querySelector('${sel(key)}'); if (!el) return undefined; const layer = el.querySelector('[data-testid="panel-selection-layer"]'); const a = layer.getAnimations().find((x) => x instanceof CSSTransition && x.transitionProperty === 'opacity'); const cs = getComputedStyle(layer); const sh = el.getAnimations().find((x) => x instanceof CSSTransition && x.transitionProperty === 'box-shadow'); return { t: a ? a.currentTime : null, dur: a ? a.effect.getTiming().duration : null, at: parseFloat(cs.opacity), shT: sh ? sh.currentTime : null, shDur: sh ? sh.effect.getTiming().duration : null } }`
    type Sel = { t: number | null; dur: number | null; at: number; shT: number | null; shDur: number | null }
    const inn = await sampleWhile<Sel>(page, readSrc, 700, async () => {
      await clickPick(page, selPick)
    })
    const withT = inn.samples.filter((s) => s.t !== null)
    expect(withT.length, '淡入期间采到样本').toBeGreaterThanOrEqual(1)
    const bad: string[] = []
    for (const s of withT) {
      if (s.dur !== 100) bad.push(`淡入时长 ${s.dur}`)
      if (Math.abs(s.at - outQuint(s.t! / 100)) > EASE_TOL) bad.push(`淡入 t=${s.t!.toFixed(0)}：${s.at.toFixed(3)}`)
    }
    for (const s of inn.samples) if (s.shT !== null && s.shDur !== 400) bad.push(`阴影过渡时长 ${s.shDur}`)
    expect([...new Set(bad)]).toEqual([])
    expect(inn.samples.some((s) => s.shT !== null), '状态切换时阴影颜色有 400 ms 过渡').toBe(true)
    await settle(page)

    interface Geo {
      layerW: number
      rowW: number
      layerRight: number
      rowRight: number
      blend: string
      stops: number[][]
      lit: string
      idle: string
      opacity: number
    }
    const geometry = async (): Promise<Geo> =>
      page.evaluate((k) => {
        const row = document.querySelector(`[data-diff-key="${k}"]`) as HTMLElement
        const idleRow = [...document.querySelectorAll<HTMLElement>('.ss-row')].find((r) => r !== row && r.getAttribute('data-lit') !== 'true')!
        const layer = row.querySelector('[data-testid="panel-selection-layer"]') as HTMLElement
        const box = row.querySelector('[data-testid="panel-pulse-box"]') as HTMLElement
        const lr = layer.getBoundingClientRect()
        const rr = row.getBoundingClientRect()
        const bg = getComputedStyle(box).backgroundImage
        const stops = [...bg.matchAll(/color\(srgb ([0-9.e-]+) ([0-9.e-]+) ([0-9.e-]+)(?: \/ ([0-9.e-]+))?\)|rgba?\(([0-9.]+), ([0-9.]+), ([0-9.]+)(?:, ([0-9.]+))?\)/g)].map((m) =>
          m[1] !== undefined ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : [Number(m[5]) / 255, Number(m[6]) / 255, Number(m[7]) / 255, m[8] === undefined ? 1 : Number(m[8])],
        )
        return {
          layerW: lr.width,
          rowW: rr.width,
          layerRight: lr.right,
          rowRight: rr.right,
          blend: getComputedStyle(layer).mixBlendMode,
          stops,
          lit: getComputedStyle(row).boxShadow,
          idle: getComputedStyle(idleRow).boxShadow,
          opacity: parseFloat(getComputedStyle(layer).opacity),
        }
      }, key)
    // 102：右端 = 官方 0.5 × 本仓的加色层强度系数（`--panel-layer-gain`）。
    const gain = await layerGain(page)
    const checkGeo = (g: Geo): string[] => {
      const out: string[] = []
      if (Math.abs(g.layerW / g.rowW - 0.8) > 0.003) out.push(`层宽 / 面板宽 = ${(g.layerW / g.rowW).toFixed(4)}，应为 0.8`)
      if (Math.abs(g.layerRight - g.rowRight) > 0.6) out.push(`层右缘 ${g.layerRight.toFixed(2)} ≠ 面板右缘 ${g.rowRight.toFixed(2)}`)
      if (g.blend !== 'plus-lighter') out.push(`混合方式 ${g.blend}`)
      if (g.stops.length !== 2) out.push(`渐变色标数 ${g.stops.length}`)
      else {
        if (Math.abs(g.stops[0]![3]!) > 0.01) out.push(`左端不透明度 ${g.stops[0]![3]}，应为 0`)
        if (Math.abs(g.stops[1]![3]! - 0.5 * gain) > 0.01) out.push(`右端不透明度 ${g.stops[1]![3]}，应为 0.5 × 强度系数 ${gain}`)
      }
      if (Math.abs(g.opacity - 1) > 0.01) out.push(`选中的面板上层不透明度 ${g.opacity}`)
      return out
    }
    const g = await geometry()
    expect(checkGeo(g)).toEqual([])
    // 阴影：选中 = 半径 2、无偏移、强调色 0.8；其余 = 半径 4、下移 1、黑 0.2（计算样式的数字：x y blur spread）
    const shadowNums = (s: string) => [...s.replace(/color\([^)]*\)|rgba?\([^)]*\)/g, '').matchAll(/(-?[0-9.]+)px/g)].map((m) => Number(m[1]))
    const shadowAlpha = (s: string) => {
      const m = /color\(srgb [0-9.e-]+ [0-9.e-]+ [0-9.e-]+(?: \/ ([0-9.e-]+))?\)/.exec(s) ?? /rgba?\([0-9.]+, [0-9.]+, [0-9.]+(?:, ([0-9.]+))?\)/.exec(s)
      return m && m[1] !== undefined ? Number(m[1]) : 1
    }
    const [lx, ly, lblur] = shadowNums(g.lit)
    expect([lx, ly]).toEqual([0, 0])
    expect(lblur! / o.u, '选中：半径 2 单位').toBeCloseTo(2, 2)
    expect(shadowAlpha(g.lit), '选中：强调色 0.8').toBeCloseTo(0.8, 2)
    const [ix, iy, iblur] = shadowNums(g.idle)
    expect(ix).toBe(0)
    expect(iy! / o.u, '其余：下移 1 单位').toBeCloseTo(1, 2)
    expect(iblur! / o.u, '其余：半径 4 单位').toBeCloseTo(4, 2)
    expect(shadowAlpha(g.idle), '其余：黑 0.2').toBeCloseTo(0.2, 2)
    // 取消选中：选中层 200 ms OutQuint 淡出
    const deselPick = (await pickRows(page, [key]))[0]!
    const out = await sampleWhile<Sel>(page, readSrc, 500, async () => {
      await clickPick(page, deselPick)
    })
    const outT = out.samples.filter((s) => s.t !== null)
    expect(outT.length, '淡出期间采到样本').toBeGreaterThanOrEqual(1)
    for (const s of outT) {
      expect(s.dur, '淡出时长').toBe(200)
      expect(Math.abs(s.at - (1 - outQuint(s.t! / 200))), `淡出 t=${s.t!.toFixed(0)}`).toBeLessThanOrEqual(EASE_TOL)
    }
    // 拔线：层宽改成整块；选中的阴影改成未选中的那一组——两条量法都要红
    await page.locator(sel(key)).click({ position: { x: 90, y: 10 } })
    await expect(page.locator(sel(key))).toHaveClass(/active/)
    await settle(page)
    await mutate(page, `[data-testid="panel-selection-layer"] { width: 100% !important; } [data-lit='true'] { transition: none !important; box-shadow: 0 calc(var(--ss-u) * 1) calc(var(--ss-u) * 4) rgb(0 0 0 / 0.2) !important; }`)
    const cut = await geometry()
    expect(checkGeo(cut).length, '层宽改成整块：量法应报违规').toBeGreaterThan(0)
    expect(shadowNums(cut.lit)[2]! / o.u, '阴影被改成未选中的那一组').toBeCloseTo(4, 2)
    expect(errors).toEqual([])
  })
})

// ---- 节拍脉动：分组标题每 4 拍、集合面板每 2 拍、难度面板每拍 ----------------------------------------------------------------

test.describe('1280x720 脉动', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('选中层的盒子随节拍脉动：难度面板每拍、集合面板每 2 拍、分组标题每 4 拍闪一次；盒子的不透明度在 0.4–0.8 之间', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await importLibrary(page, 14) // 音频 14 s > 采样窗口 9.5 s：不循环，节拍序号一路递增
    await selectOption(page.getByTestId('group-select'), 'artist')
    await expect(page.getByTestId('group-header').first()).toBeVisible()
    // 默认展开的是选中项所在的分组（最后导入的第 8 个集合在分组 C）；先点开第 3 个集合所在的分组 A
    await page.getByTestId('group-header').filter({ has: page.locator('[data-testid="group-header-title"]', { hasText: /^A$/ }) }).click()
    await expect(page.getByTestId('beatmap-set').filter({ hasText: title(3) })).toBeVisible()
    await page.getByTestId('beatmap-set').filter({ hasText: title(3) }).first().click()
    await expect(page.locator('.ss-set[aria-expanded="true"]')).toHaveCount(1)
    await expect(page.locator('.ss-row.active')).toHaveCount(1)
    await expect(page.locator('.ss-group-header[aria-expanded="true"]')).toHaveCount(1)
    await settle(page)
    const readSrc = `(now) => { const get = (sel) => { const el = document.querySelector(sel + ' [data-testid="panel-pulse-box"]'); return el ? parseFloat(getComputedStyle(el).opacity) : null }; return { now, diff: get('.ss-row.active'), set: get('.ss-set[aria-expanded="true"]'), group: get('.ss-group-header[aria-expanded="true"]') } }`
    type Pulse = { now: number; diff: number | null; set: number | null; group: number | null }
    const out = await sampleWhile<Pulse>(page, readSrc, 9500, async () => {})
    const flashes = (pick: (s: Pulse) => number | null): number => {
      let n = 0
      let prev: number | null = null
      let rising = false
      for (const s of out.samples) {
        const v = pick(s)
        if (v === null) continue
        if (prev !== null) {
          if (v > prev + 0.04) {
            if (!rising) n++
            rising = true
          } else if (v < prev - 0.001) rising = false
        }
        prev = v
      }
      return n
    }
    const diff = flashes((s) => s.diff)
    const set = flashes((s) => s.set)
    const group = flashes((s) => s.group)
    test.info().annotations.push({ type: '脉动次数（9.5 s，节拍长 1000 ms）', description: JSON.stringify({ diff, set, group, frameMs: meanFrame(out.times) }) })
    expect(diff, '难度面板每拍闪').toBeGreaterThanOrEqual(8)
    expect(diff).toBeLessThanOrEqual(11)
    expect(set, '集合面板每 2 拍闪').toBeGreaterThanOrEqual(4)
    expect(set).toBeLessThanOrEqual(6)
    expect(group, '分组标题每 4 拍闪').toBeGreaterThanOrEqual(2)
    expect(group).toBeLessThanOrEqual(3)
    const all = out.samples.flatMap((s) => [s.diff, s.set, s.group]).filter((v): v is number => v !== null)
    expect(Math.max(...all), '闪的时候升到 0.8').toBeGreaterThan(0.75)
    expect(Math.min(...out.samples.map((s) => s.diff).filter((v): v is number => v !== null)), '难度面板每拍闪，来不及降到 0.4 以下').toBeGreaterThanOrEqual(0.39)
    expect(errors).toEqual([])
  })
})

// ---- 对比度：键盘选中层、选中层、脉动都在的时候，文字对真实像素仍 ≥ 4.5:1 ---------------------------------------------------------

test.describe('1280x720 对比度', () => {
  // 102：DPR 3——笔画才有足够多被字形完全盖住的像素，纯字色读数（`pureRatio`）靠它们取字色（73 同一量法，理由见 `helpers/glyphContrast.ts` 文件头）。
  test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 3 })

  test('选中且键盘选中的难度面板上，难度名与谱师名对真实像素的对比度 ≥ 4.5:1（加色层与脉动都算进去）', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await importLibrary(page)
    await page.getByTestId('beatmap-set').filter({ hasText: title(3) }).click()
    await expect(page.locator('.ss-row.active')).toHaveCount(1)
    await page.mouse.move(1278, 718)
    // 键盘选中层要降到稳态 0.5：等它走完 2080 ms，再多等一拍
    await page.waitForTimeout(2600)
    await settle(page)
    const layersOn = await page.evaluate(() => {
      const row = document.querySelector('.ss-row.active') as HTMLElement
      return {
        keyboard: row.getAttribute('data-keyboard-selected'),
        after: parseFloat(getComputedStyle(row, '::after').opacity),
        afterBlend: getComputedStyle(row, '::after').mixBlendMode,
        selection: parseFloat(getComputedStyle(row.querySelector('[data-testid="panel-selection-layer"]')!).opacity),
      }
    })
    expect(layersOn.keyboard, '光标在这一行上（键盘选中层开着）').toBe('true')
    expect(layersOn.after, '键盘选中层的稳态不透明度').toBeCloseTo(0.5, 2)
    expect(layersOn.afterBlend).toBe('plus-lighter')
    expect(layersOn.selection, '选中层开着').toBeCloseTo(1, 2)
    // 像素法（同 43m 的 TR21b；73 抽成 `helpers/glyphContrast.ts` 共用）：A = 文字可见的截图；B = 文字设成 visibility:hidden 之后同一区域的截图（只剩行底 + 各层）。
    // 102：断言纯字色读数 `pureRatio`（字的纯色 + 各层在每个字形位置带来的加色，对该位置真实的底色算，逐位置取最差；73 同一量法），不再用抽成 helper 之前的原挑法 `legacyOnly`——
    // c-ss4 在同一场景（短名字）量到原挑法比 0.8 掩膜读数宽松约 0.5（`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ss4.md`「旁支」1）。原挑法与 0.8 掩膜的读数只写进 annotation。
    // 长名字（字形伸到面板右半边）、悬停、多个星级的网格在 `73-songselect-layers-contrast.spec.ts`。
    // 量法要在「各层隐藏 / 显示」两对截图之间看同一张底：三角纹层（线性无限循环的时钟动画，285 起画在一个画布上）冻在起始相位，仍在画面里、读数照常含它（73 的 `freezeTriangles` 同一做法）。
    const frozen = await page.evaluate(() => {
      const row = document.querySelector('.ss-row.active') as HTMLElement
      const animations = row.getAnimations({ subtree: true }).filter((a) => a.effect instanceof KeyframeEffect && (a.effect.target as Element | null)?.closest('.ss-row-tri') !== null)
      for (const a of animations) {
        a.pause()
        a.currentTime = 0
      }
      return animations.length
    })
    expect(frozen, '三角纹层要有动画可冻').toBeGreaterThan(0)
    const worstOf = (selector: string) => measureGlyphContrast(page, selector, { within: '.ss-row.active .ss-row-title' })
    // 脉动每拍变一次：隔开几个相位各量一次
    const readings: Array<{ phase: number; version: number; mapper: number; versionMask: number; mapperMask: number; versionLegacy: number; mapperLegacy: number }> = []
    for (let i = 0; i < 4; i++) {
      const pulse = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.ss-row.active [data-testid="panel-pulse-box"]')!).opacity))
      const version = await worstOf('.ss-row.active [data-testid="row-version"]')
      const mapper = await worstOf('.ss-row.active [data-testid="row-mapper"]')
      expect(version.pureGlyphs, '难度名的字形像素要占到量').toBeGreaterThan(50)
      expect(mapper.pureGlyphs, '谱师名的字形像素要占到量').toBeGreaterThan(50)
      readings.push({ phase: pulse, version: version.pureRatio, mapper: mapper.pureRatio, versionMask: version.ratio, mapperMask: mapper.ratio, versionLegacy: version.legacyRatio, mapperLegacy: mapper.legacyRatio })
      await page.waitForTimeout(370)
    }
    test.info().annotations.push({ type: '真实像素对比度（脉动盒不透明度 / 难度名 / 谱师名的纯字色读数；Mask = 0.8 掩膜、Legacy = 原挑法，只作对照）', description: JSON.stringify(readings) })
    for (const r of readings) {
      expect(r.version, `难度名（脉动盒 ${r.phase.toFixed(2)}）`).toBeGreaterThanOrEqual(4.5)
      expect(r.mapper, `谱师名（脉动盒 ${r.phase.toFixed(2)}）`).toBeGreaterThanOrEqual(4.5)
    }
    expect(errors).toEqual([])
  })
})
