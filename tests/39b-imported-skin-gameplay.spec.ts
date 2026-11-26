// 39b 号票：导入的皮肤真正应用到游玩——见 `.scratch/rebuild/issues/39b-imported-skins-apply.md`
// 验收条件 1（端到端真实入口，接线拔掉必须红）与验收条件 4（刷新后仍生效）。
//
// 夹具策略（自绘/自合成，CC0，脚本生成，不含任何真实社区皮肤/谱面/音乐）：
//   - `.osk`：`skin.ini` 只声明一个不等于内置默认任何色号的 `Combo1`；`hitcircle.png` 是一张
//     不透明纯白正方形，`hitcircleoverlay.png`/`approachcircle.png` 全透明——这样命中圈中心像素
//     只等于"纹理(白) × 连击色 tint"，纹理身份与连击色两件事一次断言就能同时覆盖，且不会被
//     overlay/approach 环形素材的透明像素干扰采样点。`normal-hitnormal.wav` 用一个远离内置默认
//     全部合成音色（30~260ms 量级）的时长，复用 `tests/gameplay-hitsounds.spec.ts` 已验证过的
//     "用 duration 辨认音源来自哪里"手法（`window.__owAudioSourceStarts`）。
//   - `.osz`：一个 hit circle，`CircleSize`/`OverallDifficulty`/`ApproachRate` 与
//     `tests/gameplay-hitsounds.spec.ts` 同一套参数（AR=9/OD=0，吸收 headless rAF 抖动）。
//
// 断言纪律（CLAUDE.md 硬规则，36b 吃过亏的教训）：纹理/连击色断言走 `page.screenshot()` 真实解码
// 像素，不读 DOM/CSS；打击音断言走真的 `AudioBufferSourceNode.start()` 被调用过、且 `buffer`
// 的时长与夹具采样吻合，不只读 `__owHitSoundLog` 的采样名（那只证明"事件产生过"，见
// `gameplay-hitsounds.spec.ts` 头注释同一条纪律）。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { deflateSync, inflateSync } from 'node:zlib'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame, waitUntilTrackTime as waitUntilTrackTimeReal } from './helpers/gameplayReady'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { normaliseComboColour } from '../src/skin/import/hspaColour.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import { DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT } from '../src/skin/import/ComposedSkin.ts'
import { DEFAULT_COMBO_COLOURS, type RgbColour } from '../src/skin/colours.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { importSkinViaSettings, waitSkinSelectionPersisted } from './helpers/skinImport'

// ---------------------------------------------------------------------
// 纯色/透明 PNG 构造（与 `tests/36b-storyboard-gameplay.spec.ts` 同一套手写编码器，逐字复用）
// ---------------------------------------------------------------------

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

function buildSolidColorPng(w: number, h: number, rgba: [number, number, number, number]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(w, 0)
  ihdrData.writeUInt32BE(h, 4)
  ihdrData[8] = 8
  ihdrData[9] = 6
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

/** Chromium 截图固定用这个形状（8-bit、色彩类型 2/6、非隔行）——与 36b 号票同一份手写反滤镜解码器。 */
function decodePng(buf: Buffer): { width: number; height: number; getPixel: (x: number, y: number) => [number, number, number, number] } {
  let offset = 8
  let width = 0
  let height = 0
  let colorType = 6
  const idatChunks: Buffer[] = []
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const data = buf.subarray(offset + 8, offset + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      colorType = data[9]!
    } else if (type === 'IDAT') {
      idatChunks.push(Buffer.from(data))
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + len
  }
  const channels = colorType === 2 ? 3 : 4
  const raw = inflateSync(Buffer.concat(idatChunks))
  const stride = width * channels
  const pixels = Buffer.alloc(height * stride)
  let prevRow = Buffer.alloc(stride)
  let rawOffset = 0
  for (let y = 0; y < height; y++) {
    const filterType = raw[rawOffset]!
    rawOffset += 1
    const row = Buffer.from(raw.subarray(rawOffset, rawOffset + stride))
    rawOffset += stride
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels]! : 0
      const b = prevRow[x]!
      const c = x >= channels ? prevRow[x - channels]! : 0
      let pred = 0
      if (filterType === 1) pred = a
      else if (filterType === 2) pred = b
      else if (filterType === 3) pred = Math.floor((a + b) / 2)
      else if (filterType === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      row[x] = (row[x]! + pred) & 0xff
    }
    row.copy(pixels, y * stride)
    prevRow = row
  }
  return {
    width,
    height,
    getPixel: (x: number, y: number) => {
      const i = y * stride + x * channels
      return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, channels === 4 ? pixels[i + 3]! : 255]
    },
  }
}

function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}

// ---------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------

/** 内置默认调色板与谱面默认都不会撞到的一个色号——`skin.ini` 声明的 `Combo1`。 */
const FIXTURE_COMBO1: [number, number, number] = [10, 150, 30]
/** 远离内置默认全部合成打击音时长（`hitSounds.ts`/`wavSynth.ts` 现有音色量级 30~260ms）的一个值。 */
const FIXTURE_SAMPLE_DURATION_MS = 333

// 39d 号票（leader 2026-09-26 裁定「窄例外」）：命中圈按贴图自身显示尺寸画（`OsuPlayfieldRenderer.ts`
// `legacyCircleElementSize`）之后，8×8 像素的夹具贴图会被按官方公式正确画成一个远小于旧几何直径的
// 圆——这不是实现错误，是官方行为的真实体现，但暴露了本文件夹具尺寸与真实皮肤脱节。改成
// `HITCIRCLE_NATIVE_SIZE=128`——即 `OsuHitObject.OBJECT_DIMENSIONS`（`difficultyRanges.ts`），是官方
// 默认皮肤 `hitcircle.png`/`hitcircleoverlay.png`/`approachcircle.png` @1x 的标准原生尺寸（`osu-resources`
// 惯例；@2x 变体是 256，本夹具不用 @2x）。**推导**：新公式 `displayDiameter = nativePx/scale ×
// (radius/OBJECT_RADIUS) × transform.scale`，`nativePx=128, scale=1` 时 `128 × radius/64 ×
// transform.scale = 2 × radius × transform.scale`——与旧的纯几何公式**数值完全相同**（128 正是
// `2×OBJECT_RADIUS`，这两个公式在这一个特定尺寸下重合，不是巧合，是官方默认皮肤原生尺寸本来就等于
// `OBJECT_DIMENSIONS` 的设计）。⇒ 本文件全部既有采样点（`clientX+20`、`CIRCLE_SAFE_SCREENSHOT_TARGET_MS`
// 等）不需要重新推导数值，圆的真实直径与改动前逐像素相同，断言的被测性质（"纹理×连击色"）不变、
// 也不减弱。
const HITCIRCLE_NATIVE_SIZE = 128

function buildFixtureOsk(): Buffer {
  const skinIni = `[General]\nName: 39b Fixture Skin\nAuthor: 39b\n\n[Colours]\nCombo1: ${FIXTURE_COMBO1.join(',')}\n`
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    // 不透明纯白——渲染后的像素只等于"连击色 tint"本身，直接可比对。
    'hitcircle.png': buildSolidColorPng(HITCIRCLE_NATIVE_SIZE, HITCIRCLE_NATIVE_SIZE, [255, 255, 255, 255]),
    // 全透明——不会在采样点上叠加任何颜色。
    'hitcircleoverlay.png': buildSolidColorPng(HITCIRCLE_NATIVE_SIZE, HITCIRCLE_NATIVE_SIZE, [0, 0, 0, 0]),
    'approachcircle.png': buildSolidColorPng(HITCIRCLE_NATIVE_SIZE, HITCIRCLE_NATIVE_SIZE, [0, 0, 0, 0]),
    'normal-hitnormal.wav': dataUriToBytes(
      synthSoundDataUri({ durationMs: FIXTURE_SAMPLE_DURATION_MS, decayRate: 1, volume: 0.8, layers: [{ waveform: 'sine', freqHz: 600, weight: 1 }] }),
    ),
  }
  return Buffer.from(zipSync(files))
}

const CIRCLE = { x: 256, y: 192, timeMs: 800 }

// 「零偶发收口轮」诊断方修法（diag-s2，2026-09-23，见 `.tmp/diag-39b-s2/report.md`）：默认皮肤
// 命中圈中心的填充色从真实导出的连击色常量 `DEFAULT_COMBO_COLOURS[0]` 算出来，不写死数值；填充系数见下方
// `ARGON_FILL_DARKEN`（17b 起内置外观是 Argon 分层圈，此前是 `TINT_BASE[5]` 的 12% 灰内层）。
// 与 pixi「tint 相乘」语义一致（各通道 `base*tint/255`，四舍五入）。
/** `ArgonMainCirclePiece.cs:140`：`outerFill.Colour = innerFill.Colour = colour.NewValue.Darken(4)`；`Color4Extensions.Darken(a)` 各色道 / (1 + a)。 */
const ARGON_FILL_DARKEN = 4
function multiplyTint(base: RgbColour, tint: RgbColour): RgbColour {
  return {
    r: Math.round((base.r * tint.r) / 255),
    g: Math.round((base.g * tint.g) / 255),
    b: Math.round((base.b * tint.b) / 255),
  }
}

// leader「零偶发收口轮」（02b-c2，2026-09-23）：F-b07 五槽并发下 `:500` 打击音用例的截图重试
// （`seekAndScreenshotBeforeJudged`）连续 8 次全部读到 `judgedCount=1`——不是渲染落后，是从
// `CIRCLE.timeMs-150=650` 这个随手选的点重新 seek 之后，`page.screenshot()` 本身的 CDP 往返在并发
// 争用下偶尔能吃掉从 650 到判定窗口关闭（999.5）之间剩下的 349.5ms 余量。改成按官方 AR/OD 公式
// 算出的「淡入刚好完成」的最早安全点，把余量从 349.5ms 扩到 399.5ms（+50ms，是这条谱面 AR=9 能给
// 的全部空间——preempt/fadeIn 公式与 999.5 判定窗口边界都是常量，不能再往前挪）：
//   `arToPreemptMs(9)`（`difficultyRanges.ts` `PREEMPT_RANGE=(1800,1200,450)`）=
//     `1200 + (9-5)/5*(450-1200) = 600`；`preemptToFadeInMs(600) = 400*min(1,600/450) = 400`；
//   命中圈出现于 `CIRCLE.timeMs - preemptMs = 800-600 = 200`，淡入在 `200+400 = 600` 完成（alpha=1）——
//   本用例的圆圈截图断言的是精确颜色（±6 容差），淡入未完成时 alpha<1 会读到与背景的混合色，
//   所以不能比 600 更早；699.5ms 之后没意义（`OsuHitWindows.cs:14/43` OD0 meh 半宽 199.5，
//   `800+199.5=999.5` 是这条用例真正的判定窗口上界，`:16` 的 `MISS_WINDOW=400` 是另一个与
//   `OverallDifficulty` 无关的常量，不是这里的边界——见 `seekToTrackTimeForScreenshot` 头注释）。
// +5ms 缓冲防止淡入本身的渲染时序刚好卡在边界。
// 只覆盖 F-b07 实际红过的那条与另外三条同构（同一 `CIRCLE`/AR=9）用例——「同一页面会话内…」那条
// （诊断修复后已恢复为 `test`，见该用例头注释）没有撞见过这类超时问题，保留原样 `CIRCLE.timeMs - 150`，
// 不在本次调整范围内。
const CIRCLE_SAFE_SCREENSHOT_TARGET_MS = 605

function buildFixtureOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:39b Fixture
TitleUnicode:39b Fixture
Artist:39b
ArtistUnicode:39b
Creator:39b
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
${CIRCLE.x},${CIRCLE.y},${CIRCLE.timeMs},5,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 3000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 第三色号——不等于 `FIXTURE_COMBO1`（玩家导入皮肤）也不等于内置默认，专供「谱面自带素材覆盖
 *  玩家皮肤」验收条件 2 使用。 */
const BEATMAP_COMBO1: [number, number, number] = [200, 60, 140]

/** 修复轮 1（核实方推翻「验收 2 零自动化证据」）：与 `buildFixtureOsz` 同一份谱面，但归档里额外
 *  内嵌一张 `hitcircle.png`（不透明纯白，与玩家导入皮肤那张同构，采样点算法可以直接复用）——
 *  `buildBeatmapSkinLayer` 直接扫描归档文件表探测这个 basename，不需要 `skin.ini` 存在
 *  （`beatmapSkinLayer.ts` 头注释）。**连击色走 `.osu` 自己的 `[Colours]` 段，不是内嵌
 *  `skin.ini` 的 `[Colours]` 段**——第一版曾误放进 `skin.ini`，云端跑红才发现：
 *  `buildBeatmapSkinLayer` 的连击色实参是 `resolveComboColours(withOpaqueAlpha(beatmap.comboColours), false)`
 *  （`beatmapSkinLayer.ts:44`），读的是解析出的 `Beatmap.comboColours`（来自 `.osu` 本身），
 *  逐字对应官方 `LegacyBeatmapSkin` 语义（该文件头注释第一段："加上 `.osu` 本身 `[Colours]`
 *  段解析出的连击色"，`buildBeatmapSkinLayer` 内嵌 `skin.ini` 只贡献贴图/配置，不贡献连击色）。
 *  用一个不同的文件名（`Version:BeatmapSkin`）避免与 `buildFixtureOsz()` 产出的谱面被判定为
 *  完全重复内容而在导入时被跳过。 */
function buildFixtureOszWithBeatmapSkin(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:39b Fixture BeatmapSkin
TitleUnicode:39b Fixture BeatmapSkin
Artist:39b
ArtistUnicode:39b
Creator:39b
Version:BeatmapSkin
Tags:
BeatmapID:0
BeatmapSetID:-2

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Colours]
Combo1 : ${BEATMAP_COMBO1.join(',')}

[HitObjects]
${CIRCLE.x},${CIRCLE.y},${CIRCLE.timeMs},5,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 3000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(
    zipSync({
      'fixture-beatmapskin.osu': new TextEncoder().encode(osuText),
      'audio.wav': audioBytes,
      'hitcircle.png': buildSolidColorPng(HITCIRCLE_NATIVE_SIZE, HITCIRCLE_NATIVE_SIZE, [255, 255, 255, 255]),
    }),
  )
}

// ---------------------------------------------------------------------
// 驱动辅助——与 `tests/gameplay-hitsounds.spec.ts` 同一套 rAF 轮询手法
// ---------------------------------------------------------------------

async function installAudioSourceStartCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const starts: { duration: number; loop: boolean }[] = []
    ;(window as unknown as { __owAudioSourceStarts: typeof starts }).__owAudioSourceStarts = starts
    const proto = AudioBufferSourceNode.prototype
    const originalStart = proto.start
    proto.start = function patchedStart(this: AudioBufferSourceNode, ...args: unknown[]) {
      starts.push({ duration: this.buffer?.duration ?? 0, loop: this.loop })
      if (starts.length > 2000) starts.splice(0, starts.length - 2000)
      return (originalStart as (...a: unknown[]) => void).apply(this, args)
    }
  })
}

/** 修复轮 1：三个开关各管各的——`getComboColour` 只看 `beatmapColours`（`ComposedSkin.ts:126`），
 *  `getTextureUrl`/`getConfig` 只看 `beatmapSkins`（`ComposedSkin.ts:105/141`），逐字对应官方
 *  `BeatmapSkinProvidingContainer.cs:15-17` 三个独立的 `BindableWithCurrent<bool>`。本用例用
 *  连击色像素做断言，因此必须切 `beatmap-colours-toggle`；第一版误切了 `beatmap-skins-toggle`
 *  （只管纹理/配置，不管连击色），云端跑红才发现。 */
async function setBeatmapColoursToggle(page: Page, enabled: boolean): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const checkbox = page.getByTestId('settings-beatmap-colours-toggle')
  const current = await checkbox.isChecked()
  if (current !== enabled) await checkbox.click()
  await expect(checkbox).toBeChecked({ checked: enabled })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  // 修复轮 1（核实方推翻「假形状断言」）：这里**不**调用 `gotoSongSelect`——那是 `page.goto('/')`
  // 整页导航，调用方若已经在游玩会话内（导入皮肤后未刷新的路径）调用它会掩盖掉"不刷新也生效"这条
  // 断言本该覆盖的场景。调用方负责确保进来时已经站在选歌页（`importSkinViaSettings` 关闭设置后
  // 本就落回选歌页；刷新测试自己在 reload 后显式等 `song-select` 可见）。
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39b.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。
  await waitForGameplayPlaying(page)
}

// 修复轮 2（核实方推翻「地基级不成立」，R2-m1 在 :576 真实复现：waitUntilTrackTime overshoot 把
// 圆圈判 miss，截图采样点读到背景色，Expected >= 154 Received 10）：本文件截图断言此前全部用真实
// 播放的 `waitUntilTrackTime` 导航到"命中前、approach circle 已出现"的时刻——全量连跑下 rAF 整批
// 延后会让 resolve 时谱面时间已经越过物件判定窗口（物件已经被判 miss、从画布上消失），采样点读到
// 背景。这几处截图断言不需要真实经过的时间，只需要"稳定停在命中之前的某个谱面时刻"，换成
// `seekToTrackTime()`（同步跳转，不再有 overshoot 风险）+ `waitForNextRenderFrame()`（seek 只同步
// 写状态，画布要等渲染主循环下一帧才会画出新位置，见 `gameplayReady.ts` 两个函数头注释）。
async function seekToTrackTimeForScreenshot(page: Page, targetMs: number): Promise<void> {
  await seekToTrackTime(page, targetMs)
  await waitForNextRenderFrame(page)
}

// leader 收尾轮（02b，2026-09-23，任务 B）：`seekToTrackTimeForScreenshot()` seek 之后游戏时钟仍在
// 正常播放（seek 不暂停）——`page.screenshot()` 本身需要真实墙钟时间完成编码/传输，五槽并发抢 GPU
// 时这段延迟可能大到让谱面时间越过判定窗口（终态修复轮更正：不是「meh 窗口半宽 400ms」——那是
// `MISS_WINDOW`，一个与 `OverallDifficulty` 无关的固定常量，见 `git show
// pinned-b11b274d:osu.Game.Rulesets.Osu/Scoring/OsuHitWindows.cs:16`
// `public const double MISS_WINDOW = 400;`；OD=0 时真正的 meh 窗口半宽是 `:14`
// `MEH_WINDOW_RANGE = new DifficultyRange(200, 150, 100)` 在 OD=0 端取 200，经 `:43`
// `WindowFor` 的 `floor(...) - 0.5` 得 199.5，见下方 `clickCircleUntilHit` 头注释同一处引用），
// 命中圈在 `CIRCLE.timeMs - 150` 开始截图，`- 150` 这段余量在正常情况下够用，但拿不到硬保证），
// 命中圈被自然判 miss 从画布消失，采样点读到背景（已复现，见任务 B 报告一节：
// `Expected >= 154 Received 10`/`实际 [15,15,18,255]`）。「零偶发收口轮」把大多数调用点的这个随手
// 选的 `-150` 换成了按 AR/OD 公式算出的 `CIRCLE_SAFE_SCREENSHOT_TARGET_MS`（见该常量头注释）——
// 「同一页面会话内…」那条没有撞见过这类超时问题，仍是原始的 `CIRCLE.timeMs - 150`。
//
// 结构性修法：截图之后立刻读 `hud-progress`（`scoreState.judgedCount / totalCount`，
// `Gameplay.svelte:1477`）——judgedCount===0 时这张截图**曾经被当成**是在命中圈仍未被判定（仍在场）时
// 拍的；非 0 就证明这张截图作废，重新 seek 回同一个 targetMs（`ruleset.seekTo()` 是确定性重放到
// 目标时刻，见 `gameplayReady.ts` `seekToTrackTime()` 头注释，会把 targetMs 之后发生的判定重新
// 撤销）再拍一次。重试有上限，每次作废都记进 `test.info().annotations`（可在报告里统计次数），
// 用尽仍未成功就抛错带上全部尝试记录——不静默通过、不悄悄返回最后一张（很可能背景）的截图。
//
// 终态核实轮追加修正（opus，v-02bf 第 5 节 V-b4）：`judgedCount===0` 只证明"命中圈还没被判定"，
// **不证明**"画面已经真的画出了命中圈"——trace 显示 seek 之后画面渲染落后于 JS 帧循环，
// 42ms/72ms 两帧 screencast 仍是空场，148ms 那一帧圆圈才真正淡入；`waitForNextRenderFrame()`
// 的双 rAF 保证的是"JS 状态已经更新"，保证不了"合成器已经把新的一帧提交给屏幕"，seek 造成的大幅
// 跳变（约 40ms 直接跳到 650ms）比自然播放更容易撞上这个渲染落后窗口。加一条独立于 judgedCount 的
// 有效性判据：命中圈确实在场，不看色相（色相正是颜色断言本身要测的性质，用它做重试判据会把真实颜色
// 回归也洗成"重试直到蒙对"），也不能用"采样点亮度"（下面这段是被独立诊断方推翻过的教训）。
//
// 「零偶发收口轮」诊断方核实（diag-s2，2026-09-23，见 `.tmp/diag-39b-s2/report.md`）推翻了这里
// 曾经的写法：最初版本直接读**颜色采样点**（圆心 +20px，用于颜色断言的同一个点）的亮度，阈值 30——
// 这个阈值只覆盖了夹具/谱面连击色（`FIXTURE_COMBO1`/`BEATMAP_COMBO1` 经 `normaliseComboColour`
// 之后 g≈150~160，远高于 30），漏算了**内置默认皮肤**：命中圈中心的"12% 灰内层填充"
// （`TINT_BASE[5]`，`src/skin/svg/osuTextures.ts:41`）乘默认连击色 1（`DEFAULT_COMBO_COLOURS[0]`）
// ≈ [28,11,8]，亮度 15.7——低于阈值 30，被误判成"画面仍是空场"，8 次重试全部作废抛错，这条用例的
// 第一局（用默认皮肤）因此从未真正走到过第二局的换皮肤断言（`.tmp/02b-report.md`「终态修复轮」
// 第 6 条把这次误判当成产品缺陷是错的，已在同一份报告里改正）。
//
// 结构性修法：把"圆圈是否在场"这条探针与"颜色采样点"彻底拆开——探针改用与皮肤无关的亮元素：
// 命中圈中心永远画着一个白色连击数字（`OsuPlayfieldRenderer.ts:142` `visual.number.text`，
// `NEUTRAL_WHITE`/`NEUTRAL_LIGHT` 一类常量，不受 `.tint` 影响，两种皮肤都是白色），在圆心
// ±`PRESENCE_PROBE_BOX_RADIUS_PX` 的小框内找最大亮度，超过 `PRESENCE_PROBE_LUMINANCE_MIN`
// 才算"确实在场"。实测（`.tmp/02b-close-runs/I-measure.json`，「同一页面会话内…」用例真跑一次，
// 该用例第一局是默认皮肤、第二局是夹具皮肤）：两局的 `screenshot-retry` 成功注解都是
// `探针峰值亮度=255.0@(639,363)`——默认皮肤与夹具皮肤圆心峰值亮度都是 255（数字本身是纯白，
// 与皮肤无关），200 的阈值留了充分余量，不会把"数字确实画出来了"误判成"还没画完"。全文件目前只有
// 这一处亮度判据（旧的按颜色采样点判断的那版已整段替换），不存在需要另外逐个核对的第二处。
// 颜色断言仍然只用调用方自己的采样点（通常偏离圆心，避开数字笔画），探针判据完全不看那个点的
// 颜色/亮度。
const SCREENSHOT_RETRY_MAX_ATTEMPTS = 8
const PRESENCE_PROBE_BOX_RADIUS_PX = 9
const PRESENCE_PROBE_LUMINANCE_MIN = 200

async function seekAndScreenshotBeforeJudged(
  page: Page,
  targetMs: number,
  testInfo: { annotations: { type: string; description?: string }[] },
  probe: { x: number; y: number },
): Promise<Buffer> {
  const invalidations: string[] = []
  for (let attempt = 1; attempt <= SCREENSHOT_RETRY_MAX_ATTEMPTS; attempt++) {
    await seekToTrackTimeForScreenshot(page, targetMs)
    const png = await page.screenshot()
    // 判定数优先读 hud-progress（scoreState.judgedCount 的真实渲染值）——不读像素。
    const judgedCount = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="hud-progress"]') as HTMLElement | null
      const text = el?.textContent ?? ''
      const match = text.match(/^(\d+)\s*\//)
      return match ? Number(match[1]) : NaN
    })
    // 有效性第二条判据：圆心附近确有白色连击数字在场（与皮肤/连击色无关），不看色相/采样点颜色——
    // 见上方头注释。
    const decoded = decodePng(png)
    let peakLuminance = -1
    let peakAt = { x: Math.round(probe.x), y: Math.round(probe.y) }
    for (let dx = -PRESENCE_PROBE_BOX_RADIUS_PX; dx <= PRESENCE_PROBE_BOX_RADIUS_PX; dx += 2) {
      for (let dy = -PRESENCE_PROBE_BOX_RADIUS_PX; dy <= PRESENCE_PROBE_BOX_RADIUS_PX; dy += 2) {
        const x = Math.round(probe.x) + dx
        const y = Math.round(probe.y) + dy
        if (x < 0 || y < 0 || x >= decoded.width || y >= decoded.height) continue
        const px = decoded.getPixel(x, y)
        const lum = (px[0] + px[1] + px[2]) / 3
        if (lum > peakLuminance) {
          peakLuminance = lum
          peakAt = { x, y }
        }
      }
    }
    const hasCircle = peakLuminance > PRESENCE_PROBE_LUMINANCE_MIN
    if (judgedCount === 0 && hasCircle) {
      testInfo.annotations.push({
        type: 'screenshot-retry',
        description: `seekAndScreenshotBeforeJudged(targetMs=${targetMs}): 第 ${attempt}/${SCREENSHOT_RETRY_MAX_ATTEMPTS} 次尝试成功（judgedCount=0 且探针峰值亮度=${peakLuminance.toFixed(1)}@(${peakAt.x},${peakAt.y})，圆圈仍在场）`,
      })
      return Buffer.from(png)
    }
    invalidations.push(
      `第 ${attempt} 次：judgedCount=${judgedCount}，探针峰值亮度=${peakLuminance.toFixed(1)}@(${peakAt.x},${peakAt.y})（阈值 ${PRESENCE_PROBE_LUMINANCE_MIN}），` +
        `探针中心=(${probe.x.toFixed(1)},${probe.y.toFixed(1)})，画布=${decoded.width}x${decoded.height}` +
        `${judgedCount !== 0 ? '——已被判定' : ''}${!hasCircle ? '——画面仍是空场（渲染落后于状态）' : ''}，作废重试`,
    )
    // 重试之间额外让出一段真实时间（不在第一次尝试之前加，不拖慢没有撞见问题的常规路径），
    // 随尝试次数线性递增（40ms、80ms、120ms...）——这段退避本身已用「冻结 rAF」构造独立证明过
    // 对真·陈旧帧（帧循环落后于状态）有效，见任务书要求的构造 (a)。
    if (attempt < SCREENSHOT_RETRY_MAX_ATTEMPTS) await page.waitForTimeout(Math.min(40 * attempt, 150))
  }
  testInfo.annotations.push({
    type: 'screenshot-retry-exhausted',
    description: `seekAndScreenshotBeforeJudged(targetMs=${targetMs}): 连续 ${SCREENSHOT_RETRY_MAX_ATTEMPTS} 次全部作废——${invalidations.join('；')}`,
  })
  throw new Error(
    `seekAndScreenshotBeforeJudged: 连续 ${SCREENSHOT_RETRY_MAX_ATTEMPTS} 次重试圆圈都已在截图完成时被判定或画面仍是空场，` +
      `放弃（不静默返回可能读到背景色的截图）。逐次记录：${invalidations.join('；')}`,
  )
}

// leader 终态修复轮（02b-c2，2026-09-23，opus 核实方 v-02bf 第 5 节 V-b3 复现）：39b:384 打击音用例
// 里，截图（`seekAndScreenshotBeforeJudged`）与随后的真实点击之间隔着真实墙钟时间（双 rAF + PNG
// 编码/传输 + Node<->浏览器往返），seek 本身不暂停时钟，五槽并发下这段延迟可能大到让点击落在 OD0
// meh 窗口（±199.5ms，参照树 `git show pinned-b11b274d:osu.Game.Rulesets.Osu/Scoring/OsuHitWindows.cs`
// `:14` `MEH_WINDOW_RANGE = new DifficultyRange(200, 150, 100)`、`:43` `WindowFor` 对应取
// `floor(200)-0.5=199.5`）之外——已复现：v-02bf 实测点击落在约 1056~1113ms，`CIRCLE.timeMs=800`
// 的可命中区间是 `[600.5, 999.5]`，点击已经越界，圆圈判 Miss，随后"应该启动过一次打击音"必然红
// （Miss 不触发命中音效——打击音接线本身没有问题，是这次点击晚了）。
//
// 结构性修法（与上面 `seekAndScreenshotBeforeJudged` 同一种"先证明再算数"结构，判据不同）：真实
// 点击之后立刻读 `__owGameplayRuleset().getScoreState().hitEvents`——`OsuRuleset.getScoreState()`
// （`src/modes/osu/OsuRuleset.ts:897`）直接透传 `this.scoreProcessor.hitEvents`，是同步、不经过
// Svelte `$state`、不依赖帧循环的活引用：点击本身同步调用 `ruleset.applyInput()`
// （`Gameplay.svelte:10` 头注释），返回时这个数组必然已经反映最新判定，不会有"点击已生效但读数没
// 追上"这类帧驱动竞态（这一点与 `hud-combo`/`__owGameplayClockVolume` 那类必须等帧的状态不同——
// 那些是 `scoreState`/`clock.volume` 这两个只在 seek/帧循环里才被赋值的组件内部变量，
// `getScoreState()` 每次调用都是新鲜读取 ruleset 内部状态，不经过那层）。命中该圆圈的判定结果是
// Miss，就证明这次点击本身作废（点晚了，不是被测行为的缺陷）——seek 回圆圈之前
// （`ruleset.seekTo()` 会撤销 targetMs 之后的判定，见 `seekAndScreenshotBeforeJudged`/
// `gameplayReady.ts` 同一先例）重来；只有非 Miss 才继续断言打击音。**重试只以判定结果为条件，
// 不许以打击音结果为条件**——那会把"皮肤打击音真的没接上"这个真回归也洗成"重试直到某次巧合响了"。
const CLICK_RETRY_MAX_ATTEMPTS = 5

async function clickCircleUntilHit(
  page: Page,
  seekBeforeMs: number,
  clientX: number,
  clientY: number,
  testInfo: { annotations: { type: string; description?: string }[] },
): Promise<void> {
  const invalidations: string[] = []
  for (let attempt = 1; attempt <= CLICK_RETRY_MAX_ATTEMPTS; attempt++) {
    await seekToTrackTime(page, seekBeforeMs)
    await waitForNextRenderFrame(page)
    const result = await page.evaluate(
      ({ x, y }) => {
        const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
        stageEl.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true }))
        stageEl.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true }))
        const ruleset = (
          window as unknown as {
            __owGameplayRuleset?: () => { getScoreState: () => { hitEvents: readonly { result: number }[] } } | null
          }
        ).__owGameplayRuleset?.()
        const hitEvents = ruleset?.getScoreState().hitEvents ?? []
        return hitEvents.length > 0 ? hitEvents[hitEvents.length - 1]!.result : null
      },
      { x: clientX, y: clientY },
    )
    if (result !== null && result !== HitResult.Miss) {
      testInfo.annotations.push({
        type: 'click-retry',
        description: `clickCircleUntilHit: 第 ${attempt}/${CLICK_RETRY_MAX_ATTEMPTS} 次尝试成功（判定结果=${result}，非 Miss）`,
      })
      return
    }
    invalidations.push(`第 ${attempt} 次：判定结果=${result === null ? '尚未判定（钩子缺失或还没判）' : result}${result === HitResult.Miss ? '（Miss，点晚了，作废重试）' : ''}`)
  }
  testInfo.annotations.push({
    type: 'click-retry-exhausted',
    description: `clickCircleUntilHit: 连续 ${CLICK_RETRY_MAX_ATTEMPTS} 次全部作废——${invalidations.join('；')}`,
  })
  throw new Error(
    `clickCircleUntilHit: 连续 ${CLICK_RETRY_MAX_ATTEMPTS} 次点击都判 Miss（点晚了），放弃` +
      `（不静默继续断言打击音——Miss 时打击音理应不响，继续断言会把"点晚了"这个测试基建问题误判成` +
      `"皮肤打击音没接上"这个被测行为问题）。逐次记录：${invalidations.join('；')}`,
  )
}

// ---------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------

test('导入的皮肤真正应用到游玩：命中圈纹理+连击色确为夹具皮肤，打击音确为夹具采样', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installAudioSourceStartCapture(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await importSkinViaSettings(page, buildFixtureOsk())
  await importOszAndStart(page, buildFixtureOsz())

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const canvasPos = transform.toCanvas(CIRCLE.x, CIRCLE.y)
  const clientX = stageBox.left + canvasPos.x
  const clientY = stageBox.top + canvasPos.y
  // 采样点故意偏离正中心——`OsuPlayfieldRenderer.ts:142` 在命中圈正中心叠了一个白色连击数字
  // （`visual.number.text`），采样点若正好落在数字笔画上会读到数字本身的白色而不是夹具纹理×连击色
  // 的 tint（首轮云端跑红就是撞上了这个：`px[0]===255` 与"皮肤纹理没生效"无法区分，是"数字盖住了"）。
  // 偏移 20 物理像素——仍然落在圆圈实体（本夹具纹理是铺满整个精灵宽高的纯色方块，不是裁切成圆形）
  // 内，且离中心足够远，不会碰到通常只有个位数字高度的连击数字字形。
  const sampleClientX = clientX + 20
  const sampleClientY = clientY

  // 命中前、approach circle 已经出现但还没命中的时刻截一张图——此时纹理已经用导入皮肤的贴图画出来了
  // （`getSkinTexture`/`getSkinTextureSync` 在渲染器构造阶段就已经 `await` 过一轮预加载）。
  const beforeHitPng = await seekAndScreenshotBeforeJudged(page, CIRCLE_SAFE_SCREENSHOT_TARGET_MS, test.info(), { x: clientX, y: clientY })
  const decoded = decodePng(beforeHitPng)
  const px = decoded.getPixel(Math.round(sampleClientX), Math.round(sampleClientY))

  const expected = normaliseComboColour({ r: FIXTURE_COMBO1[0], g: FIXTURE_COMBO1[1], b: FIXTURE_COMBO1[2] }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  expect(px[0], `命中圈中心像素应该是夹具皮肤纹理(纯白) × 夹具 Combo1 连击色 = 归一化后的 ${JSON.stringify(expected)}，实际截图像素 ${JSON.stringify(px)}`).toBeGreaterThanOrEqual(expected.r - 6)
  expect(px[0]).toBeLessThanOrEqual(expected.r + 6)
  expect(px[1]).toBeGreaterThanOrEqual(expected.g - 6)
  expect(px[1]).toBeLessThanOrEqual(expected.g + 6)
  expect(px[2]).toBeGreaterThanOrEqual(expected.b - 6)
  expect(px[2]).toBeLessThanOrEqual(expected.b + 6)

  // 打击音：真实点击命中，断言真的启动过一个时长与夹具采样吻合的一次性音源。
  // leader 终态修复轮（02b-c2）：改用 clickCircleUntilHit——见该函数头注释，只有判定结果非 Miss
  // 才继续往下断言打击音，Miss（点晚了）会 seek 回去重来，不会把"测试基建点晚了"误判成
  // "皮肤打击音没接上"。
  await clickCircleUntilHit(page, CIRCLE_SAFE_SCREENSHOT_TARGET_MS, clientX, clientY, test.info())
  await page.waitForTimeout(300)

  const hitSoundStarts = await page.evaluate(
    () => (window as unknown as { __owAudioSourceStarts?: { duration: number; loop: boolean }[] }).__owAudioSourceStarts ?? [],
  )
  const fixtureDurationSec = FIXTURE_SAMPLE_DURATION_MS / 1000
  const matched = hitSoundStarts.filter((s) => !s.loop && Math.abs(s.duration - fixtureDurationSec) < 0.01)
  expect(matched.length, `应该至少启动过一个时长约 ${fixtureDurationSec}s 的一次性音源（夹具皮肤的 normal-hitnormal.wav），实际全部启动记录：${JSON.stringify(hitSoundStarts)}`).toBeGreaterThan(0)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('刷新页面后导入的皮肤仍然生效（不需要重新导入）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureOsk())

  // 门禁修复 38h 39b：切到导入的皮肤会把「当前皮肤」写进设置，设置按 100 ms 防抖才写回 IndexedDB（`src/settings/store.ts` `bindPersistence`）。
  // 导入完成到刷新只隔十几毫秒，不等它落盘就刷新，防抖定时器随页面一起没了，刷新后读到空选中（⇒ 默认皮肤）：本机 8 次里 3 次红。
  // 官方退出时 `ConfigManager.Dispose` 同步 `Save()`（osu.Framework `ConfigManager.cs:385-392`；运行中 100 ms 防抖，`:354-362`），浏览器里没有等价物：
  // 试过给 `bindPersistence` 加 `pagehide` 刷写，那次 `put` 没有提交（16 次里 7 次刷新后读回仍是空，不刷写是 8 次里 3 次），所以产品不改。
  // 这里等它真的落盘再刷新，「刷新后仍然生效」问的是已落盘的状态；做法同 `tests/34c-drag-drop-import.spec.ts` 重载前那一步。
  // 47e：判据在共用 helper 里——存下的 `currentSkinId` 等于此刻的选中，且不是内置皮肤（原来只看「存下了非空串」，内置皮肤的 id 也非空）。
  await waitSkinSelectionPersisted(page)

  // 修复轮 1：`installTrackTimeCapture` 靠 `page.addInitScript` 注入，必须排在下一次导航**之前**
  // 才会生效——挪到 `page.reload()` 前面（此前排在 reload 之后，靠 `importOszAndStart` 内部
  // 已删掉的那次多余 `gotoSongSelect` 导航碰巧补上了这次导航，见该函数头修复轮 1 注释）。
  await installTrackTimeCapture(page)
  await reloadToSongSelect(page)
  // 39b 号票：`restoreCurrentSkin()` 是 App 启动时 fire-and-forget 的异步恢复——必须等
  // `window.__owSkinRestored()` 为真再继续，否则会撞上纹理缓存失效竞态（见 `currentSkin.ts` 头注释）。
  await page.waitForFunction(() => {
    const w = window as unknown as { __owSkinRestored?: () => boolean }
    return typeof w.__owSkinRestored === 'function' && w.__owSkinRestored()
  }, undefined, { timeout: 10000 })
  await expect(page.getByTestId('song-select')).toBeVisible()

  await importOszAndStart(page, buildFixtureOsz())

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const canvasPos = transform.toCanvas(CIRCLE.x, CIRCLE.y)
  const clientX = stageBox.left + canvasPos.x
  const clientY = stageBox.top + canvasPos.y
  // 见第一条测试同一处注释——偏离中心，避开命中圈正中的白色连击数字。
  const sampleClientX = clientX + 20
  const sampleClientY = clientY

  const png = await seekAndScreenshotBeforeJudged(page, CIRCLE_SAFE_SCREENSHOT_TARGET_MS, test.info(), { x: clientX, y: clientY })
  const decoded = decodePng(png)
  const px = decoded.getPixel(Math.round(sampleClientX), Math.round(sampleClientY))
  const expected = normaliseComboColour({ r: FIXTURE_COMBO1[0], g: FIXTURE_COMBO1[1], b: FIXTURE_COMBO1[2] }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  expect(px[0]).toBeGreaterThanOrEqual(expected.r - 6)
  expect(px[0]).toBeLessThanOrEqual(expected.r + 6)
  expect(px[1]).toBeGreaterThanOrEqual(expected.g - 6)
  expect(px[1]).toBeLessThanOrEqual(expected.g + 6)
  expect(px[2]).toBeGreaterThanOrEqual(expected.b - 6)
  expect(px[2]).toBeLessThanOrEqual(expected.b + 6)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// 修复轮 1（核实方推翻「存活变异」）：上面两条用例里，页面在导入皮肤前从未真正渲染过 gameplay，
// `skinTextureBridge.ts` 的按元素名纹理缓存（`cache`/`resolved`）在导入时永远是空的——`onSkinChanged`
// 里的 `cache.clear()/resolved.clear()` 因此从不做任何事也会全绿。这条用例先用默认皮肤打一局
// （真正把 `hitcircle` 纹理解析进缓存），回到选歌页后再导入夹具皮肤、再打一局，断言第二局的纹理
// 确实换了——如果 `cache.clear()/resolved.clear()` 被拔掉，第二局会继续拿到第一局缓存下来的默认
// 皮肤纹理（模块级 Map 不会因为换皮肤自己失效），这条断言就会红。
//
// 终态修复轮（02b-c2，2026-09-23）曾把这条用例 `test.fixme` 掉、归因成产品级纹理缓存缺陷（建议开
// 24e 号票）——**这个归因是错的，已撤销**。独立诊断（diag-s2，见 `.tmp/diag-39b-s2/report.md`）
// 查明：红在**第一局**（默认皮肤）那次截图，不是第二局——四个提交（43931a4/deb3fc6/9974a28/57b22eb）
// 上都抛在第一局那次 `seekAndScreenshotBeforeJudged` 调用。根因是当时刚加的"采样点亮度须高于背景"
// 判据（阈值 30）只算过夹具/谱面连击色（亮度 120+），漏了**默认皮肤**：命中圈中心的内层填充是
// `TINT_BASE[5]`（12% 灰）× `DEFAULT_COMBO_COLOURS[0]`≈[28,11,8]，亮度 15.7——低于阈值，8 次重试
// 全部误判成"画面仍是空场"，用例根本没走到导入皮肤的第二局，之前 `diag-second-session.png` 拍到的
// "环状结构 + 暗填充"其实就是第一局默认皮肤的正常渲染（红/白双环是默认皮肤的 approachcircle/
// hitcircleoverlay，都不透明；夹具皮肤两者全透明，样子完全不同）。已按诊断方修法：`
// seekAndScreenshotBeforeJudged` 的"圆圈在场"判据改用与皮肤无关的白色连击数字探针（见该函数头
// 注释），不再受任何皮肤的连击色/填充色影响；第一局断言从"不等于夹具色"（`firstMatchesFixture===
// false`，画面空白也能通过的弱断言）换成"等于默认皮肤实际颜色"的绝对值断言（下方 `expectedDefault`，
// 从 `DEFAULT_COMBO_COLOURS[0]`/`TINT_BASE[5]` 算出，不写死数值）。17b 之后内置外观换成 Argon 分层圈，系数改为内填充的 1/5，见 `ARGON_FILL_DARKEN`。
test('同一页面会话内（不刷新）从默认皮肤切换到导入皮肤，第二局命中圈纹理立刻更新', async ({ page }) => {
  const errors = collectPageErrors(page)
  // `installTrackTimeCapture` 必须排在本用例第一次导航（`gotoSongSelect` 内部的 `page.goto('/')`）
  // 之前——`addInitScript` 只在下一次导航时生效，这条用例全程只有这一次导航（后面两局都在同一个
  // 页面实例内，不再 reload）。
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 第一局：不导入任何皮肤，用默认皮肤打一遍，把 hitcircle 纹理解析进 skinTextureBridge 的模块级缓存。
  await importOszAndStart(page, buildFixtureOsz())

  const firstStageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const firstTransform = createOsuPlayfieldTransform(firstStageBox.width, firstStageBox.height)
  const firstCanvasPos = firstTransform.toCanvas(CIRCLE.x, CIRCLE.y)
  const firstSampleX = firstStageBox.left + firstCanvasPos.x + 20
  const firstSampleY = firstStageBox.top + firstCanvasPos.y

  const firstPng = await seekAndScreenshotBeforeJudged(page, CIRCLE.timeMs - 150, test.info(), { x: firstSampleX - 20, y: firstSampleY })
  const firstDecoded = decodePng(firstPng)
  const firstPx = firstDecoded.getPixel(Math.round(firstSampleX), Math.round(firstSampleY))
  const expected = normaliseComboColour({ r: FIXTURE_COMBO1[0], g: FIXTURE_COMBO1[1], b: FIXTURE_COMBO1[2] }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  // 第一局用的是默认皮肤——直接断言等于默认皮肤这个采样点的真实颜色（不写死数值，从
  // `DEFAULT_COMBO_COLOURS[0]` 与 Argon 内填充系数算出来），比"不等于夹具色"这种弱断言（空场也能通过）
  // 更精确，也顺带覆盖了"默认皮肤命中圈颜色算错"这类回归。见 `multiplyTint` 头注释。
  // 17b 之后内置外观是 Argon 分层圈：采样点（圆心 +20 px）落在内填充上，颜色 = 强调色 × 1/5（`ArgonMainCirclePiece.cs:140` `Darken(4)` = 各色道 / (1 + 4)）。
  // 此前这里是旧内置圈的 12% 灰内层（`TINT_BASE[5]`）× 连击色 ≈ [28,10,8]，被 17b 的官方外观合理取代；强调色仍从 `DEFAULT_COMBO_COLOURS[0]` 算，不写死数值。
  const argonFillGrey = Math.round(255 / (1 + ARGON_FILL_DARKEN))
  const expectedDefault = multiplyTint(DEFAULT_COMBO_COLOURS[0], { r: argonFillGrey, g: argonFillGrey, b: argonFillGrey })
  expect(
    firstPx[0],
    `第一局应是默认皮肤命中圈颜色 ${JSON.stringify(expectedDefault)}（= DEFAULT_COMBO_COLOURS[0] × 1/(1+Darken(4))，Argon 内填充），实际像素 ${JSON.stringify(firstPx)}`,
  ).toBeGreaterThanOrEqual(expectedDefault.r - 6)
  expect(firstPx[0]).toBeLessThanOrEqual(expectedDefault.r + 6)
  expect(firstPx[1]).toBeGreaterThanOrEqual(expectedDefault.g - 6)
  expect(firstPx[1]).toBeLessThanOrEqual(expectedDefault.g + 6)
  expect(firstPx[2]).toBeGreaterThanOrEqual(expectedDefault.b - 6)
  expect(firstPx[2]).toBeLessThanOrEqual(expectedDefault.b + 6)

  // 打完这一局，从结算页返回选歌页（同一页面会话，不刷新）。
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20000 })
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()

  // `installTrackTimeCapture` 的起播闩锁只记第一次 `AudioBufferSourceNode.start()`（见该文件头
  // 注释「重新武装闩锁」一节的既定修法）——本条用例第二局改用 `seekToTrackTimeForScreenshot()`
  // 之后已经不再读 `__owCurrentTrackTimeMs()`（修复轮 2，见该函数头注释），这次重置不再是这条
  // 用例本身正确性的必要条件；保留是因为其它调用方（本文件其余用例）仍然依赖闩锁只记第一次这条
  // 约定，显式重置是既有的、跨文件一致的卫生习惯，不重置也不会让本用例本身产生错误结果。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())

  // 现在导入夹具皮肤，再打第二局——同一个页面实例，`skinTextureBridge` 的模块级缓存必须失效。
  await importSkinViaSettings(page, buildFixtureOsk())
  await importOszAndStart(page, buildFixtureOsz())

  const secondStageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const secondTransform = createOsuPlayfieldTransform(secondStageBox.width, secondStageBox.height)
  const secondCanvasPos = secondTransform.toCanvas(CIRCLE.x, CIRCLE.y)
  const secondSampleX = secondStageBox.left + secondCanvasPos.x + 20
  const secondSampleY = secondStageBox.top + secondCanvasPos.y

  const secondPng = await seekAndScreenshotBeforeJudged(page, CIRCLE.timeMs - 150, test.info(), { x: secondSampleX - 20, y: secondSampleY })
  const secondDecoded = decodePng(secondPng)
  const secondPx = secondDecoded.getPixel(Math.round(secondSampleX), Math.round(secondSampleY))
  expect(secondPx[0], `第二局（同页面不刷新）应换成夹具皮肤 = ${JSON.stringify(expected)}，实际像素 ${JSON.stringify(secondPx)}——如果这里还是第一局的颜色，说明纹理缓存没有在换皮肤时失效`).toBeGreaterThanOrEqual(expected.r - 6)
  expect(secondPx[0]).toBeLessThanOrEqual(expected.r + 6)
  expect(secondPx[1]).toBeGreaterThanOrEqual(expected.g - 6)
  expect(secondPx[1]).toBeLessThanOrEqual(expected.g + 6)
  expect(secondPx[2]).toBeGreaterThanOrEqual(expected.b - 6)
  expect(secondPx[2]).toBeLessThanOrEqual(expected.b + 6)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// 修复轮 1（核实方推翻「验收 2 零自动化证据」）：谱面自带素材覆盖玩家皮肤 + 关掉「谱面颜色」开关
// 后回到玩家皮肤，两侧都要断言（SHARED-RULES §2.3：本票没有单独 e2e/拔线证据覆盖过这两条）。
test('谱面自带素材覆盖玩家皮肤；关掉「谱面颜色」开关后回到玩家皮肤', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await importSkinViaSettings(page, buildFixtureOsk())
  await importOszAndStart(page, buildFixtureOszWithBeatmapSkin())

  const stageBox1 = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform1 = createOsuPlayfieldTransform(stageBox1.width, stageBox1.height)
  const canvasPos1 = transform1.toCanvas(CIRCLE.x, CIRCLE.y)
  const sampleX1 = stageBox1.left + canvasPos1.x + 20
  const sampleY1 = stageBox1.top + canvasPos1.y

  const png1 = await seekAndScreenshotBeforeJudged(page, CIRCLE_SAFE_SCREENSHOT_TARGET_MS, test.info(), { x: sampleX1 - 20, y: sampleY1 })
  const decoded1 = decodePng(png1)
  const px1 = decoded1.getPixel(Math.round(sampleX1), Math.round(sampleY1))
  const expectedBeatmap = normaliseComboColour({ r: BEATMAP_COMBO1[0], g: BEATMAP_COMBO1[1], b: BEATMAP_COMBO1[2] }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  const expectedPlayer = normaliseComboColour({ r: FIXTURE_COMBO1[0], g: FIXTURE_COMBO1[1], b: FIXTURE_COMBO1[2] }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  expect(px1[0], `谱面颜色开关默认开，命中圈应是谱面自带连击色 ${JSON.stringify(expectedBeatmap)}，实际 ${JSON.stringify(px1)}`).toBeGreaterThanOrEqual(expectedBeatmap.r - 6)
  expect(px1[0]).toBeLessThanOrEqual(expectedBeatmap.r + 6)
  expect(px1[1]).toBeGreaterThanOrEqual(expectedBeatmap.g - 6)
  expect(px1[1]).toBeLessThanOrEqual(expectedBeatmap.g + 6)
  expect(px1[2]).toBeGreaterThanOrEqual(expectedBeatmap.b - 6)
  expect(px1[2]).toBeLessThanOrEqual(expectedBeatmap.b + 6)

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20000 })
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await setBeatmapColoursToggle(page, false)

  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。
  await waitForGameplayPlaying(page)

  const stageBox2 = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform2 = createOsuPlayfieldTransform(stageBox2.width, stageBox2.height)
  const canvasPos2 = transform2.toCanvas(CIRCLE.x, CIRCLE.y)
  const sampleX2 = stageBox2.left + canvasPos2.x + 20
  const sampleY2 = stageBox2.top + canvasPos2.y

  const png2 = await seekAndScreenshotBeforeJudged(page, CIRCLE_SAFE_SCREENSHOT_TARGET_MS, test.info(), { x: sampleX2 - 20, y: sampleY2 })
  const decoded2 = decodePng(png2)
  const px2 = decoded2.getPixel(Math.round(sampleX2), Math.round(sampleY2))
  expect(px2[0], `关掉谱面颜色开关后应回到玩家皮肤连击色 ${JSON.stringify(expectedPlayer)}，实际 ${JSON.stringify(px2)}`).toBeGreaterThanOrEqual(expectedPlayer.r - 6)
  expect(px2[0]).toBeLessThanOrEqual(expectedPlayer.r + 6)
  expect(px2[1]).toBeGreaterThanOrEqual(expectedPlayer.g - 6)
  expect(px2[1]).toBeLessThanOrEqual(expectedPlayer.g + 6)
  expect(px2[2]).toBeGreaterThanOrEqual(expectedPlayer.b - 6)
  expect(px2[2]).toBeLessThanOrEqual(expectedPlayer.b + 6)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------
// DEBTS.md P4：mania 旧版导入皮肤的 layered 采样静音（28 号票修复轮转交本票）——补云端端到端。
// `ManiaLegacySkinTransformer.cs:205`：只有 mania + 旧版皮肤才静音 `IsLayered` 采样，默认皮肤不受
// 影响。用一个 `hitSound=2`（只有 Whistle 位、没有 Normal 位）的物件——`parser.ts` 的
// `buildHitSamples` 会给它隐式追加一条 `isLayered=true` 的 hitnormal，外加一条不受影响的
// whistle。真实按键触发判定（不读 `__owHitSoundLog`，直接数 `AudioBufferSourceNode.start()`），
// 默认皮肤两条都响、导入旧版皮肤后只剩 whistle 那条。
// ---------------------------------------------------------------------

function buildManiaLayeredOsz(): Buffer {
  // 修复轮 2（核实方指出 DEBTS.md P4 用例「自始至终一次都没复现出红」不能算已验收——这条用例的
  // 单个 `waitUntilTrackTimeReal` 调用点与 32b P1/24b MU/24bc 节拍器同一个 H1 起播竞态成因，只是
  // 尚未被真实复现过。当时物件从 1000ms 推到 4000ms，给「clock.play() 之后到渲染主循环第一帧真正
  // 跑起来」这段空档（round1 现场复现量级为个位数秒）4 倍安全边际，与 24bc 号票同一份修法同一个
  // 理由（见 `24bc-muted-hitsound-orphan-up.spec.ts` 「组件提前卸载」一节头注释）。
  //
  // leader 收尾轮（02b，2026-09-23）：这段空档已经被 `waitForGameplayPlaying()` 并入
  // `waitForNextRenderFrame()` 结构性关闭，物件时间/音轨时长撤回原值。异构并发验证：见
  // `.tmp/fix3-02b-runs/step2-*.log`。
  const noteTimeMs = 1000
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:39b Mania Layered
TitleUnicode:39b Mania Layered
Artist:39b
ArtistUnicode:39b
Creator:39b
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-3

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
64,192,${noteTimeMs},1,2,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-mania-layered.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 官方/本仓内置音色时长指纹（`src/skin/audio/hitSounds.ts` `hitSoundSpec`）：`hitnormal` 65ms、
 *  `hitwhistle` 140ms——两者时长不同，按时长指纹分别数，不受"这个窗口里到底触发了几条声音"这种
 *  容易被其它一次性音效（按键反馈等）污染的总数影响。**导入旧版皮肤后如果 `isLayered` 静音失效**，
 *  hitnormal 会改用夹具皮肤的 `normal-hitnormal.wav`（333ms，`FIXTURE_SAMPLE_DURATION_MS`）而不是
 *  内置 65ms 那条——所以"hitnormal 是否响过"要同时认这两种时长中的任意一种。 */
const DEFAULT_HITNORMAL_DURATION_SEC = 0.065
const DEFAULT_HITWHISTLE_DURATION_SEC = 0.14
const FIXTURE_HITNORMAL_DURATION_SEC = FIXTURE_SAMPLE_DURATION_MS / 1000

async function playManiaLayeredNoteAndCheckSamples(page: Page): Promise<{ hitNormalPlayed: boolean; whistlePlayed: boolean }> {
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-mania-layered.osz', mimeType: 'application/octet-stream', buffer: buildManiaLayeredOsz() })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  // 02b 号票：地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。这条正是
  // DEBTS.md P4（本文件下方「mania 旧版导入皮肤静音 layered 采样」用例）历史偶发红的调用点：
  // 装配未完成时 `__owGameplayRuleset()` 可能还读不到真实 ruleset，
  // 下面 `schedule.length` 的前提断言会假红。
  await waitForGameplayPlaying(page)

  // 从判定核心自己读物件时刻与该按哪个键（4K 默认键位 key0='d'）——不在测试里重推转换链，
  // 见 `tests/gameplay-real-input.spec.ts` 同一条方法论注释。
  const schedule = await page.evaluate(() => {
    const ruleset = (window as unknown as { __owGameplayRuleset: () => { columnObjects?: readonly { kind: string; column: number; time?: number }[] } }).__owGameplayRuleset()
    return (ruleset.columnObjects ?? [])
      .filter((o) => o.kind === 'tap')
      .map((o) => ({ timeMs: o.time!, key: ['d', 'f', 'j', 'k'][o.column % 4]! }))
  })
  expect(schedule.length, '前提不成立：mania 夹具谱面没解析出可驱动的物件').toBeGreaterThan(0)

  const beforeCount = await page.evaluate(() => (window as unknown as { __owAudioSourceStarts: unknown[] }).__owAudioSourceStarts.length)
  // 修复轮 2：这个按键必须真的触发打击音播放（`__owAudioSourceStarts` 记录真实
  // `AudioBufferSourceNode.start()`）——不能换成 `seekToTrackTime()`，那条路径会让 seek 的静音期
  // （`SamplePlayer.#suppressed`）盖住紧跟着这次按键产生的判定，要等 seek 之后下一次真正渲染才解除
  // （`gameplaySeek.ts` `performSeek` 步骤 1 注释），而这里没有余量去等那一帧。继续用
  // `waitUntilTrackTimeReal`（真实播放，见 `gameplayReady.ts` 头注释）——不在这单次调用点加跳过守卫
  // （跳过等于放弃这次判定，游戏效果与断言直接失败一样，没有保护意义）。
  // leader 终态修复轮（02b-c2，2026-09-23）：上一句原来写「overshoot 风险已经靠 buildManiaLayeredOsz
  // 把物件推到 4000ms 缓解」——这是陈旧注释，`buildManiaLayeredOsz` 的 `noteTimeMs` 早已撤回原值
  // `1000`（见该函数头「leader 收尾轮」一段），`waitForGameplayPlaying()` 并入
  // `waitForNextRenderFrame()` 之后起播竞态本身已结构性关闭，物件时间不需要也没有继续推大。
  await waitUntilTrackTimeReal(page, schedule[0]!.timeMs - 60)
  await page.keyboard.press(schedule[0]!.key)
  await page.waitForTimeout(400)
  return page.evaluate(
    ({ from, hitNormalSecA, hitNormalSecB, whistleSec }) => {
      const starts = (window as unknown as { __owAudioSourceStarts: { duration: number; loop: boolean }[] }).__owAudioSourceStarts.slice(from)
      const hitNormalPlayed = starts.some((s) => !s.loop && (Math.abs(s.duration - hitNormalSecA) < 0.01 || Math.abs(s.duration - hitNormalSecB) < 0.01))
      const whistlePlayed = starts.some((s) => !s.loop && Math.abs(s.duration - whistleSec) < 0.01)
      return { hitNormalPlayed, whistlePlayed }
    },
    { from: beforeCount, hitNormalSecA: DEFAULT_HITNORMAL_DURATION_SEC, hitNormalSecB: FIXTURE_HITNORMAL_DURATION_SEC, whistleSec: DEFAULT_HITWHISTLE_DURATION_SEC },
  )
}

test('DEBTS.md P4：mania 旧版导入皮肤静音 layered 采样，默认皮肤不受影响', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installAudioSourceStartCapture(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 第一局：默认皮肤——hitSound=2 的物件应该同时响 hitnormal（隐式追加、isLayered=true）与 whistle。
  const defaultSkinResult = await playManiaLayeredNoteAndCheckSamples(page)
  expect(defaultSkinResult.hitNormalPlayed, `默认皮肤下 hitSound=2 的物件应该响一条 hitnormal 一次性音源，实际没有捕获到`).toBe(true)
  expect(defaultSkinResult.whistlePlayed, `默认皮肤下 hitSound=2 的物件应该响一条 whistle 一次性音源，实际没有捕获到`).toBe(true)

  // 打完这局，等结算页出现再返回选歌页（同一页面会话，不刷新）。
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20000 })
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())

  // 导入夹具旧版皮肤，再打一局同一份谱面——layered 的 hitnormal（无论走内置 65ms 音色还是夹具
  // 皮肤自己的 333ms 采样）应该被静音，whistle 不受影响、照常响。
  await importSkinViaSettings(page, buildFixtureOsk())
  const importedSkinResult = await playManiaLayeredNoteAndCheckSamples(page)
  expect(importedSkinResult.hitNormalPlayed, `导入旧版皮肤后 hitSound=2 的物件的 layered hitnormal 应该被静音，实际仍然响了`).toBe(false)
  expect(importedSkinResult.whistlePlayed, `导入旧版皮肤后 whistle 不该受影响，应该仍然响，实际没有捕获到`).toBe(true)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
