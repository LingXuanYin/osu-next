// 48l：观看回放时 seek 之后，按键计数器的数字与按下态等于从头连续播到落点时的样子。
// 合同：`.scratch/rebuild/issues/48l-replay-seek-keycount.md` 文末 Agent Brief。官方（pinned-b11b274d）：`InputTrigger.cs:52-68` 正向播放按下 +1、反向播放松开 −1，
// 方向取时钟速率（`KeyCounterActionTrigger.cs:26`、`:35`）；帧稳定时钟倒着经过落点之后的帧，所以任意 seek 之后：计数 = 回放里时刻 ≤ 落点的按下次数，
// 按下态 = 落点那一刻按着的动作；往前 seek 的追帧逐帧喂真实帧，每个按下 +1 一次。
// 每个检查点都读 playfield 的谱面时刻（`__owWatchProbe().playfieldTimeMs`），预期值从本文件手写的帧表数出来（不 import 产品代码）。
// 运行：node tools/local/e2e.mjs c-play2 42663 --gpu tests/48l-replay-seek-keycount.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { mapOsz25e, readCounts25e, startSeededReplay, type ReplayFrame25e } from './helpers/input25e'
import { playState, readWatchProbe, requestSeekHook } from './helpers/watch27'

test.setTimeout(120_000)

interface Press {
  readonly t: number
  /** 计数器的行 id。 */
  readonly id: string
  /** 松开时刻。 */
  readonly up: number
}

/** 预期：时刻 ≤ `at` 的按下次数（按行 id），与 `at` 那一刻按着的行。 */
function expectedAt(presses: readonly Press[], ids: readonly string[], at: number): { counts: Record<string, number>; held: string[] } {
  const counts: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 0]))
  const held = new Set<string>()
  for (const p of presses) {
    if (p.t > at) continue
    counts[p.id]! += 1
    if (p.up > at) held.add(p.id)
    else held.delete(p.id)
  }
  return { counts, held: [...held].sort() }
}

async function readHeld(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="key-counter-row"]')]
      .filter((row) => row.getAttribute('data-held') === 'true')
      .map((row) => row.getAttribute('data-action') ?? '')
      .sort(),
  )
}

async function playfieldMs(page: Page): Promise<number> {
  return (await readWatchProbe(page)).playfieldTimeMs
}

/** 读数与 playfield 此刻的谱面时刻对得上（暂停着读，读数是定值）。 */
async function expectCounterAt(page: Page, presses: readonly Press[], ids: readonly string[], what: string): Promise<void> {
  const at = await playfieldMs(page)
  const want = expectedAt(presses, ids, at)
  await expect.poll(() => readCounts25e(page), { message: `${what}（playfield ${at} ms）计数` }).toEqual(want.counts)
  expect(await readHeld(page), `${what}（playfield ${at} ms）按下态`).toEqual(want.held)
}

async function pauseReplay(page: Page): Promise<void> {
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('replayPaused')
}

async function resumeReplay(page: Page): Promise<void> {
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('playing')
}

async function waitPlayfield(page: Page, ms: number): Promise<void> {
  await expect.poll(() => playfieldMs(page), { timeout: 20_000 }).toBeGreaterThanOrEqual(ms)
}

// ---- taiko：两个动作交替，每下按 60 ms ----

const TAIKO_TIMES = Array.from({ length: 40 }, (_, i) => 1000 + i * 250)
const TAIKO_PRESSES: Press[] = TAIKO_TIMES.map((t, i) => ({ t, id: i % 3 === 2 ? 'centreRight' : 'centreLeft', up: t + 60 }))
const TAIKO_IDS = ['centreLeft', 'centreRight', 'rimLeft', 'rimRight']

function taikoFrames(): ReplayFrame25e[] {
  const out: ReplayFrame25e[] = []
  for (const p of TAIKO_PRESSES) {
    out.push({ timeMs: p.t, action: { type: 'press', action: p.id, timeMs: p.t } })
    out.push({ timeMs: p.up, action: { type: 'release', action: p.id, timeMs: p.up } })
  }
  return out
}

test('taiko 回放：播到 T2 → 往回 seek 到 T1 → 再播过 T2 → 往前 seek 到 T3，每一步的计数与按下态都等于从头连续播到那一刻', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSeededReplay(page, {
    osz: mapOsz25e({ mode: 1, setId: 480121, objects: TAIKO_TIMES.map((t) => `256,192,${t},1,0,0:0:0:0:`), audioMs: 14_000 }),
    mode: 'taiko',
    frames: taikoFrames(),
  })

  // 连续播到 T2 ≈ 5000 附近，暂停读 A。
  await waitPlayfield(page, 5000)
  await pauseReplay(page)
  await expectCounterAt(page, TAIKO_PRESSES, TAIKO_IDS, '连续播放（A）')
  const a = await readCounts25e(page)

  // 往回 seek 到 T1 = 第 9 下按下之后 20 ms（那一下还按着）。
  const t1 = TAIKO_TIMES[8]! + 20
  await requestSeekHook(page, t1)
  expect(await playfieldMs(page)).toBe(t1)
  await expectCounterAt(page, TAIKO_PRESSES, TAIKO_IDS, '往回 seek 之后（B）')
  expect((await readCounts25e(page)).centreLeft, 'B 比 A 少').toBeLessThan(a.centreLeft!)

  // 继续播，过了 A 的那一刻再暂停：没有把 T1 之后的按下再算一遍。
  const aAt = TAIKO_TIMES.filter((t) => t <= 5000).length
  await resumeReplay(page)
  await waitPlayfield(page, TAIKO_TIMES[aAt]! + 100)
  await pauseReplay(page)
  await expectCounterAt(page, TAIKO_PRESSES, TAIKO_IDS, '往回 seek 后再播过 T2')

  // 暂停着往前 seek（追帧）到 T3 = 第 33 下按下之后 30 ms。
  const t3 = TAIKO_TIMES[32]! + 30
  await requestSeekHook(page, t3)
  expect(await playfieldMs(page)).toBe(t3)
  await expectCounterAt(page, TAIKO_PRESSES, TAIKO_IDS, '往前 seek（追帧）之后')
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- osu!：左右键交替，松开是不指明动作的合并松开（自动挡与真实输入在左右键都放开时发的那一种）----

const OSU_TIMES = Array.from({ length: 30 }, (_, i) => 1000 + i * 300)
const OSU_PRESSES: Press[] = OSU_TIMES.map((t, i) => ({ t, id: i % 2 === 0 ? 'leftButton' : 'rightButton', up: t + 80 }))
const OSU_IDS = ['leftButton', 'rightButton']

function osuFrames(): ReplayFrame25e[] {
  const out: ReplayFrame25e[] = []
  OSU_PRESSES.forEach((p, i) => {
    out.push({ timeMs: p.t, action: { kind: 'down', x: 256, y: 192, timeMs: p.t, action: i % 2 === 0 ? 'primary' : 'secondary' } })
    out.push({ timeMs: p.up, action: { kind: 'up', x: 256, y: 192, timeMs: p.up } })
  })
  return out
}

test('osu! 回放：合并松开之后按下态熄灭；往回 seek 到一下按着的时刻，按下态与计数都退回那一刻', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSeededReplay(page, {
    osz: mapOsz25e({ mode: 0, setId: 480122, objects: OSU_TIMES.map((t) => `256,192,${t},1,0,0:0:0:0:`), audioMs: 12_000 }),
    mode: 'osu',
    frames: osuFrames(),
  })

  await waitPlayfield(page, 4000)
  await pauseReplay(page)
  await expectCounterAt(page, OSU_PRESSES, OSU_IDS, '连续播放')

  const t1 = OSU_TIMES[3]! + 40 // 第 4 下（右键）按着
  await requestSeekHook(page, t1)
  await expectCounterAt(page, OSU_PRESSES, OSU_IDS, '往回 seek 到按着的时刻')
  expect(await readHeld(page)).toEqual(['rightButton'])

  await resumeReplay(page)
  await waitPlayfield(page, 5000)
  await pauseReplay(page)
  await expectCounterAt(page, OSU_PRESSES, OSU_IDS, '往回 seek 后再播')
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
