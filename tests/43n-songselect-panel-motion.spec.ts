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
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { useFlatCarousel } from './helpers/songSelect43o'

const LAYOUT = 1 / 64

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

type Kind = 'group' | 'set' | 'beatmap' | 'standalone'
const PANEL_X: Record<Kind, number> = { group: 0, set: 20, standalone: 20, beatmap: 60 }
/** `Panel.updateXOffset`（`Panel.cs:320-336`）。 */
function officialStateUnits(kind: Kind, f: { selected: boolean; expanded: boolean; keyboard: boolean }): number {
  let x = PANEL_X[kind] + 10
  if (!f.expanded && !f.selected) x += 25 * (kind === 'beatmap' || kind === 'standalone' ? 2 : 4)
  if (!f.keyboard) x += 25
  return x
}

// ---- 夹具与页面 -------------------------------------------------------------------------------------------------------

const SET_COUNT = 8

function title(n: number): string {
  return `43n fixture ${String(n).padStart(2, '0')}`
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

for (const viewport of [{ width: 1024, height: 768 }] as const) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport })

    test('整块横移（默认结构：集合面板 + 集内难度面板）：每块面板的 x = 弧形偏移 + 官方状态位移；选中且键盘选中的难度面板比同种类未选中的多突出 75u；整块平移、按钮随动', { tag: '@gpu' }, async ({ page }) => {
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
  })
}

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

  test('位置阻尼：布局变化后面板不跳变，剩余距离每 50 ms 减半（与帧率无关）；静止后不再有写入', { tag: '@gpu' }, async ({ page }) => {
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
})
