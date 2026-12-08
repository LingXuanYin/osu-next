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
import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { demoOszPayload, type DemoMode } from './helpers/demoOsz'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { zipSync } from 'fflate'
import { buildSolidColorPng, decodePng } from './helpers/pngTools'
import { importSkinViaSettings } from './helpers/skinImport'

async function importAndStart(page: import('@playwright/test').Page, mode: DemoMode): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload(mode))
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
}

test('osu!：Esc 暂停 → 暂停菜单可见 → 继续先经过橙色光标确认门才真正恢复', { tag: '@gpu' }, async ({ page }) => {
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

test('taiko：暂停后点「继续」经过 2 秒倒计时门自动恢复（官方 DelayedResumeOverlay）', { tag: '@gpu' }, async ({ page }) => {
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

test('osu!：暂停后「重开」把进度清零、判定时钟从 0 重新起播', { tag: '@gpu' }, async ({ page }) => {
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

test('osu!：暂停后「退出」离开游玩屏（需要 leader 接线 App.svelte 的 onQuit，见文件头注释）', { tag: '@core' }, async ({ page }) => {
  const errors = collectPageErrors(page)
  await importAndStart(page, 'osu')
  await page.waitForTimeout(500)

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-quit').click()

  await expect(page.getByTestId('playfield-stage')).toBeHidden()

  expect(errors, 'osu! 退出流程有页面错误:\n' + errors.join('\n')).toEqual([])
})

// ---------------------------------------------------------------------
// #198「对齐 stable」：导入的 `.osk` 里的暂停铺底与按钮图（`src/screens/stablePlay/stableMenu.ts`）。
// 合成皮肤：脚本生成的纯色 PNG（`pause-overlay` 1366×768 深青、三颗按钮 300×80 各一色），不含任何真实皮肤。
// 断言读屏幕像素（`page.screenshot()` 解码），不读 CSS：铺底与按钮图真的画在 stable 的位置上（按钮中心在画面高的 224 / 400 / 576 ÷ 768）。
// ---------------------------------------------------------------------

const STABLE_OVERLAY_RGB: [number, number, number] = [20, 90, 110]
const STABLE_BUTTON_RGB = { 'pause-resume': [230, 60, 40], 'pause-restart': [40, 200, 70], 'pause-quit': [60, 80, 230] } as const
const STABLE_BUTTON_Y = { 'pause-resume': 224 / 768, 'pause-restart': 400 / 768, 'pause-quit': 576 / 768 } as const

function buildStablePauseOsk(): Buffer {
  const png = (w: number, h: number, rgb: readonly [number, number, number]) => new Uint8Array(buildSolidColorPng(w, h, [rgb[0], rgb[1], rgb[2], 255]))
  return Buffer.from(
    zipSync({
      'skin.ini': new TextEncoder().encode('[General]\nName: stable pause fixture\nVersion: 2.5\n'),
      'pause-overlay.png': png(1366, 768, STABLE_OVERLAY_RGB),
      'pause-continue.png': png(300, 80, STABLE_BUTTON_RGB['pause-resume']),
      'pause-retry.png': png(300, 80, STABLE_BUTTON_RGB['pause-restart']),
      'pause-back.png': png(300, 80, STABLE_BUTTON_RGB['pause-quit']),
    }),
  )
}

function nearRgb(actual: readonly number[], expected: readonly number[], tolerance = 6): boolean {
  return expected.every((v, i) => Math.abs(actual[i]! - v) <= tolerance)
}

async function startOsuAndPause(page: import('@playwright/test').Page): Promise<void> {
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('hud-health')).toBeVisible({ timeout: 20000 })
  await page.waitForTimeout(500)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(400) // 菜单 200 ms 淡入走完
}

test('#198 stable：导入的皮肤有暂停铺底与按钮图时，暂停层换成皮肤图、摆在 stable 的位置且可点；切到对齐 lazer 恢复原生', { tag: '@core' }, async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildStablePauseOsk())
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
  await startOsuAndPause(page)

  // 一次读完：菜单盒、三颗按钮里图的中心（按钮本身热区更大，取图的矩形）。
  const geometry = await page.evaluate((ids) => {
    const menu = document.querySelector('[data-testid="pause-menu"]')!.getBoundingClientRect()
    const centre = (id: string) => {
      const img = document.querySelector(`[data-testid="${id}"] img`)
      if (!img) return null
      const r = img.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }
    return { menu: { top: menu.top, height: menu.height, left: menu.left, width: menu.width }, buttons: Object.fromEntries(ids.map((id) => [id, centre(id)])) }
  }, Object.keys(STABLE_BUTTON_Y))
  const shot = decodePng(await page.screenshot())
  const scale = shot.width / page.viewportSize()!.width
  const pixel = (x: number, y: number) => shot.getPixel(Math.round(x * scale), Math.round(y * scale))

  for (const [id, y] of Object.entries(STABLE_BUTTON_Y) as [keyof typeof STABLE_BUTTON_Y, number][]) {
    const c = geometry.buttons[id]
    expect(c, `${id} 里应该是皮肤的按钮图`).not.toBeNull()
    expect(Math.abs(c!.y - (geometry.menu.top + geometry.menu.height * y)), `${id} 的中心在画面高的 ${y.toFixed(4)}`).toBeLessThan(2)
    const got = pixel(c!.x, c!.y)
    expect(nearRgb(got, STABLE_BUTTON_RGB[id]), `${id} 中心的屏幕像素应是皮肤按钮的颜色，实际 ${got.join(',')}`).toBe(true)
  }
  // 铺底：按钮之外的一点（左上 10%）是 pause-overlay 的颜色（不透明，盖在压暗的游玩画面上）。
  const bg = pixel(geometry.menu.left + geometry.menu.width * 0.1, geometry.menu.top + geometry.menu.height * 0.1)
  expect(nearRgb(bg, STABLE_OVERLAY_RGB), `铺底像素应是 pause-overlay 的颜色，实际 ${bg.join(',')}`).toBe(true)

  // 皮肤按钮照常可点：退出回到选歌页。
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('playfield-stage')).toBeHidden()

  // 切到对齐 lazer：暂停层回到原生（没有皮肤铺底，按钮里没有图）。
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-legacy-fidelity').click()
  await page.getByTestId('settings-skin-legacy-fidelity-option-lazer').click()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await startOsuAndPause(page)
  const native = await page.evaluate(() => ({
    background: document.querySelectorAll('[data-testid="pause-stable-background"]').length,
    images: document.querySelectorAll('[data-testid="pause-menu"] .menu-button img').length,
    title: getComputedStyle(document.querySelector('#pause-menu-title')!).position,
  }))
  expect(native).toEqual({ background: 0, images: 0, title: 'static' })

  expect(errors, `stable 暂停层流程有页面错误:\n${errors.join('\n')}`).toEqual([])
})
