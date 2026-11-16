// 128：osu! 恢复确认门期间显示游玩光标、收起菜单光标（官方 `OsuResumeOverlay.cs:82-83`）。
//
// 运行：node tools/local/e2e.mjs c-cursor 42750 --gpu tests/128-resume-gate-cursor.spec.ts
//
// 官方：门出现时 `PopIn` 把原游玩光标 `Hide()`，门里另起一个 `OsuCursorContainer`（`localCursorContainer`）跟着指针；门显示时 `LocalCursor` 返回它，
// 所以 `GlobalCursorDisplay` 用它、菜单光标收起（`OsuResumeOverlay.cs:25`、`:82-83`）。放行后 `PopOut` 里 `ActiveCursor.Show()`、门内光标 `Expire`。
// 本仓：游玩光标画在渲染器里（钩子 `__owOsuCursorLayer`，画布像素），菜单光标是应用级的（钩子 `__owMenuCursor`，视口像素）。
//
// 拔线（先红后绿由上面一层的单测与本文件的先红满足，不另建副本）：
//   g1 `ResumeGate.svelte` 的 `registerProvider` ⇒ 「菜单光标收起」红；
//   g2 `Gameplay.svelte` 的 `setLiveCursorPosition` ⇒ 「游玩光标跟着指针」红；
//   g3 `Gameplay.svelte` 的 `resumeGateRef?.cursorProvided()` ⇒ 「游玩光标显示」红。

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { mapOsz17c, readCursor, readMenuCursor, startPlay17c } from './helpers/osu17c-fixtures'
import { installFocusStub } from './helpers/loader16b'

const ART = process.env.OW_ARTIFACT_DIR

async function shot(page: Page, name: string): Promise<void> {
  if (!ART) return
  mkdirSync(ART, { recursive: true })
  await page.getByTestId('gameplay').screenshot({ path: join(ART, name) })
}

/** 游玩光标这一帧的读数换成视口坐标（与 `page.mouse` 同一个坐标系），舞台左上角由调用方给。 */
async function gameplayCursorClient(page: Page, stage: { left: number; top: number }): Promise<{ visible: boolean; x: number; y: number; alpha: number }> {
  const c = (await readCursor(page)).cursor
  return { visible: c.visible, x: c.x + stage.left, y: c.y + stage.top, alpha: c.alpha }
}

test('128：恢复门期间游玩光标显示并跟着指针走，菜单光标收起；放行后游玩光标留在指针处、菜单光标不回来', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  const play = await startPlay17c(page, mapOsz17c(5, 128001, '128'), 'c128')
  const stage = { left: play.box.left, top: play.box.top }

  // 暂停前指针在游玩区左上，橙色光标会出现在这里。
  const orangeAt = play.toClient(200, 140)
  await page.mouse.move(orangeAt.x - 3, orangeAt.y - 3)
  await page.mouse.move(orangeAt.x, orangeAt.y)
  await page.waitForTimeout(600)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  // 游玩屏里最近一次输入不是鼠标时菜单光标收起（官方 `Player.HideMenuCursorOnNonMouseInput`）：Esc 之后先动一下鼠标，菜单光标才会回来。
  const resumeBtn = (await page.getByTestId('pause-resume').boundingBox())!
  const start = { x: resumeBtn.x + resumeBtn.width / 2, y: resumeBtn.y + resumeBtn.height / 2 }
  await page.mouse.move(start.x - 5, start.y - 5)
  await page.mouse.move(start.x, start.y)

  // 暂停菜单盖着：游玩光标收起、菜单光标在（沿用现状，作对照）。
  await expect.poll(async () => (await readCursor(page)).cursor.alpha, { timeout: 5000, message: '暂停菜单上游玩光标淡出' }).toBeLessThan(0.1)
  await expect.poll(async () => (await readMenuCursor(page)).alpha, { timeout: 5000, message: '暂停菜单上菜单光标显示' }).toBeGreaterThan(0.99)

  await page.mouse.down()
  await page.mouse.up()
  await expect(page.getByTestId('resume-gate')).toBeVisible()
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'resumeGate')

  // 门出现、指针停在「继续」按钮原来的位置（没动）：游玩光标显示（淡入 450 ms 之内走完），菜单光标收起。
  await expect.poll(async () => (await readCursor(page)).cursor.alpha, { timeout: 5000, message: '门里游玩光标淡入到 1' }).toBeGreaterThan(0.99)
  await expect.poll(async () => (await readMenuCursor(page)).alpha, { timeout: 5000, message: '门里菜单光标收起' }).toBeLessThan(0.01)
  const atGate = await gameplayCursorClient(page, stage)
  expect(atGate.visible).toBe(true)
  expect(Math.hypot(atGate.x - start.x, atGate.y - start.y), `门出现时游玩光标 (${atGate.x}, ${atGate.y}) 在指针 (${start.x}, ${start.y}) 处`).toBeLessThan(2)

  // 指针在门里移动：游玩光标跟着，游玩时间不走，门仍在。
  const trackBefore = (await readCursor(page)).trackTimeMs
  for (const [dx, dy] of [
    [260, 40],
    [420, 200],
    [120, 300],
  ] as const) {
    const to = { x: start.x + dx, y: start.y + dy }
    await page.mouse.move(to.x, to.y, { steps: 4 })
    await expect
      .poll(async () => {
        const c = await gameplayCursorClient(page, stage)
        return Math.hypot(c.x - to.x, c.y - to.y)
      }, { timeout: 3000, message: `游玩光标应跟到 (${to.x}, ${to.y})` })
      .toBeLessThan(2)
  }
  expect((await readMenuCursor(page)).alpha, '指针移动时菜单光标仍是收起的').toBeLessThan(0.01)
  const trackAfter = (await readCursor(page)).trackTimeMs
  expect(trackAfter, '门期间游玩时间不走（光标跟随不推进时钟）').toBe(trackBefore)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'resumeGate')
  await shot(page, '128-gate-cursor-follow.png')

  // 点橙色光标放行；门淡出的 500 ms 里游玩光标一直在指针处、菜单光标不先闪回来。
  const orange = (await page.getByTestId('resume-cursor').boundingBox())!
  const target = { x: orange.x + orange.width / 2, y: orange.y + orange.height / 2 }
  await page.mouse.move(target.x, target.y, { steps: 4 })
  await expect(page.getByTestId('resume-cursor')).toHaveAttribute('data-hovered', 'true')
  await page.mouse.down()
  await page.mouse.up()
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 3000 })
  const menuAlphaDuringOutro: number[] = []
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(60)
    menuAlphaDuringOutro.push((await readMenuCursor(page)).alpha)
    const c = await gameplayCursorClient(page, stage)
    expect(c.visible, '放行后游玩光标仍在').toBe(true)
    expect(c.alpha, '放行后游玩光标不淡出').toBeGreaterThan(0.99)
    expect(Math.hypot(c.x - target.x, c.y - target.y), `放行后游玩光标 (${c.x}, ${c.y}) 仍在指针 (${target.x}, ${target.y}) 处`).toBeLessThan(2)
  }
  expect(Math.max(...menuAlphaDuringOutro), `门淡出期间菜单光标没有闪回来：${menuAlphaDuringOutro.join(', ')}`).toBeLessThan(0.01)
  await expect(page.getByTestId('resume-gate')).toHaveCount(0, { timeout: 3000 })

  // 门没了：游玩区接管，之后指针移动，游玩光标走正常通道跟着。
  const after = { x: target.x + 40, y: target.y + 30 }
  await page.mouse.move(after.x, after.y, { steps: 3 })
  await expect
    .poll(async () => {
      const c = await gameplayCursorClient(page, stage)
      return Math.hypot(c.x - after.x, c.y - after.y)
    }, { timeout: 3000, message: '放行之后游玩光标跟着真实输入走' })
    .toBeLessThan(2)
  expect((await readMenuCursor(page)).alpha, '游玩中菜单光标仍收起').toBeLessThan(0.01)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------- 截图（只在设了 OW_ARTIFACT_DIR 时跑：视觉验证用，不是门禁）

for (const vp of [
  { w: 1280, h: 720 },
  { w: 1920, h: 1080 },
  { w: 1024, h: 768 },
] as const) {
  test.describe(`截图 ${vp.w}x${vp.h} DPR 2`, () => {
    test.use({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 2 })
    test.skip(!ART, '截图只在设了 OW_ARTIFACT_DIR 时跑')

    test('恢复门里：游玩光标（指针处）与橙色光标（暂停前位置）同屏', async ({ page }) => {
      test.setTimeout(120_000)
      await installFocusStub(page)
      const play = await startPlay17c(page, mapOsz17c(5, 128001, '128'), 'c128')
      const orangeAt = play.toClient(200, 140)
      await page.mouse.move(orangeAt.x - 3, orangeAt.y - 3)
      await page.mouse.move(orangeAt.x, orangeAt.y)
      await page.waitForTimeout(600)
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('pause-menu')).toBeVisible()
      const btn = (await page.getByTestId('pause-resume').boundingBox())!
      await page.mouse.move(btn.x + btn.width / 2 - 5, btn.y + btn.height / 2 - 5)
      await page.mouse.move(btn.x + btn.width / 2, btn.y + btn.height / 2)
      await page.mouse.down()
      await page.mouse.up()
      await expect(page.getByTestId('resume-gate')).toBeVisible()
      // 指针挪到游玩区右侧一处空地，慢慢划一小段让拖尾出来；橙色光标缩回需要 1000 ms。
      const stage = { left: play.box.left, top: play.box.top }
      const to = { x: stage.left + play.box.width * 0.68, y: stage.top + play.box.height * 0.62 }
      await page.mouse.move(to.x - 90, to.y - 40, { steps: 6 })
      await page.mouse.move(to.x, to.y, { steps: 6 })
      await page.waitForTimeout(1300)
      const tag = `${vp.w}x${vp.h}`
      await shot(page, `128-gate-${tag}-full.png`)
      const orange = (await page.getByTestId('resume-cursor').boundingBox())!
      const clip = (cx: number, cy: number, half: number) => ({ x: Math.max(0, cx - half), y: Math.max(0, cy - half), width: half * 2, height: half * 2 })
      await page.screenshot({ path: join(ART!, `128-gate-${tag}-live-cursor.png`), clip: clip(to.x, to.y, 90) })
      await page.screenshot({ path: join(ART!, `128-gate-${tag}-orange-cursor.png`), clip: clip(orange.x + orange.width / 2, orange.y + orange.height / 2, 90) })
    })
  })
}
