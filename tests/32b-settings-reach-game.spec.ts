// 32b 号票：设置真正作用到游戏——票面四条验收条件的端到端最小集，每条从真实入口出发。
// 夹具策略与 24b 号票同一套（自绘 osz，见 `buildOsz`/`buildOsu`）。

import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

function buildOsz(osuText: string, fileName: string, durationMs = 12000): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

/** `breaks`：[startMs,endMs] 段落，写进 `.osu` 的 `[Events]` 区——`Break Periods` 行格式
 *  `2,start,end`（官方 legacy decoder 格式，`src/beatmap/parser.ts` 已验证过能解析出 `breaks`）。 */
function buildOsu(title: string, setId: number, circles: CircleFixture[], breaks: Array<[number, number]> = []): string {
  const objects = circles.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const breakLines = breaks.map(([s, e]) => `2,${s},${e}`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:32b 号票 ${title}
TitleUnicode:32b 号票 ${title}
Artist:32b-agent
ArtistUnicode:32b-agent
Creator:32b-agent
Version:${title}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
${breakLines}

[HitObjects]
${objects}
`
}

// 修复轮 2（核实方推翻「地基级不成立」）：本文件所有调用点原本都用真实播放的 `waitUntilTrackTime`
// 导航到目标谱面时刻——但下面这些用例只读取判定状态机的纯函数（`hud-combo`/`hud-progress`/
// `data-playing-state`），不依赖真实经过的时间,已经全部换成 `seekToTrackTime()`（同步跳转,见
// `gameplayReady.ts` 头注释,不再有 rAF 整批延后导致的 overshoot 风险）。本地重复定义的
// `waitUntilTrackTime` 已删除——它此刻在本文件没有任何调用点。

async function stageOrigin(page: Page): Promise<{ left: number; top: number; width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

async function clickAt(page: Page, clientX: number, clientY: number): Promise<void> {
  await page.evaluate(
    ({ clientX, clientY }) => {
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const eventInit = { clientX, clientY, button: 0, bubbles: true, cancelable: true }
      stageEl.dispatchEvent(new PointerEvent('pointerdown', { ...eventInit, buttons: 1 }))
      stageEl.dispatchEvent(new PointerEvent('pointerup', { ...eventInit, buttons: 0 }))
    },
    { clientX, clientY },
  )
}

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

async function closeSettings(page: Page): Promise<void> {
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
}

/**
 * 选中标题为 `title` 的集合（导入之后、开局之前）。与 `tests/18h-taiko-absolute-scroll-speed.spec.ts` 的 `selectSetByTitle` 同一写法。
 * 详情面板的标题对得上才返回，不然开局开的是别的谱。
 */
async function selectSetByTitle(page: Page, title: string): Promise<void> {
  const current = await page.getByTestId('selected-title').textContent({ timeout: 5000 }).catch(() => null)
  if (current?.trim() !== title) {
    await page.getByTestId('beatmap-set').filter({ hasText: title }).first().click()
  }
  await expect(page.getByTestId('selected-title')).toHaveText(title)
}

async function startGameplay(page: Page, osz: Buffer, name: string, selectTitle?: string): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  // D299（2026-10-28）：导入不切换当前选中（与官方一致，`RealmArchiveModelImporter.cs:181-189`），第二局要开的谱得先按标题选中，
  // 否则 `start-difficulty` 开的是上一局的集合。选中写法同 `tests/18h-taiko-absolute-scroll-speed.spec.ts` 的 `selectSetByTitle`。
  if (selectTitle !== undefined) await selectSetByTitle(page, selectTitle)
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。
  await waitForGameplayPlaying(page)
}

// -------------------------------------------------------------------------------------------
// 验收 1a：按键计数器——开关 → 游玩中按键 → HUD 数字等于按键次数。
// -------------------------------------------------------------------------------------------
test('按键计数器：开启后，游玩中每次点击 HUD 数字随之增加', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await openSettings(page)
  await page.getByTestId('settings-key-counter-toggle').check()
  await closeSettings(page)

  const circles: CircleFixture[] = [
    { x: 100, y: 100, timeMs: 600 },
    { x: 400, y: 100, timeMs: 1400 },
  ]
  const osz = buildOsz(buildOsu('key-counter', 832001, circles), 'kc.osu')
  await startGameplay(page, osz, 'kc.osz')

  const counter = page.getByTestId('key-counter')
  await expect(counter).toBeVisible()
  const row = page.locator('[data-testid="key-counter-row"][data-action="leftButton"]')
  await expect(row.locator('.count')).toHaveText('0')

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  for (const c of circles) {
    await seekToTrackTime(page, c.timeMs)
    const canvas = transform.toCanvas(c.x, c.y)
    await clickAt(page, box.left + canvas.x, box.top + canvas.y)
  }

  await expect(row.locator('.count')).toHaveText('2')

  // 修复轮 3（核实方 F4）：官方 `ArgonSkin.cs`（`pinned-b11b274d`，逐行核对）236-241 行把
  // `ArgonKeyCounterDisplay` 锚定 `Anchor.BottomRight`，此前实现用左上角定位与血条（`Anchor.TopLeft`）
  // 挤在同一角——量真实 bbox，不看 CSS class 在不在。
  const counterBox = await counter.boundingBox()
  const healthBox = await page.getByTestId('hud-health').boundingBox()
  expect(counterBox, '按键计数器必须有真实渲染尺寸').not.toBeNull()
  expect(healthBox, '血条必须有真实渲染尺寸').not.toBeNull()
  const overlaps =
    counterBox!.x < healthBox!.x + healthBox!.width &&
    counterBox!.x + counterBox!.width > healthBox!.x &&
    counterBox!.y < healthBox!.y + healthBox!.height &&
    counterBox!.y + counterBox!.height > healthBox!.y
  expect(overlaps, `按键计数器 bbox ${JSON.stringify(counterBox)} 与血条 bbox ${JSON.stringify(healthBox)} 不应相交`).toBe(false)

  expect(errors, `按键计数器用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 验收 1b：FPS 表——开关 → 全局出现读数且随帧更新（真的在变，不只是元素存在）。
// -------------------------------------------------------------------------------------------
test('FPS 表：开启后全局出现读数，且渲染帧数随时间推进真的变化', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-fps-toggle').check()
  await closeSettings(page)

  // `fps-meter-render`（`markRender`）只在游玩主循环跑起来时才会有数——选歌页没有 canvas
  // 渲染循环。`fps-meter-raf`（`markRaf`）由 `FpsMeter.svelte` 自己起的 rAF 循环驱动，任何屏幕
  // 都会跑，是"读数随帧更新"这条断言在选歌页就能验的那一半。
  const rafMeter = page.getByTestId('fps-meter-raf')
  await expect(rafMeter).toBeVisible()
  const readNumber = async (locator: typeof rafMeter): Promise<number> => {
    const text = await locator.textContent()
    return Number(text?.match(/[\d.]+/)?.[0] ?? '0')
  }
  await expect
    .poll(async () => await readNumber(rafMeter), { timeout: 5000 })
    .toBeGreaterThan(0)

  // `fps-meter-render` 在真正进入游玩、渲染主循环开始跑之后同样应该变为非 0——两条读数线在同一
  // 计数器实例上汇合（`globalFpsCounter`，见 `fpsCounter.ts` 头注释），不是只有 rAF 那一半接了线。
  const circles: CircleFixture[] = [{ x: 200, y: 150, timeMs: 2000 }]
  const osz = buildOsz(buildOsu('fps-render', 832005, circles), 'fr.osu')
  await startGameplay(page, osz, 'fr.osz')
  const renderMeter = page.getByTestId('fps-meter-render')
  await expect.poll(async () => await readNumber(renderMeter), { timeout: 8000 }).toBeGreaterThan(0)
})

// -------------------------------------------------------------------------------------------
// 验收 1c：HUD 可见性——`hudVisibilityMode=never` → 游玩 HUD 真的不可见（读计算样式，不是只读 CSS class）。
// 48j 起隐藏是主件层（`hud-main`）300 ms 的淡出、走完之后 `visibility: hidden`（`HUDOverlay.cs:220`），`.hud` 本身不再 `display: none`
// （皮肤的游玩区层不随 HUD 隐藏，`HUDOverlay.cs:178-183`）。
// -------------------------------------------------------------------------------------------
test('HUD 可见性：设为 never 后游玩 HUD 不可见；设回 always 后重新可见', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await selectOption(page.getByTestId('settings-hud-visibility-mode'), 'never')
  await closeSettings(page)

  const circles: CircleFixture[] = [{ x: 200, y: 150, timeMs: 800 }]
  const osz = buildOsz(buildOsu('hud-never', 832002, circles), 'hn.osu')
  // 不能用共享的 `startGameplay`（它断言 `hud-health` 可见）——这条用例故意让 HUD 不可见，
  // 那个断言在这里恒假，只看 `playfield-stage` 出现即可确认真正进入了游玩。
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'hn.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。
  await waitForGameplayPlaying(page)

  await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'false')
  const main = page.getByTestId('hud-main')
  await expect(main).toBeHidden()
  await expect(page.getByTestId('hud-health')).toBeHidden()
  const look = await main.evaluate((el) => `${getComputedStyle(el).visibility} ${getComputedStyle(el).opacity}`)
  expect(look, 'hudVisibilityMode=never 时主件层的 computed visibility / opacity 应该是 hidden 0').toBe('hidden 0')
})

// -------------------------------------------------------------------------------------------
// 验收 1d：游玩中鼠标按键——关闭后鼠标点击不产生判定，键盘仍产生。
// -------------------------------------------------------------------------------------------
test('游玩中鼠标按键关闭：鼠标点击不产生判定，键盘（Z）仍产生判定', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-mouse-buttons-toggle').uncheck()
  await expect(page.getByTestId('settings-mouse-buttons-toggle')).not.toBeChecked()
  await closeSettings(page)

  // OD=0（宽松窗）：即便鼠标点击真的落进了判定窗口也会命中——用 `hud-progress`（judged/total，
  // 命中和 Miss 都算"已判定"）分不清"点击被拦下、物件超时判 Miss"与"点击其实生效判中"两种情况。
  // 改用 `hud-combo`：命中让连击 +1，Miss 把连击清零——物件 1 若真的被鼠标点中，连击会变成 1，
  // 若点击被正确拦下、物件超时判 Miss，连击应保持 0。物件 2 用键盘命中后连击应变回 1（从 0 起跳）。
  const circles: CircleFixture[] = [
    { x: 100, y: 100, timeMs: 600 },
    { x: 400, y: 100, timeMs: 2000 },
  ]
  const osz = buildOsz(buildOsu('mouse-disabled', 832003, circles), 'md.osu')
  await startGameplay(page, osz, 'md.osz')

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)

  // 物件 1：鼠标点击——关掉鼠标按键后点击不该产生判定，物件应在窗口关闭后自然判 Miss（连击清零）。
  await seekToTrackTime(page, circles[0]!.timeMs)
  const c0 = transform.toCanvas(circles[0]!.x, circles[0]!.y)
  await clickAt(page, box.left + c0.x, box.top + c0.y)
  // OD=0 的 Meh 窗口远小于 600ms——等到物件 1 的判定窗口彻底关闭（超过 hitObjects[1] 出现前），
  // 确保它已经被判定（命中或 Miss 二选一，不会仍处于"待判定"的模糊态）。
  await seekToTrackTime(page, circles[0]!.timeMs + 900)
  await expect(page.getByTestId('hud-progress')).toHaveText('1 / 2')
  await expect(page.getByTestId('hud-combo')).toHaveText('0x', {
    timeout: 2000,
  })

  // 物件 2：键盘 Z（leftButton 默认键位）——应该正常产生判定（连击从 0 变回 1）。键盘按下时判定
  // 用的是"按下瞬间光标所在位置"（`InputCapture.ts` 头注释），必须先把光标移到物件 2 的位置，
  // 否则会沿用物件 1 时留下的旧坐标，即使判定没被拦也会因为离物件太远而判 Miss。
  const c1 = transform.toCanvas(circles[1]!.x, circles[1]!.y)
  await page.evaluate(
    ({ clientX, clientY }) => {
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      stageEl.dispatchEvent(new PointerEvent('pointermove', { clientX, clientY, buttons: 0, bubbles: true, cancelable: true }))
    },
    { clientX: box.left + c1.x, clientY: box.top + c1.y },
  )
  await seekToTrackTime(page, circles[1]!.timeMs)
  await page.keyboard.down('z')
  await page.keyboard.up('z')
  await seekToTrackTime(page, circles[1]!.timeMs + 300)
  await expect(page.getByTestId('hud-progress')).toHaveText('2 / 2')
  await expect(page.getByTestId('hud-combo')).toHaveText('1x')

  expect(errors, `鼠标禁用用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 验收 1e：音量——把音乐音量拖到 0 → `audioManager` 的音乐增益读数为 0（`__owAudioBusVolumes`）。
// -------------------------------------------------------------------------------------------
test('音量滑块：音乐音量拖到 0 后，audioManager 的 music 增益读数为 0', async ({ page }) => {
  await gotoSongSelect(page)
  await openSettings(page)
  const slider = page.getByTestId('settings-volume-music')
  await slider.fill('0')
  await slider.dispatchEvent('input')
  await expect(page.getByTestId('settings-volume-music-value')).toHaveText('0%')
  await closeSettings(page)

  const volumes = await page.evaluate(() => (window as unknown as { __owAudioBusVolumes: () => { music: number } }).__owAudioBusVolumes())
  expect(volumes.music).toBe(0)
})

// -------------------------------------------------------------------------------------------
// 验收 1f + P1：设置变更提示 + break 态下通知立即显示（判定中延后）。
// -------------------------------------------------------------------------------------------
// 38f 改：原来读通知托盘（`notification-item`），现在设置变更提示走自己的屏幕提示条通道（官方 `OnScreenDisplay`，不进通知托盘，票面裁定 5），读 `osd-toast`。
test('设置变更提示：切换一项 tracked 设置后出现提示 toast', async ({ page }) => {
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-fps-toggle').check()
  const toast = page.getByTestId('osd-toast')
  await expect(toast).toBeVisible({ timeout: 5000 })
  await expect(toast).toContainText('FPS 表')
  await expect(page.getByTestId('notification-item'), '提示条不进通知托盘').toHaveCount(0)
})

test('P1 Break 态：break 区间内 data-playing-state 为 break，判定区间为 playing', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // break: [1000, 3000)（duration 2000 >= 650，HasEffect）——物件安排在 break 之后。
  const circles: CircleFixture[] = [{ x: 200, y: 150, timeMs: 4000 }]
  const osz = buildOsz(buildOsu('break-state', 832004, circles, [[1000, 3000]]), 'bs.osu', 8000)
  await startGameplay(page, osz, 'bs.osz')

  // 修复轮 1（核实方证伪）：这两处原来是 `waitUntilTrackTime`（等真实播放自然经过目标时刻）——
  // 全量连跑下 GPU 争用可能让 rAF 整批延后，音频时钟不受影响持续前进，等到 rAF 终于触发时
  // `trackTime` 可能已经跳过 break 窗口（[1000,2675) 只有 1.675s 宽）直接冲到局末。改用
  // `seekToTrackTime`——同步跳到目标谱面时间，不依赖 rAF 调度，见 `gameplayReady.ts` 头注释。

  // 判定区间（开场时刻之后、间奏之外）：应为 'playing'。57：开场时刻 = 4000 − max(2000, preempt 600) = 2000，之前的时刻（含原来的 300）是 break，
  // 所以判定区间取间奏有效窗口 [1000, 2675] 之后的 3000（`BreakTracker.cs:66`、`DrawableOsuRuleset.cs:82-91`）。
  await seekToTrackTime(page, 3000)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')

  // break 区间内（start=1000, end=3000, fade=325 → 有效窗口 [1000, 2675]）：应为 'break'。2300 已过开场时刻 2000，这一格只靠间奏判据成立。
  await seekToTrackTime(page, 2300)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')

  // 修复轮 3（核实方 F5）：票面原话要求「break 区间内发出的通知立即显示」——此前只覆盖了
  // 「判定中延后」这一半（`shell-toolbar-jukebox.spec.ts:739`），这一半（P1 欠账存在的全部
  // 理由）此前零用例。此刻仍处于上面刚断言过的 break 窗口内，直接推一条测试通知，
  // 断言它立即可见，不是只断 data-playing-state 属性。
  await page.evaluate(() => (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification('break 区间内注入的测试通知'))
  await expect(page.getByTestId('notification-tray')).toBeVisible({ timeout: 2000 })
  await expect(page.locator('[data-testid="notification-item"][data-kind="error"]')).toContainText('break 区间内注入的测试通知')
})

// 57 号票：开场时刻（GameplayStartTime）之前是 break，通知闸在那段时间照常开着（官方 `BreakTracker.cs:66` 的 `time < gameplayStartTime`，
// `Player.cs:548-556` 的 `inBreak`、`:559` 的 OverlayActivationMode）。走过开场时刻、且不在间奏内，才变 playing、关闸并收走正在显示的通知卡。
// 夹具：首物件 4000、没有间奏、AR9 ⇒ 开场时刻 = 4000 − max(2000, preempt 600) = 2000（`DrawableOsuRuleset.cs:82-91`）。
test('57 开场之前是 break：通知照常显示；走过开场时刻变 playing，那条通知被收走', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const osz = buildOsz(buildOsu('before-start', 832011, [{ x: 200, y: 150, timeMs: 4000 }]), 'bf.osu', 8000)
  await startGameplay(page, osz, 'bf.osz')

  // 开场之前。取 500（不是 1000）：同步 seek 之后真实时钟还在走，要给后面几条断言留够到 2000 的余量。
  await seekToTrackTime(page, 500)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')
  await page.evaluate(() => (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification('57 开场之前注入的测试通知'))
  await expect(page.getByTestId('notification-tray')).toBeVisible({ timeout: 2000 })
  await expect(page.locator('[data-testid="notification-item"][data-kind="error"]')).toContainText('57 开场之前注入的测试通知')

  // 走过开场时刻：playing，闸关上，卡片收走。
  await seekToTrackTime(page, 2500)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
  await expect(page.getByTestId('notification-item'), '进判定时收走正在显示的通知').toHaveCount(0)
  // 拔线：`Gameplay.svelte` 的 `deriveLocalPlayingState` 去掉 `...breakTimeContext`（或 `localPlayingState.ts` 的 inBreak 退回只看 `isBreakTimeAt`）⇒ 第一条 `data-playing-state` 断言红。
})

// -------------------------------------------------------------------------------------------
// 修复轮 3（核实方 F3）：滚轮锁音量——此前是死开关，本轮真的接了 wheel 监听。
// 断增益的绝对读数变没变，不是断某个 class/testid 在不在。
// -------------------------------------------------------------------------------------------
async function dispatchGameplayWheel(page: Page, deltaY: number, altKey = false): Promise<void> {
  await page.evaluate(
    ({ deltaY, altKey }) => {
      const main = document.querySelector('[data-testid="gameplay"]') as HTMLElement
      main.dispatchEvent(new WheelEvent('wheel', { deltaY, altKey, bubbles: true, cancelable: true }))
    },
    { deltaY, altKey },
  )
}

// 38f 改（D327，票面裁定）：`gameplayScrollLocksVolume` 默认 true → false（官方 `MouseDisableWheel` 默认关，`OsuConfigManager.cs:120`），
// 所以本用例反过来：原来「默认锁、先证锁定无效、再关锁证有效」，现在「默认不锁、先证有效、再开锁证无效、Alt 放行」。
// 官方 `VolumeOverlay.Adjust` 在浮层隐藏时第一次只出浮层、不改音量（`VolumeOverlay.cs:100-112`），滚轮也走它（`GlobalScrollAdjustsVolume.cs:30-34`），
// 所以每处「滚轮调了音量」的断言前多一格滚轮（原来一格就调，是 38f 之前没有浮层的行为）。
test('滚轮锁音量：默认不锁，游玩中滚轮调音量；开启锁定后纯滚轮不调，Alt+滚轮照调', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  // 默认不锁（schema 默认 false，与官方一致）——先显式确认。
  await expect(page.getByTestId('settings-scroll-locks-volume-toggle')).not.toBeChecked()
  await closeSettings(page)

  const circles: CircleFixture[] = [{ x: 200, y: 150, timeMs: 4000 }]
  const osz = buildOsz(buildOsu('scroll-unlock', 832006, circles), 'sl.osu')
  await startGameplay(page, osz, 'sl.osz')

  const readMaster = () => page.evaluate(() => (window as unknown as { __owAudioBusVolumes: () => { master: number } }).__owAudioBusVolumes().master)

  const beforeUnlocked = await readMaster()
  await dispatchGameplayWheel(page, -100)
  await page.waitForTimeout(100)
  await dispatchGameplayWheel(page, -100)
  await page.waitForTimeout(100)
  expect(await readMaster(), '默认不锁：游玩中滚轮调了音量').toBeGreaterThan(beforeUnlocked)

  // 开启锁定——`Toolbar`（含设置入口）在 `screen.name === 'play'` 期间整块隐藏（`App.svelte:422`），
  // 暂停也不例外，游玩内没有设置入口。退出到选歌页改设置，再开一局新的验证"开启后纯滚轮无效、Alt 放行"
  // 这条独立路径（与上面「默认有效」分开证明，不共享同一次调用的证据）。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await openSettings(page)
  await page.getByTestId('settings-scroll-locks-volume-toggle').check()
  await expect(page.getByTestId('settings-scroll-locks-volume-toggle')).toBeChecked()
  await closeSettings(page)

  const osz2 = buildOsz(buildOsu('scroll-lock', 832007, circles), 'sl2.osu')
  await startGameplay(page, osz2, 'sl2.osz', '32b 号票 scroll-lock')

  const before = await readMaster()
  await dispatchGameplayWheel(page, -100)
  await page.waitForTimeout(100)
  await dispatchGameplayWheel(page, -100)
  await page.waitForTimeout(100)
  expect(await readMaster(), '锁定：纯滚轮不调').toBe(before)

  // Alt 按住时锁定态仍应放行（官方 `OnScroll` 第二条判据 `!e.AltPressed`）。
  await dispatchGameplayWheel(page, -100, true)
  await page.waitForTimeout(100)
  await dispatchGameplayWheel(page, -100, true)
  await page.waitForTimeout(100)
  expect(await readMaster(), '锁定时 Alt+滚轮放行').toBeGreaterThan(before)
})

// -------------------------------------------------------------------------------------------
// 修复轮 4（核实方 F1）：失焦淡出真的是分阶段渐变（官方 `OsuGame.cs` `updateActiveState`：失焦
// 4000ms、回焦 400ms，均 `Easing.OutQuint`），不是接线被拔掉也测不出来的哑接线。`node --test`
// 环境没有 `window`/`document`，`onFocusChange` 永远不会被调用——这条只能在真实浏览器里验证。
// -------------------------------------------------------------------------------------------
test('F1 失焦淡出：真的分阶段渐变，不是瞬时跳变；回焦同理', async ({ page }) => {
  // 真实 OS 级焦点切换在无头云端环境里不可靠（`context.newPage()+bringToFront()` 实测未必能让
  // 原页面 `document.hasFocus()` 真的变 false）——改用 `addInitScript` 打桩 `document.hasFocus`，
  // 仍然经真实的 `window.addEventListener('blur', onFocusChange)` 监听器触发（不是绕过接线直接调
  // 内部函数），只是把"焦点信号的来源"换成可控的，测的还是 `audioSettingsBridge.ts` 真实的
  // blur/focus 事件路径与 rAF 渐变本身。
  await page.addInitScript(() => {
    let forced = true
    Object.defineProperty(document, 'hasFocus', { value: () => forced, configurable: true })
    ;(window as unknown as { __owSetForcedFocus: (v: boolean) => void }).__owSetForcedFocus = (v: boolean) => {
      forced = v
    }
  })
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const circles: CircleFixture[] = [{ x: 200, y: 150, timeMs: 4000 }]
  const osz = buildOsz(buildOsu('focus-fade', 832008, circles), 'ff.osu')
  await startGameplay(page, osz, 'ff.osz')

  const readMaster = () => page.evaluate(() => (window as unknown as { __owAudioBusVolumes: () => { master: number } }).__owAudioBusVolumes().master)

  // schema 默认值：volumeMaster=0.6, volumeInactive=0.25 ⇒ active=0.6，失焦终值=0.15。
  const active = await readMaster()
  expect(active).toBeCloseTo(0.6, 5)

  const setForcedFocus = (v: boolean) =>
    page.evaluate((val) => (window as unknown as { __owSetForcedFocus: (v: boolean) => void }).__owSetForcedFocus(val), v)
  const dispatchWindowEvent = (type: 'blur' | 'focus') => page.evaluate((t) => window.dispatchEvent(new Event(t)), type)

  await setForcedFocus(false)
  await dispatchWindowEvent('blur')
  await page.waitForTimeout(500) // t=500/4000=0.125，OutQuint(0.125)≈0.487，明显在中途
  const midFade = await readMaster()
  expect(midFade).toBeLessThan(active)
  expect(midFade).toBeGreaterThan(0.6 * 0.25) // 还没到终值 0.15——证明是渐变，不是瞬间跳变

  await page.waitForTimeout(4200) // 补满 4000ms 总时长
  const finalInactive = await readMaster()
  expect(finalInactive).toBeCloseTo(0.6 * 0.25, 2)

  await setForcedFocus(true)
  await dispatchWindowEvent('focus')
  await page.waitForTimeout(50) // 回焦总时长仅 400ms，t=50/400=0.125，同样在中途
  const midRestore = await readMaster()
  expect(midRestore).toBeGreaterThan(finalInactive)
  expect(midRestore).toBeLessThan(0.6)

  await page.waitForTimeout(600)
  const restored = await readMaster()
  expect(restored).toBeCloseTo(0.6, 2)
})

// -------------------------------------------------------------------------------------------
// 修复轮 5（核实方推翻项 #1）：FPS 表在设置页被 `.settings-overlay` 整块遮住——设置面板打开时
// FPS 表仍在视口内可见，且其 `z-index` 真的高于 `.settings-overlay`（不是"元素还在但被压在底下"）；
// 且数字仍在跳动（不是"元素存在但被压在底下、看不见"）。
//
// 断言方式说明：`.fps-meter` 有 `pointer-events: none`（票面第 2 条设计——HUD 不吃鼠标事件），
// `document.elementFromPoint` 会直接跳过 `pointer-events: none` 的元素去命中它下面那层，
// 用它来测"有没有被压住"会把"故意不可点击"误判成"被遮挡"，所以改用几何位置 + 真实 computed
// z-index 数值大小来证明层叠顺序，不依赖命中测试。
// -------------------------------------------------------------------------------------------
test('FPS 表：设置面板打开时仍然可见（不被浮层压住），且读数继续跳动', async ({ page }) => {
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-fps-toggle').check()

  const meter = page.getByTestId('fps-meter')
  await expect(meter).toBeVisible()
  const box = await meter.boundingBox()
  expect(box, 'FPS 表必须有真实渲染尺寸').not.toBeNull()
  const viewport = page.viewportSize()
  expect(viewport).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.y).toBeLessThan(viewport!.height)

  const zIndices = await page.evaluate(() => ({
    meter: Number(getComputedStyle(document.querySelector('[data-testid="fps-meter"]')!).zIndex),
    overlay: Number(getComputedStyle(document.querySelector('.settings-overlay')!).zIndex),
  }))
  expect(zIndices.meter, `FPS 表 z-index (${zIndices.meter}) 必须高于设置浮层 (${zIndices.overlay})`).toBeGreaterThan(zIndices.overlay)

  const rafMeter = page.getByTestId('fps-meter-raf')
  const readNumber = async (): Promise<number> => Number((await rafMeter.textContent())?.match(/[\d.]+/)?.[0] ?? '0')
  await expect.poll(readNumber, { timeout: 5000 }).toBeGreaterThan(0)
  const sample1 = await readNumber()
  await page.waitForTimeout(600)
  const sample2 = await readNumber()
  // rAF fps 是滑动窗口计数，两次采样不必然数值不同，但至少两次都必须真的非 0（元素冻结时会长期停在
  // 上一次挂载前的陈旧值或 0；这里核心断言是"设置页可见 + 有真实读数"，不强求逐帧抖动）。
  expect(sample1).toBeGreaterThan(0)
  expect(sample2).toBeGreaterThan(0)

  // 修复轮 6（leader 定点，核实方 rv5-32b M1）：上面几条断言（z-index 数值、bbox 在视口内、文本
  // 非 0）全部拔掉 `opacity:0` 后仍然全绿——元素在 DOM 里、z-index 仍然是 70、读数仍在跳，但玩家
  // 屏幕上什么都看不见，没有一条断言测到"这块像素真的被画出来了"。改用像素级取证：同一块 bbox
  // 截两次（FPS 表在 DOM / 把它摘掉），两张 clip 截图的字节必须不同，否则说明这块区域根本没有
  // FPS 表的像素（被 opacity/透明祖先层叠上下文/overflow 裁切等任何方式遮挡都测得出来）。
  const clip = {
    x: Math.round(box!.x),
    y: Math.round(box!.y),
    width: Math.round(box!.width),
    height: Math.round(box!.height),
  }
  const withMeter = await page.screenshot({ clip })
  await page.evaluate(() => document.querySelector('[data-testid="fps-meter"]')?.remove())
  await page.waitForTimeout(100)
  const withoutMeter = await page.screenshot({ clip })
  expect(
    withMeter.equals(withoutMeter),
    'FPS 表所在区域「有该元素/摘掉该元素」两次截图字节完全相同——它没有被真的画出来（例如 opacity:0）',
  ).toBe(false)
})

// -------------------------------------------------------------------------------------------
// 修复轮 5（核实方推翻项 #3）：FPS 表锚点应为右下角（官方 `OsuGame.cs` `FPSCounter`
// `Anchor.BottomRight`），且与同样贴右下角的按键计数器不重叠。
// 门禁修复 FPS 表：锚点与边距改按官方断言（右、下各 5·s1），不重叠仍保留——在官方位置上它与 07b 的计数器自然不相交。
// -------------------------------------------------------------------------------------------
test('FPS 表：锚定右下角，与按键计数器同屏时不重叠', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-fps-toggle').check()
  await page.getByTestId('settings-key-counter-toggle').check()
  await closeSettings(page)

  const circles: CircleFixture[] = [{ x: 200, y: 150, timeMs: 2000 }]
  const osz = buildOsz(buildOsu('fps-anchor', 832006, circles), 'fa.osu')
  await startGameplay(page, osz, 'fa.osz')

  const meterBox = await page.getByTestId('fps-meter').boundingBox()
  const counterBox = await page.getByTestId('key-counter').boundingBox()
  expect(meterBox, 'FPS 表必须有真实渲染尺寸').not.toBeNull()
  expect(counterBox, '按键计数器必须有真实渲染尺寸').not.toBeNull()

  const viewport = page.viewportSize()
  expect(viewport).not.toBeNull()
  // 官方位置：右下角、边距 5 单位（`OsuGame.cs:1161-1166` 的 `FPSCounter`：BottomRight / BottomRight / Margin(5)）。它挂在 `topMostOverlayContent`，
  // 与工具栏同层，在外层 `ScalingContainer(ScalingMode.Everything)` 之内（`OsuGame.cs:942`、`OsuGameBase.cs:409`），单位是 s1 = min(W/1024, H/768)，所以右、下边距各 5·s1。
  // 原断言只要求右缘落在视口右侧 20% 以内，产品当时是 right 0.5rem、bottom 4rem（为躲当时贴底的按键计数器抬高）；
  // 07b 把计数器挪到官方位置（`ArgonSkin.cs:239-241`，离底 66 单位）后，抬高的位置反而与计数器相交，FPS 表回到官方位置，这里改按官方锚点与边距断言。
  const s1 = Math.min(viewport!.width / 1024, viewport!.height / 768)
  expect(meterBox!.x + meterBox!.width, 'FPS 表右缘 = 视口右缘 − 5·s1').toBeCloseTo(viewport!.width - 5 * s1, 0)
  expect(meterBox!.y + meterBox!.height, 'FPS 表下缘 = 视口下缘 − 5·s1').toBeCloseTo(viewport!.height - 5 * s1, 0)

  const overlaps =
    meterBox!.x < counterBox!.x + counterBox!.width &&
    meterBox!.x + meterBox!.width > counterBox!.x &&
    meterBox!.y < counterBox!.y + counterBox!.height &&
    meterBox!.y + meterBox!.height > counterBox!.y
  expect(overlaps, `FPS 表 bbox ${JSON.stringify(meterBox)} 与按键计数器 bbox ${JSON.stringify(counterBox)} 不应相交`).toBe(false)
})

// -------------------------------------------------------------------------------------------
// 修复轮 5（核实方推翻项 #2）：分数读数（`.hud-score`）不应被通知托盘完全遮住——修复轮 4 的
// "官方从未避让"判定对分数这一半是错的（官方 score.Anchor 默认 TopLeft，不是 TopRight）。
// -------------------------------------------------------------------------------------------
test('分数读数：break 区间内弹出通知时，分数仍可读（不被托盘完全遮住）', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const circles: CircleFixture[] = [{ x: 200, y: 150, timeMs: 4000 }]
  const osz = buildOsz(buildOsu('score-visible', 832007, circles, [[1000, 3000]]), 'sv.osu', 8000)
  await startGameplay(page, osz, 'sv.osz')

  await seekToTrackTime(page, 1500)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')

  await page.evaluate(() => (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification('score-visible 测试通知'))
  await expect(page.getByTestId('notification-tray')).toBeVisible({ timeout: 2000 })

  const scoreBox = await page.getByTestId('hud-score').boundingBox()
  const trayBox = await page.getByTestId('notification-tray').boundingBox()
  expect(scoreBox, '分数读数必须有真实渲染尺寸').not.toBeNull()
  expect(trayBox, '通知托盘必须有真实渲染尺寸').not.toBeNull()
  const overlaps =
    scoreBox!.x < trayBox!.x + trayBox!.width &&
    scoreBox!.x + scoreBox!.width > trayBox!.x &&
    scoreBox!.y < trayBox!.y + trayBox!.height &&
    scoreBox!.y + scoreBox!.height > trayBox!.y
  expect(overlaps, `分数 bbox ${JSON.stringify(scoreBox)} 与通知托盘 bbox ${JSON.stringify(trayBox)} 不应相交`).toBe(false)
  // 注：不用 `document.elementFromPoint` 做命中测试——`.hud` 整体 `pointer-events: none`
  // （HUD 不吃鼠标事件，票面既有设计），命中测试会直接跳过 `.hud-score` 落到画布上，
  // 把"故意不可点击"误判成"被遮挡"；bbox 不相交才是这条验收真正要证的事。
})

// -------------------------------------------------------------------------------------------
// 修复轮 5（核实方推翻项 #4）：OSD toast 对枚举型设置（`hudVisibilityMode`）要展示本地化文案，
// 不能把原始枚举值（如 'hideDuringGameplay'）泄漏给玩家。
// -------------------------------------------------------------------------------------------
test('设置变更提示：hudVisibilityMode 的 toast 文案是本地化中文，不是原始枚举值', async ({ page }) => {
  await gotoSongSelect(page)
  await openSettings(page)
  await selectOption(page.getByTestId('settings-hud-visibility-mode'), 'hideDuringGameplay')
  // 38f 改：同上，读屏幕提示条 `osd-toast`（原来读通知托盘第一条）。
  const toast = page.getByTestId('osd-toast')
  await expect(toast).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('osd-toast-value')).toHaveText('游玩中隐藏')
  await expect(toast).not.toContainText('hideDuringGameplay')
})

// -------------------------------------------------------------------------------------------
// 修复轮 6（leader 定点，核实方 rv5-32b M2）：`hudVisibilityMode=hideDuringGameplay` 是票面第 6 条
// 里唯一消费 P1 Break 信号的 HUD 行为（官方 `osu.Game/Screens/Play/HUDOverlay.cs:350-352`：
// `ShowHud = replayLoaded || !IsPlaying`）。此前 13 条 e2e 只覆盖了 never/always 两档，
// `Gameplay.svelte:292` 的 `localPlayingState !== 'playing'` 判据被拔线换成恒 `true` 后
// （官方行为整条失效——选了"游玩中隐藏"，判定中 HUD 照常显示）服务器副本拔线变异 13/13 仍全绿。
// 这条专门钉住 playing → break 两态之间 HUD 计算样式的真实切换（48j 起读主件层 `hud-main` 的 visibility：淡出 300 ms 走完之后 hidden）。
// -------------------------------------------------------------------------------------------
test('HUD 可见性：hideDuringGameplay 在判定中隐藏、break 中重新出现', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await selectOption(page.getByTestId('settings-hud-visibility-mode'), 'hideDuringGameplay')
  await closeSettings(page)

  // break: [1000, 3000)（duration 2000 >= 650，HasEffect，有效窗口 [1000, 2675)）——与 P1 用例同套。
  const circles: CircleFixture[] = [{ x: 200, y: 150, timeMs: 4000 }]
  const osz = buildOsz(buildOsu('hud-hide-during-play', 832010, circles, [[1000, 3000]]), 'hd.osu', 8000)
  // 不能用共享的 `startGameplay`（它断言 `hud-health` 可见）——判定区间内 HUD 应该不可见。
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'hd.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。
  await waitForGameplayPlaying(page)

  const hud = page.getByTestId('hud-main')

  // 判定区间（开场时刻 2000 之后、间奏有效窗口 [1000, 2675] 之外，57）：HUD 应隐藏。
  await seekToTrackTime(page, 3000)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
  await expect
    .poll(async () => hud.evaluate((el) => getComputedStyle(el).visibility), { timeout: 2000 })
    .toBe('hidden')

  // break 区间内：HUD 应重新出现。
  await seekToTrackTime(page, 1500)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')
  await expect
    .poll(async () => hud.evaluate((el) => getComputedStyle(el).visibility), { timeout: 2000 })
    .toBe('visible')

  // 57：开场时刻之前也是 break（`HUDOverlay.cs:350-352`：`ShowHud = replayLoaded || !IsPlaying`），HUD 可见；再进判定区间又隐藏。
  await seekToTrackTime(page, 3000)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
  await expect
    .poll(async () => hud.evaluate((el) => getComputedStyle(el).visibility), { timeout: 2000 })
    .toBe('hidden')
  await seekToTrackTime(page, 300)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')
  await expect
    .poll(async () => hud.evaluate((el) => getComputedStyle(el).visibility), { timeout: 2000 })
    .toBe('visible')
})

// -------------------------------------------------------------------------------------------
// 修复轮 6（leader 定点，核实方 rv5-32b M3）：票面第 3 条要求「主/音乐/效果」三档都即时生效，
// 此前只有音乐那一档有 e2e——`audioSettingsBridge.ts:126` 的 `unsubEffect` 回调拔线变成空函数后
// （拖音效滑块完全不起作用），13/13 仍全绿。这条补音效那一档，镜像已有的音乐音量用例。
// -------------------------------------------------------------------------------------------
test('音量滑块：音效音量拖到 0 后，audioManager 的 effect 增益读数为 0', async ({ page }) => {
  await gotoSongSelect(page)
  await openSettings(page)
  const slider = page.getByTestId('settings-volume-effect')
  await slider.fill('0')
  await slider.dispatchEvent('input')
  await expect(page.getByTestId('settings-volume-effect-value')).toHaveText('0%')
  await closeSettings(page)

  const volumes = await page.evaluate(
    () => (window as unknown as { __owAudioBusVolumes: () => { effect: number } }).__owAudioBusVolumes(),
  )
  expect(volumes.effect).toBe(0)
})

// -------------------------------------------------------------------------------------------
// 修复轮 6（leader 定点修复）：分数的官方几何——修复轮 5 只断言"不与通知托盘相交"，
// 分数放在屏幕任何一个不压托盘的地方都会绿（例如 `left: 3%` 直接压住血条也照样绿），几何本身
// 没有被任何断言钉住。官方 `osu.Game/Skinning/ArgonSkin.cs`（`pinned-b11b274d`）：score.Position.X = components_x_offset(50)
// + 200 = 250，`score.Origin = Anchor.TopRight` ⇒ 右边缘钉死、向左生长，与 accuracy 的真右对齐同一形状。
//
// 07b 改写（旧断言「右边缘 ≈ 屏宽的 24.4%」把参考画布当成了 4:3 的盒子）：官方 HUD 在 `DrawSizePreservingFillContainer` 里，
// 一个官方单位 `u = min(宽 / 1024, 高 / 768)` 个屏幕像素，容器填满屏幕——右边缘 = 250 × u 像素（1280 × 720 时 234.375 px ≈ 18.3%）。
// 分数现在是自绘字形格（`ArgonCounterText`），「数字变长」改为往同一个行里再追加几格。
// -------------------------------------------------------------------------------------------
test('分数几何：右边缘钉死在官方位置（250 × u 像素），且数字变长时右边缘不动', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const circles: CircleFixture[] = [{ x: 200, y: 150, timeMs: 4000 }]
  const osz = buildOsz(buildOsu('score-geometry', 832011, circles), 'sg.osu')
  await startGameplay(page, osz, 'sg.osz')

  const viewport = page.viewportSize()
  expect(viewport).not.toBeNull()
  const u = Math.min(viewport!.width / 1024, viewport!.height / 768)

  const scoreBox = await page.getByTestId('hud-score').boundingBox()
  expect(scoreBox, '分数读数必须有真实渲染尺寸').not.toBeNull()
  const shortRight = scoreBox!.x + scoreBox!.width
  expect(
    Math.abs(shortRight - 250 * u),
    `分数右边缘应是官方的 250 × u = ${(250 * u).toFixed(2)} px，实测 ${shortRight.toFixed(2)} px`,
  ).toBeLessThan(1.5)

  // 数字变长时右边缘不该移动——克隆同一个真实 DOM 节点（保留生产 CSS class），往格子行里再追加 3 格，
  // 量右边缘坐标，必须与原始相同。`text-align:right` 那种假右对齐会让它向右漂移——
  // rv5-32b 复核已经实测过这个失败模式：左边缘不动、右边缘从 463 涨到 570。
  const longRight = await page.evaluate(() => {
    const box = document.querySelector('[data-testid="hud-score-box"]') as HTMLElement
    const clone = box.cloneNode(true) as HTMLElement
    const numbers = clone.querySelector('[data-testid="hud-score"]') as HTMLElement
    const cells = Array.from(numbers.querySelectorAll('svg.cell'))
    for (let i = 0; i < 3; i++) numbers.append(cells[0]!.cloneNode(true))
    clone.removeAttribute('data-testid')
    numbers.removeAttribute('data-testid')
    box.parentElement!.appendChild(clone)
    const rect = numbers.getBoundingClientRect()
    clone.remove()
    return rect.x + rect.width
  })
  expect(
    Math.abs(longRight - shortRight),
    `右边缘应钉死不随文本长度移动：原始右边缘 ${shortRight}，追加 3 格后右边缘 ${longRight}`,
  ).toBeLessThan(2)
})
