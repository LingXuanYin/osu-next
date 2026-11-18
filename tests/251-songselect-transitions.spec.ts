// 251：选歌页进出场与挂起 / 恢复的时序（2026-11-19 复查 A-04、B-04、B-05、B-N1、B-N2）。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：
//   A-04  `Screens/Select/SongSelect.cs:701-706` `OnExiting` → `this.FadeOut(fade_duration = 300, OutQuint)`（`:79`）：回主菜单时选歌页淡出，不是一帧卸载。
//   B-04  `Screens/Select/SoloSongSelect.cs:97-127` `OnStart` 在按下的那一帧 `this.Push(new PlayerLoader(...))`，谱面在过渡屏里加载；
//         栈同一帧调选歌页的 `OnSuspending`（`SongSelect.cs:690-699`）→ `FadeOut(300, OutQuint)`。
//   B-05  `Screens/Select/BeatmapDetailsArea.cs:71-98` 每次换页签都 `new BeatmapMetadataWedge()`；它 `StartHidden => true`（`BeatmapMetadataWedge.cs:49`），
//         加载时先 `PopOut` 并 `FinishTransforms`（framework `VisibilityContainer.cs` `LoadAsyncComplete`）停在 X = −100、透明，
//         再 `Show()` → `PopIn`（`:261-266`）：`FadeIn(300, OutQuint)` + `MoveToX(0, 300, OutQuint)`，即从 −100 单位滑回 0。
//   B-N1  `Screens/Select/BeatmapCarousel.cs:753-770`：`VisuallyFocusSelected` 为真时 `selectionFocusOffset` 每帧
//         `DampContinuously(…, 300, 100, Elapsed)`（半衰期 100 ms 逼近 300 单位），非选中面板的 X 加上它，选中面板不加；
//         `SongSelect.cs:693` `OnSuspending` 置真，`:717` `onArrivingAtScreen` 置假（恢复时从右边滑回）。`OnExiting` 不置真。
//   B-N2  `Screens/Play/PlayerLoader.cs:429-438` `OnExiting`：`ContentOut()`，屏幕延后 `CONTENT_OUT_DURATION`（`:55`，300 ms）才过期；
//         栈在同一帧对选歌页调 `OnResuming`（`SongSelect.cs:671-689`）→ `FadeIn(300, OutQuint)`，两者交叉。
//
// 读法：页内 rAF 逐帧采样（帧时刻取 rAF 回调参数），「动作之后的帧」按事件到达时已采了几帧划（同 120 的 `markIndex`，195）。
// 期望值由本文件按官方常数独立写出，不 import 产品的 `src/screens/*`。设了 `OW_ARTIFACT_DIR`（远端门禁）时把采样写进去。
import { test, expect, type CDPSession, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, useRealLoaderClock } from './helpers/navigation'
import { DEFAULT_FIXTURE, loaderOsz, type LoaderFixture } from './helpers/loader16b'
import { openLibrary as open43m, oszOf as osz43m, setByKey } from './helpers/songSelect43m'
import { dismissNotifications, quiet } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(150_000)

const outQuint = (t: number): number => 1 - (1 - Math.min(1, Math.max(0, t))) ** 5
/** `Interpolation.DampContinuously` 的闭式：经过 `ms` 毫秒后剩下的比例（半衰期 `half`）。 */
const remain = (ms: number, half: number): number => 2 ** (-Math.max(0, ms) / half)

// ---- 证据 -------------------------------------------------------------------------------------------------------------

const ART = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '251') : null
function artifact(name: string, data: unknown): void {
  test.info().annotations.push({ type: `251:${name}`, description: JSON.stringify(data).slice(0, 3000) })
  if (!ART) return
  mkdirSync(ART, { recursive: true })
  writeFileSync(join(ART, `${name}.json`), JSON.stringify(data, null, 1))
}

// ---- 夹具：六个带背景图的谱面集（过渡屏有背景替身，B-N2 要看它挡不挡住选歌页） -------------------------------------------------

const FIXTURES: LoaderFixture[] = Array.from({ length: 6 }, (_, i) => ({
  ...DEFAULT_FIXTURE,
  setId: 925101 + i,
  title: `251 Trans ${String(i + 1).padStart(2, '0')}`,
  version: `V251-${String(i + 1).padStart(2, '0')}`,
  audioSeconds: 30,
  objectMs: 20_000,
  objectCount: 8,
}))

async function openLibrary(page: Page): Promise<void> {
  // 真实过渡屏时钟：缺省的快进会让 Gameplay 在选歌页淡出的这 300 ms 里就装配（主线程长帧），也会让过渡屏在量返回之前就放行。
  useRealLoaderClock(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(FIXTURES.map(loaderOsz))
  await expect(page.getByTestId('search-input')).toBeEnabled({ timeout: 30_000 })
  await expect.poll(async () => page.getByTestId('beatmap-set').count(), { timeout: 30_000 }).toBeGreaterThan(3)
  await expect(page.locator('.ss-row.active')).toHaveCount(1, { timeout: 20_000 })
  await dismissNotifications(page)
  await page.mouse.move(8, 360)
  await quiet(page)
}

// ---- 逐帧采样器 -------------------------------------------------------------------------------------------------------

interface Rec<V> {
  t: number
  v: V
}
interface Sampled<V> {
  rec: Rec<V>[]
  /** 第一条匹配的输入事件的 `timeStamp`。 */
  mark: number | null
  /** 事件到达那一刻 `rec` 已有的条数 = 事件之后第一条采样的下标。 */
  markIndex: number | null
}

async function startSampler(page: Page, probe: string, markOn: string): Promise<void> {
  await page.evaluate(
    ([src, markType]) => {
      const w = window as unknown as Record<string, unknown>
      const fn = new Function(`return (${src})`)() as () => unknown
      const state = { rec: [] as Array<{ t: number; v: unknown }>, running: true, mark: null as number | null, markIndex: null as number | null }
      w.__s251 = state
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
      const loop = (ts: number): void => {
        if (!state.running) return
        state.rec.push({ t: ts, v: fn() })
        requestAnimationFrame(loop)
      }
      state.rec.push({ t: performance.now(), v: fn() })
      requestAnimationFrame(loop)
    },
    [probe, markOn] as const,
  )
}

async function stopSampler<V>(page: Page): Promise<Sampled<V>> {
  return page.evaluate(() => {
    const s = (window as unknown as { __s251: { rec: Array<{ t: number; v: unknown }>; running: boolean; mark: number | null; markIndex: number | null } }).__s251
    s.running = false
    return { rec: s.rec, mark: s.mark, markIndex: s.markIndex }
  }) as Promise<Sampled<V>>
}

function framesAfter<V>(s: Sampled<V>): Rec<V>[] {
  return s.markIndex === null ? [] : s.rec.slice(s.markIndex)
}

function frameMedian(rec: Rec<unknown>[]): number {
  const d = rec.slice(1).map((r, i) => r.t - rec[i]!.t).sort((a, b) => a - b)
  return d.length ? d[Math.floor(d.length / 2)]! : 16.7
}

/** 页内：元素自身到 `<body>` 的累乘不透明度。 */
const EFF = `(el) => { let o = 1; for (let e = el; e && e instanceof HTMLElement; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o }`
/** 页内：选歌页根节点的读数——在不在、可见与否、累乘不透明度、它身上的不透明度动画（时长、当前时刻）。 */
const ROOT_PROBE = `() => { const eff = ${EFF}; const m = document.querySelector('[data-testid="song-select"]'); if (!m) return null; const cs = getComputedStyle(m); const a = m.getAnimations().find((x) => (x.effect?.getKeyframes() ?? []).some((k) => 'opacity' in k)); return { o: eff(m), vis: cs.visibility, pe: cs.pointerEvents, dur: a ? a.effect.getTiming().duration : null, at: a ? a.currentTime : null, ps: a ? a.playState : null, to: a ? Number(a.effect.getKeyframes().at(-1).opacity) : null } }`

interface RootReading {
  o: number
  vis: string
  pe: string
  dur: number | null
  at: number | null
  ps: string | null
  to: number | null
}

async function u(page: Page): Promise<number> {
  return page.getByTestId('song-select').evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--ss-u')))
}

// ---- A-04 -------------------------------------------------------------------------------------------------------------

async function exitToMenu(page: Page, how: 'escape' | 'toolbar'): Promise<void> {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const hitProbe = await openHitProbe(page)
  await startSampler(page, ROOT_PROBE, how === 'escape' ? 'keydown' : 'pointerdown')
  // 起点在动作之前就地记下：窗口捕获阶段的监听收不到这两下——Esc 被选歌页先注册的窗口捕获监听 `stopImmediatePropagation`（`handleFooterHotkey`），
  // 工具栏点击的 pointerdown 远端同样没收到（c-sstrans-red-1、green-2）。起点只会比真实输入早（Playwright 一次点击约 70 ms），「200 ms 内还在」因此更严。
  await page.evaluate(() => {
    const st = (window as unknown as { __s251: { rec: unknown[]; mark: number | null; markIndex: number | null } }).__s251
    st.mark = performance.now()
    st.markIndex = st.rec.length
  })
  if (how === 'escape') await page.keyboard.press('Escape')
  else await page.getByTestId('toolbar-home').click()
  // 画面上看得到淡出：退场期间标题楔形那一点上最上层的是选歌页，不是随后挂上的主菜单（官方退出的屏走完变换才过期，在恢复的屏之上，osu-framework `ScreenStack.cs:153,318`）。
  // 退场中的选歌页不接指针，命中测试会跳过它，所以用 CDP 的 `ignorePointerEventsNone` 取绘制上的最上层。
  const top = await topmostInSelect(page, hitProbe, 200, 95)
  await page.waitForTimeout(900)
  const s = await stopSampler<RootReading | null>(page)
  artifact(`A04-${how}`, { top, mark: s.mark, rec: s.rec.map((r) => ({ t: +(r.t - (s.mark ?? 0)).toFixed(1), v: r.v })) })
  expect(s.markIndex, '采到了动作').not.toBeNull()
  const after = framesAfter(s)
  await expect(page.getByTestId('main-menu')).toBeVisible()
  const early = after.filter((r) => r.t - s.mark! < 200)
  expect(early.length, '动作之后 200 ms 内的帧').toBeGreaterThan(1)
  expect(
    early.every((r) => r.v !== null),
    `动作之后 200 ms 内选歌页还在（官方 OnExiting 淡出 300 ms，SongSelect.cs:701-703）：${JSON.stringify(early.slice(0, 4).map((r) => [+(r.t - s.mark!).toFixed(0), r.v?.o ?? null]))}`,
  ).toBe(true)
  const fading = after.filter((r) => r.v !== null && r.v.dur === 300 && r.v.at !== null && r.v.at > 0 && r.v.at < 300).map((r) => r.v!)
  expect(fading.length, '带着 300 ms 淡出动画的帧').toBeGreaterThan(0)
  const err = Math.max(...fading.map((f) => Math.abs(f.o - (1 - outQuint(f.at! / 300)))))
  artifact(`A04-${how}-fit`, { err, n: fading.length })
  expect(err, '淡出曲线 vs 1 − OutQuint(t/300)（按动画自己的时刻配对）').toBeLessThan(0.06)
  // 起点早于真实输入，所以只看带着退场淡出的帧（输入落下之后）。
  expect(after.filter((r) => r.v !== null && r.v.dur === 300).every((r) => r.v!.pe === 'none'), '退场期间不接指针').toBe(true)
  expect(top, '退场期间选歌页画在主菜单之上（否则淡出被主菜单的舞台背景整个盖住，看到的是一帧切换）').toMatchObject({ inside: true })
  await expect(page.getByTestId('song-select'), '淡出走完后卸载（回主菜单 = 选歌页退出栈）').toHaveCount(0)
  expect(errors).toEqual([])
}

/** 已经连好的 CDP 会话（动作之前建好，动作之后立即取，不在淡出的 300 ms 里花时间建连）。 */
async function openHitProbe(page: Page): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.getDocument', { depth: 0 })
  return cdp
}

/**
 * 视口坐标 (x, y) 上绘制的最上层节点（不管 `pointer-events`）在不在选歌页子树里。命中的是文本或伪元素时取它所在的元素。
 * 返回值带上命中元素的描述与取样时刻（距动作起点），写进证据。
 */
async function topmostInSelect(page: Page, cdp: CDPSession, x: number, y: number): Promise<{ inside: boolean; node: string; at: number }> {
  try {
    const { backendNodeId } = (await cdp.send('DOM.getNodeForLocation', { x, y, includeUserAgentShadowDOM: false, ignorePointerEventsNone: true })) as { backendNodeId: number }
    const { node } = (await cdp.send('DOM.describeNode', { backendNodeId })) as { node: { nodeType: number; nodeName: string; parentId?: number; pseudoType?: string } }
    const { object } = (await cdp.send('DOM.resolveNode', { backendNodeId })) as { object: { objectId?: string } }
    if (!object.objectId) return { inside: false, node: `${node.nodeName}${node.pseudoType ? '::' + node.pseudoType : ''}（解析不到）`, at: -1 }
    const r = (await cdp.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: `function () {
        const el = this instanceof Element ? this : this.parentElement
        const m = document.querySelector('[data-testid="song-select"]')
        const st = window.__s251
        const at = st && st.mark !== null ? Math.round(performance.now() - st.mark) : -1
        const desc = el ? el.tagName.toLowerCase() + '.' + String(el.className).split(' ').slice(0, 2).join('.') + ' in ' + (el.closest('[data-testid]')?.getAttribute('data-testid') ?? '-') : String(this.nodeName)
        return { inside: !!m && !!el && (m === el || m.contains(el)), node: desc + (m ? '' : '（选歌页已不在）'), at }
      }`,
      returnByValue: true,
    })) as { result: { value?: { inside: boolean; node: string; at: number } } }
    return r.result.value ?? { inside: false, node: '?', at: -1 }
  } finally {
    await cdp.detach().catch(() => {})
  }
}

test('A-04 选歌页按 Esc 回主菜单：选歌页 300 ms OutQuint 淡出后才卸载（SongSelect.cs:701-703 OnExiting）', async ({ page }) => {
  await exitToMenu(page, 'escape')
})

test('A-04 工具栏「主菜单」回主菜单：同上', async ({ page }) => {
  await exitToMenu(page, 'toolbar')
})

// ---- B-04 -------------------------------------------------------------------------------------------------------------

test('B-04 按 Enter：选歌页在按下之后的第一帧就开始 300 ms 淡出，不等谱面读完（SoloSongSelect.cs:127、SongSelect.cs:690-699）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await startSampler(page, ROOT_PROBE, 'keydown')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(700)
  const s = await stopSampler<RootReading | null>(page)
  const frame = frameMedian(s.rec)
  artifact('B04-enter', { frame, mark: s.mark, rec: s.rec.map((r) => ({ t: +(r.t - (s.mark ?? 0)).toFixed(1), v: r.v })) })
  expect(s.markIndex, '采到了按键').not.toBeNull()
  const after = framesAfter(s)
  const firstFading = after.findIndex((r) => r.v !== null && r.v.dur === 300 && r.v.to !== null && r.v.to < 0.5)
  artifact('B04-first-fading', { frames: firstFading, ms: firstFading >= 0 ? +(after[firstFading]!.t - s.mark!).toFixed(1) : null, frame })
  expect(firstFading, '按下之后第几帧起淡出（0 = 第一帧）').toBeGreaterThanOrEqual(0)
  expect(firstFading, `淡出在按下之后的第一帧（至多第二帧）就已经在了；实测第 ${firstFading} 帧、${firstFading >= 0 ? (after[firstFading]!.t - s.mark!).toFixed(0) : '-'} ms`).toBeLessThanOrEqual(1)
  await expect(page.getByTestId('player-loader')).toBeVisible()
  expect(errors).toEqual([])
})

// ---- B-05 -------------------------------------------------------------------------------------------------------------

test('B-05 排行榜 → 详情：详情 300 ms OutQuint 淡入，同时从 −100 单位滑回原位（BeatmapMetadataWedge.cs:49,261-266）', async ({ page }) => {
  await open43m(page, [osz43m(setByKey('Ash')), osz43m(setByKey('Birch')), osz43m(setByKey('Cedar'))], 6)
  await dismissNotifications(page)
  await quiet(page)
  const unit = await u(page)
  const xRest = (await page.getByTestId('metadata-wedge').boundingBox())!.x
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('metadata-wedge')).toHaveCount(0, { timeout: 5_000 })
  await page.waitForTimeout(200)
  await startSampler(
    page,
    // 正常的（不是离场中的）详情内容：x 与累乘不透明度；第一次读到时把它身上带 translate 关键帧的进场动画的声明带上。
    `() => { const eff = ${EFF}; const d = [...document.querySelectorAll('[data-testid="metadata-wedge"]')].find((e) => e.getAttribute('aria-hidden') !== 'true'); if (!d) return null; let kf; if (!d.__kf251) { d.__kf251 = true; kf = d.getAnimations().flatMap((a) => { const e = a.effect; if (!(e instanceof KeyframeEffect)) return []; return [{ duration: e.getComputedTiming().duration, kf: e.getKeyframes().map((k) => ({ offset: k.computedOffset, opacity: k.opacity === undefined ? null : Number(k.opacity), translate: typeof k.translate === 'string' ? k.translate : null })) }] }) } return { x: d.getBoundingClientRect().x, o: eff(d), kf } }`,
    'pointerdown',
  )
  await page.getByTestId('details-tab').click()
  await page.waitForTimeout(700)
  const s = await stopSampler<{ x: number; o: number; kf?: Array<{ duration: number; kf: Array<{ offset: number; opacity: number | null; translate: string | null }> }> } | null>(page)
  artifact('B05-to-details', { unit, xRest, mark: s.mark, rec: s.rec.map((r) => ({ t: +(r.t - (s.mark ?? 0)).toFixed(1), v: r.v })) })
  const after = framesAfter(s).filter((r) => r.v !== null)
  expect(after.length, '详情内容出现了').toBeGreaterThan(2)
  const decl = after.flatMap((r) => r.v!.kf ?? [])
  const slide = decl.find((a) => a.kf.some((k) => k.translate !== null && Math.abs(parseFloat(k.translate)) > 1))
  artifact('B05-in-keyframes', { decl })
  expect(slide, `进场带着横移关键帧（官方 MoveToX(0, 300, OutQuint) 从 −100 起）；读到的动画：${JSON.stringify(decl).slice(0, 400)}`).toBeTruthy()
  expect(slide!.duration, '进场 300 ms').toBe(300)
  let shiftErr = 0
  let opacityErr = 0
  for (const k of slide!.kf) {
    const expectShift = -100 * unit * (1 - outQuint(k.offset))
    shiftErr = Math.max(shiftErr, Math.abs(parseFloat(k.translate ?? 'NaN') - expectShift) / (100 * unit))
    if (k.opacity !== null) opacityErr = Math.max(opacityErr, Math.abs(k.opacity - outQuint(k.offset)))
  }
  artifact('B05-in-fit', { shiftErr, opacityErr, n: slide!.kf.length })
  expect(shiftErr, '横移关键帧 vs −100 单位 × (1 − OutQuint)').toBeLessThan(0.03)
  expect(opacityErr, '淡入关键帧 vs OutQuint').toBeLessThan(0.03)
  expect(Math.min(...after.slice(0, 3).map((r) => r.v!.x - xRest)), `出现后头几帧在原位左边（−100 单位 = ${(-100 * unit).toFixed(1)} px 附近）`).toBeLessThan(-50 * unit)
  expect(Math.abs(after[after.length - 1]!.v!.x - xRest), '最终回到原位').toBeLessThan(1)
})

// ---- B-N1 -------------------------------------------------------------------------------------------------------------

/** 页内：轮播里每块面板的左缘（键 → x）与选中难度的键。 */
const PANELS_PROBE = `() => { const m = document.querySelector('[data-testid="song-select"]'); if (!m) return null; const sel = m.getAttribute('data-global-diff-key'); const out = {}; for (const el of m.querySelectorAll('[data-testid="beatmap-sets"] [data-panel-kind]')) { const key = el.dataset.diffKey ?? (el.dataset.setId ? 'set:' + el.dataset.setId : 'group:' + el.dataset.groupKey); out[key] = +el.getBoundingClientRect().x.toFixed(2) } return { sel, x: out, o: Number(getComputedStyle(m).opacity), exiting: m.classList.contains('is-exiting') } }`

interface PanelsReading {
  sel: string
  x: Record<string, number>
  o: number
  exiting: boolean
}

/** 每帧非选中面板相对基线的平均横移（px）与选中面板的横移。 */
function shifts(rec: Rec<PanelsReading | null>[], base: Record<string, number>, sel: string): Array<{ t: number; others: number; selected: number | null }> {
  return rec
    .filter((r) => r.v !== null)
    .map((r) => {
      const keys = Object.keys(base).filter((k) => k !== sel && r.v!.x[k] !== undefined)
      const others = keys.length ? keys.reduce((a, k) => a + (r.v!.x[k]! - base[k]!), 0) / keys.length : NaN
      return { t: r.t, others, selected: r.v!.x[sel] !== undefined ? r.v!.x[sel]! - base[sel]! : null }
    })
}

/**
 * 官方 `DampContinuously(current, target, 100, Elapsed)` 的逐帧性质：相邻两帧剩余距离之比 = 2^(−Δt/100)，与起步时刻无关。
 * 读数与产品的推进在同一帧里谁先跑不定（两个 rAF 回调的登记次序），读到的可能是上一帧推进后的值，所以 Δt 取本帧间隔或上一帧间隔中较吻合的一个。
 * 只比剩余距离都超过 2% 的相邻帧（末尾的零头被 0.01 单位的收尾吃掉、两位小数的读数误差也在这里放大），跳过起步那一对（起点取的是 `performance.now()`，第一步不足一帧）。
 */
function halfLifeError(series: Array<{ t: number; r: number }>, target: number): { err: number; pairs: number } {
  let err = 0
  let pairs = 0
  let started = false
  for (let k = 1; k < series.length; k++) {
    const a = series[k - 1]!
    const b = series[k]!
    if (a.r < 0.02 * target || b.r < 0.02 * target) continue
    if (Math.abs(b.r - a.r) < 1e-6) continue // 还没起步（挂起那一侧）或已经冻住
    if (!started) {
      started = true
      continue
    }
    const ratio = b.r / a.r
    const dts = [b.t - a.t, k >= 2 ? a.t - series[k - 2]!.t : b.t - a.t]
    err = Math.max(err, Math.min(...dts.map((dt) => Math.abs(ratio - remain(dt, 100)))))
    pairs++
  }
  return { err: +err.toFixed(4), pairs }
}

test('B-N1 挂起与恢复：非选中面板以半衰期 100 ms 向右让开 300 单位、回来时从右边滑回，选中面板不动（BeatmapCarousel.cs:753-770，SongSelect.cs:693,717）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const unit = await u(page)
  const base = (await page.evaluate(`(${PANELS_PROBE})()`)) as PanelsReading
  const sel = base.sel
  expect(Object.keys(base.x).length, '屏上有不止一块面板').toBeGreaterThan(3)
  expect(base.x[sel], '选中的难度面板在屏上').toBeDefined()

  // 挂起：按 Enter 之后 ~300 ms 的淡出期间逐帧读面板 x。
  await startSampler(page, PANELS_PROBE, 'keydown')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(600)
  const out = await stopSampler<PanelsReading | null>(page)
  const outShifts = shifts(framesAfter(out), base.x, sel).map((r) => ({ ...r, t: r.t - out.mark! }))
  artifact('N1-suspend', { unit, sel, base: base.x, shifts: outShifts })
  const target = 300 * unit
  const moving = outShifts.filter((r) => r.t > 0 && r.t <= 320)
  expect(moving.length, '淡出期间的帧').toBeGreaterThan(2)
  const maxOthers = Math.max(...outShifts.map((r) => r.others))
  expect(maxOthers, `非选中面板向右让开（300 ms 时应约 ${(0.875 * target).toFixed(0)} px）`).toBeGreaterThan(0.6 * target)
  expect(Math.max(...outShifts.map((r) => Math.abs(r.selected ?? 0))), '选中面板不动').toBeLessThan(2)
  // 曲线：剩余距离 300u − others 每帧按 2^(−Δt/100) 衰减（半衰期 100 ms）。
  const outFit = halfLifeError(moving.map((r) => ({ t: r.t, r: target - r.others })), target)
  artifact('N1-suspend-fit', outFit)
  expect(outFit.pairs, '让开途中可比的相邻帧').toBeGreaterThan(1)
  expect(outFit.err, '让开：剩余距离逐帧衰减 vs 2^(−Δt/100)').toBeLessThan(0.05)

  // 恢复：从过渡屏按 Esc 回来，非选中面板从右边滑回。
  await expect(page.getByTestId('player-loader')).toBeVisible()
  await page.waitForTimeout(300)
  await startSampler(page, PANELS_PROBE, 'keydown')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(1500)
  const back = await stopSampler<PanelsReading | null>(page)
  const reveal = framesAfter(back).find((r) => r.v !== null && !r.v.exiting)
  expect(reveal, '选歌页露面了').toBeTruthy()
  const backShifts = shifts(framesAfter(back), base.x, sel).map((r) => ({ ...r, t: r.t - reveal!.t }))
  artifact('N1-resume', { shifts: backShifts })
  const atReveal = backShifts.find((r) => r.t >= 0)!
  expect(atReveal.others, `露面那一帧非选中面板还在右边（从挂起时让开的位置滑回）`).toBeGreaterThan(0.5 * target)
  const settled = backShifts.filter((r) => r.t > 900)
  expect(settled.length).toBeGreaterThan(0)
  expect(Math.max(...settled.map((r) => Math.abs(r.others))), '滑回原位').toBeLessThan(2)
  const backFit = halfLifeError(backShifts.filter((r) => r.t >= 0).map((r) => ({ t: r.t, r: r.others })), target)
  artifact('N1-resume-fit', backFit)
  expect(backFit.pairs, '滑回途中可比的相邻帧（远端露面前后常有 180–300 ms 的长帧，见报告）').toBeGreaterThanOrEqual(1)
  expect(backFit.err, '滑回：剩余距离逐帧衰减 vs 2^(−Δt/100)').toBeLessThan(0.05)
  expect(errors).toEqual([])
})

// ---- B-N2 -------------------------------------------------------------------------------------------------------------

/** 页内：选歌页根节点的累乘不透明度与可见性、过渡屏在不在、过渡屏背景替身与内容的累乘不透明度。 */
/** `fin`：根节点上已经有淡入动画（关键帧终点不透明度 1，`OnResuming` 的 `FadeIn`）。 */
const BACK_PROBE = `() => { const eff = ${EFF}; const m = document.querySelector('[data-testid="song-select"]'); const l = document.querySelector('[data-testid="player-loader"]'); const b = l?.querySelector('[data-testid="loader-backdrop"]'); const fin = !!m && m.getAnimations().some((a) => { const k = a.effect?.getKeyframes?.() ?? []; return k.length > 0 && 'opacity' in k[0] && Number(k[k.length - 1].opacity) === 1 }); return { s: m && getComputedStyle(m).visibility !== 'hidden' ? eff(m) : 0, loader: !!l, backdrop: b ? eff(b) : null, fin } }`

test('B-N2 过渡屏按 Esc 返回：选歌页同时开始淡入，与过渡屏退场交叉，不被过渡屏的背景替身挡住（PlayerLoader.cs:429-438、SongSelect.cs:671-689）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('player-loader')).toBeVisible()
  await expect(page.getByTestId('loader-backdrop')).toHaveCount(1)
  await page.waitForTimeout(700)
  await startSampler(page, BACK_PROBE, 'keydown')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(1000)
  const s = await stopSampler<{ s: number; loader: boolean; backdrop: number | null; fin: boolean }>(page)
  const frame = frameMedian(s.rec)
  artifact('N2-back', { frame, mark: s.mark, rec: s.rec.map((r) => ({ t: +(r.t - (s.mark ?? 0)).toFixed(1), v: r.v })) })
  expect(s.markIndex, '采到了按键').not.toBeNull()
  const after = framesAfter(s)
  const firstVisible = after.findIndex((r) => r.v.s > 0.05)
  const loaderGone = after.findIndex((r) => !r.v.loader)
  artifact('N2-timing', { firstVisibleFrame: firstVisible, firstVisibleMs: firstVisible >= 0 ? +(after[firstVisible]!.t - s.mark!).toFixed(1) : null, loaderGoneMs: loaderGone >= 0 ? +(after[loaderGone]!.t - s.mark!).toFixed(1) : null, frame })
  expect(firstVisible, '选歌页淡入起来了').toBeGreaterThanOrEqual(0)
  // 起步：醒来与露面各一帧（177），再给一帧余量。
  expect(firstVisible, `选歌页在按键之后几帧内就开始淡入（实测第 ${firstVisible} 帧、${firstVisible >= 0 ? (after[firstVisible]!.t - s.mark!).toFixed(0) : '-'} ms），不等过渡屏退场的 300 ms 走完`).toBeLessThanOrEqual(4)
  // 交叉：选歌页的淡入在过渡屏还挂着（退场中）的那几帧里就已经起了。按帧的先后比，不数「两者都看得见」的帧——中间一个长帧就一帧也采不到（c-sstrans-green-2：92 → 275 ms 一帧）。
  const fadeInFrame = after.findIndex((r) => r.v.fin)
  artifact('N2-order', { fadeInFrame, loaderGoneFrame: loaderGone, fadeInMs: fadeInFrame >= 0 ? +(after[fadeInFrame]!.t - s.mark!).toFixed(1) : null })
  expect(fadeInFrame, '选歌页起了淡入').toBeGreaterThanOrEqual(0)
  expect(loaderGone, '过渡屏退场走完后撤掉').toBeGreaterThan(0)
  expect(fadeInFrame, `交叉：选歌页起淡入的那一帧（第 ${fadeInFrame} 帧）早于过渡屏撤掉（第 ${loaderGone} 帧）`).toBeLessThan(loaderGone)
  // 过渡屏盖在选歌页上面；它的背景替身（装配前代替游玩背景的整屏图）要随退场让开，否则交叉的这段选歌页被它挡住、看不见。
  const covered = after.filter((r, i) => i >= fadeInFrame && r.v.loader && r.v.backdrop !== null && r.v.backdrop > 0.5)
  expect(covered.map((r) => [+(r.t - s.mark!).toFixed(0), r.v.s.toFixed(2), r.v.backdrop!.toFixed(2)]), '选歌页起淡入之后，过渡屏的背景替身已经淡下去（不透明度 ≤ 0.5）').toEqual([])
  await expect(page.getByTestId('player-loader')).toHaveCount(0)
  expect(errors).toEqual([])
})
