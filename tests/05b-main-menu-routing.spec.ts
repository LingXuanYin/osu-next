// 05b 号追加票：主菜单屏——路由 + 两态状态机 + 键盘导航的端到端证明。
//
// 覆盖票面验收：
//   1. 首次加载先放 Intro，然后落到只有 logo 的 Initial 态；同一会话里再回主菜单不再放 Intro；
//      刷新页面会再放。
//   2. 点击 logo / 回车展开；Esc / 再点 logo 收起。
//   3. 展开态方向键移动焦点、回车触发，与鼠标点击到达同一个目的地。
//   8. 加载 → Intro → 主菜单 → 开始游玩 → 选歌页 → 工具栏首页 → 回到主菜单（且不再放 Intro）。
//
// Intro 不可跳过（`IntroScreen.cs`/`IntroTriangles.cs` 通篇没有点击/按键跳过处理，见
// `src/screens/menu/Intro.svelte` 头注释）——本文件里凡是需要穿过 Intro 的用例都真实等待
// `INTRO_TOTAL_MS`（3000ms）+ 余量，不使用任何绕过产品行为的测试专用跳过开关，耗时已如实计入
// `decisionsForLeader`。
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { readScreenUnit } from './helpers/screenUnit117'
import { expectToolbarHidden } from './helpers/toolbarHidden'

// 50h：本文件量按钮的版式宽度（终态 160），开机即关菜单视差，屏幕坐标 = 版式坐标（理由见 `parallaxOffAtBoot`）。
test.use({ storageState: parallaxOffAtBoot })

test('首次加载先放 Intro 再落到主菜单 Initial 态；同一会话再回主菜单不重放；刷新会再放', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')

  await expect(page.getByTestId('intro-screen')).toBeVisible()
  // Intro 期间不该有任何产品 chrome（票面第 7 条相关：Intro 是纯品牌开场，不该看到工具栏）。
  await expectToolbarHidden(page)

  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('intro-screen')).toHaveCount(0)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  // 修复轮 2（leader 裁定 2026-09-23 item 5）：核实方证伪——`toHaveCount(0)` 靠 Playwright 默认
  // 轮询窗口（5s）判定，若 `handleToolbarHome` 被错误地改成路由回 `'intro'`，Intro 会真的挂载、
  // 播 3 秒后自动完成，`toHaveCount(0)` 仍然能在它消失之后观察到并判定通过——测不出真重放。
  // `window.__owIntroMountCount`（`Intro.svelte` `onMount` 无条件写入）直接记录挂载次数，不依赖
  // 任何时序窗口：这里先确认它已经是 1（首次加载放过一次）。
  const introMountCountBeforeHome = await page.evaluate(() => (window as unknown as { __owIntroMountCount?: number }).__owIntroMountCount)
  expect(introMountCountBeforeHome).toBe(1)

  // 展开 → 进选歌页 → 工具栏首页 → 回到主菜单：不应该再看到 Intro。
  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-play').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect(page.getByTestId('intro-screen')).toHaveCount(0)
  // 核心断言：挂载计数必须仍是 1——不是"此刻看不见"，是"从未被再次挂载过"。
  const introMountCountAfterHome = await page.evaluate(() => (window as unknown as { __owIntroMountCount?: number }).__owIntroMountCount)
  expect(introMountCountAfterHome).toBe(1)

  // 刷新页面：Intro 应该再放一次（`introPlayed` 是组件实例变量，随整页刷新重置；
  // `__owIntroMountCount` 同样随整页刷新重置为 undefined→1，不是跨刷新持续的存储）。
  await page.reload()
  await expect(page.getByTestId('intro-screen')).toBeVisible()
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  const introMountCountAfterReload = await page.evaluate(() => (window as unknown as { __owIntroMountCount?: number }).__owIntroMountCount)
  expect(introMountCountAfterReload).toBe(1)

  expect(errors).toEqual([])
})

test('点击 logo 展开；Esc 收起；再次点击 logo 进选歌页（官方 onOsuLogo() TopLevel 分支）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  const stage = page.getByTestId('main-menu')

  await expect(stage).toHaveAttribute('data-stage', 'initial')

  await page.getByTestId('menu-logo').click()
  await expect(stage).toHaveAttribute('data-stage', 'topLevel')
  // 05e（D308）：按钮行整行左移 153 px（`ButtonSystem.cs:72`），展开后「开始游玩」落在点击 logo 时指针停的地方，悬停放大会让宽度走到 240；
  // 本条量的是展开落地的 160，所以把指针移开（官方同样：指针留在原处时，按钮会因为落在它下面而悬停）。
  await page.mouse.move(5, 5)
  // 02e（DEBTS D92）：`data-stage` 变成 topLevel 时，「开始游玩」按钮的 `width` 才从 0 开始过渡到终态 160（`MainMenuButton.cs:74`，05f 修复轮 1 起）
  // （`MainMenuButton.svelte` 的 `.mm-button.is-expanded` 与基础规则：`width 500ms ease-out-expo`；官方
  // `ButtonSystem.BUTTON_WIDTH = 140`、`MainMenuButton.cs:349-350` 同为 500ms OutExpo）。
  // 05d 号票（2026-10-19）起，从 Initial 切出时这段过渡整体多 150 ms 延迟（官方 `ButtonSystem.cs:441` 的
  // `BeginDelayedSequence(150)`，本产品照做：`--mm-expand-delay`），所以本次操作从点击到宽度开始变化会比下面
  // 这组历史读数晚 150 ms，计时断言另见 `tests/05d-main-menu-expand-delay.spec.ts`。下面这段是 05d 之前
  // （02e 探针，本机 D3D11，3 次）的读数，留作过渡本身形状的参照：属性一变就立刻读，读到的是过渡起点
  // （0 → 0、61 → 0、126 → 80，437 ms 起稳定在 140，即 02e 当时的旧宽度）；样式切换在点击任务里就完成（`data-stage` 在点击后
  // +0.4 ms 变更）；过渡的起点（`getAnimations()` 的 currentTime 反推）约在 +55～57 ms，即点击之后的第二帧
  // （帧时刻 +56～59 ms，本机帧间隔约 31 ms），第一个宽度大于 0 的采样在 +87 ms。
  // 所以这里等的是终态 160（「展开落地」，`MainMenuButton.cs:74`），判据不变：下面仍然断言 `width > 0`。
  // 117（A-01）：160 是官方屏幕单位，屏幕上是 160u（1280×720 时 142.1875 px）。
  const u = await readScreenUnit(page)
  await expect
    .poll(async () => (await page.getByTestId('menu-button-play').boundingBox())?.width ?? 0, {
      message: '展开后「开始游玩」按钮宽度应该过渡到终态 160u（02e，DEBTS D92；05f 修复轮 1 起原始宽 160；117 起按屏幕单位）',
    })
    .toBeCloseTo(160 * u, 2)
  const playButtonBox1 = await page.getByTestId('menu-button-play').boundingBox()
  expect(playButtonBox1?.width ?? 0).toBeGreaterThan(0)

  // 修复轮 2（leader 裁定 2026-09-23 item 4）：核实方证伪——此前这里从没让焦点真正落到「开始
  // 游玩」按钮上就按了 Esc，"Esc 后焦点回到 logo"这条断言即使代码没有 `returnFocusToLogo()`
  // 也会碰巧通过（因为焦点本来就还在 logo 上，从没被挪走过）。`.focus()`（不是 `.click()`——
  // 点击会真的触发导航）显式把焦点先送到 Play，才是真正在测"收起之后焦点有没有被从 Play 上
  // 挪走"这件事本身。
  await page.getByTestId('menu-button-play').focus()
  await expect(page.getByTestId('menu-button-play')).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(stage).toHaveAttribute('data-stage', 'initial')

  // Esc 收起之后，DOM 焦点不能停留在刚收起、`tabindex=-1` 的「开始游玩」按钮上——原生 `<button>`
  // 即使 `tabindex=-1`，只要它本身仍持有焦点，按 Enter/Space 依然会触发它的 `click`，等价于绕过
  // 两态状态机直接从 Initial 跳到选歌页。验证：焦点已经送回 logo（`MainMenu.svelte` 的
  // `returnFocusToLogo()`），且此刻按 Enter 是重新展开（Initial→TopLevel），不是直接导航到选歌页。
  await expect(page.getByTestId('menu-logo')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(stage).toHaveAttribute('data-stage', 'topLevel')
  await expect(page.getByTestId('song-select')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(stage).toHaveAttribute('data-stage', 'initial')

  // 修复轮 1（leader 裁定 2026-09-23 item 1，撤回此前"再点 logo 收起"的裁剪）：官方
  // `ButtonSystem.onOsuLogo()` 的 TopLevel 分支是 `buttonsTopLevel.First().TriggerClick()`——
  // 本项目 `buttonsTopLevel` 只有 Play（Settings 不在这个列表，`mainMenuState.ts` 头注释有完整
  // 官方行号引用），因此展开态下再次点击 logo 应该直接进选歌页，stage 保持 topLevel（不收起）。
  await page.getByTestId('menu-logo').click()
  await expect(stage).toHaveAttribute('data-stage', 'topLevel')
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await expect(stage).toHaveCount(0) // 已经导航离开主菜单

  expect(errors).toEqual([])
})

test('展开态方向键移动焦点 + 回车触发，与鼠标点击到达同一个目的地', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })

  // 修复轮 2（leader 裁定 2026-09-23 item 4）：核实方证伪——此前这里先 `menu-logo.focus()` 再按
  // Enter，等于预设了"焦点已经在 logo 上"这个前提，掩盖了"页面刚加载、什么都没聚焦过"这个真实
  // 初始状态下键盘能不能展开菜单"这件事本身（真实用户不会先手动 Tab 到 logo 再按键）。改成从页面
  // 真实的初始焦点状态（`document.activeElement` 是 `body`，什么都没聚焦）直接按 Enter——对应
  // 官方 `ButtonSystem.OnKeyDown()` 的 `triggerInitialOsuLogo()`：Initial 态下任意合法键都展开，
  // 不要求"logo 先有焦点"这个 DOM 特有的前提。
  const activeTagBeforeKey = await page.evaluate(() => document.activeElement?.tagName)
  expect(activeTagBeforeKey === 'BODY' || activeTagBeforeKey === undefined).toBeTruthy()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  // 展开后焦点已经在「开始游玩」上（见 `MainMenu.svelte` `handleActivateLogo`），方向键挪到「设置」。
  await expect(page.getByTestId('menu-button-play')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('menu-button-settings')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-close').click()

  // 收起再展开，改用方向键回到「开始游玩」+ Enter，验证与鼠标点击 `menu-button-play` 到达同一个
  // 目的地（选歌页）。
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('menu-button-play')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('song-select')).toBeVisible()

  expect(errors).toEqual([])
})

test('Initial 态：不预先聚焦任何元素，按任意合法键（非 Enter）也能展开（官方 triggerInitialOsuLogo 对任意键生效）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  const activeTag = await page.evaluate(() => document.activeElement?.tagName)
  expect(activeTag === 'BODY' || activeTag === undefined).toBeTruthy()

  // 'a' 不是 Enter/Space，也不在排除集合（Ctrl/Shift/Alt/F1-F35/媒体键/Escape/Tab）里——
  // 证明触发条件是"任意合法键"，不是恰好复用了 logo 按钮自己的 Enter/Space 处理。
  await page.keyboard.press('a')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')

  expect(errors).toEqual([])
})

test('Initial 态：Tab（Web 专属排除）与 Escape 不触发展开', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })

  await page.keyboard.press('Tab')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  expect(errors).toEqual([])
})

test('鼠标点击「设置」到达与键盘同一个目的地（设置页）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })

  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  expect(errors).toEqual([])
})

test('修复轮 3 item 5：闲置收起后焦点也要归还到 logo，不能停在刚收起的「开始游玩」按钮上', async ({ page }) => {
  test.setTimeout(20000) // IDLE_COLLAPSE_MS=6000，真实静置等待，不用任何跳过闲置的测试专用开关。
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  const stage = page.getByTestId('main-menu')

  await page.getByTestId('menu-logo').click()
  await expect(stage).toHaveAttribute('data-stage', 'topLevel')
  // 同"点击 logo 展开"用例同一个理由：显式把焦点送到「开始游玩」（不是靠巧合它本来就在那），
  // 真正测的是"闲置收起之后焦点有没有被从 Play 上挪走"，不是"焦点原本就没在 Play 上"。
  await page.getByTestId('menu-button-play').focus()
  await expect(page.getByTestId('menu-button-play')).toBeFocused()

  // 真实静置 6.5 秒（IDLE_COLLAPSE_MS=6000 + 余量），期间不产生任何 pointermove/pointerdown/
  // keydown（`page.waitForTimeout` 本身不发这些事件）。
  await page.waitForTimeout(6500)
  await expect(stage).toHaveAttribute('data-stage', 'initial')
  await expect(page.getByTestId('menu-logo')).toBeFocused()

  // 焦点确实归位的话，这里按 Enter 应该是重新展开，不是绕过状态机直接进选歌页。
  await page.keyboard.press('Enter')
  await expect(stage).toHaveAttribute('data-stage', 'topLevel')
  await expect(page.getByTestId('song-select')).toHaveCount(0)

  expect(errors).toEqual([])
})
