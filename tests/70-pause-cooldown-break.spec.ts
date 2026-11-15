// 70 号票：暂停冷却只在本地游玩状态为 playing 时生效（官方 `Player.cs:1046-1047`：`PauseCooldownActive = PlayingState == Playing && ...`）。
// 间奏、开场之前这类 break 里，刚恢复就能再暂停；判定区间（playing）里，恢复之后 1000 ms 谱面时间内再暂停被挡住。
//
// 确定性：恢复确认门的点击与紧跟着的 Escape 放在同一次 `page.evaluate` 里同步派发。这中间没有帧，谱面时间（`trackTimeMs`）还停在暂停那一刻，
// 所以「距上次暂停多久」恒为 0，冷却是否生效只取决于游玩状态，不受 Playwright 往返延迟、本机 32 Hz 的帧率影响。
// 夹具：osu! 谱面，AR9。五个圆 4000–8000（间隔 1000），休息段 [9000, 14000]（有效窗口 [9000, 13675]），末尾一个圆 15000；开场时刻 = 4000 − 2000 = 2000。
// 各状态的落点都留足了真实时间的余量：500（开场之前，到 2000 还有 1.5 s）、3000（playing，到 8000 都是）、10000（休息段里，到 13675 还有 3.6 s）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

function buildOsz(): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 18000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const objects = [4000, 5000, 6000, 7000, 8000, 15000].map((t, i) => `${100 + i * 60},150,${t},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:70 号票 pause cooldown
TitleUnicode:70 号票 pause cooldown
Artist:70-agent
ArtistUnicode:70-agent
Creator:70-agent
Version:cooldown
Tags:
BeatmapID:0
BeatmapSetID:870001

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
2,9000,14000

[HitObjects]
${objects}
`
  return Buffer.from(zipSync({ 'cooldown.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes }))
}

async function startGameplay(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'cooldown.osz', mimeType: 'application/octet-stream', buffer: buildOsz() })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

/** 暂停（Escape）→ 点「继续」→ 恢复确认门露出。 */
async function openResumeGate(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-resume').click()
  await expect(page.getByTestId('resume-gate')).toBeVisible()
}

/** 点恢复确认门，并在同一个同步调用栈里派发一次 Escape：恢复之后「立刻」再暂停（谱面时间还没动）。调用前要已经在恢复确认门上。 */
async function resumeThenPauseAtOnce(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(document.querySelector('[data-testid="resume-cursor"]') as HTMLElement).click()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
  })
}

test('70 间奏里：恢复之后立刻再暂停，不被冷却挡住', async ({ page }) => {
  await installTrackTimeCapture(page)
  await startGameplay(page)

  // 10000：开场时刻早已过去，只靠间奏判据是 break。
  await seekToTrackTime(page, 10000)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')

  await openResumeGate(page)
  await resumeThenPauseAtOnce(page)
  // 读游玩屏的状态机相位，不读暂停菜单：点「继续」之后旧菜单还要淡出 200 ms，这段时间里它仍在 DOM 里、`toBeVisible` 会被它满足（先前版本的断言因此在没有任何修复时也绿）。
  await expect(page.getByTestId('gameplay'), '间奏（break）里没有冷却：恢复之后立刻能再暂停').toHaveAttribute('data-play-state', 'paused', { timeout: 2000 })
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  // 拔线：`Gameplay.svelte` 的 `dispatch` 把冷却条件改回 `playState === 'playing'` ⇒ 这一步的暂停被冷却吞掉，相位留在 playing，这条红。
})

test('70 开场之前：恢复之后立刻再暂停，不被冷却挡住', async ({ page }) => {
  await installTrackTimeCapture(page)
  await startGameplay(page)

  await seekToTrackTime(page, 500)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')

  await openResumeGate(page)
  await resumeThenPauseAtOnce(page)
  await expect(page.getByTestId('gameplay'), '开场之前（break）没有冷却').toHaveAttribute('data-play-state', 'paused', { timeout: 2000 })
  await expect(page.getByTestId('pause-menu')).toBeVisible()
})

test('70 判定区间里：恢复之后 1000 ms 谱面时间内再暂停仍被冷却挡住，过了就能暂停', async ({ page }) => {
  await installTrackTimeCapture(page)
  await startGameplay(page)

  // 3000：开场之后、没有间奏、物件还没打完 ⇒ playing。
  await seekToTrackTime(page, 3000)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')

  await openResumeGate(page)
  await resumeThenPauseAtOnce(page)
  await expect(page.getByTestId('gameplay'), '冷却里的暂停请求被拒：仍在游玩').toHaveAttribute('data-play-state', 'playing')
  await expect(page.getByTestId('pause-menu')).toHaveCount(0)
  // 真实时间里再等一会儿，确认菜单没有被什么延后的路径弹出来（这段时间谱面时间走了约 0.3 s，仍在冷却的 1000 ms 之内）。
  await page.waitForTimeout(300)
  await expect(page.getByTestId('pause-menu')).toHaveCount(0)

  // 冷却只有 1000 ms 谱面时间：每 300 ms 再按一次 Escape，直到菜单出现（物件到 8000 才打完，这段一直是 playing）。
  const menu = page.getByTestId('pause-menu')
  await expect(async () => {
    if ((await menu.count()) === 0) await page.keyboard.press('Escape')
    await expect(menu).toBeVisible({ timeout: 300 })
  }).toPass({ timeout: 10_000, intervals: [300] })
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused')
})
