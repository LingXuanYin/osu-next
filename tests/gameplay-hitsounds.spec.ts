// 28b-fix 号：真实键盘/指针输入 → 判定核心 → `RulesetSoundEvent` → `SamplePlayer` → 真正的
// `AudioBufferSourceNode.start()` 这条完整链路的端到端验收。
//
// ⚠️ opus 核实证伪（`<leader-scratch>/wave4-26b28b.tmp.json` 的 `verify:28b-hitsounds`）：
// 旧版本只读 `window.__owHitSoundLog`——`Gameplay.svelte` 的 `handleRulesetSound` 先 push 日志
// 再转发给 `samplePlayer`，如果把转发那两行删掉，日志依然会被正确写入,这批用例照样全绿,测不出
// "转发真的接上了"这件事（票面原话："这正是这张票存在的理由"）。
// 本次修复：用 `page.addInitScript` 在页面加载前 monkeypatch
// `AudioBufferSourceNode.prototype.start`，把每一次真正启动的音源记进
// `window.__owAudioSourceStarts`（含 `buffer.duration`/`loop`）——这是"引擎真的被触发"的唯一
// 可信信号（Playwright 断言不了 Web Audio 的实际出声，只能断言"确实创建并启动了音源"，与
// `tests/gameplay-real-input.spec.ts` 头注释同一条纪律）。**音乐轨道自己也是一个
// `AudioBufferSourceNode`**（`AudioClock.ts`）——用 `duration<1`（合成打击音 30~220ms）过滤掉它。
// `__owHitSoundLog` 仍然保留，用于断言"事件的形状"（kind/samples 名字/position）——真正验证"链路
// 没有被剪断"的是 `__owAudioSourceStarts`。
//
// 28b-fix 号（实测踩坑,记录给下一个人）：
//   1. osu! 圆圈的判定输入走 `pointerdown`/`pointerup`（`InputCapture.ts`），不是浏览器合成的
//      `mousedown`/`mouseup`——`page.mouse.down()/up()` 在这套 headless Chromium + CDP 输入管线下
//      没有可靠触发 `pointerdown`（实测：8 次点击、0 次 judgement 事件）。改用 16 号票
//      `tests/gameplay-osu-tracer.spec.ts` 已经验证过的写法：在**一次** `page.evaluate` 里直接对
//      `[data-testid="playfield-stage"]` 元素 `dispatchEvent(new PointerEvent(...))`。
//   2. 不能用真实 demo 谱面（`suwebo-demo-osu.osz`，~30 秒长）驱动少量点击再读
//      `window.__owHitSoundLog`——8 次点击加上 Node↔浏览器往返足够慢，等读的时候整首歌很容易已经
//      播完、`Gameplay.svelte` 卸载触发 `delete window.__owHitSoundLog`（实测：`__owHitSoundLog`
//      变成 `undefined`，`currentTrackTime` 停在 11609ms）。改用与 `gameplay-osu-tracer.spec.ts`
//      同款的现造合成谱面（几个物件 + 几秒静音正弦波音频），读取动作在歌曲结束前完成。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

type HitSoundLogEntry = { kind: 'judgement' | 'press'; sampleNames: string[]; position: number }
type AudioSourceStart = { duration: number; loop: boolean }

/** 28b-fix 号：见文件头注释——patch 必须在页面任何脚本跑之前生效，因此用 `addInitScript`
 *  （在每次导航时、在页面自己的脚本执行之前注入），且必须在 `gotoSongSelect` 之前调用一次。 */
async function installAudioSourceStartCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const starts: AudioSourceStart[] = []
    ;(window as unknown as { __owAudioSourceStarts: AudioSourceStart[] }).__owAudioSourceStarts = starts
    const proto = AudioBufferSourceNode.prototype
    const originalStart = proto.start
    proto.start = function patchedStart(this: AudioBufferSourceNode, ...args: unknown[]) {
      starts.push({ duration: this.buffer?.duration ?? 0, loop: this.loop })
      // 只保留最近一段，避免长谱面/多轮驱动把内存吃穿（同 `__owHitSoundLog` 环形上限的理由）。
      if (starts.length > 2000) starts.splice(0, starts.length - 2000)
      return (originalStart as (...a: unknown[]) => void).apply(this, args)
    }
  })
}

/** 真正的一次性打击音（非循环、时长 30~220ms 量级）——排除音乐轨道（`AudioClock.ts` 的
 *  `createBufferSource()`，`duration` 是整首歌的秒数，远大于 1）与滑条/转盘循环音（`loop:true`）。 */
async function readHitSoundSourceStarts(page: Page): Promise<AudioSourceStart[]> {
  return page.evaluate(() =>
    ((window as unknown as { __owAudioSourceStarts?: AudioSourceStart[] }).__owAudioSourceStarts ?? []).filter((s) => !s.loop && s.duration > 0 && s.duration < 1),
  )
}

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

/** 与 `gameplay-osu-tracer.spec.ts` 同一套坐标/时间安排（AR=9/OD=0：Great 半窗 79.5ms，
 *  吸收 headless 环境下 rAF 轮询粒度的抖动），只是多给几个物件方便凑够 `DRIVEN_OBJECT_COUNT`。 */
const CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 300 },
  { x: 400, y: 100, timeMs: 900 },
  { x: 100, y: 300, timeMs: 1500 },
  { x: 400, y: 300, timeMs: 2100 },
  { x: 250, y: 200, timeMs: 2700 },
  { x: 150, y: 150, timeMs: 3300 },
  { x: 350, y: 250, timeMs: 3900 },
  { x: 250, y: 350, timeMs: 4500 },
]

const AUDIO_DURATION_MS = 6000

/** 谱面自带自定义打击音的时长（秒）——刻意选一个离默认皮肤所有合成音效（30~260ms）都很远的值，
 *  这样"真的用了谱面自带文件"与"退化成了皮肤默认音色"在 `duration` 上一眼可辨。 */
const CUSTOM_SAMPLE_DURATION_SEC = 0.333

function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}

/**
 * 现造一份最小 osu! 谱面 + 静音正弦波音频 .osz——不依赖真实 demo 谱面，规避文件头注释踩坑 2。
 * `customHitSampleFilename` 给出时，第一个物件的 `hitSample` 第 5 段（文件名）指向它，且这个
 * 文件名对应的自定义 WAV（`CUSTOM_SAMPLE_DURATION_SEC` 时长）会一并塞进 zip——对应 28 号票
 * 验收条第 2 条（谱面自带自定义打击音）。
 */
function buildOsuOsz(customHitSampleFilename?: string): Buffer {
  const objects = CIRCLES.map((c, i) => {
    const type = i === 0 ? 5 : 1 // 第一个物件顺带开新连击，其余不需要。
    const hitSample = i === 0 && customHitSampleFilename ? `0:0:0:0:${customHitSampleFilename}` : '0:0:0:0:'
    return `${c.x},${c.y},${c.timeMs},${type},0,${hitSample}`
  }).join('\n')

  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:28b-fix Hitsound Fixture
TitleUnicode:28b-fix Hitsound Fixture
Artist:28b-fix
ArtistUnicode:28b-fix
Creator:28b-fix
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-1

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

  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: AUDIO_DURATION_MS, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))

  const files: Record<string, Uint8Array> = {
    'fixture.osu': new TextEncoder().encode(osuText),
    'audio.wav': audioBytes,
  }
  if (customHitSampleFilename) {
    files[customHitSampleFilename] = dataUriToBytes(
      synthSoundDataUri({ durationMs: CUSTOM_SAMPLE_DURATION_SEC * 1000, decayRate: 1, volume: 0.8, layers: [{ waveform: 'sine', freqHz: 700, weight: 1 }] }),
    )
  }
  return Buffer.from(zipSync(files))
}

/**
 * 唯一的时基收口点（同 `gameplay-osu-tracer.spec.ts`）：整段指针调度在**一次** `page.evaluate`
 * 里用 rAF 轮询 `__owCurrentTrackTimeMs()` 完成，不跨 Node↔浏览器往返、不用固定墙钟延时驱动判定
 * 本身（`page.waitForTimeout` 只在调度完成后用来"等判定/转发这几行同步代码跑完"，不用来驱动输入
 * 时机）。`pointerdown`+`pointerup` 都要发——只发 down 会让 `InputCapture` 的持有状态卡住,第二次
 * 点击被静默吞掉（`gameplay-osu-tracer.spec.ts` 同款注释）。
 */
/**
 * 28b-fix 号实测踩坑 3：一旦驱动完这份谱面的**全部**物件，`ruleset.isComplete()` 在下一次
 * rAF 主循环 tick 就会变 true，`Gameplay.svelte` 立刻 `dispatch({type:'complete'})` 卸载自己
 * （`onDestroy` 清理里 `delete window.__owHitSoundLog`）——而 `pointerdown`/`pointerup` 触发的
 * 判定是**同步**发生的（`InputCapture`→`applyInput`，CLAUDE.md"输入不得插入异步"）,卸载则要等
 * 下一个 rAF 任务。于是最后一次 `dispatchEvent` 之后、`page.evaluate` 返回之前的这一小段同步
 * 代码，是整个测试生命周期里**唯一**保证 `window.__owHitSoundLog` 还没被清掉的窗口——必须在这个
 * 窗口内原地读出快照,不能留到 `page.evaluate` 返回之后（哪怕只是紧接着的
 * `page.waitForTimeout`）再读，那时组件多半已经卸载。
 *
 * **`__owAudioSourceStarts` 不受这条竞态影响，不在这里读**：它是 `installAudioSourceStartCapture`
 * 在页面级 patch 的 `AudioBufferSourceNode.prototype.start`，不随 `Gameplay.svelte` 卸载清空——
 * 但它的写入本身是**异步**的（`SamplePlayer.#playOneShot` 先 `resolved.decode()` 再在
 * `.then()` 里才真正 `source.start()`），这一刻同步读跟本读不到,需要调用方另外等一小段时间再读
 * （`readHitSoundSourceStarts`）。
 */
async function driveCircleClicksAndSnapshotLog(page: Page, targets: { clientX: number; clientY: number; timeMs: number }[]): Promise<HitSoundLogEntry[]> {
  return page.evaluate(async (scheduledTargets) => {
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
    for (const t of scheduledTargets) {
      await waitUntilTrackTime(t.timeMs)
      const eventInit = { clientX: t.clientX, clientY: t.clientY, button: 0, bubbles: true, cancelable: true }
      stageEl.dispatchEvent(new PointerEvent('pointerdown', eventInit))
      stageEl.dispatchEvent(new PointerEvent('pointerup', eventInit))
    }
    // 见本函数头注释——必须在这里、这次 evaluate 返回之前原地拷贝快照。
    const w = window as unknown as { __owHitSoundLog?: HitSoundLogEntry[] }
    return w.__owHitSoundLog ? [...w.__owHitSoundLog] : []
  }, targets)
}

const DRIVEN_OBJECT_COUNT = 8

test('osu!：真实指针点击命中圆圈 ⇒ 真的启动了 AudioBufferSourceNode（不只是日志），命中的那些带 hitnormal', { tag: '@gpu' }, async ({ page }) => {
  const errors = collectPageErrors(page)
  await installAudioSourceStartCapture(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'fixture-osu.osz',
    mimeType: 'application/octet-stream',
    buffer: buildOsuOsz(),
  })

  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const targets = CIRCLES.slice(0, DRIVEN_OBJECT_COUNT).map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs }
  })

  // 这份谱面只有 8 个物件、全部驱动——驱动完最后一个之后 `ruleset.isComplete()` 很快为真，
  // `Gameplay.svelte` 会在下一次 rAF 卸载自己（见 `driveCircleClicksAndSnapshotLog` 头注释）。
  // `__owHitSoundLog` 必须在那个 evaluate 调用内部原地读出，不能等它返回之后再读；
  // `__owAudioSourceStarts` 不受这条竞态影响，正常等一小段时间（等 decode 的 `.then()` 落地）
  // 之后再读。
  const log = await driveCircleClicksAndSnapshotLog(page, targets)
  await page.waitForTimeout(200)
  const hitSoundStarts = await readHitSoundSourceStarts(page)

  const judgementEntries = log.filter((e) => e.kind === 'judgement')
  expect(judgementEntries.length, 'osu! 命中/miss 都应该各触发一次 judgement 事件').toBeGreaterThanOrEqual(targets.length)

  const withSamples = judgementEntries.filter((e) => e.sampleNames.length > 0)
  expect(withSamples.length, '真实点在物件上应该至少命中过一次，产生带采样的 judgement 事件').toBeGreaterThan(0)
  for (const e of withSamples) expect(e.sampleNames).toContain('hitnormal')

  // osu! 不经过 press 通道——真正的打击音走 judgement，press 事件应该恒为 0。
  expect(log.filter((e) => e.kind === 'press').length).toBe(0)

  // 28b-fix 号：这是本文件存在的核心断言——`__owHitSoundLog` 只证明"事件被产生过"，不证明它真的
  // 被转发给了 `SamplePlayer`。`handleRulesetSound` 里那两行转发调用如果被删掉，上面所有断言
  // 依然全绿（opus 核实报告的原句），只有这条会红。
  expect(hitSoundStarts.length, '应该真的启动过至少一个一次性打击音源（AudioBufferSourceNode.start()），不只是记了日志').toBeGreaterThan(0)

  expect(errors, `osu! 有页面错误:\n${errors.join('\n')}`).toEqual([])
})
