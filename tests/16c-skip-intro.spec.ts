// 16c 号票 S4b：跳过前奏（官方 `SkipOverlay`）的端到端。规则表与官方出处见 `.scratch/rebuild/lane-reports-2026-10-01/16c-evidence/S4-phase1-design.md`，
// 裁定 A–H 见票面 `.scratch/rebuild/issues/16c-gameplay-start-time.md`「S4 第一阶段设计审查」（与设计报告冲突时以裁定为准）。
// 夹具与读数在 `tests/helpers/skipIntroFixtures.ts`；本文件不 import 任何产品模块，期望值在这里手算。
//
// ## 夹具的手算（osu! 模式，AR 9 → preempt 600 < 2000，所以 `gst = S − max(2000, 600) = S − 2000`；起播值 D = min(0, gst, 故事板最早事件)；首跳落点 T1 = gst − 1000；可用期 [D, T1)）
//
// | 夹具      | S     | 故事板最早事件       | gst  | D      | T1   | 说明                                                        |
// | A         | 9000  | 无                   | 7000 | 0      | 6000 | 主夹具：可用期 6 s，落点 6000                               |
// | SHORT     | 3000  | 无                   | 1000 | 0      | 0    | T1 <= D：官方 `Expire()`（`SkipOverlay.cs:143-147`），不出现 |
// | NEG       | 3000  | 精灵 −3000           | 1000 | −3000  | 0    | 同一个 S，因为起播更早而出现：证明判据看的是 D 不是 0       |
// | TWO       | 10000 | 精灵 −11000          | 8000 | −11000 | 7000 | 两段跳：D < −10000、当前 < 0、T1 > 6000 ⇒ 首跳 0，再跳 7000  |
// | SAMPLES   | 9000  | 采样 −1500 / 5000 / 6300 | 7000 | −1500 | 6000 | 同 A 的落点；长采样 −1500 起响 10 s，落点前后各有一条短采样 |
//
// 按钮的 `startTimeMs` 是 gst（官方构造参数 `DrawableRuleset.GameplayStartTime`），`displayTimeMs` 是起播值 D；两者不是同一个数（brief 写成同一个会让每个实例一创建就过期）。
// 每个用例同时断言 `__owGameplayStartTimeMs`（产品传给 `clock.play` 的 D）与读数里的 `startTimeMs`，回填时两路都对得上手算值。
//
// ## 夹具避开「落点前 100 ms」（裁定 H，D229 → 37c）
//
// 官方对落点前 100 ms 内的故事板采样会补放（`DrawableStoryboardSample.cs:18,65-87`，`allowable_late_start = 100`），本仓 seek 不补放。SAMPLES 里的采样：
// 5000（落点 6000 之前 1000 ms，被跳过）与 6300（落点之后 300 ms，正常响）都不在 [5900, 6000] 里。
//
// ## 落点的读法
//
// `readLandingMs`：从主音轨最近一次 `start(when, offset)` 的捕获还原（不经过产品里任何落点变量），容差见 `LANDING_TOLERANCE_MS`。读数写进 annotations（`skip-landing`）。

import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import {
  LANDING_TOLERANCE_MS,
  importSkipFixture,
  installSkipFrameSampler,
  readLandingMs,
  readRunStartTimeMs,
  readSkipCount,
  readSkipFrameSamples,
  readSkipOverlay,
  readTrackTimeMs,
  startImportedSkipFixture,
  startSkipGameplay,
  waitTrackTimeAtLeast,
  type SkipFixtureSpec,
} from './helpers/skipIntroFixtures'
import { closeKeybindsSubPanel, openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'

test.setTimeout(60000)

const FIX_A: SkipFixtureSpec = { name: 'A', setId: 1_610_001, firstObjectMs: 9000 }
const A_GST = 7000
const A_FADE_OUT_BEGIN = 6000
const A_TARGET = 6000

const FIX_SHORT: SkipFixtureSpec = { name: 'SHORT', setId: 1_610_002, firstObjectMs: 3000 }

const OSB_SPRITE_AT = (timeMs: number): string => `Sprite,Foreground,Centre,"sb-neg.png",320,240\n F,0,${timeMs},${timeMs + 500},0,1`
const FIX_NEG: SkipFixtureSpec = { name: 'NEG', setId: 1_610_003, firstObjectMs: 3000, osbEvents: OSB_SPRITE_AT(-3000) }
const FIX_TWO: SkipFixtureSpec = { name: 'TWO', setId: 1_610_004, firstObjectMs: 10000, osbEvents: OSB_SPRITE_AT(-11000) }

const SAMPLE_LONG_AT = -1500
const SAMPLE_SKIPPED_AT = 5000
const SAMPLE_AFTER_LANDING_AT = 6300
const FIX_SAMPLES: SkipFixtureSpec = {
  name: 'SAMPLES',
  setId: 1_610_005,
  firstObjectMs: 9000,
  osbEvents: [
    `Sample,${SAMPLE_LONG_AT},Foreground,"sb-long.wav",80`,
    `Sample,${SAMPLE_SKIPPED_AT},Foreground,"sb-mid.wav",80`,
    `Sample,${SAMPLE_AFTER_LANDING_AT},Foreground,"sb-mid.wav",80`,
  ].join('\n'),
  sampleWavs: { 'sb-long.wav': 10000, 'sb-mid.wav': 100 },
}

// ---- 读数与断言的小工具 ------------------------------------------------------------------------------------------

async function bandCenter(page: Page): Promise<{ x: number; y: number; left: number; width: number; height: number }> {
  const box = await page.getByTestId('skip-band').boundingBox()
  expect(box, '带子（skip-band）应该在 DOM 里且有尺寸').not.toBeNull()
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2, left: box!.x, width: box!.width, height: box!.height }
}

/** 按钮容器淡入走完（300 ms 线性）、在输入队列里：之后鼠标点击才会被模型接受。 */
async function waitButtonReady(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const r = await readSkipOverlay(page)
        return r !== null && r.buttonState === 'visible' && r.buttonAlpha >= 0.99
      },
      { timeout: 5000, message: '按钮容器应在 300 ms 内淡入完成（buttonState visible、buttonAlpha ≥ 0.99）' },
    )
    .toBe(true)
}

async function expectLanding(page: Page, label: string, targetMs: number): Promise<number> {
  const landing = await readLandingMs(page)
  // 落点读数里减掉的 `outputLatency` 与起播参数一并落进 annotation：读数要能回答「误差来自哪里」，容差取值才有依据（见 `LANDING_TOLERANCE_MS`）。
  const capture = await page.evaluate(() => {
    const c = (window as unknown as { __owTrackTimeCapture?: Record<string, number | null> }).__owTrackTimeCapture
    return c ? { trackOffsetMs: c.trackOffsetMs, whenSec: c.whenSec, contextTimeAtStartSec: c.contextTimeAtStartSec, outputLatencySec: c.outputLatencySec, baseLatencySec: c.baseLatencySec } : null
  })
  test.info().annotations.push({
    type: 'skip-landing',
    description: JSON.stringify({ label, targetMs, landingMs: landing, errorMs: landing - targetMs, toleranceMs: LANDING_TOLERANCE_MS, capture }),
  })
  expect(
    Math.abs(landing - targetMs),
    `「${label}」：主音轨最近一次 start() 还原的落点 ${landing.toFixed(2)} ms，手算期望 ${targetMs} ms，容差 ${LANDING_TOLERANCE_MS} ms`,
  ).toBeLessThanOrEqual(LANDING_TOLERANCE_MS)
  return landing
}

async function describeActiveElement(page: Page): Promise<string> {
  return page.evaluate(() => {
    const a = document.activeElement
    if (!a) return 'null'
    const id = a.getAttribute('data-testid')
    return id ? `${a.tagName}[${id}]` : a.tagName
  })
}

const hitSoundLogLength = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __owHitSoundLog?: unknown[] }).__owHitSoundLog?.length ?? -1)
const storyboardCount = (page: Page, hook: 'Trigger' | 'Connect' | 'Playing' | 'Stopped'): Promise<number> =>
  page.evaluate((name) => {
    const w = window as unknown as Record<string, (() => number) | undefined>
    return w[`__owStoryboardSample${name}Count`]?.() ?? -1
  }, hook)

// ---- 用例 1：出现 -------------------------------------------------------------------------------------------------

test('1 出现：夹具 A（S=9000）→ gst 7000、起播 0、可用期 [0, 6000)，带子与方块的版式', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)

  expect(await readRunStartTimeMs(page), '起播值手算 min(0, 7000) = 0').toBeCloseTo(0, 6)
  const r = await readSkipOverlay(page)
  expect(r, '前奏跳过按钮应该存在（钩子非 null）').not.toBeNull()
  expect(r!.kind).toBe('intro')
  expect(r!.expired, 'fadeOutBegin 6000 > displayTime 0：不过期').toBe(false)
  expect(r!.startTimeMs, '按钮的 startTime 是 gst（S − 2000 = 7000）').toBe(A_GST)
  expect(r!.fadeOutBeginTimeMs).toBe(A_FADE_OUT_BEGIN)
  expect(r!.displayTimeMs, 'displayTime 是本局起播值').toBeCloseTo(0, 6)
  expect(r!.inSkipPeriod).toBe(true)
  await expect(page.getByTestId('skip-overlay')).toHaveCount(1)
  await expect(page.getByTestId('skip-overlay')).toHaveAttribute('data-kind', 'intro')

  // 版式（官方 `SkipOverlay.cs:74-80, 346-354`）：带子高 100、整屏宽、中心在游玩屏高度的 70%；方块 60×60（此刻 scale = 1）。
  // 46c：官方单位 × s1（游玩中工具栏隐藏，屏幕层单位等于外层 s1 = min(W/1024, H/768)）。
  const viewport = page.viewportSize()!
  const s1 = Math.min(viewport.width / 1024, viewport.height / 768)
  const band = await bandCenter(page)
  const main = await page.getByTestId('gameplay').boundingBox()
  expect(main).not.toBeNull()
  expect(band.height, '带子高 100').toBeCloseTo(100 * s1, 0)
  expect(band.width, '带子宽 = 游玩屏宽').toBeCloseTo(main!.width, 0)
  expect(band.y - main!.y, '带子中心 y = 0.7 × 游玩屏高').toBeCloseTo(0.7 * main!.height, 0)
  const aspect = await page.getByTestId('skip-button').boundingBox()
  expect(aspect).not.toBeNull()
  expect(aspect!.width, '方块 60×60').toBeCloseTo(60 * s1, 0)
  expect(aspect!.height).toBeCloseTo(60 * s1, 0)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 2：窗口外 / 自动隐藏 / 移动唤回 / 悬停 ------------------------------------------------------------------

test('2 可用期：1 s 无操作后淡出，鼠标移动唤回并悬停，越过 6000 后按钮 300 ms 内消失且点不到、按键无效', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitButtonReady(page)

  // 自动隐藏：创建后 1000 ms 无任何操作，FadeContainer 切 Hidden，1000 ms OutExpo 淡出（`SkipOverlay.cs:243, 276`）。过了 2300 ms 谱面时间（≥ 创建后 1300 ms 的淡出）应已全透明；
  // 此时按钮容器仍然可见（官方「淡出后仍可点」，`TestSceneSkipOverlay.cs`）。
  await waitTrackTimeAtLeast(page, 2300)
  const idle = await readSkipOverlay(page)
  expect(idle!.fadeState, '1 s 无操作后自动隐藏').toBe('hidden')
  expect(idle!.fadeAlpha, '淡出 1000 ms 走完').toBeLessThanOrEqual(0.02)
  expect(idle!.buttonState, '淡出了，按钮仍在输入队列里').toBe('visible')
  expect(idle!.inSkipPeriod).toBe(true)

  // 鼠标移动（整屏任意位置，官方 root `ReceivePositionalInputAt => true`）：唤回，500 ms OutExpo；停在带子上之后悬停动效 500 ms 走完（hoverMix → 1）。
  const c = await bandCenter(page)
  await page.mouse.move(c.x - 40, c.y)
  await page.mouse.move(c.x, c.y)
  await expect
    .poll(async () => (await readSkipOverlay(page))!.fadeState, { timeout: 1000, message: '鼠标移动应让渐隐容器回到 visible' })
    .toBe('visible')
  await expect
    .poll(async () => (await readSkipOverlay(page))!.fadeAlpha, { timeout: 1500, message: '唤回后 alpha 应回到接近 1（500 ms OutExpo）' })
    .toBeGreaterThanOrEqual(0.9)
  await expect
    .poll(async () => (await readSkipOverlay(page))!.hoverMix, { timeout: 2000, message: '指针停在带子上，悬停色混合量应走到 1（500 ms OutQuint）' })
    .toBeGreaterThanOrEqual(0.99)
  expect((await readSkipOverlay(page))!.buttonHovered).toBe(true)
  expect((await readSkipOverlay(page))!.chevronSpacing, '悬停时 chevron 间距 → 5').toBeGreaterThan(4.5)

  // 越过可用期（T1 = 6000，严格小于才可用）：progress 归零 → 按钮容器 300 ms 线性淡出，带子不再接收指针，按键不触发、计数不动。
  await waitTrackTimeAtLeast(page, A_FADE_OUT_BEGIN + 50)
  await expect
    .poll(async () => (await readSkipOverlay(page))!.inSkipPeriod, { timeout: 2000 })
    .toBe(false)
  await expect.poll(async () => (await readSkipOverlay(page))!.buttonAlpha, { timeout: 2000, message: '按钮容器 300 ms 内淡出完' }).toBeLessThanOrEqual(0.001)
  const closed = (await readSkipOverlay(page))!
  expect(closed.buttonState).toBe('hidden')
  expect(closed.barWidth, '剩余时间条阻尼到 0').toBeLessThanOrEqual(0.01)
  await expect(page.getByTestId('skip-band')).toHaveCSS('pointer-events', 'none')
  await page.keyboard.press('Space')
  await page.mouse.click(c.x, c.y)
  await page.waitForTimeout(300)
  expect(await readSkipCount(page), '可用期之外按 Space / 点击都不触发').toBe(0)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 3：太短不出现 -------------------------------------------------------------------------------------------

test('3 太短不出现：夹具 SHORT（S=3000 → gst 1000，T1 = 0 <= 起播 0）不渲染按钮，按 Space 无事发生（对照：夹具 A 出现，见用例 1）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_SHORT)

  expect(await readRunStartTimeMs(page), '起播值手算 min(0, 1000) = 0').toBeCloseTo(0, 6)
  const r = await readSkipOverlay(page)
  expect(r, '组件实例存在（过期的实例什么都不画）').not.toBeNull()
  expect(r!.expired, 'fadeOutBegin 0 <= displayTime 0：官方 `Expire()`').toBe(true)
  expect(r!.startTimeMs).toBe(1000)
  expect(r!.fadeOutBeginTimeMs).toBe(0)
  await expect(page.getByTestId('skip-overlay')).toHaveCount(0)
  await page.keyboard.press('Space')
  await page.waitForTimeout(300)
  expect(await readSkipCount(page)).toBe(0)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 4：点击跳过 ---------------------------------------------------------------------------------------------

test('4 点击跳过：点带子中央 → 计数 1，时钟落到 gst−1000 = 6000，闪白与放大走过，没有打击音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitButtonReady(page)
  await installSkipFrameSampler(page)
  const c = await bandCenter(page)
  const before = await readTrackTimeMs(page)
  expect(before, '点击发生在可用期内（< 6000）').toBeLessThan(A_TARGET)

  await page.mouse.click(c.x, c.y)
  await expect.poll(() => readSkipCount(page), { timeout: 3000, message: '点击应让 __owSkipCount 变 1' }).toBe(1)
  await expectLanding(page, '点击跳过 A', A_TARGET)
  const after = await readTrackTimeMs(page)
  expect(after, '点击之后时钟在落点附近继续走').toBeGreaterThanOrEqual(A_TARGET - LANDING_TOLERANCE_MS)
  expect(after).toBeLessThanOrEqual(A_TARGET + 2500)

  await page.waitForTimeout(700)
  const samples = await readSkipFrameSamples(page)
  const post = samples.filter((s) => s.skipCount >= 1)
  expect(post.length, '跳过之后应采到若干帧').toBeGreaterThan(5)
  expect(Math.max(...post.map((s) => s.flashMix)), '点击闪白：flashMix 从 1 衰减，跳过后的帧里应读到').toBeGreaterThanOrEqual(0.2)
  expect(Math.max(...post.map((s) => s.scale)), '点击放大到 1.2（2000 ms OutQuint；按钮容器 300 ms 后冻结，这一刻约 1.11）').toBeGreaterThanOrEqual(1.05)

  // 落点之后可用期已过：按钮不可用；跳过路径没有判定（落点前没有物件），不产生打击音。
  await expect.poll(async () => (await readSkipOverlay(page))!.inSkipPeriod, { timeout: 2000 }).toBe(false)
  expect(await hitSoundLogLength(page), '跳过不造成打击音（负时间段没有判定；回归护栏）').toBe(0)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 5：键盘跳过，且走按钮路径（裁定 B） ----------------------------------------------------------------------

test('5 键盘跳过：Space → 计数 1、落到 6000；跳过前一刻按钮可见，跳过后 flashMix 与 scale 走过按钮路径（裁定 B）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitButtonReady(page)
  const focus = await describeActiveElement(page)
  // 焦点只记录，不断言：进游玩之后落在哪个元素上是读数（第二段进报告），不是本条用例要判的性质；断言它会把一个与跳过无关的前提写成红灯。
  test.info().annotations.push({ type: 'skip-focus-before-space', description: focus })
  await installSkipFrameSampler(page)
  await page.waitForTimeout(200) // 先采几帧「跳过之前」的读数

  await page.keyboard.press('Space')
  await expect.poll(() => readSkipCount(page), { timeout: 3000, message: 'Space 应让 __owSkipCount 变 1' }).toBe(1)
  await expectLanding(page, '键盘跳过 A', A_TARGET)
  await page.waitForTimeout(700)

  const samples = await readSkipFrameSamples(page)
  const pre = samples.filter((s) => s.skipCount === 0)
  const post = samples.filter((s) => s.skipCount >= 1)
  expect(pre.length, '跳过之前应采到若干帧').toBeGreaterThan(2)
  expect(pre[pre.length - 1]!.buttonState, '跳过前一刻按钮是 visible（键盘走的是按钮路径，不是绕过它）').toBe('visible')
  expect(Math.max(...pre.map((s) => s.flashMix)), '跳过之前没有闪白').toBe(0)
  expect(Math.max(...post.map((s) => s.flashMix)), '键盘触发与点击同一条路径：闪白').toBeGreaterThanOrEqual(0.2)
  expect(Math.max(...post.map((s) => s.scale)), '键盘触发与点击同一条路径：放大到 1.2').toBeGreaterThanOrEqual(1.05)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 6：侧键（CDP 真实输入，S4b 第一段审查追加） --------------------------------------------------------------------
//
// 合成的 `PointerEvent` 只能证明「监听收到事件并调了 preventDefault」，证明不了浏览器真的没有前进导航。这里用 CDP 的 `Input.dispatchMouseEvent`
// （`button: 'forward'` / `'back'`）从浏览器输入管线进来。
//
// 「不拦就会前进」的历史状态用同文档历史造：pushState 两次再 back 一次，此时 `navigation.canGoBack` 与 `canGoForward` 都为真。浏览器若真的响应了侧键，
// 要么 `location.hash` 变、要么 popstate 触发（本仓不用 history，没有别的东西会碰它们）；同文档导航不卸载页面，游玩不会被带走，所以导航只能这样观测。
// 观察监听挂在窗口的冒泡阶段（晚于宿主的捕获监听），读到的 `defaultPrevented` 是宿主处理之后的结果。

interface SideObserve {
  events: { type: string; button: number; defaultPrevented: boolean }[]
  popstate: number
}

interface SideState extends SideObserve {
  hash: string
  canGoBack: boolean | null
  canGoForward: boolean | null
}

async function prepareSideButtonHistory(page: Page): Promise<void> {
  await page.evaluate(async () => {
    history.pushState(null, '', '#side-a')
    history.pushState(null, '', '#side-b')
    await new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true })
      history.back()
    })
    const obs: SideObserve = { events: [], popstate: 0 }
    ;(window as unknown as { __sideObserve: SideObserve }).__sideObserve = obs
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'auxclick', 'click']) {
      window.addEventListener(type, (e) => obs.events.push({ type, button: (e as MouseEvent).button, defaultPrevented: e.defaultPrevented }))
    }
    window.addEventListener('popstate', () => {
      obs.popstate++
    })
  })
}

async function readSideState(page: Page): Promise<SideState> {
  return page.evaluate(() => {
    const w = window as unknown as { __sideObserve: SideObserve; navigation?: { canGoBack: boolean; canGoForward: boolean } }
    return {
      events: w.__sideObserve.events.slice(),
      popstate: w.__sideObserve.popstate,
      hash: location.hash,
      canGoBack: w.navigation?.canGoBack ?? null,
      canGoForward: w.navigation?.canGoForward ?? null,
    }
  })
}

async function dispatchSideButton(page: Page, button: 'back' | 'forward'): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  try {
    const mask = button === 'back' ? 8 : 16
    const base = { x: 120, y: 120, button, clickCount: 1 } as const
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base, buttons: mask })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base, buttons: 0 })
  } finally {
    await cdp.detach()
  }
}

test('6 侧键 mouseforward（CDP 真实输入）：跳过；pointerdown / pointerup / auxclick 都被 preventDefault；浏览器没有前进', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitButtonReady(page)
  await prepareSideButtonHistory(page)
  const before = await readSideState(page)
  expect(before.canGoForward, '造出的历史状态：能前进（不拦的话，侧键 forward 会前进）').toBe(true)
  expect(before.canGoBack).toBe(true)
  expect(before.hash).toBe('#side-a')

  await dispatchSideButton(page, 'forward')
  await page.waitForTimeout(700)
  const after = await readSideState(page)
  test.info().annotations.push({ type: 'side-forward-state', description: JSON.stringify({ before, after }) })

  // 先判导航：浏览器没有响应侧键（拔线：去掉 preventDefault 之后，这几条是第一批红的）。
  expect(after.popstate, '侧键 forward 之后浏览器没有前进：popstate 没触发').toBe(0)
  expect(after.hash, '侧键 forward 之后地址没有变').toBe('#side-a')
  expect(after.canGoForward, '前进的历史还在').toBe(true)
  await expect(page.getByTestId('gameplay'), '页面仍在游玩').toBeVisible()

  // 输入真的从浏览器输入管线到了页面（不是空转）：按下与松开各一次，button 4。
  const downs = after.events.filter((e) => e.type === 'pointerdown' && e.button === 4)
  const ups = after.events.filter((e) => e.type === 'pointerup' && e.button === 4)
  const auxclicks = after.events.filter((e) => e.type === 'auxclick' && e.button === 4)
  expect(downs.length, 'CDP 的 forward 键按下到达页面：pointerdown button 4 一次').toBe(1)
  expect(ups.length, 'pointerup button 4 一次').toBe(1)
  expect(await readSkipCount(page), 'mouseforward 命中 skipCutscene 的第二个槽：跳过一次').toBe(1)
  expect(
    downs.every((e) => e.defaultPrevented) && ups.every((e) => e.defaultPrevented),
    'pointerdown 与 pointerup 都被 preventDefault（防浏览器前进导航）',
  ).toBe(true)
  // auxclick 是否触发由浏览器决定（读数写进 annotation）；触发了就必须被拦。
  expect(
    auxclicks.every((e) => e.defaultPrevented),
    `auxclick（本次触发 ${auxclicks.length} 次）若触发必须被 preventDefault`,
  ).toBe(true)
  await expectLanding(page, '侧键跳过 A', A_TARGET)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('6b 侧键 mouseback（CDP 真实输入）：后退侧键是 Back（官方 GlobalActionContainer.cs:97），不跳过（没绑定 skipCutscene）、暂停游玩；pointerdown / pointerup 都被 preventDefault（防浏览器后退导航）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitButtonReady(page)
  await prepareSideButtonHistory(page)

  await dispatchSideButton(page, 'back')
  await page.waitForTimeout(700)
  const after = await readSideState(page)
  // 浏览器是否响应 back 是读数（headless 下 CDP 注入的侧键可能不触发导航）：只记录，不断言。
  test.info().annotations.push({ type: 'side-back-state', description: JSON.stringify(after) })

  // 与用例 6 同一套读法：downs / ups / auxclicks 分开断言。
  const downs = after.events.filter((e) => e.type === 'pointerdown' && e.button === 3)
  const ups = after.events.filter((e) => e.type === 'pointerup' && e.button === 3)
  const auxclicks = after.events.filter((e) => e.type === 'auxclick' && e.button === 3)
  expect(downs.length, 'CDP 的 back 键按下到达页面：pointerdown button 3 一次').toBe(1)
  expect(ups.length, 'pointerup button 3 一次').toBe(1)
  expect(await readSkipCount(page), '后退侧键没有绑定 skipCutscene：不跳过').toBe(0)
  expect(await readTrackTimeMs(page), '后退侧键之后时钟没被挪到跳过目标').toBeLessThan(A_TARGET - 500)
  expect(
    downs.every((e) => e.defaultPrevented) && ups.every((e) => e.defaultPrevented),
    'pointerdown 与 pointerup 都被 preventDefault（防浏览器后退导航；back 命中返回键，见 Gameplay.svelte 的 onGlobalPointerdown）',
  ).toBe(true)
  expect(
    auxclicks.every((e) => e.defaultPrevented),
    `auxclick（本次触发 ${auxclicks.length} 次）若触发必须被 preventDefault`,
  ).toBe(true)
  // 后退侧键即 Back：游玩中暂停（裁定 f）。
  await expect(page.getByTestId('pause-menu'), '后退侧键暂停游玩：暂停层出现').toBeVisible()
  await expect(page.getByTestId('gameplay')).toBeVisible()
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('6c 中键 pauseGameplay（P2-47，官方 HoldForMenuButton.cs:320-346、PauseOverlay.cs:25-33）：游玩中中键暂停；暂停层上再按中键继续（触发第一个按钮）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitButtonReady(page)
  await expect(page.getByTestId('pause-menu')).toHaveCount(0)

  await page.mouse.click(400, 300, { button: 'middle' })
  await expect(page.getByTestId('pause-menu'), '中键暂停游玩：暂停层出现').toBeVisible()
  expect((await readSkipOverlay(page))!.playState).toBe('paused')

  await page.mouse.click(400, 300, { button: 'middle' })
  await expect(page.getByTestId('pause-menu'), '暂停层上再按中键：继续，暂停层收起').toHaveCount(0)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
  // 拔线：`Gameplay.svelte` 的 `onGlobalPointerdown` 中键分支不调 `handlePauseGameplay` → 第一次中键之后暂停层不出现，红；
  //       `pauseGameplay.ts` 的 `pauseGameplayAction` 暂停层回 null → 第二次中键之后暂停层还在，红。
})

// ---- 用例 7：改键（裁定 G：走真实的 KeybindsPanel） ---------------------------------------------------------------------

test('7 改键：真实设置面板把 skipCutscene 的第一个槽改成 F8 之后，Space 不再跳过、F8 跳过', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await openKeybindsSubPanel(page)
  await page.getByTestId('keybinds-tab-global').click()
  await selectOption(page.getByTestId('keybinds-global-category-select'), 'inGame')
  const slot = page.locator('[data-testid="keybinds-slot"][data-action="skipCutscene"][data-slot-index="0"]')
  await slot.click()
  await page.keyboard.press('F8')
  await expect(slot).toHaveText('F8')
  // 原值 → 新值（32d 修复）：子面板开着时主面板的「关闭」是 inert 的，点不到；先用返回钮收回子面板再关抽屉。
  await closeKeybindsSubPanel(page)
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toHaveCount(0)

  await importSkipFixture(page, FIX_A)
  await startImportedSkipFixture(page)
  await waitButtonReady(page)

  await page.keyboard.press('Space')
  await page.waitForTimeout(400)
  expect(await readSkipCount(page), '默认的 Space 槽已改成 F8：Space 不再触发').toBe(0)
  expect(await readTrackTimeMs(page)).toBeLessThan(A_TARGET - 500)

  await page.keyboard.press('F8')
  await expect.poll(() => readSkipCount(page), { timeout: 3000, message: 'F8 应触发跳过' }).toBe(1)
  await expectLanding(page, '改键后 F8 跳过 A', A_TARGET)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 8：可用期之外不可用，回退后重新出现 ------------------------------------------------------------------------

test('8 过期后不可用：seek 到 6500（T1 之后）Space 无效；seek 回 100 按钮重新出现、Space 有效', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitButtonReady(page)
  const seek = (ms: number): Promise<void> => page.evaluate((t) => (window as unknown as { __owRequestSeek: (t: number) => void }).__owRequestSeek(t), ms)

  await seek(6500)
  await expect.poll(async () => (await readSkipOverlay(page))!.inSkipPeriod, { timeout: 2000, message: '时钟到了 T1 之后，可用期应结束' }).toBe(false)
  await page.keyboard.press('Space')
  await page.waitForTimeout(300)
  expect(await readSkipCount(page), '可用期之外 Space 无效').toBe(0)

  await seek(100)
  await expect.poll(async () => (await readSkipOverlay(page))!.inSkipPeriod, { timeout: 2000, message: '回退到可用期之内，按钮应重新可用' }).toBe(true)
  await expect.poll(async () => (await readSkipOverlay(page))!.buttonAlpha, { timeout: 2000 }).toBeGreaterThanOrEqual(0.99)
  await page.keyboard.press('Space')
  await expect.poll(() => readSkipCount(page), { timeout: 3000, message: '回退之后 Space 应有效' }).toBe(1)
  await expectLanding(page, '回退后跳过 A', A_TARGET)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 9：两段跳 ----------------------------------------------------------------------------------------------

test('9 两段跳：夹具 TWO（起播 −11000、gst 8000）→ 第一次 Space 落到 0，第二次落到 7000', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_TWO)

  expect(await readRunStartTimeMs(page), '起播值手算 min(0, 8000, −11000) = −11000').toBeCloseTo(-11000, 6)
  const r = await readSkipOverlay(page)
  expect(r!.expired).toBe(false)
  expect(r!.startTimeMs, 'gst = 10000 − 2000').toBe(8000)
  expect(r!.fadeOutBeginTimeMs).toBe(7000)
  expect(r!.displayTimeMs).toBeCloseTo(-11000, 6)
  expect(await readTrackTimeMs(page), '起播在负时间里').toBeLessThan(0)

  await page.keyboard.press('Space')
  await expect.poll(() => readSkipCount(page), { timeout: 3000 }).toBe(1)
  await expectLanding(page, '两段跳·第一跳', 0)
  await page.waitForTimeout(300)
  const mid = await readTrackTimeMs(page)
  expect(mid, '第一跳之后在 0 附近').toBeGreaterThanOrEqual(-LANDING_TOLERANCE_MS)
  expect(mid).toBeLessThan(1500)
  expect((await readSkipOverlay(page))!.inSkipPeriod, '落在 0：进度 1 − 11000/18000 > 0，按钮仍可用').toBe(true)

  await page.keyboard.press('Space')
  await expect.poll(() => readSkipCount(page), { timeout: 3000 }).toBe(2)
  await expectLanding(page, '两段跳·第二跳', 7000)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 10：起播为负时仍出现 --------------------------------------------------------------------------------------

test('10 起播为负仍出现：夹具 NEG（S=3000、精灵 −3000）→ displayTime −3000，fadeOutBegin 0 > −3000，按钮出现（对照：同一个 S 无故事板在用例 3 里不出现）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_NEG)

  expect(await readRunStartTimeMs(page), '起播值手算 min(0, 1000, −3000) = −3000').toBeCloseTo(-3000, 6)
  const r = await readSkipOverlay(page)
  expect(r!.expired, 'fadeOutBegin 0 > displayTime −3000：不过期（判据看的是起播值，不是 0）').toBe(false)
  expect(r!.startTimeMs).toBe(1000)
  expect(r!.fadeOutBeginTimeMs).toBe(0)
  expect(r!.displayTimeMs).toBeCloseTo(-3000, 6)
  await expect(page.getByTestId('skip-overlay')).toHaveCount(1)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 11：故事板采样（跳过时停掉正在响的，落点之后不补放） --------------------------------------------------------

test('11 跳过时的故事板采样：正在响的长采样被停，被跳过的不补放，落点之后的照响', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_SAMPLES)

  expect(await readRunStartTimeMs(page), '起播值手算：故事板最早事件 = 采样 −1500').toBeCloseTo(SAMPLE_LONG_AT, 6)
  await expect.poll(() => storyboardCount(page, 'Trigger'), { timeout: 5000, message: '起播时刻（−1500）的长采样应响一次' }).toBe(1)
  await expect.poll(() => storyboardCount(page, 'Playing'), { timeout: 5000, message: '长采样应已解码并开始响（正在响的个数 1）' }).toBe(1)
  expect(await storyboardCount(page, 'Stopped'), '跳过之前没有任何采样被停').toBe(0)
  const before = await readTrackTimeMs(page)
  expect(before, '跳过发生在 5000 之前，那条采样会被跳过').toBeLessThan(SAMPLE_SKIPPED_AT)

  await page.keyboard.press('Space')
  await expect.poll(() => readSkipCount(page), { timeout: 3000 }).toBe(1)
  await expectLanding(page, '故事板采样 A 跳过', A_TARGET)
  expect(await storyboardCount(page, 'Stopped'), '跳过停掉了那一条正在响的长采样').toBe(1)
  expect(await storyboardCount(page, 'Playing'), '跳过之后没有采样在响').toBe(0)

  // 落点之后 300 ms 的那一条照常响（触发计数 2，且接上了总线：连接计数 2）；被跳过的 5000 那一条不补放（等谱面时间走过 7500，计数仍是 2）。
  await expect.poll(() => storyboardCount(page, 'Trigger'), { timeout: 5000, message: '落点后 6300 的采样应响（触发计数 2）' }).toBe(2)
  await expect.poll(() => storyboardCount(page, 'Connect'), { timeout: 5000, message: '落点后的采样应真的接上总线（连接计数 2：长采样 + 落点后的）' }).toBe(2)
  await waitTrackTimeAtLeast(page, 7500)
  expect(await storyboardCount(page, 'Trigger'), '被跳过的 5000 采样不补放（落点游标对齐）').toBe(2)
  expect(await storyboardCount(page, 'Connect')).toBe(2)
  expect(await storyboardCount(page, 'Stopped'), '之后没有再停任何采样（落点后的短采样自己放完）').toBe(1)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('11b 对照：不跳过，同一条长采样一直在响、没有被停', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_SAMPLES)
  await expect.poll(() => storyboardCount(page, 'Playing'), { timeout: 5000 }).toBe(1)
  await waitTrackTimeAtLeast(page, 800)
  expect(await storyboardCount(page, 'Playing'), '不跳过：长采样还在响').toBe(1)
  expect(await storyboardCount(page, 'Stopped'), '不跳过：没有采样被停').toBe(0)
  expect(await readSkipCount(page)).toBe(0)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 12：暂停期间（裁定 A：照官方，键盘可以跳过，指针被暂停菜单挡住） --------------------------------------------------

test('12 暂停期间：点带子被暂停菜单挡住；Space 照官方跳过，时钟落位且仍是暂停（不恢复播放）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitButtonReady(page)
  await page.waitForTimeout(300)

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  const p1 = (await readSkipOverlay(page))!
  expect(p1.playState).toBe('paused')
  await page.waitForTimeout(400)
  const p2 = (await readSkipOverlay(page))!
  expect(p2.clockTimeMs, '暂停中时钟定格').toBe(p1.clockTimeMs)
  const focus = await describeActiveElement(page)
  test.info().annotations.push({ type: 'skip-focus-after-pause', description: focus })

  // 指针路径：带子在暂停菜单（z-index 20）下面，点带子左侧（避开菜单面板）点不到它。
  const c = await bandCenter(page)
  await page.mouse.click(c.left + 100, c.y)
  await page.waitForTimeout(200)
  expect(await readSkipCount(page), '暂停菜单挡住指针：点击不触发').toBe(0)
  await expect(page.getByTestId('pause-menu')).toBeVisible()

  // 键盘路径：官方暂停中键盘可以跳过（`GameplayMenuOverlay.OnPressed` 不吞 `SkipCutscene`）。若焦点让 Space 只点到暂停菜单的按钮，这条会红在计数上，
  // 那是与本仓 `PauseMenu` 有关的偏离，写进报告交 leader 裁定，不改 `PauseMenu.svelte`、不用绕开焦点的触发方式。
  await page.keyboard.press('Space')
  await expect.poll(() => readSkipCount(page), { timeout: 3000, message: '暂停中 Space 应触发跳过（焦点读数见 annotations skip-focus-after-pause）' }).toBe(1)
  const after = (await readSkipOverlay(page))!
  expect(after.playState, '跳过不恢复播放：仍是 paused').toBe('paused')
  expect(Math.abs(after.clockTimeMs! - A_TARGET), '暂停中时钟落位在 6000（AudioClock.seek 的暂停分支写定格位置）').toBeLessThanOrEqual(1)
  await page.waitForTimeout(500)
  const later = (await readSkipOverlay(page))!
  expect(later.clockTimeMs, '落位之后时钟仍然定格').toBe(after.clockTimeMs)
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 14：重开后换新实例 ------------------------------------------------------------------------------------------

test('14 重开：跳过 → 暂停 → 重开，计数归零、按钮是新实例且可用期重新开始，再跳一次照样落到 6000', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitButtonReady(page)
  await page.keyboard.press('Space')
  await expect.poll(() => readSkipCount(page), { timeout: 3000 }).toBe(1)
  await expectLanding(page, '重开前跳过 A', A_TARGET)

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  // 16d：重开经过过渡屏、新建一局（新的主音轨 buffer）：起播捕获由 `trackTime.ts` 在带重开标记的过渡屏出现时代为重置。
  await page.getByTestId('pause-restart').click()
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 15000 })

  await expect
    .poll(async () => {
      const r = await readSkipOverlay(page)
      return r === null ? null : { count: r.skipCount, inSkipPeriod: r.inSkipPeriod, expired: r.expired }
    }, { timeout: 5000, message: '重开后应是新实例：计数 0、可用期重新开始' })
    .toEqual({ count: 0, inSkipPeriod: true, expired: false })
  expect(await readRunStartTimeMs(page)).toBeCloseTo(0, 6)

  await waitButtonReady(page)
  await page.keyboard.press('Space')
  await expect.poll(() => readSkipCount(page), { timeout: 3000 }).toBe(1)
  await expectLanding(page, '重开后跳过 A', A_TARGET)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 15：Shift+Space 不跳过（裁定 F：修饰键精确相等） ----------------------------------------------------------------

test('15 修饰键精确相等：Shift+Space 不跳过（计数 0），松开 Shift 之后单按 Space 跳过', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitButtonReady(page)

  await page.keyboard.press('Shift+Space')
  await page.waitForTimeout(400)
  expect(await readSkipCount(page), 'Shift+Space 多了一个修饰键：不命中绑在 Space 上的 skipCutscene（`KeyCombinationMatchingMode.Modifiers`）').toBe(0)
  expect(await readTrackTimeMs(page), '时钟没被挪动').toBeLessThan(A_TARGET - 500)

  await page.keyboard.press('Space')
  await expect.poll(() => readSkipCount(page), { timeout: 3000, message: '对照：单按 Space 应跳过（证明上面的 0 不是键盘路径整个失效）' }).toBe(1)
  await expectLanding(page, 'Shift+Space 对照 A', A_TARGET)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 16：长按不重复（官方 `SkipOverlay.OnPressed` 的 `e.Repeat` 守卫，`SkipOverlay.cs:206-226`） -------------------------------------------

test('16 长按不重复：按住 Space 的自动重复（keydown.repeat）不再跳过；松开再按才跳第二次', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_TWO)

  // Playwright 对已经按下的键再 `down` 会发 `repeat: true` 的 keydown（浏览器的自动重复）。
  await page.keyboard.down('Space')
  await expect.poll(() => readSkipCount(page), { timeout: 3000, message: '按下 Space：第一次跳过（落到 0）' }).toBe(1)
  await expectLanding(page, '长按·首次按下', 0)
  await page.keyboard.down('Space')
  await page.keyboard.down('Space')
  await page.waitForTimeout(400)
  expect(await readSkipCount(page), '自动重复的 keydown 不触发跳过').toBe(1)
  expect((await readSkipOverlay(page))!.inSkipPeriod, '这一刻按钮仍可用（所以计数不动是 repeat 守卫的作用，不是可用期）').toBe(true)

  await page.keyboard.up('Space')
  await page.keyboard.press('Space')
  await expect.poll(() => readSkipCount(page), { timeout: 3000, message: '松开再按：第二次跳过' }).toBe(2)
  await expectLanding(page, '长按·松开再按', 7000)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 用例 17：剩余时间条的阻尼（官方 `SkipOverlay.cs:192` 的 `DampContinuously`，半衰期 40 ms） -----------------------------------------------

test('17 剩余时间条阻尼：seek 让进度骤降时，条宽不是跳到新进度，而是逐帧衰减靠拢（m6 的判别用例）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitButtonReady(page)
  await installSkipFrameSampler(page)
  await page.waitForTimeout(200)
  // 进度 = 1 − (t − D) / (T1 − D)，D = 0、T1 = 6000：seek 到 5500，进度从约 0.97 骤降到约 0.083。
  await page.evaluate((t) => (window as unknown as { __owRequestSeek: (t: number) => void }).__owRequestSeek(t), 5500)
  await page.waitForTimeout(700)
  const samples = await readSkipFrameSamples(page)

  const i = samples.findIndex((s, k) => k > 0 && s.progress < 0.3 && samples[k - 1]!.progress > 0.6)
  expect(i, '应采到进度骤降的那一帧').toBeGreaterThan(0)
  const first = samples[i]!
  const prev = samples[i - 1]!
  const after = samples.slice(i)
  test.info().annotations.push({
    type: 'skip-damp-readings',
    description: JSON.stringify({
      prev: { t: prev.t, progress: prev.progress, barWidth: prev.barWidth },
      first: { t: first.t, progress: first.progress, barWidth: first.barWidth },
      frameDtMs: first.t - prev.t,
      next5: after.slice(1, 6).map((s) => ({ dt: s.t - first.t, progress: s.progress, barWidth: s.barWidth })),
      last: { progress: after[after.length - 1]!.progress, barWidth: after[after.length - 1]!.barWidth },
    }),
  })
  expect(first.barWidth - first.progress, '骤降那一帧条宽还停在旧进度附近（阻尼：不会一步到位）').toBeGreaterThanOrEqual(0.15)
  // 之后逐帧单调靠拢（不回弹）、并在 700 ms 内贴上进度（半衰期 40 ms，10 个半衰期 ≈ 400 ms）。
  for (let k = 1; k < after.length; k++) {
    expect(after[k]!.barWidth, `第 ${k} 帧条宽不应比上一帧更宽`).toBeLessThanOrEqual(after[k - 1]!.barWidth + 1e-9)
  }
  const last = after[after.length - 1]!
  expect(Math.abs(last.barWidth - last.progress), '700 ms 后条宽贴上进度').toBeLessThanOrEqual(0.02)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
