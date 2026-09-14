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
import { installTrackTimeCapture } from './helpers/trackTime'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { HitResult } from '../src/scoring/hitResult.ts'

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

  const alChip = page.getByTestId('mod-chip-al')
  await alChip.click()
  await expect(alChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const targets = circles.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { clientX: box.left + canvas.x, clientY: box.top + canvas.y, timeMs: c.timeMs }
  })

  // 物件 1、2：同一个键（左键）连按——物件 2 应被 AL 拦下。
  await waitUntilTrackTime(page, targets[0]!.timeMs)
  await clickAt(page, targets[0]!.clientX, targets[0]!.clientY, 0)
  await waitUntilTrackTime(page, targets[1]!.timeMs)
  await clickAt(page, targets[1]!.clientX, targets[1]!.clientY, 0)

  // 物件 3、4：换键（左键 → 右键）——物件 4 应该放行。
  await waitUntilTrackTime(page, targets[2]!.timeMs)
  await clickAt(page, targets[2]!.clientX, targets[2]!.clientY, 2)
  await waitUntilTrackTime(page, targets[3]!.timeMs)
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

  const apChip = page.getByTestId('mod-chip-ap')
  await apChip.click()
  await expect(apChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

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

  for (const c of circles) {
    await waitUntilTrackTime(page, c.timeMs)
    await clickAt(page, wrongClientX, wrongClientY, 0)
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

  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const readVolume = () => page.evaluate(() => (window as unknown as { __owGameplayClockVolume: () => number }).__owGameplayClockVolume())

  const initialVolume = await readVolume()
  expect(initialVolume, `combo=0 时音乐增益应为 1（未开始扣分），实际=${initialVolume}`).toBeCloseTo(1, 5)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  for (const c of circles) {
    await waitUntilTrackTime(page, c.timeMs)
    const canvas = transform.toCanvas(c.x, c.y)
    await clickAt(page, box.left + canvas.x, box.top + canvas.y, 0)
  }

  // **不要等到结算页再读**：`__owGameplayClockVolume`/`__owLastHitEvents` 都是 `Gameplay.svelte`
  // 装的钩子，前者在组件卸载（切到结算页）时被显式 `delete`，后者只在 `finishRun` 分支才第一次被
  // 赋值——过早或过晚读都会读到 `undefined`/陈旧值，`hud-combo` 才是这两个时间点之间唯一稳定可读的
  // "命中数"信号。`readVolume()` 不需要额外等待：见上方用例头注释——`volumeValue` 从
  // `rampVolumeToCurve()` 被调用那一刻起就已经是目标值。combo 与音量在**同一次** `page.evaluate`
  // 里原子读出，避免两次往返之间 combo 又推进一格导致误报。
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

  const sgChip = page.getByTestId('mod-chip-sg')
  await sgChip.click()
  await expect(sgChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  // f=centreLeft, j=centreRight（`keybinds.ts` TAIKO_DEFAULTS，`gameplay-real-input.spec.ts` 同一处核对）。
  const keys = ['f', 'j', 'f', 'j']
  for (const [i, t] of noteTimesMs.entries()) {
    await waitUntilTrackTime(page, t - 60)
    await page.keyboard.press(keys[i]!)
  }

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

  const sgChip = page.getByTestId('mod-chip-sg')
  await sgChip.click()
  await expect(sgChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const targets = circles.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { clientX: box.left + canvas.x, clientY: box.top + canvas.y, timeMs: c.timeMs }
  })

  // 物件 1、2：同一个键（左键）连按——SG 下应该放行。
  await waitUntilTrackTime(page, targets[0]!.timeMs)
  await clickAt(page, targets[0]!.clientX, targets[0]!.clientY, 0)
  await waitUntilTrackTime(page, targets[1]!.timeMs)
  await clickAt(page, targets[1]!.clientX, targets[1]!.clientY, 0)

  // 物件 3：换键（左键 → 右键）——SG 下应该被拦。
  await waitUntilTrackTime(page, targets[2]!.timeMs)
  await clickAt(page, targets[2]!.clientX, targets[2]!.clientY, 2)

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15000 })

  const results = await readHitResults(page)
  expect(results.length, `前提不成立：没有任何判定被记录，results=${JSON.stringify(results)}`).toBeGreaterThanOrEqual(3)
  expect(results[0], `物件 1（首次左键）不应判 Miss(${HitResult.Miss})，实际=${results[0]}`).not.toBe(HitResult.Miss)
  expect(results[1], `物件 2（同键连按第二下）不应判 Miss(${HitResult.Miss})——SG 下同键应该放行，实际=${results[1]}`).not.toBe(HitResult.Miss)
  expect(results[2], `物件 3（换键那一下）应判 Miss(${HitResult.Miss})——说明 SG 门禁没有真的拦下换键，实际=${results[2]}`).toBe(HitResult.Miss)

  expect(errors, `SG 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})
