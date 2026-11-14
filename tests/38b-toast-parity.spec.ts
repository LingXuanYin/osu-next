// 38b 号票（DEBTS D85）：通知 toast 的到期规则与点击对齐官方。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d，行号 2026-10-12 leader 亲验、本票开工时又核一遍）：
//   - 到期 `NotificationOverlayToastTray.cs:114-133`：插入后排一次 `IsImportant ? 12000 : 2500` 的检查；
//     检查那一刻 `IsHovered || IsDragged`（:125）⇒ 再排一次完整延时，否则 forward。计时从插入起不停，指针离开不重排。
//   - 左键 `Notification.OnClick`（`Notification.cs:247-255`）；非左键 `OnMouseDown`（`:235-245`）直接 Close。
//   - 进度卡 `ProgressNotification.cs:231`（`Activated = () => false`）、`:266-281`（进行中的 Close = 请求取消）。
//   （38h：进行中的进度卡的非左键与关闭钮现在是取消，见本文件最后两条与 `38h-import-progress.spec.ts`。）
//
// 卡片都从真实入口造：设置页导入 `.osk`（info 卡，12000ms）、选歌页导入 `.osz`（进度卡 → 完成态）。
// 进行中的进度卡靠 `holdLibraryMeta` 撑住（IndexedDB 读写事务排在导入的只读事务前面），不改产品代码。
//
// 时间全部取页面自己的 `performance.now()`：MutationObserver 记卡片进出 DOM，捕获阶段监听记 pointerenter / pointerleave。
// 「预期消失时刻」由 `expectedRemovalMs(t0, 页面里录到的悬停区间)` 现算——官方律的算式写在断言里，不是写死的数。
// 驱动指针的时刻都离检查点（t0 + 12000×k）至少 2 秒，所以 Node 侧的定时抖动不会改变 k。
//
// 拔线（只在 mut-copy 副本里做）：到期律改回「离开即重排满 12 秒」⇒ 到期律的三条红；去掉卡片的点击处理 ⇒ 点击的几条红。
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import {
  TOAST_PERIOD_MS,
  cardAddedAt,
  cardBodyPoint,
  cardRemovedAt,
  expectedRemovalMs,
  hoverIntervals,
  holdLibraryMeta,
  importOszProgressCard,
  importSkinCard,
  importSkinCards,
  installToastRecorder,
  oldLawRemovalMs,
  pageNow,
  readToastLog,
  releaseLibraryMeta,
  waitUntilRel,
} from './helpers/toast38b'

// 计时器只会晚、不会早：卡片出现的观测时刻比产品排计时器晚几毫秒（Svelte 刷新 + 观察者微任务），消失的观测时刻比计时器触发晚几毫秒。
const EARLY_TOLERANCE_MS = 250
const LATE_TOLERANCE_MS = 1000

async function openClean(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await installToastRecorder(page)
}

async function movePointerOver(page: Page, text: string): Promise<void> {
  const card = page.getByTestId('notification-item').filter({ hasText: text })
  const p = await cardBodyPoint(card)
  await page.mouse.move(p.x, p.y, { steps: 4 })
}

async function movePointerAway(page: Page): Promise<void> {
  const v = page.viewportSize()!
  await page.mouse.move(v.width * 0.3, v.height * 0.8, { steps: 4 })
}

async function expectRemovalAt(page: Page, text: string, t0: number, why: string): Promise<void> {
  const log = await readToastLog(page)
  const intervals = hoverIntervals(log, text)
  const expected = expectedRemovalMs(t0, intervals)
  const old = oldLawRemovalMs(t0, intervals)
  console.log(`[38b] ${why}：t0=${t0.toFixed(0)} 悬停区间(相对 t0)=${JSON.stringify(intervals.map(([a, b]) => [Math.round(a - t0), Number.isFinite(b) ? Math.round(b - t0) : null]))} 官方律预期=+${Math.round(expected - t0)} 旧律预期=+${Math.round(old - t0)}`)
  if (intervals.length > 0) expect(old - expected, `场景自检：官方律与旧律的预期要差到足以分辨（${why}）`).toBeGreaterThanOrEqual(2000)
  // 等得比旧律的最晚预期（离开后再 12 秒）还久，让旧律下也能读到实际消失时刻、落在下面的数值断言上，而不是死在轮询超时里。
  const removed = await cardRemovedAt(page, text, expected - (await pageNow(page)) + 2 * TOAST_PERIOD_MS)
  console.log(`[38b] ${why}：实际消失=+${Math.round(removed - t0)}ms，预期=+${Math.round(expected - t0)}ms，差=${Math.round(removed - expected)}ms`)
  expect(removed - expected, `${why}：消失时刻 − 官方律预期`).toBeGreaterThanOrEqual(-EARLY_TOLERANCE_MS)
  expect(removed - expected, `${why}：消失时刻 − 官方律预期`).toBeLessThanOrEqual(LATE_TOLERANCE_MS)
}

test.describe('38b 到期律（官方 NotificationOverlayToastTray.cs:114-133）', () => {
  test('不悬停：12 秒后消失，之前一直在', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await openClean(page)
    await importSkinCard(page, '38b-plain')
    const t0 = await cardAddedAt(page, '38b-plain')
    const card = page.getByTestId('notification-item').filter({ hasText: '38b-plain' })

    await waitUntilRel(page, t0, TOAST_PERIOD_MS - 1500)
    await expect(card, '第一个检查点（12 秒）之前卡片还在').toHaveCount(1)
    await expectRemovalAt(page, '38b-plain', t0, '不悬停')
    expect(errors).toEqual([])
  })

  test('划过不续命：检查点之前反复划过（2–4、5–7、8–10 秒）卡片仍在 12 秒整消失（旧律要到 22 秒）', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await openClean(page)
    await importSkinCard(page, '38b-swipe')
    const t0 = await cardAddedAt(page, '38b-swipe')

    for (const [enterAt, leaveAt] of [
      [2000, 4000],
      [5000, 7000],
      [8000, 10_000],
    ]) {
      await waitUntilRel(page, t0, enterAt)
      await movePointerOver(page, '38b-swipe')
      await waitUntilRel(page, t0, leaveAt)
      await movePointerAway(page)
    }
    const log = await readToastLog(page)
    expect(hoverIntervals(log, '38b-swipe').length, '前提：三次划过都被页面录到了 enter / leave').toBe(3)

    await expectRemovalAt(page, '38b-swipe', t0, '三次划过')
    expect(errors).toEqual([])
  })

  test('检查点那一刻仍在悬停：延到下一个检查点（24 秒），离开不触发消失（旧律是离开后再 12 秒）', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await openClean(page)
    await importSkinCard(page, '38b-hold')
    const t0 = await cardAddedAt(page, '38b-hold')
    const cards = page.getByTestId('notification-item').filter({ hasText: '38b-hold' })

    await waitUntilRel(page, t0, 10_000)
    await movePointerOver(page, '38b-hold')
    await waitUntilRel(page, t0, 13_500)
    await expect(cards, '12 秒检查点那一刻在悬停：不消失').toHaveCount(1)
    await waitUntilRel(page, t0, 19_000)
    await movePointerAway(page)
    await waitUntilRel(page, t0, 23_000)
    await expect(cards, '离开（19 秒）不触发消失，也不重排：下一个检查点是 24 秒').toHaveCount(1)

    await expectRemovalAt(page, '38b-hold', t0, '检查点悬停')
    expect(errors).toEqual([])
  })

  test('卡片被拆掉时悬停标记不残留：悬停中收起托盘，指针移开再展开，到 12 秒照常消失', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await openClean(page)
    await importSkinCard(page, '38b-unmount')
    const t0 = await cardAddedAt(page, '38b-unmount')
    const toggle = page.getByTestId('toolbar-notifications')

    await waitUntilRel(page, t0, 1500)
    await movePointerOver(page, '38b-unmount')
    await waitUntilRel(page, t0, 4000)
    // 指针不动，用键盘收起托盘：卡片在指针之下被拆掉，浏览器不会补发 pointerleave。
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('notification-tray')).toHaveCount(0)
    await movePointerAway(page)
    await waitUntilRel(page, t0, 6000)
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('notification-item').filter({ hasText: '38b-unmount' }), '展开后卡片回来了（计时器没停）').toHaveCount(1)

    await expectRemovalAt(page, '38b-unmount', t0, '拆卡片时悬停中')
    expect(errors).toEqual([])
  })
})

test.describe('38b 点击（官方 Notification.cs:235-255）', () => {
  test('左键点普通卡的正文：立即关闭（不用等 12 秒，也没有点 ×）', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await openClean(page)
    await importSkinCard(page, '38b-click')
    const t0 = await cardAddedAt(page, '38b-click')
    const card = page.getByTestId('notification-item').filter({ hasText: '38b-click' })

    const body = await cardBodyPoint(card)
    const dismissBox = (await card.getByTestId('notification-dismiss').boundingBox())!
    expect(body.x < dismissBox.x || body.y < dismissBox.y || body.y > dismissBox.y + dismissBox.height, '前提：点的是正文，不在 × 上').toBe(true)
    // 17e 起系统指针全站隐藏（`app.css` 的 `cursor: none !important`），悬停形状不再可见，computed cursor 恒为 none；原来这里断言手形光标；「可点」改由下面的点击行为断言守着，这一行只确认卡上的 `cursor` 声明没有把系统指针带回来。
    expect(await card.evaluate((el) => getComputedStyle(el).cursor), '系统指针不可见').toBe('none')

    await page.mouse.click(body.x, body.y)
    await expect(card).toHaveCount(0, { timeout: 2000 })
    const removed = await cardRemovedAt(page, '38b-click', 3000)
    expect(removed - t0, '关闭发生在 12 秒检查点之前很久').toBeLessThan(TOAST_PERIOD_MS / 2)
    expect(errors).toEqual([])
  })

  test('点 ×：照旧只关这一张（click 不再冒泡成卡片的 activate）', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await openClean(page)
    await importSkinCards(page, ['38b-x-a', '38b-x-b'])
    await expect(page.getByTestId('notification-item')).toHaveCount(2)
    await page.getByTestId('notification-item').filter({ hasText: '38b-x-a' }).getByTestId('notification-dismiss').click()
    await expect(page.getByTestId('notification-item')).toHaveCount(1)
    await expect(page.getByTestId('notification-item').first()).toContainText('38b-x-b')
    expect(errors).toEqual([])
  })

  test('键盘：聚焦卡片后 Enter、Space 都等价左键', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await openClean(page)
    await importSkinCards(page, ['38b-key-a', '38b-key-b'])
    const cards = page.getByTestId('notification-item')
    await expect(cards).toHaveCount(2)

    const a = cards.filter({ hasText: '38b-key-a' })
    await a.focus()
    await expect(a).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(a, 'Enter 关掉聚焦的这一张').toHaveCount(0)
    await expect(cards).toHaveCount(1)

    const b = cards.filter({ hasText: '38b-key-b' })
    await b.focus()
    await page.keyboard.press('Space')
    await expect(b, 'Space 关掉聚焦的这一张').toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('非左键按下：右键、中键都关普通卡；右键之后的 contextmenu 被吞（原生菜单不弹）', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await openClean(page)
    await importSkinCards(page, ['38b-right', '38b-middle'])
    const right = page.getByTestId('notification-item').filter({ hasText: '38b-right' })
    const middle = page.getByTestId('notification-item').filter({ hasText: '38b-middle' })

    const pr = await cardBodyPoint(right)
    await page.mouse.click(pr.x, pr.y, { button: 'right' })
    await expect(right, '右键按下即关').toHaveCount(0, { timeout: 2000 })
    await expect(middle, '只关被按的那一张').toHaveCount(1)

    const pm = await cardBodyPoint(middle)
    await page.mouse.click(pm.x, pm.y, { button: 'middle' })
    await expect(middle, '中键按下即关').toHaveCount(0, { timeout: 2000 })

    const ctx = (await readToastLog(page)).filter((e) => e.ev === 'contextmenu')
    console.log(`[38b] contextmenu 事件 ${ctx.length} 个：${JSON.stringify(ctx.map((e) => e.prevented))}`)
    expect(ctx.length, '前提：右键确实产生了 contextmenu 事件，否则下一条断言什么也没测').toBeGreaterThan(0)
    expect(ctx.every((e) => e.prevented), '右键关卡之后的 contextmenu 全部被 preventDefault').toBe(true)
    expect(errors).toEqual([])
  })

  // 38h 改（原值 → 新值 + 理由）：本条原来断言「进行中的进度卡左键、右键、中键都不关、不响应（这条操作没有取消通道，不能谎称取消）」。38h 建了取消通道，
  // 官方 `ProgressNotification.Close`（`ProgressNotification.cs:266-281`）对进行中的卡就是请求取消，`Notification.OnMouseDown`（`Notification.cs:235-245`）对非左键（右键、中键）一律 `Close(true)`，
  // 关闭钮也是 `Close(true)`（`:192-197`）。所以拆成两条：
  //   · 进行中：左键不响应（`ProgressNotification.cs:231` 没变）；右键 = 请求取消 ⇒ 取消态（原「仍是进行中」→「取消态」；原「没有 ×」→「有 ×，图标 times」）；消息原样（官方取消不改文案，原断言保留）；
  //     原生菜单照旧不弹（原断言保留）；撑住的导入放行后零成功 ⇒ 卡留在取消态、不变完成态（原「放行后同一张卡变完成态」→ 取消与完成互斥）；取消态再按一次非左键（中键）移出（原「中键不响应」→「移出」，`ProgressNotification.cs:270-272`）。
  //   · 完成：不取消、撑住放行，同一张卡变完成态、有 ×、左键即关（原断言原样保留，挪到第二条）。
  // 其余取消的断言（三种入口、第 k 个文件之后取消）在 `38h-import-progress.spec.ts`。
  test('进行中的进度卡：左键不关；右键 = 请求取消（取消态、消息原样、原生菜单不弹）；取消态再按一次非左键移出', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await openClean(page)
    await holdLibraryMeta(page)
    try {
      await importOszProgressCard(page, '38b toast fixture')
      const card = page.locator('[data-testid="notification-item"][data-kind="progress"]')
      await expect(card).toHaveCount(1, { timeout: 10_000 })
      await expect(card.getByRole('progressbar'), '前提：这是进行中的进度卡（有进度条）').toBeVisible()
      await expect(card, '前提：进行中').toHaveAttribute('data-state', 'ongoing')
      await expect(card.getByTestId('notification-dismiss').locator('svg[data-icon="times"]'), '进行中的进度卡有 ×，图标是 times（46f 交接、ProgressNotification.cs:78）').toHaveCount(1)
      // 17e 起全站 computed cursor 恒为 none（官方 `OsuGame.cs:369` 的 `CursorState |= CursorState.Hidden` 隐藏系统指针，`app.css` 的 `cursor: none !important`）；
      // 原来这里断言「不是手形」，全站规则下对任何实现都成立（47g）。改成与本文件另外两处一致的「系统指针不可见」，去掉全站规则或让卡自己带回指针时才会红。
      expect(await card.evaluate((el) => getComputedStyle(el).cursor), '系统指针不可见（官方 OsuGame.cs:369）').toBe('none')
      const message = await card.locator('.message').textContent()

      const p = await cardBodyPoint(card)
      await page.mouse.click(p.x, p.y)
      await page.waitForTimeout(500)
      await expect(card, '左键点不关（官方 ProgressNotification.cs:231）').toHaveCount(1)
      await expect(card, '左键也不取消').toHaveAttribute('data-state', 'ongoing')
      await page.mouse.click(p.x, p.y, { button: 'right' })
      await expect(card, '右键 = 请求取消（官方 Notification.cs:238 → ProgressNotification.cs:277-278）：取消态').toHaveAttribute('data-state', 'cancelled', { timeout: 3000 })
      await expect(card, '卡还在').toHaveCount(1)
      expect(await card.locator('.message').textContent(), '也没有被改成「已取消」之类：消息原样').toBe(message)
      const ctx = (await readToastLog(page)).filter((e) => e.ev === 'contextmenu')
      expect(ctx.length > 0 && ctx.every((e) => e.prevented), '进行中的卡上右键，原生菜单同样不弹').toBe(true)
    } finally {
      await releaseLibraryMeta(page)
    }

    const card = page.locator('[data-testid="notification-item"][data-kind="progress"]')
    await page.waitForTimeout(1500)
    await expect(card, '放行后零成功的取消：卡留在取消态，不变完成态').toHaveAttribute('data-state', 'cancelled')
    await expect(card.locator('.message')).not.toHaveText('导入完成')
    const q = await cardBodyPoint(card)
    await page.mouse.click(q.x, q.y, { button: 'middle' })
    await expect(card, '取消态再按一次非左键：移出（ProgressNotification.cs:270-272）').toHaveCount(0, { timeout: 2000 })
    expect(errors).toEqual([])
  })

  test('进行中的进度卡不取消：放行后同一张卡变完成态（check ×），左键即关', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await openClean(page)
    await holdLibraryMeta(page)
    try {
      await importOszProgressCard(page, '38b toast fixture')
      const card = page.locator('[data-testid="notification-item"][data-kind="progress"]')
      await expect(card).toHaveCount(1, { timeout: 10_000 })
      await expect(card.getByRole('progressbar'), '前提：这是进行中的进度卡（有进度条）').toBeVisible()
    } finally {
      await releaseLibraryMeta(page)
    }

    const done = page.locator('[data-testid="notification-item"][data-kind="progress"]').filter({ hasText: '导入完成' })
    await expect(done, '放行后导入完成，同一张卡变成完成态').toHaveCount(1, { timeout: 20_000 })
    await expect(done.getByTestId('notification-dismiss'), '完成态有 ×').toHaveCount(1)
    // 17e 起系统指针全站隐藏（`app.css` 的 `cursor: none !important`），悬停形状不再可见，computed cursor 恒为 none；原来这里断言手形光标；「完成态可点」由下面的点击行为断言守着。
    expect(await done.evaluate((el) => getComputedStyle(el).cursor), '系统指针不可见').toBe('none')
    const q = await cardBodyPoint(done)
    await page.mouse.click(q.x, q.y)
    await expect(done, '完成态的完成动作（选中导入的谱面集）执行完卡就关：左键即关').toHaveCount(0, { timeout: 2000 })
    expect(errors).toEqual([])
  })
})
