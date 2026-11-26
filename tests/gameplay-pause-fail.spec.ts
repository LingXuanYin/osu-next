// 21 号票：暂停 / 恢复确认门 / 重开 / 退出的真实用户流程验收。
//
// **这份文件没有在本轮跑过**（票面硬约束第 3 条：并行 agent 禁止跑 `npx playwright test` /
// `npm run preview` / `npm run dev`，避免抢 4173 端口。端到端由 leader 在批次末统一跑）——
// 写法严格照抄 `tests/gameplay-osu-tracer.spec.ts`/`tests/gameplay-four-modes.spec.ts` 已经验证过
// 的交互模式（`osz-file-input` 导入 → `start-difficulty` 进游玩 → `playfield-stage`/`hud-health`
// 就绪），只是把断言换成本票新增的 `data-testid`。
//
// **「退出」这一条断言依赖 leader 接线**：`src/screens/Gameplay.svelte` 新增了 `onQuit` prop，
// 但 `src/App.svelte`「没人拥有」（见该文件头注释），本票没有改它——`onQuit={handleBackToSelect}`
// 这行接线在最终报告"需要 leader 代为接线的确切代码"一节。接线之前，"退出"按钮点击后
// `onQuit` 是 no-op，页面不会真的回到选歌页，最后一个 test 会红，这是预期的、不是本票逻辑的 bug。
//
// **没有写"真的打到失败→结算页显示 F"这一条端到端用例**：demo osu! 难度 HP=4、时长约 41.5 秒，
// 真实失败需要要么真的等playfield上的物件被 Miss 掉整整一局（对 Playwright 的墙钟预算不友好），
// 要么构造一个仅用于测试的高 HP 谱面注入选歌页（违反本票"不设通往游玩屏的测试专用捷径"的约束）。
// "失败语义在正确的判定时机触发"已经由 `src/screens/gameplayFailSemantics.test.mts`（osu!/catch/
// mania）与既有的 `src/modes/taiko/TaikoRuleset.test.mts` 在 `ModeRuleset` 接缝上用精确数值验证过；
// 这里只覆盖"暂停/恢复/重开/退出四个 UI 动作本身可用"这条纯交互面。
import { test, expect } from '@playwright/test'
import { demoOszPayload, type DemoMode } from './helpers/demoOsz'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'

async function importAndStart(page: import('@playwright/test').Page, mode: DemoMode): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload(mode))
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
}

test('osu!：Esc 暂停 → 暂停菜单可见 → 继续先经过橙色光标确认门才真正恢复', async ({ page }) => {
  const errors = collectPageErrors(page)
  await importAndStart(page, 'osu')

  await page.waitForTimeout(500) // 让判定时钟先真正跑起来一小段，避免在"刚起播"这一帧暂停
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await expect(page.locator('[data-play-state="paused"]')).toHaveCount(1)

  await page.getByTestId('pause-resume').click()
  // osu! 有确认门：点「继续」之后应该先看到 resumeGate，而不是直接回到 playing。
  await expect(page.getByTestId('resume-gate')).toBeVisible()
  await expect(page.locator('[data-play-state="resumeGate"]')).toHaveCount(1)

  await page.getByTestId('resume-cursor').click()
  await expect(page.getByTestId('resume-gate')).toBeHidden()
  await expect(page.locator('[data-play-state="playing"]')).toHaveCount(1)

  expect(errors, `osu! 暂停/恢复流程有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('osu!：失焦（window blur）复用同一条暂停路径，重新聚焦不自动恢复', async ({ page }) => {
  const errors = collectPageErrors(page)
  await importAndStart(page, 'osu')
  await page.waitForTimeout(500)

  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(page.getByTestId('pause-menu')).toBeVisible()

  // 重新聚焦（没有对应的官方"聚焦即恢复"路径）：暂停菜单应该仍然可见，不能自动继续。
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByTestId('pause-menu')).toBeVisible()

  expect(errors, `osu! 失焦暂停流程有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('taiko：暂停后点「继续」经过 2 秒倒计时门自动恢复（官方 DelayedResumeOverlay）', async ({ page }) => {
  // ⚠️ 本条原先断言的是「taiko 不经过确认门」，依据是「官方 taiko 没有 ResumeOverlay」——**依据是假的**。
  // 参照树里四个 ruleset 全部覆写了 `DrawableRuleset.CreateResumeOverlay()`：
  //   DrawableOsuRuleset   → OsuResumeOverlay     （点中橙色光标才放行）
  //   DrawableTaikoRuleset → DelayedResumeOverlay （countdown_time = 2000，total_count = 3）
  //   DrawableCatchRuleset → DelayedResumeOverlay
  //   DrawableManiaRuleset → DelayedResumeOverlay
  // 基类的 `=> null` 默认值从来没有被任何 ruleset 用到。
  //
  // 而且原断言 `expect(resume-gate).toHaveCount(0)` **即使实现改对了也照样会绿**：
  // Playwright 的 `toHaveCount` 会自动重试到超时，2 秒后倒计时走完、门消失，计数自然变 0。
  // 它分辨不出「压根没有门」与「有门但在重试窗口内关掉了」——正是那种"看起来像对"的弱断言。
  // 现在改成先断言门**确实出现**，再断言它自动放行。
  const errors = collectPageErrors(page)
  await importAndStart(page, 'taiko')
  await page.waitForTimeout(500)

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()

  await page.getByTestId('pause-resume').click()

  // 门必须出现，且显示的是倒计时而不是 osu! 那个可点击的橙色光标。
  await expect(page.getByTestId('resume-gate')).toBeVisible()
  await expect(page.getByTestId('resume-countdown')).toBeVisible()
  await expect(page.getByTestId('resume-cursor')).toHaveCount(0)
  // 此刻还不该在 playing——门正拦着。
  await expect(page.locator('[data-play-state="playing"]')).toHaveCount(0)

  // 倒计时走完（官方 2000ms）后自动恢复，不需要任何额外输入。
  await expect(page.locator('[data-play-state="playing"]')).toHaveCount(1, { timeout: 6000 })
  await expect(page.getByTestId('resume-gate')).toHaveCount(0)

  expect(errors, `taiko 暂停/恢复流程有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('osu!：暂停后「重开」把进度清零、判定时钟从 0 重新起播', async ({ page }) => {
  const errors = collectPageErrors(page)
  await importAndStart(page, 'osu')

  // 放一段真实时间过去，让 judgedCount 真的推进几个物件（demo 谱面 AR/circle 足够密）。
  await page.waitForTimeout(3000)
  const progressBefore = await page.getByTestId('hud-progress').textContent()
  const judgedBefore = Number((progressBefore ?? '0 / 0').split('/')[0]?.trim())
  expect(judgedBefore, 'demo 谱面放了 3 秒，应该已经有物件被判定过').toBeGreaterThan(0)

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-restart').click()

  await expect(page.getByTestId('pause-menu')).toBeHidden()
  // 16d：重开经过过渡屏、新建一局（官方 `Player.Restart` → `PlayerLoader`），旧一局先停在最后一帧再卸载；等新一局起播之后再读进度，
  // 否则读到的可能是还没卸载的旧一局。
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  const progressAfter = await page.getByTestId('hud-progress').textContent()
  const judgedAfter = Number((progressAfter ?? '0 / 0').split('/')[0]?.trim())
  expect(judgedAfter, '重开后 judgedCount 应该回到 0（不是从暂停点继续，是真的重建了 ruleset）').toBe(0)

  expect(errors, 'osu! 重开流程有页面错误:\n' + errors.join('\n')).toEqual([])
})

test('osu!：暂停后「退出」离开游玩屏（需要 leader 接线 App.svelte 的 onQuit，见文件头注释）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await importAndStart(page, 'osu')
  await page.waitForTimeout(500)

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-quit').click()

  await expect(page.getByTestId('playfield-stage')).toBeHidden()

  expect(errors, 'osu! 退出流程有页面错误:\n' + errors.join('\n')).toEqual([])
})
