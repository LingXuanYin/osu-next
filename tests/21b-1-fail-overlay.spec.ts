// 21b-1 第二阶段 b1 段的端到端（a 段写下，b1 段跑过）。
// 全部从真实入口开始：导入谱面 → 选难度 → 开始（夹具在 `tests/helpers/failFixtures.ts`）。
// 覆盖：失败层（血量归零、AC 两份夹具）、演出中按返回键、失败层上的键盘、改 back 槽、侧键（裁定 f）、
// 暂停层（16f：返回键恢复、上下键、Enter 的三个按钮、暂停打开时的焦点）、焦点与 Space 只触发一次（裁定 g）、按钮外观、失败音效。
// 「需核对」的老 spec（满血条 5、全部不按、等结算页的那几个）不在这里，见 21b-1 第二阶段 a 段报告的 b 段清单。

import { test, expect, type Locator, type Page } from '@playwright/test'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { collectPageErrors } from './helpers/pageErrors'
import { buildRateFixtureOsz, failerOsz } from './helpers/failFixtures'
import { measureBrightTextOnBlock, type Rgb } from './helpers/renderedContrast'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

type OszUpload = { name: string; mimeType: string; buffer: Buffer }

/** 实况失败音效的计数（`window.__owLiveFailProbe`，见 `Gameplay.svelte`）。`lowpassHz` 是低通的读数（null 为读不到）；`clockPlaying` 为 1 时钟还在播、0 已停。 */
interface LiveFailProbe {
  soundStarts: number
  soundStops: number
  soundCalledAtMs: number | null
  sequenceStartedAtMs: number | null
  clockPlaying: number | null
  lowpassHz: number | null
}

/** 失败演出的时长（`FAIL_ANIMATION_DURATION_MS`，`src/screens/gameplayFailSequence.ts:30`）。 */
const FAIL_ANIMATION_MS = 2500

/** AC 失败用的谱面：5 个圆、间隔 600 ms，一个都不点（与 `gameplay-rate-wiring.spec.ts` 的 AC 用例同一份做法）。 */
function acFailerOsz(): OszUpload {
  const circles = Array.from({ length: 5 }, (_, i) => ({ x: 100, y: 100, timeMs: 1000 + i * 600 }))
  return { name: 'ac-fail.osz', mimeType: 'application/octet-stream', buffer: buildRateFixtureOsz(circles, 'ac-fail') }
}

/** 从选歌页导入谱面、选中难度，可选地先开一个 mod（`ac`），然后开始，等到 `playing`。
 *  暂停层的用例不开 mod：NF 不在本构建的 mod 面板里（`src/mods/catalogue.ts`，本批不暴露没有实现的 mod），失败夹具照用。 */
async function startFromSongSelect(page: Page, osz: OszUpload, mod?: 'ac'): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(osz)
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  if (mod) {
    await openSongSelectMods(page)
    await page.getByTestId(`mod-chip-${mod}`).click()
    await expect(page.getByTestId(`mod-chip-${mod}`)).toHaveClass(/active/)
    await closeSongSelectMods(page)
  }
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })
}

/** 等到演出中（`failing`，2.5 秒的失败演出）。 */
async function waitForFailing(page: Page): Promise<void> {
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'failing', { timeout: 30_000 })
}

/** 等到失败层露出（演出播完，或者演出中按了返回键）。 */
async function waitForFailMenu(page: Page): Promise<void> {
  await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 30_000 })
}

/** osu! 的恢复门（`ResumeGate.svelte`，官方 `OsuResumeOverlay`）：从暂停点「继续」或按返回键之后先露出，点橙色光标才回到游玩。 */
async function confirmResumeGate(page: Page): Promise<void> {
  await expect(page.getByTestId('resume-gate')).toBeVisible()
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'resumeGate')
  await page.getByTestId('resume-cursor').click()
  await expect(page.getByTestId('resume-gate')).toHaveCount(0)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')
}

/** 恢复之后再暂停：暂停冷却（`Gameplay.svelte` 的 `PAUSE_COOLDOWN_MS`，1000 ms 曲目时间，镜像官方 `PauseCooldownDuration`）期间的 Escape 会被拒绝，
 *  所以按到暂停层出现为止（每 300 ms 再按一次）。只用于恢复之后；重开之后的暂停不用它，那里要测的正是冷却会不会残留。 */
async function pauseAgainAfterResume(page: Page): Promise<void> {
  const menu = page.getByTestId('pause-menu')
  await expect(async () => {
    if ((await menu.count()) === 0) await page.keyboard.press('Escape')
    await expect(menu).toBeVisible({ timeout: 300 })
  }).toPass({ timeout: 10_000, intervals: [300] })
}

async function liveFailProbe(page: Page): Promise<LiveFailProbe> {
  return page.evaluate(() => (window as unknown as { __owLiveFailProbe: () => LiveFailProbe }).__owLiveFailProbe())
}

/** 本地成绩库（`osu-web-scores` 的 `records`）里的记录数。照 `local-scores.spec.ts` 的 `openWithStore`：版本 1，缺 store 就建。 */
async function localScoreCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const req = indexedDB.open('osu-web-scores', 1)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('records')) req.result.createObjectStore('records')
        }
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const count = db.transaction('records', 'readonly').objectStore('records').count()
          count.onerror = () => reject(count.error)
          count.onsuccess = () => {
            db.close()
            resolve(count.result)
          }
        }
      }),
  )
}

/** 按钮的行底（整行灰底）的 background-color。 */
function rowColour(locator: Locator): Promise<string> {
  return locator.evaluate((el) => getComputedStyle(el).backgroundColor)
}

/** 斜切色块的颜色：`::after` 的 background-color，即按钮的角色色（`currentColor`）。 */
function blockColour(locator: Locator): Promise<string> {
  return locator.evaluate((el) => getComputedStyle(el, '::after').backgroundColor)
}

/** 令牌的计算值（`rgb(...)`）：借一个临时元素让浏览器把 `var()` 解成颜色再读，读完即删。断言里用它，不写死 rgb。 */
function tokenColour(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const rgb = getComputedStyle(probe).color
    probe.remove()
    return rgb
  }, token)
}

/** 按一下鼠标后退侧键：CDP 发真实的按下与松开（Playwright 的 `mouse` 类型不接受 `back`）。`buttons: 8` 是第四个键。 */
async function clickBackSideButton(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 200, y: 200, button: 'back', buttons: 8, clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 200, y: 200, button: 'back', buttons: 0, clickCount: 1 })
  await cdp.detach()
}

/** 等改键落盘：设置存在 IndexedDB `settings` 的 `kv` 里（读法照 `32e-keybind-override-persist.spec.ts`）。不等就刷新，改键可能丢。 */
async function waitForPersistedKey(page: Page, key: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          (want) =>
            new Promise<boolean>((resolve, reject) => {
              const open = indexedDB.open('settings')
              open.onerror = () => reject(open.error)
              open.onsuccess = () => {
                const db = open.result
                const req = db.transaction('kv', 'readonly').objectStore('kv').getAll()
                req.onerror = () => {
                  db.close()
                  reject(req.error)
                }
                req.onsuccess = () => {
                  db.close()
                  resolve(JSON.stringify(req.result).includes(`"${want}"`))
                }
              }
            }),
          key,
        ),
      { timeout: 5_000 },
    )
    .toBe(true)
}

/** 把 general 的 back 槽（第一个槽，缺省 Escape）改成 F9，然后刷新回选歌页（改键要落盘，照 `32e-keybind-override-persist.spec.ts`）。 */
async function rebindBackToF9(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await openKeybindsSubPanel(page)
  await page.getByTestId('keybinds-tab-global').click()
  const slot = page.locator('[data-testid="keybinds-slot"][data-action="back"][data-slot-index="0"]')
  await slot.click()
  await page.keyboard.press('F9')
  await expect(slot).toHaveText('F9')
  await waitForPersistedKey(page, 'f9')
  await reloadToSongSelect(page)
}

test.describe('21b-1 第二阶段 a 段：失败层与暂停层（b 段端到端）', () => {
  test.setTimeout(120_000)

  test('血量归零：不按，失败层出现、结算页不出现；失败音效不晚于演出；点重试回到游玩、重试次数为 1；点退出回到选歌页、本地成绩库没有新记录', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startFromSongSelect(page, failerOsz())
    const scoresBefore = await localScoreCount(page)

    await waitForFailing(page)
    const atFailing = await liveFailProbe(page)
    expect(atFailing.soundStarts).toBe(1)
    expect(atFailing.soundCalledAtMs).not.toBeNull()
    // 失败音效在同一批效果里先于频率补间（`playFailSound` 先于 `startFailSequence`），起播调用不晚于演出开始。
    expect(atFailing.soundCalledAtMs!).toBeLessThanOrEqual(atFailing.sequenceStartedAtMs!)

    await waitForFailMenu(page)
    await expect(page.getByTestId('results')).toHaveCount(0)
    // 失败层露出时音效没有被停（只在重试、退出、卸载时停）。
    expect((await liveFailProbe(page)).soundStops).toBe(atFailing.soundStops)
    // 失败层的按钮色：重试读令牌 `--dialog-button-retry`（偏离官方 `YellowDark`，理由见 app.css）；退出照官方 `#aa1b27`（GameplayMenuOverlay.cs:150）。
    expect(await blockColour(page.getByTestId('fail-retry'))).toBe(await tokenColour(page, '--dialog-button-retry'))
    expect(await blockColour(page.getByTestId('fail-quit'))).toBe('rgb(170, 27, 39)')

    // 16d：重试经过过渡屏、每次新建一局，计数器是每个游玩屏实例自己的（`__owLiveFailProbe` 换成新实例的闭包）。
    // 点之前先把第一局的探针函数留下来（它闭包着第一局的计数，旧一局卸载之后仍可读），「重试时失败音被停掉」读它。
    await page.evaluate(() => {
      const w = window as unknown as { __owLiveFailProbe: () => unknown; __ow21bFirstRunProbe?: () => unknown }
      w.__ow21bFirstRunProbe = w.__owLiveFailProbe
    })
    await page.getByTestId('fail-retry').click()
    await expect(page.getByTestId('fail-menu')).toHaveCount(0)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })
    const afterRetry = await page.evaluate(() => (window as unknown as { __ow21bFirstRunProbe: () => LiveFailProbe }).__ow21bFirstRunProbe())
    expect(afterRetry.soundStops).toBeGreaterThan(atFailing.soundStops)
    expect((await liveFailProbe(page)).soundStarts, '新一局的计数从 0 起（新建的游玩屏）').toBe(0)

    await waitForFailing(page)
    await waitForFailMenu(page)
    await expect(page.getByTestId('fail-retry-count')).toHaveText('1')
    const atSecondFailMenu = await liveFailProbe(page)

    await page.getByTestId('fail-quit').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('playfield-stage')).not.toBeVisible()
    expect(await localScoreCount(page)).toBe(scoresBefore)
    expect((await liveFailProbe(page)).soundStops).toBeGreaterThan(atSecondFailMenu.soundStops)
    expect(errors).toEqual([])
  })

  test('失败层：上下键选中、Enter 触发退出，回到选歌页', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await waitForFailing(page)
    await waitForFailMenu(page)
    await page.keyboard.press('ArrowDown') // 无选中时下键落到第一个（重试）
    await expect(page.getByTestId('fail-retry')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('fail-quit')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  })

  test('演出中按返回键：失败层马上出现，不等 2.5 秒的演出；音频当场落到终态；原来的计时到点不再触发第二次；失败层上返回键等于退出', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await waitForFailing(page)
    expect((await liveFailProbe(page)).soundStarts).toBe(1)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 1_000 })
    await expect(page.getByTestId('results')).toHaveCount(0)
    // 音频当场落到终态（`finishFailAudioNow`）：低通瞬时落到 300 Hz（按键前是 2.5 秒曲线上的高频端），时钟随即停了（`pauseClock`）。
    // 不做 `finishFailAudioNow` 的话，低通还在扫频曲线上，这一条就红。可听速率的斜坡在停源之后读不到，不在这里断言。
    await expect.poll(async () => (await liveFailProbe(page)).lowpassHz, { timeout: 500 }).toBe(300)
    await expect.poll(async () => (await liveFailProbe(page)).clockPlaying, { timeout: 500 }).toBe(0)
    // 原来 2.5 秒的计时到点时不再触发第二次：失败层上选中一个按钮，等过演出原本结束的时刻，选中还在，失败音效起播仍是 1 次。
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('fail-retry')).toHaveAttribute('data-selected', 'true')
    const { sequenceStartedAtMs } = await liveFailProbe(page)
    await page.waitForFunction((endMs) => performance.now() > endMs + 300, sequenceStartedAtMs! + FAIL_ANIMATION_MS)
    await expect(page.getByTestId('fail-retry')).toHaveAttribute('data-selected', 'true')
    expect((await liveFailProbe(page)).soundStarts).toBe(1)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  })

  test('Accuracy Challenge：不点，失败层出现、结算页不出现；点退出回到选歌页', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startFromSongSelect(page, acFailerOsz(), 'ac')
    await waitForFailing(page)
    await waitForFailMenu(page)
    await expect(page.getByTestId('results')).toHaveCount(0)
    await page.getByTestId('fail-quit').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    expect(errors).toEqual([])
  })

  test('改了 back 槽（Escape → F9）之后：F9 暂停，Escape 不再生效；改键刷新后仍然生效（裁定 Q1）', async ({ page }) => {
    await rebindBackToF9(page)
    await startFromSongSelect(page, failerOsz())
    await page.keyboard.press('Escape')
    // 负向断言：给一个短窗口（远大于一帧），确认 Escape 没有暂停。
    await page.waitForTimeout(400)
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await page.keyboard.press('F9')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.keyboard.press('F9')
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await confirmResumeGate(page)
  })

  test('鼠标侧键（裁定 f）：游玩中按后退侧键暂停，再按恢复', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await clickBackSideButton(page)
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await clickBackSideButton(page)
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await confirmResumeGate(page)
  })

  test('鼠标侧键（裁定 f）：演出中按后退侧键，失败层马上出现；失败层上再按侧键退出', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await waitForFailing(page)
    await clickBackSideButton(page)
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 1_000 })
    await clickBackSideButton(page)
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  })

  test('暂停层：Escape 暂停、再按 Escape 继续；打开时没有初始焦点与选中；上下键循环改变选中（16f）', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await page.keyboard.press('Escape')
    const menu = page.getByTestId('pause-menu')
    await expect(menu).toBeVisible()
    // 16f 裁定：打开时没有初始焦点，也没有初始选中（官方 `GameplayMenuOverlay.cs:152` 露出时清空选中）。
    await expect(page.locator('[data-testid="pause-menu"] button:focus')).toHaveCount(0)
    await expect(page.locator('[data-testid="pause-menu"] [data-selected="true"]')).toHaveCount(0)
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('pause-resume')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('pause-restart')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('pause-quit')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('ArrowDown') // 过末尾回到第一个
    await expect(page.getByTestId('pause-resume')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('ArrowUp') // 过首个回到末尾
    await expect(page.getByTestId('pause-quit')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('Escape') // 暂停中按返回键：继续（`PauseOverlay.cs:17-23`）
    await expect(menu).toHaveCount(0)
    await confirmResumeGate(page)
    // 再次露出也从无选中开始（官方 `GameplayMenuOverlay.cs:152`）：上一次停在「退出」上，这次不能还留着。
    await pauseAgainAfterResume(page)
  })

  test('暂停层：Enter 触发「继续」', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('pause-resume')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await confirmResumeGate(page)
  })

  test('暂停层：Enter 选「继续」之后，淡出的 200 ms 里再按 Enter、再点「继续」、再程序点「退出」，都不触发：恢复门照常露出，不暂停、不重开、不退出，重试次数不变（修复轮裁定 1）', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await page.keyboard.press('Escape')
    const menu = page.getByTestId('pause-menu')
    await expect(menu).toBeVisible()
    const retriesBefore = await page.getByTestId('pause-retry-count').innerText()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('pause-resume')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('Enter')
    // 淡出中（186 起根节点不设 inert，改成 aria-hidden + pointer-events: none）：菜单还在 DOM 里、读屏跳过、不接指针，osu! 的恢复门随即露出（resumeGate）。下面的动作要落在这 200 ms 里。
    // 96：原来是「读状态（evaluate）→ 再按 Enter（keyboard.press）→ 程序点击（evaluate）」三次 Playwright 往返，远端延迟一大就来不及（c-play4 远端回归红在 :378）。
    // 现在读状态、再发一次 Enter 的 keydown、对两个按钮调 el.click() 收成页内同一次 evaluate，只有一次往返；断言一条没少。
    // Enter 用页内 `dispatchEvent(new KeyboardEvent('keydown', …))` 发到 window（菜单的键位解析读 `e.code`，窗口级监听）；程序发出的点击不经过 hit-test，直接落到按钮的 onclick，所以能覆盖「点击也过状态检查」这条路。
    const during = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid="pause-menu"]')
      const fading = {
        present: el !== null,
        nonInteractive: el?.getAttribute('aria-hidden') === 'true' && getComputedStyle(el).pointerEvents === 'none',
        state: document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') ?? null,
      }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
      let clicked = true
      for (const id of ['pause-resume', 'pause-quit']) {
        const button = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
        if (!button) {
          clicked = false
          break
        }
        button.click()
      }
      return { fading, clicked }
    })
    expect(during.fading).toEqual({ present: true, nonInteractive: true, state: 'resumeGate' })
    expect(during.clicked).toBe(true)
    await expect(menu).toHaveCount(0)
    // 淡出之后仍是恢复门：没有回到暂停，也没有退出或重开（退出会离开游玩屏，重开会把次数加一）。
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'resumeGate')
    await confirmResumeGate(page)
    await pauseAgainAfterResume(page)
    await expect(page.getByTestId('pause-retry-count')).toHaveText(retriesBefore)
  })

  test('暂停层：程序发出的点击（dispatchEvent，detail 为 0）点「继续」，恢复游玩、只触发一次（重试次数不变，裁定 3）', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    const retriesBefore = await page.getByTestId('pause-retry-count').innerText()
    await page.getByTestId('pause-resume').dispatchEvent('click')
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await confirmResumeGate(page)
    await pauseAgainAfterResume(page)
    await expect(page.getByTestId('pause-retry-count')).toHaveText(retriesBefore)
  })

  test('暂停层：Enter 触发「重试」，只触发一次（重试次数为 1，不是 2）', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('pause-restart')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await expect(page.getByTestId('pause-retry-count')).toHaveText('1')
  })

  test('暂停层：Enter 触发「退出」，回到选歌页', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.keyboard.press('ArrowUp') // 无选中时上键落到最后一个（退出）
    await expect(page.getByTestId('pause-quit')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  })

  test('露出菜单时清空选中（裁定 6）：暂停层里选中，恢复（过恢复门），再暂停，没有按钮是选中的（e12）', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('pause-resume')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await confirmResumeGate(page)
    await pauseAgainAfterResume(page)
    await expect(page.locator('[data-testid="pause-menu"] [data-selected="true"]')).toHaveCount(0)
  })

  test('露出菜单时清空选中（裁定 6）：暂停层里选中，恢复，等失败层露出，失败层上没有按钮是选中的（e12）', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('pause-resume')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await confirmResumeGate(page)
    await waitForFailMenu(page)
    await expect(page.locator('[data-testid="fail-menu"] [data-selected="true"]')).toHaveCount(0)
  })

  test('暂停层：Tab 进入按钮，焦点与选中落在同一个按钮上，焦点环是全局的 2 px 实线环；Space 只触发一次（裁定 g）', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('pause-resume')).toBeFocused()
    await expect(page.getByTestId('pause-resume')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('pause-restart')).toBeFocused()
    await expect(page.getByTestId('pause-restart')).toHaveAttribute('data-selected', 'true')
    await expect(page.getByTestId('pause-resume')).toHaveAttribute('data-selected', 'false')
    const outline = await page.getByTestId('pause-restart').evaluate((el) => {
      const style = getComputedStyle(el)
      return { style: style.outlineStyle, width: style.outlineWidth }
    })
    expect(outline).toEqual({ style: 'solid', width: '2px' })
    await page.keyboard.press('Space')
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await expect(page.getByTestId('pause-retry-count')).toHaveText('1')
  })

  test('暂停层：菜单外观照官方（遮罩铺满视口、黑 0.75；没有卡片；三块间距 50；标题 48 黄色；信息文字 18 白字、数字加粗；按钮行与视口同宽、高 70；行底 #222222；色块读令牌，退出照官方 #aa1b27）；鼠标悬停即选中（16f，b2）', async ({ page }) => {
    await startFromSongSelect(page, failerOsz())
    await page.keyboard.press('Escape')
    const menu = page.getByTestId('pause-menu')
    await expect(menu).toBeVisible()
    const viewport = page.viewportSize()!
    // 46c：尺寸是官方单位 × s1（游玩中工具栏隐藏，屏幕层单位等于外层 s1 = min(W/1024, H/768)）。
    const s1 = Math.min(viewport.width / 1024, viewport.height / 768)
    // 遮罩：铺满视口，黑色，不透明度 0.75（官方 `background_alpha`，GameplayMenuOverlay.cs:40）。
    expect(await menu.boundingBox()).toEqual({ x: 0, y: 0, width: viewport.width, height: viewport.height })
    expect(await menu.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0.75)')
    // 没有卡片：列没有底色、圆角、阴影，横向占满（官方外层 `RelativeSizeAxes = Axes.X`）。
    expect(
      await menu.locator('.panel').evaluate((el) => {
        const s = getComputedStyle(el)
        return { background: s.backgroundColor, radius: s.borderRadius, shadow: s.boxShadow, width: el.getBoundingClientRect().width }
      }),
    ).toEqual({ background: 'rgba(0, 0, 0, 0)', radius: '0px', shadow: 'none', width: viewport.width })
    // 标题：48，黄色 #ffcc22（官方 `OsuFont.GetFont(size: 48)`、`colours.Yellow`）。
    const titleStyle = await menu.locator('h2').evaluate((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), color: getComputedStyle(el).color }))
    expect(titleStyle.size).toBeCloseTo(48 * s1, 1)
    expect(titleStyle.color).toBe('rgb(255, 204, 34)')
    // 三块之间的间距 50（官方 `Spacing = new Vector2(0, 50)`）；按钮行与视口同宽。
    const title = await menu.locator('h2').boundingBox()
    const buttonRow = await menu.locator('.buttons').boundingBox()
    const info = await menu.locator('.info').boundingBox()
    expect(buttonRow!.y - (title!.y + title!.height)).toBeCloseTo(50 * s1, 1)
    expect(info!.y - (buttonRow!.y + buttonRow!.height)).toBeCloseTo(50 * s1, 1)
    expect(buttonRow!.width).toBe(viewport.width)
    // 按钮：高 70；整行灰底 #222222；色块读令牌，退出照官方 #aa1b27。
    expect(await page.getByTestId('pause-resume').evaluate((el) => el.getBoundingClientRect().height)).toBeCloseTo(70 * s1, 1)
    expect(await rowColour(page.getByTestId('pause-resume'))).toBe('rgb(34, 34, 34)')
    expect(await blockColour(page.getByTestId('pause-resume'))).toBe(await tokenColour(page, '--dialog-button-continue'))
    expect(await blockColour(page.getByTestId('pause-restart'))).toBe(await tokenColour(page, '--dialog-button-retry'))
    expect(await blockColour(page.getByTestId('pause-quit'))).toBe('rgb(170, 27, 39)')
    // 信息文字：18，白字；数字加粗（官方 `OsuFont.GetFont(size: 18)`，数字 `FontWeight.Bold`，GameplayMenuOverlay.cs:243-263）。
    const infoStyle = await menu.locator('.info p').first().evaluate((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), color: getComputedStyle(el).color }))
    expect(infoStyle.size).toBeCloseTo(18 * s1, 1)
    expect(infoStyle.color).toBe('rgb(255, 255, 255)')
    expect(await menu.locator('.info strong').first().evaluate((el) => getComputedStyle(el).fontWeight)).toBe('700')
    await page.getByTestId('pause-quit').hover()
    await expect(page.getByTestId('pause-quit')).toHaveAttribute('data-selected', 'true')
  })

  // 按钮文字的渲染对比度（b2 第 2 条，判据 ≥ 3:1：按钮字是 28 号粗体，属于 WCAG 1.4.3 大字）。
  // 三个按钮各量静止与选中两态。量法见 `tests/helpers/renderedContrast.ts`，DPR 与 46a 相同（3）。
  test.describe('按钮文字的渲染对比度（b2）', () => {
    test.use({ deviceScaleFactor: 3, viewport: { width: 1366, height: 768 } })

    test('三个按钮的白字在两态下都 ≥ 3:1（渲染像素）', async ({ page }) => {
      await startFromSongSelect(page, failerOsz())
      await page.keyboard.press('Escape')
      const menu = page.getByTestId('pause-menu')
      await expect(menu).toBeVisible()
      const readings: string[] = []
      // 每个按钮的色块令牌（`.menu-button.continue` 等的 `color`，`::after` 用 currentColor 画色块）。
      const blockToken = { 'pause-resume': '--dialog-button-continue', 'pause-restart': '--dialog-button-retry', 'pause-quit': '--dialog-button-quit' } as const
      for (const id of ['pause-resume', 'pause-restart', 'pause-quit'] as const) {
        // 静止：先把选中移开（鼠标移到一边，键盘没有选中），读的是没有悬停、没有选中的色块。
        await page.mouse.move(5, 5)
        await expect(page.getByTestId(id)).toHaveAttribute('data-selected', 'false')
        await page.waitForTimeout(400)
        // 字色取 `.label` 盒子里最亮的像素；底色只在按钮中间 50%（满高）的色块里取（字的盒子紧贴字形，不能在它里面取底色）。
        const idle = await measureBrightTextOnBlock(page, page.getByTestId(id).locator('.label'), page.getByTestId(id))
        // 选中：悬停即选中，读的是选中的外观（色块放宽、两侧渐变光亮起）。
        await page.getByTestId(id).hover()
        await expect(page.getByTestId(id)).toHaveAttribute('data-selected', 'true')
        await page.waitForTimeout(400)
        const selected = await measureBrightTextOnBlock(page, page.getByTestId(id).locator('.label'), page.getByTestId(id))
        readings.push(`${id} 静止 ${idle.ratio.toFixed(2)}:1（字 ${idle.fg.join(',')} 底 ${idle.bg.join(',')}）；选中 ${selected.ratio.toFixed(2)}:1（字 ${selected.fg.join(',')} 底 ${selected.bg.join(',')}）`)
        test.info().annotations.push({ type: 'contrast', description: readings[readings.length - 1] })
        // 校准：量到的底色必须就是该按钮的令牌色（每个通道相差不超过 1），证明量的是色块，不是字，也不是行底。
        const token = (await tokenColour(page, blockToken[id])).match(/\d+/g)!.slice(0, 3).map(Number)
        for (const [state, m] of [
          ['静止', idle],
          ['选中', selected],
        ] as const) {
          const diff = Math.max(...m.bg.map((c, i) => Math.abs(c - token[i]!)))
          expect(diff, `${id} ${state} 底色 ${m.bg.join(',')} 对令牌 ${token.join(',')}`).toBeLessThanOrEqual(1)
        }
        expect(idle.ratio, `${id} 静止`).toBeGreaterThanOrEqual(3)
        expect(selected.ratio, `${id} 选中`).toBeGreaterThanOrEqual(3)
      }
    })
  })
})
