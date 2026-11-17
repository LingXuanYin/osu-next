// 146：osu! 的恢复确认门在「暂停前最后一帧光标是隐藏的、或光标不在游玩区内」时直接放行，不出门（E2E）。合同：`.scratch/rebuild/issues/146-resume-gate-auto-resume.md` 文末分诊。
//
// 官方（pinned-b11b274d）：
//   osu.Game.Rulesets.Osu/UI/OsuResumeOverlay.cs:67-73  `PopIn`：`GameplayCursor.LastFrameState == Hidden` 或光标中心不在 drawableRuleset 内 → `Resume()`，不出门
//   osu.Game/Rulesets/UI/GameplayCursorContainer.cs:12-23  `LastFrameState` = 暂停前最后一帧的真实可见性
//   osu.Game/Graphics/Cursor/GlobalCursorDisplay.cs:60-91   隐藏条件：从未有鼠标来源 / 最近来源是触屏且「触屏时显示光标」关着 / 悬停的是别的光标提供者
// 只有 osu! 有这个分支；taiko / catch / mania 的倒数门官方没有，不在这里测。
//
// 运行：node tools/local/e2e.mjs c-play4 42815 --gpu tests/146-resume-gate-skip.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { mapOsz17c, playGeometry, readCursor, startPlay17c } from './helpers/osu17c-fixtures'
import { installFocusStub } from './helpers/loader16b'

/** 页内记下 `data-play-state` 经过的每一个值（门只出现一瞬也不会漏）。 */
async function recordPlayStates(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __146States: string[] }
    const host = document.querySelector('[data-testid="gameplay"]') as HTMLElement
    w.__146States = [host.dataset.playState ?? '']
    new MutationObserver(() => w.__146States.push(host.dataset.playState ?? '')).observe(host, { attributes: true, attributeFilter: ['data-play-state'] })
  })
}

const playStates = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __146States: string[] }).__146States)

/** 不经 `startPlay17c`（它会把指针停到视口左缘）：点「开始」之后指针一动不动，游玩屏里从来没收到过指针事件。 */
async function startPlayWithoutMovingPointer(page: Page, setId: number): Promise<void> {
  await installFocusStub(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `146-${setId}.osz`, mimeType: 'application/octet-stream', buffer: mapOsz17c(5, setId, '146') })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
}

/** Esc 暂停，再 Esc（暂停层上的返回键 = 继续）。 */
async function pauseAndContinueByKeyboard(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.keyboard.press('Escape')
}

test.describe('146：恢复门的放行', () => {
  test('指针在游玩区内：照旧出门（要点橙色光标才继续）', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await installFocusStub(page)
    const play = await startPlay17c(page, mapOsz17c(5, 146001, '146'), 'c146a')
    const inside = play.toClient(200, 140)
    await page.mouse.move(inside.x - 3, inside.y - 3)
    await page.mouse.move(inside.x, inside.y)
    await page.waitForTimeout(600)
    await recordPlayStates(page)
    await pauseAndContinueByKeyboard(page)
    await expect(page.getByTestId('resume-gate')).toBeVisible()
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'resumeGate')
    expect(errors).toEqual([])
  })

  test('第 4 条键盘回归：指针在游玩区内、用键盘 Esc 暂停再 Esc 继续，门里游玩光标立即可见、就在真实指针处，不用先动鼠标', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await installFocusStub(page)
    const play = await startPlay17c(page, mapOsz17c(5, 146002, '146'), 'c146b')
    const inside = play.toClient(220, 150)
    await page.mouse.move(inside.x - 3, inside.y - 3)
    await page.mouse.move(inside.x, inside.y)
    await page.waitForTimeout(600)
    await pauseAndContinueByKeyboard(page)
    await expect(page.getByTestId('resume-gate')).toBeVisible()
    await expect.poll(async () => (await readCursor(page)).cursor.alpha, { timeout: 5000, message: '门里游玩光标淡入到 1' }).toBeGreaterThan(0.99)
    const c = (await readCursor(page)).cursor
    expect(c.visible).toBe(true)
    const at = { x: c.x + play.box.left, y: c.y + play.box.top }
    expect(Math.hypot(at.x - inside.x, at.y - inside.y), `游玩光标 (${at.x}, ${at.y}) 在真实指针 (${inside.x}, ${inside.y}) 处`).toBeLessThan(2)
    expect(errors).toEqual([])
  })

  test('游玩屏里指针从来没动过（光标从未出现）：Esc 暂停再 Esc 继续，不出门，直接回到 playing，时钟继续走', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await startPlayWithoutMovingPointer(page, 146003)
    await recordPlayStates(page)
    const before = (await readCursor(page)).trackTimeMs
    await pauseAndContinueByKeyboard(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 3000 })
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await expect(page.getByTestId('resume-gate')).toHaveCount(0)
    expect(await playStates(page), '从暂停直接回到 playing，中间没有 resumeGate').not.toContain('resumeGate')
    await expect.poll(async () => (await readCursor(page)).trackTimeMs, { timeout: 5000, message: '时钟在走' }).toBeGreaterThan(before)
    expect(errors).toEqual([])
  })

  test('最近输入是触屏、且「触屏时显示光标」关着：光标是隐藏的，Esc 暂停再 Esc 继续直接放行', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await installFocusStub(page)
    const play = await startPlay17c(page, mapOsz17c(5, 146004, '146'), 'c146d')
    const inside = play.toClient(200, 140)
    await page.mouse.move(inside.x, inside.y)
    await page.waitForTimeout(300)
    // 一次触屏指针事件落在游玩区内（游玩屏据 `pointerType` 记下最近一次输入是触屏）。
    await page.evaluate(
      ({ x, y }) => {
        const stage = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
        stage.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y, pointerType: 'touch', pointerId: 7, isPrimary: true }))
      },
      { x: inside.x, y: inside.y },
    )
    await page.waitForTimeout(300)
    await recordPlayStates(page)
    await pauseAndContinueByKeyboard(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 3000 })
    expect(await playStates(page), '触屏最后输入：直接放行').not.toContain('resumeGate')
    expect(errors).toEqual([])
  })

  test('指针在游玩区外：直接放行（游玩区没有铺满视口时才有这样的点）', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await installFocusStub(page)
    const play = await startPlay17c(page, mapOsz17c(5, 146005, '146'), 'c146e')
    const viewport = page.viewportSize()!
    const stage = (await playGeometry(page)).box
    const outside =
      stage.left > 6 ? { x: stage.left / 2, y: viewport.height / 2 } : stage.top > 6 ? { x: viewport.width / 2, y: stage.top / 2 } : stage.left + stage.width < viewport.width - 6 ? { x: (stage.left + stage.width + viewport.width) / 2, y: viewport.height / 2 } : stage.top + stage.height < viewport.height - 6 ? { x: viewport.width / 2, y: (stage.top + stage.height + viewport.height) / 2 } : null
    test.skip(outside === null, `游玩区 (${stage.left}, ${stage.top}, ${stage.width}×${stage.height}) 铺满视口 ${viewport.width}×${viewport.height}，没有区外的点`)
    void play
    await page.mouse.move(outside!.x - 2, outside!.y - 2)
    await page.mouse.move(outside!.x, outside!.y)
    await page.waitForTimeout(400)
    await recordPlayStates(page)
    await pauseAndContinueByKeyboard(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 3000 })
    expect(await playStates(page)).not.toContain('resumeGate')
    expect(errors).toEqual([])
  })
})
