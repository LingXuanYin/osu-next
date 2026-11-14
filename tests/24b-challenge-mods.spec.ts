// 24b 号票验收条件 4：MU / AP / AL / SG（osu 与 taiko 两个 ruleset）此前"可勾选却无效"的 mod，
// 从真实入口出发（选歌页勾选 → 开始 → 真实指针/键盘输入）各给一条端到端，断言可观测的绝对效果。
//
// 24b 号票修复轮（verify-24b 独立核实方 P1）：此前这里写着"osu 与 taiko SG 共用同一套
// InputBlockingGate 状态机，单测已覆盖差异分支"——**这句话是错的**：taiko SG 走的是另一份文件
// `taikoSingleTapGate.ts` 的另一套状态机（两把独立的键道锁 + 强音符例外），osu SG 走
// `inputBlockingGate.ts` 的 `createSingleTapGate`，taiko 那条 e2e 一次都不会碰到后者。核实方拔掉
// osu SG 的接线（三元分支换成 `null`）之后现有四条用例照样全绿，证明 osu SG 此前是"接了但没证"——
// 已在下面补一条 osu SG 专用 e2e。AP"禁止玩家移动光标"这一半同样被核实方拔掉（`press.kind ===
// 'move'` 的早退）后全绿证明零覆盖，已在 AP 用例末尾补一条基于 `__owApAppliedInputKinds` 钩子的断言
// （钩子只在这条早退失效、玩家的 move 事件真的走到 `ruleset.applyInput()` 时才会写入 `'move'`）。
//
// 每条用例都要在接线被拔掉时变红——具体拔线点见报告。

import { test, expect } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import {
  waitForGameplayPlaying,
  seekToTrackTime,
  waitForNextRenderFrame,
  playCirclesPreciselyUntilTimedIn,
} from './helpers/gameplayReady'
import { dispatchInPageAt } from './helpers/osu17b-fixtures'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import { odToHitWindows } from '../src/difficulty/difficultyRanges.ts'
import { odToTaikoHitWindows } from '../src/modes/taiko/hitWindows.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

function buildOsz(osuText: string, fileName: string, durationMs = 8000): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

function buildOsu(title: string, setId: number, circles: CircleFixture[]): string {
  const objects = circles.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:24b 号票 ${title}
TitleUnicode:24b 号票 ${title}
Artist:24b-agent
ArtistUnicode:24b-agent
Creator:24b-agent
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

[HitObjects]
${objects}
`
}

// 修复轮 2（核实方推翻「地基级不成立」）：本文件所有调用点原本都用真实播放的 `waitUntilTrackTime`
// 导航到目标谱面时刻——AL/SG/taiko SG/MU 这几条用例只在到达目标时刻后派发一次真实点击/按键，
// 随后只读取判定结果（`readHitResults`/`hud-combo`）或纯 combo 函数（音量），不依赖真实经过的时间，
// 已经换成 `seekToTrackTime()`（同步跳转，见 `gameplayReady.ts` 头注释，不再有 rAF 整批延后导致的
// overshoot 风险——32b P1 Break 与本文件 MU 用例已经证伪过这条 overshoot 会把整批点击级联打偏）。
// **AP 用例是例外**（见该用例头注释）：它的光标覆盖坐标由渲染主循环每帧驱动的状态机产生，
// `seekToTrackTime()` 不会推进这个状态机——云端复现过一次真实红（`results[0]===Miss`），已改回
// `tests/helpers/gameplayReady.ts` 收口的 `waitUntilTrackTime`（重命名导入为
// `waitUntilTrackTimeReal`）。本地重复定义的旧版 `waitUntilTrackTime`（无 overshoot 信息的
// `void` 版本）已删除。

async function stageOrigin(page: import('@playwright/test').Page): Promise<{ left: number; top: number; width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

/** `button`：0=左键（leftButton/primary），2=右键（rightButton/secondary）——`keybinds.ts`
 *  `OSU_DEFAULTS` 的 `mouseleft`/`mouseright` chord。 */
async function clickAt(page: import('@playwright/test').Page, clientX: number, clientY: number, button: 0 | 2): Promise<void> {
  await page.evaluate(
    ({ clientX, clientY, button }) => {
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const eventInit = { clientX, clientY, button, bubbles: true, cancelable: true }
      const buttons = button === 0 ? 1 : 2
      stageEl.dispatchEvent(new PointerEvent('pointerdown', { ...eventInit, buttons }))
      stageEl.dispatchEvent(new PointerEvent('pointerup', { ...eventInit, buttons: 0 }))
    },
    { clientX, clientY, button },
  )
}

async function readHitResults(page: import('@playwright/test').Page): Promise<number[]> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __owLastHitEvents?: readonly { result: number }[]
        }
      ).__owLastHitEvents?.map((e) => e.result) ?? [],
  )
}

// ── 02b 收口重做（诊断 `.tmp/diag-39b-s2/report-s2b.md`，2026-09-23）：撤回「候选产品缺陷」 ──
//
// 上一轮（leader「零偶发收口轮」02b-c2）在这里记录过：F-b07 五槽并发下 AP/taiko SG 各撞过一次
// "判 Miss"的假红，尝试加一层「seek 回物件之前 + 真实经过时间逼近，超前太多就作废重试」的结构
// （当时的 Node 侧派发函数，现已由页内到点派发 `dispatchInPageAt` 取代）时，撞见 `seekToTrackTime()` 回退之后 `hitEvents` 里
// 出现陈旧未来 Miss，当时判断为候选产品缺陷、撤回了改动。**这个判断是错的**：独立诊断（另派核实方）
// 逐行核对原始诊断代码后查明，根因是 `tests/helpers/trackTime.ts` 起播捕获闩锁自己的伪象——闩锁
// 只认"重新武装之后的第一次" `AudioBufferSourceNode.start()`，当时的重试逻辑在 seek **之后**
// 调用了 `__owResetTrackTimeCapture()`，把闩锁提前解除，下一次真正触发的 `start()` 其实是第一个
// 自动 Miss 触发的断连音（与主音轨是完全不同的 `AudioBuffer`），此后读数按"断连音起播过了多久"
// 外推，比真实谱面时间落后约 1030ms（osu）/841ms（taiko）——诊断脚本等到的"800"实际是约 1850，
// 那两条"陈旧 Miss"是自然播放在真实时间 1850ms 时正常判出的，不是未来时刻的错误判定。服务器实测
// seek 回退时产品回滚完全正确（`hitEvents` 清零、时钟单调，栈 `seekTo ← performSeek ←
// __owRequestSeek`）。`trackTime.ts` 已经收口重做（捕获只认「主音轨」这个 buffer 对象，不是
// 「第一次」这个时间点，游玩中不再需要调用 `__owResetTrackTimeCapture()`），回退 seek 现在是
// 安全的——两条用例重新用上「先证明再算数」结构，见下方 `dispatchInPageAt()`
// 调用点（该函数定义在 `tests/helpers/osu17b-fixtures.ts`）。

// -------------------------------------------------------------------------------------------
// AL（Alternate）：同一个键连按两次，第二次必须被拦（该物件最终判 Miss）；换键的一对必须放行
// （该物件判非 Miss）。拔掉 `Gameplay.svelte` 里的门禁调用后，两次同键也会正常判中——这条会变绿，
// 因此接线被拔掉时这条用例必须变红。
// -------------------------------------------------------------------------------------------
test('osu AL: 同键连按第二下被拦（判 Miss），换键那一对放行（非 Miss）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const circles: CircleFixture[] = [
    { x: 100, y: 100, timeMs: 600 },
    { x: 400, y: 100, timeMs: 1200 },
    { x: 100, y: 300, timeMs: 1800 },
    { x: 400, y: 300, timeMs: 2400 },
  ]
  const osz = buildOsz(buildOsu('AL', 824001, circles), 'al.osu')
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'al.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const alChip = page.getByTestId('mod-chip-al')
  await alChip.click()
  await expect(alChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。
  await waitForGameplayPlaying(page)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const targets = circles.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { clientX: box.left + canvas.x, clientY: box.top + canvas.y, timeMs: c.timeMs }
  })

  // 物件 1、2：同一个键（左键）连按——物件 2 应被 AL 拦下。
  await seekToTrackTime(page, targets[0]!.timeMs)
  await clickAt(page, targets[0]!.clientX, targets[0]!.clientY, 0)
  await seekToTrackTime(page, targets[1]!.timeMs)
  await clickAt(page, targets[1]!.clientX, targets[1]!.clientY, 0)

  // 物件 3、4：换键（左键 → 右键）——物件 4 应该放行。
  await seekToTrackTime(page, targets[2]!.timeMs)
  await clickAt(page, targets[2]!.clientX, targets[2]!.clientY, 2)
  await seekToTrackTime(page, targets[3]!.timeMs)
  await clickAt(page, targets[3]!.clientX, targets[3]!.clientY, 0)

  // `__owLastHitEvents` 只在 `Gameplay.svelte` 的 `finishRun` 分支才第一次被赋值（见该文件同名
  // 注释）——固定等待不足以保证 finishRun 已经跑过，等结算页出现再读才是这份钩子真正稳定可读的
  // 时间点（`gameplay-rate-wiring.spec.ts` 已验证过的同一写法）。
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15000 })

  const results = await readHitResults(page)
  expect(results.length, `前提不成立：没有任何判定被记录，results=${JSON.stringify(results)}`).toBeGreaterThanOrEqual(4)
  expect(results[1], `物件 2（同键连按第二下）应判 Miss(${HitResult.Miss})，实际=${results[1]}——说明 AL 门禁没有真的拦下同键连按`).toBe(HitResult.Miss)
  expect(results[3], `物件 4（换键那一下）不应判 Miss(${HitResult.Miss})，实际=${results[3]}——说明这条谱面本身打不中，AL 拦截与否测不出来`).not.toBe(HitResult.Miss)

  expect(errors, `AL 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// AP（Autopilot）：真实鼠标故意点在离圆圈很远的地方，只要点击发生在正确的时刻，AP 应该用自己驱动
// 的光标坐标覆盖玩家的点击坐标，圆圈应该判中（非 Miss）。拔掉 AP 的坐标覆盖后，点击坐标就是玩家
// 点的"很远的地方"，圆圈会因为点击落在判定半径外而判 Miss——这条会变红。
// -------------------------------------------------------------------------------------------
test('osu AP: 真实点击故意点偏，AP 覆盖光标坐标后圆圈仍然判中（非 Miss）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const circles: CircleFixture[] = [
    { x: 200, y: 150, timeMs: 800 },
    { x: 350, y: 250, timeMs: 1600 },
  ]
  const osz = buildOsz(buildOsu('AP', 824002, circles), 'ap.osu')
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'ap.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const apChip = page.getByTestId('mod-chip-ap')
  await apChip.click()
  await expect(apChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。
  await waitForGameplayPlaying(page)

  const box = await stageOrigin(page)
  // 故意点在画布左上角一个远离两个圆圈的位置（osu! 512x384 坐标系里 CS=4 的半径远小于这段距离）。
  const wrongClientX = box.left + 4
  const wrongClientY = box.top + 4

  // 24b 号票修复轮：在圆圈点击间隙里，用真实 pointermove 把光标疯狂甩到别处——AP 开启时这些事件
  // 一律不应该到达 `ruleset.applyInput()`（官方 `AllowUserCursorMovement = false`）。`clickAt` 本身
  // 不触发 pointermove，这里额外合成 40 次，短时间内密集发出，放大"如果早退失效，move 会跟着
  // applyInput 一起跑"这个信号。
  await page.evaluate(() => {
    const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = stageEl.getBoundingClientRect()
    for (let i = 0; i < 40; i++) {
      const x = rect.left + (i % 5) * 20
      const y = rect.top + (i % 7) * 15
      // 静止的 pointermove（不按键）：`button=-1`（W3C Pointer Events：自上次事件以来按键状态未变），
      // `buttons=0`——与 `InputCapture.ts` 的合成事件约定一致（见 `clickAt` 头注释同一处引用）。
      stageEl.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, button: -1, buttons: 0, bubbles: true, cancelable: true }))
    }
  })

  // 修复轮 2（云端真实复现，R2 quick1：results[0]===Miss）：AP 的光标覆盖坐标不是谱面时间的纯函数——
  // `autopilotCursorPos` 只由 `Gameplay.svelte` 渲染主循环每帧调用的 `advanceAutopilotMod()`
  // 周期性推进（`src/mods/autopilotCursor.ts` 头注释「光标只由 advanceAutopilotMod 的周期调用驱动」，
  // 与节拍器 `advanceMutedMetronome()` 同一种"帧驱动状态机"，不是"当前时刻的纯函数"）——
  // `seekToTrackTime()` 只同步跳判定/时钟状态，完全不驱动这个周期状态机，会让 `autopilotCursorPos`
  // 停留在跳转前的陈旧值（甚至从未被渲染过、仍是 `null`），点击落在错误坐标上判 Miss。必须用真实
  // 经过时间逼近目标时刻（不能换成纯 seek），见 `osu17b-fixtures.ts` `dispatchInPageAt` 头注释
  // （它取代了原来的 `gameplayReady.ts` 里 Node 侧派发的旧函数，65 (c)）。
  //
  // 02b 收口重做（诊断 `.tmp/diag-39b-s2/report-s2b.md`，2026-09-23）：重新推广「先证明再算数」——
  // 见文件头注释「撤回候选产品缺陷」一段，上一轮撞见的陈旧 Miss 是 `trackTime.ts` 起播捕获闩锁的
  // 伪象，已经收口重做，回退 seek 现在安全。半窗按 `odToHitWindows(0).meh`（199.5ms，本用例只要求
  // 「非 Miss」，不要求 Great 级精度）减安全余量。
  const apOvershootMs = odToHitWindows(0).meh - 15
  // 65 (c)：页内到点派发（`dispatchInPageAt`）：页内 2 ms 计时器等到轨道时刻，在读到这一刻的同一个任务里派发 pointerdown + pointerup（到 playfield-stage，坐标同 `clickAt`），
  // 超出量在这个任务里算，不含协议往返。阈值 `apOvershootMs`、重试次数 4、超限回退 seek 150 ms 重来都不变。
  for (const c of circles) {
    await dispatchInPageAt(page, test.info(), {
      targetMs: c.timeMs,
      maxOvershootMs: apOvershootMs,
      maxRetries: 4,
      action: { kind: 'pointer', clientX: wrongClientX, clientY: wrongClientY, button: 0 },
    })
  }
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15000 })

  const results = await readHitResults(page)
  expect(results.length, `前提不成立：没有任何判定被记录，results=${JSON.stringify(results)}`).toBeGreaterThanOrEqual(2)
  for (const [i, r] of results.entries()) {
    expect(r, `AP 开启时第 ${i + 1} 个圆圈应判非 Miss(${HitResult.Miss})（点击坐标应被 AP 覆盖），实际=${r}`).not.toBe(HitResult.Miss)
  }

  // 24b 号票修复轮：AP 的另一半——玩家的 pointermove 不应该驱动 `ruleset.applyInput()`
  // （`OsuModAutopilot.cs:61-65` 的 `AllowUserCursorMovement = false`）。`__owApAppliedInputKinds`
  // 只在 `Gameplay.svelte` press 回调里"AP 的 move 早退"这行代码之后才会写入，正常代码路径下
  // `press.kind` 走到那一行时恒不是 `'move'`——如果这条早退被拔掉，上面 40 次合成 pointermove
  // 会有若干条被当成 AP 覆盖坐标后的 `'move'` 喂给 applyInput，日志里就会出现 `'move'`。
  const appliedKinds = await page.evaluate(() => (window as unknown as { __owApAppliedInputKinds?: string[] }).__owApAppliedInputKinds ?? [])
  expect(
    appliedKinds,
    `AP 开启时不应该有任何 'move' 到达 ruleset.applyInput()（说明玩家的 pointermove 泄漏进了判定输入），实际记录=${JSON.stringify(appliedKinds)}`,
  ).not.toContain('move')

  expect(errors, `AP 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// MU（Muted）：音乐增益读数应等于官方公式的绝对值 `1 - combo/muteComboCount`（`muteComboCount`
// 默认 100，`ModMuted.cs:61-63`）。24b 号票修复轮（verify-24b P2）：此前这里断言"严格小于
// 初值 - 0.01"是弱断言——`dimFactor` 算错一倍（`combo/50`）或错十倍（`combo/1000`）照样能通过；
// 换成绝对值断言之后，这两种偏差都会红。
//
// `__owGameplayClockVolume` 读的是 `AudioClock.volumeValue`，`rampVolumeToCurve()` 一进函数就把它
// 写成曲线终值（`this.volumeValue = clamp01(curve[curve.length - 1])`，见该函数实现与头注释）——
// 这个读数从赋值那一刻起就是目标值，不需要等 500ms OutQuint 音频补间跑完才读（那段补间只发生在
// `GainNode.gain` 这个真实音频参数上，不影响 `volumeValue` 这个逻辑读数；OutQuint 曲线本身的采样
// 断言在 `mutedVolume.test.mts` 里）。此前"等 900ms 再读"的注释是错的，已删——那 900ms 完全没有
// 验证任何补间，只是恰好没有让夹具因为等待过久而先于谱面结束（旧夹具只有 4.1s 物件，见下）。
// ⚠️ 上面这段说的是「`rampVolumeToCurve()` 一旦被调用，不需要额外等补间」，**不等于**「不需要等
// 帧循环调用它」：`rampVolumeToCurve()` 本身是被 `applyMutedVolumesForCombo()` 从
// `Gameplay.svelte:1306` 帧循环里调用的，点击之后要等它真的跑过一次，见下方用例体里
// `waitForNextRenderFrame()` 调用点的注释（leader 收尾轮，02b，2026-09-23）。
//
// 谱面从 4.1s 物件拉长到覆盖整条 6s+ 音轨、物件间隔拉大到 800ms（此前 400ms 在服务器高负载时会让
// 点击循环跟不上导致谱面先结束，`hud-combo`/`__owGameplayClockVolume` 两个读点同时消失、2/9 次假红,
// 见 verify-24b 报告 2.4）——不靠 retry/放宽超时去掉 flake，靠给夹具留够余量。
// -------------------------------------------------------------------------------------------
test('osu MU: 连击上升后音乐增益读数等于官方公式绝对值 1 - combo/100', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const circleCount = 10
  const circles: CircleFixture[] = Array.from({ length: circleCount }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 800,
  }))
  const osz = buildOsz(buildOsu('MU', 824003, circles), 'mu.osu', 12000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'mu.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。
  await waitForGameplayPlaying(page)

  const readVolume = () => page.evaluate(() => (window as unknown as { __owGameplayClockVolume: () => number }).__owGameplayClockVolume())

  const initialVolume = await readVolume()
  expect(initialVolume, `combo=0 时音乐增益应为 1（未开始扣分），实际=${initialVolume}`).toBeCloseTo(1, 5)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  // 修复轮 1（核实方证伪：10 个圆圈全部落空，combo=0）：原来用 `waitUntilTrackTime` 等真实播放
  // 自然经过每个圆圈的名义时刻——全量连跑下一旦某次 rAF 批次被 GPU 争用延后、音频时钟趁机跳过
  // 好几个圆圈，后续每个目标时刻的 `waitUntilTrackTime` 都会因为"当前时间已经超过目标"而立即
  // 返回，点击接连打在错误的（过晚的）时刻，级联成全部落空。改用 `seekToTrackTime`——同步跳到
  // 每个圆圈的名义时刻，不依赖 rAF 调度；跳转本身不会误判该物件（`ruleset.seekTo` 只推进到
  // `targetMs`，物件此刻既未命中也未过期，仍可判），随后真实点击走与自然播放完全相同的
  // `ruleset.applyInput()` 产生判定，见 `gameplayReady.ts` 头注释。
  for (const c of circles) {
    await seekToTrackTime(page, c.timeMs)
    const canvas = transform.toCanvas(c.x, c.y)
    await clickAt(page, box.left + canvas.x, box.top + canvas.y, 0)
  }

  // leader 收尾轮（02b，2026-09-23，任务 A）：`combo`（`hud-combo`）与
  // `afterVolume`（`__owGameplayClockVolume`）虽然是 `performSeek`/`requestSeek` 之后可同步读的
  // 状态之一（分数几何本身同步写），但 `combo` 的**触发点**是最后一次真实点击——点击本身是同步
  // 调用 `ruleset.applyInput()` 没错（见 `Gameplay.svelte:10` 头注释），可 `scoreState` 真正被写进
  // 可读的 `hud-combo` DOM 与 `applyMutedVolumesForCombo()` 被调用，都只发生在
  // `Gameplay.svelte:1306` 那次帧循环里（`:1077` 的 `requestSeek` 赋值分支不会触发
  // `applyMutedVolumesForCombo`）。若最后一次点击之后、下面这次原子读之间一帧都没跑（五槽并发抢
  // GPU 时 rAF 整段停顿），`hud-combo` 已经写进 DOM（点击同步）但音量增益仍停在上一帧的旧值——
  // 于是「combo=9 时音量增益应等于 0.91」这类断言读到上一格的 0.92。补一次
  // `waitForNextRenderFrame()`，让帧循环把 combo 触发的音量结算追上，不放宽 `toBeCloseTo(…, 5)`。
  await waitForNextRenderFrame(page)

  // **不要等到结算页再读**：`__owGameplayClockVolume`/`__owLastHitEvents` 都是 `Gameplay.svelte`
  // 装的钩子，前者在组件卸载（切到结算页）时被显式 `delete`，后者只在 `finishRun` 分支才第一次被
  // 赋值——过早或过晚读都会读到 `undefined`/陈旧值，`hud-combo` 才是这两个时间点之间唯一稳定可读的
  // "命中数"信号。combo 与音量在**同一次** `page.evaluate` 里原子读出，避免两次往返之间 combo
  // 又推进一格导致误报。
  const { combo, afterVolume } = await page.evaluate(() => {
    const comboEl = document.querySelector('[data-testid="hud-combo"]') as HTMLElement
    const comboText = comboEl?.textContent ?? '0x'
    return {
      combo: Number(comboText.replace('x', '')),
      afterVolume: (window as unknown as { __owGameplayClockVolume: () => number }).__owGameplayClockVolume(),
    }
  })
  expect(combo, `前提不成立：${circleCount} 个圆圈打完之后 combo=${combo}，combo 没有真的上升，测不出 MU 的连击驱动`).toBeGreaterThanOrEqual(6)

  const expectedVolume = 1 - combo / 100
  expect(
    afterVolume,
    `连击=${combo} 时音乐增益应等于官方公式绝对值 1 - combo/100 = ${expectedVolume}，实际=${afterVolume}——说明 MU 的 dimFactor 公式或调用点算错了`,
  ).toBeCloseTo(expectedVolume, 5)

  expect(errors, `MU 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 24b 号票补漏：taiko SG（Single Tap）——`taikoSingleTapGate.ts`/`TaikoPlayfieldRenderer` 早已
// 存在，但实测发现 `Gameplay.svelte` 从未调用 `setTaikoSingleTapGate()` 真正装配它（`renderer`
// 创建后从未被告知门存在）——本票在这条 e2e 之前补上了那处调用。taiko 门锁的是"通音（centre）
// 组内固定一个物理键"：先按 f（centreLeft）落子后，换按 j（centreRight）必须被拦（判 Miss），
// 再换回 f 必须放行（非 Miss，因为门记的是「上一次被接受的键」而不是「上一次按下的键」）。
// 拔掉 `setUpTaikoSingleTapMod()` 的调用后，四个音符都会正常判中，物件 2/4 不再是 Miss——这条
// 会变红。
// -------------------------------------------------------------------------------------------
test('taiko SG: 通音键换键被拦（判 Miss），换回原键放行（非 Miss）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const noteTimesMs = [700, 1400, 2100, 2800]
  const objects = noteTimesMs.map((t) => `256,192,${t},1,0,0:0:0:0:`).join('\n')
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1
StackLeniency: 0.7

[Metadata]
Title:24b 号票 taiko SG
TitleUnicode:24b 号票 taiko SG
Artist:24b-agent
ArtistUnicode:24b-agent
Creator:24b-agent
Version:taikoSG
Tags:
BeatmapID:0
BeatmapSetID:824004

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
  const osz = buildOsz(osuText, 'taiko-sg.osu', 6000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'taiko-sg.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const sgChip = page.getByTestId('mod-chip-sg')
  await sgChip.click()
  await expect(sgChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。
  await waitForGameplayPlaying(page)

  // f=centreLeft, j=centreRight（`keybinds.ts` TAIKO_DEFAULTS，`gameplay-real-input.spec.ts` 同一处核对）。
  // `code` 走 `KeyF`/`KeyJ`——`inputEvents.ts` `physicalKeyFromKeyboardEvent` 读的是 `e.code`
  // 不是 `e.key`（同文件头注释「32 号票」段：物理键位置，不受键盘布局影响）。
  //
  // ── 第 2 次终态核实（opus，2026-09-23）推翻两处，重做 ──
  //
  // 1. 半窗算错：上一版用 `odToTaikoHitWindows(0).miss - 15` = 119.5，而
  //    `TaikoRuleset.ts:174-176` 的判定阶梯是 `t <= great → Great; t <= ok → Ok; t <= miss → Miss；
  //    否则 None`——真正"绝不会被判 Miss"的边界是 `ok`（119.5ms），不是 `miss`（134.5ms）。上一版
  //    半窗恰好等于 ok 本身，安全余量是 0，随时可能因为派发时刻的读数噪声让物件落进"> ok 但 <= miss"
  //    的区间、被 SG 门禁之外的判定阶梯本身判成 Miss（不是门禁拦的，测试却会把它算成门禁拦的）。
  //    改成 `ok - 15` = 104.5，与 osu 侧 AP 用例同一手法（半窗取"绝不会被判定阶梯本身判 Miss"的
  //    边界再减安全余量，不是取"绝不会被拦下"与"绝不会被判 Miss"这两件不同事情里更宽的那个）。
  // 2. 重试不许回退 seek：当时的派发函数（现为 `dispatchInPageAt`，AP 用例用它）无效时回退 seek 到目标前
  //    150ms 重试——回退 seek 会真的改变被测的门禁状态，不只是"重新等一次机会"：门禁状态
  //    （两把键道锁）不随 seek 复位，重试会带着上一次尝试留下的锁（51 R1 / P1-42 删掉了本仓
  //    原先的倒放清锁，官方 `TaikoModSingleTap` 没有；删之前的写法是回拨时清锁，同样改变状态）。
  //    核实方用一个只让物件 2 第一次派发晚 250ms 的构造证明了这会产生假红
  //    （`.tmp/v-02bf2/constructs/mR.log`）。改用 `playCirclesPreciselyUntilTimedIn()`——
  //    forward-only 的 `__owRequestSeek()` 定位加整局重开（不回退 seek，见该函数头注释）——taiko
  //    SG 的门禁状态只由 `checkAction()`（按键那一刻同步调用，不依赖 render() 帧）与
  //    `update()`（每帧，进入非游玩时段才清锁）驱动，前进式 seek 不回退，门禁状态不受干扰。
  const keys: { code: string; key: string }[] = [
    { code: 'KeyF', key: 'f' },
    { code: 'KeyJ', key: 'j' },
    { code: 'KeyF', key: 'f' },
    { code: 'KeyJ', key: 'j' },
  ]
  const taikoOvershootMs = odToTaikoHitWindows(0).ok - 15
  const taikoTargets = noteTimesMs.map((t, i) => ({ kind: 'key' as const, timeMs: t, code: keys[i]!.code, key: keys[i]!.key }))
  await playCirclesPreciselyUntilTimedIn(page, taikoTargets, test.info(), {
    maxOvershootMs: taikoOvershootMs,
    // `playCirclesPreciselyUntilTimedIn()` 头注释「beforeRestartClick」段：重开回到选歌页后 SG 可能仍是选中的
    // （22m 起 `activeMods` 离开选歌页后保留，见 `src/mods/activeMods.ts`）；没有这个回调，第 2 次尝试在 SG 未开的状态下打这条谱面。
    // 所以这里是「确保选中」：已经选中就不再点（点了是取消），只断言它选中。
    beforeRestartClick: async (p) => {
      await openSongSelectMods(p)
      const chip = p.getByTestId('mod-chip-sg')
      const alreadyActive = await chip.evaluate((node) => node.classList.contains('active'))
      if (!alreadyActive) await chip.click()
      await expect(chip).toHaveClass(/active/)
      await closeSongSelectMods(p)
    },
  })

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15000 })
  const results = await readHitResults(page)
  expect(results.length, `前提不成立：没有任何判定被记录，results=${JSON.stringify(results)}`).toBeGreaterThanOrEqual(4)
  expect(results[0], `物件 1（首次按 f）不应判 Miss(${HitResult.Miss})，实际=${results[0]}`).not.toBe(HitResult.Miss)
  expect(results[1], `物件 2（换按 j）应判 Miss(${HitResult.Miss})——说明 taiko SG 门禁没有真的拦下换键，实际=${results[1]}`).toBe(HitResult.Miss)
  expect(results[2], `物件 3（换回 f）不应判 Miss(${HitResult.Miss})——门记的是"上次被接受的键"而不是"上次按下的键"，实际=${results[2]}`).not.toBe(HitResult.Miss)
  expect(results[3], `物件 4（再次换按 j）应判 Miss(${HitResult.Miss})，实际=${results[3]}`).toBe(HitResult.Miss)

  expect(errors, `taiko SG 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 24b 号票修复轮补漏：osu SG（Single Tap）——verify-24b 报告 P1 指出，`createSingleTapGate` 的
// 接线此前零端到端覆盖（把它换成 `null` 之后原有四条用例照样全绿）。SG 与 AL 语义相反：同一个键
// 连按放行，换键的那一下被拦。物件与坐标复用 AL 用例同一套夹具，只是每一步的键序反过来。
// 拔掉 Gameplay.svelte 里 `createSingleTapGate(periods)` 那一支后，物件 2 不再被拦——这条会变红。
// -------------------------------------------------------------------------------------------
test('osu SG: 同键连按放行（非 Miss），换键那一下被拦（判 Miss）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const circles: CircleFixture[] = [
    { x: 100, y: 100, timeMs: 600 },
    { x: 400, y: 100, timeMs: 1200 },
    { x: 100, y: 300, timeMs: 1800 },
  ]
  const osz = buildOsz(buildOsu('SG', 824005, circles), 'sg.osu')
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'sg.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const sgChip = page.getByTestId('mod-chip-sg')
  await sgChip.click()
  await expect(sgChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。
  await waitForGameplayPlaying(page)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const targets = circles.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { clientX: box.left + canvas.x, clientY: box.top + canvas.y, timeMs: c.timeMs }
  })

  // 物件 1、2：同一个键（左键）连按——SG 下应该放行。
  await seekToTrackTime(page, targets[0]!.timeMs)
  await clickAt(page, targets[0]!.clientX, targets[0]!.clientY, 0)
  await seekToTrackTime(page, targets[1]!.timeMs)
  await clickAt(page, targets[1]!.clientX, targets[1]!.clientY, 0)

  // 物件 3：换键（左键 → 右键）——SG 下应该被拦。
  await seekToTrackTime(page, targets[2]!.timeMs)
  await clickAt(page, targets[2]!.clientX, targets[2]!.clientY, 2)

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15000 })

  const results = await readHitResults(page)
  expect(results.length, `前提不成立：没有任何判定被记录，results=${JSON.stringify(results)}`).toBeGreaterThanOrEqual(3)
  expect(results[0], `物件 1（首次左键）不应判 Miss(${HitResult.Miss})，实际=${results[0]}`).not.toBe(HitResult.Miss)
  expect(results[1], `物件 2（同键连按第二下）不应判 Miss(${HitResult.Miss})——SG 下同键应该放行，实际=${results[1]}`).not.toBe(HitResult.Miss)
  expect(results[2], `物件 3（换键那一下）应判 Miss(${HitResult.Miss})——说明 SG 门禁没有真的拦下换键，实际=${results[2]}`).toBe(HitResult.Miss)

  expect(errors, `SG 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})
