// 46h：结算页成绩面板下部的统计网格（照官方 `ExpandedPanelMiddleContent.cs:192-229` 的三行）、
// 标题小牌（`StatisticDisplay.cs:48-68`）、最大连击的 PERFECT（`ComboStatistic.cs:33-45`）与游玩日期（`PlayedOnText.cs`）。
//
// 2026-11-10 按票面 brief 改：第一行只有准确率与最大连击（没有「判定次数」、没有 pp 的占位）；PERFECT 的出现条件只有 combo == maxCombo（0 = 0 也出现）；
// 最大连击的满数永远显示（0 = 0 读作「0/0」）；PERFECT 与数值垂直居中；bonus 的标题色同 Perfect 档。
// 期望值从官方规则直接推出：
//   - 各模式的基础判定（`VALID_RESULTS`，`resultsBreakdown.ts`）与满数大于 0 才出现的项（`WITH_MAX`）；
//   - osu 滑条局的数值（大 tick、滑条尾各 `1/1`，全中）沿用 46e 已核过的 `tests/46e-results-structure.spec.ts:209-216`。
// 谱面构造复用 `tests/helpers/results46.ts`（46e，osu）与 `tests/helpers/visibility22h4-fixtures.ts`（catch、mania）；taiko 用 `tests/helpers/results46h.ts` 的 swell 夹具（不按键也不会因血量失败，原因见那里）。
// 46g 没有把构造与打法抽进 helper（它们写在 `tests/46g-results-look.spec.ts:99-245`），这里不复制它们。
//
// 每条用例末尾的「拔线」注释写：在副本里改哪一行、哪条断言会红（副本用 `node tools/local/mut-copy.mjs <槽位>`）。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildOsz, playSliderRound } from './helpers/results46'
import { catchMap, maniaMap } from './helpers/visibility22h4-fixtures'
import { taikoSwellMap } from './helpers/results46h'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

const ROUND_TIMEOUT_MS = 180_000

/** 软断言：同一条用例里的几处断言各自独立报告（第二阶段的拔线一次拔多根，各根瞄准同一用例里不同的断言）。 */
const sx = expect.configure({ soft: true })

/** 从真实入口进结算页：选歌页导入谱面，点第一个难度开局（与 46e 同一条路径）。 */
async function importAndStart(page: Page, name: string, osz: Buffer): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
}

/** 第 `row` 行（0 = 第二行，1 = 第三行）里的判定项，按 DOM 顺序给出 slug（`results-breakdown-row-<slug>` 的 slug）。 */
async function breakdownRowSlugs(page: Page, row: number): Promise<string[]> {
  return page
    .locator('[data-testid="results-breakdown"] > .stat-row')
    .nth(row)
    .locator('[data-testid^="results-breakdown-row-"]')
    .evaluateAll((els) => els.map((el) => (el.getAttribute('data-testid') ?? '').replace('results-breakdown-row-', '')))
}

/**
 * 换局之前重置主音轨捕获（`tests/helpers/trackTime.ts` 的 `__owResetTrackTimeCapture`）。46e:64 与 24c:137 各有同样的一行，没导出，这里照抄一份。
 * 跨局边界不重置，装配时会报「捕获仍认定上一局的 buffer」。
 */
async function resetTrackTimeCapture(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
}

/** 某个 CSS 变量解析成的计算颜色（`rgb(...)`），用来和标题的计算颜色比。 */
function resolvedColour(page: Page, cssVar: string): Promise<string> {
  return page.evaluate((v) => {
    const el = document.createElement('span')
    el.style.color = `var(${v})`
    document.body.appendChild(el)
    const c = getComputedStyle(el).color
    el.remove()
    return c
  }, cssVar)
}

/** 某个元素的计算颜色。 */
function colourOf(page: Page, testId: string, selector: string): Promise<string> {
  return page.getByTestId(testId).locator(selector).evaluate((el) => getComputedStyle(el).color)
}

/** 两个元素竖直中线的差（px，取绝对值）。 */
async function midlineGap(page: Page, a: string, b: string): Promise<number> {
  const boxA = await page.getByTestId(a).boundingBox()
  const boxB = await page.getByTestId(b).boundingBox()
  expect(boxA, `${a} 应可见`).not.toBeNull()
  expect(boxB, `${b} 应可见`).not.toBeNull()
  return Math.abs(boxA!.y + boxA!.height / 2 - (boxB!.y + boxB!.height / 2))
}

/**
 * 在页面里用 rAF 记「最大连击的数值」与「PERFECT」各自第一次不透明度大于 0 的 performance.now()（不经 Playwright 往返，不受它的延迟影响）。
 * 官方 `ComboStatistic.cs:42-43`：标记在这一项淡入后 `ACCURACY_TRANSFORM_DURATION / 2` = 1500 ms 起 `FadeIn(50)`。
 */
async function installPerfectTimingProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: { value: number | null; perfect: number | null } = { value: null, perfect: null }
    ;(window as unknown as { __owPerfectTiming: typeof seen }).__owPerfectTiming = seen
    const opacityOf = (id: string): number => {
      const el = document.querySelector(`[data-testid="${id}"]`)
      return el === null ? 0 : Number(getComputedStyle(el).opacity)
    }
    const tick = (): void => {
      const now = performance.now()
      if (seen.value === null && opacityOf('results-max-combo') > 0) seen.value = now
      if (seen.perfect === null && opacityOf('results-max-combo-perfect') > 0) seen.perfect = now
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

/** 某个元素的计算不透明度（淡入的数值与 PERFECT 都靠它）。 */
function opacityOf(page: Page, testId: string): Promise<string> {
  return page.getByTestId(testId).evaluate((el) => getComputedStyle(el).opacity)
}

/**
 * 一个模式的判定行规则：第二行是基础判定（按 DOM 顺序，全部列出，哪怕计数为 0），第三行只能出自 `thirdAllowed`（满数大于 0 才出现），
 * `absent` 是本模式不列出的项，它们的行不能出现。
 */
async function expectRulesetRows(
  page: Page,
  rules: { second: readonly string[]; thirdAllowed: readonly string[]; absent: readonly string[] },
): Promise<void> {
  sx(await breakdownRowSlugs(page, 0), '第二行：不高于 Perfect 的基础判定，顺序与官方 GetStatisticsForDisplay 一致').toEqual(rules.second)
  for (const slug of await breakdownRowSlugs(page, 1)) {
    sx(rules.thirdAllowed, `第三行出现了本模式不该有的项：${slug}`).toContain(slug)
  }
  for (const slug of rules.absent) {
    await sx(page.getByTestId(`results-breakdown-row-${slug}`), `${slug} 不属于本模式，不应出现`).toHaveCount(0)
  }
}

test('osu（滑条一局，全中）：三行的项目、顺序、标题与数值', async ({ page }) => {
  test.setTimeout(ROUND_TIMEOUT_MS)
  const errors = collectPageErrors(page)
  await importAndStart(page, '46h-osu.osz', buildOsz(946301))
  await playSliderRound(page, 'hold')

  // 第一行：准确率、最大连击两项（官方第一行还有 pp，本站不做 pp，那一格不放任何替代项：没有「判定次数」，也没有占位）。
  const firstRow = page.locator('[data-testid="results-stats"] > .stat-row').first()
  await sx(firstRow.locator('.stat-header')).toHaveText(['准确率', '最大连击'])
  await sx(firstRow.locator('.stat'), '第一行只有两项，pp 的格不放任何东西').toHaveCount(2)
  await sx(page.getByTestId('results-judged'), '「判定次数」一项已删').toHaveCount(0)
  await sx(page.getByTestId('results-stats'), '没有 pp 的占位').not.toContainText(/pp/i)
  // 判定明细面板、进度条、百分比、「判定明细」标题都没有了（官方成绩面板与点开后的统计页都没有逐判定的进度条或占比）；计数仍由 `results-breakdown-count-*` 读到。
  await sx(page.locator('[data-testid^="results-breakdown-percent-"]'), '没有百分比').toHaveCount(0)
  await sx(page.locator('[class*="breakdown-bar"]'), '没有进度条').toHaveCount(0)
  await sx(page.getByRole('heading', { name: '判定明细' }), '没有「判定明细」标题').toHaveCount(0)
  await sx(page.getByTestId('results-breakdown-count-great'), '判定计数仍可由既有 testid 读到').toHaveText(/^\d+$/)
  await sx(page.getByTestId('results-accuracy')).toHaveText(/^\d{1,3}\.\d{2}%$/)
  // 最大连击写成「连击/满数」（官方 `ComboStatistic` 走 `CounterStatistic`，`CounterStatistic.cs:64` 的 `/{maxCount}` 不留空格）。
  await sx(page.getByTestId('results-max-combo')).toHaveText(/^\d+\/\d+$/)

  // 第二、三行：osu 的基础判定；第三行的滑条大 tick、滑条尾带满数（各 1 个，全中）。
  await expectRulesetRows(page, {
    second: ['great', 'ok', 'meh', 'miss'],
    thirdAllowed: ['large-tick-hit', 'slider-tail-hit'],
    absent: ['perfect', 'good', 'small-tick-hit', 'large-bonus', 'small-bonus'],
  })
  sx(await breakdownRowSlugs(page, 1), '第三行：滑条大 tick 与滑条尾（满数各为 1）').toEqual(['large-tick-hit', 'slider-tail-hit'])
  await sx(page.getByTestId('results-breakdown-count-slider-tail-hit')).toHaveText('1/1')
  await sx(page.getByTestId('results-breakdown-count-large-tick-hit')).toHaveText('1/1')

  // 标题：判定结果用短标签（大写）；滑条项用官方显示名（`OsuRuleset` 的覆写，大写显示）。
  await sx(page.getByTestId('results-breakdown-row-great').locator('.stat-header')).toHaveText('GREAT')
  await sx(page.getByTestId('results-breakdown-row-large-tick-hit').locator('.stat-header')).toHaveText('SLIDER TICK')
  await sx(page.getByTestId('results-breakdown-row-slider-tail-hit').locator('.stat-header')).toHaveText('SLIDER END')

  // 判定标题色（官方 `OsuColour.ForHitResult`，`OsuColour.cs:114-145`）：tick 与滑条尾同 Great 档。
  const greatColour = await resolvedColour(page, '--judgement-great')
  sx(await colourOf(page, 'results-breakdown-row-great', '.stat-header'), 'Great 标题色走 --judgement-great').toBe(greatColour)
  sx(await colourOf(page, 'results-breakdown-row-large-tick-hit', '.stat-header'), '滑条 tick 标题色同 Great').toBe(greatColour)
  sx(await colourOf(page, 'results-breakdown-row-slider-tail-hit', '.stat-header'), '滑条尾标题色同 Great').toBe(greatColour)

  // 全中：连击等于本局可达的最大连击，PERFECT 标记淡入（2150 ms 起、50 ms 淡入）。
  await sx(page.getByTestId('results-max-combo-perfect')).toHaveText('PERFECT')
  await sx.poll(() => opacityOf(page, 'results-max-combo-perfect'), { timeout: 15_000 }).toBe('1')
  // PERFECT 与数值垂直居中（官方两者都是 `CentreLeft`，`ComboStatistic.cs:56-61`）：两者的中线差在 1 px 内。
  sx(await midlineGap(page, 'results-max-combo', 'results-max-combo-perfect'), 'PERFECT 与数值的中线差').toBeLessThanOrEqual(1)

  sx(errors, '页面报错').toEqual([])
  // 拔线：`src/screens/results/statisticGrid.ts` 的 `splitStatisticRows` 里 `<=` 改成 `>`（Great 等基础判定落到第三行）：第二行断言红。
  //       `src/screens/resultsBreakdown.ts` 的 osu 显示名覆写 `SliderTailHit` 的 'slider end' 改成 'slider tail'：滑条尾的标题断言红。
  //       `src/screens/Results.svelte` 的 `results-breakdown` 容器里加回 `<h2>判定明细</h2>`：「没有判定明细标题」断言红。
  //       `src/screens/Results.svelte` 第一行加回一个 `<StatisticDisplay header="判定次数" … valueTestId="results-judged" />`：第一行的标题、项数与 `results-judged` 三条断言红。
  //       `src/screens/resultsBreakdown.ts` 的 `GREAT_TIER_STATISTICS` 去掉 `HitResult.SliderTailHit`（滑条尾回到次要文字色）：滑条尾标题色断言红。
  //       `src/screens/results/StatisticDisplay.svelte` 里 PERFECT 与数值同行的容器 `align-items: center` 改回 `flex-end`（PERFECT 底对齐）：中线差断言红。
})

test('osu（滑条一局，不按键）：PERFECT 标记不出现，标题小牌的计算样式', async ({ page }) => {
  test.setTimeout(ROUND_TIMEOUT_MS)
  const errors = collectPageErrors(page)
  await importAndStart(page, '46h-osu-none.osz', buildOsz(946302))
  await playSliderRound(page, 'none')

  // 连击不等于可达连击：PERFECT 不出现（`statisticGrid.ts:44-48`）。
  await sx(page.getByTestId('results-max-combo-perfect'), '连击不等于可达连击：PERFECT 不出现').toHaveCount(0)

  // 46c：结算页在屏幕层、工具栏显示，长度是官方单位 × u（u = min(W/1024, (H − 40·s1)/768)）。
  const vp = page.viewportSize()!
  const s1 = Math.min(vp.width / 1024, vp.height / 768)
  const u = Math.min(vp.width / 1024, (vp.height - 40 * s1) / 768)

  // 标题小牌的计算样式（`StatisticDisplay.cs:48-68`：高 12、圆角、底色走令牌、12 SemiBold、居中）。
  const header = page.locator('[data-testid="results-stats"] > .stat-row').first().locator('.stat-header').first()
  const style = await header.evaluate((el) => {
    const cs = getComputedStyle(el)
    return { height: cs.height, fontSize: cs.fontSize, fontWeight: cs.fontWeight, background: cs.backgroundColor, textAlign: cs.textAlign, radius: cs.borderTopLeftRadius }
  })
  sx(Number.parseFloat(style.height), '标题小牌高 12').toBeCloseTo(12 * u, 1)
  sx(Number.parseFloat(style.fontSize), '标题小牌字号 12').toBeCloseTo(12 * u, 1)
  sx(style.fontWeight, '标题小牌 SemiBold（令牌 --font-weight-semibold = 600）').toBe('600')
  sx(style.textAlign, '标题居中').toBe('center')
  sx(style.background, '底色不是透明（走令牌 --stat-title-bg）').not.toBe('rgba(0, 0, 0, 0)')
  sx(Number.parseFloat(style.radius), '标题小牌是全圆角（半径不小于高的一半）').toBeGreaterThanOrEqual(6 * u)

  // 数值字号 20、字距 −2；满数字号 12、字距 −2（`StatisticCounter.cs:21-22`、`CounterStatistic.cs:62-63`）。
  const valueStyle = await page.getByTestId('results-max-combo').evaluate((el) => {
    const cs = getComputedStyle(el)
    const max = el.querySelector('.stat-max')
    const mcs = max === null ? null : getComputedStyle(max)
    // 121（C-02）：字距 −2 落在数字格上（格 = 1.08ch，两侧外边距合计 0.08ch − 2 单位），不再是整段的 `letter-spacing`。格的布局宽就是 1ch（参考字符 `0` 的前进宽）。
    const spacingOf = (cell: Element | null | undefined): number => {
      if (!cell) return Number.NaN
      const c = getComputedStyle(cell)
      const ch = cell.getBoundingClientRect().width
      return Number.parseFloat(c.marginLeft) + Number.parseFloat(c.marginRight) - 0.08 * ch
    }
    return {
      size: cs.fontSize,
      spacing: String(spacingOf(el.querySelector(':scope > .fixed-width .fw-cell'))),
      maxSize: mcs?.fontSize ?? null,
      maxSpacing: String(spacingOf(max?.querySelector('.fw-cell'))),
      maxText: max?.textContent ?? null,
    }
  })
  sx(Number.parseFloat(valueStyle.size), '数值字号 20').toBeCloseTo(20 * u, 1)
  sx(Number.parseFloat(valueStyle.spacing), '数值字距 −2').toBeCloseTo(-2 * u, 1)
  sx(Number.parseFloat(valueStyle.maxSize ?? 'NaN'), '满数字号 12').toBeCloseTo(12 * u, 1)
  sx(Number.parseFloat(valueStyle.maxSpacing ?? 'NaN'), '满数字距 −2').toBeCloseTo(-2 * u, 1)
  sx(valueStyle.maxText, '满数写成「/N」，斜杠与数字之间没有空格').toMatch(/^\/\d+$/)

  // 数值只淡入、文本从第一帧起就是终值：未播时间线（不按键也播，但 `playTimeline` 为真）的数值不透明度终态为 1。
  await sx.poll(() => opacityOf(page, 'results-accuracy'), { timeout: 15_000 }).toBe('1')

  sx(errors, '页面报错').toEqual([])
  // 拔线：`src/screens/results/StatisticDisplay.svelte` 的 `.stat-header` 的 `height: 12px` 改成 `14px`：标题小牌高度断言红。
  //       同一处 `border-radius: 999px` 改成 `2px`：全圆角断言红。`.stat-value` 的 `font-size: 20px` 改成 `18px`、数字格外边距里的 `−1` 单位改成 `0`：数值字号、字距断言红；
  //       `.stat-max` 的 `font-size: 12px` 改成 `10px`：满数字号断言红。
  //       `src/screens/results/statisticGrid.ts` 的 `perfectMarkOpacityAt` 里 `if (!perfect) return 0` 去掉：PERFECT 恒显示，本用例 toHaveCount(0) 红。
})

test('taiko（不按键，谱面只有 swell，见 results46h.ts）：第二行只有 Great、Ok、Miss，第三行只出自两种 bonus；可达连击 0 = 最大连击 0：读作「0/0」且亮 PERFECT', async ({ page }) => {
  test.setTimeout(ROUND_TIMEOUT_MS)
  const errors = collectPageErrors(page)
  await installPerfectTimingProbe(page)
  await importAndStart(page, '46h-taiko.osz', taikoSwellMap(946303).osz)
  await sx(page.getByTestId('results')).toBeVisible({ timeout: 90_000 })

  // 0 = 0：摇铃的判定是 LargeBonus，不影响连击，可达连击为 0、最大连击也为 0。满数一栏照官方显示（`CounterStatistic.cs:56-65` 只在满数为空时才省略），
  // 出现条件只有 `combo == maxCombo`（`ComboStatistic.cs:33`），所以同时亮 PERFECT。
  await sx(page.getByTestId('results-max-combo'), '可达连击为 0 时满数一栏照样显示').toHaveText('0/0')
  await sx(page.getByTestId('results-max-combo')).toHaveAttribute('data-count', '0')
  await sx(page.getByTestId('results-max-combo')).toHaveAttribute('data-max', '0')
  await sx(page.getByTestId('results-max-combo-perfect'), '0 = 0 也亮 PERFECT').toHaveText('PERFECT')
  await sx.poll(() => opacityOf(page, 'results-max-combo-perfect'), { timeout: 15_000 }).toBe('1')
  sx(await midlineGap(page, 'results-max-combo', 'results-max-combo-perfect'), 'PERFECT 与数值的中线差').toBeLessThanOrEqual(1)

  // 时刻：PERFECT 在这一项（数值）开始淡入之后 1500 ms 起淡入（`ComboStatistic.cs:42-43`）。rAF 约 32 fps，留余量。
  const seen = await page.evaluate(() => (window as unknown as { __owPerfectTiming: { value: number | null; perfect: number | null } }).__owPerfectTiming)
  sx(seen.value, '探针应当记到数值开始淡入').not.toBeNull()
  sx(seen.perfect, '探针应当记到 PERFECT 开始淡入').not.toBeNull()
  const gapMs = seen.perfect! - seen.value!
  sx(gapMs, `PERFECT 比数值晚 ${gapMs.toFixed(0)} ms 开始淡入，应当约 1500 ms`).toBeGreaterThanOrEqual(1400)
  sx(gapMs, `PERFECT 比数值晚 ${gapMs.toFixed(0)} ms 开始淡入，应当约 1500 ms`).toBeLessThanOrEqual(1650)

  // 判定标题色：bonus 同 Perfect 档（`OsuColour.ForHitResult` 的 default 一支）。
  await sx(page.getByTestId('results-breakdown-row-large-bonus')).toBeVisible()
  sx(await colourOf(page, 'results-breakdown-row-large-bonus', '.stat-header'), 'bonus 标题色同 Perfect 档').toBe(await resolvedColour(page, '--judgement-perfect'))
  sx(await colourOf(page, 'results-breakdown-row-great', '.stat-header'), 'Great 标题色走 --judgement-great').toBe(await resolvedColour(page, '--judgement-great'))

  await expectRulesetRows(page, {
    second: ['great', 'ok', 'miss'],
    thirdAllowed: ['small-bonus', 'large-bonus'],
    absent: ['perfect', 'good', 'meh', 'large-tick-hit', 'small-tick-hit', 'slider-tail-hit'],
  })
  await sx(page.getByTestId('results-breakdown-row-miss').locator('.stat-header')).toHaveText('MISS')

  sx(errors, '页面报错').toEqual([])
  // 拔线：`src/screens/resultsBreakdown.ts` 的 taiko 的 `VALID_RESULTS` 去掉 `HitResult.Ok`：第二行少 OK，本用例第二行断言红。
  //       `src/screens/results/statisticGrid.ts` 的 `isComboPerfect` 里加回守卫 `max > 0 &&`：0 = 0 不亮 PERFECT，本用例的 PERFECT 断言红。
  //       同文件 `comboMaxCount` 改成 `max > 0 ? max : undefined`（可达连击为 0 时没有满数）：「0/0」断言红。
  //       `src/screens/results/statisticGrid.ts` 的 `PERFECT_MARK_DELAY` 改成 `ACCURACY_TRANSFORM_DURATION`（3000 ms）：1400–1650 ms 的区间断言红。
  //       `src/screens/resultsBreakdown.ts` 的 `PERFECT_TIER_STATISTICS` 去掉 `HitResult.LargeBonus`：bonus 标题色断言红。
})

test('catch（不按键，判定记为 Miss）：第二行只有 Great、Miss，第三行只有果实与香蕉', async ({ page }) => {
  test.setTimeout(ROUND_TIMEOUT_MS)
  const errors = collectPageErrors(page)
  await importAndStart(page, '46h-catch.osz', catchMap(946304).osz)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 90_000 })

  await expectRulesetRows(page, {
    second: ['great', 'miss'],
    thirdAllowed: ['large-tick-hit', 'small-tick-hit', 'large-bonus'],
    absent: ['perfect', 'good', 'ok', 'meh', 'slider-tail-hit', 'small-bonus'],
  })
  // catch 的香蕉在 `CatchRuleset.cs:199-214` 覆写为 Banana，大 tick 为 Large droplet，小 tick 为 Small droplet（显示名按原文大写）。
  for (const [slug, header] of [
    ['large-tick-hit', 'LARGE DROPLET'],
    ['small-tick-hit', 'SMALL DROPLET'],
  ] as const) {
    const row = page.getByTestId(`results-breakdown-row-${slug}`)
    if ((await row.count()) > 0) await expect(row.locator('.stat-header')).toHaveText(header)
  }

  expect(errors, '页面报错').toEqual([])
  // 拔线：`src/screens/resultsBreakdown.ts` 的 catch 的 `VALID_RESULTS` 加上 `HitResult.Ok`：第二行多 OK，本用例第二行断言红。
})

test('mania（不按键，判定记为 Miss）：第二行六档基础判定，第三行为空', async ({ page }) => {
  test.setTimeout(ROUND_TIMEOUT_MS)
  const errors = collectPageErrors(page)
  await importAndStart(page, '46h-mania.osz', maniaMap(946305).osz)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 90_000 })

  // Perfect 也在第二行（它本身不高于 Perfect），第三行不出现任何项（mania 没有 tick、没有 bonus）。
  await expectRulesetRows(page, {
    second: ['perfect', 'great', 'good', 'ok', 'meh', 'miss'],
    thirdAllowed: [],
    absent: ['large-tick-hit', 'small-tick-hit', 'slider-tail-hit', 'large-bonus', 'small-bonus'],
  })
  await expect(page.getByTestId('results-breakdown-row-perfect').locator('.stat-header')).toHaveText('PERFECT')

  expect(errors, '页面报错').toEqual([])
  // 拔线：`src/screens/results/statisticGrid.ts:21` 的 `<=` 改成 `<`：Perfect 落到第三行，第二行断言红。
})

test('实况局的游玩日期：结算页「游玩于」与排行榜那条记录悬停提示的时间是同一分钟', async ({ page }) => {
  test.setTimeout(ROUND_TIMEOUT_MS)
  const errors = collectPageErrors(page)
  await importAndStart(page, '46h-date.osz', buildOsz(946306))
  await playSliderRound(page, 'hold')

  // 结算页：「游玩于」接 `formatAbsoluteDateTime`（`scoreTimeLabel.ts:63`，24 小时制）。
  const played = (await page.getByTestId('results-played-on').textContent()) ?? ''
  expect(played, '实况局应显示「游玩于 …」').toMatch(/^游玩于 \d{4}年\d{1,2}月\d{1,2}日 \d{2}:\d{2}$/)
  const playedDate = played.replace('游玩于 ', '')

  // 回到选歌页：排行榜那条记录的悬停提示是 `${formatAbsoluteDateTime(record.playedAt)} · 点击查看这条成绩的详情`（`LeaderboardPanel.svelte:389`）。
  await page.getByTestId('results-back').click()
  // 「详情」是默认标签，排行榜的成绩行要先切过去（与 tests/local-scores.spec.ts:145 同写法）。
  await page.getByTestId('ranking-tab').click()
  const row = page.getByTestId('score-row').first()
  await expect(row).toBeVisible({ timeout: 20_000 })
  const hover = (await row.getAttribute('title')) ?? ''
  expect(hover.split(' · ')[0], '结算页的日期与排行榜记录的日期应当是同一个值（同一分钟）').toBe(playedDate)

  expect(errors, '页面报错').toEqual([])
  // 拔线：`src/App.svelte` 的 `saveScore` 里 `now: () => playedAt` 改成 `now: () => Date.now() + 120000`：两边日期差 2 分钟，本用例红。
  //       `src/App.svelte` 的挂载处 `playedAt={screen.playedAt}` 去掉：结算页不显示日期，本用例第一条断言红。
})

test('实况局的游玩日期在结算页点「回放」后不变：看完回到结算页，「游玩于」与第一次相同', async ({ page }) => {
  test.setTimeout(ROUND_TIMEOUT_MS)
  const errors = collectPageErrors(page)
  await importAndStart(page, '46h-replay-date.osz', buildOsz(946308))
  await playSliderRound(page, 'hold')

  const first = (await page.getByTestId('results-played-on').textContent()) ?? ''
  expect(first, '实况局应显示「游玩于 …」').toMatch(/^游玩于 /)

  // 点「回放」：重放本局刚录下的回放。看回放的结算页显示的是 `lastPlay` 里记的实况时刻，不是重放的现在。
  await resetTrackTimeCapture(page)
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('results')).toHaveCount(0)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results-played-on'), '看回放的结算页应显示同一个游玩日期').toHaveText(first)

  expect(errors, '页面报错').toEqual([])
  // 拔线：`src/App.svelte` 的 `handleFinish` 里 `if (lastPlay !== null && lastPlay.kind === 'live') lastPlay.playedAt = playedAt` 去掉：看回放的结算页没有「游玩于」这一行，本用例第二条断言红。
})

test('排行榜点开已存的成绩、看完进结算页：「游玩于」与第一次的结算页相同（取那条记录的日期）', async ({ page }) => {
  test.setTimeout(ROUND_TIMEOUT_MS)
  const errors = collectPageErrors(page)
  await importAndStart(page, '46h-lb-replay-date.osz', buildOsz(946309))
  await playSliderRound(page, 'hold')

  const first = (await page.getByTestId('results-played-on').textContent()) ?? ''
  expect(first, '实况局应显示「游玩于 …」').toMatch(/^游玩于 /)

  // 回选歌页，从排行榜点开这条成绩：「游玩于」取的是那条记录的 `playedAt`（`SongSelect.svelte` 的 `handleOpenScore` 经 `onOpenScore` 带给 `App.svelte`）。
  await page.getByTestId('results-back').click()
  // 「详情」是默认标签，排行榜的成绩行要先切过去（与 tests/local-scores.spec.ts:145 同写法）。
  await page.getByTestId('ranking-tab').click()
  const row = page.getByTestId('score-row').first()
  await expect(row).toBeVisible({ timeout: 20_000 })
  await resetTrackTimeCapture(page)
  await row.click()
  // 30 号票：点卡片先进成绩详情页（日期取那条记录的 `playedAt`）；再从详情页的「回放」进回放，放完的结算页是同一个日期。
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results-played-on'), '成绩详情页应显示那条记录的游玩日期').toHaveText(first)
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results-played-on'), '从排行榜重看的结算页应显示那条记录的游玩日期').toHaveText(first)

  expect(errors, '页面报错').toEqual([])
  // 拔线：`src/App.svelte` 的 `handleOpenScore` 里 `playedAt: record.playedAt,` 去掉（副本里 esbuild 不查类型，照常构建）：成绩详情页没有「游玩于」这一行，本用例第一条日期断言红。
})

test('1280×720：三行统计与游玩日期的下缘都在底栏上缘之上，结算页不滚动', async ({ page }) => {
  test.setTimeout(ROUND_TIMEOUT_MS)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await importAndStart(page, '46h-720.osz', buildOsz(946307))
  await playSliderRound(page, 'hold')

  const bar = await page.getByTestId('results-bottom-bar').boundingBox()
  const stats = await page.getByTestId('results-stats').boundingBox()
  const played = await page.getByTestId('results-played-on').boundingBox()
  sx(bar, '底栏应可见').not.toBeNull()
  sx(stats, '统计网格应可见').not.toBeNull()
  sx(played, '游玩日期应可见').not.toBeNull()
  sx(stats!.y + stats!.height, '三行统计的下缘应在底栏上缘之上').toBeLessThanOrEqual(bar!.y)
  sx(played!.y + played!.height, '游玩日期的下缘应在底栏上缘之上').toBeLessThanOrEqual(bar!.y)

  // 上面的下缘是未滚动时的位置（进结算页时 scrollTop 为 0）。卡片之后的统计区（判定分布、热力图）本来就要滚动，这里不断言整页不滚。
  const scrollTop = await page.getByTestId('results-scroll').evaluate((el) => el.scrollTop)
  sx(scrollTop, '进结算页时未滚动').toBe(0)

  sx(errors, '页面报错').toEqual([])
  // 拔线：`src/screens/Results.svelte` 的 `.stat-grid` 的 `margin: 20px auto 0.5rem` 改成 `margin: 200px auto 0.5rem`：统计下缘越过底栏，本用例红。
  //       同理把 `.played-on` 的 `margin: 0.5rem 0 0` 改成 `margin: 400px 0 0`：日期的下缘越过底栏，本用例红。
})
