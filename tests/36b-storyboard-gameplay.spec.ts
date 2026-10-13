// 36b 号票：故事板真正出现在游玩里——见 `.scratch/rebuild/issues/36b-storyboard-reaches-gameplay.md`。
//
// 夹具自造（CC0，脚本生成）：谱面只有一个 hit circle（命中即 `isComplete()`），故事板在
// Foreground 层放一个纯色 PNG 精灵（脚本生成的 1x1 PNG，见 `buildSolidColorPng`），Fail/Pass 层
// 各放一个精灵用来断言"血量驱动图层显隐"，另放一个 `.osb` 里的 Sample 事件覆盖"seek 前后不重复
// 触发"这条链路的真实入口（②档单测已经覆盖了 `gameplayStoryboardAudio.ts` 本身，这里额外走一次
// 真实入口，见票面验收第 1 条"接线拔掉时必须红"）。
//
// latestEventTime（故事板最后一个精灵的 F 命令结束时间）故意设置在 hit circle 之后很久——覆盖票面
// 验收第 2 条"结算页出现时刻晚于最后一个物件，差值符合官方口径"。
//
// 修复轮（核实方证伪 #1/#2/#3/#4）追加：
//   - 一个"探针精灵"（sb-probe.png），F 命令延迟到 800ms 才开始淡入、1600ms 结束——DOM 里从
//     "不存在"变成"存在"这个跳变直接依赖 `trackTimeMs` 真的在推进；`trackTimeMs` 被冻结在 0
//     的接线拔线会让这个跳变永远不发生（原断言只检查过一次固定的 sprite count，冻结时间照样
//     全绿——见 SHARED-RULES §8"弱断言放过真 bug"）。
//   - `window.__owStoryboardSampleTriggerCount()`（`Gameplay.svelte` 新增的测试专用只读钩子，
//     镜像 `__owHitSoundBusConnectCount` 先例）：直接观察 `.osb` 里的 `Sample` 事件是否真的送进了
//     `StoryboardSamplePlayer.trigger()`，不再是"零断言碰过这条链路"。
//   - 结算延迟改成绝对值窗口：故事板结束点（trackTime 越过 latestEventTime）之前必须仍是
//     `playing`，之后 `resultsPending` 出现的真实时间与官方 `RESULTS_DISPLAY_DELAY_MS=1000`
//     （`Player.cs:51`）的差值有明确容差，不再是"6 秒内随便出现"这种放过任意延迟常数替换的弱断言。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { deflateSync, inflateSync } from 'node:zlib'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { DEFAULT_DIM_LEVEL } from '../src/screens/background/backgroundVisuals.ts'

const CIRCLE = { x: 256, y: 192, timeMs: 300 }
/** 故事板尾声（Foreground/Fail/Pass 三个精灵共用的 F 命令结束时间）——比 hit circle 晚得多，
 *  专门覆盖"通关后仍要等故事板放完"这条延迟路径。也是 `storyboard.latestEventTime` 的值。 */
const STORYBOARD_LATEST_EVENT_MS = 3500
/** 官方 `Player.cs:51` 的 `RESULTS_DISPLAY_DELAY`。 */
const RESULTS_DISPLAY_DELAY_MS = 1000

function crc32(buf: Buffer): number {
  let c: number
  const table: number[] = []
  for (let n = 0; n < 256; n++) {
    c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData), 0)
  return Buffer.concat([len, typeAndData, crc])
}

/** 脚本生成的纯色 PNG（无损、无第三方素材）——`w`x`h`,每个像素同一个 RGBA。 */
function buildSolidColorPng(w: number, h: number, rgba: [number, number, number, number]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(w, 0)
  ihdrData.writeUInt32BE(h, 4)
  ihdrData[8] = 8 // bit depth
  ihdrData[9] = 6 // color type RGBA
  ihdrData[10] = 0
  ihdrData[11] = 0
  ihdrData[12] = 0
  const ihdr = chunk('IHDR', ihdrData)

  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(w).fill(rgba).flat())])
  const raw = Buffer.concat(Array(h).fill(row))
  const idat = chunk('IDAT', deflateSync(raw))
  const iend = chunk('IEND', Buffer.alloc(0))
  return Buffer.concat([sig, ihdr, idat, iend])
}

function decodePng(buf: Buffer): { width: number; height: number; getPixel: (x: number, y: number) => [number, number, number, number] } {
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const idatChunks: Buffer[] = []
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const data = buf.subarray(offset + 8, offset + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
    } else if (type === 'IDAT') {
      idatChunks.push(Buffer.from(data))
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + len
  }
  if (bitDepth !== 8) throw new Error(`decodePng：不支持的 bit depth ${bitDepth}`)
  if (colorType !== 2 && colorType !== 6) throw new Error(`decodePng：不支持的 color type ${colorType}`)
  const channels = colorType === 6 ? 4 : 3
  const raw = inflateSync(Buffer.concat(idatChunks))
  const stride = width * channels
  const pixels = Buffer.alloc(height * stride)
  let rawOffset = 0
  let prevRow = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const filterType = raw[rawOffset]
    rawOffset += 1
    const row = raw.subarray(rawOffset, rawOffset + stride)
    rawOffset += stride
    const outRow = pixels.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? outRow[x - channels] : 0
      const b = prevRow[x]
      const c = x >= channels ? prevRow[x - channels] : 0
      let value = row[x]
      switch (filterType) {
        case 0:
          break
        case 1:
          value = (value + a) & 0xff
          break
        case 2:
          value = (value + b) & 0xff
          break
        case 3:
          value = (value + ((a + b) >> 1)) & 0xff
          break
        case 4: {
          const p = a + b - c
          const pa = Math.abs(p - a)
          const pb = Math.abs(p - b)
          const pc = Math.abs(p - c)
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
          value = (value + pr) & 0xff
          break
        }
        default:
          throw new Error(`decodePng：不支持的 filter type ${filterType}`)
      }
      outRow[x] = value
    }
    prevRow = outRow
  }
  return {
    width,
    height,
    getPixel(x: number, y: number): [number, number, number, number] {
      const idx = y * stride + x * channels
      return [pixels[idx], pixels[idx + 1], pixels[idx + 2], channels === 4 ? pixels[idx + 3] : 255]
    },
  }
}

function buildStoryboardOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:36b Storyboard Fixture
TitleUnicode:36b Storyboard Fixture
Artist:36b
ArtistUnicode:36b
Creator:36b
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
Sprite,Foreground,Centre,"sb-fg.png",256,192
 F,0,0,3500,1,1
Sprite,Fail,Centre,"sb-fail.png",128,192
 F,0,0,3500,1,1
Sprite,Pass,Centre,"sb-pass.png",384,192
 F,0,0,3500,1,1
Sprite,Foreground,Centre,"sb-probe.png",256,100
 F,0,800,1600,0,1
Sprite,Overlay,Centre,"sb-overlay.png",320,240
 F,0,0,3500,1,1
 S,0,0,3500,25

[HitObjects]
${CIRCLE.x},${CIRCLE.y},${CIRCLE.timeMs},5,0,0:0:0:0:
`
  const osbText = `osu file format v14

[Events]
Sample,500,Foreground,"sb-hit.wav",80
`

  const wavDataUri = synthSoundDataUri({ durationMs: 3000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const sbSampleWav = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))

  const fgPng = buildSolidColorPng(4, 4, [255, 0, 0, 255])
  const failPng = buildSolidColorPng(4, 4, [0, 255, 0, 255])
  const passPng = buildSolidColorPng(4, 4, [0, 0, 255, 255])
  const probePng = buildSolidColorPng(4, 4, [255, 255, 0, 255])
  // 修复轮 2：核实方证伪 #1——Overlay 图层此前从未在夹具里出现过,z-index 逃过 dim 这条缺陷
  // 因此零覆盖。青色(0,255,255)方便与红色 Foreground 精灵区分,两条通道(g/b)同时能验证是否
  // 被压暗。
  const overlayPng = buildSolidColorPng(4, 4, [0, 255, 255, 255])

  return Buffer.from(
    zipSync({
      'fixture.osu': new TextEncoder().encode(osuText),
      'fixture.osb': new TextEncoder().encode(osbText),
      'audio.wav': wavBytes,
      'sb-fg.png': fgPng,
      'sb-fail.png': failPng,
      'sb-pass.png': passPng,
      'sb-probe.png': probePng,
      'sb-overlay.png': overlayPng,
      'sb-hit.wav': sbSampleWav,
    }),
  )
}

/** 修复轮 3：核实方证伪 #1（Overlay 图层靠 z-index 逃不过挂在 playfield 之后这件事）与 #2
 *  （`backgroundAlpha` 这个接线点零覆盖）——独立小夹具,专门只放两个探针精灵,不与主夹具的
 *  sprite-count 断言互相纠缠：
 *   - `sb-overlay.png`（青色,storyboard 虚拟画布正中心 (320,240),放大到屏幕上约 150px 直径）：
 *     与命中圈 `hitTime=1500ms` 共用 osu 判定坐标系正中心 (256,192)——两套坐标系的中心在屏幕上
 *     几乎重合（相差仅 `AlignWithStoryboard` 带来的约 12px 垂直位移,见 `PlayfieldTransform.ts`
 *     头注释的数值模型),命中圈本体加 4 倍 approach circle 起手怎么摆都会盖住这片区域。
 *   - `sb-bgprobe.png`（品红色,storyboard 坐标 (40,40),远离 playfield 矩形左边界——viewport
 *     1280×720 默认视口下 playfield 左边界约在屏幕 x≈256px,这个探针落在 x≈220px,留了约 36px
 *     安全余量）：canvas 在这片区域完全没有可画的内容,只有 `backgroundAlpha:0` 时才透得过去。
 *  `AR9`/`OD0` 给足判定窗口,`hitTime=1500` 让 spawn(约 900ms)到自动 miss 之间有约 1 秒的可截图
 *  窗口,测试里显式等到 `trackTimeMs>=1300` 再截图,不依赖 Playwright 调用本身的随机耗时。 */
function buildStackingProbeOsz(): Buffer {
  const hitTime = 1500
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:36b Stacking Probe Fixture
TitleUnicode:36b Stacking Probe Fixture
Artist:36b
ArtistUnicode:36b
Creator:36b
Version:StackingProbe
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
Sprite,Overlay,Centre,"sb-overlay.png",320,240
 F,0,0,5000,1,1
 S,0,0,5000,25
Sprite,Background,Centre,"sb-bgprobe.png",40,40
 F,0,0,5000,1,1
 S,0,0,5000,5

[HitObjects]
256,192,${hitTime},5,0,0:0:0:0:
`

  const wavDataUri = synthSoundDataUri({ durationMs: 3000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))

  const overlayPng = buildSolidColorPng(4, 4, [0, 255, 255, 255])
  const bgProbePng = buildSolidColorPng(4, 4, [255, 0, 255, 255])

  return Buffer.from(
    zipSync({
      'fixture.osu': new TextEncoder().encode(osuText),
      'audio.wav': wavBytes,
      'sb-overlay.png': overlayPng,
      'sb-bgprobe.png': bgProbePng,
    }),
  )
}

/** 修复轮新增：核实方证伪 #1——低血量下 Fail 层可见性此前零覆盖（只测过满血）。独立小夹具，
 *  `HPDrainRate:10` 让每次 miss = `difficultyRange(10,-0.02,-0.075,-0.14) = -0.14`
 *  （`healthProcessor.ts:436-438`），6 个 hit circle 全部不点击、全部按判定窗口结束后自动
 *  miss——6 次 miss 后健康值 `1 - 6*0.14 = 0.16`，远低于 `isPassingHealth` 阈值 0.5。 */
function buildLowHealthStoryboardOsz(): Buffer {
  const times = [300, 500, 700, 900, 1100, 1300]
  const positions: [number, number][] = [
    [50, 50],
    [462, 50],
    [50, 334],
    [462, 334],
    [256, 50],
    [256, 334],
  ]
  const hitObjects = times.map((t, i) => `${positions[i][0]},${positions[i][1]},${t},5,0,0:0:0:0:`).join('\n')

  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:36b Low Health Fixture
TitleUnicode:36b Low Health Fixture
Artist:36b
ArtistUnicode:36b
Creator:36b
Version:LowHealth
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:10
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
Sprite,Foreground,Centre,"sb-fg.png",256,192
 F,0,0,3500,1,1
Sprite,Fail,Centre,"sb-fail.png",128,192
 F,0,0,3500,1,1
Sprite,Pass,Centre,"sb-pass.png",384,192
 F,0,0,3500,1,1

[HitObjects]
${hitObjects}
`

  const wavDataUri = synthSoundDataUri({ durationMs: 3000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))

  const fgPng = buildSolidColorPng(4, 4, [255, 0, 0, 255])
  const failPng = buildSolidColorPng(4, 4, [0, 255, 0, 255])
  const passPng = buildSolidColorPng(4, 4, [0, 0, 255, 255])

  return Buffer.from(
    zipSync({
      'fixture.osu': new TextEncoder().encode(osuText),
      'audio.wav': wavBytes,
      'sb-fg.png': fgPng,
      'sb-fail.png': failPng,
      'sb-pass.png': passPng,
    }),
  )
}

async function importOsz(page: import('@playwright/test').Page, osz: Buffer, name: string): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({
    name,
    mimeType: 'application/octet-stream',
    buffer: osz,
  })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。修复轮 2 曾在
  // 「requestSeek 前跳」这一条用例里手写过一次同类等待（见该用例头注释「先等真实可观测的
  // data-play-state」），本处把它收进共用的 importOsz，覆盖本文件全部用例，不必逐条重复。
  await waitForGameplayPlaying(page)
}

async function importAndStart(page: import('@playwright/test').Page): Promise<void> {
  await importOsz(page, buildStoryboardOsz(), 'fixture-36b-storyboard.osz')
}

test('导入带故事板的谱面并开始游玩：故事板精灵真的出现在 DOM 里，且随谱面时钟真实推进', async ({ page }) => {
  await importAndStart(page)
  // 故事板一进场（trackTimeMs 从 0 起）就在渲染——不需要等特定时刻,F 命令从 t=0 就是 alpha=1。
  // 修复轮 3：Overlay 图层拆到独立的第二份 `StoryboardView` 实例（挂在 `.stage` 之后,见
  // `Gameplay.svelte` 里 `storyboard-overlay-mount` 的注释）,`storyboard-view` 这个 testid
  // 现在会命中两个根节点（underlay + overlay 各一个）,`.first()` 只是挑其中一个确认"故事板真的
  // 渲染了",不代表只有一份——sprite 计数（下面）本就是两份实例的总和。
  await expect(page.getByTestId('storyboard-view').first()).toBeVisible()
  const sprites = page.getByTestId('storyboard-sprite')
  // fg + fail(不可见但仍在 DOM,由 CSS display 控制其所在层可见性) + pass + overlay——探针精灵
  // （sb-probe.png）的 F 命令要到 800ms 才开始淡入,此刻（trackTime 接近 0）还不在 DOM 里（alpha=0
  // 时 `isSpriteAlive` 为假，见 `evaluate.ts` 的 `spriteLifetimeStart`）。
  await expect(sprites).toHaveCount(4, { timeout: 5000 })

  // 核实方证伪 #1：`.osb` 的 `Sample,500,...` 事件此前零断言碰过——等真实入口越过事件时刻之后，
  // 断言它真的送进了 `StoryboardSamplePlayer.trigger()`（`window.__owStoryboardSampleTriggerCount`，
  // 见 `Gameplay.svelte`/`storyboard/audio.ts` 头注释）。
  await page.waitForFunction(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= 600, {
    timeout: 5000,
  })
  const triggerCount = await page.evaluate(
    () => (window as unknown as { __owStoryboardSampleTriggerCount: () => number }).__owStoryboardSampleTriggerCount(),
  )
  expect(triggerCount, '越过 .osb 的 Sample 事件时刻(500ms)后,故事板采样触发计数应 >= 1').toBeGreaterThanOrEqual(1)

  // 修复轮 2：核实方证伪 #5——`triggerCount` 只数 `trigger()` 被调用过几次,和解码是否成功、是否
  // 真的 `connect()` 到效果总线完全无关（`setArchive(null)` 接线拔线时 `triggerCount` 照样增长）。
  // `__owStoryboardSampleConnectCount` 只在真的 `gain.connect(destination)` 之后才动——异步解码,
  // 用 `waitForFunction` 等它追上。
  await page.waitForFunction(
    () => (window as unknown as { __owStoryboardSampleConnectCount: () => number }).__owStoryboardSampleConnectCount() >= 1,
    { timeout: 5000 },
  )
  const connectCount = await page.evaluate(
    () => (window as unknown as { __owStoryboardSampleConnectCount: () => number }).__owStoryboardSampleConnectCount(),
  )
  expect(connectCount, '故事板采样应真的解码成功并接上效果总线,不只是 trigger() 被调用过').toBeGreaterThanOrEqual(1)

  // 核实方证伪 #4：探针精灵的 F 命令在 [800,1600) 区间才 alive——这个跳变直接依赖 `trackTimeMs`
  // 真的在流逝；接线拔掉、`trackTimeMs` 被冻结在 0 时，sprite count 会永远停在 4。
  await page.waitForFunction(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= 1200, {
    timeout: 5000,
  })
  await expect(sprites).toHaveCount(5, { timeout: 3000 })

  // 02f（DEBTS D96）：`filter` 是带过渡的属性（`src/storyboard/StoryboardView.svelte:246`：
  // `transition: filter var(--fade-duration, 800ms) ...`；`BackgroundLayer.svelte:128` 也设了这个
  // 变量，但设的是它**自己**根元素的行内样式，而 `.storyboard-layer-wrap` 是它的兄弟不是后代，
  // 自定义属性不跨兄弟继承——所以这里走的确实是 800ms 回退，正好等于
  // `BACKGROUND_FADE_DURATION_MS = 800`），过渡起点 = `dimOpacity` 变值的那一刻：
  //   - `backgroundPhase` 在 `src/screens/Gameplay.svelte:1325` 从 `'loading'` 切成 `'playing'`，
  //     与 `clock.play()`（`:1321`）在同一段同步代码里；
  //   - `dimOpacity` 由 `computeBackgroundVisual(backgroundPhase, dimLevel)`（`:261`）给出：
  //     loading 相是 `0`，playing 相是 `dimLevel`；本用例没传 `dimLevel`，走默认
  //     `DEFAULT_DIM_LEVEL = 0.7`（`src/screens/background/backgroundVisuals.ts:41`、`:69`）；
  //   - 于是这一过的终态是 `dimBrightness = 1 - 0.7 = 0.3`（`StoryboardView.svelte:66`，`:178` 的
  //     inline style），`brightness(1) → brightness(0.3)`。
  // 上面的 `trackTimeMs >= 1200` 依赖的是谱面时钟：起点 `getRecommendedStartTimeMs()`
  // （`OsuRuleset.ts:700`，AR9 → preempt 600 → startTime -300），所以「≥1200」= 起播后
  // ≥1500ms 墙钟，比 800ms 过渡宽 700ms——但它只是旁证，不是"过渡一定跑完"的判据（过渡起点被
  // 推迟、或起播本身被别的等待吞掉时，余量会跟着缩）。所以读值前先 poll 到终态：
  await expect
    .poll(
      async () =>
        page
          .getByTestId('storyboard-view')
          .first()
          .evaluate((el) => {
            const m = /brightness\(([\d.]+)\)/.exec(getComputedStyle(el).filter)
            return m ? Number(m[1]) : Number.NaN
          }),
      { message: `.storyboard-view 的 filter 应该过渡到终态 brightness(${1 - DEFAULT_DIM_LEVEL})（02f，DEBTS D96）` },
    )
    // 终态由 `dimOpacity` 推出来：`dimBrightness = 1 - clamp01(dimOpacity)`，playing 相
    // `dimOpacity = DEFAULT_DIM_LEVEL = 0.7`（见上），故为 0.3。
    .toBeCloseTo(1 - DEFAULT_DIM_LEVEL, 5)

  // 修复轮 2：核实方证伪 #1/#2/#3——dim 已经从"叠一层不透明黑色 `<div>`"改成
  // `StoryboardView` 自己的 `filter: brightness()`（见该文件 `dimOpacity` prop 头注释）。这里不再
  // 读任何覆盖层的 `opacity`（那正是"假形状"：只证明某个元素的 CSS 属性数值对，不证明画面真的暗了
  // ——核实方 m2 把覆盖层 `background` 换成 `transparent`、`opacity` 照样读到 0.7，测试全绿）,
  // 而是把 `.storyboard-view` 真实的 computed `filter` 字符串喂给一个离屏 `<canvas>` 的 2D
  // context（浏览器原生实现,不是本仓库自己模拟的算法),用它去 `drawImage` 两个已知原始颜色的
  // 精灵（Foreground 红色 `sb-fg.png` (255,0,0)、Overlay 青色 `sb-overlay.png` (0,255,255)),
  // 直接读取合成后的像素——这才是"真的变暗了"的直接证据,而且天然覆盖 Overlay 图层此前靠
  // z-index 逃过 dim 这条缺陷（filter 是整个容器一份,不区分 sb-layer 的 z-index）。
  const dimSample = await page.evaluate(() => {
    const view = document.querySelector('[data-testid="storyboard-view"]') as HTMLElement
    const filter = getComputedStyle(view).filter
    function sample(layerName: string): [number, number, number, number] {
      const img = document.querySelector(
        `[data-layer-name="${layerName}"] img[data-testid="storyboard-sprite"]`,
      ) as HTMLImageElement
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')!
      ctx.filter = filter
      ctx.drawImage(img, 0, 0)
      const d = ctx.getImageData(0, 0, 1, 1).data
      return [d[0], d[1], d[2], d[3]]
    }
    return { filter, foreground: sample('Foreground'), overlay: sample('Overlay') }
  })
  expect(dimSample.filter, 'playing 相位默认 DimLevel=0.7 时,.storyboard-view 的 filter 不应是 none').not.toBe('none')
  // 原始红色 (255,0,0) 乘 brightness(1-0.7)=0.3 应约为 (76.5,0,0)——容差覆盖 sRGB 取整。
  expect(dimSample.foreground[0], `Foreground 精灵红通道应被压暗到约 76,实测 ${dimSample.foreground[0]}`).toBeGreaterThan(30)
  expect(dimSample.foreground[0]).toBeLessThan(120)
  expect(dimSample.foreground[3], 'dim 不应影响 alpha 通道').toBe(255)
  // 原始青色 (0,255,255) 乘 0.3 应约为 (0,76.5,76.5)——核实方证伪 #1 的直接反证：Overlay 图层
  // 必须和其他图层一样被压暗,不能因为 z-index 最高就逃过。
  expect(dimSample.overlay[1], `Overlay 精灵绿通道应被压暗到约 76(此前因 z-index 逃过 dim 会读到 255),实测 ${dimSample.overlay[1]}`).toBeGreaterThan(30)
  expect(dimSample.overlay[1]).toBeLessThan(120)
  expect(dimSample.overlay[2]).toBeGreaterThan(30)
  expect(dimSample.overlay[2]).toBeLessThan(120)
})

test('修复轮 3：核实方证伪 #1——Overlay 图层必须画在 playfield 前面,不能被挂在其后', async ({ page }) => {
  await importOsz(page, buildStackingProbeOsz(), 'fixture-36b-stacking-probe.osz')

  // 等到命中圈已经 spawn（AR9 preempt=600ms,hitTime=1500ms,spawn≈900ms）、还没被判定
  // （OD0 给足判定窗口）——这个时刻命中圈本体 + approach circle 必然覆盖屏幕中心。
  await page.waitForFunction(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= 1300, {
    timeout: 5000,
  })

  const overlayBox = await page.locator('[data-layer-name="Overlay"] img[data-testid="storyboard-sprite"]').boundingBox()
  if (!overlayBox) throw new Error('Overlay 探针精灵应已经在 DOM 里')
  const overlayShot = await page.screenshot({
    clip: {
      x: Math.round(overlayBox.x + overlayBox.width / 2) - 8,
      y: Math.round(overlayBox.y + overlayBox.height / 2) - 8,
      width: 16,
      height: 16,
    },
  })
  const overlayPixel = decodePng(overlayShot).getPixel(8, 8)
  // 原色青 (0,255,255),playing 相位默认 DimLevel=0.7 → 约 (0,76,76)。若 Overlay 图层被挂回
  // playfield 之后（接线拔掉）,这片区域会读到命中圈自身的 combo 色（`DEFAULT_COMBO_COLOURS[0]`，
  // 红橙色系,R 通道明显高于 G/B）,不会是青色。
  expect(overlayPixel[1], `Overlay 图层应画在 playfield 前面,应读到 dim 后的青色(G≈76),实测 rgba=${overlayPixel}`).toBeGreaterThan(30)
  expect(overlayPixel[1]).toBeLessThan(150)
  expect(overlayPixel[2], '同上,B 通道').toBeGreaterThan(30)
  expect(overlayPixel[2]).toBeLessThan(150)
  expect(overlayPixel[0], `不应读到命中圈自身的红橙色系(Overlay 被 playfield 盖住的形状),实测 rgba=${overlayPixel}`).toBeLessThan(
    overlayPixel[1] + 50,
  )
})

test('修复轮 3：核实方证伪 #2——canvas 空白处必须透明,backgroundAlpha 这个接线点不能零覆盖', async ({ page }) => {
  await importOsz(page, buildStackingProbeOsz(), 'fixture-36b-stacking-probe.osz')

  const bgProbeBox = await page.locator('[data-layer-name="Background"] img[data-testid="storyboard-sprite"]').boundingBox()
  if (!bgProbeBox) throw new Error('背景探针精灵应已经在 DOM 里')
  const bgShot = await page.screenshot({
    clip: {
      x: Math.round(bgProbeBox.x + bgProbeBox.width / 2) - 8,
      y: Math.round(bgProbeBox.y + bgProbeBox.height / 2) - 8,
      width: 16,
      height: 16,
    },
  })
  const bgPixel = decodePng(bgShot).getPixel(8, 8)
  expect(bgPixel[3], 'canvas 空白处应完全合成,alpha 应是 255（真实合成结果,不是 canvas 自身透明度）').toBe(255)
  // 原色品红 (255,0,255),dim(0.3) 后约 (76,0,76)。若 `createPixiApp` 的 `backgroundAlpha` 接线点
  // 被拔掉（意外变回默认值 1）,canvas 会在这片空白区域整块涂黑,读到纯黑 (0,0,0) 而不是品红色相。
  expect(bgPixel[0], `backgroundAlpha 若意外变回 1 会把这片区域整块涂黑,应读到探针精灵品红色(R≈76),实测 rgba=${bgPixel}`).toBeGreaterThan(
    30,
  )
  expect(bgPixel[2], '同上,B 通道').toBeGreaterThan(30)
})

test('修复轮 2：核实方证伪 #4——requestSeek 前跳越过故事板采样事件时不应补放', async ({ page }) => {
  await importAndStart(page)

  // 第三轮复核（rv3）定位的竞态修复：`importOsz` 当时只等 `playfield-stage` 可见，而该节点在
  // `onMount` 异步装配完成前就已在 DOM。装配慢时音轨还没 `start()`，
  // `tests/helpers/trackTime.ts` 的 `__owCurrentTrackTimeMs()` 当时返回 `-Infinity`（02b 号票
  // 已改成 `NaN`，见该文件头注释），而 `gameplaySeek.ts` 的 `performSeek` 在 clock 为 null 时
  // 返回 null、`requestSeek` 直接 return —— seek 静默 no-op，随后正常播放越过 `.osb` 的
  // `Sample,500`，把计数推成 1，本 test 末尾那条「不应再出现额外触发」就假红。
  // 02b 号票：这条等待已经收进上面 `importOsz`/`importAndStart` 内部（见其头注释），这里
  // 保留一次显式复查——不是重复劳动，是这条用例本身就是当年定位出这条竞态的现场，留着当回归哨兵。
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')

  const beforeTrackTime = await page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs())
  // 守卫必须先拒绝非有限读数（`NaN`/曾经的 `-Infinity` 都不是有限值）：原来那条单独的
  // `toBeLessThan` 曾经拦不住"音轨根本没起步"这个状态（`-Infinity < 450` 恒为真），
  // 正是它让上面那个竞态一路溜到末尾才暴露。
  expect(
    Number.isFinite(beforeTrackTime),
    `__owCurrentTrackTimeMs() 读到非有限值 ${beforeTrackTime}——音轨还没 start()，此时 seek 会静默 no-op`,
  ).toBe(true)
  expect(beforeTrackTime, '测试要求在越过 500ms 的 .osb Sample 事件之前完成 seek,当前起步太慢').toBeLessThan(450)

  const countBeforeSeek = await page.evaluate(
    () => (window as unknown as { __owStoryboardSampleTriggerCount: () => number }).__owStoryboardSampleTriggerCount(),
  )

  // 前跳到 2000ms——跨过 500ms 的 Sample 事件,但没有"正常播放经过"它。`requestSeek()` 必须同步
  // 调用 `resetStoryboardAudioCursor`（见 `Gameplay.svelte` 里 `requestSeek()` 头注释）,否则游标
  // 停在接近 0 的旧值,下一帧 `advanceStoryboardAudioCursor` 会把 (旧游标, 2000] 这一整段当成"这一
  // 帧新触发"一次性把跳过的采样补放出来——这正是票面验收第 3 条"seek 前后不重复/不补放触发"的
  // 具体形状。
  await page.evaluate(() => (window as unknown as { __owRequestSeek: (t: number) => void }).__owRequestSeek(2000))

  // 给渲染循环跑够几帧——接线被拔时,补放会在 seek 之后的第一帧内立刻发生。
  await page.waitForTimeout(400)
  const countRightAfterSeek = await page.evaluate(
    () => (window as unknown as { __owStoryboardSampleTriggerCount: () => number }).__owStoryboardSampleTriggerCount(),
  )
  expect(countRightAfterSeek, '前跳越过 500ms 的采样事件不应补放触发').toBe(countBeforeSeek)

  // 注意：`window.__owCurrentTrackTimeMs()`（`tests/helpers/trackTime.ts`）是从
  // `AudioBufferSourceNode.start()` **第一次**调用时锚定、纯外推的测试侧还原——`installTrackTimeCapture`
  // 头注释明确写着"只记第一次起播"，`AudioClock.seek()` 在播放中途重新 `start()` 不会重新锚定这个
  // 外部探针，continued 使用它会读到一个不反映 seek 落点的旧时间轴。所以这里不能再用它去等"故事板
  // 放完"，改成直接等真实的 `data-play-state` 离开 `'playing'`（故事板延迟解除的真实可观测效果，
  // 不依赖任何时间轴还原）。
  await page.waitForFunction(
    () => document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') !== 'playing',
    { timeout: 6000 },
  )
  const finalCount = await page.evaluate(
    () => (window as unknown as { __owStoryboardSampleTriggerCount: () => number }).__owStoryboardSampleTriggerCount(),
  )
  expect(finalCount, 'seek 落点之后不应再出现任何针对已跳过事件的额外触发').toBe(countBeforeSeek)
})

test('Fail/Pass 图层按血量切换：满血只见 Pass 层,不见 Fail 层', async ({ page }) => {
  await importAndStart(page)
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const failLayer = page.locator('[data-testid="storyboard-layer"][data-layer-name="Fail"]')
  const passLayer = page.locator('[data-testid="storyboard-layer"][data-layer-name="Pass"]')
  await expect(failLayer).toHaveCSS('display', 'none') // HealthProcessor 初始满血——isPassingHealth(1)===true
  await expect(passLayer).not.toHaveCSS('display', 'none')
})

test('Fail/Pass 图层按血量切换：连续 miss 打低血量后,Fail 层可见、Pass 层隐藏', async ({ page }) => {
  // 核实方证伪 #1：原断言只覆盖过满血一侧,票面验收第 1 条明写"Fail 图层在低血量时可见"，
  // 低血量这一侧从未被真实入口断言过——服务器副本拔线把 `storyboardPassing` 焊死在
  // `$derived(true)` 时,这条测试会先红（下面 3 条断言都会失败）。
  await importOsz(page, buildLowHealthStoryboardOsz(), 'fixture-36b-storyboard-lowhp.osz')
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const failLayer = page.locator('[data-testid="storyboard-layer"][data-layer-name="Fail"]')
  const passLayer = page.locator('[data-testid="storyboard-layer"][data-layer-name="Pass"]')

  // 不点击任何圆圈——6 个 hit circle 全部按判定窗口结束后自动 miss，见 `buildLowHealthStoryboardOsz`
  // 头注释的健康值算法。最后一个物件在 1300ms，判定窗口关闭后（约 1300 + OD0 的 meh 窗口）健康值
  // 应已跌破 0.5。
  await expect(failLayer).not.toHaveCSS('display', 'none', { timeout: 10000 })
  await expect(passLayer).toHaveCSS('display', 'none')
})

test('结算页出现时刻晚于最后一个物件——故事板结束前不许提前进入 resultsPending,之后的延迟等于官方 RESULTS_DISPLAY_DELAY_MS', async ({
  page,
}) => {
  await importAndStart(page)

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const canvas = transform.toCanvas(CIRCLE.x, CIRCLE.y)
  const clientX = stageBox.left + canvas.x
  const clientY = stageBox.top + canvas.y

  await page.evaluate(
    async ({ clientX, clientY, targetMs }) => {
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
      const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const eventInit = { clientX, clientY, button: 0, bubbles: true, cancelable: true }
      el.dispatchEvent(new PointerEvent('pointerdown', eventInit))
      el.dispatchEvent(new PointerEvent('pointerup', eventInit))
    },
    { clientX, clientY, targetMs: CIRCLE.timeMs },
  )

  // 命中之后立刻 isComplete()===true,但故事板还没放完（latestEventTime=3500 远晚于 300ms）——
  // playState 必须停在 'playing'（本票在 loop() 里把 dispatch({type:'complete'}) 挡住了）,不能
  // 直接跳 resultsPending。接线拔掉时（去掉 shouldDelayResultsForStoryboard 的挡板）这一步会红
  // ——playState 会立刻变成 resultsPending。
  await page.waitForTimeout(500)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')

  // 核实方证伪 #4：原断言只检查过"6 秒内随便出现"，任何延迟常数替换（例如把
  // `storyboard?.latestEventTime` 换成一个更小的写死常量）都不会被抓到。这里改成绝对值：
  // 故事板结束点（trackTime 越过 latestEventTime）之前仍必须是 playing。
  await page.waitForFunction(
    (t) => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= t,
    STORYBOARD_LATEST_EVENT_MS - 300,
    { timeout: 8000 },
  )
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')

  // 越过故事板结束点之后,resultsPending 才允许出现；resultsPending → results 之间的真实时间差
  // 应约等于官方 RESULTS_DISPLAY_DELAY_MS=1000（Player.cs:51）——绝对值断言。
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'resultsPending', { timeout: 2000 })
  const pendingAt = Date.now()
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 3000 })
  const resultsAt = Date.now()
  const delayMs = resultsAt - pendingAt
  expect(delayMs, `resultsPending→results 真实时间差应约等于 RESULTS_DISPLAY_DELAY_MS=${RESULTS_DISPLAY_DELAY_MS}ms,实测 ${delayMs}ms`).toBeGreaterThan(
    RESULTS_DISPLAY_DELAY_MS - 400,
  )
  expect(delayMs).toBeLessThan(RESULTS_DISPLAY_DELAY_MS + 700)
})
