// 24b 收尾票（票面 `.scratch/rebuild/issues/24b-challenge-mods-take-effect.md` 末尾「追加（2026-09-14
// leader 收尾）」一节）欠账 1、2 的端到端证明：
//   1. MU 的打击音压低总线（`#hitSoundDimGain`）与节拍器（`#metronomeGain`/`playMetronomeClick`）
//      从真实入口（选歌页勾 MU → 开始 → 真实点击）观测——此前 `tests/24b-challenge-mods.spec.ts`
//      只验过音乐轨（`__owGameplayClockVolume`），打击音/节拍器一次都没被真实入口下观测过。
//   2. 「孤儿 up 不被吞」——osu! SG 场景：按住 Z（leftButton，放行，光标区间打开），Z 仍按着时点 X
//      （rightButton，SG 门拦下第二个不同动作，`applyInput` 从未被调用，光标区间不受影响），
//      松开 X（`activeClickActions` 仍有 leftButton，`InputCapture` 不发 `'up'`），最后松开 Z——
//      `InputCapture` 这才发一次不带 actionId 的 `'up'`，必须正常到达 `ruleset.applyInput()` 并
//      闭合 Z 那次按下开的区间。若重新加回「吞掉这次 up」的旧逻辑，区间永不闭合、
//      `__owOsuCursorIsDownAt()` 会在松开 Z 之后仍然读到 true——这条会变红。
//
// 每条用例在对应接线点被拔掉时必须变红——具体拔线点见报告。
//
// 24bc 修复轮追加（核实方 m1/m2）：
//   - m1：节拍器总线增益此前从未按官方公式（`metronomeVolume = dimFactor = combo/muteComboCount`）
//     断言过——只断言过「响没响」（`__owMetronomeClickCount`），拔掉 `setMetronomeGainCurve` 调用
//     不会让任何用例变红。现在两条用例都追加读 `__owMetronomeGainTarget` 并核对公式绝对值。
//   - m2：`getHitSoundDimGainTarget`/`getMetronomeGainTarget` 只证明"算对了目标值"，不证明声音
//     真的接上了对应总线——把 `SamplePlayer.ts` 里 `panner.connect(this.#getHitSoundDimGain())`/
//     `gain.connect(this.#getMetronomeGain())` 换成直连 `effectGain`（绕开总线）不会让上面两条
//     断言变红。新增 `__owHitSoundBusConnectCount`/`__owMetronomeBusConnectCount`（读
//     `SamplePlayer.#connectHitSoundDimBus`/`#connectMetronomeBus` 这两个唯一连接入口的累计调用
//     次数）弥补这个空隙。

import { test, expect } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'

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

/** 与 `24b-challenge-mods.spec.ts` 的 `buildOsu` 同形状，额外带一段 `[TimingPoints]`——那份
 *  夹具没有写任何 timing point（`timingPointAt` 落到默认值），节拍器需要一个已知的 `beatLength`
 *  才能把「几秒内应该响几次」算成一个可断言的下界。`0,500,4,2,0,100,1,0`：起点 0ms、
 *  beatLength=500ms（120 BPM）、meter=4、sampleSet=soft(2)、sampleIndex=0、volume=100、
 *  uninherited=1（未继承/正拍点）、effects=0。 */
function buildOsu(title: string, setId: number, circles: CircleFixture[]): string {
  const objects = circles.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,500,4,2,0,100,1,0

[Metadata]
Title:24bc 号票 ${title}
TitleUnicode:24bc 号票 ${title}
Artist:24bc-agent
ArtistUnicode:24bc-agent
Creator:24bc-agent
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

// -------------------------------------------------------------------------------------------
// MU：打击音总线 + 节拍器，从真实入口观测。拔掉 `Gameplay.svelte:713`（打击音 dim curve 调用）
// 后 `__owHitSoundDimGainTarget()` 会恒为 1、不随连击变化；拔掉 `:1091`（`advanceMutedMetronome`
// 调用）后 `__owMetronomeClickCount()` 恒为 0——两条各自必须红。（24bc 修复轮 2：行号随本轮插行
// 再次过时，已订正；改动接线文件时请回来复核这两个行号。）
// -------------------------------------------------------------------------------------------
test('osu MU: 打击音总线增益随连击变化（真实点击），节拍器真的响过（真实入口）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const circleCount = 8
  const circles: CircleFixture[] = Array.from({ length: circleCount }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 1000 + i * 800,
  }))
  const osz = buildOsz(buildOsu('MU2', 824101, circles), 'mu2.osu', 12000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'mu2.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  // 节拍器：120 BPM（beatLength=500ms），从第一个物件（1000ms）之前一小节开始响
  // （`metronome.ts` 头注释"play metronome from one measure before the first object"）。
  // 等到谱面时间推进过第一个物件之后，至少应该响过若干拍。
  await waitUntilTrackTime(page, circles[2]!.timeMs)
  const clickCountBeforeAnyHit = await page.evaluate(() => (window as unknown as { __owMetronomeClickCount: () => number }).__owMetronomeClickCount())
  expect(clickCountBeforeAnyHit, `节拍器开启（MU 默认 enableMetronome=true）且已经过去 ${circles[2]!.timeMs}ms，应该至少响过一拍，实际计数=${clickCountBeforeAnyHit}`).toBeGreaterThan(0)

  // 24bc 修复轮（核实方 m2）：单纯读 `getMetronomeClickCount()` 只证明"确实调用过 playMetronomeClick"，
  // 不证明这一路声音真的接上了节拍器总线（`#metronomeGain`）——如果把
  // `gain.connect(this.#getMetronomeGain())` 换成直连 `effectGain`（绕开总线），点击计数照样增长，
  // 而这个钩子读的是真正调用过总线连接入口（`#connectMetronomeBus`，唯一入口）的次数，两者必须
  // 同步增长。
  const busConnectBeforeAnyHit = await page.evaluate(() => (window as unknown as { __owMetronomeBusConnectCount: () => number }).__owMetronomeBusConnectCount())
  expect(busConnectBeforeAnyHit, `节拍器总线连接次数应该与点击计数一致（真实接进了 #metronomeGain），实际=${busConnectBeforeAnyHit}，点击计数=${clickCountBeforeAnyHit}`).toBe(clickCountBeforeAnyHit)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  for (const c of circles) {
    await waitUntilTrackTime(page, c.timeMs)
    const canvas = transform.toCanvas(c.x, c.y)
    await clickAt(page, box.left + canvas.x, box.top + canvas.y, 0)
  }

  // 🔴 不能等结算页出现再读：`Gameplay.svelte` 卸载时会 `delete window.__owMetronomeClickCount`
  // （同 `__owGameplayClockVolume` 先例，见该文件卸载回调）——最后一次点击之后、结算页出现之前
  // 立刻原子读一次，这是这个钩子仍然可信的最后时间点。
  const finalClickCount = await page.evaluate(() => (window as unknown as { __owMetronomeClickCount: () => number }).__owMetronomeClickCount())
  expect(finalClickCount, '整局打完节拍器计数应该继续增长（不止是第一次读数那一刻）').toBeGreaterThan(clickCountBeforeAnyHit)

  const finalBusConnectCount = await page.evaluate(() => (window as unknown as { __owMetronomeBusConnectCount: () => number }).__owMetronomeBusConnectCount())
  expect(finalBusConnectCount, `节拍器总线连接次数应该继续与点击计数同步，实际=${finalBusConnectCount}，点击计数=${finalClickCount}`).toBe(finalClickCount)

  // 打击音总线路由：整局至少响过一次打击音（8 个圆圈全部点中），真正接进 `#hitSoundDimGain` 的
  // 次数应该 > 0——同一理由：绕开总线直连 `effectGain` 不会被 `getHitSoundDimGainTarget()` 那条
  // 断言发现，只有这个连接计数会。
  const hitSoundBusConnectCount = await page.evaluate(() => (window as unknown as { __owHitSoundBusConnectCount: () => number }).__owHitSoundBusConnectCount())
  expect(hitSoundBusConnectCount, `打击音总线连接次数应该 > 0（整局打过 ${circleCount} 个圆圈），实际=${hitSoundBusConnectCount}`).toBeGreaterThan(0)

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15000 })

  expect(errors, `MU 打击音/节拍器用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('osu MU: 连击上升后打击音总线增益读数等于官方公式绝对值 1 - combo/100（AffectsHitSounds 默认开）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const circleCount = 10
  const circles: CircleFixture[] = Array.from({ length: circleCount }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 800,
  }))
  const osz = buildOsz(buildOsu('MU3', 824102, circles), 'mu3.osu', 12000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'mu3.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const readDim = () => page.evaluate(() => (window as unknown as { __owHitSoundDimGainTarget: () => number }).__owHitSoundDimGainTarget())
  // 24bc 修复轮（核实方 m1）：此前只断言了打击音总线（`mainVolumeAdjust`），节拍器总线
  // （`metronomeVolumeAdjust`）从未在真实入口下被断言随连击变化过——拔掉
  // `Gameplay.svelte` 的 `setMetronomeGainCurve` 调用不会让任何既有用例变红。
  // `computeMutedVolumes`：`metronomeVolume = dimFactor`，默认（非反转）模式下
  // `dimFactor = combo / muteComboCount`——与打击音总线的 `1 - dimFactor` 互补。
  const readMetronome = () => page.evaluate(() => (window as unknown as { __owMetronomeGainTarget: () => number }).__owMetronomeGainTarget())

  const initialDim = await readDim()
  expect(initialDim, `combo=0 时打击音总线增益应为 1，实际=${initialDim}`).toBeCloseTo(1, 5)
  const initialMetronome = await readMetronome()
  expect(initialMetronome, `combo=0 时节拍器总线增益应为 0（dimFactor=0/muteComboCount=0），实际=${initialMetronome}`).toBeCloseTo(0, 5)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  for (const c of circles) {
    await waitUntilTrackTime(page, c.timeMs)
    const canvas = transform.toCanvas(c.x, c.y)
    await clickAt(page, box.left + canvas.x, box.top + canvas.y, 0)
  }

  const { combo, afterDim, afterMetronome } = await page.evaluate(() => {
    const comboEl = document.querySelector('[data-testid="hud-combo"]') as HTMLElement
    const comboText = comboEl?.textContent ?? '0x'
    return {
      combo: Number(comboText.replace('x', '')),
      afterDim: (window as unknown as { __owHitSoundDimGainTarget: () => number }).__owHitSoundDimGainTarget(),
      afterMetronome: (window as unknown as { __owMetronomeGainTarget: () => number }).__owMetronomeGainTarget(),
    }
  })
  expect(combo, `前提不成立：${circleCount} 个圆圈打完之后 combo=${combo}，测不出 MU 的连击驱动`).toBeGreaterThanOrEqual(6)

  const expectedDim = 1 - combo / 100
  expect(afterDim, `连击=${combo} 时打击音总线增益应等于官方公式绝对值 1 - combo/100 = ${expectedDim}，实际=${afterDim}`).toBeCloseTo(expectedDim, 5)

  const expectedMetronome = Math.min(1, combo / 100)
  expect(afterMetronome, `连击=${combo} 时节拍器总线增益应等于官方公式绝对值 dimFactor = combo/100（夹紧到 1）= ${expectedMetronome}，实际=${afterMetronome}`).toBeCloseTo(expectedMetronome, 5)

  expect(errors, `MU 打击音增益用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 「孤儿 up 不被吞」：osu SG，见文件头注释的完整场景论证。
// -------------------------------------------------------------------------------------------
test('osu SG: 重叠按键——被门拦下的按下不需要，随后合并发出的 up 必须正常闭合光标按下区间（孤儿 up 不被吞）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 第二个物件故意放得很远（30s 开外）——只是为了让 `nonGameplayPeriods`/`isComplete()` 有意义地
  // 构造出来，不参与这条用例的任何点击。若两个物件都很近，物件 1 判完（无论命中与否）后
  // `ruleset.isComplete()` 可能在我们读完三次 `readCursorDown` 之前就变真，`Gameplay.svelte`
  // 卸载会 `delete window.__owOsuCursorIsDownAt`，把"钩子被卸载"误判成"断言变红"——这条与
  // 24b 修复轮踩过的 `__owMetronomeClickCount` 陷阱同一个坑，这里用"整局不会自然打完"从根上避开。
  const circles: CircleFixture[] = [
    { x: 256, y: 192, timeMs: 1000 },
    { x: 256, y: 192, timeMs: 32000 },
  ]
  const osz = buildOsz(buildOsu('SGOrphan', 824103, circles), 'sg-orphan.osu', 34000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'sg-orphan.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  const sgChip = page.getByTestId('mod-chip-sg')
  await sgChip.click()
  await expect(sgChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const readCursorDown = () => page.evaluate(() => (window as unknown as { __owOsuCursorIsDownAt: () => boolean }).__owOsuCursorIsDownAt())

  // 第一个物件的谱面时间——早已进入「游玩时段」（非游玩时段只覆盖第一个物件之前），SG 门此刻会
  // 真正生效。z=leftButton（`keybinds.ts OSU_DEFAULTS`）。
  await waitUntilTrackTime(page, circles[0]!.timeMs)

  await page.keyboard.down('z')
  await expect.poll(readCursorDown, { message: '按下 Z（leftButton，SG 首次按键必放行）之后光标应处于按下状态' }).toBe(true)

  // 24bc 修复轮（核实方 m6）：读一次门拦截计数作为前提——确保下面「X 拦下」这句描述不是靠
  // 「光标状态没变化」这个间接观察推断出来的。
  const readGateBlockedCount = () =>
    page.evaluate(() => (window as unknown as { __owInputBlockingGateBlockedCount?: number }).__owInputBlockingGateBlockedCount ?? 0)
  const gateBlockedBeforeX = await readGateBlockedCount()

  // Z 仍按着时点 X（rightButton）——SG 门拦下（`lastAcceptedAction='primary'`，
  // `createSingleTapGate` 只放行同一个动作），`applyInput()` 从未被调用，光标区间不受影响。
  await page.keyboard.down('x')
  await page.keyboard.up('x')

  // 前提断言：X 这次按下确实被 SG 门拦下了（走到了 `Gameplay.svelte` 的早退分支），不是"因为
  // 别的原因光标状态碰巧没变"。若这条断言本身就假（门没拦），后面「光标仍应按下」的断言即使通过
  // 也不能说明什么。
  const gateBlockedAfterX = await readGateBlockedCount()
  expect(gateBlockedAfterX, `X（rightButton）应该被 SG 门拦下一次，拦截计数应该 +1；拦截前=${gateBlockedBeforeX}，拦截后=${gateBlockedAfterX}`).toBe(gateBlockedBeforeX + 1)

  // `InputCapture` 的 `activeClickActions` 此刻仍有 leftButton（z 还按着），不会发 'up'——
  // 光标应该仍然是按下状态。
  await expect.poll(readCursorDown, { message: 'X 拦下、松开之后，Z 仍按着，光标应该仍处于按下状态' }).toBe(true)

  // 松开 Z——`activeClickActions` 清空，`InputCapture` 这才发一次不带 actionId 的 'up'，
  // 必须正常到达 `ruleset.applyInput()` 并闭合区间。若重新加回"吞掉这次 up"的旧逻辑，
  // 这次 up 会被吞掉，光标会一直读到"按下"状态——这条断言会红。
  await page.keyboard.up('z')
  await expect.poll(readCursorDown, { message: '松开 Z 之后，孤儿 up（不带 actionId 的合并 up）必须正常闭合光标按下区间，光标应该回到未按下状态' }).toBe(false)

  expect(errors, `SG 孤儿 up 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})
