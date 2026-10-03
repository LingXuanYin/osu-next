import { expect, type Page } from '@playwright/test'

// 端到端"进到选歌页"的唯一入口（2026-09-13 leader，第 5 批前置；2026-09-23 05b 号票接管落地）。
//
// 背景：05b 号票把应用首屏从选歌页换成主菜单（加载 → Intro → 主菜单 → 开始游玩 → 选歌页）。
// 在此之前全部既有 spec 都是 `page.goto('/')` 之后直接当自己站在选歌页上——首屏一换，每一条都会断。
// 收成一个 helper 之后，首屏怎么变只改这一处。
//
// **两头兼容**（05b 落地当天，别的道的构建可能还没有主菜单）：先等「选歌页 / 主菜单 / Intro」三者
// 之一出现，不预设是哪一个——旧构建（没有主菜单）只会渲染选歌页，行为与此前完全一致；新构建
// （有主菜单）会先看到 Intro 或直接看到主菜单（两次调用之间 Intro 也可能已经播完）。
//
// 契约：返回时选歌页已经可见（`data-testid="song-select"`）。调用前装的 `addInitScript` / 控制台收集器照常生效。
// 需要停在主菜单或别的首屏状态的用例不要用它，直接写自己的导航。

export async function gotoSongSelect(page: Page): Promise<void> {
  await page.goto('/')

  const anyFirstScreen = page.locator('[data-testid="song-select"], [data-testid="main-menu"], [data-testid="intro-screen"]')
  await expect(anyFirstScreen.first()).toBeVisible()

  if (await page.getByTestId('song-select').isVisible()) return // 旧构建（或本来就已经在选歌页），行为不变。

  // Intro 不可跳过——`IntroScreen.cs`/`IntroTriangles.cs`（`$OW_REF_ROOT/osu` @ pinned-b11b274d）
  // 通篇没有任何点击/按键跳过处理，只能等它自己播完、`App.svelte` 自动切到主菜单
  // （`src/screens/menu/introTimeline.ts` 的 `INTRO_TOTAL_MS = 3000`，这里给足余量）。
  if (await page.getByTestId('intro-screen').isVisible()) {
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  }

  // 真实入口：点 logo 展开 → 点「开始游玩」→ 落到选歌页（`MainMenu.svelte` 的两态状态机）。
  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-play').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
}

/**
 * 修复轮 2（leader 裁定 2026-09-23 item 11）：点工具栏「首页」之后回到选歌页的两头兼容 helper。
 *
 * 背景：05b 之前，工具栏「首页」入口直接回选歌页；05b 落地后它回的是真正的主菜单
 * （`App.svelte` `handleToolbarHome()`：`screen = { name: 'menu' }`，票面验收 8）——既有 spec
 * 里"点首页、断言 song-select 可见"的裸写法在新构建下会在主菜单卡住等不到选歌页。
 *
 * 修复轮 3（leader 裁定 2026-09-23，核实方证伪第 2 轮「leader 点名三件事」第 3 条）收紧契约：
 * **调用前必须已经在结算页/设置页等——会因为点首页而真正切走的屏幕，不能是选歌页本身。**
 * 从选歌页调用时，切屏前旧的 `song-select` DOM 节点可能还没被卸载，`isVisible()` 检查会立刻
 * 命中这个"旧的、即将消失的"节点而提前返回——如果此时构建其实坏了（点首页却卡在别处），这条
 * helper 会把这个缺陷吞掉而不是暴露出来。本仓目前唯一的调用点（`shell-toolbar-jukebox.spec.ts`）
 * 是从结算页调用，符合这条契约；新增调用点前请确认当前屏幕不是选歌页。
 */
export async function clickToolbarHomeAndReachSongSelect(page: Page): Promise<void> {
  await page.getByTestId('toolbar-home').click()

  const anyLandingScreen = page.locator('[data-testid="song-select"], [data-testid="main-menu"]')
  await expect(anyLandingScreen.first()).toBeVisible()

  if (await page.getByTestId('song-select').isVisible()) return // 旧构建，行为不变。

  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-play').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
}

/**
 * 修复轮 2（leader 裁定 2026-09-23 item 11）：`page.reload()` 之后回到选歌页的两头兼容 helper。
 *
 * 背景：05b 落地前，既有 spec 里"刷新页面确认状态跨刷新持续"的手法都是裸 `await page.reload()`
 * 紧跟 `await expect(page.getByTestId('song-select')).toBeVisible()`——05b 把首屏换成主菜单之后，
 * 刷新不再直接落回选歌页（会先经过 Intro → 主菜单，`introPlayed` 是组件实例变量，随整页刷新
 * 重置，见 `Intro.svelte` 头注释），这类断言会在等待 `song-select` 出现时超时。
 *
 * 两头兼容逻辑与 `gotoSongSelect()` 完全一致（旧构建刷新后还是直接落回选歌页；新构建刷新后
 * 先经过 Intro/主菜单，需要重新点 logo → 点「开始游玩」）——不合并成同一个函数是因为
 * `gotoSongSelect()` 以 `page.goto('/')` 开局，语义是"从空白打开"，这个函数以 `page.reload()`
 * 开局，语义是"从当前页面刷新"，调用方（reload 场景）不应该混用 `goto`。
 *
 * 契约同 `gotoSongSelect()`：返回时选歌页已经可见。
 */
export async function reloadToSongSelect(page: Page): Promise<void> {
  await page.reload()

  const anyFirstScreen = page.locator('[data-testid="song-select"], [data-testid="main-menu"], [data-testid="intro-screen"]')
  await expect(anyFirstScreen.first()).toBeVisible()

  if (await page.getByTestId('song-select').isVisible()) return

  if (await page.getByTestId('intro-screen').isVisible()) {
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  }

  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-play').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
}
