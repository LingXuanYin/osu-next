// 19b 号票：catch 冲刺/hyperdash 残影——端到端夹具工具。PNG 手写编解码器部分与
// `tests/helpers/skin39c-catch.ts`/`tests/39b-imported-skin-gameplay.spec.ts` 同一套手写实现，
// 本仓已确立的惯例是各票各自复制一份（文件所有权隔离，避免并发写冲突），不 import 那些文件。

import { deflateSync } from 'node:zlib'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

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

export function buildSolidColorPng(w: number, h: number, rgba: [number, number, number, number]): Buffer {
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

export function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}

/** dashing 残影专用夹具：CS4、单个 fruit 放在很晚的时刻（9000ms），保证前 ~2 秒的移动测试
 *  期间游戏仍在 playing 态、不会被判定打断，也不会触发 hyperdash（只有一个 palpable 物件，
 *  `computeHyperDashTargets` 的循环 0 次迭代，`hyperDashTarget` 恒为 null）。 */
export function buildFixtureCatch19bDashOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:19b Catch Dash Fixture
TitleUnicode:19b Catch Dash Fixture
Artist:19b
ArtistUnicode:19b
Creator:19b
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-19001

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,9000,5,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 10000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-catch19b-dash.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** hyperdash 触发夹具：CS4、两个 fruit——fruit1 恰好在接盘默认位置（x=256，playfield 正中，
 *  接盘初始 `catcherX` 就是这里，不需要任何按键就会在 `judge()` 里被判定为接住）、fruit2 在
 *  150ms 之后、x=505（与 fruit1 相距 249px）。距离/时间代入官方 `computeHyperDashTargets`
 *  公式（`convert.ts` 已实现，逐字对照 `CatchBeatmapProcessor.initialiseHyperDash`）：
 *  `timeToNext*BASE_DASH_SPEED(1.0) - distanceToNext ≈ 145.8 - (249-halfCatcherWidth) `——
 *  CS4 下 `halfCatcherWidth` 远小于 100px，这个值明显为负，`hyperDashTarget` 必然被赋给 fruit1，
 *  接住 fruit1 的那一刻 `CatchRuleset.judge()` 会自动把 `isHyperDashing` 置真（不需要任何移动
 *  按键——`hyperDashModifier`/`Direction`/`TargetPosition` 是判定驱动的离散状态，玩家不动的话
 *  接盘会一直停在 hyperdash 态，直到真的移动跨过目标位置才会用越界吸附退出，见
 *  `CatchRuleset.moveCatcher` 头注释）。
 *
 *  55 号票（a）：fruit2 之后很久（5000，音频 6000 ms 之内）、**同一 x（505）** 再放一个物件。原先 fruit2 是最后一个物件，它一判完 `isComplete()` 就为真、游玩屏进入
 *  `resultsPending`；测试的 Escape 要经过协议往返，远端负载下晚到 fruit2 之后，就被当成退出（D102 第一种模式），页面离开游玩屏。有了这个物件，晚到的 Escape 照常暂停，
 *  暂停落在哪、是不是在 (fruit1, fruit2) 之间，由暂停之后读到的谱面时刻判（19b 的 `checkHyperTrailColours`）。
 *  不改 fruit1 → fruit2 的 `hyperDashTarget`：`computeHyperDashTargets` 的第 i 项只看 i 与 i+1（`convert.ts`），fruit1 的那一项没变；fruit2 → 新物件 x 相同、
 *  距离 0、时间 1850 ms，`distanceToHyper > 0`，fruit2 不挂目标。 */
export function buildFixtureCatch19bHyperOsz(beatmapSetId: number): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:19b Catch Hyper Fixture
TitleUnicode:19b Catch Hyper Fixture
Artist:19b
ArtistUnicode:19b
Creator:19b
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,3000,5,0,0:0:0:0:
505,192,3150,5,0,0:0:0:0:
505,192,5000,5,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-catch19b-hyper.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 19b 修复轮 3：`buildFixtureCatch19bHyperOsz` 加一个预热果实（t=1500,x=256，接盘默认位置，
 *  自动接住，与 fruit1/fruit2 同一位置不产生 hyperDashTarget——`computeHyperDashTargets` 只在
 *  两个连续 palpable 物件之间算，预热果实到 fruit1 的距离是 0，恒不触发）。核实报告第 8 节记录
 *  的"接住第一个果实后约 115-120ms 的 rAF 停顿"（与 19b 残影渲染无关的既有缺陷，NOTRAIL 对照
 *  实验证实过）只在**第一次**接果实时出现——用这个预热果实把停顿提前消耗掉，后面真正触发
 *  hyperdash 的那次接果实（fruit1@3000）就不会再撞上它，暂停窗口不再因为这个停顿而脆弱。
 *
 *  19b 修复轮 3 四次订正：fruit2 定在 3180（只有 hyperdashing 精确 α 测试用这个夹具，已 grep
 *  确认）。中间试过挪到 3200 想给暂停窗口（目标 3150）多留点到判定点的余量——**这版云端实测
 *  `hyperdashingEntries.length===0`，`convert.ts` 的 `computeHyperDashTargets`（不是
 *  `CatchRuleset.ts` 那条运行时 `velocity` 公式）才是"要不要给 fruit1 挂 `hyperDashTarget`"的
 *  真正判据：`timeToNext=200-Math.fround(1000/60/4)≈195.83`、`distanceToNext=249-
 *  catcherPlateHalfWidth(4)≈249-60.85≈188.15`、`distanceToHyper=timeToNext-distanceToNext
 *  ≈7.68>0`——不满足 `<0`，`hyperDashTarget` 恒为 `null`，fruit1 根本不会触发 hyperdash，
 *  更谈不上生成 hyperdashing 残影。反推临界点 `fruit2.time<3000+188.15+4.17≈3192.3`，3200 正好
 *  越过这条线，3180 时 `distanceToHyper≈175.83-188.15≈-12.32<0`，留了约 12ms 判定触发余量——
 *  两次云端实测（`checked=6 worst≈0.0026`）都在这个值上干净复现，说明 22-30ms 的"暂停 vs 判定"
 *  余量本身没有引发过结算页问题（advisor 那条"与 r3a 同量级"的担心是理论上的风险提示，不是这版
 *  配置的已知故障），继续往后挪只会撞上真正会炸的那条线（触发阈值），不做了。 */
export function buildFixtureCatch19bHyperWarmupOsz(beatmapSetId: number): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:19b Catch Hyper Warmup Fixture
TitleUnicode:19b Catch Hyper Warmup Fixture
Artist:19b
ArtistUnicode:19b
Creator:19b
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,1500,5,0,0:0:0:0:
256,192,3000,5,0,0:0:0:0:
505,192,3180,5,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-catch19b-hyper-warmup.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 皮肤夹具：只声明 `[CatchTheBeat]` 颜色，不提供任何贴图（渲染器在没有贴图时会自动回落到
 *  `Graphics` 矩形绘制路径，颜色断言不受影响——见 `CatchPlayfieldRenderer.ts` 的
 *  `updateTrailVisual`/`renderCatcher` 的 `else` 分支）。两个颜色刻意用纯通道色（红/蓝），
 *  叠加渲染时互不干扰，方便像素断言分别验证。 */
export function buildFixtureCatch19bHyperOsk(): Buffer {
  const skinIni = '[General]\nName: 19b Catch Hyper Skin Fixture\nAuthor: 19b\n\n[CatchTheBeat]\nHyperDash: 255,0,0\nHyperDashAfterImage: 0,0,255\n'
  return Buffer.from(zipSync({ 'skin.ini': new TextEncoder().encode(skinIni) }))
}

/** 19b 修复轮 2：窄贴图左右异色接盘——16x32，左 8px 纯红、右 8px 纯蓝，均不透明。用于像素级
 *  逐条量 α（暂停帧读 `__owCatchTrails()` 精确 elapsed，预测 `0.4*(1-e/800)^5`，采样点各自独立，
 *  贴图窄到相邻残影不会重叠——`CATCHER_NATIVE_SCALE*catcherScale(4)*transform.scale` 换算下
 *  显示宽度只有约 9.6 画布 px，远小于残影间距）与朝向冻结守护（`entry.direction=-1` 的条目左右
 *  两色应该互换，见 `updateTrailVisual` 对 `sprite.scale.x` 乘 `entry.direction` 的镜像）。 */
export function buildFixtureCatch19bNarrowCatcherOsk(): Buffer {
  const skinIni = '[General]\nName: 19b Narrow Catcher Fixture\nAuthor: 19b\n'
  const width = 16
  const height = 32
  const halfW = width / 2
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(width, 0)
  ihdrData.writeUInt32BE(height, 4)
  ihdrData[8] = 8
  ihdrData[9] = 6
  ihdrData[10] = 0
  ihdrData[11] = 0
  ihdrData[12] = 0
  const ihdr = chunk('IHDR', ihdrData)
  const rows: Buffer[] = []
  for (let y = 0; y < height; y++) {
    const rowBytes: number[] = [0]
    for (let x = 0; x < width; x++) {
      const rgb: [number, number, number] = x < halfW ? [255, 0, 0] : [0, 0, 255]
      rowBytes.push(rgb[0], rgb[1], rgb[2], 255)
    }
    rows.push(Buffer.from(rowBytes))
  }
  const raw = Buffer.concat(rows)
  const idat = chunk('IDAT', deflateSync(raw))
  const iend = chunk('IEND', Buffer.alloc(0))
  const png = Buffer.concat([sig, ihdr, idat, iend])
  return Buffer.from(zipSync({ 'skin.ini': new TextEncoder().encode(skinIni), 'fruit-catcher-idle.png': png }))
}

/** 19b 修复轮 2：单一果实夹具，x=256（接盘默认位置），time=3000ms——D19 层序测试用：暂停在判定
 *  前一刻（2999ms），果实视觉位置几乎精确落在接盘所在的判定线上（`fallPositionY` 在这一刻的进度
 *  已经是 (3000-1)/600≈0.9983），制造真实的果实/接盘重叠像素，且果实此刻仍未判定
 *  （`judged=false`），走的是"下落中"渲染路径，不受 `FADE_OUT_MS` 影响。 */
export function buildFixtureCatch19bSingleFruitOsz(beatmapSetId: number): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:19b Catch Single Fruit Fixture
TitleUnicode:19b Catch Single Fruit Fixture
Artist:19b
ArtistUnicode:19b
Creator:19b
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,3000,5,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-catch19b-single.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 19b 修复轮 2：D19 层序测试用皮肤——只声明一个明显区别于接盘默认白色的连击色（纯绿），不提供
 *  任何贴图（果实走 `Graphics` 回落圆形，颜色=连击色；接盘走 `Graphics` 回落矩形，无 hyperdash
 *  时恒白）。两者叠在同一像素时，谁在上谁的颜色就该赢——这条判据比对颜色比对形状更抗
 *  anti-aliasing 边缘噪声。 */
export function buildFixtureCatch19bGreenComboOsk(): Buffer {
  const skinIni = '[General]\nName: 19b Green Combo Fixture\nAuthor: 19b\n\n[Colours]\nCombo1: 0,255,0\n'
  return Buffer.from(zipSync({ 'skin.ini': new TextEncoder().encode(skinIni) }))
}

/** 19b 收尾轮：`buildFixtureCatch19bHyperOsz` 同款 fruit1（x=256,t=3000，自动接住触发 hyperdash，
 *  接盘全程不移动、afterimage 原地留在 x=256）+ fruit2（x=505,t=3150，只用来满足
 *  `computeHyperDashTargets` 的"需要下一个物件才能算距离/时间"，接不接住不影响本场景）+ 一个
 *  9000ms 的垫场物件——19b 修复轮 2 round5 视觉验证踩过的坑：`buildFixtureCatch19bHyperOsz` 只有
 *  2 个物件，fruit2 判定后 `isComplete()` 立刻变真、游戏跳向结算页，`trackTimeMs` 停止前进，
 *  测不到 afterimage 缩放到一半的中间态；这里补的垫场物件与 `buildFixtureCatch19bDashOsz`
 *  同一手法，撑住"未完成"状态足够久（覆盖率加权高度测试要等到约 spawnTime+933ms）。 */
export function buildFixtureCatch19bAfterImageHeightOsz(beatmapSetId: number): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:19b Catch AfterImage Height Fixture
TitleUnicode:19b Catch AfterImage Height Fixture
Artist:19b
ArtistUnicode:19b
Creator:19b
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,3000,5,0,0:0:0:0:
505,192,3150,5,0,0:0:0:0:
256,192,9000,5,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 10000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-catch19b-afterimage-height.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 19b 收尾轮：均匀灰接盘贴图——16x32，全图纯 `(128,128,128)` 不透明。核实报告指出
 *  `buildFixtureCatch19bNarrowCatcherOsk` 的左红右蓝两色**都不含绿色分量**（`(255,0,0)`/
 *  `(0,0,255)`），乘任何 tint 时 `原色G(=0)×tintG/255` 恒为 0——tint 从红 `(255,0,0)` 错改成黄
 *  `(255,255,0)` 时两半渲染结果完全不变（红半仍是 `(255,0,0)`，蓝半仍是 `(0,0,0)`），红/蓝两半
 *  的像素断言天生测不出 tint 的绿色分量被改错，不是"漏加了一条断言"能补上的，是这份贴图本身对
 *  tint 的绿色分量瞎——换成灰色贴图：原色三通道相等（`128,128,128`），乘任何 tint 时
 *  `128×tintG/255` 会跟着 `tintR`/`tintB` 一起按同一条 α 曲线显现，红/黄/白/黑等 tint 互相都能
 *  分辨。用于 hyperdashing 残影颜色精确测——不需要左右两色区分朝向（hyperdashing 测试不验证
 *  朝向镜像，那是 dashing 两条测试的职责，继续用左右异色贴图）。 */
export function buildFixtureCatch19bGrayCatcherOsk(): Buffer {
  const skinIni = '[General]\nName: 19b Gray Catcher Fixture\nAuthor: 19b\n'
  const width = 16
  const height = 32
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(width, 0)
  ihdrData.writeUInt32BE(height, 4)
  ihdrData[8] = 8
  ihdrData[9] = 6
  ihdrData[10] = 0
  ihdrData[11] = 0
  ihdrData[12] = 0
  const ihdr = chunk('IHDR', ihdrData)
  const rows: Buffer[] = []
  for (let y = 0; y < height; y++) {
    const rowBytes: number[] = [0]
    for (let x = 0; x < width; x++) {
      rowBytes.push(128, 128, 128, 255)
    }
    rows.push(Buffer.from(rowBytes))
  }
  const raw = Buffer.concat(rows)
  const idat = chunk('IDAT', deflateSync(raw))
  const iend = chunk('IEND', Buffer.alloc(0))
  const png = Buffer.concat([sig, ihdr, idat, iend])
  return Buffer.from(zipSync({ 'skin.ini': new TextEncoder().encode(skinIni), 'fruit-catcher-idle.png': png }))
}
