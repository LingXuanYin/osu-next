// 36：回放 / 观看时右上角的 mod 显示，与回放设置齿轮的竖向位置。
//
// 官方（`pinned-b11b274d`）：`HUDOverlay.cs:137-152` 右上元素组（`TopRightElements`，Margin 10）里放 `ModDisplay`（图标 80 × 0.6 = 48 单位）；
// `:260-273` 这一组摆在最低的右上元素（准确率）的底边下面；`ReplaySettingsOverlay.cs:111` 齿轮的 Y = 这一组的绘制底边，按钮自己的外边距 5（`:70-77`）在绘制矩形之外。
// 所以：没有 mod 时 齿轮顶 = 准确率底 + 10 + 5；有 mod 时 = 准确率底 + 10 + 48 + 5（单位 = `--hud-u`）。
// 回放里 mod 显示一直在（`HUDOverlay.cs:226-231`，`FadeIn` 从 Alpha 1 起是空动作）；图标启动后 1200 ms 内展开（间距 5），之后收起（间距 −25，`ModDisplay.cs:128-138`）。
//
// 设 `OW_36_SHOT_DIR` 时把每个场景的整页截图写进去（视觉验证循环用）。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { buildLegacyHudOsk, evenTimes, exerciseWatchControls, expandWatchPanel, expectLegacyHudInViewport, expectLegacyWatchProgressClear, importWatchFixture, openWatch, pressFrames, type WatchFixture } from './helpers/watch27'
import { importSkinViaSettings } from './helpers/skinImport'
import { gotoSongSelect, useRealLoaderClock } from './helpers/navigation'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { collectPageErrors } from './helpers/pageErrors'

const FIXTURE: WatchFixture = { mode: 'osu', setId: 36001, label: 'mod-display', objectTimes: evenTimes(3000, 1000, 200), audioMs: 240_000 }
const FRAMES = pressFrames('osu', FIXTURE.objectTimes)

interface Geometry {
  u: number
  accuracyBottom: number
  modTop: number | null
  modBottom: number | null
  modRight: number | null
  iconLefts: number[]
  cogTop: number
  bannerTop: number
  bannerBottom: number
  screenWidth: number
}

async function readGeometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const rect = (testId: string): DOMRect | null => document.querySelector(`[data-testid="${testId}"]`)?.getBoundingClientRect() ?? null
    const root = document.querySelector('[data-testid="hud-root"]')!.getBoundingClientRect()
    const u = Math.min(root.width / 1024, root.height / 768)
    const mod = rect('mod-display')
    const icons = [...document.querySelectorAll('[data-testid="mod-display"] .icon')].map((el) => el.getBoundingClientRect().left)
    const cog = rect('watch-cog')!
    const banner = rect('watch-banner')!
    return {
      u,
      accuracyBottom: rect('hud-accuracy-box')!.bottom,
      modTop: mod?.top ?? null,
      modBottom: mod?.bottom ?? null,
      modRight: mod?.right ?? null,
      iconLefts: icons,
      cogTop: cog.top,
      bannerTop: banner.top,
      bannerBottom: banner.bottom,
      screenWidth: root.width,
    }
  })
}

/**
 * 回放一起播就按空格停住（官方回放的暂停键，状态机的 `replayTogglePause`，只停走时钟、不弹暂停菜单）。
 * 夹具原先 43 s 就播完（现拉长到约 203 s），播完会离开游玩屏；软件渲染的 CI runner 上每步 Playwright 往返要 2–3.5 s，整条用例的读数与悬停还在做的时候回放已经结束
 * （2026-12-02 的 full 层：悬停之后画面已是结算页，`mod-display` 找不到）。停住以后用例的结果就和 runner 速度无关。
 * mod 显示的「启动后 1200 ms 展开」是墙钟计时器（`ModDisplay.svelte`），不随游玩时钟，所以不受暂停影响；几何与悬停的断言原样保留。
 */
async function pauseReplay(page: Page): Promise<void> {
  await page.keyboard.press('Space')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'replayPaused')
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.OW_36_SHOT_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `${name}.png`) })
}

for (const size of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size })

    test('有 mod：右上显示 HD HR，齿轮贴在这一组的底边下面', async ({ page }) => {
      const errors = collectPageErrors(page)
      await openWatch(page, FIXTURE, FRAMES, ['HR', 'HD'])
      await pauseReplay(page)
      const display = page.getByTestId('mod-display')
      await expect(display).toBeVisible()
      await expect(display).toHaveAttribute('data-mods', 'HD,HR')
      await shot(page, `mods-${size.width}-expanded`)
      // 启动 1200 ms 之后收起、500 ms 过渡走完。
      await expect(display).toHaveAttribute('data-expanded', 'false', { timeout: 5000 })
      await page.waitForTimeout(700)
      await shot(page, `mods-${size.width}-contracted`)
      const g = await readGeometry(page)
      console.log(`[36 读数] ${size.width}x${size.height} 有 mod`, JSON.stringify(g))
      const tol = Math.max(1.5, g.u * 0.2)
      expect(Math.abs(g.modTop! - (g.accuracyBottom + 10 * g.u))).toBeLessThan(tol)
      expect(Math.abs(g.modBottom! - g.modTop! - 48 * g.u)).toBeLessThan(tol)
      expect(Math.abs(g.screenWidth - g.modRight! - 10 * g.u)).toBeLessThan(tol)
      expect(Math.abs(g.cogTop - (g.accuracyBottom + (10 + 48 + 5) * g.u))).toBeLessThan(tol)
      // 收起后相邻图标左缘相距 48 − 25 = 23 单位。
      expect(g.iconLefts).toHaveLength(2)
      expect(Math.abs(g.iconLefts[1]! - g.iconLefts[0]! - 23 * g.u)).toBeLessThan(tol)
      // 回放里悬停展开（`ModDisplay.cs:140-149`）：间距回到 5，离开再收起。
      await display.hover()
      await expect(display).toHaveAttribute('data-expanded', 'true')
      await shot(page, `mods-${size.width}-hover`)
      await page.mouse.move(size.width / 2, size.height / 2)
      await expect(display).toHaveAttribute('data-expanded', 'false')
      expect(errors).toEqual([])
    })

    test('没有 mod：不画显示，齿轮顶 = 准确率底 + 外边距 10 + 按钮外边距 5', async ({ page }) => {
      const errors = collectPageErrors(page)
      await openWatch(page, FIXTURE, FRAMES, [])
      await pauseReplay(page)
      await expect(page.getByTestId('watch-cog')).toBeVisible()
      await expect(page.getByTestId('mod-display')).toHaveCount(0)
      await page.waitForTimeout(400)
      await shot(page, `nomods-${size.width}`)
      const g = await readGeometry(page)
      console.log(`[36 读数] ${size.width}x${size.height} 无 mod`, JSON.stringify(g))
      const tol = Math.max(1.5, g.u * 0.2)
      expect(Math.abs(g.cogTop - (g.accuracyBottom + 15 * g.u))).toBeLessThan(tol)
      expect(errors).toEqual([])
    })
  })
}

/**
 * 导入完成的通知盖住右上角，先让它走开。通知 12 s 后自己转进面板（`notifications.ts` 的 `scheduleAutoDismiss`），软件渲染的 runner 上一次 `click()` 的可操作性检查就要 3 s 以上，
 * 点到一半它就走了：`click()` 重试时 `notification-dismiss` 一个都找不到，会一直等到整条用例超时（2026-12-02 的 full 层）。
 * 所以不用「定位再点」两步：在页面里一步点掉它现有的关闭钮（产品自己的关闭动作，没有就是它已经走了），再等托盘里不再有未退场的通知卡。
 */
async function clearToast(page: Page): Promise<void> {
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-testid="notification-tray"] [data-testid="notification-dismiss"]')?.click())
  await expect(page.getByTestId('notification-item')).toHaveCount(0, { timeout: 10_000 })
}

// 实况：官方 `ModDisplay.Delay(2000).FadeOut(200)`（`HUDOverlay.cs:235`）——开局露 2 s 就淡掉；HUD 根在实况里不接指针，显示不挡游玩区。
// 用真实的过渡屏时钟（缺省的快进时钟会把过渡与入场压成一帧，分不出「HUD 可见后 2 s」和「计时在过渡期间走完」）。
async function startLiveWithHd(page: Page): Promise<void> {
  useRealLoaderClock(page)
  await gotoSongSelect(page)
  await importWatchFixture(page, FIXTURE)
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-hd').click()
  await closeSongSelectMods(page)
  // 导入完成的通知会盖住右上角：先点掉再开局。
  await clearToast(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
}

const readLive = (page: Page): Promise<{ opacity: number; pointerEvents: string; hudAlpha: number }> =>
  page.getByTestId('mod-display').evaluate((el) => {
    const style = getComputedStyle(el)
    const hud = document.querySelector('[data-testid="hud"]') as HTMLElement
    return { opacity: Number(style.opacity), pointerEvents: style.pointerEvents, hudAlpha: Number(getComputedStyle(hud).opacity) }
  })

test.beforeEach(async ({}, testInfo) => {
  // Actions 的软件渲染 runner 上每一步 Playwright 往返要 2 s 以上（1920 下整条用例超过 30 s 的缺省上限）。
  testInfo.setTimeout(120_000)
})

test('实况：开局露出所选的 mod，不接指针，最后淡出', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startLiveWithHd(page)
  const display = page.getByTestId('mod-display')
  await expect(display).toBeAttached({ timeout: 40_000 })
  await expect(display).toHaveAttribute('data-mods', 'HD')
  expect((await readLive(page)).pointerEvents).toBe('none')
  await shot(page, 'live-start')
  await expect.poll(async () => (await readLive(page)).opacity, { timeout: 30_000 }).toBe(0)
  await shot(page, 'live-faded')
  expect(errors).toEqual([])
})

// 「HUD 入场走完时显示还没淡」是帧时序断言：软件渲染的 CI runner 上每次读数之间隔 2 s 以上，读到 HUD 不透明时 2 s 的墙钟计时早已走完（2026-12-01 的 full 层读到 0，
// trace 里两次轮询相隔约 2.4 s），所以打 `@gpu`（`CLAUDE.md` 端测分层：游玩中的实时行为）。拔线：把计时改成从应用启动起算，这条红（Expected 1, Received 0）。
test('实况：HUD 入场走完时 mod 显示还是不透明（计时从 HUD 可见起算）', { tag: '@gpu' }, async ({ page }) => {
  const errors = collectPageErrors(page)
  await startLiveWithHd(page)
  const display = page.getByTestId('mod-display')
  await expect(display).toBeAttached({ timeout: 40_000 })
  await expect(display).toHaveAttribute('data-mods', 'HD')
  // HUD 入场走完（`.hud` 不透明）之后，显示还没淡：计时从 HUD 可见起算。
  await expect.poll(async () => (await readLive(page)).hudAlpha, { timeout: 20_000 }).toBe(1)
  const atReveal = await readLive(page)
  console.log('[36 读数] 实况 HUD 入场完', JSON.stringify(atReveal))
  expect(atReveal.opacity).toBe(1)
  expect(errors).toEqual([])
})

// Ctrl+Enter 的 autoplay（issue 的参照场景）：开局 mods 里带 AT（官方 `SoloSongSelect.cs:104-122`），右上也画它。
// 75：同一条用例里钉三件事（都在 autoplay 里读，AT + HD + DT 三个 mod，与 issue #75 的截图同一组）。夹具用长谱：回放不会在用例中途放完。
//   · 层叠：官方 `ReverseChildIDFillFlowContainer`（`ReverseChildIDFillFlowContainer.cs`、`CompositeDrawable.cs:412-420`）让先加的图标画在上面，排在最左；收起时相邻图标左缘相距 48 − 25 = 23 单位，
//     重叠处读到的是左边那个（所以三个图标读起来是「DT、半个 HD、半个 AT」，这是官方的收起样子，不是错位：`ModDisplay.cs:134-138`）。
//   · 齿轮：悬停展开与点击钉住是两个独立状态（`watchOverlay.ts` 的 `CogState`）。官方 `ReplaySettingsOverlay.cs:76` 的 `Expanded.Toggle()` 与悬停展开会打架（指针在齿轮上，面板已因悬停展开，点击反而收起）。
//     悬停后点击，面板仍展开；移开不收；再点一下取消钉住并收起；标签与 `aria-expanded` 跟钉住走。拔线：点击改回 `expanded = !expanded`，点击之后读到 `data-expanded="false"`，红。
const FIXTURE_LONG: WatchFixture = { mode: 'osu', setId: 36002, label: 'mod-display-long', objectTimes: evenTimes(3000, 1000, 400), audioMs: 420_000 }
test('autoplay（Ctrl+Enter）：右上显示 AT、HD、DT，先加的在上面、收起时间距 23；点齿轮展开回放设置并保持', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importWatchFixture(page, FIXTURE_LONG)
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-hd').click()
  await page.getByTestId('mod-chip-dt').click()
  await closeSongSelectMods(page)
  await page.keyboard.press('Control+Enter')
  await parkPointerOffLoaderColumn(page)
  const display = page.getByTestId('mod-display')
  await expect(display).toBeAttached({ timeout: 40_000 })
  // 导入完成的通知会盖住右上角（齿轮在它下面）：点掉它再点齿轮。（开局之前点它，Ctrl+Enter 本机偶发被吞、页面停在选歌。）
  await clearToast(page)
  // 几何与齿轮步骤之前先停住回放（与上面两条用例同一做法）：读数不再取决于 runner 的速度。
  await pauseReplay(page)
  await expect(display).toHaveAttribute('data-mods', 'DT,HD,AT')
  await expect(display).toHaveAttribute('data-expanded', 'false', { timeout: 8000 })
  await page.waitForTimeout(700)
  expect(Number(await display.evaluate((el) => getComputedStyle(el).opacity))).toBe(1)
  await shot(page, 'autoplay')

  const g = await readGeometry(page)
  const tol = Math.max(1.5, g.u * 0.2)
  expect(g.iconLefts).toHaveLength(3)
  expect(Math.abs(g.iconLefts[1]! - g.iconLefts[0]! - 23 * g.u)).toBeLessThan(tol)
  expect(Math.abs(g.iconLefts[2]! - g.iconLefts[1]! - 23 * g.u)).toBeLessThan(tol)
  // 重叠处（后一个图标的左缘往里 3 px、竖向正中）最上面的是前一个图标。
  const topIconAt = (x: number, y: number): Promise<string | null> =>
    page.evaluate(([px, py]) => document.elementFromPoint(px!, py!)?.closest('[data-testid^="mod-display-icon-"]')?.getAttribute('data-testid') ?? null, [x, y])
  const midY = (g.modTop! + g.modBottom!) / 2
  expect(await topIconAt(g.iconLefts[1]! + 3, midY)).toBe('mod-display-icon-dt')
  expect(await topIconAt(g.iconLefts[2]! + 3, midY)).toBe('mod-display-icon-hd')

  const cog = page.getByTestId('watch-cog')
  const controls = page.getByTestId('watch-controls')
  await expect(cog).toBeVisible()
  await cog.hover()
  await expect(controls).toHaveAttribute('data-expanded', 'true')
  await expect(cog).toHaveAttribute('aria-expanded', 'false')
  await cog.click()
  // 点击之后仍展开，且停得住（面板的宽度动画 500 ms 走完，不会被切回收起）。
  await page.waitForTimeout(900)
  await expect(controls).toHaveAttribute('data-expanded', 'true')
  await expect(cog).toHaveAttribute('aria-expanded', 'true')
  // 一次 evaluate 读宽度，poll 给 15 s（CI 上 1920 回放时一次协议往返 2–5 s，见 #110）。
  await expect.poll(() => controls.evaluate((el) => el.getBoundingClientRect().width), { timeout: 15_000 }).toBeCloseTo(290 * g.u, 0)
  await expect(page.getByTestId('watch-rate-slider')).toBeVisible()
  await shot(page, 'autoplay-gear-open')
  // 钉住：指针移开也不收；再点一下取消钉住并收起（指针还在齿轮上也收），标签随之变回「展开」。
  await page.mouse.move(320, 400)
  await page.waitForTimeout(700)
  await expect(controls).toHaveAttribute('data-expanded', 'true')
  await cog.click()
  await expect(cog).toHaveAttribute('aria-expanded', 'false')
  await expect(controls).toHaveAttribute('data-expanded', 'false')
  expect(errors).toEqual([])
})

// mod 类型色照官方 `OsuColour.ForModType`（`OsuColour.cs:192-217`），Automation 除外（SPEC §0 不抄官方蓝，取原创 `#5aaaf0`）：选歌页 mod 卡与 HUD 的图标用同一份 `--mod-type-*`。
test('选歌页 mod 卡的类型色是官方的（降难度绿、增难度红、转换紫、自动化原创蓝）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importWatchFixture(page, FIXTURE)
  await openSongSelectMods(page)
  // 构建会把 `#ff6666` 压成 `#f66`：把变量值交给一个探针元素，读它算出来的 rgb。
  const accent = (acronym: string): Promise<string> =>
    page.getByTestId(`mod-chip-${acronym}`).evaluate((el) => {
      const probe = document.createElement('i')
      probe.style.color = getComputedStyle(el).getPropertyValue('--ss-mod-accent').trim()
      document.body.append(probe)
      const rgb = getComputedStyle(probe).color
      probe.remove()
      return rgb
    })
  expect(await accent('ez')).toBe('rgb(178, 255, 102)')
  expect(await accent('hr')).toBe('rgb(255, 102, 102)')
  expect(await accent('at')).toBe('rgb(90, 170, 240)')
  // 选中各类型一张，看得见底色（未选中的卡是中性色）。
  for (const acronym of ['ez', 'dt', 'mr', 'wu', 'at']) await page.getByTestId(`mod-chip-${acronym}`).click()
  await page.mouse.move(640, 700)
  await page.waitForTimeout(900)
  await shot(page, 'songselect-mod-chips')
  expect(errors).toEqual([])
})

// 97：回放设置抽屉是不透明的石墨实底（有意偏离官方 `ReplaySettingsOverlay.cs:81-86` 的 0 → 0.8 渐变底），HUD 不透字；收起时宽度为 0、不留底色与左缘细线。
// HUD 的位置不动（官方也不让位）：展开时与抽屉相交的右侧元素（准确率、mod、K1/K2、按住退出钮）中心点的命中目标必须是抽屉自己（HUD 不接指针，命中到别处说明抽屉没盖住）。
// 不写像素断言：读计算样式里的不透明度与几何；截图（`OW_36_SHOT_DIR`）给视觉验证循环。
const alphaOf = (css: string): number => {
  const m = /\/\s*([\d.]+%?)\s*\)/.exec(css)
  if (!m) return css === 'transparent' ? 0 : 1
  return m[1]!.endsWith('%') ? parseFloat(m[1]!) / 100 : parseFloat(m[1]!)
}
for (const size of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 1024, height: 768 },
]) {
  test(`97 回放设置抽屉实底挡住 HUD、收起为零宽 ${size.width}x${size.height}`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize(size)
    await openWatch(page, FIXTURE, FRAMES, ['HR', 'HD'])
    await pauseReplay(page)
    await expect(page.getByTestId('mod-display')).toHaveAttribute('data-expanded', 'false', { timeout: 5000 })
    const controls = page.getByTestId('watch-controls')
    await page.mouse.move(size.width / 2, size.height / 2)
    await expect(controls).toHaveAttribute('data-expanded', 'false')
    // 一次 evaluate 读宽度：CI 上 1920 回放时一次协议往返要 2–5 s，`boundingBox()` 是两次往返，默认 5 s 的 poll 连一次读数都拿不到。
    await expect.poll(() => controls.evaluate((el) => el.getBoundingClientRect().width), { timeout: 15_000 }).toBe(0)
    await shot(page, `drawer-${size.width}-collapsed`)

    await expandWatchPanel(page)
    // 抽屉与每个分组的底色都不透明；过渡屏里才有的 0.1 透明度底在这里不存在。
    const paint = await page.evaluate(() => {
      const bg = (el: Element | null): string => (el ? getComputedStyle(el).backgroundColor : 'missing')
      const panel = document.querySelector('[data-testid="watch-controls"]')!
      return {
        panel: bg(panel),
        groups: [...panel.querySelectorAll('.group, .lsg-bg')].map((el) => ({ bg: bg(el), opacity: Number(getComputedStyle(el).opacity) })),
      }
    })
    expect(alphaOf(paint.panel)).toBeGreaterThanOrEqual(0.96)
    expect(paint.groups.length).toBeGreaterThanOrEqual(3)
    for (const g of paint.groups) {
      expect(alphaOf(g.bg)).toBeGreaterThanOrEqual(0.96)
      expect(g.opacity).toBeGreaterThanOrEqual(0.96)
    }
    // 与抽屉相交的 HUD 元素，相交部分的中心点命中的是抽屉。
    const panelBox = (await controls.boundingBox())!
    const hits = await page.evaluate((panelLeft) => {
      const out: { id: string; covered: boolean }[] = []
      for (const id of ['hud-accuracy-box', 'key-counter', 'mod-display', 'hold-for-menu']) {
        const r = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect()
        if (!r || r.right <= panelLeft) continue
        const left = Math.max(r.left, panelLeft)
        out.push({ id, covered: !!document.elementFromPoint(left + (r.right - left) / 2, r.top + r.height / 2)?.closest('[data-testid="watch-controls"]') })
      }
      return out
    }, panelBox.x)
    console.log(`[97 读数] ${size.width}x${size.height}`, JSON.stringify(hits))
    expect(hits.map((h) => h.id)).toEqual(expect.arrayContaining(['hud-accuracy-box', 'mod-display']))
    for (const h of hits) expect(h.covered, h.id).toBe(true)
    await shot(page, `drawer-${size.width}-expanded`)

    // 收起：宽度回到 0（500 ms OutQuint 走完）。
    await page.mouse.move(size.width / 2, size.height / 2)
    await expect(controls).toHaveAttribute('data-expanded', 'false')
    // 同上（#110）：一次 evaluate，15 s。
    await expect.poll(() => controls.evaluate((el) => el.getBoundingClientRect().width), { timeout: 15_000 }).toBe(0)
    expect(errors).toEqual([])
  })
}

// 97：过渡屏（PlayerLoader）右栏的设置组不受影响：仍是官方的透明度底（静止 0.1），不是回放抽屉里的实底。
test('过渡屏的设置组保持官方的透明度底动效', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startLiveWithHd(page)
  const group = page.getByTestId('loader-settings-group-visual')
  await expect(group).toBeVisible({ timeout: 40_000 })
  await expect(group).not.toHaveClass(/lsg-solid/)
  const alpha = await group.locator('.lsg-bg').evaluate((el) => Number(getComputedStyle(el).opacity))
  expect(alpha).toBeLessThan(0.5)
  // 入场动画走完再拍（视觉验证循环）。
  await page.waitForTimeout(1500)
  await shot(page, 'loader-groups')
  expect(errors).toEqual([])
})

// #170 验收矩阵：Solo Autoplay × 内置 / 旧版皮肤 × 进度条点拖、倍速滑块、← / →、Shift（`watch27.ts` 的 `exerciseWatchControls`）。
// 旧版皮肤下官方的 `LegacySongProgress` 不接输入（`LegacySongProgress.cs:19-20`），本仓另挂一条可交互的进度条（有意偏离，`ArgonHud.svelte` 的 `legacyWatchProgress`）。
async function startAutoplay170(page: Page): Promise<void> {
  await importWatchFixture(page, FIXTURE_LONG)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Control+Enter')
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 40_000 })
  await expect(page.getByTestId('hud-root').first()).toBeVisible()
}

test('#170 Solo Autoplay × 内置皮肤：Argon 进度条点、拖都 seek；← / → 跳；按住 Shift 两倍速；倍速滑块改时钟', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await startAutoplay170(page)
  await expect(page.getByTestId('hud-root').first()).toHaveAttribute('data-layout', 'argon')
  await exerciseWatchControls(page, 'Solo AT 内置')
  expect(errors).toEqual([])
})

/** 旧版皮肤（HD 数字）开一局 Solo Autoplay，等旧版圆形进度和旁边的可交互进度条都挂上。 */
async function startLegacyHdAutoplay170(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildLegacyHudOsk('t170 legacy hd', 'hd'))
  await startAutoplay170(page)
  await expect(page.getByTestId('hud-root').first()).toHaveAttribute('data-layout', 'legacy')
  // `data-layout` 来自皮肤计划，一开局就是 legacy；旧版圆要等旧版素材（分数数字图）异步解码装好、准确率件挂上并量出盒（`ArgonHud.svelte` 的 `progressPlacement`）才挂。
  // 软件渲染的慢机上这一步要十几秒（本机 12× CPU 节流实测约 10 s），所以按挂载实际依赖的时长等，同 `startAutoplay170` 等起播的 40 s。
  await expect(page.locator('[data-testid="hud-song-progress"][data-family="legacy"]')).toHaveCount(1, { timeout: 40_000 })
  await expect(page.getByTestId('hud-legacy-watch-progress')).toHaveCount(1)
}

// 控件与版式分成两条：合在一条里，CI 软件渲染的慢机上整条超过 150 s（full run 47740216631）。
test('#170 Solo Autoplay × 旧版皮肤（HD 数字）：旧版圆形进度旁另有可交互进度条，点、拖、← / →、Shift、倍速滑块都管用', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await startLegacyHdAutoplay170(page)
  await shot(page, 'autoplay-legacy-170')
  await exerciseWatchControls(page, 'Solo AT 旧版')
  expect(errors).toEqual([])
  // 拔线：`ArgonHud.svelte` 两处 `{@render legacyWatchProgress()}` 去掉 ⇒ 旧版布局下没有 `watch-progress`，`exerciseWatchControls` 第一条红。
})

test('#170 Solo Autoplay × 旧版皮肤（HD 数字）：旧版分数与按键计数器三种视口都不出屏；进度条常态与悬停都不压旧版 HUD 件', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await startLegacyHdAutoplay170(page)
  await expectLegacyHudInViewport(page, 'Solo AT 旧版 HD', true)
  await expectLegacyWatchProgressClear(page, 'Solo AT 旧版 HD', (name) => shot(page, name))
  expect(errors).toEqual([])
})
