// 22i-2b：mod 设置的端到端。全部从真实入口走：首页 → 选歌页 → 导入夹具 → 打开 Mods 点芯片 → 展开定制区改设置 → 开局，
// 读游玩里的实际消费值（钩子 `__owGameplayRuleset()`、`__owVisibility()`），或读选歌页上的界面状态。
//
// 契约（票面 `.scratch/rebuild/issues/22i-mod-settings-model.md`）：
//   · 验收 3：改成非默认值开局，局内的实际消费值等于改后的值（DT 速率 1.2）；
//   · 验收 4：回放带着当时的值。回到选歌页把同一个设置改掉，再从排行榜看回放，消费值仍是当时的值；
//   · D175：DT 速率改成非默认 → 浮层页脚与页脚徽标变 Unranked，改回默认 → Ranked；
//   · D128：选歌页 Ctrl+↑ / Ctrl+↓ 的速度热键；
//   · D210（22h 留下的验证）：FL 的 `size_multiplier`、`combo_based_size`，osu! FL 的 `follow_delay`，osu! HD 的 `only_fade_approach_circles` 各一条非默认值；
//     mania Cover 的 `coverage` 0.2 与 0.8（0.8 那条同时把方向改成 Against scroll）。
// 期望值都用本文件自己的公式（从官方出处重写，出处写在用到的地方），不 import 产品里的计算函数；几何换算借 `helpers/visibility22h4.ts`（同样是测试自己的公式）。
//
// 定制区的 testid（`src/screens/ModCustomisationPanel.svelte`）：
//   `mod-customisation`（`data-expanded`）、`mod-customisation-header`（不可用时 `aria-disabled="true"`）、`mod-customisation-content`、
//   `mod-customisation-section-<缩写小写>`、`mod-setting-<缩写小写>-<设置键>`（控件本身）、`mod-setting-<缩写小写>-<设置键>-value`（数值文字）。

// 38h：清通知的循环改点 `dismissibleButtons(page)`。进行中的进度卡现在也有关闭钮（点它是取消导入）；原来进行中的卡没有关闭钮，循环从不碰它，改后语义不变（只点已结束与非进度的卡）。
import { selectOption } from './helpers/dropdown'
import { dismissibleButtons } from './helpers/toast38b'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { openSongSelectMods, closeSongSelectMods, expandCustomisation } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { disableBreakLighten, pauseOnce } from './helpers/catch19f-page'
import { buildRateFixtureOsz, type CircleFixture } from './helpers/failFixtures'
import {
  DENSE,
  OSU,
  denseTimes,
  findObject,
  maniaMap,
  osuDenseMap,
  osuFollowMap,
  osuMap,
  osuPreemptMs,
  osuToCanvas,
  playfieldScale,
  readAt,
  stageBox,
  stepThrough,
  type Step,
} from './helpers/visibility22h4'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

// ───────────────────────────────────────────────────────────────────────────────────────────
// 页面操作
// ───────────────────────────────────────────────────────────────────────────────────────────

interface SettingInput {
  readonly acronym: string
  readonly key: string
  readonly value: number | boolean | string
}

function settingControl(page: Page, acronym: string, key: string) {
  return page.getByTestId(`mod-setting-${acronym.toLowerCase()}-${key}`)
}

function settingValue(page: Page, acronym: string, key: string) {
  return page.getByTestId(`mod-setting-${acronym.toLowerCase()}-${key}-value`)
}

/** 滑块用 `fill`（Playwright 对 range 设值并派发 input / change），复选框点选，下拉选成员。 */
async function applySetting(page: Page, s: SettingInput): Promise<void> {
  const el = settingControl(page, s.acronym, s.key)
  if (typeof s.value === 'boolean') await el.setChecked(s.value)
  else if (typeof s.value === 'string') await selectOption(el, s.value)
  else await el.fill(String(s.value))
}

async function importFixture(page: Page, osz: Buffer, name: string): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
}

/** 首页 → 选歌页 → 导入 → 打开 Mods 点芯片 → 展开定制区改设置 → 关浮层 → 开局 → 等起播（→ 可选暂停）。 */
async function startWithSettings(page: Page, osz: Buffer, name: string, chips: readonly string[], settings: readonly SettingInput[], pause: boolean): Promise<void> {
  await installTrackTimeCapture(page) // 必须在 gotoSongSelect 之前（addInitScript）
  await gotoSongSelect(page)
  if (pause) await disableBreakLighten(page) // `pauseOnce` 等 dim 到 0.7：首个物件晚的夹具在开场之前算间奏（0.4）
  await importFixture(page, osz, name)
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
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  if (pause) await pauseOnce(page)
}

async function gameplayRate(page: Page): Promise<number> {
  return page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => { getGameplayRate(): number } | null }).__owGameplayRuleset?.()
    return rs ? rs.getGameplayRate() : Number.NaN
  })
}

/** 等到谱面时间到了再点圆圈（同 `gameplay-rate-wiring.spec.ts` 的做法；速率不影响谱面时间轴）。 */
async function clickCircles(page: Page, circles: readonly CircleFixture[]): Promise<void> {
  const stage = await stageBox(page)
  const targets = circles.map((c) => {
    const p = osuToCanvas(stage, c.x, c.y)
    return { clientX: stage.left + p.x, clientY: stage.top + p.y, timeMs: c.timeMs }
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

// ───────────────────────────────────────────────────────────────────────────────────────────
// 定制区与 D175
// ───────────────────────────────────────────────────────────────────────────────────────────

const RATE_CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 1000 },
  { x: 400, y: 100, timeMs: 1600 },
  { x: 100, y: 300, timeMs: 2200 },
  { x: 400, y: 300, timeMs: 2800 },
]

test('定制区：只对选中且可调的 mod 可用；DT 一组只露出速率；改成非默认 → Unranked，改回默认 → Ranked（D175）；Esc 先收起定制区', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page, buildRateFixtureOsz(RATE_CIRCLES, 'panel-22i'), 'panel-22i')
  await openSongSelectMods(page)
  const root = page.getByTestId('mod-customisation')
  const header = page.getByTestId('mod-customisation-header')

  // 没有选中可调的 mod（HR 没有设置项）：头部不可用，悬停不展开（`ModSelectOverlay.cs:380-406`、`ModCustomisationHeader.cs:131-134`）。
  await expect(header).toHaveAttribute('aria-disabled', 'true')
  await page.getByTestId('mod-chip-hr').click()
  await expect(header).toHaveAttribute('aria-disabled', 'true')
  await header.hover()
  await expect(root).toHaveAttribute('data-expanded', 'false')
  await expect(page.getByTestId('mod-customisation-content')).toHaveCount(0)

  // 选上 DT：可用；展开后只有 DT 一组，组里是速率与 Adjust pitch 两项（官方 ModDoubleTime.cs:24 Speed increase、:32 Adjust pitch；23c 实现变速不变调后露出）。
  await page.getByTestId('mod-chip-dt').click()
  await expect(header).not.toHaveAttribute('aria-disabled', 'true')
  await expandCustomisation(page)
  const content = page.getByTestId('mod-customisation-content')
  await expect(content.locator('section')).toHaveCount(1)
  await expect(page.getByTestId('mod-customisation-section-dt')).toContainText('Double Time')
  await expect(content.locator('input, select')).toHaveCount(2)
  await expect(page.getByTestId('mod-setting-dt-adjust_pitch')).toHaveCount(1)
  await expect(settingValue(page, 'DT', 'speed_change')).toHaveText('1.5x')

  const ranking = page.getByTestId('mod-ranking-status')
  const badge = page.getByTestId('footer-unranked-badge')
  await expect(ranking).toHaveAttribute('data-ranked', 'true')
  await expect(badge).toHaveClass(/is-ranked/)

  // DT 的 Ranked 条件是 `SpeedChange.IsDefault`（`ModDoubleTime.cs:22`）。
  await settingControl(page, 'DT', 'speed_change').fill('1.2')
  await expect(settingValue(page, 'DT', 'speed_change')).toHaveText('1.2x')
  await expect(ranking).toHaveAttribute('data-ranked', 'false')
  await expect(badge).toHaveClass(/is-unranked/)
  await settingControl(page, 'DT', 'speed_change').fill('1.5')
  await expect(ranking).toHaveAttribute('data-ranked', 'true')
  await expect(badge).toHaveClass(/is-ranked/)

  // 键盘：一格 = 精度 0.01（`SettingSourceAttribute.cs:148-157` 的 KeyboardStep）。
  await settingControl(page, 'DT', 'speed_change').press('ArrowRight')
  await expect(settingValue(page, 'DT', 'speed_change')).toHaveText('1.51x')
  await expect(ranking).toHaveAttribute('data-ranked', 'false')

  // Esc：定制区先收起，浮层还在（`ModCustomisationPanel.cs:139-148`）；再按一次才关浮层。
  await page.keyboard.press('Escape')
  await expect(root).toHaveAttribute('data-expanded', 'false')
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  await expect(badge).toHaveClass(/is-unranked/)

  // 取消选中再选上：设置回到默认（`ModSelectOverlay.cs:440-458` 的 `ResetSettingsToDefaults`）。
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-dt').click()
  await page.getByTestId('mod-chip-dt').click()
  await expandCustomisation(page)
  await expect(settingValue(page, 'DT', 'speed_change')).toHaveText('1.5x')
  await expect(ranking).toHaveAttribute('data-ranked', 'true')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// 46i：下拉菜单挂在 body 下，不在定制区的 DOM 里。官方里菜单是下拉的子节点，点选项由子节点接住，不落到面板上、面板不收起
// （`ModCustomisationPanel.cs:136-140` 的 `OnClick` 只收「没人接」的点击）。门禁 S18 的 22f:172 与 22i:450 红在这里：点选项把定制区收了。
test('定制区的下拉：点菜单里的选项 → 值改了、定制区仍展开（菜单在 body 下，也算定制区之内的点击）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page, buildRateFixtureOsz(RATE_CIRCLES, 'dd-panel-22i'), 'dd-panel-22i')
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-mr').click()
  await expandCustomisation(page)

  const trigger = settingControl(page, 'MR', 'reflection')
  await expect(trigger).toHaveAttribute('data-value', 'horizontal')
  // 点开、等菜单长完、点菜单里的选项（菜单在 body 下，选项点中即「点在菜单里」）。
  await selectOption(trigger, 'vertical')

  await expect(trigger).toHaveAttribute('data-value', 'vertical')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  // 等过展开 / 收起动画（400 ms）再读：收起时触发器还在 DOM 里留着淡出，读早了会误判。
  await page.waitForTimeout(600)
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
  await expect(trigger).toHaveAttribute('data-value', 'vertical')

  // 点定制区以外（Mods 面板里的搜索框）仍然收起：规则没有被放宽。
  await page.getByTestId('mod-panel-search').click()
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'false')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// 60：定制区 400 ms 的长高（官方 `ModCustomisationPanel.cs:162-179`，OutQuint）期间内容区带 `overflow: hidden`，里面可收缩的滚动区被压矮，第一个下拉的触发器落在可见区之外。
// Playwright 点它之前会把它滚进视野；面板继续长高，滚动区的 scrollTop 被钳回，触发器下移并派发 scroll，共用下拉按 46i 的规则（触发器的祖先在滚、且触发器真动了）收起。
// 官方的下拉菜单是下拉的子节点，祖先滚动时跟着头部走，不会收起；本仓菜单在 body 下，这条偏离由 46i 钉着。用鼠标的用户点不到被裁掉的触发器，所以这不是用户路径，
// 问题出在测试辅助返回得太早：`expandCustomisation` 要等长高走完。本例用 CDP 把文档时间线放慢到 0.1（长高 4 s），让「长高中点下拉」必然发生，
// 同时在 window 捕获阶段记下 scroll / blur / resize，失败时随错误一起交出（先红那次读它确认收起的原因）。
test('定制区长高中点下拉：辅助等长高走完再返回 → 点选项值改了、定制区仍展开（时间线放慢到 0.1）', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  // 记录从页面一条条 console.log 出来、在 Node 侧攒着：红的时候 `selectOption` 会一直等到用例超时、页面被关，那之后再去页里取已经取不到。
  const trace: string[] = []
  page.on('console', (message) => {
    if (message.text().startsWith('__owCollapse ')) trace.push(message.text().slice('__owCollapse '.length))
  })
  await gotoSongSelect(page)
  await importFixture(page, buildRateFixtureOsz(RATE_CIRCLES, 'grow-dd-22i'), 'grow-dd-22i')
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-mr').click()

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Animation.enable')
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 })
  await page.evaluate(() => {
    // 触发器在定制区展开之后才挂上，每次现查；`ancestor` = 事件目标是不是触发器的祖先（共用下拉只认这样的 scroll）。
    const trigger = (): Element | null => document.querySelector('[data-testid="mod-setting-mr-reflection"]')
    const describe = (t: EventTarget | null): string =>
      t instanceof Element ? `${t.tagName.toLowerCase()}.${String(t.getAttribute('class') ?? '').replace(/\s+/g, '.')}[${t.getAttribute('data-testid') ?? ''}]` : t === window ? 'window' : t === document ? 'document' : String(t)
    const note = (kind: string, target: EventTarget | null): void => {
      const el = trigger()
      console.log(
        '__owCollapse ' +
          JSON.stringify({
            kind,
            target: describe(target),
            ancestor: target instanceof Node && el ? target.contains(el) : null,
            scrollTop: target instanceof Element ? target.scrollTop : null,
            triggerTop: el ? Math.round(el.getBoundingClientRect().top * 100) / 100 : null,
            ariaExpanded: el?.getAttribute('aria-expanded') ?? null,
            now: Math.round(performance.now()),
          }),
      )
    }
    for (const kind of ['scroll', 'blur', 'resize']) window.addEventListener(kind, (event) => note(kind, event.target), true)
    new MutationObserver((records) => {
      for (const r of records) if (r.target instanceof Element && r.target.getAttribute('data-testid') === 'mod-setting-mr-reflection') note('aria-expanded', r.target)
    }).observe(document.body, { attributes: true, attributeFilter: ['aria-expanded'], subtree: true })
  })

  try {
    await expandCustomisation(page)
    const trigger = settingControl(page, 'MR', 'reflection')
    await expect(trigger).toHaveAttribute('data-value', 'horizontal')
    await selectOption(trigger, 'vertical')
    await expect(trigger).toHaveAttribute('data-value', 'vertical')
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n收起记录（捕获阶段的 scroll / blur / resize 与 aria-expanded 变化）:\n${trace.join('\n')}`, { cause: error })
  }
  // 恢复原速，等过收起动画（400 ms）再读：收起时触发器还在 DOM 里留着淡出，读早了会误判。
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 })
  await page.waitForTimeout(600)
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
  await expect(settingControl(page, 'MR', 'reflection')).toHaveAttribute('data-value', 'vertical')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 验收 3 + 4：局内速率与回放
// ───────────────────────────────────────────────────────────────────────────────────────────

test('DT 速率 1.2：局内实际速率是 1.2；回到选歌页把 DT 改成 1.8 后从排行榜看这局的回放，速率仍是 1.2', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await startWithSettings(page, buildRateFixtureOsz(RATE_CIRCLES, 'rate-22i'), 'rate-22i', ['dt'], [{ acronym: 'DT', key: 'speed_change', value: 1.2 }], false)
  expect(await gameplayRate(page), '实况：局内速率').toBeCloseTo(1.2, 9)

  await clickCircles(page, RATE_CIRCLES)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20000 })
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })

  // 选中集合跨屏保留（22m），设置值也在；改成 1.8。
  await openSongSelectMods(page)
  await expect(page.getByTestId('mod-chip-dt')).toHaveClass(/active/)
  await expandCustomisation(page)
  await expect(settingValue(page, 'DT', 'speed_change')).toHaveText('1.2x')
  await settingControl(page, 'DT', 'speed_change').fill('1.8')
  await expect(settingValue(page, 'DT', 'speed_change')).toHaveText('1.8x')
  await closeSongSelectMods(page)

  // 排行榜里只有刚打的这一局；点它看回放。
  for (let i = 0; i < 20 && (await dismissibleButtons(page).count()) > 0; i++) await dismissibleButtons(page).first().click()
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1, { timeout: 20000 })
  // 跨局边界：起播捕获换到下一局的主音轨（`helpers/trackTime.ts`）。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  // 走右键菜单的「观看回放」（43r）：点卡片本身在 30 号票并入后改为进成绩详情页。
  await page.getByTestId('score-row').first().click({ button: 'right' })
  await expect(page.getByTestId('context-menu')).toBeVisible()
  await page.getByTestId('context-menu-item-watch-replay').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  expect(await gameplayRate(page), '重看：速率取回放携带的值，不取当前选中的 1.8').toBeCloseTo(1.2, 9)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// D128：速度热键
// ───────────────────────────────────────────────────────────────────────────────────────────

test('速度热键（D128）：Ctrl+↑ 选上 DT 1.05 并提示；Ctrl+↓ 回到 1 去掉速率 mod；再 Ctrl+↓ 选上 HT 0.95', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page, buildRateFixtureOsz(RATE_CIRCLES, 'hotkey-22i'), 'hotkey-22i')
  const toast = (text: string) => page.getByTestId('notification-item').filter({ hasText: text })

  await page.keyboard.press('Control+ArrowUp')
  await expect(toast('速度改为 1.05x')).toHaveCount(1)
  await openSongSelectMods(page)
  await expect(page.getByTestId('mod-chip-dt')).toHaveClass(/active/)
  await expandCustomisation(page)
  await expect(settingValue(page, 'DT', 'speed_change')).toHaveText('1.05x')
  await closeSongSelectMods(page)

  await page.keyboard.press('Control+ArrowDown')
  await expect(toast('速度改为 1.00x')).toHaveCount(1)
  await page.keyboard.press('Control+ArrowDown')
  await expect(toast('速度改为 0.95x')).toHaveCount(1)
  await openSongSelectMods(page)
  await expect(page.getByTestId('mod-chip-dt')).not.toHaveClass(/active/)
  await expect(page.getByTestId('mod-chip-ht')).toHaveClass(/active/)
  await expandCustomisation(page)
  await expect(settingValue(page, 'HT', 'speed_change')).toHaveText('0.95x')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// D210：22h 的四项
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 官方 `ModFlashlight.GetSize()`（`ModFlashlight.cs:162-182`）：默认尺寸 × SizeMultiplier；休息 ×2.5，否则按设置乘连击缩放（≥100 ×0.8125、≥200 ×0.625）。 */
function flSize(defaultSize: number, multiplier: number, combo: number, comboBased: boolean): number {
  const comboScale = combo >= 200 ? 0.625 : combo >= 100 ? 0.8125 : 1
  return defaultSize * multiplier * (comboBased ? comboScale : 1)
}
const OSU_FL_DEFAULT = 125 // OsuModFlashlight.cs:44 DefaultFlashlightSize

test('FL size_multiplier 1.5（osu!）：连击 0、非休息时目标尺寸 = 125 × 1.5，半径 = 尺寸 × playfield 缩放', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  const m = osuMap(-22901)
  await startWithSettings(page, m.osz, m.name, ['fl'], [{ acronym: 'FL', key: 'size_multiplier', value: 1.5 }], true)
  const stage = await stageBox(page)
  const snap = await readAt(page, 14000)
  const fl = snap.flashlight
  expect(fl, '钩子 flashlight').not.toBeNull()
  const want = flSize(OSU_FL_DEFAULT, 1.5, 0, true)
  expect(Math.abs(fl!.targetSizeUnits - want), `目标尺寸应为 ${want}，实际 ${fl!.targetSizeUnits}`).toBeLessThan(1e-4)
  expect(Math.abs(fl!.radiusPx - want * playfieldScale(stage)), `半径应为 ${want * playfieldScale(stage)} px，实际 ${fl!.radiusPx}`).toBeLessThan(0.05)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('FL combo_based_size 关（osu!）：连击 99 / 100 / 112 时尺寸都停在 125，不随连击缩小', async ({ page }) => {
  test.setTimeout(420_000)
  const errors = collectPageErrors(page)
  const m = osuDenseMap(-22902)
  await startWithSettings(page, m.osz, m.name, ['fl'], [{ acronym: 'FL', key: 'combo_based_size', value: false }], false) // 不暂停：暂停态下指针事件不进 ruleset
  const stage = await stageBox(page)
  const points = [99, 100, 112]
  const click = osuToCanvas(stage, 256, 192)
  const times = denseTimes()
  const steps: Step[] = []
  for (let count = 1; count <= points[points.length - 1]!; count++) {
    steps.push({ timeMs: times[count - 1]!, action: { kind: 'click', clientX: stage.left + click.x, clientY: stage.top + click.y }, read: points.includes(count) })
  }
  const { readings, maxAbsOvershootMs } = await stepThrough(page, steps)
  expect(maxAbsOvershootMs, '仪器：派发时刻离名义时刻不超过物件间距的三分之一').toBeLessThanOrEqual(DENSE.stepMs / 3)
  expect(readings.length).toBe(points.length)
  const bad: string[] = []
  readings.forEach((r, i) => {
    const count = points[i]!
    if (r.combo !== count) bad.push(`前提：第 ${count} 个物件之后连击应为 ${count}，实际 ${r.combo}`)
    const want = flSize(OSU_FL_DEFAULT, 1, count, false)
    if (!r.fl) bad.push(`连击 ${count}：钩子 flashlight 为 null`)
    else {
      if (Math.abs(r.fl.targetSizeUnits - want) > 1e-4) bad.push(`连击 ${count}：目标尺寸应为 ${want}（不按连击缩放），实际 ${r.fl.targetSizeUnits}`)
      if (Math.abs(r.fl.radiusPx - want * playfieldScale(stage)) > 0.05) bad.push(`连击 ${count}：半径应为 ${want * playfieldScale(stage)} px，实际 ${r.fl.radiusPx}`)
    }
  })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// osu! FL 的跟随：官方 `OsuModFlashlight.OnMouseMove`（`OsuModFlashlight.cs:74-83`）每次 render 走
//   pos += (dest − pos) · Out(min(|ElapsedFrameTime|, FollowDelay) / FollowDelay)，Out(u) = u(2 − u)，ElapsedFrameTime 是游玩时间的帧间增量。
// 相邻两次读数（游玩时间前进 Δ）之间走过的比例：上界 = 一次 render 走完 Out(min(Δ, D)/D)，下界 = 无限细分 1 − e^(−2Δ/D)（同 22h-4 E2c 的推导）。
const FOLLOW_DELAY = 1200
const outQuad = (u: number): number => u * (2 - u)
function followBand(deltaMs: number, delay: number): { min: number; max: number } {
  const d = Math.abs(deltaMs)
  return { min: 1 - Math.exp((-2 * d) / delay), max: outQuad(Math.min(d, delay) / delay) }
}

test('osu! FL follow_delay 1200：洞心按 1200 ms 的滞后跟随（每对读数走过的比例在 1200 的上下界之内）', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  const m = osuFollowMap(-22903)
  await startWithSettings(page, m.osz, m.name, ['fl'], [{ acronym: 'FL', key: 'follow_delay', value: FOLLOW_DELAY }], false) // 真实时间：暂停态下指针事件不进 ruleset
  const stage = await stageBox(page)
  const dest = osuToCanvas(stage, 256, 192)
  const run = await page.evaluate(
    async ({ to, maxMs }) => {
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const w = window as unknown as { __owVisibility: () => { trackTimeMs: number; flashlight: { cx: number; cy: number } | null } }
      const raf = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const read = () => {
        const s = w.__owVisibility()
        return s.flashlight ? { t: s.trackTimeMs, cx: s.flashlight.cx, cy: s.flashlight.cy } : null
      }
      const before = read()
      stageEl.dispatchEvent(new PointerEvent('pointermove', { clientX: to.x, clientY: to.y, button: -1, buttons: 0, bubbles: true, cancelable: true }))
      const t0 = performance.now()
      const frames: { t: number; cx: number; cy: number }[] = []
      while (performance.now() - t0 < maxMs) {
        await raf()
        const f = read()
        if (f) frames.push(f)
      }
      return { before, frames }
    },
    { to: { x: stage.left + dest.x, y: stage.top + dest.y }, maxMs: 1500 },
  )
  expect(run.before, '钩子 flashlight').not.toBeNull()
  const bad: string[] = []
  const tol = 0.03
  let prev = run.before!
  let started = false
  let moves = 0
  for (const f of run.frames) {
    const dT = f.t - prev.t
    const gx = dest.x - prev.cx
    const gy = dest.y - prev.cy
    const gap = Math.hypot(gx, gy)
    const moved = Math.hypot(f.cx - prev.cx, f.cy - prev.cy)
    if (Math.abs(dT) < 1e-9) {
      if (moved > 1e-6) bad.push(`游玩时间没有前进（T=${f.t}），洞心却移动了 ${moved} px`)
    } else if (gap > 2) {
      const frac = ((f.cx - prev.cx) * gx + (f.cy - prev.cy) * gy) / (gap * gap)
      const band = followBand(dT, FOLLOW_DELAY)
      if (frac > band.max + tol) bad.push(`T=${f.t}：游玩时间前进 ${dT.toFixed(2)} ms，洞心走过 ${frac.toFixed(3)}，延迟 ${FOLLOW_DELAY} 时一次 render 最多 ${band.max.toFixed(3)}`)
      else if (started && frac < band.min - tol) bad.push(`T=${f.t}：游玩时间前进 ${dT.toFixed(2)} ms，洞心只走过 ${frac.toFixed(3)}，下界 ${band.min.toFixed(3)}`)
      if (moved > 0.5) {
        started = true
        moves += 1
      }
    }
    prev = f
  }
  expect(moves, '前提：洞心在读数期间确实在动（至少 5 对读数）').toBeGreaterThanOrEqual(5)
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('osu! HD only_fade_approach_circles：圆圈本体只淡入不淡出，approach circle 不显示', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  const m = osuMap(-22904)
  await startWithSettings(page, m.osz, m.name, ['hd'], [{ acronym: 'HD', key: 'only_fade_approach_circles', value: true }], true)
  // 第二个圆（S = 13000，不是第一个物件，没有「增强可见」）。P = AR 9 的 preempt。读数时刻 S − 0.45P：默认 HD 此时已淡出一半。
  const P = osuPreemptMs(OSU.ar)
  const S = 13000
  const snap = await readAt(page, Math.round(S - 0.45 * P))
  expect(snap.hidden, 'HD 开着').toBe(true)
  const o = findObject(snap, 'circle', S)
  expect(o, `钩子里应有 t=${S} 的圆`).toBeTruthy()
  // `OsuModHidden.cs:45-46` 淡入时长改成 0.4P；`:87-88` OnlyFadeApproachCircles 时在淡出之前返回 ⇒ 本体 alpha = 淡入进度。
  const t = snap.trackTimeMs
  const want = Math.min(1, Math.max(0, (t - (S - P)) / (0.4 * P)))
  expect(Math.abs(o!.alpha - want), `t=${t}：本体 alpha 应为 ${want}（不淡出），实际 ${o!.alpha}`).toBeLessThan(1e-4)
  expect(o!.approachVisible, 'approach circle 不显示（`OsuModHidden.cs:73-80` 先于提前返回）').toBe(false)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// D210：mania Cover 的 0.2 与 0.8
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 渐变段高度占容器高度的比例（`PlayfieldCoveringWrapper.cs:82`，`Height = 0.25f`）。 */
const GRADIENT_FRACTION = 0.25

for (const c of [
  { coverage: 0.2, direction: 'alongScroll', hook: 'along', setId: -22905 },
  { coverage: 0.8, direction: 'againstScroll', hook: 'against', setId: -22906 },
] as const) {
  test(`mania Cover coverage ${c.coverage}、${c.direction}：遮罩覆盖量 = ${c.coverage}，实心段边缘与方向照设置`, async ({ page }) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    const m = maniaMap(c.setId)
    const settings: SettingInput[] = [{ acronym: 'CO', key: 'coverage', value: c.coverage }]
    if (c.direction !== 'alongScroll') settings.push({ acronym: 'CO', key: 'direction', value: c.direction })
    await startWithSettings(page, m.osz, m.name, ['co'], settings, true)
    const snap = await readAt(page, 14000)
    const cover = snap.cover
    expect(cover, '钩子 cover').not.toBeNull()
    expect(cover!.mounted).toBe(true)
    expect(cover!.direction).toBe(c.hook)
    // `ManiaModCover`：覆盖量就是设置值，`GetHeight` 恒等（`PlayfieldCoveringWrapper.cs:143`）；方向 Along = 实心贴出生侧，Against = 贴判定线（`:150-153`）。
    expect(Math.abs(cover!.coverage - c.coverage), `覆盖量应为 ${c.coverage}，实际 ${cover!.coverage}`).toBeLessThan(1e-6)
    const top = cover!.scrollTopPx
    const length = cover!.scrollLengthPx
    const wantEdge = c.hook === 'along' ? top + c.coverage * length : top + length - c.coverage * length
    expect(Math.abs(cover!.filledEdgePx - wantEdge), `实心段边缘应在 ${wantEdge} px，实际 ${cover!.filledEdgePx}`).toBeLessThan(0.5)
    expect(Math.abs(cover!.gradientBottomPx - cover!.gradientTopPx - GRADIENT_FRACTION * length)).toBeLessThan(0.5)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}
