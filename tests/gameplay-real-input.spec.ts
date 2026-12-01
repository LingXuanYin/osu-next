// 25b 号票：四模式真实输入接线的验收端到端。这批用例存在的全部理由见票面正文——此前 22 条端到端
// 一次键盘都没按过，三个模式的真实输入断了很久没人发现（catch 完全不动、mania 只能点、taiko 时间戳
// 没修正/键位写死）。**这里的每一条断言都要能指出"实现错了它会怎么红"**：
//   - `hud-score`/`hud-progress` 不作为"catch 接上了"的证据（默认接盘位置能无输入自然接到水果，
//     `judgedCount` 也会被自动 miss 推高）——catch 用 `catcherX` 的绝对位移代替。
//   - 改键测试直接调用官方存取入口 `setSetting()`（`Gameplay.svelte` 新增的
//     `window.__owSetKeyBindingOverrides`），不经设置页，也不依赖持久化：这里测的是游玩屏读不读改键表。
//     （本票写这段时，`bindPersistence()` 全仓还没有调用点；2026-09-13 起由 `src/main.ts:14` 在挂载前接上，
//     改键经设置页落盘、刷新后仍在，由 `tests/32e-keybind-override-persist.spec.ts` 端到端覆盖。）
//
// ⚠️ 本文件按 25b 号票正文硬约束**没有跑过**（"不要跑 npx playwright test/npm run preview"）——
// leader 统一跑 e2e 时请把这批也纳入，并把结果如实写回票面。

import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { demoOszPayload } from './helpers/demoOsz'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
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
  test(`${mode}: 真按键盘（page.keyboard）驱动判定，hud-score 从 0 变为正数`, { tag: '@gpu' }, async ({ page }) => {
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
// 验收条件 1（catch）+ 6（暂停时手里按着方向键，恢复后接盘不会自己滑走）
// -------------------------------------------------------------------------------------------

test('catch: 真按 ArrowLeft 移动接盘（catcherX 绝对位移），暂停期间持有的动作不会在恢复后继续生效', { tag: '@gpu' }, async ({ page }) => {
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
// 验收条件 3：osu! 滑条跟随靠真实指针工作，按住沿滑条移动能拿到 tick，中途划走会掉 tick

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

test('改键生效：把 osu! leftButton 改绑到 Q，旧键 Z 不再触发、新键 Q 能打中', { tag: '@gpu' }, async ({ page }) => {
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
