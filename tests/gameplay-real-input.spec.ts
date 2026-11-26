// 25b 号票：四模式真实输入接线的验收端到端。这批用例存在的全部理由见票面正文——此前 22 条端到端
// 一次键盘都没按过，三个模式的真实输入断了很久没人发现（catch 完全不动、mania 只能点、taiko 时间戳
// 没修正/键位写死）。**这里的每一条断言都要能指出"实现错了它会怎么红"**：
//   - `hud-score`/`hud-progress` 不作为"catch 接上了"的证据（默认接盘位置能无输入自然接到水果，
//     `judgedCount` 也会被自动 miss 推高）——catch 用 `catcherX` 的绝对位移代替。
//   - 转盘/滑条用 `window.__owGameplayRuleset()`（`Gameplay.svelte` 本票新增的测试专用只读钩子）
//     直接读判定核心的 `spinnerStates`/`sliderStates`，不经过 HUD 的间接推断。
//   - 改键测试直接调用官方存取入口 `setSetting()`（`Gameplay.svelte` 新增的
//     `window.__owSetKeyBindingOverrides`），不经设置页，也不依赖持久化：这里测的是游玩屏读不读改键表。
//     （本票写这段时，`bindPersistence()` 全仓还没有调用点；2026-09-13 起由 `src/main.ts:14` 在挂载前接上，
//     改键经设置页落盘、刷新后仍在，由 `tests/32e-keybind-override-persist.spec.ts` 端到端覆盖。）
//
// ⚠️ 本文件按 25b 号票正文硬约束**没有跑过**（"不要跑 npx playwright test/npm run preview"）——
// leader 统一跑 e2e 时请把这批也纳入，并把结果如实写回票面。

import { test, expect } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import { chord, rulesetOverrideKey, type RulesetKeyBindingOverrides } from '../src/settings/keybinds.ts'

function buildOsz(osuText: string, name: string, durationMs: number): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const zipped = zipSync({ [`${name}.osu`]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes })
  return Buffer.from(zipped)
}

function readHudScore(text: string | null): number {
  return Number((text ?? '0').replace(/,/g, ''))
}

// -------------------------------------------------------------------------------------------
// 验收条件 1：四个模式各有一条真按键盘的端到端。taiko/mania 的真实键位通道
// （`TaikoPlayfieldRenderer.attachInput`/`attachManiaInput`）只认物理键，不看光标位置，spam 按键
// 即可；osu! 判定的是"按下瞬间光标在哪"（`InputCapture.ts` 头注释），必须先把光标移到物件上，
// 见下面单独的 osu! 用例。
// -------------------------------------------------------------------------------------------

/** 默认键位（`keybinds.ts`，逐字核对，不是推断）：
 *  taiko `TAIKO_DEFAULTS` rimLeft=d / centreLeft=f / centreRight=j / rimRight=k；
 *  mania `maniaSingleStageDefaults(4)` key0=d / key1=f / key2=j / key3=k。 */

/** 按物件时刻驱动，要驱动前几个物件。多于 1 个是刻意的：只要其中任意一个落进判定窗，
 *  分数就为正，不依赖任何单次 CDP 往返的抖动。 */
const DRIVEN_OBJECT_COUNT = 10
/** 在物件时刻之前这么多毫秒解除页内等待，把 `page.keyboard.press` 的两次 CDP 往返算进去——
 *  实测往返合计约 10~40ms，所以按键实际落在 t-50..t-20，稳稳在 taiko/mania 的 Ok 窗口内
 *  （远比 Great 窗宽）。**不要把它调到 0**：那样按键必然迟到，迟到多少完全取决于当时的机器负载。 */
const PRESS_LEAD_MS = 60

/** 页内等待到指定谱面时刻——与 `gameplay-osu-tracer.spec.ts` 同一套时基收口点写法。 */
async function waitUntilTrackTime(page: import('@playwright/test').Page, targetMs: number): Promise<void> {
  await page.evaluate(async (t) => {
    await new Promise<void>((resolve) => {
      function poll() {
        if ((window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= t) {
          resolve()
          return
        }
        requestAnimationFrame(poll)
      }
      poll()
    })
  }, targetMs)
}

for (const mode of ['taiko', 'mania'] as const) {
  test(`${mode}: 真按键盘（page.keyboard）驱动判定，hud-score 从 0 变为正数`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload(mode))

    const startButton = page.getByTestId('start-difficulty').first()
    await expect(startButton).toBeVisible({ timeout: 20000 })
    await startButton.click()

    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
    await expect(page.getByTestId('hud-health')).toBeVisible()

    const before = readHudScore(await page.getByTestId('hud-score').textContent())
    expect(before, '起播即刻分数应为 0——不能是"没按键也有分"的假阳性起点').toBe(0)

    // 从判定核心自己读物件时刻与该按哪个键，**不在测试里重推一遍转换链**——demo 谱面的物件
    // 时刻是转换器算出来的，测试里照抄一份就会在转换链变化时静默漂移。
    const schedule = await page.evaluate((m) => {
      const ruleset = (window as unknown as { __owGameplayRuleset: () => unknown }).__owGameplayRuleset() as {
        objectStates?: readonly { kind: string; time: number; hitType?: string }[]
        columnObjects?: readonly { kind: string; column: number; time?: number; headTime?: number }[]
      }
      if (m === 'taiko') {
        return (ruleset.objectStates ?? [])
          .filter((o) => o.kind === 'hit')
          .map((o) => ({ timeMs: o.time, key: o.hitType === 'rim' ? 'd' : 'f' }))
      }
      return (ruleset.columnObjects ?? [])
        .filter((o) => o.kind === 'tap')
        .map((o) => ({ timeMs: o.time!, column: o.column }))
        .map((o) => ({ timeMs: o.timeMs, key: ['d', 'f', 'j', 'k'][o.column % 4]! }))
    }, mode)

    expect(
      schedule.length,
      `前提不成立：${mode} 的 demo 谱面没解析出可驱动的物件，这条用例什么都没测到`,
    ).toBeGreaterThan(0)

    const driven = schedule.slice(0, DRIVEN_OBJECT_COUNT)
    for (const item of driven) {
      await waitUntilTrackTime(page, item.timeMs - PRESS_LEAD_MS)
      await page.keyboard.press(item.key)
    }

    await page.waitForTimeout(300)
    const after = readHudScore(await page.getByTestId('hud-score').textContent())
    expect(
      after,
      `${mode}: 按着物件时刻真按了 ${driven.length} 次键盘之后 hud-score 仍为 0——键盘输入根本没有接到判定核心`,
    ).toBeGreaterThan(0)

    expect(errors, `${mode} 有页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// -------------------------------------------------------------------------------------------
// 25c 号票验收条件 3：mania 下光标停在有音符的列上、按 osu! 键位（Z/X），分数保持 0（绝对值断言）。
// 正对照（同一条用例，同一次运行）：紧接着用真实 mania 列键（d/f/j/k）驱动后续物件，分数必须
// 变正——否则"按 Z 分数为 0"可能只是因为这个时段本来就打不中任何物件（谱面/时基问题），
// 不是"Z 被正确忽略"这个回归本身。
// -------------------------------------------------------------------------------------------
test('mania: 光标停在音符列上按 osu! 的 Z/X 不产生任何判定（分数恒为 0）；紧接着用真实列键驱动分数才变正', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('mania'))

  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const before = readHudScore(await page.getByTestId('hud-score').textContent())
  expect(before, '起播即刻分数应为 0').toBe(0)

  // 光标停在舞台正中——mania 谱面所有列都横向铺满舞台宽度，正中必然落在某一列的判定区域内
  // （`ManiaPlayfieldRenderer.toModelInput` 现在恒返回 `null`，见该文件头注释 25c 号票第 2 条收口，
  // 具体停在哪一列已经不影响这条用例：这里要验证的正是"不管停在哪一列，Z/X 都不该有反应"）。
  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { left: rect.left, top: rect.top, width: el.clientWidth, height: el.clientHeight }
  })
  await page.mouse.move(stageBox.left + stageBox.width / 2, stageBox.top + stageBox.height / 2)

  // 与"taiko/mania 真按键盘"用例同一套方法论：从判定核心自己读物件时刻/列号，不在测试里重推。
  const schedule = await page.evaluate(() => {
    const ruleset = (window as unknown as { __owGameplayRuleset: () => unknown }).__owGameplayRuleset() as {
      columnObjects?: readonly { kind: string; column: number; time?: number; headTime?: number }[]
    }
    return (ruleset.columnObjects ?? [])
      .filter((o) => o.kind === 'tap')
      .map((o) => ({ timeMs: o.time!, column: o.column }))
      .map((o) => ({ timeMs: o.timeMs, correctKey: ['d', 'f', 'j', 'k'][o.column % 4]! }))
  })
  expect(schedule.length, '前提不成立：mania demo 谱面没解析出可驱动的物件').toBeGreaterThan(4)

  // 前半段：光标停在列上，按 osu! 的 Z/X（`OSU_DEFAULTS` 的 leftButton/rightButton）——
  // 25c 号票第 2 条修复前，`InputCapture.ts` 的降级后备通道会把这当成一次"点击"转给
  // `ManiaPlayfieldRenderer.toModelInput`，命中光标所在列。交替按 Z/X 而不是只按一个，
  // 覆盖"改绑成 Z"那种更隐蔽的重叠场景（票面原话）。
  const wrongKeyDriven = schedule.slice(0, DRIVEN_OBJECT_COUNT)
  for (const [i, item] of wrongKeyDriven.entries()) {
    await waitUntilTrackTime(page, item.timeMs - PRESS_LEAD_MS)
    await page.keyboard.press(i % 2 === 0 ? 'z' : 'x')
  }
  await page.waitForTimeout(300)
  const afterWrongKeys = readHudScore(await page.getByTestId('hud-score').textContent())
  expect(
    afterWrongKeys,
    `光标停在音符列上按 osu! 的 Z/X 之后 hud-score 应该恒为 0，实际=${afterWrongKeys}——` +
      'ManiaPlayfieldRenderer.toModelInput 的鼠标点列降级后备没有被真正收掉',
  ).toBe(0)

  // 前提自检：前半段全部 10 个物件都判 miss（外加窗口内没被驱动的长条头/尾），mania 用
  // `LegacyDrainingHealthProcessor`——`healthProcessor.ts` `ManiaHealthProcessor` 的 Miss 罚血是
  // `-(hpSetting+1)*0.0075`，demo 谱面 `HPDrainRate:4` 换算每次 miss 约 -0.0375，10~12 次不足以
  // 打空一整条命；这里仍然显式断言"游玩屏还活着、没有因为连续 miss 提前 fail 掉线"——
  // 否则正对照段会打在一个已经卸载的 `Gameplay.svelte` 上，`__owGameplayRuleset` 消失会被
  // 误诊成"Z/X 修复"本身的问题（advisor 2026-09-13 复核指出的风险）。
  await expect(page.getByTestId('playfield-stage'), '前提不成立：前半段的连续 miss 已经导致游玩屏提前失败退出，正对照段无法继续').toBeVisible()
  await expect(page.getByTestId('hud-health'), '前提不成立：前半段的连续 miss 已经导致游玩屏提前失败退出，正对照段无法继续').toBeVisible()

  // 正对照：紧接着用真实 mania 列键驱动后续物件，分数必须变正——证明"前半段是 0"不是因为
  // 这段谱面本来就打不中任何东西（时基/谱面问题），而是"Z/X 被正确忽略"这个回归修复本身。
  const correctKeyDriven = schedule.slice(DRIVEN_OBJECT_COUNT, DRIVEN_OBJECT_COUNT + DRIVEN_OBJECT_COUNT)
  expect(correctKeyDriven.length, '前提不成立：mania demo 谱面物件数不够驱动正对照段').toBeGreaterThan(0)
  for (const item of correctKeyDriven) {
    await waitUntilTrackTime(page, item.timeMs - PRESS_LEAD_MS)
    await page.keyboard.press(item.correctKey)
  }
  await page.waitForTimeout(300)
  const afterCorrectKeys = readHudScore(await page.getByTestId('hud-score').textContent())
  expect(
    afterCorrectKeys,
    `正对照失败：紧接着用真实列键驱动之后 hud-score 仍为 0（前半段=${afterWrongKeys}）——` +
      '说明这段谱面本身打不中任何物件，"Z/X 分数恒为 0" 这条断言测不出真正的回归',
  ).toBeGreaterThan(0)

  expect(errors, `mania Z/X 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 验收条件 1（catch）+ 6（暂停时手里按着方向键，恢复后接盘不会自己滑走）
// -------------------------------------------------------------------------------------------

test('catch: 真按 ArrowLeft 移动接盘（catcherX 绝对位移），暂停期间持有的动作不会在恢复后继续生效', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('catch'))

  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const readCatcherX = () => page.evaluate(() => (window as unknown as { __owGameplayRuleset: () => { catcherX: number } }).__owGameplayRuleset().catcherX)

  const startX = await readCatcherX()

  // ---- 验收条件 1：真实键盘输入确实驱动了接盘移动 ----
  // `Catcher.BASE_WALK_SPEED = 0.5` osu!px/ms（`geometry.ts`），接盘从 `PLAYFIELD_WIDTH/2 = 256`
  // 起步——按住 700ms 会移动 ~350px，早已把接盘顶到 `clampCatcherX` 的左墙（0）。若真的顶墙，
  // 下面"恢复后 catcherX 不再变化"的断言会不管有没有修好"暂停先松手"都恒真（已经无路可退），
  // 是一条会"怎么错都是绿"的断言——改成 300ms（~150px，落在 106 附近，离两侧墙都有余量）。
  await page.keyboard.down('ArrowLeft')
  await page.waitForTimeout(300)
  const movedX = await readCatcherX()
  expect(movedX, 'ArrowLeft 按住 300ms 后接盘应该真的向左移动了——不是"按了没反应"').toBeLessThan(startX - 5)

  // ---- 验收条件 6：暂停时手里还按着 ArrowLeft（从未发送 keyup），恢复后不应该继续自己往左滑 ----
  await page.keyboard.press('Escape') // 触发 requestPause——`dispatch()` 应当在闸门关上前补发一次松开
  await expect(page.getByTestId('pause-menu')).toBeVisible()

  const pausedX = await readCatcherX()
  // 前提自检：`pausedX` 必须离左墙（0）足够远，下面"恢复后不再变化"才是有意义的断言——否则接盘
  // 已经顶墙，不管暂停有没有真的补发松开，恢复后都测不出"继续往左滑"这个回归。
  expect(pausedX, `前提不成立：接盘已经顶墙或接近顶墙（pausedX=${pausedX}），下面的"暂停后不再变化"断言测不出真正的回归`).toBeGreaterThan(40)
  await page.getByTestId('pause-resume').click()
  // 非 osu! 模式走 2 秒倒计时确认门（`ResumeGate.svelte` COUNTDOWN_MS=2000）。
  await expect(page.getByTestId('resume-countdown')).toBeVisible()
  await page.waitForTimeout(2400)

  // 恢复后不再发送任何输入，静候一段时间——如果暂停未真正"松手"，`moveLeftPressed` 会一直是
  // true，接盘会继续向左移动直到撞墙；正确实现下 catcherX 应该原地不动。
  await page.waitForTimeout(700)
  const afterResumeX = await readCatcherX()
  expect(
    Math.abs(afterResumeX - pausedX),
    `恢复后没有任何新输入，catcherX 不应该继续变化（暂停前 ${pausedX}，恢复后 ${afterResumeX}）——` +
      `变化说明暂停时没有把持有中的 moveLeft 补发一次松开，ruleset 一直以为按着`,
  ).toBeLessThan(1)

  await page.keyboard.up('ArrowLeft')
  expect(errors, `catch 有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 验收条件 2 + 5：osu! 转盘靠真实指针输入转起来（page.mouse 画圈）；画布外松开后 isDownAt 不再为真
// -------------------------------------------------------------------------------------------

function buildSpinnerOsu(): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Spinner Input Fixture
TitleUnicode:Spinner Input Fixture
Artist:25b
ArtistUnicode:25b
Creator:25b
Version:Spinner
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,192,1000,12,0,5000,0:0:0:0:
`
}

test('osu!: 转盘靠真实指针输入（page.mouse.move 绕中心画圈）转起来；画布外松开后不再继续累计旋转', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 转盘窗口放宽到 1000~5000ms（原先 1000~3200ms 只有 2200ms）：下面画圈用的是真实
  // `page.mouse.move` CDP 往返，不是同步 `dispatchEvent`，在负载较高的环境下一批调用可能吃掉不小
  // 一截墙钟时间——如果转盘窗口卡得太紧，画圈还没画完转盘就已经自然结束，"松开后不再累计旋转"
  // 这条断言会不管 `'up'` 有没有真的正确闭合按下区间都恒真，是一条"怎么错都是绿"的断言。
  // 音频总长放到 8000ms，给"松开之后再画一小段圈"留出转盘结束之外的真实窗口。
  const oszBuffer = buildOsz(buildSpinnerOsu(), 'spinner-fixture', 8000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'spinner-fixture.osz', mimeType: 'application/octet-stream', buffer: oszBuffer })

  const startButton = page.getByTestId('start-difficulty')
  await expect(startButton).toBeVisible()
  await startButton.click()

  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const centre = transform.toCanvas(256, 192)
  const centreClient = { x: stageBox.left + centre.x, y: stageBox.top + centre.y }
  // 半径 50 osu-pixel 的圆，转换成画布像素半径——`transform.scale` 是 osu-pixel→画布像素的缩放系数。
  const radiusCanvasPx = 50 * transform.scale

  // 等到转盘的起始时刻（真实时基，`installTrackTimeCapture` 注入的 `__owCurrentTrackTimeMs`）。
  await page.evaluate(async (targetMs) => {
    await new Promise<void>((resolve) => {
      function poll() {
        if ((window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= targetMs) {
          resolve()
          return
        }
        requestAnimationFrame(poll)
      }
      poll()
    })
  }, 1000)

  // 回归防护：全程握着 C（smoke，`OSU_DEFAULTS` 里与 `leftButton`/`rightButton` 完全独立的第三个
  // 动作）——`InputCapture.ts` 的 `HeldActionTracker.heldKeys` 会同时记录 C，若"'up' 该不该发"错误
  // 地读全局 `tracker.isAnyHeld`（而不是只数 `leftButton`/`rightButton` 是否还激活），松开鼠标左键
  // 时 C 仍按着会把该发的 `'up'` 吞掉，转盘会在没按住鼠标的情况下继续累计旋转。
  await page.keyboard.down('c')
  await page.mouse.move(centreClient.x + radiusCanvasPx, centreClient.y)
  await page.mouse.down()

  // 10 圈，每圈 24 个采样点（步进 15°，远小于 `OsuRuleset.advanceSpinner` 的 180° 折返阈值）。
  //
  // **画圈这 241 个点用页内 `dispatchEvent` 逐点派发，不用 `page.mouse.move`**：后者每次是一个
  // CDP 往返，241 次在这台机器上实测要吃掉 3 秒以上墙钟时间，转盘窗口（1000~5000ms）还没画完就
  // 自然结束了——那样"松开后不再累计旋转"会退化成一条恒真断言，正是本文件到处在防的那种。
  // 页内派发走的是**同一个** `pointermove` 监听、同一个真实 `PointerEvent` 对象（`InputCapture.ts`
  // 与判定链路里没有任何地方读 `isTrusted`），与 `gameplay-osu-tracer.spec.ts` 和本文件的滑条用例
  // 是同一套写法；按下与松开仍然走真实 `page.mouse.down()`/`up()`，"在画布外松开"这条语义不受影响。
  //
  // 每转完一圈让出一帧：`dispatchEvent` 没有 Chromium 对真实 `pointermove` 的 rAF 合并，241 个点
  // 若压在同一帧里，虽然角度累积仍然正确（转盘按采样点逐点积分，不按时间），但就测不到"rAF 循环
  // 真的在消费这些采样"这一半。让出一帧让它更接近真实节奏。
  const REVOLUTIONS = 10
  const STEPS_PER_REV = 24
  await page.evaluate(
    async ({ cx, cy, r, revolutions, stepsPerRev }) => {
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      for (let i = 0; i <= revolutions * stepsPerRev; i++) {
        const angle = (i / stepsPerRev) * 2 * Math.PI
        stageEl.dispatchEvent(
          new PointerEvent('pointermove', {
            clientX: cx + r * Math.cos(angle),
            clientY: cy + r * Math.sin(angle),
            // 25c 号票复核：`InputCapture.ts` 的 `onPointerMove` 现在按 `e.buttons` 位掩码判断
            // "左键是否还按着"（不再是 `e.button`）——这段循环发生在真实 `page.mouse.down()` 之后，
            // 物理上左键全程按住，`buttons` 必须显式带上 `1`（primary，W3C §3.1.1.3），否则
            // `PointerEvent` 构造函数的默认值是 0，会被 `PointerButtonsTracker` 读成"左键已经松开"，
            // 转盘在画完第一个采样点就会误判 'up'。`button: -1` 同一处道理：这些点本身没有携带任何
            // 按键状态变化（W3C §3.1.1.2），不是-1 也不影响这里的正确性，但更贴近真实语义。
            buttons: 1,
            button: -1,
            bubbles: true,
            cancelable: true,
          }),
        )
        if (i % stepsPerRev === stepsPerRev - 1) await nextFrame()
      }
    },
    { cx: centreClient.x, cy: centreClient.y, r: radiusCanvasPx, revolutions: REVOLUTIONS, stepsPerRev: STEPS_PER_REV },
  )

  // 验收条件 5：在画布外松开——坐标特意选在舞台矩形之外。`InputCapture.ts` 的 `pointerup` 挂在
  // `window` 上，真实鼠标事件的坐标系是全局屏幕坐标，`page.mouse.up()` 松开时用的就是最后一次
  // `page.mouse.move` 到的位置；这里先把指针挪到画布外再松开。
  await page.mouse.move(stageBox.left - 300, stageBox.top - 300)
  await page.mouse.up()

  await page.waitForTimeout(200) // 留给游玩屏的 rAF 循环至少跑一帧，消费掉已记录的采样

  // 前提自检，且放在任何旋转量断言之前：如果这批真实 CDP 往返本身耗时过长，转盘可能已经在
  // 画圈/松开的过程中自然结束（endTime=5000ms）——那样的话，不管 'up' 有没有真的闭合按下区间，
  // 后面"松开后不再累计旋转"都会恒真。这里先确认此刻还没到那个边界，一旦触发就直接在这里说明是
  // 环境耗时问题，而不是让它伪装成"旋转量断言失败=输入没接上"。
  const trackTimeAfterRelease = await page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs())
  expect(
    trackTimeAfterRelease,
    `前提不成立：这批真实 page.mouse.move/up 耗时过长，转盘已经结束或接近结束（当前谱面时间 ${trackTimeAfterRelease}ms，结束时刻 5000ms）——` +
      `不是输入接线的问题，是这台机器上跑这条用例的 CDP 往返太慢，需要进一步放宽转盘窗口或减少采样点`,
  ).toBeLessThan(4700)

  const spinnerState = await page.evaluate(() => {
    const ruleset = (
      window as unknown as {
        __owGameplayRuleset: () => { spinnerStates: readonly { totalRotationDeg: number; spinsRequired: number; ticks: readonly { kind: string; judged: boolean; result: number | null }[] }[] }
      }
    ).__owGameplayRuleset()
    const s = ruleset.spinnerStates[0]!
    return { totalRotationDeg: s.totalRotationDeg, spinsRequired: s.spinsRequired, ticks: s.ticks.map((t) => ({ kind: t.kind, judged: t.judged, result: t.result })) }
  })

  expect(spinnerState.totalRotationDeg, '10 圈画圈之后累计旋转量应该明显为正').toBeGreaterThan(0)
  // 前提自检：10 圈必须超过这条 fixture 实际的 bonus 阈值（`spinsRequired+2`，读 ruleset 自己算出来
  // 的 `spinsRequired`，不在测试里重新推一遍 `OsuRuleset.ts` 的公式），否则下面"至少一个 bonus tick"
  // 测不出真正的回归。
  expect(spinnerState.spinsRequired + 2, '前提不成立：10 圈没有超过这条 fixture 的 bonus 阈值').toBeLessThan(REVOLUTIONS)
  const bonusHit = spinnerState.ticks.some((t) => t.kind === 'bonus' && t.judged && t.result !== null && t.result !== HitResult.IgnoreMiss)
  expect(bonusHit, `期望至少一个 bonus tick 命中，实际 ticks=${JSON.stringify(spinnerState.ticks)}`).toBe(true)

  // 验收条件 5 的直接证据：松开之后再画一小段圈（不按住），旋转量不应该继续增加。
  const rotationAfterRelease = spinnerState.totalRotationDeg
  await page.mouse.move(centreClient.x + radiusCanvasPx, centreClient.y)
  await page.mouse.move(centreClient.x, centreClient.y + radiusCanvasPx)
  await page.mouse.move(centreClient.x - radiusCanvasPx, centreClient.y)
  await page.waitForTimeout(150)
  const rotationAfterExtraMoves = await page.evaluate(
    () => (window as unknown as { __owGameplayRuleset: () => { spinnerStates: readonly { totalRotationDeg: number }[] } }).__owGameplayRuleset().spinnerStates[0]!.totalRotationDeg,
  )
  expect(
    rotationAfterExtraMoves,
    `松开之后（画布外，未按住）继续移动指针不应该再累计旋转——松开前 ${rotationAfterRelease}，之后 ${rotationAfterExtraMoves}，` +
      `变化说明 'up' 没有真正闭合按下区间（isDownAt 一直为真）`,
  ).toBeCloseTo(rotationAfterRelease, 0)

  await page.keyboard.up('c') // 松开全程按住的 smoke——不影响上面已经做完的断言，只是清理状态。
  expect(errors, `osu 转盘用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 25c 号票验收条件 2：鼠标左右键"和弦"（同时按住）端到端——`page.mouse` 是真实 CDP 鼠标事件，
// 走 Chromium 原生鼠标输入管线，产出的是浏览器自己合成的真实 `PointerEvent`（不是页内
// `new PointerEvent()` 手搓的对象），理论上应该完整遵守 W3C Pointer Events 的"和弦"语义。
// ⚠️ 若这条用例在真实浏览器里跑出来的行为与规范语义不同（比如 CDP 合成事件的 `buttons` 位掩码
// 与真实硬件不一致），按票面红线**照实写进报告**，不允许为了让用例变绿而改写成绕开和弦的写法。
// -------------------------------------------------------------------------------------------
function buildChordSpinnerOsu(): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Chord Spinner Fixture
TitleUnicode:Chord Spinner Fixture
Artist:25c
ArtistUnicode:25c
Creator:25c
Version:ChordSpinner
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,192,1000,12,0,3000,0:0:0:0:
256,192,3800,5,0
`
}

test('osu!: 鼠标左右键和弦（同时按住）不会卡住转盘的按下区间；松开后再单独点一下左键能正常产出一次判定', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const oszBuffer = buildOsz(buildChordSpinnerOsu(), 'chord-spinner-fixture', 6000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'chord-spinner-fixture.osz', mimeType: 'application/octet-stream', buffer: oszBuffer })

  const startButton = page.getByTestId('start-difficulty')
  await expect(startButton).toBeVisible()
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const centre = transform.toCanvas(256, 192)
  const centreClient = { x: stageBox.left + centre.x, y: stageBox.top + centre.y }
  const radiusCanvasPx = 50 * transform.scale

  function pointOnCircle(angleDeg: number): { x: number; y: number } {
    const rad = (angleDeg * Math.PI) / 180
    return { x: centreClient.x + radiusCanvasPx * Math.cos(rad), y: centreClient.y + radiusCanvasPx * Math.sin(rad) }
  }

  await waitUntilTrackTime(page, 1000)

  // 票面原话的精确序列：down(left) → down(right) → up(left) → up(right)——中间穿插真实
  // `page.mouse.move` 画一段弧，制造"和弦持有期间转盘确实在转"这个前提，否则下面"松开后不再累计"
  // 会退化成一条恒真断言（这段时间转盘压根没转过，"不再增加"当然成立）。
  const p0 = pointOnCircle(0)
  await page.mouse.move(p0.x, p0.y)
  await page.mouse.down({ button: 'left' })
  const p1 = pointOnCircle(60)
  await page.mouse.move(p1.x, p1.y, { steps: 8 })
  await page.mouse.down({ button: 'right' }) // 和弦：左键仍按着的情况下再按右键
  const p2 = pointOnCircle(120)
  await page.mouse.move(p2.x, p2.y, { steps: 8 }) // 两键都按着时继续画，制造"确实在转"的前提
  await page.mouse.up({ button: 'left' }) // 先松开左键（非触发键那一侧）——右键仍按着
  const p3 = pointOnCircle(180)
  await page.mouse.move(p3.x, p3.y, { steps: 8 }) // 只剩右键按着时继续画，同样应该继续累计
  await page.mouse.up({ button: 'right' }) // 最后一个键松开——区间应该在这里才真正闭合

  await page.waitForTimeout(150)
  const rotationAtRelease = await page.evaluate(
    () => (window as unknown as { __owGameplayRuleset: () => { spinnerStates: readonly { totalRotationDeg: number }[] } }).__owGameplayRuleset().spinnerStates[0]!.totalRotationDeg,
  )
  expect(rotationAtRelease, '和弦持有期间画了三段弧，累计旋转量应该明显为正——否则下面的"不再增加"测不出真正的回归').toBeGreaterThan(0)

  // 两键都已经松开：继续在转盘上移动指针，累计旋转量不应该再增加。
  // 前提：转盘在 3000ms 结束，下面这几次 `mouse.move`/`waitForTimeout` 必须仍发生在 3000ms 之前，
  // 否则"松开后不再累计"会和"转盘已经自然结束、谁都不会再累计"混在一起，测不出真正的回归
  // （advisor 2026-09-13 复核指出的红线缺口）。
  const trackTimeBeforePostReleaseMove = await page.evaluate(
    () => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs(),
  )
  expect(trackTimeBeforePostReleaseMove, '前提不成立：和弦序列本身（含 waitForTimeout(150)）已经耗时到转盘结束（3000ms）之后，下面的"松开后不再累计"测不出回归——需要缩短前面的步骤或加快环境').toBeLessThan(3000)
  const p4 = pointOnCircle(240)
  const p5 = pointOnCircle(300)
  await page.mouse.move(p4.x, p4.y, { steps: 8 })
  await page.mouse.move(p5.x, p5.y, { steps: 8 })
  await page.waitForTimeout(150)
  const trackTimeAfterPostReleaseMove = await page.evaluate(
    () => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs(),
  )
  expect(trackTimeAfterPostReleaseMove, `前提不成立/环境耗时过长：读数时谱面时间已经到了 ${trackTimeAfterPostReleaseMove}ms，超过转盘结束时刻（3000ms）——"不再累计"这条断言测的会是"转盘自己结束了"而不是"和弦松开正确闭合了按下区间"`).toBeLessThan(3000)
  const rotationAfterRelease = await page.evaluate(
    () => (window as unknown as { __owGameplayRuleset: () => { spinnerStates: readonly { totalRotationDeg: number }[] } }).__owGameplayRuleset().spinnerStates[0]!.totalRotationDeg,
  )
  expect(
    rotationAfterRelease,
    `和弦的两个键都已经松开，继续移动指针一点旋转量都不应该再累计——松开时 ${rotationAtRelease}，之后 ${rotationAfterRelease}，` +
      `不相等说明"和弦松开"没有正确闭合按下区间`,
  ).toBe(rotationAtRelease)

  // 再点一下左键能正常产出一次判定：转盘结束之后的那个圆圈（3800ms），单独一次真实左键点击。
  const circleCanvas = transform.toCanvas(256, 192)
  await page.mouse.move(stageBox.left + circleCanvas.x, stageBox.top + circleCanvas.y)
  await waitUntilTrackTime(page, 3800 - PRESS_LEAD_MS)
  // 点击前一刻才读分数（不是更早）：转盘在 3000ms 就会自己判完（`OsuRuleset` 的 `spinsRequired`
  // 判定，见其 `applyBeatmap`/`advance` 逻辑），3000~3800ms 之间转盘自身的判定也可能already改动过
  // hud-score——如果在那之前读"点击前分数"，"点击后 > 点击前"会把转盘自己的判定也算进"点击的功劳"，
  // 测不出真正的回归（advisor 2026-09-13 复核指出）。这里紧贴 `mouse.down` 之前读，把窗口收紧到
  // 只剩这一次点击本身。
  const scoreBeforeFinalClick = readHudScore(await page.getByTestId('hud-score').textContent())
  await page.mouse.down({ button: 'left' })
  await page.mouse.up({ button: 'left' })
  await page.waitForTimeout(200)

  const finalScore = readHudScore(await page.getByTestId('hud-score').textContent())
  expect(
    finalScore,
    `和弦按下/松开之后，单独一次左键点击应该能正常打中圆圈让分数变化——点击前 hud-score=${scoreBeforeFinalClick}，点击后=${finalScore}`,
  ).toBeGreaterThan(scoreBeforeFinalClick)

  expect(errors, `osu 和弦用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 验收条件 3：osu! 滑条跟随靠真实指针工作，按住沿滑条移动能拿到 tick，中途划走会掉 tick
// -------------------------------------------------------------------------------------------

const SLIDER_START_MS = 1000
const SLIDER_DURATION_MS = 3000 // pixelLength(300) * beatLength(500) / (sliderMultiplier(0.5) * 100)
/** 尾部再放一个圆圈，**不是凑数**：滑条是这条 fixture 唯一的物件时，它一判完整张图就
 *  `isComplete()`，游玩屏随即卸载，`window.__owGameplayRuleset` 这个测试钩子被 delete
 *  （`Gameplay.svelte` 的 onMount 清理函数），后面读 sliderStates 会直接 TypeError。
 *  放在 5500ms（仍在 6000ms 音轨内），保证断言读数时这一局还没结束。 */
const SLIDER_TAIL_CIRCLE_MS = 5500

function buildSliderTrackingOsu(): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Slider Tracking Fixture
TitleUnicode:Slider Tracking Fixture
Artist:25b
ArtistUnicode:25b
Creator:25b
Version:SliderTracking
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:5
SliderMultiplier:0.5
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
100,192,${SLIDER_START_MS},2,0,L|400:192,1,300
256,192,${SLIDER_TAIL_CIRCLE_MS},5,0
`
}

/** 滑条球在给定谱面时间的 osu-pixel 位置——匀速直线，与 fixture 的 `L|400:192` 一致。 */
function ballOsuPixelAt(timeMs: number): { x: number; y: number } {
  const t = Math.min(1, Math.max(0, (timeMs - SLIDER_START_MS) / SLIDER_DURATION_MS))
  return { x: 100 + 300 * t, y: 192 }
}

test('osu!: 滑条跟随靠真实指针工作——按住沿滑条移动的 tick 命中，中途划走之后的 tick 判 miss', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const oszBuffer = buildOsz(buildSliderTrackingOsu(), 'slider-tracking-fixture', 6000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'slider-tracking-fixture.osz', mimeType: 'application/octet-stream', buffer: oszBuffer })

  const startButton = page.getByTestId('start-difficulty')
  await expect(startButton).toBeVisible()
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)

  function clientAt(osuX: number, osuY: number): { x: number; y: number } {
    const c = transform.toCanvas(osuX, osuY)
    return { x: stageBox.left + c.x, y: stageBox.top + c.y }
  }

  // 全程在一次 page.evaluate 里用 rAF 轮询真实时基调度——与 `gameplay-osu-tracer.spec.ts` 同一套
  // 方法论，`dispatchEvent` 派发真实 `PointerEvent` 对象（票面红线"至少是 dispatchEvent 真实事件
  // 对象"）：滑条 tick 的跟踪判定按"该 tick 名义时刻的插值光标位置"结算（`isTrackingAt` 读
  // `cursor.positionAt(evalTime)`），必须让样本的 `timeMs` 真的落在正确的谱面时刻，不能像转盘那样
  // 一次性同时刻打完。
  const ballAtStart = ballOsuPixelAt(SLIDER_START_MS)
  const ballAt1400 = ballOsuPixelAt(1400)
  const ballAt1900 = ballOsuPixelAt(1900)
  const farAway = clientAt(-2000, 192)

  const waypoints = [
    { atMs: SLIDER_START_MS - 20, client: clientAt(ballAtStart.x, ballAtStart.y), kind: 'down' as const },
    { atMs: 1400, client: clientAt(ballAt1400.x, ballAt1400.y), kind: 'move' as const },
    { atMs: 1900, client: clientAt(ballAt1900.x, ballAt1900.y), kind: 'move' as const },
    // 中途划走：跳到远离滑条路径的位置（osu-pixel (-2000,192) 换算出的画布坐标可能是负数/巨大值，
    // 但 dispatchEvent 不受屏幕物理边界约束，`positionAt` 之后一直会插值/夹到这个位置）。
    { atMs: 2100, client: farAway, kind: 'move' as const },
    { atMs: SLIDER_START_MS + SLIDER_DURATION_MS + 200, client: farAway, kind: 'up' as const },
  ]

  // 与 `gameplay-osu-tracer.spec.ts` 完全同一套时基收口点写法：整段调度在一次 page.evaluate 里
  // 用 rAF 轮询 `window.__owCurrentTrackTimeMs()`。
  await page.evaluate(async (points) => {
    function waitUntilTrackTime(target: number): Promise<void> {
      return new Promise((resolve) => {
        function poll() {
          const now = (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs()
          if (now >= target) {
            resolve()
            return
          }
          requestAnimationFrame(poll)
        }
        poll()
      })
    }

    const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    for (const p of points) {
      await waitUntilTrackTime(p.atMs)
      const type = p.kind === 'down' ? 'pointerdown' : p.kind === 'up' ? 'pointerup' : 'pointermove'
      const target = p.kind === 'up' ? window : stageEl
      // 25c 号票复核：`buttons`/`button` 必须显式匹配这一刻的真实物理状态（`PointerEvent`
      // 构造函数默认 `buttons=0`，不会跟着 `button` 自动推导）——`InputCapture.ts` 的
      // `PointerButtonsTracker` 全程只读 `buttons` 位掩码：
      //   'down' ：从 0 过渡到 1（左键，primary，W3C §3.1.1.3），`button`=0（这次变化的是左键）。
      //   'move' ：左键全程按住，`buttons` 必须保持 1，`button`=-1（没有发生按键状态变化）；
      //            不带上 `buttons:1` 会被读成"左键已经松开"，滑条会在第一次 move 就丢失跟踪。
      //   'up'   ：从 1 过渡到 0，`buttons`=0（默认值天然正确），`button`=0。
      const buttons = p.kind === 'up' ? 0 : 1
      const button = p.kind === 'move' ? -1 : 0
      target.dispatchEvent(new PointerEvent(type, { clientX: p.client.x, clientY: p.client.y, buttons, button, bubbles: true, cancelable: true }))
    }
  }, waypoints)

  await page.waitForTimeout(300) // 留给最后一帧 advance() 把尾部/剩余 tick 结算掉

  const nested = await page.evaluate(() => {
    const ruleset = (window as unknown as { __owGameplayRuleset: () => { sliderStates: readonly { nested: readonly { kind: string; time: number; judged: boolean; result: number | null }[] }[] } }).__owGameplayRuleset()
    return ruleset.sliderStates[0]!.nested.filter((n) => n.kind === 'tick')
  })

  expect(nested.length, '这条 fixture 应该至少生成几个 tick，测试前提不成立就说明 fixture 本身写错了').toBeGreaterThan(2)

  const earlyTicks = nested.filter((n) => n.time <= 2000)
  const lateTicks = nested.filter((n) => n.time > 2200)
  expect(earlyTicks.length, 'fixture 应该至少有一个在划走之前的 tick').toBeGreaterThan(0)
  expect(lateTicks.length, 'fixture 应该至少有一个在划走之后的 tick').toBeGreaterThan(0)

  for (const t of earlyTicks) {
    expect(t.judged, `早期 tick(time=${t.time}) 应该已判定`).toBe(true)
    expect(t.result, `早期 tick(time=${t.time}) 应该命中（LargeTickHit），实际 result=${t.result}`).toBe(HitResult.LargeTickHit)
  }
  for (const t of lateTicks) {
    expect(t.judged, `划走之后的 tick(time=${t.time}) 应该已判定（自动 miss）`).toBe(true)
    expect(t.result, `划走之后的 tick(time=${t.time}) 应该判 miss（LargeTickMiss），实际 result=${t.result}——说明"划走会掉 tick"没有真正生效`).toBe(
      HitResult.LargeTickMiss,
    )
  }

  expect(errors, `osu 滑条用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 验收条件 4：改键生效——把某个动作改绑到另一个物理键，新键能打、旧键不能打
// -------------------------------------------------------------------------------------------

/** 两个圆圈，不是一个：只有一个的话，按 Q 命中之后整张图立刻 `isComplete()`，游玩屏在 150ms 的
 *  等待里就换成了结算页，随后读 `hud-score` 会一直等到超时——断言本身没问题，是被自己命中的
 *  副作用掀翻了。第二个圆圈放在 3500ms（仍在 4000ms 的音轨内），保证读数时这一局还活着。 */
function buildRebindOsu(): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Rebind Fixture
TitleUnicode:Rebind Fixture
Artist:25b
ArtistUnicode:25b
Creator:25b
Version:Rebind
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,192,1500,5,0
64,64,3500,5,0
`
}

test('改键生效：把 osu! leftButton 改绑到 Q，旧键 Z 不再触发、新键 Q 能打中', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const oszBuffer = buildOsz(buildRebindOsu(), 'rebind-fixture', 4000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'rebind-fixture.osz', mimeType: 'application/octet-stream', buffer: oszBuffer })

  const startButton = page.getByTestId('start-difficulty')
  await expect(startButton).toBeVisible()
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()

  // 键盘按下判定用的是"按下瞬间光标在哪"（`InputCapture.ts` 头注释），不是键盘事件本身的坐标——
  // 键盘按下前必须先有一次真实指针移动，把光标定位到物件圆心上，否则 `lastCanvasX/lastCanvasY`
  // 停留在初始值 (0,0)，判定会去查一个不存在物件的位置，命中窗口本身写没写对都测不出来。
  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const circleCanvas = transform.toCanvas(256, 192)
  await page.mouse.move(stageBox.left + circleCanvas.x, stageBox.top + circleCanvas.y)

  // 直接调用官方存取入口 `setSetting()`（经 `Gameplay.svelte` 暴露的测试专用写钩子），
  // 与"设置 UI 改一次绑定"效果完全等价——见文件头注释，不依赖 `bindPersistence()` 是否已经
  // 接进应用启动壳层（那不是本票所有权）。
  const overrides: RulesetKeyBindingOverrides = {
    [rulesetOverrideKey({ ruleset: 'osu', variant: 1 }, 'leftButton')]: [chord('q'), null],
  }
  await page.evaluate((o) => (window as unknown as { __owSetKeyBindingOverrides: (x: unknown) => void }).__owSetKeyBindingOverrides(o), overrides)

  await page.evaluate(async (targetMs) => {
    await new Promise<void>((resolve) => {
      function poll() {
        if ((window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= targetMs) {
          resolve()
          return
        }
        requestAnimationFrame(poll)
      }
      poll()
    })
  }, 1350)

  // 旧键：Z 已经不再绑定 leftButton，按下应该什么都不发生。
  await page.keyboard.press('z')
  await page.waitForTimeout(100)
  const scoreAfterOldKey = readHudScore(await page.getByTestId('hud-score').textContent())
  expect(scoreAfterOldKey, '改键之后按旧键 Z 不应该产生任何分数——说明旧键仍然被当成有效输入').toBe(0)

  // 新键：Q。OD=0 的 Meh 半窗约 200ms，1500ms 物件在 1350ms（提前 150ms）按下仍在窗口内。
  await page.keyboard.press('q')
  await page.waitForTimeout(150)
  const scoreAfterNewKey = readHudScore(await page.getByTestId('hud-score').textContent())
  expect(scoreAfterNewKey, '改键之后按新键 Q 应该命中并产生正分数——说明改键没有真正生效').toBeGreaterThan(0)

  expect(errors, `改键用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})
