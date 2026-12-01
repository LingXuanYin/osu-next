// 13hm（issue #13、#11 的「按住以暂停」缺口）：游玩画面右下的 `HoldForMenuButton` 与两项设置。
//
// 官方（`pinned-b11b274d`）：
//   · `HUD/HoldForMenuButton.cs`：按钮 60 单位、四周外边距 10；`:30` 只有「始终显示」或触屏时才接指针；`:119-147` 淡入淡出（悬停 / 按住进度 > 0 → 1，常显时随鼠标靠近）；
//     `:270-309` 返回键与 `pauseGameplay`：设置「必须按住」开着要按住满激活时长，关着立即触发；`:329-338` 鼠标按下无条件按住、松开中止。
//   · `HUDOverlay.cs:154-168`、`:317-322` 右下元素组外边距 10，被抬到主件层里最靠上的右下件的上沿之上：Argon 默认布局是按键计数器，位置 Y −66（`ArgonSkin.cs:239-241`），
//     隐藏时自动尺寸为 0（`KeyCounterDisplay.cs:30-34`、`:70-80`）所以实况默认抬 66，显示时高 45（`ArgonKeyCounter.cs:88-89`）抬 111。
//   · `HUDSettings.cs:49-58` 两项设置，都默认关；`OsuConfigManager.cs:191` 激活时长缺省 200，这里用 500 留出余量（短按 150 ms 与满按 800 ms 都离它够远）。
// 几何的期望值是官方常量乘一个官方单位的屏幕像素（HUD 参考画布 1024 × 768 取短边）手算出来的，不 import 被测模块里的常量。
//
// 设 `OW_13HM_SHOT_DIR` 时把每个场景的整页截图写进去（视觉验证循环用）。
// 拔线照 CLAUDE.md「计划与流程」由先红后绿满足：本文件的用例在接线之前是红的，不另建变异副本。

import { expect, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from './helpers/seededTest'
import { firstRunDismissedStorage, readStoredSetting, type SeededStorageState } from './helpers/firstRunStorage41'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { evenTimes, importWatchFixture, openWatch, pressFrames, type WatchFixture } from './helpers/watch27'

/** 开机时就带着设置的浏览器：用法 `test.use({ storageState: seeded({ ... }) })`。激活时长固定 500 ms。 */
function seeded(extra: { requireHold?: boolean; alwaysShow?: boolean; keyCounter?: boolean }): ({ baseURL }: { baseURL: string | undefined }, use: (state: SeededStorageState) => Promise<void>) => Promise<void> {
  return async ({ baseURL }, use) => {
    if (!baseURL) throw new Error('需要配置里的 use.baseURL')
    await use(
      firstRunDismissedStorage(new URL(baseURL).origin, {
        [SETTINGS_SCHEMA.uiHoldActivationDelay.key]: 500,
        [SETTINGS_SCHEMA.alwaysRequireHoldingForPause.key]: extra.requireHold === true,
        [SETTINGS_SCHEMA.alwaysShowHoldForMenuButton.key]: extra.alwaysShow === true,
        [SETTINGS_SCHEMA.keyCounterEnabled.key]: extra.keyCounter === true,
      }),
    )
  }
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.OW_13HM_SHOT_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `${name}.png`) })
}

/** 第一个物件在 60 s：整个用例期间没有输入也不会 miss、不会失败（失败演出会让 HUD 缩放旋转，按钮的位置随之变）。 */
const LIVE_FIXTURE: WatchFixture = { mode: 'osu', setId: 13002, label: 'hold-for-menu-live', objectTimes: evenTimes(60_000, 1000, 8), audioMs: 120_000 }

async function startLive(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await importWatchFixture(page, LIVE_FIXTURE)
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20_000 })
  await startButton.click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(500) // 让判定时钟先真正跑起来一小段
}

interface HoldRead {
  alpha: number
  progress: number
  label: string
  interactive: boolean
  textOpacity: number
}

async function readHold(page: Page): Promise<HoldRead> {
  return page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-testid="hold-for-menu"]')!
    const text = document.querySelector<HTMLElement>('[data-testid="hold-for-menu-label"]')!
    return {
      alpha: Number(el.dataset.alpha),
      progress: Number(el.dataset.progress),
      label: el.dataset.label ?? '',
      interactive: el.dataset.interactive === 'true',
      textOpacity: Number(getComputedStyle(text).opacity),
    }
  })
}

async function buttonCentre(page: Page): Promise<{ x: number; y: number }> {
  const box = (await page.getByTestId('hold-for-menu-button').boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/**
 * 页内记按住时长：keydown / pointerdown 与之后的 keyup / pointerup 用页面自己的时钟（performance.now）。「短按」用例据此确认这一下确实短：
 * Playwright 往返加上软件渲染的主线程，一次点击可以拖到几百毫秒（本机开着 trace 时读到过按住 150 ms 的间隔里进度已走满），那样的样本不是产品的问题，
 * 要在断言消息里点明，而不是白白判成「短按也暂停」。
 */
async function installHoldTimer(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __hfmHold: { downAt: number; heldMs: number; maxProgress: number; maxAlpha: number } }
    w.__hfmHold = { downAt: 0, heldMs: -1, maxProgress: 0, maxAlpha: 0 }
    const down = (): void => {
      if (w.__hfmHold.downAt === 0) w.__hfmHold.downAt = performance.now()
    }
    const up = (): void => {
      if (w.__hfmHold.downAt !== 0 && w.__hfmHold.heldMs < 0) w.__hfmHold.heldMs = performance.now() - w.__hfmHold.downAt
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('pointerup', up, true)
    // 进度与透明度是帧循环写进 data 属性的；按钮在帧之间的瞬时值读不到，记下出现过的最大值。
    const el = document.querySelector('[data-testid="hold-for-menu"]')!
    new MutationObserver(() => {
      w.__hfmHold.maxProgress = Math.max(w.__hfmHold.maxProgress, Number((el as HTMLElement).dataset.progress))
      w.__hfmHold.maxAlpha = Math.max(w.__hfmHold.maxAlpha, Number((el as HTMLElement).dataset.alpha))
    }).observe(el, { attributes: true, attributeFilter: ['data-progress', 'data-alpha'] })
  })
}

/** 页内记下的按住期间出现过的最大进度与透明度。 */
const seenMax = (page: Page): Promise<{ maxProgress: number; maxAlpha: number }> =>
  page.evaluate(() => {
    const h = (window as unknown as { __hfmHold: { maxProgress: number; maxAlpha: number } }).__hfmHold
    return { maxProgress: h.maxProgress, maxAlpha: h.maxAlpha }
  })

/** 上一次按住在页内量到的时长（毫秒）；还没松开为 -1。 */
const heldMs = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { __hfmHold: { heldMs: number } }).__hfmHold.heldMs)

/**
 * 这一下在页内按住的时长比激活时长（500）短得足够多，样本才有效；否则整条用例标成跳过（环境延迟：1920 × 1080 软件渲染下一帧可以长到几百毫秒，
 * 这样的「短按」其实按满了，暂停是对的，不是产品问题）。必须在松开之后、读结果之前调。
 */
async function skipIfTapNotShort(page: Page): Promise<void> {
  const held = await heldMs(page)
  expect(held, '页内量到了一次按下与松开').toBeGreaterThan(0)
  test.skip(held >= 380, `这一下在页内按住了 ${held.toFixed(0)} ms，不够短（环境延迟，样本无效）`)
}

const playState = (page: Page): Promise<string | null> => page.getByTestId('gameplay').getAttribute('data-play-state')

for (const size of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test.describe(`默认设置 ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, storageState: seeded({}) })

    test('按钮在右下、实况默认抬 66（按键计数器隐藏、0 高）；平时看不见、不接指针；Esc 立即暂停', async ({ page }) => {
      const errors = collectPageErrors(page)
      await startLive(page)
      const geo = await page.evaluate(() => {
        const root = document.querySelector('[data-testid="hud-root"]')!.getBoundingClientRect()
        const b = document.querySelector('[data-testid="hold-for-menu-button"]')!.getBoundingClientRect()
        return { u: Math.min(root.width / 1024, root.height / 768), w: window.innerWidth, h: window.innerHeight, right: b.right, bottom: b.bottom, width: b.width, height: b.height }
      })
      expect(geo.width / geo.u).toBeCloseTo(60, 0)
      expect(geo.height / geo.u).toBeCloseTo(60, 0)
      // 右边缘 = 屏宽 − 组外边距 10 − 按钮外边距 10；下边缘 = 屏高 − 20 − 抬高 66。
      expect((geo.w - geo.right) / geo.u).toBeCloseTo(20, 0)
      expect((geo.h - geo.bottom) / geo.u).toBeCloseTo(20 + 66, 0)

      const read = await readHold(page)
      expect(read.label).toBe('hold')
      expect(read.interactive, '默认设置下按钮不接指针（HoldForMenuButton.cs:30）').toBe(false)
      expect(read.alpha).toBe(0)
      const centre = await buttonCentre(page)
      const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid="hold-for-menu-button"]') !== null, centre)
      expect(hit, '指针命中测试穿过按钮').toBe(false)
      await shot(page, `default-${size.width}-far`)

      await page.keyboard.press('Escape')
      await expect(page.getByTestId('pause-menu')).toBeVisible()
      expect(await playState(page)).toBe('paused')
      expect(errors, errors.join('\n')).toEqual([])
    })
  })

  test.describe(`按键计数器显示 ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, storageState: seeded({ keyCounter: true }) })

    test('计数器显示时它有 45 单位高，按钮抬到它的上沿之上：按钮底边与计数器顶边相距 20 单位', async ({ page }) => {
      await startLive(page)
      const geo = await page.evaluate(() => {
        const root = document.querySelector('[data-testid="hud-root"]')!.getBoundingClientRect()
        const b = document.querySelector('[data-testid="hold-for-menu-button"]')!.getBoundingClientRect()
        const k = document.querySelector('[data-testid="key-counter"]')!.getBoundingClientRect()
        return { u: Math.min(root.width / 1024, root.height / 768), h: window.innerHeight, buttonBottom: b.bottom, counterTop: k.top, counterHeight: k.height }
      })
      expect(geo.counterHeight / geo.u).toBeCloseTo(45, 0)
      expect((geo.h - geo.buttonBottom) / geo.u).toBeCloseTo(20 + 111, 0)
      expect((geo.counterTop - geo.buttonBottom) / geo.u).toBeCloseTo(20, 0)
      await shot(page, `counter-${size.width}`)
    })
  })

  test.describe(`始终显示 ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, storageState: seeded({ alwaysShow: true }) })

    test('鼠标靠近淡入、悬停显示文字、移开淡出；按键 Esc 不受这项影响', async ({ page }) => {
      const errors = collectPageErrors(page)
      await startLive(page)
      await page.mouse.move(size.width / 3, size.height / 3)
      await page.waitForTimeout(400)
      expect((await readHold(page)).alpha, '指针在远处').toBeLessThan(0.02)
      expect((await readHold(page)).interactive).toBe(true)
      await shot(page, `always-${size.width}-far`)

      const c = await buttonCentre(page)
      // 离中心 u × 50（靠近淡入的一半距离）：目标透明度 0.5。
      const u = (await page.getByTestId('hold-for-menu-button').boundingBox())!.width / 60
      await page.mouse.move(c.x - u * 100, c.y - 1)
      await page.mouse.move(c.x - u * 62, c.y, { steps: 4 })
      await expect.poll(async () => (await readHold(page)).alpha, { message: '距离 62 单位时目标透明度 0.38' }).toBeGreaterThan(0.3)
      expect((await readHold(page)).alpha).toBeLessThan(0.46)
      await shot(page, `always-${size.width}-near`)

      await page.mouse.move(c.x, c.y, { steps: 6 })
      await expect.poll(async () => (await readHold(page)).alpha).toBeGreaterThan(0.98)
      await expect.poll(async () => (await readHold(page)).textOpacity, { timeout: 3000 }).toBeGreaterThan(0.98)
      await shot(page, `always-${size.width}-hover`)

      await page.mouse.move(size.width / 3, size.height / 3, { steps: 6 })
      await expect.poll(async () => (await readHold(page)).alpha, { timeout: 5000 }).toBeLessThan(0.02)

      await page.keyboard.press('Escape')
      await expect(page.getByTestId('pause-menu')).toBeVisible()
      expect(errors, errors.join('\n')).toEqual([])
    })

    test('鼠标按住按钮满激活时长暂停；短按不暂停', async ({ page }) => {
      const errors = collectPageErrors(page)
      await startLive(page)
      const c = await buttonCentre(page)
      await page.mouse.move(c.x, c.y, { steps: 5 })
      await expect.poll(async () => (await readHold(page)).alpha).toBeGreaterThan(0.98)

      // 短按：按住约 80 ms 就松（激活时长 500），Playwright 内部连续发 down / up，中间不夹别的往返。
      // 进度在松开后还会停 200 ms 才回落（HoldToConfirmContainer.cs:112），帧循环一定能画到一次。
      await installHoldTimer(page)
      await page.mouse.click(c.x, c.y, { delay: 80 })
      await skipIfTapNotShort(page)
      await expect.poll(async () => (await seenMax(page)).maxProgress, { message: '短按时进度被画出来过' }).toBeGreaterThan(0)
      await page.waitForTimeout(900)
      expect(await playState(page), '短按不暂停').toBe('playing')
      await expect.poll(async () => (await readHold(page)).progress, { message: '松开后进度回落到 0' }).toBe(0)

      // 满按：按住 900 ms。
      await page.mouse.down()
      await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 3000 })
      await page.mouse.up()
      expect(await playState(page)).toBe('paused')
      expect(errors, errors.join('\n')).toEqual([])
    })
  })

  test.describe(`必须按住 ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, storageState: seeded({ requireHold: true }) })

    test('Esc 短按不暂停（按钮露出显示进度），按满激活时长才暂停', async ({ page }) => {
      const errors = collectPageErrors(page)
      await startLive(page)
      expect((await readHold(page)).alpha).toBe(0)

      await installHoldTimer(page)
      await page.keyboard.press('Escape', { delay: 80 })
      await skipIfTapNotShort(page)
      await expect.poll(async () => (await seenMax(page)).maxProgress, { message: '短按时进度被画出来过' }).toBeGreaterThan(0)
      expect((await seenMax(page)).maxAlpha, '进度 > 0 时按钮恒为 1（HoldForMenuButton.cs:124），不要求「始终显示」').toBe(1)
      await page.waitForTimeout(900)
      expect(await playState(page), '短按不暂停').toBe('playing')
      await expect.poll(async () => (await readHold(page)).alpha, { timeout: 4000 }).toBe(0)

      await page.keyboard.down('Escape')
      await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 3000 })
      await page.keyboard.up('Escape')
      expect(await playState(page)).toBe('paused')
      expect(errors, errors.join('\n')).toEqual([])
    })

    test('中键（缺省 pauseGameplay）同样要按住', async ({ page }) => {
      await startLive(page)
      await page.mouse.move(size.width / 2, size.height / 2)
      await installHoldTimer(page)
      await page.mouse.click(size.width / 2, size.height / 2, { button: 'middle', delay: 80 })
      await skipIfTapNotShort(page)
      await expect.poll(async () => (await seenMax(page)).maxProgress, { message: '短按时进度被画出来过' }).toBeGreaterThan(0)
      await page.waitForTimeout(900)
      expect(await playState(page), '短按中键不暂停').toBe('playing')

      await page.mouse.down({ button: 'middle' })
      await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 3000 })
      await page.mouse.up({ button: 'middle' })
    })
  })
}

test.describe('不要求按住时中键立即暂停', () => {
  test.use({ storageState: seeded({}) })

  test('中键按下就暂停，按钮不显形', async ({ page }) => {
    await startLive(page)
    await page.mouse.move(400, 300)
    await page.mouse.down({ button: 'middle' })
    await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 2000 })
    await page.mouse.up({ button: 'middle' })
  })
})

test.describe('回放里 Esc', () => {
  const FIXTURE: WatchFixture = { mode: 'osu', setId: 13001, label: 'hold-for-menu', objectTimes: evenTimes(3000, 1000, 40), audioMs: 60_000 }
  const FRAMES = pressFrames('osu', FIXTURE.objectTimes)

  test.describe('默认', () => {
    test.use({ storageState: seeded({}) })
    test('回放里按键计数器恒显示（KeyCounterDisplay.AlwaysVisible = HasReplayLoaded），按钮抬 111', async ({ page }) => {
      await openWatch(page, FIXTURE, FRAMES)
      const geo = await page.evaluate(() => {
        const root = document.querySelector('[data-testid="hud-root"]')!.getBoundingClientRect()
        const b = document.querySelector('[data-testid="hold-for-menu-button"]')!.getBoundingClientRect()
        return { u: Math.min(root.width / 1024, root.height / 768), h: window.innerHeight, bottom: b.bottom }
      })
      expect((geo.h - geo.bottom) / geo.u).toBeCloseTo(20 + 111, 0)
    })

    test('Esc 立即退出（回放不能暂停，Player.cs:1054-1060；按键立即触发，HoldForMenuButton.cs:277-285）', async ({ page }) => {
      await openWatch(page, FIXTURE, FRAMES)
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('gameplay')).toHaveCount(0, { timeout: 5000 })
    })
  })

  test.describe('必须按住', () => {
    test.use({ storageState: seeded({ requireHold: true }) })
    test('Esc 短按不退出，按满才退出', async ({ page }) => {
      await openWatch(page, FIXTURE, FRAMES)
      await installHoldTimer(page)
      await page.keyboard.press('Escape', { delay: 80 })
      await skipIfTapNotShort(page)
      await expect.poll(async () => (await seenMax(page)).maxProgress, { message: '短按时进度被画出来过' }).toBeGreaterThan(0)
      await page.waitForTimeout(900)
      await expect(page.getByTestId('gameplay')).toHaveCount(1)
      await page.keyboard.down('Escape')
      await expect(page.getByTestId('gameplay')).toHaveCount(0, { timeout: 5000 })
      await page.keyboard.up('Escape')
    })

    test('回放里中键归回放播放器：不碰按钮（HoldForMenuButton.cs:300-301）', async ({ page }) => {
      await openWatch(page, FIXTURE, FRAMES)
      await page.mouse.move(400, 300)
      await page.mouse.down({ button: 'middle' })
      await page.waitForTimeout(800)
      expect((await readHold(page)).progress).toBe(0)
      await page.mouse.up({ button: 'middle' })
      await expect(page.getByTestId('gameplay')).toHaveCount(1)
    })
  })
})

test.describe('设置页', () => {
  test.use({ storageState: seeded({}) })

  test('「游玩 > HUD」里两项照官方顺序排在排行榜之后，默认关，勾选即落盘并改变行为', async ({ page }) => {
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    const require = page.getByTestId('settings-require-hold-for-pause-toggle')
    const show = page.getByTestId('settings-show-hold-for-menu-button-toggle')
    await require.scrollIntoViewIfNeeded()
    await expect(require).not.toBeChecked()
    await expect(show).not.toBeChecked()
    const order = await page.evaluate(() => {
      const ids = ['settings-gameplay-leaderboard-toggle', 'settings-require-hold-for-pause-toggle', 'settings-show-hold-for-menu-button-toggle']
      const nodes = ids.map((id) => document.querySelector(`[data-testid="${id}"]`)!)
      return nodes.map((n, i) => (i === 0 ? true : Boolean(nodes[i - 1]!.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)))
    })
    expect(order).toEqual([true, true, true])
    await shot(page, 'settings-default')

    await require.check()
    await show.check()
    await expect.poll(() => readStoredSetting(page, SETTINGS_SCHEMA.alwaysRequireHoldingForPause.key)).toBe(true)
    await expect.poll(() => readStoredSetting(page, SETTINGS_SCHEMA.alwaysShowHoldForMenuButton.key)).toBe(true)
    await shot(page, 'settings-checked')
    await page.getByTestId('settings-close').click()

    // 同一个会话里接着开一局：设置立即生效（无需重载）。
    await importWatchFixture(page, LIVE_FIXTURE)
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
    await waitForGameplayPlaying(page)
    await page.waitForTimeout(500)
    expect((await readHold(page)).interactive, '「始终显示」生效').toBe(true)
    await installHoldTimer(page)
    await page.keyboard.press('Escape', { delay: 80 })
    await skipIfTapNotShort(page)
    await expect.poll(async () => (await seenMax(page)).maxProgress, { message: '「必须按住」生效：进度被画出来过' }).toBeGreaterThan(0)
    await page.waitForTimeout(900)
    expect(await playState(page)).toBe('playing')
  })
})

test.describe('帧时序', () => {
  test.use({ storageState: seeded({ requireHold: true }) })

  test('Esc 按下到暂停层出现 = 激活时长（500 ms），不早不晚', { tag: '@gpu' }, async ({ page }) => {
    await startLive(page)
    // 页内记录：keydown 的时刻与 `data-play-state` 变成 paused 的时刻，用同一个时钟，不把 Playwright 往返算进去。
    await page.evaluate(() => {
      const w = window as unknown as { __hfm: { down: number; paused: number } }
      w.__hfm = { down: 0, paused: 0 }
      window.addEventListener('keydown', (e) => (e.code === 'Escape' && !e.repeat ? (w.__hfm.down = performance.now()) : undefined), true)
      const root = document.querySelector('[data-testid="gameplay"]')!
      new MutationObserver(() => {
        if (root.getAttribute('data-play-state') === 'paused' && w.__hfm.paused === 0) w.__hfm.paused = performance.now()
      }).observe(root, { attributes: true, attributeFilter: ['data-play-state'] })
    })
    await page.keyboard.down('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 3000 })
    await page.keyboard.up('Escape')
    const dt = await page.evaluate(() => {
      const w = window as unknown as { __hfm: { down: number; paused: number } }
      return w.__hfm.paused - w.__hfm.down
    })
    // 补间本身在 500 ms 走满（Easing.Out 的终点），触发由逐帧循环取走：最多晚一帧（本机软件渲染约 31 ms 一帧）。
    expect(dt).toBeGreaterThanOrEqual(499)
    expect(dt).toBeLessThan(500 + 100)
  })
})

// 视觉验证循环用：半途的按住（进度环、图标放大）要截图，而截图在本机软件渲染下要几百毫秒，会让按住满时长而触发暂停。
// 所以只在设了 `OW_13HM_SHOT_DIR` 时跑，且不断言暂停与否；断言「短按不暂停」的用例里不截图。
for (const size of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test.describe(`视觉 ${size.width}x${size.height}`, () => {
    test.skip(!process.env.OW_13HM_SHOT_DIR, '只在视觉验证循环里跑')
    test.use({ viewport: size, storageState: seeded({ requireHold: true, alwaysShow: true }) })

    test('半途按住与确认动画', async ({ page }) => {
      await startLive(page)
      const c = await buttonCentre(page)
      await page.mouse.move(c.x, c.y, { steps: 5 })
      await page.waitForTimeout(800)
      await shot(page, `visual-${size.width}-hover`)
      await page.mouse.move(size.width / 3, size.height / 3, { steps: 4 })
      await page.waitForTimeout(600)
      await shot(page, `visual-${size.width}-far`)
      await page.mouse.move(c.x - 40, c.y - 40, { steps: 4 })
      await page.keyboard.down('Escape')
      await page.waitForTimeout(60)
      await shot(page, `visual-${size.width}-mid-hold`)
      await page.keyboard.up('Escape')
      await page.waitForTimeout(1200)
    })

    test('回放里：按钮与回放浮层同屏', async ({ page }) => {
      const replay: WatchFixture = { mode: 'osu', setId: 13003, label: 'hold-for-menu-replay', objectTimes: evenTimes(3000, 1000, 40), audioMs: 60_000 }
      await openWatch(page, replay, pressFrames('osu', replay.objectTimes), ['HR'])
      const c = await buttonCentre(page)
      await page.mouse.move(c.x - 30, c.y - 30, { steps: 5 })
      await page.waitForTimeout(800)
      await shot(page, `visual-${size.width}-replay`)
    })
  })
}
