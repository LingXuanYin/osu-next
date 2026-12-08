// 120：选歌页 UI/UX 自查（`.scratch/rebuild/audit-2026-11-16/findings.md` B-01…B-13）的修复验收。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）逐条出处写在每个用例的标题与注释里。期望值由本文件按官方常数独立写出（不 import 产品的 `src/screens/*`）。
// 动效一律用页内 rAF 逐帧采样（rAF 帧时刻 + 计算样式），「动作之后的帧」按事件到达时已采了几帧（`markIndex`，195）来划，不拿 `timeStamp` 与帧时刻比大小；归一化后与官方缓动的闭式比；
// 不靠挂钟、不靠全屏截图。帧间隔取本次运行实测（本机 RDP 约 31 ms、远端约 16.7 ms，见 `tools/local/README.md`）。
// 设了 `OW_ARTIFACT_DIR`（远端门禁）时，把每条动效的采样与元件级截图写进去，供报告引用。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openLibrary, oszOf, setByKey } from './helpers/songSelect43m'
import { dismissNotifications, quiet } from './helpers/songSelect43v'
import { enterSoloFromMainMenu, useRealLoaderClock } from './helpers/navigation'
import { armFrameStall } from './helpers/frameStall'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(120_000)

const ASH = setByKey('Ash')
const BIRCH = setByKey('Birch')
const CEDAR = setByKey('Cedar')

const outQuint = (t: number): number => 1 - (1 - Math.min(1, Math.max(0, t))) ** 5
const inQuad = (t: number): number => Math.min(1, Math.max(0, t)) ** 2

// ---- 证据 -------------------------------------------------------------------------------------------------------------

const ART = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '120') : null
function artifact(name: string, data: unknown): void {
  test.info().annotations.push({ type: `120:${name}`, description: JSON.stringify(data).slice(0, 4000) })
  if (!ART) return
  mkdirSync(ART, { recursive: true })
  writeFileSync(join(ART, `${name}.json`), JSON.stringify(data, null, 1))
}

// ---- 逐帧采样器 -------------------------------------------------------------------------------------------------------

interface Rec<V> {
  t: number
  v: V
}
interface Sampled<V> {
  rec: Rec<V>[]
  /** 第一条匹配的输入事件的 `timeStamp`（与 `performance.now()` 同一时基）；没有则为 null。只用来算「动作之后多少毫秒」的读数，不用来划「动作之后的帧」。 */
  mark: number | null
  /**
   * 事件到达那一刻 `rec` 已有的条数 = 事件之后第一条采样的下标；没有事件则为 null。
   * 195：输入在一帧开始（rAF 回调的 `ts`）之后、同一帧的 rAF 回调之前到达时，那一帧的 `ts` 小于事件的 `timeStamp`，可是它采到的已经是事件处理之后的状态
   * （退场动画在这一帧里已经存在）。按 `r.t > mark` 划「动作之后」会把这一帧滤掉；`rec.slice(markIndex)` 与帧落在事件的哪一侧无关。
   */
  markIndex: number | null
}

/** 动作之后的采样（按帧序号划，见 `Sampled.markIndex`）。 */
function framesAfter<V>(s: Sampled<V>): Rec<V>[] {
  return s.markIndex === null ? [] : s.rec.slice(s.markIndex)
}

/**
 * 195：设 `OW_INPUT_MID_FRAME=1`，被观察的那一下输入改由页内在**一帧的 rAF 回调开头、采样器记这一帧之前**派发（pointerdown + click / keydown），
 * 造出「输入在帧开始之后、同一帧的 rAF 回调之前到达」的相位：这一帧的 `ts` 小于事件 `timeStamp`，却已经采到事件处理之后的状态。没设走真实输入。
 * 通过的判据在开关打开时也要通过；按 `r.t > mark` 划帧的旧判据在这个相位上必红。
 */
const MID_FRAME = process.env.OW_INPUT_MID_FRAME === '1'

type SamplerWindow = { __s120: { pre: Array<() => void> } }

/** 按一个键：缺省走真实按键；`OW_INPUT_MID_FRAME=1` 时在下一帧的 rAF 回调开头派发 keydown。 */
async function pressObserved(page: Page, key: string): Promise<void> {
  if (!MID_FRAME) {
    await page.keyboard.press(key)
    return
  }
  await page.evaluate((k) => {
    ;(window as unknown as SamplerWindow).__s120.pre.push(() => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, composed: true, cancelable: true })))
  }, key)
  await page.waitForFunction(() => (window as unknown as SamplerWindow).__s120.pre.length === 0)
}

/** 装采样器：每帧调一次 `probe`（页内函数的源码），并在 `markOn` 这类输入事件第一次发生时记下它的 timeStamp。 */
async function startSampler(page: Page, probe: string, markOn: string | null = null): Promise<void> {
  // 183：设了 OW_FRAME_STALL_MS 时，动作之后第 2 帧起占住主线程一次（没设什么都不做），见 helpers/frameStall.ts。
  await armFrameStall(page, markOn ? { on: [markOn] } : {})
  await page.evaluate(
    ([src, markType]) => {
      const w = window as unknown as Record<string, unknown>
      const fn = new Function(`return (${src})`)() as () => unknown
      const state = { rec: [] as Array<{ t: number; v: unknown }>, running: true, mark: null as number | null, markIndex: null as number | null, pre: [] as Array<() => void> }
      w.__s120 = state
      if (markType) {
        window.addEventListener(
          markType,
          (e) => {
            if (state.mark === null) {
              state.mark = e.timeStamp
              state.markIndex = state.rec.length
            }
          },
          { capture: true },
        )
      }
      // 时间戳取 rAF 回调的参数（= 这一帧的 `document.timeline` 时刻，CSS / WAAPI 动画按它取样），不取回调里的 `performance.now()`：
      // 主线程有长任务时（远端 c-ux-select-green-2 的 B-03：一帧 64 ms、再一帧 329 ms）后者会比动画实际取样的时刻晚几十毫秒，拟合误差被冤枉放大。
      const sample = (ts: number): void => {
        state.rec.push({ t: ts, v: fn() })
        requestAnimationFrame(loop)
      }
      const loop = (ts: number): void => {
        if (!state.running) return
        // `OW_INPUT_MID_FRAME`：登记的动作在这一帧采样之前派发（`pre` 平时是空的）；派发完把这一帧的采样推迟 50 ms（别的帧照常走），
        // 让事件之后的微任务、定时器和下一帧里才起播的动画都先落定：真实输入里「帧起点（`ts`）→ 输入事件及其后续 → 这一帧的 rAF 回调」就是这个次序，
        // 采到的那一帧 `ts` 比事件 `timeStamp` 早、状态却已经是事件之后的。派发前先等到「现在」晚于 `ts`：
        // 本机 RDP 下 rAF 的 `ts` 可以比 `performance.now()` 还靠后（预测的帧时刻），不等的话事件 `timeStamp` 反而小于 `ts`，造不出要的相位。
        if (state.pre.length > 0) {
          while (performance.now() < ts + 2) {
            /* 等 */
          }
          for (const act of state.pre.splice(0)) act()
          setTimeout(() => sample(ts), 50)
          return
        }
        sample(ts)
      }
      state.rec.push({ t: performance.now(), v: fn() })
      requestAnimationFrame(loop)
    },
    [probe, markOn] as const,
  )
}

async function stopSampler<V>(page: Page): Promise<Sampled<V>> {
  return page.evaluate(() => {
    const s = (window as unknown as { __s120: { rec: Array<{ t: number; v: unknown }>; running: boolean; mark: number | null; markIndex: number | null } }).__s120
    s.running = false
    return { rec: s.rec, mark: s.mark, markIndex: s.markIndex }
  }) as Promise<Sampled<V>>
}

/** 本次运行实测的帧间隔中位数（ms）。 */
function frameMedian(rec: Rec<unknown>[]): number {
  const d = rec.slice(1).map((r, i) => r.t - rec[i]!.t).sort((a, b) => a - b)
  return d.length ? d[Math.floor(d.length / 2)]! : 16.7
}

function frameStats(rec: Rec<unknown>[]): { p50: number; p95: number; max: number; over25: number } {
  const d = rec.slice(1).map((r, i) => r.t - rec[i]!.t).sort((a, b) => a - b)
  if (d.length === 0) return { p50: 0, p95: 0, max: 0, over25: 0 }
  return { p50: +d[Math.floor(d.length / 2)]!.toFixed(1), p95: +d[Math.floor(d.length * 0.95)]!.toFixed(1), max: +d[d.length - 1]!.toFixed(1), over25: d.filter((x) => x > 25).length }
}

/**
 * 归一化曲线误差：样本 (t, value) 相对 [from → to] 的进度，与 `ease((t − t0) / duration)` 比，返回最大绝对差。
 * t0 是动画起点：下界由调用方给（= 元素第一次被采到的那一帧减一帧），上界 = 第一次采到之后的第 3 个渲染帧，按帧数不按毫秒。
 * 起播要等几帧：Svelte 的过渡先挂一个 0 时长的占位动画、它结束（下一帧）才建真正的动画，后者再在下一次绘制时定 `startTime`；
 * 元素因此在初值上停两到三帧，主线程有长帧时这几帧就长（远端实测：
 * 约 70–100 ms 起播，都在第三帧之内）。起播之后与闭式曲线逐帧吻合。
 * 起播的帧数是框架与浏览器的调度，曲线形状（缓动、时长）才是官方要对照的；起播延迟另记在返回值里（`startDelay`，毫秒）。
 */
function curveError(samples: Array<{ t: number; value: number }>, from: number, to: number, duration: number, ease: (t: number) => number, t0Low: number, frame: number, t0Cap?: number): { err: number; t0: number; startDelay: number } {
  const sorted = [...samples].sort((a, b) => a.t - b.t)
  // t0 的上界：默认是第 4 个样本（其余用例的起点都在前三个样本之内）。`t0Cap`（第一个离开起点值的样本）：起播晚两帧就放不下默认上界，
  // 而起播的延迟不属于曲线的形状；起点不晚于第一个动过的样本。
  const t0High = Math.max(t0Low + frame, t0Cap ?? sorted[Math.min(3, sorted.length - 1)]?.t ?? t0Low + frame)
  let best = { err: Infinity, t0: t0Low }
  for (let k = 0; k <= 100; k++) {
    const t0 = t0Low + (k / 100) * (t0High - t0Low)
    let err = 0
    for (const s of samples) {
      const progress = (s.value - from) / (to - from)
      const expected = ease((s.t - t0) / duration)
      err = Math.max(err, Math.abs(progress - expected))
    }
    if (err < best.err) best = { err, t0 }
  }
  return { err: +best.err.toFixed(3), t0: best.t0, startDelay: +(best.t0 - (sorted[0]?.t ?? best.t0)).toFixed(1) }
}

/** 页内：元素自身到 `<body>` 的累乘不透明度（WAAPI / CSS 动画都反映在计算样式里）。 */
const EFF = `(el) => { let o = 1; for (let e = el; e && e instanceof HTMLElement; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o }`

async function settleFrames(page: Page, n: number): Promise<void> {
  await page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count
        const step = (): void => (--left <= 0 ? resolve() : void requestAnimationFrame(step))
        requestAnimationFrame(step)
      }),
    n,
  )
}

async function u(page: Page): Promise<number> {
  return page.getByTestId('song-select').evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--ss-u')))
}

// ---- B-03 ------------------------------------------------------------------------------------------------------------

test('B-03 进入选歌页：左侧楔形区从 −150 单位、筛选栏从 +150 单位 600 ms OutQuint 滑入并 200 ms In 淡入（BeatmapTitleWedge.cs:207-211、BeatmapDetailsArea.cs:57-61、FilterControl.cs:365-369）；页脚 500 ms OutQuint 上移 75 单位（ScreenFooter.cs:169-175）', { tag: '@gpu' }, async ({ page }) => {
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
  await quiet(page)
  // 帧统计只量「进页」本身：导入之后的后台收尾（难度计算等）先落定。
  await page.waitForTimeout(2000)
  const unit = await u(page)
  const rest = await page.evaluate(() => {
    const r = (s: string) => document.querySelector<HTMLElement>(s)!.getBoundingClientRect()
    return { left: r('[data-testid="song-select-left"]').x, controls: r('[data-testid="song-select-controls"]').x, footer: r('[data-testid="song-select-footer"]').y }
  })
  // #87：回到主菜单是 TopLevel；先点 Play 展开子菜单，量的是点 Solo 那一下之后的进页。
  const play = page.getByTestId('menu-button-solo')
  const toMenu = async (): Promise<void> => {
    await page.getByTestId('footer-back').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    await expect(page.getByTestId('song-select')).toHaveCount(0)
    if ((await page.getByTestId('main-menu').getAttribute('data-stage')) === 'initial') await page.getByTestId('menu-logo').click()
    await page.getByTestId('menu-button-play').click()
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'play')
    await expect(play).toBeVisible()
    await page.waitForTimeout(600)
  }
  // 量的是「再次进页」的稳态：先完整走一遍带内容的进场（滑入照常播完），再回主菜单量第二次。
  // 不预热时量到的是这个渲染进程里**第一次**把有内容的左侧楔形区当作独立合成层光栅化（`openLibrary` 进页时库还是空的、进场又被 `gotoSongSelect` 跳到终点）：
  // 远端 GPU 主线程上一次 ~250 ms 的光栅任务，同一浏览器里第二次只剩 ~15 ms（`c-ux-select-bisect*`：关掉 `.ss-col-left` 的滑入就没有这笔，关掉淡入、星级胶囊、子楔形、渐变底都还在）。
  // 这笔首次开销照实记在报告里，不靠这个用例的帧统计反映。
  await toMenu()
  await play.click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.waitForTimeout(1200)
  await toMenu()
  await startSampler(
    page,
    `() => { const eff = ${EFF}; const q = (s) => document.querySelector(s); const l = q('[data-testid="song-select-left"]'), c = q('[data-testid="song-select-controls"]'), f = q('[data-testid="song-select-footer"]'); return { left: l ? { x: l.getBoundingClientRect().x, o: eff(l) } : null, controls: c ? { x: c.getBoundingClientRect().x, o: eff(c) } : null, footer: f ? { y: f.getBoundingClientRect().y } : null } }`,
    'pointerdown',
  )
  await play.click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.waitForTimeout(1200)
  const s = await stopSampler<{ left: { x: number; o: number } | null; controls: { x: number; o: number } | null; footer: { y: number } | null }>(page)
  const frame = frameMedian(s.rec)
  artifact('B03-enter', { frame, rest, unit, stats: frameStats(s.rec), rec: s.rec.map((r) => ({ t: +(r.t - (s.mark ?? 0)).toFixed(1), v: r.v })) })
  const present = s.rec.filter((r) => r.v.left && r.v.controls && r.v.footer)
  expect(present.length).toBeGreaterThan(3)
  const t0 = present[0]!.t
  const first = present[0]!.v
  expect(first.left!.x - rest.left, '左侧第一帧在静止位置之左').toBeLessThan(-20)
  expect(first.controls!.x - rest.controls, '筛选栏第一帧在静止位置之右').toBeGreaterThan(20)
  expect(first.footer!.y - rest.footer, '页脚第一帧在静止位置之下').toBeGreaterThan(5)
  const leftFit = curveError(present.map((r) => ({ t: r.t, value: r.v.left!.x })), rest.left - 150 * unit, rest.left, 600, outQuint, t0 - frame, frame)
  const ctrlFit = curveError(present.map((r) => ({ t: r.t, value: r.v.controls!.x })), rest.controls + 150 * unit, rest.controls, 600, outQuint, t0 - frame, frame)
  const footFit = curveError(present.map((r) => ({ t: r.t, value: r.v.footer!.y })), rest.footer + 75 * unit, rest.footer, 500, outQuint, t0 - frame, frame)
  const fadeFit = curveError(present.filter((r) => r.t - t0 < 300).map((r) => ({ t: r.t, value: r.v.left!.o })), 0, 1, 200, inQuad, t0 - frame, frame)
  artifact('B03-fit', { leftFit, ctrlFit, footFit, fadeFit })
  expect(leftFit.err, '左侧位移 vs OutQuint 600').toBeLessThan(0.12)
  expect(ctrlFit.err, '筛选栏位移 vs OutQuint 600').toBeLessThan(0.12)
  expect(footFit.err, '页脚位移 vs OutQuint 500').toBeLessThan(0.12)
  expect(fadeFit.err, '左侧淡入 vs In 200').toBeLessThan(0.2)
  const last = present[present.length - 1]!.v
  expect(Math.abs(last.left!.x - rest.left)).toBeLessThan(1)
  expect(Math.abs(last.controls!.x - rest.controls)).toBeLessThan(1)
})

// ---- B-04 ------------------------------------------------------------------------------------------------------------

test('B-04 按开始：选歌页 300 ms OutQuint 淡出后才不画（SongSelect.cs:79,691-695 OnSuspending；129 起挂起而不卸载），淡出期间不接收输入', { tag: '@gpu' }, async ({ page }) => {
  // 真实过渡屏时钟：缺省的快进会让 Gameplay 在这 300 ms 里就装配（主线程长帧），量不到选歌页自己的淡出。
  useRealLoaderClock(page)
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
  await quiet(page)
  // 每帧读：选歌页根节点的累乘不透明度、是否不接收输入（指针与读屏）、它身上不透明度动画的时长与当前时刻（与计算样式同一时刻读，主线程卡顿时也成对）。
  // 129：淡出走完之后选歌页挂起、不画（`visibility: hidden`），与原先卸载一样记成 null。
  await startSampler(
    page,
    `() => { const eff = ${EFF}; const m = document.querySelector('[data-testid="song-select"]'); if (!m || getComputedStyle(m).visibility === 'hidden') return null; const a = m.getAnimations().find((x) => (x.effect?.getKeyframes() ?? []).some((k) => 'opacity' in k)); return { o: eff(m), blocked: getComputedStyle(m).pointerEvents === 'none' && m.getAttribute('aria-hidden') === 'true', dur: a ? a.effect.getTiming().duration : null, at: a ? a.currentTime : null } }`,
    'keydown',
  )
  await pressObserved(page, 'Enter')
  // 采样窗口盖住过渡屏第一次整屏光栅（远端 GPU 主线程上一个 ~350 ms 的光栅任务）：改前它落在按键后 ~615 ms 起、跨过原先 900 ms 的窗口尾，
  // 帧统计只量到半截；改后选歌页还在淡出时它落在 ~170 ms 起，整段都在窗口里——两边要在同一个窗口里比（`c-ux-select-trace3-*` 的 GPUTASK）。
  await page.waitForTimeout(1500)
  const s = await stopSampler<{ o: number; blocked: boolean; dur: number | null; at: number | null } | null>(page)
  artifact('B04-start', { mark: s.mark, stats: frameStats(s.rec), rec: s.rec.map((r) => ({ t: +(r.t - (s.mark ?? 0)).toFixed(1), v: r.v })) })
  expect(s.mark).not.toBeNull()
  const mark = s.mark!
  const fading = framesAfter(s).filter((r) => r.v !== null && r.v.at !== null).map((r) => r.v!)
  expect(fading.length, '按下之后选歌页还在、带着淡出动画的帧数').toBeGreaterThan(0)
  expect(fading.every((f) => f.dur === 300), '淡出时长 300 ms').toBe(true)
  expect(fading.every((f) => f.blocked), '淡出期间不接收输入（177 起：pointer-events: none + aria-hidden，焦点移出并挡在外面，不再设 inert）').toBe(true)
  const err = Math.max(...fading.filter((f) => f.at! > 0 && f.at! < 300).map((f) => Math.abs(f.o - (1 - outQuint(f.at! / 300)))), 0)
  artifact('B04-fit', { err, n: fading.length })
  expect(err, '淡出曲线 vs OutQuint（按动画自己的时刻配对）').toBeLessThan(0.06)
  const gone = framesAfter(s).filter((r) => r.v === null)
  expect(gone.length, '最终不画（挂起）').toBeGreaterThan(0)
  expect(gone[0]!.t - mark, '不画不早于 300 ms').toBeGreaterThan(280)
  await expect(page.getByTestId('song-select'), '129：挂起而不卸载').toHaveAttribute('data-suspended', 'true')
  await expect(page.getByTestId('player-loader')).toBeVisible()
})

// #10 A22：左列空白处长按也触发背景预览（官方 e30e332，ppy/osu PR 38105）。
//   `SongSelect.cs:967-1004` 的 200 ms 揭示；官方删掉了 `LeftSideInteractionContainer.OnMouseDown => true`，只留详情区页头（`BeatmapDetailsArea.Header.cs:145`）与
//   排行榜成绩列表（`BeatmapLeaderboardWedge.cs:96-115`）两处挡按下。读 `<main>` 上的 `--ss-reveal-opacity`（揭示时主内容淡到 0，松手回 1）。
test('#10 A22：在左列空白处按住 200 ms 后揭示背景（主内容淡出），松手恢复；按在详情页头上不揭示', async ({ page }) => {
  await openLibrary(page, [oszOf(ASH)], 3)
  await dismissNotifications(page)
  await quiet(page)
  const revealOpacity = (): Promise<string> =>
    page.getByTestId('song-select').evaluate((el) => (el as HTMLElement).style.getPropertyValue('--ss-reveal-opacity') || '1')
  expect(await revealOpacity(), '开局不在揭示态').toBe('1')

  // 在左列里找一处空白：不是按钮、链接、面板、带右键菜单的东西，也不在详情页头里。
  const blank = await page.getByTestId('details-panel').evaluate((panel) => {
    const rect = panel.getBoundingClientRect()
    const bad = 'button, input, select, textarea, a[href], summary, label, [role="button"], [role="slider"], [contenteditable="true"], [data-panel-kind], [data-has-context-menu], .ss-details-header'
    for (let y = rect.top + rect.height - 8; y > rect.top + 8; y -= 12) {
      for (let x = rect.left + 20; x < rect.left + rect.width * 0.6; x += 12) {
        const hit = document.elementFromPoint(x, y)
        if (hit && panel.contains(hit) && !hit.closest(bad)) return { x, y, tag: hit.className || hit.tagName }
      }
    }
    return null
  })
  expect(blank, '左列里有一处空白可按').not.toBeNull()
  await page.mouse.move(blank!.x, blank!.y)
  await page.mouse.down()
  await expect.poll(revealOpacity, { message: '按住 200 ms 之后主内容淡出（SongSelect.cs:987）', timeout: 3000 }).toBe('0')
  await page.mouse.up()
  await expect.poll(revealOpacity, { message: '松手后恢复（SongSelect.cs:1006-1012）', timeout: 3000 }).toBe('1')

  // 详情页头（页签那一行）挡按下：按住 400 ms 不揭示。
  const header = (await page.locator('.ss-details-header').boundingBox())!
  await page.mouse.move(header.x + header.width - 6, header.y + header.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(450)
  expect(await revealOpacity(), '按在详情页头上不揭示（BeatmapDetailsArea.Header.cs:145）').toBe('1')
  await page.mouse.up()
})

// #10 A22（官方 1d4bea3，ppy/osu PR 38221）：mod 面板开着时被强行退出，页脚的「临时隐藏按钮」名单没清，之后点不动。
// 本仓页脚按钮的下沉是直接由 `footerPanel === 'mods'` 算出来的（`SongSelect.svelte` 的 `.is-sunk`），没有单独的名单；选歌页退出即卸载、重进是新实例。
// 这条钉住这一点：mod 面板开着时点工具栏主页强退，再从主菜单进选歌页，页脚按钮没有留在下沉态，Options、Mods 都能点开。
test('#10 A22：mod 面板开着时强退回主菜单，重进选歌页后页脚按钮仍能操作', async ({ page }) => {
  await openLibrary(page, [oszOf(ASH)], 3)
  await dismissNotifications(page)
  await quiet(page)
  await page.getByTestId('footer-mods').click()
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await expect(page.getByTestId('footer-options')).toHaveClass(/is-sunk/)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
  await enterSoloFromMainMenu(page)
  await expect(page.getByTestId('song-select')).toBeVisible()
  await expect(page.getByTestId('footer-options')).not.toHaveClass(/is-sunk/)
  await page.getByTestId('footer-options').click()
  await expect(page.getByTestId('options-panel')).toBeVisible()
  await page.getByTestId('footer-mods').click()
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
})
