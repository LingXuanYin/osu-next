// 16c 号票 S4b：跳过前奏（官方 `SkipOverlay`）的端到端。规则表与官方出处见 `.scratch/rebuild/lane-reports-2026-10-01/16c-evidence/S4-phase1-design.md`，
// 裁定 A–H 见票面 `.scratch/rebuild/issues/16c-gameplay-start-time.md`「S4 第一阶段设计审查」（与设计报告冲突时以裁定为准）。
// 夹具与读数在 `tests/helpers/skipIntroFixtures.ts`；本文件不 import 任何产品模块，期望值在这里手算。
//
// ## 夹具的手算（osu! 模式，AR 9 → preempt 600 < 2000，所以 `gst = S − max(2000, 600) = S − 2000`；起播值 D = min(0, gst, 故事板最早事件)；首跳落点 T1 = gst − 1000；可用期 [D, T1)）
//
// 本文件只用夹具 A（S = 9000、无故事板事件）：gst 7000，D 0，T1 6000，可用期 6 s，落点 6000。
//
// 按钮的 `startTimeMs` 是 gst（官方构造参数 `DrawableRuleset.GameplayStartTime`），`displayTimeMs` 是起播值 D；两者不是同一个数（brief 写成同一个会让每个实例一创建就过期）。
// 每个用例同时断言 `__owGameplayStartTimeMs`（产品传给 `clock.play` 的 D）与读数里的 `startTimeMs`，回填时两路都对得上手算值。
//
// ## 落点的读法
//
// `readLandingMs`：从主音轨最近一次 `start(when, offset)` 的捕获还原（不经过产品里任何落点变量），容差见 `LANDING_TOLERANCE_MS`。读数写进 annotations（`skip-landing`）。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import {
  LANDING_TOLERANCE_MS,
  installSkipFrameSampler,
  readLandingMs,
  readSkipCount,
  readSkipFrameSamples,
  readSkipOverlay,
  readTrackTimeMs,
  startSkipGameplay,
  type SkipFixtureSpec,
} from './helpers/skipIntroFixtures'

test.setTimeout(60000)

const FIX_A: SkipFixtureSpec = { name: 'A', setId: 1_610_001, firstObjectMs: 9000 }
const A_TARGET = 6000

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

const hitSoundLogLength = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __owHitSoundLog?: unknown[] }).__owHitSoundLog?.length ?? -1)

// ---- 用例 4：点击跳过 ---------------------------------------------------------------------------------------------

test('4 点击跳过：点带子中央 → 计数 1，时钟落到 gst−1000 = 6000，闪白与放大走过，没有打击音', { tag: '@gpu' }, async ({ page }) => {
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
