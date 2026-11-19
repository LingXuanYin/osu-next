// 268：点「开始」那一帧与 HUD 挂载那一帧不再同步强制布局。
//
// 改前（远端 RTX 4090 D，`c-loader2-268-diag-1`，`close-2026-11-14/c-loader2.md` 268 节）：
//   - 过渡屏挂载的那个任务（谱面读完的 `IDBTransaction.oncomplete` 里挂 `PlayerLoader`）49–56 ms，其中强制布局 20–25 ms，
//     全部来自 `claimSharedLogo` → 占位的 `geometry()` → `getBoundingClientRect`（19–24 ms）；
//   - `ArgonHud` 挂载时 `measurePlayfield` 读 `offsetLeft`（`layoutBoxOf`）强制布局：243 的预热副本那一次 12–13 ms，真 HUD 那一次 18–25 ms。
// 官方没有对应物：官方的 logo 跟随与 HUD 的 playfield 外框都在 `Update()` 里读已经算好的 DrawInfo（`LogoTrackingContainer.cs:83-119`、`HUDOverlay.cs:252-257`），
// 不存在「挂载时把整页布局同步算一遍」。
//
// 量法：Long Animation Frames（LoAF）的逐脚本条目（`scripts[]`，每条是一个任务里的一次脚本调用，带 `forcedStyleAndLayoutDuration`）。
// 页内用 MutationObserver 记下过渡屏根节点、每个 `.hud-root`（真 HUD 与 243 的预热副本）出现的时刻，取包住这个时刻的那条脚本条目。
//
// 本票范围外的一处：同一个挂载任务里，选歌页「显示项变了 ⇒ 立即居中」（`SongSelect.svelte` 的触发 2）写列表的 `scrollTop`，
// 写 `scrollTop` 本身就要先把布局算完。claim 不再读之后，这一下就成了第一个付布局账的（诊断 `c-loader2-268-diag-3`：`set scrollTop` 20.5 ms）。
// 它不在 268 的范围里（选歌页由 261 在改，交回 leader），所以测试侧包住 `scrollTop` 的写入、计时，判据里把这段扣掉；扣掉的毫秒数照样写进 annotations。
// 261（`966144e3`）之后立即居中改在 rAF 里写 DOM，这一下已不在挂载任务里（远端 `c-loader2-268-green-3`：挂载任务强制布局 0），扣减项留着当保险。
// 判据：
//   ① 过渡屏挂载那条：扣掉列表滚动写入后，强制布局 ≤ 8 ms（改前 18–29）；
//   ② 每个 HUD 挂载那条：强制布局 ≤ 8 ms（改前 10–29）；
//   ③ 点击之后，rAF 回调之外没有人量过渡屏 logo 占位（认领时同步量的那一下）。
// 挂载任务的时长只记读数、不设上限：它的大头是新挂上的过渡屏第一次布局，这笔账总有人付（claim 不付就是列表滚动写入付），
// 远端同一份代码 ×8 读到 42–81 ms（`c-loader2-ssmeasure-2`），改前改后的分布重叠，当不了判据。
// 248（外框读数）与 39i 的判据不在这里，它们照旧各自验。
import { test, expect, type Page } from '@playwright/test'
import { buildFixtureOsz, grayPng, parkPointerOffLoaderColumn } from './helpers/framebuffer36c'
import { gotoMainMenuInitial, gotoSongSelect } from './helpers/navigation'

// 量强制布局要关 tracing：Playwright 每个动作前后拍 DOM 快照，会强制整页排版，混进读数（261 报告、`tools/local/README.md`）。
test.use({ trace: 'off' })

const FORCED_LIMIT_MS = 8

interface Script {
  start: number
  dur: number
  forced: number
  what: string
}

interface Reading {
  clickAt: number
  calmMedianMs: number
  loaderAt: number
  selectAt: number
  hudAt: number[]
  scripts: Script[]
  scrollWrites: { at: number; ms: number }[]
  slotReadsOutsideFrame: { at: number; ms: number; testid: string }[]
}

async function install(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const d = {
      raf: [] as number[],
      clickAt: -1,
      loaderAt: -1,
      selectAt: -1,
      hudAt: [] as number[],
      scripts: [] as { start: number; dur: number; forced: number; what: string }[],
      scrollWrites: [] as { at: number; ms: number }[],
      /** 在 rAF 回调之外量共享 logo 占位（选歌页页脚 facade / 过渡屏 logo 占位）的 `getBoundingClientRect`：认领时同步量的那一下。 */
      slotReadsOutsideFrame: [] as { at: number; ms: number; testid: string }[],
    }
    ;(window as unknown as { __ow268: typeof d }).__ow268 = d
    // 是不是在 rAF 回调里（共享 logo 层每帧的读取段在 rAF 里读占位，那里布局本来就要算，不算强制）。
    let rafDepth = 0
    const nativeRaf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb: FrameRequestCallback): number =>
      nativeRaf((t) => {
        rafDepth++
        try {
          cb(t)
        } finally {
          rafDepth--
        }
      })
    const SLOT_IDS = ['song-select-logo', 'loader-logo']
    const nativeRect = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
      const t0 = performance.now()
      const r = nativeRect.call(this)
      const testid = this.getAttribute('data-testid') ?? ''
      if (d.clickAt >= 0 && rafDepth === 0 && SLOT_IDS.includes(testid)) d.slotReadsOutsideFrame.push({ at: t0, ms: performance.now() - t0, testid })
      return r
    }
    // 列表滚动写入（范围外，见文件头）：只计时，不改行为。
    const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!
    const set = desc.set!
    Object.defineProperty(Element.prototype, 'scrollTop', {
      ...desc,
      set(this: Element, v: number) {
        if (d.clickAt < 0) return set.call(this, v)
        const t0 = performance.now()
        set.call(this, v)
        d.scrollWrites.push({ at: t0, ms: performance.now() - t0 })
      },
    })
    const tick = (t: number): void => {
      d.raf.push(t)
      if (d.raf.length > 5000) d.raf.splice(0, 2500)
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    new MutationObserver((records) => {
      if (d.clickAt < 0) return
      const now = performance.now()
      for (const r of records) {
        for (const n of Array.from(r.addedNodes)) {
          if (!(n instanceof Element)) continue
          if (d.loaderAt < 0 && (n.matches('[data-testid="player-loader"]') || n.querySelector('[data-testid="player-loader"]'))) d.loaderAt = now
          if (d.selectAt < 0 && (n.matches('[data-testid="song-select"]') || n.querySelector('[data-testid="song-select"]'))) d.selectAt = now
          if (n.matches('.hud-root') || n.querySelector('.hud-root')) d.hudAt.push(now)
        }
      }
    }).observe(document, { subtree: true, childList: true })
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { scripts: { startTime: number; duration: number; forcedStyleAndLayoutDuration: number; invoker: string; sourceFunctionName: string }[] }[]) {
        for (const s of e.scripts) {
          d.scripts.push({ start: s.startTime, dur: s.duration, forced: s.forcedStyleAndLayoutDuration, what: `${s.invoker}/${s.sourceFunctionName}` })
        }
      }
    }).observe({ type: 'long-animation-frame', buffered: false })
  })
}

async function read(page: Page): Promise<Reading> {
  return page.evaluate(() => {
    const d = (window as unknown as { __ow268: { raf: number[]; clickAt: number; loaderAt: number; selectAt: number; hudAt: number[]; scripts: Script[]; scrollWrites: { at: number; ms: number }[]; slotReadsOutsideFrame: { at: number; ms: number; testid: string }[] } }).__ow268
    const before = d.raf.filter((t) => t >= d.clickAt - 1000 && t < d.clickAt)
    const calm = before.slice(1).map((t, i) => t - before[i]!).sort((x, y) => x - y)
    return {
      clickAt: d.clickAt,
      calmMedianMs: calm[Math.floor(calm.length / 2)] ?? NaN,
      loaderAt: d.loaderAt,
      selectAt: d.selectAt,
      hudAt: d.hudAt,
      scripts: d.scripts.filter((s) => s.start + s.dur >= d.clickAt),
      scrollWrites: d.scrollWrites,
      slotReadsOutsideFrame: d.slotReadsOutsideFrame,
    }
  })
}

/** 落在这条脚本条目里的列表滚动写入共用了多少毫秒。 */
function scrollWriteMsIn(r: Reading, s: Script): number {
  return r.scrollWrites.filter((w) => w.at >= s.start && w.at <= s.start + s.dur).reduce((sum, w) => sum + w.ms, 0)
}

/** 包住时刻 `at` 的那条脚本条目（LoAF 只报 ≥ 5 ms 的脚本；没有就是那次挂载本身不到 5 ms，记为 0）。 */
function scriptAt(r: Reading, at: number): Script {
  return r.scripts.find((s) => s.start <= at && at <= s.start + s.dur + 0.5) ?? { start: at, dur: 0, forced: 0, what: '(< 5 ms，LoAF 不报)' }
}

test('268：点「开始」挂过渡屏、挂 HUD 的那几个任务里没有同步强制布局', async ({ page }) => {
  test.setTimeout(120_000)
  await install(page)
  await gotoSongSelect(page)
  const osz = buildFixtureOsz({ title: '268 start frame', background: grayPng(120), hitObjects: ['256,192,600000,5,0,0:0:0:0:'] })
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-268.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await page.waitForTimeout(1500)
  await page.evaluate(() => {
    ;(window as unknown as { __ow268: { clickAt: number } }).__ow268.clickAt = performance.now()
  })
  await startButton.click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30000 })
  await page.waitForTimeout(500)
  const r = await read(page)

  expect(r.loaderAt, '过渡屏挂上了').toBeGreaterThan(0)
  expect(r.hudAt.length, 'HUD 挂上了（真 HUD，可能还有 243 的预热副本）').toBeGreaterThan(0)
  const mount = scriptAt(r, r.loaderAt)
  const huds = r.hudAt.map((at) => ({ at: Math.round(at - r.clickAt), ...scriptAt(r, at) }))
  const scrollMs = Math.round(scrollWriteMsIn(r, mount) * 10) / 10
  test.info().annotations.push({
    type: '268',
    description: JSON.stringify({
      calmMedianMs: Math.round(r.calmMedianMs * 10) / 10,
      mount: { at: Math.round(r.loaderAt - r.clickAt), what: mount.what, dur: Math.round(mount.dur), forced: Math.round(mount.forced), listScrollWriteMs: scrollMs },
      huds: huds.map((h) => ({ at: h.at, what: h.what, dur: Math.round(h.dur), forced: Math.round(h.forced) })),
      slotReadsOutsideFrame: r.slotReadsOutsideFrame.map((x) => ({ at: Math.round(x.at - r.clickAt), ms: Math.round(x.ms * 10) / 10, testid: x.testid })),
    }),
  })
  expect.soft(mount.forced - scrollMs, `过渡屏挂载那个任务（${mount.what}，${Math.round(mount.dur)} ms）里的强制布局，扣掉列表滚动写入 ${scrollMs} ms`).toBeLessThanOrEqual(FORCED_LIMIT_MS)
  for (const h of huds) {
    expect.soft(h.forced, `HUD 挂载（点击后 ${h.at} ms，${h.what}，${Math.round(h.dur)} ms）那个任务里的强制布局`).toBeLessThanOrEqual(FORCED_LIMIT_MS)
  }
  expect.soft(
    r.slotReadsOutsideFrame.filter((x) => x.testid === 'loader-logo').map((x) => `点击后 ${Math.round(x.at - r.clickAt)} ms，${Math.round(x.ms * 10) / 10} ms`),
    '点击之后在 rAF 回调之外量过渡屏 logo 占位（认领时同步量）',
  ).toEqual([])
})

// 268 追加（leader 2026-11-19，261 报告「范围外的发现」第 4 条）：从主菜单点「开始游戏」进选歌页，选歌页挂载时认领共享 logo，
// 原先 `geometry()` 在点击回调里同步量页脚 logo facade，强制整页排版（261 本机 28–49 ms）。
// 判据不是「挂载任务里强制布局 ≤ 8 ms」：认领不量之后，同一任务里选歌页别的同步读布局（mods 摘要的 `measure()` 读 `clientWidth` 等，
// 远端诊断 `c-loader2-menudiag-1`）接着付同一笔账，读数 29–41 ms 不变，那几处在选歌页、不在 268 的范围。
// 所以判据落在认领本身：点击之后，rAF 回调之外没有人量页脚 logo facade（`song-select-logo`）。
// 276：选歌页挂载时其余的同步读布局挪出点击任务之后，这个任务里的强制布局本身也有了上限：≤ 2 ms（改前远端 19–37 ms）。
// LoAF 只报 ≥ 50 ms 的帧，挂载任务变短之后整帧可能不到 50 ms、一条也不报，判据就成了空过。所以被测那一下点击在 window 捕获阶段
// 另占 60 ms 主线程（纯忙等，不读不写 DOM），保证这一帧一定被报；产品的 onclick 脚本条目 ≥ 5 ms 就会出现、带着它自己的强制布局。
// 产品脚本本身不到 5 ms 时 LoAF 不报它，记为 0：漏网的上界是 5 ms。
const MENU_CLICK_FORCED_LIMIT_MS = 2
const MENU_CLICK_PAD_MS = 60
test('268 追加：从主菜单进选歌页，挂选歌页的那个任务里没有同步强制布局', async ({ page }) => {
  test.setTimeout(120_000)
  await install(page)
  await gotoMainMenuInitial(page)
  await page.mouse.move(5, 5)
  await page.getByTestId('menu-logo').click()
  const play = page.getByTestId('menu-button-play')
  await expect(play).toBeVisible()
  await page.waitForTimeout(1200)
  await page.evaluate((padMs) => {
    ;(window as unknown as { __ow268: { clickAt: number } }).__ow268.clickAt = performance.now()
    window.addEventListener(
      'click',
      () => {
        const end = performance.now() + padMs
        while (performance.now() < end) {
          /* 占住主线程，让这一帧一定 ≥ 50 ms、被 LoAF 报出来 */
        }
      },
      { capture: true, once: true },
    )
  }, MENU_CLICK_PAD_MS)
  await play.click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 15_000 })
  await page.waitForTimeout(800)
  const r = await read(page)

  expect(r.selectAt, '选歌页挂上了').toBeGreaterThan(0)
  const mount = scriptAt(r, r.selectAt)
  test.info().annotations.push({
    type: '268-menu',
    description: JSON.stringify({
      at: Math.round(r.selectAt - r.clickAt),
      what: mount.what,
      dur: Math.round(mount.dur),
      forced: Math.round(mount.forced),
      slotReadsOutsideFrame: r.slotReadsOutsideFrame.map((x) => ({ at: Math.round(x.at - r.clickAt), ms: Math.round(x.ms * 10) / 10, testid: x.testid })),
    }),
  })
  expect(
    r.slotReadsOutsideFrame.filter((x) => x.testid === 'song-select-logo').map((x) => `点击后 ${Math.round(x.at - r.clickAt)} ms，${Math.round(x.ms * 10) / 10} ms`),
    '点击之后在 rAF 回调之外量页脚 logo facade（认领时同步量）',
  ).toEqual([])
  expect(r.scripts.some((s) => s.dur >= MENU_CLICK_PAD_MS - 1), `占位的 ${MENU_CLICK_PAD_MS} ms 忙等被 LoAF 报出来了（判据不是空过）`).toBe(true)
  expect(mount.forced, `276：挂选歌页的那个任务（${mount.what}，${Math.round(mount.dur)} ms）里的强制布局`).toBeLessThanOrEqual(MENU_CLICK_FORCED_LIMIT_MS)
})
