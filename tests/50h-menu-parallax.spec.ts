// 50h：菜单视差（官方「用户界面 → 通用 → 视差」，`OsuSetting.MenuParallax`）端到端。
//
// 运行：node tools/local/e2e.mjs c-menu2 42881 --gpu tests/50h-menu-parallax.spec.ts
//
// 读数：挂视差的内容元素的计算样式 `transform`（`matrix(s, 0, 0, s, x, y)`：缩放与偏移，画到屏幕上的就是它）——
//   主菜单背景 `menu-background-parallax`、主菜单按钮容器 `menu-buttons-parallax`、选歌页背景 `song-select-background-parallax`；
//   游玩背景在 Pixi 里，读 `window.__owBackdropState().parallax`（`Backdrop.getState`，这一帧作用在背景根节点上的偏移与缩放）。
// 预测值只用官方常数与公式（pinned-b11b274d `ParallaxContainer.cs:79-94`，本文件独立抄写，不 import 产品）：
//   偏移 = sign(r) · (1 − 0.999^|r|) · 半尺寸 · amount，r = 光标相对容器中心的偏移 ÷ 官方单位（min(宽 / 1024, 高 / 768) 像素）；
//   缩放 1 + |amount|；关闭时位置 1000 ms OutQuint 回 0（剩 (1 − t / 1000)^5），缩放保持；开机时就是关的，缩放留在 1。
//   amount：背景 0.02 × 当前屏系数（缺省 1，游玩 0.1；OsuScreenStack.cs:66-67、Player.cs:69），主菜单按钮容器 0.01（MainMenu.cs:145-147）。
//
// 拔线（先红后绿：本 spec 先在没有本票改动的集成分支上跑红，见报告；下面是逐条接线对应的用例）：
//   u1 `MainMenu.svelte` 背景内容层的 `use:backgroundParallaxContent` ⇒ P1 红；
//   u2 `MainMenu.svelte` 按钮容器的 `use:menuButtonsParallaxContent` ⇒ P1、P3 红；
//   u3 `BackgroundImageLayer.svelte` 的 `use:backgroundParallaxContent` ⇒ P2 红；
//   u4 `App.svelte` 按当前屏设 amount 的 `$effect` ⇒ P4 红（游玩里仍是 1.02）；
//   u5 `Gameplay.svelte` 建 `GameplayScene` 时注入 `parallax: () => backgroundParallax.frame()` ⇒ P4 红（缩放停在 1）；
//   u6 `SettingsScreen.svelte` 视差复选的 `setSetting` ⇒ P3 红。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial, gotoSongSelect, revealToolbar } from './helpers/navigation'
import { buildFixtureOsz, grayPng, startFixture } from './helpers/framebuffer36c'
import { centreOf, readLogoFrame } from './helpers/sharedLogo05e'
import { readScreenUnit } from './helpers/screenUnit117'

/** 设置写回的防抖（100 ms，`store.ts`）之后再留余量（同 `tests/17e-menu-cursor.spec.ts`）。 */
const PERSIST_WAIT_MS = 600

interface Transform {
  scale: number
  x: number
  y: number
}

/** 官方目标偏移（像素）。`container` 是视差容器在屏上的矩形；只给宽高时左上角在视口原点（容器是视口）。 */
function predicted(
  container: { left?: number; top?: number; width: number; height: number },
  pointer: { x: number; y: number },
  amount: number,
): { x: number; y: number } {
  const unit = Math.min(container.width / 1024, container.height / 768)
  const axis = (p: number, size: number): number => {
    const r = (p - size / 2) / unit
    return Math.sign(r) * (1 - 0.999 ** Math.abs(r)) * (size / 2) * amount
  }
  return { x: axis(pointer.x - (container.left ?? 0), container.width), y: axis(pointer.y - (container.top ?? 0), container.height) }
}

/**
 * 131：工具栏全显时主菜单的屏幕区域（工具栏以下 W × (H − 40·s1)）。官方主菜单的按钮容器在主菜单屏里、背景在背景屏幕栈里，
 * 两者都在 `ScreenOffsetContainer` 里（`OsuGame.cs:1103-1115`，顶部内边距 = 工具栏占的高度，`:1722`），视差容器就是这块区域，不是整个视口。
 */
function screenArea(vp: { width: number; height: number }): { left: number; top: number; width: number; height: number } {
  const t = 40 * Math.min(vp.width / 1024, vp.height / 768)
  return { left: 0, top: t, width: vp.width, height: vp.height - t }
}

async function readTransform(page: Page, testid: string): Promise<Transform | null> {
  return page.getByTestId(testid).evaluate((el) => {
    const t = getComputedStyle(el).transform
    const m = /^matrix\(([^)]+)\)$/.exec(t)
    if (!m) return null
    const [a, , , , e, f] = m[1]!.split(',').map(Number)
    return { scale: a!, x: e!, y: f! }
  })
}

/** 等内容层走到预测的缩放与偏移（缩放按 1000 ms OutQuint 逼近，要等一两秒）。 */
async function expectTransform(page: Page, testid: string, expected: Transform, message: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const t = await readTransform(page, testid)
        if (!t) return `${testid} 没有视差变换`
        const ok = Math.abs(t.scale - expected.scale) <= 2e-5 && Math.abs(t.x - expected.x) <= 0.02 && Math.abs(t.y - expected.y) <= 0.02
        return ok ? 'ok' : `实测 ${JSON.stringify(t)}，期望 ${JSON.stringify(expected)}`
      },
      { timeout: 10_000, message },
    )
    .toBe('ok')
}

function expectNoOffset(t: Transform, message: string): void {
  expect(Math.abs(t.x) + Math.abs(t.y), `${message}：实测偏移 (${t.x}, ${t.y})`).toBeLessThan(1e-9)
}

async function moveMouse(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x, y, { steps: 4 })
}

async function openSettings(page: Page): Promise<void> {
  await revealToolbar(page) // 118 A-03：主菜单 Initial 态工具栏收着（官方 `ButtonSystem.cs:462-475`），刷新后回到的就是 Initial；先叫出来再点（已在显示时什么也不做）
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// P1 主菜单：背景 0.02、按钮容器 0.01；光标从中心到右下角、再到左上角
// ───────────────────────────────────────────────────────────────────────────────────────────
test('P1 主菜单：光标在中心时不偏；移到右下角，背景向右下偏、缩放 1.02，按钮容器缩放 1.01；移到左上角两者都向左上偏', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  const vp = page.viewportSize()!

  const area = screenArea(vp)
  await moveMouse(page, area.width / 2, area.top + area.height / 2)
  await expectTransform(page, 'menu-background-parallax', { scale: 1.02, x: 0, y: 0 }, '光标在中心：背景不偏、缩放 1.02')
  await expectTransform(page, 'menu-buttons-parallax', { scale: 1.01, x: 0, y: 0 }, '光标在中心：按钮容器不偏、缩放 1.01')

  const corner = { x: vp.width - 1, y: vp.height - 1 }
  await moveMouse(page, corner.x, corner.y)
  await page.waitForTimeout(300)
  const bg = predicted(area, corner, 0.02)
  expect(bg.x, '预测值本身朝右下').toBeGreaterThan(1)
  expect(bg.y).toBeGreaterThan(1)
  await expectTransform(page, 'menu-background-parallax', { scale: 1.02, ...bg }, '右下角：背景向右下偏')
  await expectTransform(page, 'menu-buttons-parallax', { scale: 1.01, ...predicted(area, corner, 0.01) }, '右下角：按钮容器向右下偏')
  // logo 不在按钮容器里，由按钮系统里的占位每帧把位置带过去（`ButtonSystem.cs:104`、`:496`，`LogoTrackingContainer.StartTracking` 只同步位置）：
  // 占位在视差内容层里，屏幕上的宽 = 版式宽（球径 / 0.94 × 0.74，`ButtonSystem.cs:134`）× 1.01；logo 圆心跟着占位，直径仍是 TopLevel 的球径，不乘 1.01。
  const u = await readScreenUnit(page) // 117（A-01）：主菜单几何是官方屏幕单位
  // 134：TopLevel 球径 = 贴图 460 × 0.94 × 0.5 = 216.2 个单位（`OsuLogo.cs:42`、`ButtonSystem.cs:514`），此前写的是 100。
  const TOP_LEVEL_BALL = 460 * 0.94 * 0.5
  await expect
    .poll(
      async () => {
        const frame = await readLogoFrame(page)
        const facade = await centreOf(page, 'menu-logo-facade')
        const ok =
          Math.abs(frame.cx - facade.cx) <= 1 &&
          Math.abs(frame.cy - facade.cy) <= 1 &&
          Math.abs(frame.diameter - TOP_LEVEL_BALL * u) <= 0.5 &&
          Math.abs(facade.width - ((TOP_LEVEL_BALL * u) / 0.94) * 0.74 * 1.01) <= 0.3
        return ok ? 'ok' : `logo ${JSON.stringify(frame)}，占位 ${JSON.stringify(facade)}`
      },
      { timeout: 5_000, message: '右下角：logo 跟着视差里的占位走，直径不随按钮容器缩放' },
    )
    .toBe('ok')

  await moveMouse(page, 0, 0)
  await page.waitForTimeout(300)
  const topLeft = predicted(area, { x: 0, y: 0 }, 0.02)
  expect(topLeft.x).toBeLessThan(-1)
  await expectTransform(page, 'menu-background-parallax', { scale: 1.02, ...topLeft }, '左上角：背景向左上偏')
  await expectTransform(page, 'menu-buttons-parallax', { scale: 1.01, ...predicted(area, { x: 0, y: 0 }, 0.01) }, '左上角：按钮容器向左上偏')
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// P2 选歌页：背景与主菜单同一份视差（背景栈只有一个），amount 0.02
// ───────────────────────────────────────────────────────────────────────────────────────────
test('P2 选歌页：光标从中心移到右下角，背景向右下偏、缩放 1.02', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const vp = page.viewportSize()!
  await moveMouse(page, vp.width / 2, vp.height / 2)
  await expectTransform(page, 'song-select-background-parallax', { scale: 1.02, x: 0, y: 0 }, '光标在中心：背景不偏、缩放 1.02')
  const corner = { x: vp.width - 1, y: vp.height - 1 }
  await moveMouse(page, corner.x, corner.y)
  await page.waitForTimeout(300)
  await expectTransform(page, 'song-select-background-parallax', { scale: 1.02, ...predicted(vp, corner, 0.02) }, '右下角：背景向右下偏')
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// P3 关掉设置：偏移 1000 ms OutQuint 回 0、缩放不变、不再跟光标；刷新后仍是关（开机时就是关的：缩放 1）
// ───────────────────────────────────────────────────────────────────────────────────────────
interface Sample {
  t: number
  checked: boolean
  bg: Transform | null
  buttons: Transform | null
}

test('P3 关掉视差：偏移约 1000 ms 内按 OutQuint 回到 0，缩放保持 1.02 / 1.01，之后不跟光标；刷新后设置仍是关，开机即关时缩放为 1', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await openSettings(page)
  const toggle = page.getByTestId('settings-menu-parallax-toggle')
  await toggle.scrollIntoViewIfNeeded()
  await expect(toggle, '缺省开（OsuConfigManager.cs:135）').toBeChecked()
  // 抽屉推屏走完、缩放走到 1.02 之后，把光标停在复选框上：偏移收敛到一个稳定的非零值，关掉的那一刻就从这里回零。
  await page.waitForTimeout(1500)
  const box = (await toggle.boundingBox())!
  await moveMouse(page, box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(400)

  // 页内逐帧采样（rAF）：复选框状态与两个内容层的变换。
  await page.evaluate(() => {
    const w = window as unknown as { __ow50hSamples: Sample[]; __ow50hStop: boolean }
    w.__ow50hSamples = []
    w.__ow50hStop = false
    const read = (id: string): Transform | null => {
      const el = document.querySelector(`[data-testid="${id}"]`)
      const m = el ? /^matrix\(([^)]+)\)$/.exec(getComputedStyle(el).transform) : null
      if (!m) return null
      const [a, , , , e, f] = m[1]!.split(',').map(Number)
      return { scale: a!, x: e!, y: f! }
    }
    const input = document.querySelector('[data-testid="settings-menu-parallax-toggle"]') as HTMLInputElement
    const step = (ts: number): void => {
      w.__ow50hSamples.push({ t: ts, checked: input.checked, bg: read('menu-background-parallax'), buttons: read('menu-buttons-parallax') })
      if (!w.__ow50hStop) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  })
  await page.waitForTimeout(200)
  // 原地点下（光标不动）。
  await page.mouse.down()
  await page.mouse.up()
  await expect(toggle).not.toBeChecked()
  await page.waitForTimeout(1600)
  const samples = await page.evaluate(() => {
    const w = window as unknown as { __ow50hSamples: unknown[]; __ow50hStop: boolean }
    w.__ow50hStop = true
    return w.__ow50hSamples
  }) as Sample[]

  const offIndex = samples.findIndex((s) => !s.checked)
  expect(offIndex, '采样里看得到关掉的那一刻').toBeGreaterThan(0)
  const t0 = samples[offIndex]!.t
  const before = samples[offIndex - 1]!
  const x0 = before.bg!.x
  const y0 = before.bg!.y
  expect(Math.hypot(x0, y0), '关掉之前背景确有偏移（光标停在左侧的复选框上）').toBeGreaterThan(1)
  const margin = 70 // 采样与写入可能差一帧（本机 32 Hz），再加关掉那一刻的一帧
  for (const s of samples.slice(offIndex + 2)) {
    const dt = s.t - t0
    expect(s.bg!.scale, `t=${dt.toFixed(0)} 背景缩放保持 1.02`).toBeCloseTo(1.02, 6)
    expect(s.buttons!.scale, `t=${dt.toFixed(0)} 按钮容器缩放保持 1.01`).toBeCloseTo(1.01, 6)
    if (dt >= 1000 + margin) {
      expectNoOffset(s.bg!, `t=${dt.toFixed(0)} 背景已回到 0`)
      expectNoOffset(s.buttons!, `t=${dt.toFixed(0)} 按钮容器已回到 0`)
    } else if (dt >= margin) {
      const hi = Math.abs(x0) * (1 - Math.max(0, dt - margin) / 1000) ** 5 + 0.02
      const lo = Math.abs(x0) * (1 - Math.min(1000, dt + margin) / 1000) ** 5 - 0.02
      const ax = Math.abs(s.bg!.x)
      expect(ax, `t=${dt.toFixed(0)}：|x| 在 OutQuint 回零曲线上（${lo.toFixed(3)}..${hi.toFixed(3)}）`).toBeLessThanOrEqual(hi)
      expect(ax, `t=${dt.toFixed(0)}：不是瞬间归零`).toBeGreaterThanOrEqual(lo)
    }
  }
  expect(samples.at(-1)!.t - t0, '采样覆盖了整段回零').toBeGreaterThan(1000 + margin)

  // 关着时不跟光标。
  const vp = page.viewportSize()!
  await moveMouse(page, vp.width - 1, vp.height - 1)
  await page.waitForTimeout(400)
  const offBg = (await readTransform(page, 'menu-background-parallax'))!
  const offButtons = (await readTransform(page, 'menu-buttons-parallax'))!
  expect(offBg.scale).toBeCloseTo(1.02, 6)
  expectNoOffset(offBg, '关着时背景不跟光标')
  expect(offButtons.scale).toBeCloseTo(1.01, 6)
  expectNoOffset(offButtons, '关着时按钮容器不跟光标')

  // 刷新：设置仍是关；开机时就是关的——官方 `ValueChanged +=` 不在绑定时回调（ParallaxContainer.cs:53），缩放留在 1、不偏。
  await page.waitForTimeout(PERSIST_WAIT_MS)
  await gotoMainMenuInitial(page)
  await moveMouse(page, vp.width - 1, vp.height - 1)
  await page.waitForTimeout(600)
  const reloadedBg = (await readTransform(page, 'menu-background-parallax'))!
  const reloadedButtons = (await readTransform(page, 'menu-buttons-parallax'))!
  expect(reloadedBg.scale, '刷新后：背景缩放 1').toBe(1)
  expectNoOffset(reloadedBg, '刷新后：背景不偏')
  expect(reloadedButtons.scale, '刷新后：按钮容器缩放 1').toBe(1)
  expectNoOffset(reloadedButtons, '刷新后：按钮容器不偏')
  await openSettings(page)
  await expect(page.getByTestId('settings-menu-parallax-toggle'), '刷新后设置仍是关').not.toBeChecked()

  // 重新打开：又开始跟光标，缩放走向 1.02。
  await page.getByTestId('settings-menu-parallax-toggle').check()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
  const corner = { x: vp.width - 1, y: vp.height - 1 }
  await moveMouse(page, corner.x, corner.y)
  await expectTransform(page, 'menu-background-parallax', { scale: 1.02, ...predicted(screenArea(vp), corner, 0.02) }, '重新打开后背景照常视差') // 工具栏此刻显示着（`openSettings` 里叫出来的）
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// P4 游玩：背景的缩放为 1 + 0.02 × 0.1 = 1.002（Player.cs:69）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('P4 游玩中背景（Pixi）的缩放为 1.002', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startFixture(page, buildFixtureOsz({ title: '50h parallax', background: grayPng(128) }), '50h-parallax.osz')
  await expect
    .poll(
      async () => {
        const p = await page.evaluate(() => (window as unknown as { __owBackdropState?: () => { parallax?: Transform } }).__owBackdropState?.()?.parallax ?? null)
        if (!p) return '没有 parallax 读数'
        return Math.abs(p.scale - 1.002) <= 2e-5 ? 'ok' : `缩放 ${p.scale}`
      },
      { timeout: 10_000, message: '游玩背景缩放应走到 1.002' },
    )
    .toBe('ok')
  expect(errors).toEqual([])
})
