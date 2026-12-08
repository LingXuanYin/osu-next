import { expect, type Page } from '@playwright/test'
import { SETTINGS_SCHEMA } from '../../src/settings/schema.ts'
import { readStoredSetting } from './firstRunStorage41'

// ---- 16b S3：过渡屏快进时钟 -----------------------------------------------------------------------------------------
//
// 16b 起，点「开始」之后先进游玩前过渡屏（`src/screens/loader/PlayerLoader.svelte`，官方 `PlayerLoader`），最短停留 1800 ms + 去抖 500 ms，
// 再加进场 650 ms 才挂游玩屏——真实时钟下每条「点开始进游玩」的既有 spec 要多等 2.3 s 以上，也会撞上 `expect` 缺省 5 s 的超时边缘
// （`playwright.config.ts` 没有覆盖 `expect.timeout`）。所以在 `gotoSongSelect` / `reloadToSongSelect` 这两个唯一入口里统一装一个**快进时钟**：
// `window.__owLoaderClock`（产品里过渡屏、Player 入场动画、加载指示共用的可注入时钟，见 `src/screens/loader/loaderClock.ts`）。
//
// 怎么走：**倍速**，`now() = (performance.now() − 装时刻) × `LOADER_FAST_FORWARD``。过渡屏的每一条规则（进场 650 ms、停留 1800 / 2300 ms、去抖 500 ms、
// 闲置 1500 ms、退场 300 ms、Player 入场 750 + 250 ms）都按这条时钟量，所以整体按同一倍数压缩，规则之间的先后关系不变。
//
// 为什么不会跳过去抖：状态机每帧只读一次时钟、只前进一步（`stepLoader`）。时钟一帧跳过多少，状态机也只走一步——
// 「等待 → 去抖 → 放行」三个状态必须各经过至少一帧，去抖的 500 ms 是用同一条时钟量的（一帧 ≈ 16 ms × 倍数 ≫ 500 ms，所以去抖恰好在下一帧走满）。
// 没有任何状态被「推过去」：放行之前，`assembled`（装配完成）、窗口激活、没有悬停挡住、浮层没开这些**真实条件**照常要满足，
// 它们不受时钟影响；快进只压缩过渡屏自己的时长。16b 自己的 spec 要的是毫秒级边界（1799 / 1800 / 2299 / 2300），装自己的手动时钟，不吃这个快进。
//
// 放行之后：Player 入场（1000 ms）与过渡屏退场（300 ms）在放行后的第二帧之内收尾（一帧 ≈ 16 ms × 倍数 ≫ 1000 ms），
// 不会在 `data-play-state="playing"` 之后留半透明的层压在像素类 spec 上；`waitForGameplayPlaying` 之后还有一次双 rAF，早已过了这一刻。

/** 过渡屏快进倍数。取值依据：一帧（16.7 ms；本机 RDP 会话下 31 ms）× 倍数要大于 Player 入场的 1000 ms，所以 1000 ms 的动画 ≤ 1 帧走完。 */
export const LOADER_FAST_FORWARD = 1000

const fastClockInstalled = new WeakSet<Page>()

/**
 * 这个页面用**真实**时钟，不装快进：16b 里量真实时序的 spec（进场扫频读数、Esc 300 ms 内回落）用它。必须在第一次 `gotoSongSelect` 之前调。
 * 这类用例要么自己装手动时钟（`installLoaderClock`），要么走真实时钟；缺省的快进只给「点开始进游玩」之后不关心过渡屏时长的既有 spec。
 */
export function useRealLoaderClock(page: Page): void {
  fastClockInstalled.add(page)
}

/**
 * 往页面装快进时钟（只装一次；`addInitScript` 对这个页面之后的每次导航都生效）。
 * **测试自己装了就不覆盖**：页内脚本先看 `window.__owLoaderClock`，已经有就退出——16b 的 spec 在调 `gotoSongSelect` 之前先 `addInitScript` 装手动时钟，
 * 它排在这个脚本前面执行；之后测试若在页面里直接赋值覆盖，也不受影响。
 */
export async function installFastLoaderClock(page: Page): Promise<void> {
  if (fastClockInstalled.has(page)) return
  fastClockInstalled.add(page)
  await page.addInitScript((rate: number) => {
    const w = window as unknown as { __owLoaderClock?: { now(): number } }
    if (w.__owLoaderClock) return
    const start = performance.now()
    w.__owLoaderClock = { now: () => (performance.now() - start) * rate }
  }, LOADER_FAST_FORWARD)
}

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
  await installFastLoaderClock(page) // 16b S3：必须排在第一次 `goto` 之前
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

  // 真实入口：点 logo 展开 → Play → Solo → 落到选歌页（`MainMenu.svelte`，#87 起 Play 展开成 Solo / Roam / Back）。
  await enterSoloFromMainMenu(page)
  await expect(page.getByTestId('song-select')).toBeVisible()
  await settleSongSelectEntrance(page)
}

/**
 * 120 / B-03：选歌页进场照官方滑入（楔形 ±150 单位 600 ms、页脚 75 单位 500 ms、页脚按钮 100 单位 240 ms + 序号 × 30 ms），
 * 进场途中读到的几何是半路值。量静态版式的用例要读的是进场走完的样子：把选歌页子树里正在跑的**有限**动画直接跳到终点（`finish()`；无限循环的装饰动画不动），
 * 与本票之前「一进页就是静止版式」的前提一致，不花等待时间。
 * 不按剩余时长去等：每次进页多等 0.6 s，远端 39c「果实半径按 CS 缩放」（三次进页、原本就要 25–28 s）因此超出 30 s 上限；
 * 也不在页面里等 `animation.finished` / `setTimeout`：装了 `page.clock` 的用例里页面时间不走，那样会一直等下去。
 */
export async function settleSongSelectEntrance(page: Page): Promise<void> {
  const finishAll = (): Promise<void> =>
    page.getByTestId('song-select').evaluate((root) => {
      for (const a of root.getAnimations({ subtree: true })) {
        const timing = a.effect?.getComputedTiming()
        if (a.playState === 'running' && timing && timing.endTime !== Infinity) a.finish()
      }
    })
  await finishAll()
  // Svelte 的过渡先放一个 0 时长的占位动画，下一帧它的 `finish` 事件里才建真正的淡入（面板 400 ms）：隔几帧再跳一次，把它们也跳到终点。
  await page.waitForTimeout(50)
  await finishAll()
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

  await playFromMainMenu(page)
}

/**
 * 冷启动到「第一次到达」的主菜单：Intro 播完落到 Initial 态（只有 logo）。要 Initial 态的用例用它。
 * 49x 之前，用例常用「gotoSongSelect → 工具栏首页」来快速得到 Initial 的主菜单；官方 `MainMenu.LogoArriving(resuming)`（`MainMenu.cs:289-291`）里
 * 从别的屏返回的主菜单是 TopLevel，只有第一次到达（Intro 之后）是 Initial，所以那条路径现在得到的是 TopLevel，不再是 Initial。
 * 装快速过渡屏时钟的位置同 `gotoSongSelect`（必须排在 `goto` 之前）。
 */
export async function gotoMainMenuInitial(page: Page): Promise<void> {
  await installFastLoaderClock(page)
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 }) // Intro 不可跳过（`INTRO_TOTAL_MS = 3000`）
  // #192 U2：手机竖屏的主菜单没有 Initial 态（四个主入口一直在，一进来就是 TopLevel，`MainMenu.svelte` 的 `portrait`），那里第一次到达就是 TopLevel。
  if ((await menu.getAttribute('data-phone-layout')) === 'portrait') {
    await expect(menu).toHaveAttribute('data-stage', 'topLevel')
    return
  }
  await expect(menu).toHaveAttribute('data-stage', 'initial')
}

/**
 * 118 A-03：主菜单 Initial 态工具栏是收着的（官方 `ButtonSystem.cs:462-475` 进 Initial 时 `toolbar.Hide()`），要在 Initial 态点工具栏的用例先按 Ctrl+T 叫出来——
 * 官方工具栏收着时照样接收 `ToggleToolbar`（`Toolbar.cs:44-45`），用户在 Initial 态也是这样把它叫出来的。返回时工具栏已在显示（PopIn 在走）。
 * 注意：主菜单再从 TopLevel 回到 Initial 时工具栏又会收起（同一处官方代码），之后还要用就再调一次。
 * 已经在显示时不按键，但同样等 PopIn 走完（刚进一个屏时工具栏正在滑入，点击会等它停稳，按时序设计的用例要先等它）。
 */
export async function revealToolbar(page: Page): Promise<void> {
  const toolbar = page.getByTestId('toolbar')
  const shown = (await toolbar.count()) > 0 && (await toolbar.getAttribute('data-shown')) === 'true'
  if (!shown) await page.keyboard.press('Control+t')
  await expect(toolbar).toHaveAttribute('data-shown', 'true')
  // PopIn 是 MoveToY 500 OutQuint（Toolbar.cs:287-292）：等滑到位再返回，调用方随后按包围盒点按钮、移指针才不会落空。
  await expect.poll(() => toolbar.evaluate((el) => el.getAnimations().length), { message: '工具栏滑入走完' }).toBe(0)
}

/**
 * #87：从主菜单当前所处的那一级走到「Solo」并点下去（主菜单已可见）：Initial 先点 logo 展开到 TopLevel，TopLevel 点 Play 展开到 Play 子菜单，
 * 再点 Solo（官方 `ButtonSystemState.Play` 的 Solo，`ButtonSystem.cs`）。不等选歌页出现，调用方自己断言。
 */
export async function enterSoloFromMainMenu(page: Page): Promise<void> {
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible()
  // #192 U2：手机竖屏的主菜单是纵向的四个主入口，「单人游戏」直接在上面。
  if ((await menu.getAttribute('data-phone-layout')) === 'portrait') {
    await page.getByTestId('menu-portrait-solo').click()
    return
  }
  if ((await menu.getAttribute('data-stage')) === 'initial') {
    await page.getByTestId('menu-logo').click()
    await expect(menu).toHaveAttribute('data-stage', 'topLevel')
  }
  if ((await menu.getAttribute('data-stage')) === 'topLevel') await page.getByTestId('menu-button-play').click()
  await expect(menu).toHaveAttribute('data-stage', 'play')
  await page.getByTestId('menu-button-solo').click()
}

/** #87：同 `enterSoloFromMainMenu`，最后点的是 Roam（进漫游台）。不等漫游台出现，调用方自己断言。 */
export async function enterRoamFromMainMenu(page: Page): Promise<void> {
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible()
  // #192 U2：手机竖屏直接点纵向主入口里的「漫游」。
  if ((await menu.getAttribute('data-phone-layout')) === 'portrait') {
    await page.getByTestId('menu-portrait-roam').click()
    return
  }
  if ((await menu.getAttribute('data-stage')) === 'initial') {
    await page.getByTestId('menu-logo').click()
    await expect(menu).toHaveAttribute('data-stage', 'topLevel')
  }
  if ((await menu.getAttribute('data-stage')) === 'topLevel') await page.getByTestId('menu-button-play').click()
  await expect(menu).toHaveAttribute('data-stage', 'play')
  await page.getByTestId('menu-button-roam').click()
}

/**
 * 主菜单已可见时把它收到 Initial：Esc 是官方 `goBack()` 的 TopLevel → Initial（`ButtonSystem.cs`）；#87 起 Play 子菜单上先 Esc 回 TopLevel，再 Esc 回 Initial。从别的屏返回的主菜单是 TopLevel（49x），
 * 需要先在那个屏上做点准备（比如在选歌页导入谱面）、又要 Initial 态的用例不能冷启动，用它。已经是 Initial 则什么也不做。
 */
export async function collapseMainMenu(page: Page): Promise<void> {
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible()
  if ((await menu.getAttribute('data-stage')) === 'play') {
    await page.keyboard.press('Escape')
    await expect(menu).toHaveAttribute('data-stage', 'topLevel')
  }
  if ((await menu.getAttribute('data-stage')) === 'topLevel') await page.keyboard.press('Escape')
  await expect(menu).toHaveAttribute('data-stage', 'initial')
}

/**
 * 在主菜单上走 Play → Solo 进选歌页（主菜单已可见；#87 起 Play 先展开成 Solo / Roam / Back）。49x：从别的屏返回的主菜单直接是 TopLevel（官方 `MainMenu.LogoArriving(resuming)`，`MainMenu.cs:289-291`），
 * 第一次到达（Intro 之后）才是 Initial、只有 logo；Initial 才需要先点 logo 展开，TopLevel 上再点 logo 就是触发「开始游玩」本身（`ButtonSystem.cs:390-404`），
 * 所以这里按 `data-stage` 决定要不要点 logo，两种到达方式共用。
 */
export async function playFromMainMenu(page: Page): Promise<void> {
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible()
  await enterSoloFromMainMenu(page)
  await expect(page.getByTestId('song-select')).toBeVisible()
}

/**
 * 345：刷新之前等全局模式写回设置库。
 *
 * 导入非 osu! 谱之后，`presentImportedRuleset` 把全局模式切到导入的那个模式，这个值由 `bindPersistence` 按键防抖 100 ms 才写回
 * IndexedDB（`src/settings/store.ts`）。刷新落在防抖之内时，定时器随页面一起没了，刷新后模式回到 osu!，导入的谱被模式过滤掉，
 * 选歌页列表「0 个匹配」。做法同 `waitSkinSelectionPersisted`（`tests/helpers/skinImport.ts`）：读持久层里的值，不用固定延时。
 *
 * 判据：持久层里存下的 `globalRuleset`（缺省取 schema 默认）等于工具栏此刻按下的模式。
 * - `expected` 给了（调用方知道导入的是哪个模式）：工具栏还必须已经是它，防止切换还没发生时空等一个相等的旧值。
 * - 页面没挂工具栏（不在选歌页）且没给 `expected`：没有模式可等，直接返回。
 * - 没给 `expected`，工具栏和库里都是 osu!（默认值）：直接放行。盲区：导入引起的模式切换是异步的，可能还没发生，这时放行就在切换之前刷新，等于没等。要验证切换结果的调用方必须给 `expected`。`reloadToSongSelect` 没有这个参数，它的调用方在切换尚未发生时会落进这条盲区。
 *
 * 失败信息是最后一次读数（工具栏按下的模式、库里读到的值、`expected`），由 `expect.poll` 的 Received 行给出。
 */
export async function waitRulesetPersisted(page: Page, expected?: string): Promise<void> {
  const { key, default: fallback } = SETTINGS_SCHEMA.globalRuleset
  await expect
    .poll(
      async () => {
        const shown = await page.evaluate(() => document.querySelector('[data-testid^="toolbar-ruleset-"][aria-pressed="true"]')?.getAttribute('data-mode') ?? null)
        if (shown === null && expected === undefined) return 'ok'
        const stored = await readStoredSetting(page, key)
        const reading = `工具栏=${shown ?? '（无按下的按钮）'}，库=${stored === undefined || stored === null ? `未存，取默认 ${String(fallback)}` : String(stored)}，expected=${expected ?? '（未给）'}`
        if (shown === null || (expected !== undefined && shown !== expected)) return reading
        return (stored ?? fallback) === shown ? 'ok' : reading
      },
      { message: '全局模式已写回设置库（刷新之后才恢复得出来）', timeout: 15_000 },
    )
    .toBe('ok')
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
  await installFastLoaderClock(page) // 16b S3：页面没经过 `gotoSongSelect` 就刷新的用例也要有（已装过则什么也不做）
  await waitRulesetPersisted(page) // 345：导入非 osu! 谱或点了模式按钮之后，刷新前等模式落盘
  await page.reload()

  const anyFirstScreen = page.locator('[data-testid="song-select"], [data-testid="main-menu"], [data-testid="intro-screen"]')
  await expect(anyFirstScreen.first()).toBeVisible()

  if (await page.getByTestId('song-select').isVisible()) return

  if (await page.getByTestId('intro-screen').isVisible()) {
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  }

  await enterSoloFromMainMenu(page)
  await expect(page.getByTestId('song-select')).toBeVisible()
}
