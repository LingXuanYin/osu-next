// 22f 段 C：难度变换类 mod（MR / RD / DA）的端到端，从真实入口进：首页 → 选歌页 → 导入夹具 → Mods 浮层点芯片 → （定制区改设置）→ 开局，
// 读游玩里真实的物件状态（钩子 `__owGameplayRuleset()` 的 `circleStates`：渲染器读的就是它）。
//
// 契约（票面 `.scratch/rebuild/issues/22f-difficulty-transform-mods.md`「验收条件」3）：
//   · 开 MR 打一局 osu!，游玩中物件的 x 坐标是原谱的镜像（`OsuModMirror.cs:23-42`：水平 x → 512 − x，垂直 y → 384 − y）；
//   · 开 RD 打一局，从排行榜看这一局的回放，物件位置与第一次逐个相同（种子被回放携带，`Seed.Value ??= RNG.Next()` 写进了这一局的 mod 设置）；
//   · 重试换新种子（官方每个 `Player` 在克隆的 mod 上各取一次，`Player.cs:229`），设置里填了种子则重试不变；
//   · DA：选中时定制区自动展开（`ModPanel.cs:79-83`），控件空时显示谱面自己的值，设了值之后局内半径与 preempt 是改后的值，「重置」回到沿用谱面。
// 期望值是本文件自己的公式（从官方出处重写，出处写在用到的地方），不 import 产品里的计算函数。
//
// 拔线（按代码推出，没有另建变异副本；先红后绿由单测层承担）：
//   · `SongSelect.svelte` 的 `handleModsOverlayKey` 把 `customisationCollapsed` 写死成 true ⇒ 种子框里 Backspace 取消全部 mod，键盘用例红；去掉对文本框的 Select 让路 ⇒ Enter 关浮层，同一条红；
//   · `applyModsToHitObjects` 不处理 MR ⇒ MR 两条用例里 x（y）仍是原值，红；
//   · `Gameplay.svelte` 的 `effectiveModSettings` 不写入解析出来的种子（或 `createReplayRecorder` 没收到它）⇒ 回放里种子缺失，`loadBeatmap` 退到回退种子 0，
//     与第一局的随机种子对不上，RD 回放用例红；`requestRestart` 不重抽 `randomSeedRoll` ⇒ 重试用例里位置不变，红。

// 38h：清通知的循环改点 `dismissibleButtons(page)`。进行中的进度卡现在也有关闭钮（点它是取消导入）；原来进行中的卡没有关闭钮，循环从不碰它，改后语义不变（只点已结束与非进度的卡）。
import { selectOption } from './helpers/dropdown'
import { dismissibleButtons } from './helpers/toast38b'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { buildRateFixtureOsz, type CircleFixture } from './helpers/failFixtures'
import { osuToCanvas, stageBox } from './helpers/visibility22h4'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

// 夹具（`buildRateFixtureOsu`）：CS 4、AR 9、OD 0、HP 5，四个圆圈，间距足够大、没有堆叠。
const CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 1000 },
  { x: 400, y: 100, timeMs: 1600 },
  { x: 100, y: 300, timeMs: 2200 },
  { x: 400, y: 300, timeMs: 2800 },
]

interface CircleReading {
  readonly x: number
  readonly y: number
  readonly time: number
  readonly radius: number
  readonly preemptMs: number
}

async function expandCustomisation(page: Page): Promise<void> {
  await page.getByTestId('mod-customisation-header').hover()
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
  await expect(page.getByTestId('mod-customisation-content')).toBeVisible()
}

const control = (page: Page, acronym: string, key: string) => page.getByTestId(`mod-setting-${acronym.toLowerCase()}-${key}`)
const shownValue = (page: Page, acronym: string, key: string) => page.getByTestId(`mod-setting-${acronym.toLowerCase()}-${key}-value`)

interface SettingInput {
  readonly acronym: string
  readonly key: string
  readonly value: number | boolean | string
}

async function applySetting(page: Page, s: SettingInput): Promise<void> {
  const el = control(page, s.acronym, s.key)
  if (typeof s.value === 'boolean') await el.setChecked(s.value)
  else if (typeof s.value === 'string') {
    // 种子框：文本；官方 `CommitOnFocusLost`，失焦提交。下拉：选成员。
    if ((await el.getAttribute('role')) === 'combobox') await selectOption(el, s.value)
    else {
      await el.fill(s.value)
      await el.blur()
    }
  } else await el.fill(String(s.value))
}

async function importFixture(page: Page, name: string): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: buildRateFixtureOsz(CIRCLES, name) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
}

async function startPlay(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
}

/** 首页 → 选歌页 → 导入 → 打开 Mods 点芯片 → 展开定制区改设置 → 关浮层 → 开局 → 等起播。 */
async function startWithSettings(page: Page, name: string, chips: readonly string[], settings: readonly SettingInput[]): Promise<void> {
  await installTrackTimeCapture(page) // 必须在 gotoSongSelect 之前（addInitScript）
  await gotoSongSelect(page)
  await importFixture(page, name)
  await openSongSelectMods(page)
  for (const chip of chips) {
    const el = page.getByTestId(`mod-chip-${chip}`)
    await el.click()
    await expect(el).toHaveClass(/active/)
  }
  if (settings.length > 0) {
    // 先点芯片再展开：选中集合一变定制区就收起（官方 `ModCustomisationPanel.cs:170-173`）。
    await expandCustomisation(page)
    for (const s of settings) await applySetting(page, s)
  }
  await startPlay(page)
}

async function readCircles(page: Page): Promise<CircleReading[]> {
  return page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => { circleStates: readonly CircleReading[] } | null }).__owGameplayRuleset?.()
    if (!rs) throw new Error('没有 __owGameplayRuleset 钩子')
    return rs.circleStates.map((c) => ({ x: c.x, y: c.y, time: c.time, radius: c.radius, preemptMs: c.preemptMs }))
  })
}

/** 在各自的时刻点按（读到的位置，不是夹具的原位置）：RD 的物件不在原位。 */
async function clickAt(page: Page, circles: readonly { x: number; y: number; time: number }[]): Promise<void> {
  const stage = await stageBox(page)
  const targets = circles.map((c) => {
    const p = osuToCanvas(stage, c.x, c.y)
    return { clientX: stage.left + p.x, clientY: stage.top + p.y, timeMs: c.time }
  })
  await page.evaluate(async (scheduled) => {
    const now = (): number => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs()
    const until = (t: number) =>
      new Promise<void>((resolve) => {
        const poll = (): void => {
          if (now() >= t) resolve()
          else requestAnimationFrame(poll)
        }
        poll()
      })
    const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    for (const t of scheduled) {
      await until(t.timeMs)
      const init = { clientX: t.clientX, clientY: t.clientY, button: 0, bubbles: true, cancelable: true }
      stageEl.dispatchEvent(new PointerEvent('pointerdown', init))
      stageEl.dispatchEvent(new PointerEvent('pointerup', init))
    }
  }, targets)
}

const sameAsFixture = (readings: readonly CircleReading[]): boolean => readings.every((c, i) => Math.abs(c.x - CIRCLES[i]!.x) < 1e-3 && Math.abs(c.y - CIRCLES[i]!.y) < 1e-3)
const samePositions = (a: readonly CircleReading[], b: readonly CircleReading[]): boolean => a.length === b.length && a.every((c, i) => c.x === b[i]!.x && c.y === b[i]!.y)

/** 官方 `OsuHitObject.OBJECT_RADIUS = 64`（`OsuHitObject.cs:23`）；`Scale = CalculateScaleFromCircleSize(CS, true)`（`OsuHitObject.cs:182`）= `(1 − 0.7 × (CS − 5) / 5) / 2 × 1.00041`
 *  （`LegacyRulesetExtensions.cs:56-58`，1.00041 是 `broken_gamefield_rounding_allowance`）。 */
const radiusOfCs = (cs: number): number => 64 * (((1 - (0.7 * (cs - 5)) / 5) / 2) * 1.00041)
/** 官方 `TimePreempt = IBeatmapDifficultyInfo.DifficultyRangeInt(AR, PREEMPT_RANGE)`（`OsuHitObject.cs:174`）：`PREEMPT_RANGE = (1800, 1200, 450)`，AR 是 float，
 *  `DifficultyRangeInt` 是 `DifficultyRange` 的结果截断成 int。 */
const preemptOfAr = (ar: number): number => {
  const f = Math.fround(ar)
  return Math.trunc(f > 5 ? 1200 + ((450 - 1200) * (f - 5)) / 5 : f < 5 ? 1200 + ((1800 - 1200) * (5 - f)) / 5 : 1200)
}

test.describe('22f 难度变换类 mod（端到端）', () => {
  test.setTimeout(180_000)

  test('MR 默认水平：局内每个物件的 x 是 512 − 原 x，y 不动', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startWithSettings(page, 'mr-h-22f', ['mr'], [])
    const circles = await readCircles(page)
    expect(circles).toHaveLength(CIRCLES.length)
    circles.forEach((c, i) => {
      expect(c.x, `#${i} x`).toBeCloseTo(512 - CIRCLES[i]!.x, 3)
      expect(c.y, `#${i} y`).toBeCloseTo(CIRCLES[i]!.y, 3)
    })
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('MR 垂直（定制区的下拉选 Vertical）：y 是 384 − 原 y，x 不动', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startWithSettings(page, 'mr-v-22f', ['mr'], [{ acronym: 'MR', key: 'reflection', value: 'vertical' }])
    const circles = await readCircles(page)
    circles.forEach((c, i) => {
      expect(c.x, `#${i} x`).toBeCloseTo(CIRCLES[i]!.x, 3)
      expect(c.y, `#${i} y`).toBeCloseTo(384 - CIRCLES[i]!.y, 3)
    })
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('RD：局内物件被打乱；按读到的位置打完一局后从排行榜看回放，物件位置与第一次逐个相同（种子随回放携带）', async ({ page }) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)
    await startWithSettings(page, 'rd-replay-22f', ['rd'], [])
    const first = await readCircles(page)
    expect(sameAsFixture(first), 'RD 把物件挪离了原位').toBe(false)
    expect(first.map((c) => c.time), '时间不动').toEqual(CIRCLES.map((c) => c.timeMs))

    await clickAt(page, first)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 20000 })
    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })

    for (let i = 0; i < 20 && (await dismissibleButtons(page).count()) > 0; i++) await dismissibleButtons(page).first().click()
    await page.getByTestId('ranking-tab').click()
    await expect(page.getByTestId('score-row')).toHaveCount(1, { timeout: 20000 })
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
    await page.getByTestId('score-row').first().click({ button: 'right' })
    await expect(page.getByTestId('context-menu')).toBeVisible()
    await page.getByTestId('context-menu-item-watch-replay').click()
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
    await waitForGameplayPlaying(page)

    const replayed = await readCircles(page)
    expect(samePositions(replayed, first), `重放的位置要与第一次相同：第一次 ${JSON.stringify(first.map((c) => [c.x, c.y]))}，重放 ${JSON.stringify(replayed.map((c) => [c.x, c.y]))}`).toBe(true)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('RD 重试：种子为空时换新种子（物件位置变）；填了种子时重试不变；填的种子两局相同', async ({ page }) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)

    async function retry(): Promise<CircleReading[]> {
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('pause-menu')).toBeVisible()
      await page.getByTestId('pause-restart').click()
      await expect(page.getByTestId('pause-menu')).toHaveCount(0)
      await waitForGameplayPlaying(page)
      return readCircles(page)
    }

    // 种子为空：每一局（含重试）各自取一个。
    await startWithSettings(page, 'rd-retry-22f', ['rd'], [])
    const a = await readCircles(page)
    const b = await retry()
    expect(samePositions(a, b), '种子为空：重试换了新种子，位置应当变').toBe(false)

    // 回到选歌页，填种子再开：重试不变。
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.getByTestId('pause-quit').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })
    await openSongSelectMods(page)
    await expandCustomisation(page)
    await applySetting(page, { acronym: 'RD', key: 'seed', value: '20261111' })
    await expect(control(page, 'RD', 'seed')).toHaveValue('20261111')
    await startPlay(page)
    const c = await readCircles(page)
    const d = await retry()
    expect(samePositions(c, d), '填了种子：重试不变').toBe(true)
    expect(samePositions(c, a) || samePositions(c, b), '填了种子之后位置与随机种子的两局不同').toBe(false)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('种子框的键盘：字母被挡、Backspace 只删字（不取消全部 mod）、Enter 提交且不关 Mods 浮层', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importFixture(page, 'seedkeys-22f')
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-rd').click()
    await expect(page.getByTestId('mod-chip-rd')).toHaveClass(/active/)
    await expandCustomisation(page)
    const seed = control(page, 'RD', 'seed')
    await seed.click()
    await seed.pressSequentially('12a3')
    await expect(seed, '输入框只收数字').toHaveValue('123')
    // `ModSelectOverlay.cs:601-610`：DeselectAllMods（Backspace）只在定制区收起、搜索框没焦点时触发；展开着、焦点在种子框里时它是删字。
    await seed.press('Backspace')
    await expect(seed).toHaveValue('12')
    await expect(page.getByTestId('mod-chip-rd'), 'Backspace 没把 mod 全取消').toHaveClass(/active/)
    // Enter 是文本框自己的提交（官方 TextBox 先吃掉它）：浮层不关，值写进了设置。
    await seed.press('Enter')
    await expect(page.getByTestId('mods-overlay')).toBeVisible()
    await page.keyboard.press('Escape') // 先收起定制区
    await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'false')
    await expandCustomisation(page)
    await expect(control(page, 'RD', 'seed'), '重新展开后从设置里读到 12（提交过）').toHaveValue('12')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('DA：选中时定制区自动展开；空时显示谱面自己的值；设值后局内半径与 preempt 是改后的值；重置回到沿用谱面；与 HR / EZ 互斥；不计排名', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importFixture(page, 'da-22f')
    await openSongSelectMods(page)

    await page.getByTestId('mod-chip-hr').click()
    await expect(page.getByTestId('mod-chip-hr')).toHaveClass(/active/)
    await page.getByTestId('mod-chip-da').click()
    await expect(page.getByTestId('mod-chip-da')).toHaveClass(/active/)
    await expect(page.getByTestId('mod-chip-hr'), 'DA 与 HR 互斥（`ModDifficultyAdjust.cs:32`）').not.toHaveClass(/active/)
    // `ModDifficultyAdjust.RequiresConfiguration`：不用悬停，定制区已经展开。
    await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
    await expect(page.getByTestId('mod-customisation-section-da')).toBeVisible()

    // 空：显示谱面自己的值（夹具 CS 4、HP 5、OD 0、AR 9），「重置」不可用。
    await expect(shownValue(page, 'DA', 'circle_size')).toHaveText('4')
    await expect(shownValue(page, 'DA', 'approach_rate')).toHaveText('9')
    await expect(shownValue(page, 'DA', 'drain_rate')).toHaveText('5')
    await expect(shownValue(page, 'DA', 'overall_difficulty')).toHaveText('0')
    await expect(page.getByTestId('mod-setting-da-approach_rate-reset')).toBeDisabled()
    // 面板页脚：DA 不计排名（`Mod.cs:117` 基类 false，DA 没有覆写）。
    await expect(page.getByTestId('mod-ranking-status')).toHaveAttribute('data-ranked', 'false')

    // 设值：CS 7、AR 9.3；「重置」可用，点一下回到谱面的值。
    await applySetting(page, { acronym: 'DA', key: 'circle_size', value: 7 })
    await applySetting(page, { acronym: 'DA', key: 'approach_rate', value: 9.3 })
    await expect(shownValue(page, 'DA', 'circle_size')).toHaveText('7')
    await expect(shownValue(page, 'DA', 'approach_rate')).toHaveText('9.3')
    const reset = page.getByTestId('mod-setting-da-approach_rate-reset')
    await expect(reset).toBeEnabled()
    await reset.click()
    await expect(shownValue(page, 'DA', 'approach_rate')).toHaveText('9')
    await expect(reset).toBeDisabled()
    await applySetting(page, { acronym: 'DA', key: 'approach_rate', value: 9.3 })

    await startPlay(page)
    const [first] = await readCircles(page)
    expect(first!.radius, 'CS 7 的半径').toBeCloseTo(radiusOfCs(7), 3)
    expect(first!.preemptMs, 'AR 9.3 的 preempt（截断成整数毫秒）').toBe(preemptOfAr(9.3))
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})
