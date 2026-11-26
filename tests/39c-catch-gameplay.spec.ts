// 39c-catch 号票：catch 模式对导入皮肤零响应——见
// `.scratch/rebuild/issues/39c-skin-reaches-everywhere.md` 第二节。
//
// 现状复核（票面「现状」逐条对着当前工作树的结果，写进报告）：
//   - 改动前：`src/modes/` 下只有 osu/mania/taiko 三个 `skinTextureBridge.ts`，catch 没有——**仍成立**
//     （`git show HEAD:...` 确认，改动前状态）。
//   - `CatchPlayfieldRenderer.ts` 的 `comboColourTint` 是硬编码四色表——**仍成立**（改动前）。
//
// 夹具策略（自绘/自合成，不含任何真实社区皮肤/谱面/音乐，逐字复用 39b 已验证过的 PNG 编解码器，
// 复制进 `tests/helpers/skin39c-catch.ts` 而不是 import 39b 的 spec 文件——见票面「红线」一节）：
//   - `.osk`：`skin.ini` 只声明一个不等于内置默认调色板任何色号的 `Combo1`；`fruit-pear.png`/
//     `fruit-bananas.png`/`fruit-drop.png`/`fruit-catcher-idle.png` 全部是不透明纯白正方形——渲染后
//     的像素只等于"贴图(白) × 连击色 tint"，纹理身份与连击色两件事一次断言同时覆盖（与 39b 命中圈
//     的手法相同）。
//   - `.osz`：`Mode:2`（catch），单个 fruit（`[HitObjects]` 圆形物件，`CatchRuleset` 把 circle 转
//     成 `kind:'fruit'`，见 `convert.ts:308` `convertCircle`），`comboColourIndex` 恒为 0（首个物件
//     强制新 combo，`convert.ts:493-494`），落点用固定 x=256（playfield 正中）避免接盘/其它逻辑
//     干扰采样点。
//
// 断言纪律（CLAUDE.md 硬规则）：贴图/连击色断言走 `page.screenshot()` 真实解码像素，不读 DOM/CSS；
// 落点坐标不在测试里重新拼一遍下落公式，直接从 `CatchPlayfieldRenderer.ts` 导出的
// `computeTransform`/`toCanvas`/`fallPositionY`（本票新增的导出，三者与渲染器内部用的是同一份代码，
// 不会和真实渲染路径产生"测试自己算错"的分歧）。19h：`fallPositionY` 现在要第三参 `CatchFallModel`（下落时长按 AR，无默认值），本文件夹具全是 AR 9。
//
// **修复轮 2 追加**：上面两条既有测试的夹具/描述保持原样不动（只有一个 `fruit-pear` 贴图，够用就
// 不加范围）；leader 裁定第 1/2/3 条与核实报告第 1 轮复核第 3/4 条要求的四果实循环/接盘尺寸锚点/
// hyperdash 配色三项新证据，走下面单独的 `buildFixtureCatchOskMega`/`buildFixtureCatchOszMega`
// 夹具与第三个 `test()`，避免为了新增断言改动已经绿了的两条既有用例（"既有 spec 只许收紧、不许
// 放松"，本处属于新增独立用例而非修改既有断言，不需要走 `changedExistingAssertions` 流程）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect, reloadToSongSelect, settleSongSelectEntrance } from './helpers/navigation'
import { difficultyRow, selectDifficulty } from './helpers/songSelect43o'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import { hidePauseMenuForPixels } from './helpers/pauseMenu'
import { buildSolidColorPng, buildQuadrantPatternPng, buildFramedSquarePng, buildLeftRightSplitPng, decodePng, dataUriToBytes, waitForStartClickable } from './helpers/skin39c-catch'
import { computeTransform, toCanvas, fallPositionY, kindRadius, texturedKindSize, CATCHER_LINE_Y, SPAWN_Y } from '../src/modes/catch/CatchPlayfieldRenderer.ts'
import { catchFallModel } from '../src/modes/catch/catchFall.ts'
import { catcherScale, CATCHER_NATIVE_SCALE, csScaleNoFudge } from '../src/modes/catch/geometry.ts'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { normaliseComboColour } from '../src/skin/import/hspaColour.ts'
import { DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT } from '../src/skin/import/ComposedSkin.ts'
import { importSkinViaSettings, waitSkinSelectionPersisted } from './helpers/skinImport'

// ---------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------

/** 内置默认调色板与谱面默认都不会撞到的一个色号——`skin.ini` 声明的 `Combo1`（与 39b 同一手法，
 *  这里换一个数值只是避免与 39b 的夹具在阅读报告时混淆，不是必须不同）。 */
const FIXTURE_COMBO1: [number, number, number] = [20, 170, 210]

function buildFixtureCatchOsk(): Buffer {
  const skinIni = `[General]\nName: 39c Catch Fixture Skin\nAuthor: 39c-catch\n\n[Colours]\nCombo1: ${FIXTURE_COMBO1.join(',')}\n`
  // 39c 修复轮 4：果实类贴图不再拉伸进 kindRadius 算出的固定盒子（改按贴图自己的原始显示尺寸画，
  // 见 `texturedKindSize`）——8×8 的旧夹具经 CS4 缩放后只剩几个 osu!px，下面 `sampleFruitPixel`
  // 的形状判据（0.8×半径偏移处采样）会完全采到贴图外面。换成 128×128（= 2×OBJECT_RADIUS，代入
  // `texturedKindSize` 算出的半宽在 CS4 下恰好等于 `kindRadius('fruit',4)`，几何判据不用改）。
  // 接盘走不同的渲染路径（`renderCatcher`，不经过 `texturedKindSize`），不受这条修复影响，保持
  // 原尺寸不动，避免顺带牵动这条测试没有断言覆盖的接盘渲染尺寸。
  const fruitTexture = buildSolidColorPng(128, 128, [255, 255, 255, 255])
  const catcherTexture = buildSolidColorPng(8, 8, [255, 255, 255, 255])
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'fruit-pear.png': fruitTexture,
    'fruit-bananas.png': fruitTexture,
    'fruit-drop.png': fruitTexture,
    'fruit-catcher-idle.png': catcherTexture,
  }
  return Buffer.from(zipSync(files))
}

/** catch 物件时刻——下落时长按 AR 取（19h：本文件夹具全是 AR 9，`FALL_AR9` 即 T = P = 600，物件时刻都远大于 L，没有「开头不足」的情况），落点 x 固定在 playfield 正中（256），避免
 *  接盘自动追踪逻辑或边界裁剪影响采样点计算。 */
// catch 没有命中窗（`hasHitWindows` 恒 false，见 `CatchRuleset.ts` 头注释）——物件在
// `trackTimeMs >= time` 那一刻就被判定，不像 osu 的圆圈还有 OD 决定的额外容忍窗口。物件时刻必须
// 留出足够真实墙钟余量，覆盖 `importOszAndStart`（`setInputFiles`/点击/`waitForGameplayPlaying`
// 两轮 `requestAnimationFrame`）在云端并发 GPU 争用下的真实耗时，否则还没来得及第一次
// `seekToTrackTime()` 物件就已经在自然播放中被判定过去了。
const FRUIT = { x: 256, timeMs: 8000 }

/** 19h：本文件五份夹具的 `ApproachRate:9`（见各 `osuText` 的 [Difficulty]）对应的下落模型；`fallPositionY` 的第三参必填（无默认值）。
 *  这里 import 产品的 `catchFallModel` 是刻意的：本文件的纪律是「落点坐标不重新拼一遍下落公式」（见头注释），预测下落的独立公式在 `19h-catch-fall-time.spec.ts`。 */
const FALL_AR9 = catchFallModel(9)

function buildFixtureCatchOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:39c Catch Fixture
TitleUnicode:39c Catch Fixture
Artist:39c
ArtistUnicode:39c
Creator:39c
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-4

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${FRUIT.x},192,${FRUIT.timeMs},5,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 9000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-catch.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

// ---------------------------------------------------------------------
// 修复轮 2 新增夹具：四果实形状 + 接盘尺寸/锚点 + hyperdash 配色，一次导入覆盖三项裁定
// （leader 裁定第 1/2/3 条 + 核实报告第 1 轮复核第 3/4 条），减少云端往返次数。
// ---------------------------------------------------------------------

/** hyperdash 两色——都不等于 `FIXTURE_COMBO1`、默认白、官方默认红（0xff0000），保证"确实读到了
 *  皮肤配置"而不是"恰好撞上某个回落色"。
 *
 *  39c 修复轮 7h→7i 演进（核实方 `.tmp/19b-verify-r1.md` 第 2 节与 `.tmp/39cc-verify-r9.md` 第 1
 *  节先后指出两版缺陷；官方出处 `CatcherArea.cs:108-117`（残影生成不看是否移动）、
 *  `CatcherTrailDisplay.cs:89-90`（afterimage 无独立配置时回落到 hyperdashing 残影同一份颜色）
 *  ——本仓对应实现在 `CatchPlayfieldRenderer.ts` 的 `resolveHyperDashColours()`/
 *  `resolveHyperDashAfterImageColour()`——前者 HEAD 已有，后者是 19b 未提交树里新增、HEAD 尚无，这里不引用具体
 *  行号，只引用官方源码行号）：
 *
 *  - 7h 曾把值改成 `[255,140,0]→[0,180,0]`，只靠 R 通道（皮肤色里唯一的 0，残影同色、加法贡献恒
 *    `alpha×0=0`）区分"读到皮肤配置"与"默认红回落"。第 9 轮核实方证伪：mega 用例第 4 节的采样点探针
 *    （`screenshotWithCatcherPresent(...,250)`）确认到的其实是**正在淡出的 idx4 果实**（107px
 *    包围盒），从没真正确认过接盘在场——`R<30` 在接盘黑、接盘没画、贴图路径没画、`M-rbswap`（R/B
 *    对调，旧值 R=B=0 天生分不出）时**全部** silently pass，是实打实的判别力倒退，不是"换了个
 *    同等强度的通道"。
 *  - 7i 改成 `[0,180,255]`：三个通道两两不等，且 R、B 各自免疫（原理不同）：R=0，残影同色，加法
 *    贡献恒 0，与默认红回落 R=255 天差地别；B=255，已经是 8-bit 顶格，残影只能叠加不能倒扣，加法
 *    结果会被裁到 255（这一份贡献不会把"没做对"的低 B 值垫上去）。G=180 保持"会被抬高"的中间值，
 *    只能断言下限，且下限必须按残影模型手算（见 mega 用例第 4 节与 `chainChannelAt` 调用点的算式
 *    注释，不在这里重复）。三色两两不等 ⇒ 任意一对通道互换（`M-gbswap`/`M-rbswap`）都会破坏至少
 *    一侧的判据，堵上第 9 轮核实方指出的"R=B=0 换序测不出"这个盲区。
 *  - `buildFixtureCatchOskMega`/`buildFixtureCatchOskHyperChain` 都额外配置了
 *    `HyperDashAfterImage: 0,0,0`（见各自头注释）——afterimage 的加法贡献永远是 0，采样点的残影
 *    污染只需要核算"一条 hyperdashing 残影 `×0.4`"这一项，不需要再叠一条 afterimage。 */
const HYPER_CATCHER_RGB: [number, number, number] = [0, 180, 255]
const HYPER_FRUIT_RGB: [number, number, number] = [120, 0, 200]

/** 四果实指纹——`[左上,右上,左下,右下]`，左上恒不透明（用来在渲染后可靠定位包围盒顶部），
 *  其余三象限各自独立当"这是哪个果实"的判据。见 `sampleQuadrantFingerprint`。 */
const FRUIT_PATTERNS: Record<'pear' | 'grapes' | 'apple' | 'orange', readonly [boolean, boolean, boolean, boolean]> = {
  pear: [true, true, true, true],
  grapes: [true, false, true, true],
  apple: [true, true, false, true],
  orange: [true, true, true, false],
}

/** 接盘原生贴图尺寸——非正方形（2:1），且明显偏离"拉伸到判定盘宽"这条旧缺陷会给出的尺寸
 *  （CS4 下判定盘宽约 200 画布像素级别，这份贴图按正确公式换算约 40 画布像素级别，见 spec 里的
 *  `expectedCatcherSize`），保证两种算法在这张贴图上给出可轻松区分的结果。 */
const CATCHER_NATIVE_W = 64
const CATCHER_NATIVE_H = 32

function buildFixtureCatchOskMega(): Buffer {
  const skinIni = [
    '[General]',
    'Name: 39c Catch Mega Fixture',
    'Author: 39c-catch',
    '',
    '[Colours]',
    `Combo1: ${FIXTURE_COMBO1.join(',')}`,
    '',
    '[CatchTheBeat]',
    `HyperDash: ${HYPER_CATCHER_RGB.join(',')}`,
    `HyperDashFruit: ${HYPER_FRUIT_RGB.join(',')}`,
    // 39c 修复轮 7i（leader 裁定，依据核实方 `.tmp/39cc-verify-r9.md` 第 2 节）：官方
    // `CatcherTrailDisplay.cs:90`，afterimage 没有独立配置时才回落到 hyperdashing 残影同一份颜色
    // （`HyperDash`）——这里显式配成纯黑，把 afterimage 单条残影对任何通道的加法贡献压成
    // `alpha×0=0`，采样点只需要核算"1 条 hyperdashing 残影"这一项，不用把 afterimage 也算进去。
    // 已接通：`legacySkinDecoder.ts:263`、`LegacySkinLayer.ts:50`（19b 未提交树里验证过，HEAD 尚无
    // 消费者，但解析链路已经在，这里加这行配置本身不依赖 19b 的渲染代码是否已合入）。
    'HyperDashAfterImage: 0,0,0',
    '',
  ].join('\n')
  const white: [number, number, number] = [255, 255, 255]
  // 39c 修复轮 4：同 `buildFixtureCatchOsk` 头注释——16×16 经新的 `texturedKindSize` 换算后太小，
  // 换成 128×128（= 2×OBJECT_RADIUS，与 `kindRadius('fruit',4)` 换算后的半宽恰好相等）。接盘纹理
  // （`CATCHER_NATIVE_W/H`=64×32）不受影响，保持不动。
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'fruit-pear.png': buildQuadrantPatternPng(128, 128, white, FRUIT_PATTERNS.pear),
    'fruit-grapes.png': buildQuadrantPatternPng(128, 128, white, FRUIT_PATTERNS.grapes),
    'fruit-apple.png': buildQuadrantPatternPng(128, 128, white, FRUIT_PATTERNS.apple),
    'fruit-orange.png': buildQuadrantPatternPng(128, 128, white, FRUIT_PATTERNS.orange),
    'fruit-catcher-idle.png': buildSolidColorPng(CATCHER_NATIVE_W, CATCHER_NATIVE_H, [255, 255, 255, 255]),
  }
  return Buffer.from(zipSync(files))
}

/** 六个物件，全部 x=256（playfield 正中，与接盘默认静止位置重合，不需要任何输入即可全部接住）：
 *  idx0-3 各相隔 1000ms（足够让上一个物件判定+淡出，见 `FADE_OUT_MS`=200，不与下一个重叠）分别落在
 *  `FRUIT_PATTERNS` 四个 key 对应的 `indexInBeatmap%4` 位置（0=pear/1=grapes/2=apple/3=orange，
 *  `Fruit.GetVisualRepresentation` 出处见 `CatchPlayfieldRenderer.ts` 类头注释第 1 条）；idx4/idx5
 *  是 hyperdash 触发对——`.tmp/39cc-fix2-widen-window-check.mjs` 已用真实
 *  `convertBeatmapToCatchObjects` 核实过这份精确的时间/坐标组合只在 idx4 上产出 `hyperDashTarget`，
 *  其余全部 null。
 *  **idx4 的 x 是 296，不是 256**：接盘全程停在 playfield 正中（256，没有任何输入），idx4 判定
 *  后的淡出视觉会画在**它自己的** x（`updateVisual` 用 `o.x`，不是接盘的 x）——云端首跑实测
 *  过 x=256 时二者完全重叠，果实的淡出视觉（半径比接盘贴图更大、几乎不透明）会整个盖住接盘，
 *  采到的从来不是接盘颜色。296 仍在可捕获范围内（`catchHalfWidth(4)≈48.7`，距离 256 只有 40），
 *  但换算成画布像素后与接盘的包围盒不再重叠。
 *  **idx4→idx5 的时间差拉到 230ms（`.tmp/39cc-fix2-maxgap-sweep.mjs` 用真实 `convertBeatmapToCatchObjects`
 *  扫过 200/220/230/240/...，230 是触发 `hyperDashTarget` 的最大整数间距，240 起就不再触发——
 *  x=296→x=8 这条几何约束下能拿到的墙钟容错已经吃满，见下方"接盘变色"小节的重试守卫），不是原先的
 *  10ms**：官方 `Catcher.OnNewResult`——本仓镜像在 `CatchRuleset.judge()`——对**每一个**被判定的
 *  fruit/droplet 都会重算 hyperdash 状态（`if (o.kind==='fruit'||o.kind==='droplet')` 分支），
 *  idx5 一旦被判定（不论命中/漏接）就会把 idx4 刚触发的 hyperdash 状态覆盖掉，所以采样窗口的右
 *  边界不是"idx4 判定之后多久"而是"idx5 判定之前还剩多少时间"。10ms 的原始间距在本机
 *  `CatchRuleset.seekTo()` 单元测试里够用（同步调用、零墙钟开销），但云端 Playwright 的
 *  `seek→screenshot` 是真实的 `page.evaluate`/IPC 往返：第二轮云端实测（`.tmp/39cc-fix2-
 *  baseline7.log`）在 `hyperTrigger+5` 采到纯白，第三轮把窗口拉宽到 200ms、采样点选在窗口中点
 *  （`hyperTrigger+100`，`.tmp/39cc-fix2-baseline8.log`）**连续 5 次重试全部越过 idx5**——不是
 *  偶发抖动，是这条云端链路（截图 IPC + PNG 编码 + 回传）本身的稳定开销就明显超过 100ms 量级，
 *  单纯"选窗口中点"反而浪费了一半预算。⇒ 改成把间距推到 230ms（这条几何约束下的上限）、采样点
 *  尽量贴近 idx4 刚判定的时刻（`hyperTrigger+1`），把整条 230ms 预算基本都留给"墙钟开销"，见下方
 *  重试守卫与其诊断日志。 */
const MEGA_TIMES = { pear: 8000, grapes: 9000, apple: 10000, orange: 11000, hyperTrigger: 12000, hyperFarTarget: 12230 }
const HYPER_TRIGGER_X = 296

function buildFixtureCatchOszMega(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:39c Catch Mega Fixture
TitleUnicode:39c Catch Mega Fixture
Artist:39c
ArtistUnicode:39c
Creator:39c
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-5

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,${MEGA_TIMES.pear},5,0,0:0:0:0:
256,192,${MEGA_TIMES.grapes},1,0,0:0:0:0:
256,192,${MEGA_TIMES.apple},1,0,0:0:0:0:
256,192,${MEGA_TIMES.orange},1,0,0:0:0:0:
${HYPER_TRIGGER_X},192,${MEGA_TIMES.hyperTrigger},1,0,0:0:0:0:
8,192,${MEGA_TIMES.hyperFarTarget},1,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 13500, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-catch-mega.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

// ---------------------------------------------------------------------
// 修复轮 3 新增夹具：@2x / Version 门控新旧接盘 / 接盘动画帧 / CS 缩放果实——各自独立皮肤，
// 不并进上面的 mega 夹具：@2x/帧序列/ryuuta 三者任何一个混进 `buildFixtureCatchOskMega` 都会
// 改变它已有断言（section 2 的接盘尺寸/锚点、resolveCatcherVisual 的优先级）读到的贴图，
// 把已经绿的断言带红——新增证据必须是独立用例，不是往老夹具里加东西。
// ---------------------------------------------------------------------

/** 单物件、CS 可配的最小谱面——@2x/Version/动画帧三条新测试共用同一个谱面生成器，只是各自配的
 *  皮肤不同；核实报告第 2 轮复核第 2 条以来的既有纪律（catch 没有命中窗，落点/时刻都要给云端
 *  并发争用留够真实墙钟余量）继续适用。 */
function buildFixtureCatchOszSingle(circleSize: number, beatmapSetId: number, version = 'Fixture'): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:39c Catch Single ${version}
TitleUnicode:39c Catch Single ${version}
Artist:39c
ArtistUnicode:39c
Creator:39c
Version:${version}
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:5
CircleSize:${circleSize}
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,8000,5,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 9000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-catch-single.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** `@2x` 接盘——只提供 `fruit-catcher-idle@2x.png`（128×64，`CATCHER_NATIVE_W/H` 的两倍像素），
 *  不提供普通分辨率版本，逼渲染器一定要走 @2x 分支。官方下它的**显示尺寸**应该与非 @2x 的
 *  64×32 版本完全相同（`ScaleAdjust=2` 把原生像素折半），核实报告第 2 轮复核 P1 探针实测过
 *  "不做这个折算就是两倍大"。 */
function buildFixtureCatchOsk2x(): Buffer {
  const skinIni = `[General]\nName: 39c Catch 2x Fixture\nAuthor: 39c-catch\n\n[Colours]\nCombo1: ${FIXTURE_COMBO1.join(',')}\n`
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'fruit-catcher-idle@2x.png': buildSolidColorPng(CATCHER_NATIVE_W * 2, CATCHER_NATIVE_H * 2, [255, 255, 255, 255]),
  }
  return Buffer.from(zipSync(files))
}

/** 新旧接盘各自的识别图案——用与果实指纹同一套象限编码手法，但画在接盘原生尺寸（64×32）上。
 *  两张图刻意用不同象限组合，保证"渲染出来的是哪一张"可以从像素直接分辨，不依赖颜色（两者都是
 *  白色，只吃各自的连击色 tint，颜色分不出新旧——象限透明度分得出）。 */
const RYUUTA_PATTERN: readonly [boolean, boolean, boolean, boolean] = [true, false, true, true] // 缺右上
const IDLE_PATTERN: readonly [boolean, boolean, boolean, boolean] = [true, true, false, true] // 缺左下

/** `[General] Version` 门控新旧接盘——两张贴图（ryuuta 与 idle）都提供，靠 `version` 参数控制
 *  哪一张应该胜出（官方 `CatchLegacySkinTransformer.cs:112-122`，见 `resolveCatcherVisual` 头
 *  注释）。`version=null` 测"未声明 Version 时默认 1.0"这条官方默认值路径
 *  （`LegacySkinDecoder.cs:69`），不是本仓杜撰的默认。 */
function buildFixtureCatchOskVersion(version: number | null): Buffer {
  const skinIni = [
    '[General]',
    'Name: 39c Catch Version Fixture',
    'Author: 39c-catch',
    ...(version === null ? [] : [`Version: ${version}`]),
    '',
    '[Colours]',
    `Combo1: ${FIXTURE_COMBO1.join(',')}`,
    '',
  ].join('\n')
  const white: [number, number, number] = [255, 255, 255]
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'fruit-ryuuta.png': buildQuadrantPatternPng(CATCHER_NATIVE_W, CATCHER_NATIVE_H, white, RYUUTA_PATTERN),
    'fruit-catcher-idle.png': buildQuadrantPatternPng(CATCHER_NATIVE_W, CATCHER_NATIVE_H, white, IDLE_PATTERN),
  }
  return Buffer.from(zipSync(files))
}

/** 接盘两帧动画——`fruit-catcher-idle-0`/`-1`，不提供不带后缀的静态 `fruit-catcher-idle.png`（逼
 *  渲染器一定要走帧序列分支，不会有"帧序列没读到、悄悄回落静态贴图"这种假阳性）。不声明
 *  `AnimationFramerate` ⇒ 官方 `getFrameLength` 回落 `1000/帧数`=500ms 一帧
 *  （`catcherFrameLengthMs` 头注释）。两帧图案与新旧接盘同一套象限编码手法，互不相同。 */
const FRAME0_PATTERN: readonly [boolean, boolean, boolean, boolean] = [true, false, true, true]
const FRAME1_PATTERN: readonly [boolean, boolean, boolean, boolean] = [true, true, false, true]

function buildFixtureCatchOskFrames(): Buffer {
  const skinIni = `[General]\nName: 39c Catch Frames Fixture\nAuthor: 39c-catch\n\n[Colours]\nCombo1: ${FIXTURE_COMBO1.join(',')}\n`
  const white: [number, number, number] = [255, 255, 255]
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'fruit-catcher-idle-0.png': buildQuadrantPatternPng(CATCHER_NATIVE_W, CATCHER_NATIVE_H, white, FRAME0_PATTERN),
    'fruit-catcher-idle-1.png': buildQuadrantPatternPng(CATCHER_NATIVE_W, CATCHER_NATIVE_H, white, FRAME1_PATTERN),
  }
  return Buffer.from(zipSync(files))
}

/** overlay 叠层——`fruit-pear.png` 纯白底色（吃连击色 tint），`fruit-pear-overlay.png` 是**不透明
 *  饱和绿**（0,255,0）——如果 overlay 被误吃了 tint（`FIXTURE_COMBO1`=teal），乘出来的绿色分量会
 *  从 255 掉到约 170（`255×170/255`），断言按这条区分"渲染了但被 tint 污染"与"渲染且未染色"，
 *  比只判断"绿色分量是否够高"更抗 M1（整个关掉 overlay，回落纯连击色 tint，蓝色分量会明显升高、
 *  绿色分量结构完全不同）的混淆。 */
const OVERLAY_RGB: [number, number, number] = [0, 255, 0]

function buildFixtureCatchOskOverlay(): Buffer {
  const skinIni = `[General]\nName: 39c Catch Overlay Fixture\nAuthor: 39c-catch\n\n[Colours]\nCombo1: ${FIXTURE_COMBO1.join(',')}\n`
  const white: [number, number, number] = [255, 255, 255]
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'fruit-pear.png': buildSolidColorPng(16, 16, [white[0], white[1], white[2], 255]),
    'fruit-pear-overlay.png': buildSolidColorPng(16, 16, [OVERLAY_RGB[0], OVERLAY_RGB[1], OVERLAY_RGB[2], 255]),
  }
  return Buffer.from(zipSync(files))
}

// ---------------------------------------------------------------------
// 驱动辅助
// ---------------------------------------------------------------------

/** 184：逐步计时。每步记 `[标签, 毫秒]`，用例结束时一并写进 annotations（`step-timing`）。 */
type StepTimer = { steps: Array<[string, number]> }
async function timedStep<T>(timer: StepTimer, label: string, fn: () => Promise<T>): Promise<T> {
  const start = Date.now()
  try {
    return await fn()
  } finally {
    timer.steps.push([label, Date.now() - start])
  }
}

/** 184：一次导入多个谱面（`.osz`），等它们都进列表。默认轮播是「集合面板 + 展开的难度面板」（43o），所以数集合面板。 */
async function importOszBatch(page: Page, files: ReadonlyArray<{ name: string; buffer: Buffer }>): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles(files.map((f) => ({ name: f.name, mimeType: 'application/octet-stream', buffer: f.buffer })))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(files.length, { timeout: 20_000 })
}

/** 184：从已导入的列表里挑指定集合的指定难度并开局（选集合 → 等那一行 active → 再点选中的那一行 = 开始，钩子 `start-difficulty`），等到游玩可暂停。
 *  与 `importOszAndStart` 同一条约定：每局开始前重置主音轨捕获（见那里的注释）。难度名要在列表里唯一。 */
async function startImportedDifficulty(page: Page, ref: { set: string; version: string }): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await selectDifficulty(page, ref)
  await difficultyRow(page, ref.version).getByTestId('start-difficulty').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

/** 184：暂停菜单「退出」回选歌页（选歌页留在屏幕栈里，129），不整页刷新。调用前游戏必须已暂停（`pauseGameplay`）。 */
async function quitToSongSelect(page: Page): Promise<void> {
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).not.toHaveAttribute('data-suspended', 'true')
  await settleSongSelectEntrance(page)
}

async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39c-catch.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await waitForStartClickable(page, startButton) // 43k/D77 → 43g：只等「开始」可见（43g 起选中行居中，不再被导入通知盖住），见该函数头注释
  // 修复轮 5 诊断新增：`tests/helpers/trackTime.ts`（共用夹具，不属于本票文件所有权）「第 3 次终态
  // 核实（opus，2026-09-23）」起，跨局忘记调用 `__owResetTrackTimeCapture()` 会在第二局的主音轨
  // `AudioBufferSourceNode.start()` 里显式抛错（该文件头注释「reset 必须在点 start-difficulty 之前」
  // 的约定）——本文件多个用例在同一页面会话里连打两局（见 `:674`），之前没有跟这条新约定同步，
  // 第二局的 `dispatch({type:'ready'})` 因为这个同步抛出的异常永远跑不到，`waitForGameplayPlaying`
  // 超时（表面像"卡在 loading"，实际是未捕获异常中断了起播的同步代码）。这里跟 `playCirclesPreciselyUntilTimedIn`
  // 同一处调用点保持一致：每次开局前都重置一次（`mainTrackBuffer` 本来就是 null 时重置是无操作，
  // 对只打一局的用例无副作用）。`?.()` 防御：极少数用例可能没有前置 `installTrackTimeCapture(page)`。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

/** 39c 修复轮 7e（第二次独立复现同一种"接盘在、刚进入可见窗口的物件不在"的加载竞态之后加的）：
 *  `waitForNextRenderFrame()` 的双 rAF 只保证"渲染主循环至少真正跑过一帧"，不保证**这一帧新分配
 *  的对象池 Sprite**（`CatchPlayfieldRenderer.acquire()`，见该函数与 `render()` 头部"新出现的物件
 *  才 `acquire()`"那段）已经被 PixiJS 底层 WebGL 管线真正提交上屏——接盘是常驻 Sprite（从不
 *  `release()`），刚跨进 `appearAt` 窗口的物件却要走一次池化分配 + 首次纹理绑定，两者在合成器/GPU
 *  管线里的就绪时机不保证相同。两次独立复现（`:790` 的 `sampleFruitPixel`、`:1647` 的
 *  `measureFallingObjectDiameter`）都是"接盘探针过、目标物件列扫描找不到"这个形状，与 seek 目标
 *  算得对不对无关——多等一帧，让刚分配的 Sprite 有机会真正提交上屏，语义不变（暂停后的画面本来就
 *  已经确定，不会因为多等一帧而变成别的样子）。 */
/** 39c 修复轮 7f（核实方 opus 用只读探针推翻"多等几帧能解决"这个假说，见
 *  `.tmp/39cc-verify-r7.md` 第 2 节）：修复轮 7e 曾把这里加到三次 `waitForNextRenderFrame`，猜测
 *  是"对象池新 Sprite 晚于常驻接盘上屏"——核实方直接测过 seek 之后等 0/1/2/3 帧各 12 次、等 3 帧
 *  再跑 60 次、外加 500 次压力测试，物件零缺失，且三帧上线之后核实方自己的 21 次基线仍然红了 2 次，
 *  两次的 trace 截帧显示问题不是"物件没画全"（其中一次连**常驻的接盘本身**都不在，这与对象池
 *  假说要求的"接盘在、物件不在"直接矛盾）——是 Playwright 截图/合成这一层偶发丢帧（DOM 层的
 *  HUD 仍在，只有 WebGL 画布这一帧是空的，下一帧又恢复），与 seek 之后等几帧完全无关。撤回到
 *  一次 `waitForNextRenderFrame`（产品架构本身要求的最低限度——见下面的文档），真正的收口在
 *  `screenshotWithCatcherPresent()`：在**同一张**用来采样的 PNG 里先确认接盘在场，不在就重截。 */
async function seekToTrackTimeForScreenshot(page: Page, targetMs: number): Promise<void> {
  await seekToTrackTime(page, targetMs)
  await waitForNextRenderFrame(page)
}

/** 39c 修复轮 7d（team-lead 裁定，advisor 核实过前提）：把修复轮 7c 在 hyperdash 测试里做成的
 *  "暂停后 seek 天然确定"推广成本文件通用的前置动作。`performSeek()`（`gameplaySeek.ts` 头注释
 *  "本函数对 playState 无感知，调用方自行决定何时调用"）在暂停态下依然是纯同步的状态机重放
 *  （`ruleset.seekTo()` 用固定 `1000/60ms` 步长，不依赖真实墙钟/rAF 调度）——不像播放态下 seek
 *  落地之后游戏会继续按真实时间流逝（`seekToTrackTime()`/`seekToTrackTimeForScreenshot()` 头注释
 *  已经记录过这条竞态）。调用本函数一次之后，这个页面接下来的所有 `seekToTrackTimeForScreenshot`/
 *  `seekAndScreenshotBeforeJudged`/`measureFallingObjectDiameter` 调用都变成确定性的——不需要改
 *  这几个函数本身，它们原有的"重试直到 judgedCount 对上"逻辑此后只会在第一次尝试就成功（不再是
 *  靠运气的竞态补偿，是纯粹的校验）。
 *
 *  `[data-testid="pause-menu"]` 覆盖全屏的 `rgba(0,0,0,0.65)`（`PauseMenu.svelte:36`）会污染这份
 *  spec 里几乎全部读色断言（advisor 提醒：不是只有 hyperdash 那条——`:772` 的 R 通道判据、`:1663`
 *  的青色/品红计数、`sampleQuadrantFingerprint` 的四象限指纹全都会被这层黑色半透明壳压暗）。不用
 *  "除以已知混合系数反解"（那会把量化误差放大 1/0.35≈2.86 倍，fingerprint 类比较容易被误判），
 *  直接关掉这层壳自己的绘制：`pause-menu` 是 `.stage` 的**兄弟节点**（`PauseMenu.svelte` 头注释
 *  "本组件是 `Gameplay.svelte` 的兄弟节点，不是 `.stage` 的子节点"），`opacity:0` 只影响
 *  它自己的绘制，PixiJS 画布（真正被测的东西）与游戏内部状态（`playState`/`ruleset` 各字段）完全
 *  不受影响——截图里只是不再叠这层菜单壳。
 *
 *  一局只暂停一次（`Gameplay.svelte` 的 `PAUSE_COOLDOWN_MS=1000` 按谱面时间比较、且 catch 的
 *  `ResumeGate` 是 `'countdown'`——真实耗时，暂停→恢复→再暂停既不划算也可能撞冷却）：调用方在
 *  这一局的全部测量做完之后才关闭页面/导航离开，不要中途恢复。需要真正结算画面（`results`）
 *  的极少数调用点（本文件目前只有第一条测试）不适用本函数，见该测试自己的说明。
 *
 *  暂停生效之后立刻在默认接盘位置（`PLAYFIELD_WIDTH/2=256`）做一次在场探针，不过就明确抛错——
 *  这是 team-lead 点名的"页面加载竞态"根因（并发重负载下 `waitForGameplayPlaying()` resolve
 *  之后画布可能仍未真正画出游玩帧）：不靠重试掩盖，靠这一步在任何测量真正开始之前就把它变成一个
 *  指向明确的失败，不会被后面具体测量的错误信息掩盖成"物件量不到尺寸"这类无关原因。 */
/** 39c 修复轮 7g（核实方 opus 核实报告第 5 节第 3 条：监听此前按 `window` 去重、只装一次，
 *  `:905` 第二局挂载的新 `<canvas>` 因此从未被监听到——改成按**画布元素本身**去重（每个新画布
 *  第一次调用本函数时才装，装过的画布不重复装，但每个新画布迟早都会被装到）。事件里附上
 *  `canvas.isConnected`（画布是否还在 DOM 里）与当时的 `data-play-state`，供看日志的人区分"旧
 *  画布被 Pixi 销毁时主动 `loseContext()`"（`PixiApp.ts` 调 `app.destroy()`，`isConnected`
 *  多半已经是 false、`playState` 正在离开 playing）与"采样期间画布还在用、上下文却丢了"这两种
 *  完全不同性质的事件——不是本函数自动判断，是把足够的现场信息留给人读。 */
async function installCanvasDiagListeners(page: Page): Promise<void> {
  await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="playfield-stage"] canvas') as (HTMLCanvasElement & { __owCanvasDiagAttached?: boolean }) | null
    const w = window as unknown as { __owCanvasDiagEvents?: string[] }
    if (!w.__owCanvasDiagEvents) w.__owCanvasDiagEvents = []
    const push = (msg: string) => w.__owCanvasDiagEvents!.push(`${performance.now().toFixed(1)}ms ${msg}`)
    if (!canvas) {
      push('canvas 元素不存在，这次没能装监听')
      return
    }
    if (canvas.__owCanvasDiagAttached) return
    canvas.__owCanvasDiagAttached = true
    const describeState = () => {
      const playState = document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') ?? 'no-gameplay-el'
      return `canvas.isConnected=${canvas.isConnected} playState=${playState}`
    }
    canvas.addEventListener('webglcontextlost', () => push(`webglcontextlost（${describeState()}）`))
    canvas.addEventListener('webglcontextrestored', () => push(`webglcontextrestored（${describeState()}）`))
    let lastW = canvas.width
    let lastH = canvas.height
    new ResizeObserver(() => {
      if (canvas.width !== lastW || canvas.height !== lastH) {
        push(`canvas 尺寸变化 ${lastW}x${lastH} → ${canvas.width}x${canvas.height}`)
        lastW = canvas.width
        lastH = canvas.height
      }
    }).observe(canvas)
  })
}

async function readCanvasDiagEvents(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __owCanvasDiagEvents?: string[] }).__owCanvasDiagEvents ?? [])
}

async function pauseGameplay(page: Page, testInfo: { annotations: { type: string; description?: string }[] }): Promise<void> {
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') === 'paused', undefined, { timeout: 5000 })
  await hidePauseMenuForPixels(page)

  // 39c 修复轮 7e（`:790` 全量序列里偶发复现过一次的加载竞态追加收口）：接盘不依赖谱面物件列表就能
  // 画（皮肤/贴图加载完即可渲染），比"`ruleset` 已经把 HitObjects 转换、装进内部物件数组"这一步更早
  // 就绪——下面的接盘在场探针通过，不代表调用方接下来要采样的果实/水滴已经在 `objectStates` 里。
  // 这里额外等 `objectStates.length>0`，把"游玩帧已经真正就绪"这句话坐实到物件列表本身，不只是
  // 接盘这一个不依赖物件的特例。
  await page.waitForFunction(
    () => {
      const w = window as unknown as { __owGameplayRuleset?: () => { objectStates: readonly unknown[] } | null }
      return (w.__owGameplayRuleset?.()?.objectStates.length ?? 0) > 0
    },
    undefined,
    { timeout: 5000 },
  )

  // 39c 修复轮 7g（核实方 opus 核实报告第 5 节第 3 条：监听按 window 只装一次，`:905` 第二局的
  // 新画布没被监听——先装监听，再做下面的在场探针，这样探针窗口本身也在监听覆盖范围内）。
  await installCanvasDiagListeners(page)

  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const pos = toCanvas(transform, 256, CATCHER_LINE_Y)
  const centerX = Math.round(stageBox.left + pos.x)
  const centerY = Math.round(stageBox.top + pos.y)
  // 39c 修复轮 7e（并发重负载下实测复现过一次：`:1215` 在场探针没找到接盘，日志显示背景色正常、
  // 不是黑屏，说明这次不是"画布还没开始渲染"，是"这一帧的合成/截图恰好慢半拍"——这与 seek 目标
  // 算得对不对无关，是并发压力下浏览器合成器调度的抖动，不是本函数其余部分要防的那类"seek 之后
  // 真实时间继续流逝"的逻辑竞态。有界重试（再等一帧、重新截图）在这里是诚实的——不是拿重试掩盖
  // 目标算错，是给合成器多一帧时间赶上已经确定、不会再变的暂停画面）。
  // 39c 修复轮 7g 中途收口（原先在这里换成 `catcherPresentAt()` 专认形状，导致导入了非默认形状
  // 接盘贴图的用例假红——`catcherPresentAt` 的"恒宽扁"前提只对没有自定义贴图的皮肤成立，见该函数
  // 头注释；`pauseGameplay` 在任意皮肤后都会被调用，不能假设形状）：改回不假设形状的
  // `catcherPresentLoose()`（按窗口扫任意前景，经核实方 18/18 与 702/702 两轮独立验证过）。报错
  // 文案不预判"很可能是偶发缺帧、不是产品缺陷"，只如实描述观测，归因交给看日志的人自己判断。
  const PROBE_MAX_ATTEMPTS = 3
  let found = false
  let backgroundPx: [number, number, number, number] = [0, 0, 0, 0]
  for (let attempt = 1; attempt <= PROBE_MAX_ATTEMPTS; attempt++) {
    const decoded = decodePng(await page.screenshot())
    backgroundPx = decoded.getPixel(5, 5)
    const probeResult = catcherPresentLoose(decoded, backgroundPx, centerX, centerY)
    found = probeResult.present
    const diagEvents = await readCanvasDiagEvents(page)
    testInfo.annotations.push({
      type: 'pause-gameplay-probe',
      description: `尝试 ${attempt}/${PROBE_MAX_ATTEMPTS}：暂停后在默认接盘位置（${centerX},${centerY}）在场探针：found=${found} box=${JSON.stringify(probeResult.box)} background=${JSON.stringify(backgroundPx)} diagEvents=${JSON.stringify(diagEvents)}`,
    })
    if (found) break
    await waitForNextRenderFrame(page)
  }
  if (!found) {
    throw new Error(
      `pauseGameplay: 重试 ${PROBE_MAX_ATTEMPTS} 次后，暂停后在默认接盘位置（${centerX},${centerY}）观测到没有前景（背景=${JSON.stringify(backgroundPx)}）。具体诊断（WebGL 上下文丢失/恢复、canvas 尺寸变化）见各次尝试的 annotations。`,
    )
  }
}

/** 39c 修复轮 7f（team-lead 裁定，核实方 opus 用 trace 证实"多等帧"不成立、缺帧是截图/合成层偶发
 *  的问题，与 seek 目标/等几帧都无关，见 `.tmp/39cc-verify-r7.md` 第 2 节）：截图 / 合成层偶发
 *  整帧丢失（连常驻接盘都不在，但 DOM/HUD 仍在——PixiApp 背景透明 `backgroundAlpha: 0`，缺帧时
 *  透出的是 CSS 背景，所以看起来"背景正常"），只在服务器 3 道并发时偶发（核实方实测约 2/21 次
 *  整份运行）。收口：**用来采样的这同一张 PNG** 里先确认接盘在场（接盘不依赖对象池、皮肤加载完
 *  就画，是最稳的"这一帧是不是完整的"标志），不在就重截，有界次数，逐次记录，用尽明确抛错——
 *  暂停帧本身是确定的，重截不会掩盖任何状态竞态。返回确认过接盘在场的那次截图，调用方在**同一张**
 *  图上采样目标物件，不再像此前那样各自另开一次探针（核实方指出的原始问题：`pauseGameplay()`
 *  探针用的一张图、真正采样用另一张图，两张图从没在同一次截图里核对过）。每次重试把
 *  `pauseGameplay()` 装好的只读诊断事件（WebGL 上下文丢失/恢复、canvas 尺寸变化）一起记进
 *  annotation，供排查缺帧来源。 */
async function screenshotWithCatcherPresent(
  page: Page,
  testInfo: { annotations: { type: string; description?: string }[] },
  label: string,
  catcherXOsuPx = 256,
): Promise<Buffer> {
  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const pos = toCanvas(transform, catcherXOsuPx, CATCHER_LINE_Y)
  const centerX = Math.round(stageBox.left + pos.x)
  const centerY = Math.round(stageBox.top + pos.y)
  // 39c 修复轮 7g 中途收口（原先在这里换成 `catcherPresentAt()` 专认形状，导致导入了非默认形状
  // 接盘贴图的用例假红，见该函数头注释）：改回不假设形状的 `catcherPresentLoose()`——这个函数被
  // 大量不同皮肤/贴图尺寸的用例共用，不能假设"恒宽扁"。报错文案不预判"……不是产品缺陷"，只如实
  // 描述观测。
  const MAX_ATTEMPTS = 5
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const shot = await page.screenshot()
    const decoded = decodePng(shot)
    const backgroundPx = decoded.getPixel(5, 5)
    const probeResult = catcherPresentLoose(decoded, backgroundPx, centerX, centerY)
    const found = probeResult.present
    const diagEvents = await readCanvasDiagEvents(page)
    testInfo.annotations.push({
      type: 'catcher-present-probe',
      description: `${label}：尝试 ${attempt}/${MAX_ATTEMPTS}，found=${found}，box=${JSON.stringify(probeResult.box)}，background=${JSON.stringify(backgroundPx)}，diagEvents=${JSON.stringify(diagEvents)}`,
    })
    if (found) return Buffer.from(shot)
    await waitForNextRenderFrame(page)
  }
  throw new Error(
    `screenshotWithCatcherPresent(${label}): 重试 ${MAX_ATTEMPTS} 次后，同一张 PNG 里在接盘采样点（osu!x=${catcherXOsuPx}，画布 ${centerX},${centerY}）观测到没有前景。具体诊断见各次尝试的 annotations。`,
  )
}

/** 39c 修复轮 7e（team-lead 裁定：需要结算屏不等于不能暂停）：`pauseGameplay()` 采样完之后，
 *  从暂停菜单真实点「继续」恢复播放，供调用方接着走到结算屏。
 *
 *  按官方语义：四个模式全部覆写了 `DrawableRuleset.CreateResumeOverlay()`（`ResumeGate.svelte`
 *  头注释的史料核对——osu! 是点击门，其余三个含 catch 是 `DelayedResumeOverlay`：2000ms 倒计时、
 *  3 步（3-2-1），挂在墙钟而不是谱面时钟上，因为暂停期间谱面时钟本来就是停的）——catch 点「继续」
 *  之后不会立即回到 `playing`，要先经过这段**真实**2 秒等待，`resume-countdown` 走完才自动放行。
 *  这不是我们能跳过的测试基础设施细节，是产品要求的官方行为本身，如实等完。
 *
 *  `pauseGameplay()` 为了不让 `[data-testid="pause-menu"]` 的黑色半透明壳污染读色断言，用
 *  `hidePauseMenuForPixels`（`opacity:0`）把它藏掉了——`opacity:0` 的元素 Playwright 仍算可见、
 *  命中测试也照常，`pause-resume` 按钮直接点得到，恢复前不用撤销样式（`visibility:hidden` 才会让点击超时）。
 *
 *  `PAUSE_COOLDOWN_MS`（1000ms，按谱面时间比较）只挡"下一次暂停请求"，这条路径全程只暂停一次、
 *  不会再暂停，不受影响——若未来有调用点需要在同一局里暂停两次，才需要额外处理这条冷却。
 *
 *  39c 修复轮 7e（并发重负载下复现过 4 次）：不能断言恢复后 `data-play-state` 一定还能被我们
 *  读到 `'playing'`——`:777`/`:790` 这份夹具（`buildFixtureCatchOsz()`）只有一个物件、且这里是从
 *  离它只剩约 400ms 的暂停点恢复，`playing → resultsPending → finished`（`[data-testid="gameplay"]`
 *  随之整个卸载）在服务器负载重、Playwright 自己的轮询也被挤慢的时候，可能整段发生在我们这次
 *  `expect().toHaveAttribute()` 的两次轮询之间——报错是"element(s) not found"（定位器直接找不到
 *  元素）而不是属性不匹配，正是"卸载了"而不是"状态不对"的信号。调用方接下来就是要等
 *  `results` 可见，不需要我们先在这里精确捕捉一次 `'playing'` 快照——改成只确认 `resume-gate`
 *  已经消失（倒计时真的走完、恢复请求确实被处理了），不对之后的 `playState` 具体是什么做任何
 *  假设,把"游戏接下来推进到哪一步"完全交给调用方自己的等待逻辑判断。 */
async function resumeGameplayAndWaitPlaying(page: Page): Promise<void> {
  await page.getByTestId('pause-resume').click()
  await expect(page.getByTestId('resume-gate')).toBeVisible()
  await expect(page.getByTestId('resume-gate')).not.toBeVisible({ timeout: 5000 })
}

/** 与 `tests/39b-imported-skin-gameplay.spec.ts` 的 `seekAndScreenshotBeforeJudged` 同一条方法论
 *  （复制，不 import——见票面红线：不许 import 39b 的 spec 文件），只把 hud-progress 的判定数
 *  读法原样复用：`hud-progress` 是**累计**判定数（谱面里目标物件之前的其它物件也会计进去），
 *  所以判据不是硬编码 0，是 `expectedPriorJudged`——调用方必须算清楚"目标物件之前，这份谱面
 *  应该已经有几个物件被判定过"（单物件谱面恒为 0，本文件既有两条测试都是单物件谱面，默认值
 *  兼容不改）。等于这个数 = 目标物件本身还没被判定，截图有效；大于则说明目标物件也已经被判定，
 *  视为一次需要调用方重新核对 targetMs/expectedPriorJudged 的确定性失败（39c 修复轮 7d：调用方
 *  已经先 `pauseGameplay()`，不再是"重试换一次真实时间抖动"能救的竞态）。 */

async function seekAndScreenshotBeforeJudged(
  page: Page,
  targetMs: number,
  testInfo: { annotations: { type: string; description?: string }[] },
  expectedPriorJudged = 0,
): Promise<Buffer> {
  // 39c 修复轮 7d：调用方必须已经调过 `pauseGameplay()`——理由同 `measureFallingObjectDiameter`
  // 头部新增注释，不重复。39c 修复轮 7f：截图改用 `screenshotWithCatcherPresent()`——在返回的
  // 这同一张图里已经确认过接盘在场，不再是单独一次 `page.screenshot()`（核实方指出的"两张图从没
  // 在同一次截图里核对过"）。
  await seekToTrackTimeForScreenshot(page, targetMs)
  const png = await screenshotWithCatcherPresent(page, testInfo, `seekAndScreenshotBeforeJudged(targetMs=${targetMs})`)
  const judgedCount = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="hud-progress"]') as HTMLElement | null
    const text = el?.textContent ?? ''
    const match = text.match(/^(\d+)\s*\//)
    return match ? Number(match[1]) : NaN
  })
  testInfo.annotations.push({
    type: 'seek-and-screenshot-before-judged-read',
    description: `seekAndScreenshotBeforeJudged(targetMs=${targetMs}): judgedCount=${judgedCount}（期望 ${expectedPriorJudged}）`,
  })
  if (judgedCount === expectedPriorJudged) return png
  throw new Error(
    `seekAndScreenshotBeforeJudged(targetMs=${targetMs}): judgedCount=${judgedCount}，期望 ${expectedPriorJudged}——暂停态下 seek 是确定性的，这不是竞态，是 targetMs/expectedPriorJudged 本身需要重新核对，或者调用方忘记先 pauseGameplay()。`,
  )
}

/** 背景是不透明纯黑（`Gameplay.svelte:1520` `.stage { background: #000; }`）叠加一圈径向渐变
 *  vignette——不是绝对 `(0,0,0)`，但在画面中央附近始终远离任何有彩色（导入贴图的 tint、无皮肤时 Argon 外观的 blob 染色）的饱和度，
 *  用它做「这个像素是不是果实」的判据：`max(r,g,b)-min(r,g,b)`（饱和度代理）或与背景样本的欧氏
 *  距离，两者任一超阈值就判定为命中果实。 */
function colourDistance(a: readonly [number, number, number, number], b: readonly [number, number, number, number]): number {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])
}

/**
 * 首版直接用 `fallPositionY(FRUIT.timeMs, targetMs, false)` 算出的 canvas 坐标去单点采样，
 * 云端 39cc 主槽位实测露出真实缺陷：`seekToTrackTime()` 只保证 `ruleset` 的判定状态（`judged`）
 * 确定性地落在 `targetMs`（已用一次性探针核实），但**渲染出的落点坐标不是**——catch 的果实持续
 * 下落，`seekToTrackTime()`→`page.screenshot()` 之间仍隔着 `waitForNextRenderFrame()` 的双重
 * rAF + 截图编码的真实墙钟耗时，这段时间里游玩主循环仍在按真实时钟继续推进 `trackTimeMs`（不是
 * 冻结在 `targetMs`），实测偏差达 49ms（≈54 画布像素，远超贴图半径 24px），单点采样因此直接
 * 落在物件正上方的背景里——`.tmp/39cc-shots-r1/r1-full.png` 肉眼可见果实圆点确实画在略靠下的
 * 位置。osu! 命中圈没有这个问题（圆圈位置是谱面固定坐标，不随 `trackTimeMs` 移动），39b 的单点
 * 采样手法搬过来对 catch 不成立。
 *
 * 改成沿采样列扫描：`targetMs` 只决定扫描的**起点**（物件此刻必然还没落到这个 Y 以下），
 * 终点固定在接盘判定线（`CATCHER_LINE_Y` 的画布坐标，物件不可能落过这条线还没判定——`hasHitWindows`
 * 恒 false，见 `CatchRuleset.ts` 头注释，一旦 `trackTimeMs>=o.time` 就立刻判定），在这段区间内
 * 找到第一个与背景（左上角採样，避开渐变最亮的画面中心）色差明显的像素——即物件本身（导入贴图，或无皮肤时的 Argon 外观），
 * 不再要求预测出它此刻的精确 Y。
 */
/** 核实报告第 1 条指出的证据缺口（19f-b 之前，无皮肤时画的是 `Graphics` 纯色圆）：夹具贴图是不透明纯白正方形，
 *  当时的回落圆也用同一份 `comboColourTint`——中心列采样点在"贴图×tint 的方块"与"纯色圆"上取到的颜色完全相同，
 *  拔掉 `getSkinTexture()` 整条接线（M1，当时恒回落 `Graphics`）整份 spec 仍然 2 passed，票面要求的「贴图确
 *  实变了」没有任何断言覆盖。19f-b 起无皮肤时画的是 Argon 外观（圆形部件，没有方块），下面的形状判据照用，
 *  对照的两边变成「无皮肤的 Argon 外观」与「导入贴图的方块」。
 *
 *  修法：不改夹具（仍是纯白方块，`.tint` 约束照 CLAUDE.md 要求维持无彩色底图，改成有图案的贴图
 *  会引入新的"图案本身对不对"争议，偏离本票范围），改断**形状**——圆形外观与正方形贴图，
 *  只在"包围盒顶行是否已经满宽"这一点上必然不同：
 *  - 列扫描（上面 `isForeground` 那段）找到的 `runStart` 是**从上往下第一次命中前景色的行**，
 *    也就是这个物件包围盒的**最顶行**（`seekToTrackTime()` 的时钟漂移只会让真实位置比预测的
 *    `yStart` 更靠下，扫描从 `yStart` 往下走，不会跳过真正的顶行）。
 *  - 圆形外观（无皮肤时的 Argon 外观由圆形部件构成）在自己的最顶行只有一个几何意义上的"点"（半径≈0），
 *    即使算上抗锯齿过渡也远不到 `0.8×半径` 那么宽；正方形贴图在最顶行已经是**满宽**，`0.8×半径` 处必然还在方块内。
 *  - 于是在 `runStart` 这一行、水平偏移 `0.8×radius`（画布像素，用 `kindRadius('fruit', 4)` ×
 *    `transform.scale` 换算——`kindRadius` 现在只是给测试换算果实半径的导出，渲染器不再用它，见其头注释——
 *    不在测试里另抄一份半径魔法数字）处采样：
 *    无皮肤路径必为背景色，贴图路径必为前景色——这就是能把 M1（拔纹理接线）测出来的独立信号，
 *    与连击色数值本身正交（即使贴图与无皮肤外观的颜色数值相同，这个判据依然能分辨"画的是圆形外观还是方块"）。
 */
async function sampleFruitPixel(
  page: Page,
  testInfo: { annotations: { type: string; description?: string }[] },
): Promise<{ pixel: [number, number, number, number]; cornerIsForeground: boolean }> {
  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = computeTransform(stageBox.width, stageBox.height)
  const targetMs = FRUIT.timeMs - 400
  // 39c 修复轮 7e：与 `sampleQuadrantFingerprint` 同一条纪律（见该函数头注释"关键发现"）——
  // `fallPositionY(FRUIT.timeMs, targetMs, false)` 给的是物件在 `targetMs` 那一刻的**中心**
  // 位置，不是顶边；旧实现靠"seek 之后真实时间继续流逝"的正漂移把扫描起点垫在顶边之上，暂停态下
  // seek 没有漂移就不成立。改成 `SPAWN_Y` 起点，不再依赖任何漂移余量。
  const startPos = toCanvas(transform, FRUIT.x, SPAWN_Y)
  const endPos = toCanvas(transform, FRUIT.x, CATCHER_LINE_Y)
  const clientX = stageBox.left + startPos.x
  const clientYStart = Math.round(stageBox.top + startPos.y)
  const clientYEnd = Math.round(stageBox.top + endPos.y)

  const png = await seekAndScreenshotBeforeJudged(page, targetMs, testInfo)
  const decoded = decodePng(png)
  const backgroundPx = decoded.getPixel(5, 5)
  const x = Math.round(clientX)

  // 逐行判「是不是背景」，找**连续 ≥3 行**都判定为非背景的第一段（物件半径经画布缩放后有
  // 二十几像素，一段真正的物件命中远不止 1-2 行；单行命中大概率是抗锯齿边缘的部分透明混合色，
  // 云端 39cc 实测过：只取第一行命中过一次 53（应为 171）——明显是边缘混合色，不是纯色内部）。
  // 命中后取这一段的**第 3 行**（run 内第三个像素，安全跳过前两行可能的抗锯齿过渡），不取整段
  // 平均（平均会把过渡像素也一起拉进来，稀释真实颜色）。
  const RUN_MIN_LENGTH = 3
  const isForeground = (y: number): boolean => colourDistance(decoded.getPixel(x, y), backgroundPx) > 150
  let runStart = -1
  let runLength = 0
  for (let y = clientYStart; y <= clientYEnd; y++) {
    if (isForeground(y)) {
      if (runLength === 0) runStart = y
      runLength++
      if (runLength >= RUN_MIN_LENGTH) break
    } else {
      runLength = 0
      runStart = -1
    }
  }
  if (runLength < RUN_MIN_LENGTH) {
    throw new Error(
      `sampleFruitPixel: 列扫描（x=${x}，y∈[${clientYStart},${clientYEnd}]）没有找到连续 ${RUN_MIN_LENGTH} 行以上与背景 ${JSON.stringify(backgroundPx)} 色差 > 150 的区段——果实（导入贴图或无皮肤时的 Argon 外观）可能根本没有画出来，或落点在扫描区间之外`,
    )
  }

  // 形状判据（上面函数头注释）：包围盒最顶行（`runStart`）、水平偏移 0.8×半径处，方块必为
  // 前景、无皮肤的圆形外观必为背景。半径用 `kindRadius` 换算（现在只是给测试换算果实半径的导出，见其头注释），不另抄魔法数字。
  const radiusCanvasPx = kindRadius('fruit', 4) * transform.scale
  const cornerX = Math.round(x + radiusCanvasPx * 0.8)
  const cornerPx = decoded.getPixel(cornerX, runStart)
  const cornerIsForeground = colourDistance(cornerPx, backgroundPx) > 150
  testInfo.annotations.push({
    type: 'shape-probe',
    description: `sampleFruitPixel: runStart=${runStart}, cornerX=${cornerX}(offset=${(radiusCanvasPx * 0.8).toFixed(1)}px), cornerPx=${JSON.stringify(cornerPx)}, cornerIsForeground=${cornerIsForeground}`,
  })

  return { pixel: decoded.getPixel(x, runStart + 2), cornerIsForeground }
}

// ---------------------------------------------------------------------
// 修复轮 2 新增采样：四果实指纹 / 接盘真实包围盒 / hyperdash 配色
// ---------------------------------------------------------------------

/** 四果实指纹：在下落果实的**真实渲染几何**上取右上 / 左下 / 右下三个象限中心各一个点，与 `FRUIT_PATTERNS` 比对。
 *
 *  19f-b 订正（原值 → 新值 + 理由）：
 *   原值：按列扫描在左上象限内（`centerX − 0.4·radius`）找包围盒顶部 `runStart`，再按 `runStart + 0.25 / 0.75 · heightPx`、
 *         `centerX ± 0.4·radius` 推三个象限采样点——隐含「果实轴对齐」。
 *   新值：象限采样点直接由钩子 `__owCatchObjects` 读到的真实几何给出——果实中心 (canvasX, canvasY)、贴图精灵显示尺寸（`skinSprite.width / height`）、
 *         画布缩放（`scale`）与外层变换（`scalerRotation` / `scalerScale`）；三个象限中心在精灵局部坐标里是 (+w/4, −h/4)、(−w/4, +h/4)、(+w/4, +h/4)，
 *         **绕中心旋转 scalerRotation** 后落到屏幕上；左上象限（四种指纹恒不透明）作对照，保证旋转后的采样几何确实落在果实上。
 *   理由：19f-b 起果实带外层倾斜（官方 `DrawableFruit.cs:35`，±20° 内的确定性随机量），按轴对齐推出的采样点会随倾斜漂向象限分界线，
 *         顶边扫描也不再是水平边；而「这是哪个果实」的判据（象限透明 / 不透明）本身没变。前景判定（与背景的颜色距离 > 150）不变。 */
async function sampleQuadrantFingerprint(
  page: Page,
  testInfo: { annotations: { type: string; description?: string }[] },
  timeMs: number,
  expectedPriorJudged: number,
): Promise<{ tr: boolean; bl: boolean; br: boolean }> {
  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const targetMs = timeMs - 400
  const png = await seekAndScreenshotBeforeJudged(page, targetMs, testInfo, expectedPriorJudged)
  const decoded = decodePng(png)
  const backgroundPx = decoded.getPixel(5, 5)
  const isForeground = (x: number, y: number): boolean => colourDistance(decoded.getPixel(x, y), backgroundPx) > 150

  // 同一冻结帧（暂停态）里读钩子：下落层里时间 = timeMs 的那枚果实的真实几何。
  const hook = await page.evaluate((t) => {
    const o = (
      window as unknown as {
        __owCatchObjects?: () => { falling: { timeMs: number; kind: string; canvasX: number; canvasY: number; scale: number; scalerScale: number; scalerRotation: number; skinSprite: { width: number; height: number } | null }[] }
      }
    ).__owCatchObjects?.()
    const e = o?.falling.find((x) => x.timeMs === t && x.kind === 'fruit')
    return e ? { canvasX: e.canvasX, canvasY: e.canvasY, scale: e.scale, scalerScale: e.scalerScale, scalerRotation: e.scalerRotation, skin: e.skinSprite } : null
  }, timeMs)
  if (!hook || !hook.skin) {
    throw new Error(`sampleQuadrantFingerprint(timeMs=${timeMs}): 钩子里没有 t=${timeMs} 的走贴图路径的下落果实（hook=${JSON.stringify(hook)}），果实可能根本没画出来或没走贴图路径`)
  }
  const k = hook.scale * hook.scalerScale
  const w = hook.skin.width * k
  const h = hook.skin.height * k
  const cos = Math.cos(hook.scalerRotation)
  const sin = Math.sin(hook.scalerRotation)
  const world = (lx: number, ly: number): [number, number] => [Math.round(stageBox.left + hook.canvasX + lx * cos - ly * sin), Math.round(stageBox.top + hook.canvasY + lx * sin + ly * cos)]
  const [trX, trY] = world(w / 4, -h / 4)
  const [blX, blY] = world(-w / 4, h / 4)
  const [brX, brY] = world(w / 4, h / 4)
  const [tlX, tlY] = world(-w / 4, -h / 4)
  const result = {
    tr: isForeground(trX, trY),
    bl: isForeground(blX, blY),
    br: isForeground(brX, brY),
  }
  if (!isForeground(tlX, tlY)) {
    throw new Error(`sampleQuadrantFingerprint(timeMs=${timeMs}): 左上象限中心 (${tlX},${tlY}) 不是前景——旋转后的采样几何没有落在果实上（rotation=${hook.scalerRotation}，size=${w.toFixed(1)}x${h.toFixed(1)}）`)
  }
  testInfo.annotations.push({
    type: 'quadrant-fingerprint',
    description: `sampleQuadrantFingerprint(timeMs=${timeMs}): rotationDeg=${((hook.scalerRotation * 180) / Math.PI).toFixed(2)}, size=${w.toFixed(1)}x${h.toFixed(1)}, tr@(${trX},${trY})=${result.tr}, bl@(${blX},${blY})=${result.bl}, br@(${brX},${brY})=${result.br}`,
  })
  return result
}

function expectFingerprint(
  actual: { tr: boolean; bl: boolean; br: boolean },
  expected: readonly [boolean, boolean, boolean, boolean],
  label: string,
): void {
  const [, tr, bl, br] = expected
  expect(actual.tr, `${label}：右上象限期望 ${tr}，实际 ${actual.tr}`).toBe(tr)
  expect(actual.bl, `${label}：左下象限期望 ${bl}，实际 ${actual.bl}`).toBe(bl)
  expect(actual.br, `${label}：右下象限期望 ${br}，实际 ${actual.br}`).toBe(br)
}

/** 接盘的真实渲染包围盒——从预测中心点（`toCanvas(transform, catcherX, CATCHER_LINE_Y)`）向四个
 *  方向独立扩展扫描，直到脱离前景色，量出真实的 top/bottom/left/right（画布像素，不是预测值）。
 *  预测中心点必须落在盒内才能作为扫描起点——64×32 原生贴图在 `anchorY=16/32=0.5` 下，判定线正好
 *  落在盒子纵向中点，横向 `anchor.x` 恒 0.5，预测点天然在盒内。 */
async function scanCatcherBoundingBox(
  decoded: { width: number; height: number; getPixel: (x: number, y: number) => [number, number, number, number] },
  backgroundPx: [number, number, number, number],
  centerX: number,
  centerY: number,
): Promise<{ top: number; bottom: number; left: number; right: number; centrePixel: [number, number, number, number] }> {
  const isFg = (x: number, y: number): boolean => colourDistance(decoded.getPixel(x, y), backgroundPx) > 150
  const MAX_RADIUS = 150
  let top = centerY
  while (top > centerY - MAX_RADIUS && isFg(centerX, top - 1)) top--
  let bottom = centerY
  while (bottom < centerY + MAX_RADIUS && isFg(centerX, bottom + 1)) bottom++
  let left = centerX
  while (left > centerX - MAX_RADIUS && isFg(left - 1, centerY)) left--
  let right = centerX
  while (right < centerX + MAX_RADIUS && isFg(right + 1, centerY)) right++
  return { top, bottom, left, right, centrePixel: decoded.getPixel(centerX, centerY) }
}

/** 39c 修复轮 7g（核实方 opus 核实报告第 5 节第 2 条：在场探针此前只认"默认接盘位置附近任意前景
 *  色"，hyperdash 用例里判定后正在淡出的果实会落进这个窗口把探针蒙混过关，最后靠颜色断言兜底、
 *  不是探针本身在守）：专门识别"接盘"这个形状，不是任意前景——没有自定义接盘贴图时画的是 Argon 接盘节点
 *  （19f-a 起，`argonCatcherView.ts`；几何见 `argonCatcher.ts`：板条宽 `ALLOWED_CATCH_RANGE × BASE_SIZE`、高 10 个本地单位，
 *  两侧各一个高 4 的 bumper，再向两侧各延伸一条 α0.25 的长线），**恒宽扁**：横向是板条加两侧 bumper（合计宽 `BASE_SIZE`=106.75，
 *  长线若被前景判据计入只会更宽），纵向只有板条的 10 个本地单位，按几何换算约 10.7:1（换算值，不是实测）。
 *  （39c 修复轮 7i 更正的是 19f-a 之前 `Graphics.rect` 回落路径的纵横比：CS4 下预测 182.5×18 画布 px、`.tmp/39cc-verify-r9.md` 第 5 节
 *  服务器实测 183×17，纵横比约 10.8:1，不是之前写错的 6.7:1；旧注释里"贴图路径经
 *  `CATCHER_NATIVE_SCALE` 折算约 1.43:1"这句已删——均匀缩放保持贴图原生像素纵横比，与
 *  `CATCHER_NATIVE_SCALE` 无关，64×32 贴图就是 2:1，`.tmp/39cc-verify-r9.md` 同一节实测 39×19
 *  印证；这条函数现在只用在没有自定义接盘贴图（画 Argon 接盘节点）的路径，贴图路径的纵横比不再相关，见下方 ⚠️），果实是圆/方（纵横比
 *  恒接近 1:1）——这条形状差异与皮肤/CS/是否 hyperdash 着色都无关，比"认已知颜色"更稳（颜色会
 *  随皮肤/tint 变化，形状不会）。要求：中心点本身是前景、横向扫出的宽度达到最小阈值（20px，滤掉
 *  抗锯齿噪点）、且宽度明显大于高度（1.2 倍，对 Argon 接盘约 10.7:1 的纵横比留出充足安全边际，
 *  同时把果实的 ~1:1 挡在外面）。
 *
 *  ⚠️ 39c 修复轮 7g 中途收口（原先误把这个函数当通用探针推广到 `pauseGameplay`/
 *  `screenshotWithCatcherPresent`，导致 4 条用例假红，见 `.tmp/39cc-fix-r7.md` 该节）：
 *  "恒宽扁"这条前提只在**接盘没有自定义贴图**（画 Argon 接盘节点，纵横比由 `argonCatcher.ts` 的几何固定，约 10.7:1）时成立。
 *  一旦皮肤带自定义接盘贴图，`renderCatcher` 里 `CATCHER_NATIVE_SCALE`/`catcherScale(CS)` 是
 *  对宽高同一个标量，屏幕上的纵横比恒等于贴图原生像素纵横比——可以是任意形状（本仓 `buildFixtureCatchOsk()`
 *  的接盘贴图就是刻意的 8×8 正方形占位图，纵横比 1:1，且原生高度 8px < `CATCHER_ORIGIN_Y_STABLE_PX`
 *  =16px 导致锚点分数超过 1，整个精灵画在判定线上方、连中心像素本身都不在盒内）。**这个函数只在
 *  调用点能保证"这份皮肤的接盘一定没有自定义贴图"时才能用**——目前唯一满足条件的调用点是
 *  hyperdash 测试的 `seekPausedAndRead`（`buildFixtureCatchOskHyperChain()` 只写 `skin.ini` 的
 *  `[CatchTheBeat] HyperDash` 配置，没有任何贴图文件，接盘恒画 Argon 接盘节点）。其余通用探针改用下面的
 *  `catcherPresentLoose`（按窗口扫任意前景，不假设形状）。 */
function catcherPresentAt(
  decoded: { width: number; height: number; getPixel: (x: number, y: number) => [number, number, number, number] },
  backgroundPx: [number, number, number, number],
  centerX: number,
  centerY: number,
): { present: boolean; box: { top: number; bottom: number; left: number; right: number } } {
  const isFg = (x: number, y: number): boolean => colourDistance(decoded.getPixel(x, y), backgroundPx) > 150
  const MAX_RADIUS = 150
  let top = centerY
  while (top > centerY - MAX_RADIUS && isFg(centerX, top - 1)) top--
  let bottom = centerY
  while (bottom < centerY + MAX_RADIUS && isFg(centerX, bottom + 1)) bottom++
  let left = centerX
  while (left > centerX - MAX_RADIUS && isFg(left - 1, centerY)) left--
  let right = centerX
  while (right < centerX + MAX_RADIUS && isFg(right + 1, centerY)) right++
  const box = { top, bottom, left, right }
  if (!isFg(centerX, centerY)) return { present: false, box }
  const width = right - left
  const height = bottom - top
  const present = width >= 20 && width > height * 1.2
  return { present, box }
}

/** 39c 修复轮 7g 中途收口：通用"接盘在场"探针——不假设任何形状/纵横比，按窗口扫"预测位置附近
 *  是否有任意前景色"（沿用修复轮 7g 之前、经核实方 18/18 与 702/702 两轮独立验证过的原始窗口范围：
 *  `dy∈[-15,15]` 步进 3、`dx∈[-40,40]` 步进 4）。适用于**任意皮肤**（无自定义接盘贴图时的 Argon 接盘 / 任意尺寸自定义
 *  贴图）——代价是不区分"接盘"与"恰好落在同一窗口内的其它前景物"（例如 hyperdash 测试里判定后
 *  正在淡出的果实，`M-nocatcher-late` 变异下这个探针本身可能被蒙混过关）；那种需要严格区分形状的
 *  场景改用上面 `catcherPresentAt`（仅限调用点能保证接盘没有自定义贴图）。命中后从命中点出发再扫
 *  一次包围盒，只用于诊断日志，不参与判定。 */
function catcherPresentLoose(
  decoded: { width: number; height: number; getPixel: (x: number, y: number) => [number, number, number, number] },
  backgroundPx: [number, number, number, number],
  centerX: number,
  centerY: number,
): { present: boolean; box: { top: number; bottom: number; left: number; right: number } | null } {
  const isFg = (x: number, y: number): boolean => colourDistance(decoded.getPixel(x, y), backgroundPx) > 150
  for (let dy = -15; dy <= 15; dy += 3) {
    for (let dx = -40; dx <= 40; dx += 4) {
      const hitX = centerX + dx
      const hitY = centerY + dy
      if (!isFg(hitX, hitY)) continue
      const MAX_RADIUS = 150
      let top = hitY
      while (top > hitY - MAX_RADIUS && isFg(hitX, top - 1)) top--
      let bottom = hitY
      while (bottom < hitY + MAX_RADIUS && isFg(hitX, bottom + 1)) bottom++
      let left = hitX
      while (left > hitX - MAX_RADIUS && isFg(left - 1, hitY)) left--
      let right = hitX
      while (right < hitX + MAX_RADIUS && isFg(right + 1, hitY)) right++
      return { present: true, box: { top, bottom, left, right } }
    }
  }
  return { present: false, box: null }
}

/** 官方公式（`CatchPlayfieldRenderer.ts` `renderCatcher` 头注释）：显示尺寸 = 原生尺寸 ×
 *  `CATCHER_NATIVE_SCALE`（0.5×0.7）× `catcherScale(CS)` × `transform.scale`。测试自己按同一批
 *  导出常量/函数独立算一遍预期值，不读渲染器内部状态。 */
function expectedCatcherSizePx(transformScale: number, circleSize: number): { widthPx: number; heightPx: number } {
  const displayScale = CATCHER_NATIVE_SCALE * catcherScale(circleSize) * transformScale
  return { widthPx: CATCHER_NATIVE_W * displayScale, heightPx: CATCHER_NATIVE_H * displayScale }
}

// ---------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------

test('catch 模式：默认皮肤下落果实画 Argon 外观，导入自造 .osk 后立刻改用贴图×夹具连击色（同一页面会话不刷新）', async ({ page }) => {
  // 184（leader 裁定 2026-11-18）：这条是同一页面会话里两次完整的游玩——第一局要打到结算屏（7e：走暂停 → 继续倒计时 → 播完 → 结算 → 返回），
  // 再导入皮肤、再装配第二局，两局装配都省不掉。远端 ×10 实测 21.2–22.4 s（`close-2026-11-14/c-39c.md` 的表），30 s 是框架默认预算，不是产品验收阈值。
  // 预算 = 远端实测上限 22.4 s ÷ 0.7 = 32 s ⇒ 向上取整到 5 s = 35 s（同 Version 门控那条已有自己的预算）。这是挂死保护，没有放宽任何断言。
  test.setTimeout(35_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 第一局：不导入任何皮肤——`skinTextureBridge.ts` 里 `CATCH_SKIN_ELEMENTS` 的 `getSkinTexture()` 全部 reject（默认皮肤
  // catalogue 没有这些条目，见该文件头注释），渲染器应该画 Argon 外观（19f-b 起；染色取
  // `comboColourTint(0)` = 内置默认调色板第一色，不等于夹具 `FIXTURE_COMBO1`）。
  // 39c 修复轮 7e（team-lead 裁定：需要结算屏不等于不能暂停）：seek→暂停→采样（确定帧）→ 从暂停
  // 菜单真实点「继续」恢复 → 播放到结算屏，见 `pauseGameplay`/`resumeGameplayAndWaitPlaying` 头
  // 注释。这一局结束后要看 `results`，所以采样完必须恢复播放，不能像其它测试那样停在暂停态收尾。
  await importOszAndStart(page, buildFixtureCatchOsz())
  await pauseGameplay(page, test.info())
  const first = await sampleFruitPixel(page, test.info())
  const firstPx = first.pixel
  const expected = normaliseComboColour({ r: FIXTURE_COMBO1[0], g: FIXTURE_COMBO1[1], b: FIXTURE_COMBO1[2] }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  const firstMatchesFixture = Math.abs(firstPx[0] - expected.r) <= 6 && Math.abs(firstPx[1] - expected.g) <= 6 && Math.abs(firstPx[2] - expected.b) <= 6
  expect(firstMatchesFixture, `第一局应该用默认皮肤，不该已经等于夹具连击色 ${JSON.stringify(expected)}，实际像素 ${JSON.stringify(firstPx)}`).toBe(false)
  // 默认路径也不应该是纯透明/纯黑背景（证明确实画出了东西，不是采样点落空）。
  expect(firstPx[3], `采样点应该落在果实的不透明像素上，实际 alpha=${firstPx[3]}`).toBeGreaterThan(0)
  // 形状判据：默认皮肤没有贴图，画的是 Argon 外观（圆形部件，没有满宽的方块），包围盒顶行的 0.8×半径偏移处必须
  // 是背景（圆形外观在顶行几乎是个点，够不到那么宽）——这是核实报告第 1 条要求的、与连击色数值正交的
  // 独立证据：即使连击色数值算对了，这条断言仍然要求"画的不是方块贴图"。
  expect(first.cornerIsForeground, `第一局（默认皮肤，Argon 外观的圆形部件）不该在包围盒顶行的边缘处命中前景色——像是画成了方块贴图`).toBe(false)

  await resumeGameplayAndWaitPlaying(page)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20000 })
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()

  // 第二局：导入夹具皮肤后再打一遍同一份谱面——`skinTextureBridge.ts` 的模块级缓存在 `onSkinChanged`
  // 时清空，`CatchPlayfieldRenderer.create()` 重新预加载，这次应该能拿到 `fruit-pear` 贴图并按
  // `FIXTURE_COMBO1`（归一化后）tint。这一局不需要结算屏——采样完直接结束，一局只暂停一次即可
  // （不用再恢复播放）。
  await importSkinViaSettings(page, buildFixtureCatchOsk())
  await importOszAndStart(page, buildFixtureCatchOsz())
  await pauseGameplay(page, test.info())
  const second = await sampleFruitPixel(page, test.info())
  const secondPx = second.pixel
  expect(secondPx[0], `第二局（导入夹具皮肤后）应改用贴图 × 夹具连击色 ${JSON.stringify(expected)}，实际像素 ${JSON.stringify(secondPx)}`).toBeGreaterThanOrEqual(expected.r - 6)
  expect(secondPx[0]).toBeLessThanOrEqual(expected.r + 6)
  expect(secondPx[1]).toBeGreaterThanOrEqual(expected.g - 6)
  expect(secondPx[1]).toBeLessThanOrEqual(expected.g + 6)
  expect(secondPx[2]).toBeGreaterThanOrEqual(expected.b - 6)
  expect(secondPx[2]).toBeLessThanOrEqual(expected.b + 6)
  // 形状判据：导入皮肤后应该改画贴图（满宽正方形），同一个偏移点这次必须是前景——与上面默认
  // 皮肤那条断言互为对照，M1（拔掉 `getSkinTexture` 整条接线）会让这条断言精确变红。
  expect(second.cornerIsForeground, `第二局（导入夹具皮肤后）应改用贴图 Sprite（满宽方块），包围盒顶行的边缘处应该命中前景色，实际仍像无皮肤时的 Argon 圆形外观`).toBe(true)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('catch 模式：刷新页面后导入的皮肤仍然生效（不需要重新导入）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatchOsk())
  // 刷新之前等导入真的存下来：导入完成由 helper 保证（47e）；选中改存在设置 `currentSkinId` 里，由 `bindPersistence` 按键防抖 100 ms 才写回 IndexedDB（`src/settings/store.ts` 的 `debounceMs`）。
  // 刷新落在防抖之内，刷新后恢复出来的就是内置皮肤（远端失败现场接盘宽 133 px，是内置 Argon 接盘，不是夹具 8 px 的贴图）。
  // 同 39l 的做法：等设置里存下的选中等于此刻的选中、且不是内置（判据在共用 helper `waitSkinSelectionPersisted`）。
  await waitSkinSelectionPersisted(page)

  await installTrackTimeCapture(page)
  await reloadToSongSelect(page)
  await page.waitForFunction(() => {
    const w = window as unknown as { __owSkinRestored?: () => boolean }
    return typeof w.__owSkinRestored === 'function' && w.__owSkinRestored()
  }, undefined, { timeout: 10000 })
  await expect(page.getByTestId('song-select')).toBeVisible()

  await importOszAndStart(page, buildFixtureCatchOsz())
  await pauseGameplay(page, test.info())
  const result = await sampleFruitPixel(page, test.info())
  const px = result.pixel
  const expected = normaliseComboColour({ r: FIXTURE_COMBO1[0], g: FIXTURE_COMBO1[1], b: FIXTURE_COMBO1[2] }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  expect(px[0]).toBeGreaterThanOrEqual(expected.r - 6)
  expect(px[0]).toBeLessThanOrEqual(expected.r + 6)
  expect(px[1]).toBeGreaterThanOrEqual(expected.g - 6)
  expect(px[1]).toBeLessThanOrEqual(expected.g + 6)
  expect(px[2]).toBeGreaterThanOrEqual(expected.b - 6)
  expect(px[2]).toBeLessThanOrEqual(expected.b + 6)
  expect(result.cornerIsForeground, `刷新页面后应仍是贴图 Sprite（满宽方块），包围盒顶行边缘处应该命中前景色`).toBe(true)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// 修复轮 2：leader 裁定第 1/2/3 条 + 核实报告第 1 轮复核第 3/4 条——四果实贴图循环、接盘尺寸/锚点、
// hyperdash 配色，三项各自独立可拔线的证据，合并进一次导入以减少云端往返。
test('catch 模式（修复轮 2）：四果实贴图按 indexInBeatmap 循环、接盘尺寸/锚点用真实原生贴图换算、hyperdash 配色来自皮肤', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatchOskMega())
  await importOszAndStart(page, buildFixtureCatchOszMega())
  // 39c 修复轮 7d：这条测试全程只读（4 个小节都是 seek+截图，不需要真实按键/移动），一局只暂停
  // 一次即可覆盖全部小节——见 `pauseGameplay` 头注释。
  await pauseGameplay(page, test.info())

  // --- 1. 四果实指纹：indexInBeatmap%4 → pear/grapes/apple/orange（Fruit.GetVisualRepresentation） ---
  // `hud-progress` 是累计判定数：谱面顺序 pear→grapes→apple→orange→hyperTrigger→hyperFarTarget，
  // 采样第 N 个果实时，前面 N-1 个应该都已经判定过——`expectedPriorJudged` 必须按这个顺序累计，
  // 不能沿用单物件谱面那条"恒为 0"的判据（云端 39cc2 首跑实测踩过这个坑，见函数头注释）。
  const pear = await sampleQuadrantFingerprint(page, test.info(), MEGA_TIMES.pear, 0)
  expectFingerprint(pear, FRUIT_PATTERNS.pear, 'idx0(pear)')
  const grapes = await sampleQuadrantFingerprint(page, test.info(), MEGA_TIMES.grapes, 1)
  expectFingerprint(grapes, FRUIT_PATTERNS.grapes, 'idx1(grapes)')
  const apple = await sampleQuadrantFingerprint(page, test.info(), MEGA_TIMES.apple, 2)
  expectFingerprint(apple, FRUIT_PATTERNS.apple, 'idx2(apple)')
  const orange = await sampleQuadrantFingerprint(page, test.info(), MEGA_TIMES.orange, 3)
  expectFingerprint(orange, FRUIT_PATTERNS.orange, 'idx3(orange)')

  // --- 2. 接盘尺寸/锚点：t=0 时刻，接盘静止在 playfield 正中，未 hyperdash（白色） ---
  {
    const stageBox = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const rect = el.getBoundingClientRect()
      return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
    })
    const transform = computeTransform(stageBox.width, stageBox.height)
    const predictedPos = toCanvas(transform, 256, CATCHER_LINE_Y)
    const centerX = Math.round(stageBox.left + predictedPos.x)
    const centerY = Math.round(stageBox.top + predictedPos.y)

    await seekToTrackTimeForScreenshot(page, 0)
    // 39c 修复轮 7g：改用 `screenshotWithCatcherPresent()`——同一张 PNG 里先确认接盘在场（专认
    // 接盘形状），不在就重截。
    const png = await screenshotWithCatcherPresent(page, test.info(), 'mega-catcher-box')
    const decoded = decodePng(png)
    const backgroundPx = decoded.getPixel(5, 5)
    const box = await scanCatcherBoundingBox(decoded, backgroundPx, centerX, centerY)
    const measuredWidth = box.right - box.left
    const measuredHeight = box.bottom - box.top
    const expected = expectedCatcherSizePx(transform.scale, 4)

    test.info().annotations.push({
      type: 'catcher-box',
      description: `t=0: measured=${measuredWidth}x${measuredHeight}px (box top=${box.top} bottom=${box.bottom} left=${box.left} right=${box.right}), expected≈${expected.widthPx.toFixed(1)}x${expected.heightPx.toFixed(1)}px, predictedCenter=(${centerX},${centerY}), centrePixel=${JSON.stringify(box.centrePixel)}`,
    })

    // 尺寸：允许 ±25% 容差（antialiasing/取整），但足以把"拉伸到判定盘宽"（约 5 倍大）这条旧缺陷
    // 精确挡在容差之外。
    expect(measuredWidth, `接盘宽度应该按原生贴图尺寸换算（约 ${expected.widthPx.toFixed(1)}px），不是拉伸到判定盘宽`).toBeGreaterThan(expected.widthPx * 0.75)
    expect(measuredWidth).toBeLessThan(expected.widthPx * 1.25)
    expect(measuredHeight, `接盘高度应该保持原生宽高比（约 ${expected.heightPx.toFixed(1)}px）`).toBeGreaterThan(expected.heightPx * 0.75)
    expect(measuredHeight).toBeLessThan(expected.heightPx * 1.25)

    // 锚点：64×32 原生贴图，anchorY=16/32=0.5——判定线（预测中心点）应该落在测得包围盒的纵向
    // 中点附近，不是顶部或底部（核实报告第 1 轮复核第 3 条：修复轮 1 的轴向错误会把这个比例
    // 算成 ~25%，而不是这里断言的 ~50%）。
    const lineDepthFraction = (centerY - box.top) / Math.max(1, measuredHeight)
    expect(lineDepthFraction, `判定线应该落在接盘包围盒纵向约 50% 处，实际 ${(lineDepthFraction * 100).toFixed(1)}%`).toBeGreaterThan(0.35)
    expect(lineDepthFraction).toBeLessThan(0.65)

    // 未 hyperdash：接盘应为白色（贴图本身无彩色，tint=0xffffff）。
    expect(box.centrePixel[0]).toBeGreaterThan(200)
    expect(box.centrePixel[1]).toBeGreaterThan(200)
    expect(box.centrePixel[2]).toBeGreaterThan(200)
  }

  // --- 3. hyperdash 果实光晕：idx4 落下途中（未判定），光晕比底色贴图大 20%，应该在"底色半径外、
  //     光晕半径内"这个环形区域里显现皮肤 HyperDashFruit 色 ---
  {
    const stageBox = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const rect = el.getBoundingClientRect()
      return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
    })
    const transform = computeTransform(stageBox.width, stageBox.height)
    const targetMs = MEGA_TIMES.hyperTrigger - 400
    // 39c 修复轮 7d：与 `sampleQuadrantFingerprint` 同一条纪律（见该函数头注释）——扫描起点改用
    // `SPAWN_Y`，不用 `fallPositionY(...,targetMs,...)` 预测的"这一刻的中心位置"。本节后面
    // `actualCenterY = runStart + radiusPx` 把 `runStart` 当成物件顶边来算中心点，暂停态下 seek
    // 没有漂移余量时，`fallPositionY` 预测出的就是中心本身，扫描从中心开始只会扫到下半部分，会让
    // `actualCenterY` 算出偏低的假中心，进而带偏后面的光晕宽度/环采样点。
    const startPos = toCanvas(transform, HYPER_TRIGGER_X, SPAWN_Y)
    const endPos = toCanvas(transform, HYPER_TRIGGER_X, CATCHER_LINE_Y)
    const centerX = Math.round(stageBox.left + startPos.x)
    const clientYStart = Math.round(stageBox.top + startPos.y)
    const clientYEnd = Math.round(stageBox.top + endPos.y)
    const radiusPx = kindRadius('fruit', 4) * transform.scale

    // idx4（hyperTrigger）之前的 4 个果实（pear/grapes/apple/orange）都已经判定过。
    const png = await seekAndScreenshotBeforeJudged(page, targetMs, test.info(), 4)
    const decoded = decodePng(png)
    const backgroundPx = decoded.getPixel(5, 5)
    const isForeground = (x: number, y: number): boolean => colourDistance(decoded.getPixel(x, y), backgroundPx) > 150

    // 用底色贴图（idx4 是 pear 图案，四象限全不透明）在中心列做列扫描找到真实顶部（`SPAWN_Y` 起点
    // 保证不会跳过真正的顶边，见上面新注释）。
    const RUN_MIN_LENGTH = 3
    let runStart = -1
    let runLength = 0
    for (let y = clientYStart; y <= clientYEnd; y++) {
      if (isForeground(centerX, y)) {
        if (runLength === 0) runStart = y
        runLength++
        if (runLength >= RUN_MIN_LENGTH) break
      } else {
        runLength = 0
        runStart = -1
      }
    }
    if (runLength < RUN_MIN_LENGTH) {
      throw new Error(`hyper-glow: 中心列扫描（x=${centerX}，y∈[${clientYStart},${clientYEnd}]）没有找到 idx4 的底色贴图，可能压根没画出来`)
    }
    const actualCenterY = Math.round(runStart + radiusPx) // 底色包围盒的纵向中点（真实位置，不是预测值）。

    // 环形宽度采样：不只测一个点的颜色（云端首跑实测这个环只有约 5 画布像素宽，贴图缩放的线性
    // 插值边缘模糊几乎能吃掉整条环——第二轮实测 ringPixel=[181,...]，是"红色光晕(alpha 0.7 加法
    // 混合到黑背景 ≈10+255*0.7≈188)"与"背景"的混合，不是采样点选错，而是这条环本身就窄），改成
    // 量整行的前景总宽度：有光晕时应该明显比 `2×radiusPx`（纯底色贴图宽度）更宽，宽出的比例应该
    // 接近 `HYPER_SPRITE_SCALE`（1.2）。
    let leftEdge = centerX
    while (leftEdge > centerX - radiusPx * 2 && isForeground(leftEdge - 1, actualCenterY)) leftEdge--
    let rightEdge = centerX
    while (rightEdge < centerX + radiusPx * 2 && isForeground(rightEdge + 1, actualCenterY)) rightEdge++
    const measuredWidthPx = rightEdge - leftEdge
    const baseWidthPx = radiusPx * 2
    test.info().annotations.push({
      type: 'hyper-glow-width',
      description: `idx4 falling at targetMs=${targetMs}: runStart=${runStart}, actualCenterY=${actualCenterY}(predicted was ${clientYStart}), measuredWidthPx=${measuredWidthPx}, baseWidthPx(no-glow)=${baseWidthPx.toFixed(1)}, ratio=${(measuredWidthPx / baseWidthPx).toFixed(2)}`,
    })
    // 有光晕：整行前景宽度应该明显 > 纯底色贴图宽度（`HYPER_SPRITE_SCALE`=1.2，留够容差防
    // antialiasing/取整误差，但足以把"光晕完全没画"（比例≈1.0）挡在容差之外）。
    expect(measuredWidthPx, `idx4 携带 hyperDashTarget，光晕应该让整行前景宽度明显超过纯底色贴图宽度 ${baseWidthPx.toFixed(1)}px，实测 ${measuredWidthPx}px`).toBeGreaterThan(
      baseWidthPx * 1.08,
    )

    // 颜色：环上采样点应该显现皮肤 `HyperDashFruit` 色（[120,0,200] 紫）——`LegacySkinLayer.
    // getConfig` 已经接上 `[CatchTheBeat]` 三色（39c 修复轮 2 追加，team-lead 2026-09-23 授权，
    // 见 `src/skin/import/LegacySkinLayer.ts` 的 `CATCH_COLOUR_CONFIG_KEYS` 头注释），
    // `resolveHyperDashColours()` 不再恒回落默认红。加法混合（`hyperSprite.blendMode='add'`）+
    // alpha 0.7 叠到深色背景上，蓝色分量应该明显盖过红色分量（紫色 B=200 远大于 R=120，
    // 而默认红 [255,0,0] 是反过来的 R 远大于 B）——用这个方向性区分"真的读到了皮肤紫色"还是
    // "仍然是默认红"，比直接比对绝对 RGB 数值更抗 antialiasing/混合误差。
    const ringX = Math.round(centerX + radiusPx * 1.1)
    const ringPixel = decoded.getPixel(ringX, actualCenterY)
    test.info().annotations.push({
      type: 'hyper-glow-ring-colour',
      description: `ring@(${ringX},${actualCenterY})=${JSON.stringify(ringPixel)}——蓝色分量应明显高于红色分量（皮肤 HyperDashFruit=${JSON.stringify(HYPER_FRUIT_RGB)}，不是默认红 [255,0,0]）`,
    })
    expect(ringPixel[2], `光晕环应该比红色分量更偏蓝紫（皮肤 HyperDashFruit=${JSON.stringify(HYPER_FRUIT_RGB)}）：${JSON.stringify(ringPixel)}`).toBeGreaterThan(ringPixel[0] + 20)
    expect(ringPixel[0], `光晕环不应该显现默认红回落（红色分量不该明显盖过蓝色）：${JSON.stringify(ringPixel)}`).toBeLessThan(ringPixel[2])
  }

  // --- 4. hyperdash 接盘变色：idx4 已判定（接住），isHyperDashing 应为 true，接盘应变色 ---
  {
    const stageBox = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const rect = el.getBoundingClientRect()
      return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
    })
    const transform = computeTransform(stageBox.width, stageBox.height)
    // 39c 修复轮 3（e2e 调试实测发现，云端复核抓到的真实回归）：采样点不能再取接盘正中心（osu!x=256）
    // ——修复轮 3 把果实显示半径从旧版写死的 16 osu!px 改成官方公式（CS4 下约 36.5 osu!px，见
    // `kindRadius` 头注释），idx4（x=296）判定后的淡出视觉半径随之涨了一倍多，几何上必然吃进接盘
    // 右侧：接盘视觉半宽（约 12.8 osu!px）+ 淡出视觉半径（约 36.5 osu!px）在 idx4 能落的最大可捕获
    // x（`catchHalfWidth(4)`≈48.7，即 x≤304.7）下仍然有重叠——把 `HYPER_TRIGGER_X` 推到可捕获范围
    // 上限也无法消除重叠（304.7-36.5=268.2 仍小于接盘右边缘 268.8），这不是"数值没调够"，是这两个
    // 半径在当前正确公式下对这份 x=296 谱面必然相交。真正干净的做法是把采样点挪到接盘左侧（idx4 在
    // 接盘右边，重叠只吃掉接盘右半）——接盘左边缘在 osu!x≈243.2，重叠区从 osu!x≈259.5 开始，干净区间
    // 是 [243.2, 259.5)，取中点附近的 250（两侧各留约 7-10 osu!px 抗锯齿容差）。
    const pos = toCanvas(transform, 250, CATCHER_LINE_Y)
    const centerX = Math.round(stageBox.left + pos.x)
    const centerY = Math.round(stageBox.top + pos.y)

    // **不能等到 idx5 判定之后再采样**：idx5（x=8，远离接盘）经实测是在 trackTime 到达它自己的
    // objectTime（`MEGA_TIMES.hyperFarTarget`=12230，即 `hyperTrigger+230`）那一刻附近就近乎瞬时
    // 判定的（catch 模式的果实判定是"越过接盘线"触发，没有 osu!/taiko 那种独立命中窗口），官方
    // `Catcher.OnNewResult`——本仓镜像在 `CatchRuleset.judge()` 的 `if (o.kind==='fruit'||
    // o.kind==='droplet')` 分支——判定发生时会重算 hyperdash 状态，把 idx4 刚触发的状态覆盖掉。
    //
    // 39c 修复轮 6：如果要求采样点落在"渐变完全跑完"（`HYPER_DASH_TRANSITION_DURATION_MS`=180ms
    // 之后）到"idx5 判定"（230ms）之间，可用窗口只有 30ms 宽；而 `seek→screenshot` 这条 IPC/GPU
    // 回读链路本身的真实耗时会让"seek 目标"与"截图那一刻的真实谱面时间"之间产生几十到 200+ms 的
    // 不可预测漂移（实测数据：`.tmp/39cc-fix6-e2e-run4.log`、`run5.log`）——30ms 窗口比这条链路自己
    // 的抖动还窄，纯靠调 seek 目标或插入 `waitForTimeout` 都赌不赢（`run4` 用"漂移多少就再 seek
    // 多少"链式收敛，第二次 seek 反而比第一次多漂 188ms；`run5` 改成"seek 一次 + 原地 wait 补足 +
    // 再截图"，`wait` 本身很准，但随后 `page.screenshot()` 这一步单独又带上了平均约 160ms、不可预判
    // 的额外墙钟开销，两版都在 5 次重试内全灭）。
    //
    // 真正的出口是**不需要这么窄的窗口**：渐变曲线的精确逐点数值已经由单测
    // `CatchPlayfieldRenderer.test.mts` 的 `hyperDashCatcherTint` 中途取值用例独立锁死（不依赖
    // 任何真实时钟/截图），这条 e2e 只需要证明"生产环境里颜色确实在接盘上跟着变、不是卡死在白色"这条
    // 接线，不需要重新验证 OutQuint 曲线本身在哪个精确 ms 达到哪个精确色值。官方 OutQuint 公式
    // `1-(1-t)^5`（`t=elapsed/180`）在 `t≈0.45`（elapsed≈81ms）就已经到 95%（对应 blue≈13），
    // 在 elapsed=100ms（t≈0.556）时 blue≈(1-(1-0.556)^5)*255 的补值≈4——早已经落进下面 ±30 的容差；
    // 反过来 elapsed=50ms 时 blue≈50（超出容差），与本轮 run1 `.tmp/39cc-fix1-baseline1.log`
    // 附近实测的 blue=51 精确吻合，证实这套换算是对的。取 100ms 做验收下限（比刚好过线的 81ms 多留
    // ~20ms 抗锯齿/取整余量），窗口从 30ms 放宽到 [100,230) 共 130ms，配合"只 seek 一次到锚点、立刻
    // 截图，不链式二次 seek、不插入人工等待"（避免再引入一次不可控的 IPC 抖动）足够稳定命中；
    // 真落在 idx5 判定之后（`judgedCount===6`）就整轮重来，换一次独立的墙钟抖动样本。
    //
    // 39c 修复轮 7d：上面几版都在跟"seek→screenshot 之间真实时间会继续流逝"这个竞态肉搏——team-lead
    // 裁定后改用 `pauseGameplay()`（本测试开头已调过一次）：暂停态下 `seekToTrackTimeForScreenshot`
    // 是纯同步重放，seek 到 `hyperTrigger+150`（150ms 是先前几轮验证过的安全窗口中点，落在
    // [100,230) 内）之后 `trackTimeMs` 精确停在那一点，不会在截图前后继续漂移——不再需要探针 +
    // `waitForTimeout` 原地补足 + 二次读诊断这一整套补偿，单次 seek+读态+截图即可。
    const targetMs = MEGA_TIMES.hyperTrigger + 150
    await seekToTrackTimeForScreenshot(page, targetMs)
    const finalDiag = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="hud-progress"]') as HTMLElement | null
      const text = el?.textContent ?? ''
      const match = text.match(/^(\d+)\s*\//)
      const w = window as unknown as { __owGameplayRuleset?: () => { currentTrackTimeMs: number | null } | null }
      return { judgedCount: match ? Number(match[1]) : NaN, trackTimeMs: w.__owGameplayRuleset?.()?.currentTrackTimeMs ?? NaN }
    })
    // 39c 修复轮 7g：改用 `screenshotWithCatcherPresent()`（采样点在 osu!x=250，不是默认 256，
    // 见上面这一节的选点理由）——同一张 PNG 里先确认接盘在场，不在就重截。
    const shot = await screenshotWithCatcherPresent(page, test.info(), 'mega-hyperdash-colour', 250)
    const elapsedSinceTrigger = finalDiag.trackTimeMs - MEGA_TIMES.hyperTrigger
    test.info().annotations.push({
      type: 'hyperdash-catcher-colour-read',
      description: `暂停态确定性读数：targetMs=${targetMs} trackTimeMs=${finalDiag.trackTimeMs} judgedCount=${finalDiag.judgedCount} elapsedSinceTrigger=${elapsedSinceTrigger.toFixed(1)}ms（需要 judgedCount=5 即 idx5 仍未判定）`,
    })
    if (finalDiag.judgedCount !== 5) {
      throw new Error(
        `hyperdash 接盘变色：judgedCount=${finalDiag.judgedCount}，期望 5（idx5 仍未判定）——暂停态下 seek 是确定性的，这不是竞态，是 targetMs 本身需要重新核对（idx5 的判定时刻是否真的晚于 ${targetMs}）。`,
      )
    }
    const decoded = decodePng(Buffer.from(shot))
    const catcherPixel = decoded.getPixel(centerX, centerY)
    test.info().annotations.push({
      type: 'catcher-hyperdash-colour',
      description: `真实 trackTimeMs=${finalDiag.trackTimeMs}: catcherPixel=${JSON.stringify(catcherPixel)}——接盘贴图是纯白（255,255,255），乘皮肤 HyperDash=${JSON.stringify(HYPER_CATCHER_RGB)} tint 应该原样显现该色（不透明贴图，无需考虑背景混合）。`,
    })
    // 39c 修复轮 7i（changedExistingAssertions，核实方 `.tmp/39cc-verify-r9.md` 第 1/2 节）：7h 曾经
    // 只留 R<30 一条断言——核实方证伪：这个采样点的宽松探针（`screenshotWithCatcherPresent(...,250)`）
    // 确认到的其实是正在淡出的 idx4 果实（107px 包围盒），从没真正确认过接盘在场，接盘黑/没画/贴图
    // 路径没画/R↔B 换序时 R<30 全部 silently pass，是判别力倒退，不是"不低于旧判据"（那句话已删）。
    //
    // 三条断言逐条按残影模型手算阈值（`HYPER_CATCHER_RGB=[0,180,255]`，"单帧确定性采样"下残影只有
    // 一条 hyperdashing 残影 `alpha=0.4` 起始值在场——`buildFixtureCatchOskMega` 已配
    // `HyperDashAfterImage:0,0,0`，afterimage 那一条贡献恒为 0，不需要叠加）：
    //   - R<30：HEAD 基线 R=0（无残影代码）；19b 基线 R=0+0.4×0=0（残影同色，R 分量也是 0）；
    //     默认红回落/R↔B 换序两种缺陷下 R=255——30 的容差只是给 antialiasing 留量，255 与 0 之间
    //     天差地别，任何合理容差都分得开。
    //   - G>HYPER_CATCHER_RGB[1]-30=150：HEAD 基线 G=180>150；19b 基线 G=180+0.4×180=252>150；
    //     接盘黑/没画/贴图路径没画：HEAD 下 G=0<150（背景色或纯黑），19b 下 G=0+0.4×180=72<150——
    //     两种环境都能压过 150 这条线，明确变红。
    //   - B>225：HEAD 基线 B=255>225；19b 基线 B=255+0.4×255=357→裁到 255>225（残影只能叠加、
    //     8-bit 顶格裁剪，不会把这条阈值顶穿）；G↔B 换序：渲染出 B=180<225，明确变红；
    //     R↔B 换序：渲染出 B=0<225，同样变红（与 R 判据形成双重覆盖）；接盘黑/没画：B≈0<225。
    //   三条两两不等，任意一对通道互换都至少破坏其中一条（G↔B 破 B；R↔B 破 R 与 B 两条）——堵上
    //   核实方指出的"旧值 R=B=0 换序测不出"这个盲区。
    //   ⚠️ 连续播放（不经过"seek→暂停"这条单帧确定性路径）时残影会随时间持续叠加到饱和，G 的下限
    //   算式（"只有一条 alpha=0.4 的残影"）在那种场景下不成立，G 下限会失去判别力（不会假红，只是
    //   测不出真正的缺陷）——谁把这条测试改成连续播放采样，必须同时重新核算这三条阈值。
    expect(catcherPixel[0], `R 通道：接盘应该显现皮肤 HyperDash 色 R=${HYPER_CATCHER_RGB[0]}（残影对 R 的贡献恒为 0，见头注释算式），不应该接近默认红回落/R↔B 换序的 R=255，实际 ${JSON.stringify(catcherPixel)}`).toBeLessThan(HYPER_CATCHER_RGB[0] + 30)
    expect(catcherPixel[1], `G 通道下限：即使残影把 G 抬高，也不应该跌破"接盘黑/没画/贴图路径没画"对应的低值——算式见上方注释，实际 ${JSON.stringify(catcherPixel)}`).toBeGreaterThan(HYPER_CATCHER_RGB[1] - 30)
    expect(catcherPixel[2], `B 通道下限：皮肤色 B=255 已经顶格，残影叠加会被裁剪不会往下掉；G↔B 或 R↔B 换序都会让 B 明显低于 225，实际 ${JSON.stringify(catcherPixel)}`).toBeGreaterThan(225)
  }

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------
// 修复轮 3：@2x / Version 门控新旧接盘 / 接盘动画帧 / overlay / CS 缩放果实——核实报告第 2 轮
// 复核点名的五项独立证据，各自独立皮肤/独立 test()，不与上面已经绿的用例共用夹具（见夹具段落
// 头注释）。
// ---------------------------------------------------------------------

/** 接盘的真实渲染包围盒内取三个象限采样点，判读"渲染出来的是哪张象限编码贴图"——与
 *  `sampleQuadrantFingerprint`（果实下落专用）同一套判据，但从 `scanCatcherBoundingBox` 量出的
 *  真实包围盒取点，不依赖果实的下落/淡出时序。调用前必须先 `scanCatcherBoundingBox` 拿到盒子。 */
function sampleBoxQuadrantFingerprint(
  decoded: { getPixel: (x: number, y: number) => [number, number, number, number] },
  backgroundPx: [number, number, number, number],
  box: { top: number; bottom: number; left: number; right: number },
): { tr: boolean; bl: boolean; br: boolean } {
  const isFg = (x: number, y: number): boolean => colourDistance(decoded.getPixel(x, y), backgroundPx) > 150
  const w = box.right - box.left
  const h = box.bottom - box.top
  const topY = Math.round(box.top + h * 0.25)
  const bottomY = Math.round(box.top + h * 0.75)
  const trX = Math.round(box.left + w * 0.75)
  const blX = Math.round(box.left + w * 0.25)
  const brX = trX
  return { tr: isFg(trX, topY), bl: isFg(blX, bottomY), br: isFg(brX, bottomY) }
}

function predictedCatcherCentre(stageBox: { width: number; height: number; left: number; top: number }): { centerX: number; centerY: number; transform: { originX: number; originY: number; scale: number } } {
  const transform = computeTransform(stageBox.width, stageBox.height)
  const pos = toCanvas(transform, 256, CATCHER_LINE_Y)
  return { centerX: Math.round(stageBox.left + pos.x), centerY: Math.round(stageBox.top + pos.y), transform }
}

/** 39c 修复轮 3（e2e 调试实测发现）：`scanCatcherBoundingBox` 从预测中心点沿横/纵两条穿心线各自
 *  独立扩展——对满幅不透明贴图（mega/@2x 夹具）成立，但对象限编码贴图会踩坑：接盘 `anchor.x`
 *  恒为 0.5，预测中心点的 X 天然落在左右象限的分界线上，纵向扫描线因此整条线都在右半（`tr`/`br`）
 *  或都在左半，一旦这半边对应的象限是编码成透明的那个（比如 `RYUUTA_PATTERN` 的 `tr=false`），
 *  纵向扫描会在越过分界线的第一步就撞上透明像素，`top`/`bottom` 完全扩展不出去，量出的包围盒被
 *  拦腰截断——`sampleBoxQuadrantFingerprint` 再用这个错误的盒子算象限采样点，读到别的象限去了
 *  （Version 门控/动画帧两条测试因此读错，e2e 复核抓到）。
 *
 *  这里换一条不依赖扫描的路径：接盘尺寸/锚点已经由 @2x 测试独立验证过公式成立
 *  （`expectedCatcherSizePx`），象限测试本身不是在测尺寸，直接用公式反推包围盒边界，
 *  象限采样点自然落在各自象限中心，不会再撞见"扫描线正好卡在透明象限"这类边界问题。 */
function predictedCatcherBox(centerX: number, centerY: number, transformScale: number): { top: number; bottom: number; left: number; right: number } {
  const expected = expectedCatcherSizePx(transformScale, 4)
  return {
    left: centerX - expected.widthPx / 2,
    right: centerX + expected.widthPx / 2,
    top: centerY - expected.heightPx / 2,
    bottom: centerY + expected.heightPx / 2,
  }
}

async function getStageBox(page: Page): Promise<{ width: number; height: number; left: number; top: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

test('catch 模式（修复轮 3）：@2x 接盘贴图的显示尺寸/锚点与非 @2x 版本相同，不是原生像素的两倍', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatchOsk2x())
  await importOszAndStart(page, buildFixtureCatchOszSingle(4, -7))
  await pauseGameplay(page, test.info())

  const stageBox = await getStageBox(page)
  const { centerX, centerY, transform } = predictedCatcherCentre(stageBox)
  await seekToTrackTimeForScreenshot(page, 0)
  const decoded = decodePng(await screenshotWithCatcherPresent(page, test.info(), '2x-catcher-box'))
  const backgroundPx = decoded.getPixel(5, 5)
  const box = await scanCatcherBoundingBox(decoded, backgroundPx, centerX, centerY)
  const measuredWidth = box.right - box.left
  const measuredHeight = box.bottom - box.top
  // 预期值与非 @2x 版本共用同一个 `expectedCatcherSizePx(transform.scale, 4)`——128×64 的 @2x
  // 贴图换算出的显示尺寸应该与 64×32 的普通贴图完全相同，这正是这条测试要证明的事。
  const expected = expectedCatcherSizePx(transform.scale, 4)
  test.info().annotations.push({
    type: 'catcher-2x-box',
    description: `measured=${measuredWidth}x${measuredHeight}px, expected≈${expected.widthPx.toFixed(1)}x${expected.heightPx.toFixed(1)}px（与非 @2x 版本同一份期望值）`,
  })
  expect(measuredWidth, `@2x 贴图（128px 原生宽）显示尺寸应该按 ScaleAdjust=2 折算，约 ${expected.widthPx.toFixed(1)}px，不是两倍`).toBeGreaterThan(expected.widthPx * 0.75)
  expect(measuredWidth).toBeLessThan(expected.widthPx * 1.25)
  expect(measuredHeight).toBeGreaterThan(expected.heightPx * 0.75)
  expect(measuredHeight).toBeLessThan(expected.heightPx * 1.25)
  const lineDepthFraction = (centerY - box.top) / Math.max(1, measuredHeight)
  expect(lineDepthFraction, `@2x 贴图的锚点分数也要按同一个 ScaleAdjust 折算，判定线应该仍在包围盒纵向约 50% 处，实际 ${(lineDepthFraction * 100).toFixed(1)}%`).toBeGreaterThan(0.35)
  expect(lineDepthFraction).toBeLessThan(0.65)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('catch 模式（修复轮 3）：[General] Version 门控新旧接盘——Version<2.3 优先旧式 ryuuta，>=2.3 优先新式；未声明时按官方默认 1.0（等价 <2.3）', async ({ page }) => {
  // 预算（DEBTS D47，2026-10-04 05b 关票修复轮 item 5）：按**实测**定，导航不改。本用例 4 次 `gotoSongSelect`
  // （开头 1 次 + 每个 Version 场景收尾各 1 次）；05b 把首屏换成 Intro → 主菜单后每次约 4.7–5.0 s
  // （全量回归 `.tmp/05b-full/batch2-steps.jsonl`：5012/4739/4727/4656 ms，合计 19.1 s），HEAD 旧导航下整条
  // 用例只要 6.4 s（`headbase-steps.jsonl`，旧导航每次约 0.4 s）。
  // 实测用时：全量回归 25.1 s（远端 load 11–27）；槽位 `05b-close` 连跑 3 次 26.1 / 25.9 / 25.6 s（load 9–14）
  // ⇒ 最大 26.1 s，离默认 30 s 只剩 3.9 s，不到一次导航。
  // 预算 = 最大实测 × 1.35（云端负载余量，与 `05b-menu-kiai-visualiser.spec.ts:101` 同一口径）= 35.2 s ⇒ 36 s。
  //
  // 02g D261 重定（2026-10-22）：本机（RDP 会话、D3D11 硬件渲染）上同一条用例的实测落在 21–36 s 之间，36 s 被吃光过——
  // 2026-10-20 下午（`16c-evidence/S4b-seg2`）：`ab39c-*` 12 次里 9 次超时（读数停在 36.2–36.3 s，真实时长只知道 ≥ 它）、过的 3 次 33.4–34.4 s；`x3` 34.6 / 超时 / 33.4 s；`main-x3` 32.6 / 31.4 / 32.0 s。
  // 那一天的原因没有查到。02g 在 10-22 空闲机器上读到 25.7–29.0 s（rAF 帧长 31.2–31.3 ms，与上午相同；同一天帧长在 31.2 与 32.7 ms 之间跳过，各 3 次的均值只差约 5%）。
  // 受控的外部 CPU 忙等能把用时推回 33 s 以上：32 个逻辑核里 0 / 4 / 8 / 16 个忙等进程，总时长 25.7–29.0 / 27.5–28.5 / 29.8–32.7 / 33.0 与两次 36.0 s 超时。
  // 但 10-20 下午不是这种争用：vite 自报的构建时间当天全天 1.16–1.48 s，16 个忙等进程下是 1.87–2.72 s（空闲 1.25–1.32 s）。
  // 总时长里 18.7–20.8 s 是 4 次 `gotoSongSelect` 的固定墙钟（Intro 约 3.37 s + 主菜单展开约 1.1 s：后 3 次每次 4.6–4.8 s，与 D47 的读数一致，不随负载变；第 1 次 4.7–6.9 s 含浏览器冷启动），
  // 会随负载涨的是其余的导入/起播/截图（空闲 5.8–7.6 s；16 个忙等时 11.4–14.6 s，其中两次超时的在第 4 次导航中途被截断）。⇒ 预算按本机见过的最大实测重算：
  // 最大实测 ≥ 36.3 s（超时被截断的读数，下界）× 1.35 = 49.0 s ⇒ 50 s。这是挂死保护，不是被测性质，没有放宽任何断言。
  test.setTimeout(50_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 184：谱面只导入一次（三个场景用同一份），每个场景换皮肤后从列表里开局，局间暂停菜单「退出」回选歌页，不整页刷新（原先每次刷新 ≈ 5 s，远端整条 37–40 s，贴着 50 s 预算的 80%）。
  const VERSION_GATE_VERSION = 'VerGateX'
  await importOszBatch(page, [{ name: 'fixture-39c-version-gate.osz', buffer: buildFixtureCatchOszSingle(4, -8, VERSION_GATE_VERSION) }])

  async function checkOnce(version: number | null, expectedPattern: readonly [boolean, boolean, boolean, boolean], label: string): Promise<void> {
    await importSkinViaSettings(page, buildFixtureCatchOskVersion(version))
    await startImportedDifficulty(page, { set: `39c Catch Single ${VERSION_GATE_VERSION}`, version: VERSION_GATE_VERSION })
    await pauseGameplay(page, test.info())
    const stageBox = await getStageBox(page)
    const { centerX, centerY, transform } = predictedCatcherCentre(stageBox)
    await seekToTrackTimeForScreenshot(page, 0)
    const decoded = decodePng(await screenshotWithCatcherPresent(page, test.info(), `version-catcher-fingerprint(${label})`))
    const backgroundPx = decoded.getPixel(5, 5)
    const box = predictedCatcherBox(centerX, centerY, transform.scale)
    const fingerprint = sampleBoxQuadrantFingerprint(decoded, backgroundPx, box)
    test.info().annotations.push({ type: 'catcher-version-fingerprint', description: `${label}: box=${JSON.stringify(box)} fingerprint=${JSON.stringify(fingerprint)}` })
    expectFingerprint(fingerprint, expectedPattern, label)

    // 每个 Version 场景都要导入一份新皮肤——不等游玩自然结束（单物件谱面从 t=0 播到结束要真实
    // 等满 9 秒音频时长，三个场景累加起来太慢），暂停菜单「退出」回选歌页：
    // 下一次 `importSkinViaSettings` 会用新皮肤整个替换掉它，不是合并。
    await quitToSongSelect(page)
  }

  await checkOnce(2.0, RYUUTA_PATTERN, 'Version=2.0（<2.3）应该显示旧式 ryuuta')
  await checkOnce(2.5, IDLE_PATTERN, 'Version=2.5（>=2.3）应该显示新式 idle')
  await checkOnce(null, RYUUTA_PATTERN, '未声明 Version 时官方默认 1.0（<2.3），应该显示旧式 ryuuta')

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('catch 模式（修复轮 3）：接盘动画帧按谱面时间循环播放两帧，不回落单帧或无皮肤的 Argon 接盘', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatchOskFrames())
  await importOszAndStart(page, buildFixtureCatchOszSingle(4, -9))
  await pauseGameplay(page, test.info())

  const stageBox = await getStageBox(page)
  const { centerX, centerY, transform } = predictedCatcherCentre(stageBox)
  const box = predictedCatcherBox(centerX, centerY, transform.scale)

  // 没有 `[General] AnimationFramerate` ⇒ 官方 `getFrameLength` 回落 `1000/帧数`=500ms 一帧
  // （`catcherFrameLengthMs` 头注释）：t=100 应该在第 0 帧（floor(100/500)=0），t=600 应该在
  // 第 1 帧（floor(600/500)=1）。
  async function sampleFrameAt(targetMs: number): Promise<{ tr: boolean; bl: boolean; br: boolean }> {
    await seekToTrackTimeForScreenshot(page, targetMs)
    const decoded = decodePng(await screenshotWithCatcherPresent(page, test.info(), `catcher-frame(${targetMs})`))
    const backgroundPx = decoded.getPixel(5, 5)
    return sampleBoxQuadrantFingerprint(decoded, backgroundPx, box)
  }

  const frame0 = await sampleFrameAt(100)
  expectFingerprint(frame0, FRAME0_PATTERN, 't=100（第 0 帧）')
  const frame1 = await sampleFrameAt(600)
  expectFingerprint(frame1, FRAME1_PATTERN, 't=600（第 1 帧）')

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('catch 模式（修复轮 3）：果实 overlay 叠在底色贴图之上、不吃连击色 tint', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatchOskOverlay())
  await importOszAndStart(page, buildFixtureCatchOszSingle(4, -10))
  await pauseGameplay(page, test.info())

  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const targetMs = 8000 - 400

  // 39c 修复轮 3（e2e 调试实测发现）：单点预测采样对下落物件不可靠——`seekToTrackTime()` 之后到
  // `page.screenshot()` 之间仍有真实墙钟耗时，物件按真实时钟继续下落，预测点可能落空到背景里
  // （`sampleFruitPixel` 头注释详述过同一个问题，云端复核在这条测试上也实测复现过：单点采样偶发
  // 采到纯背景色）。改成列扫描找真实落点（与 `sampleFruitPixel` 同一条方法论），不假设预测点就是
  // 物件所在位置。
  const yStart = fallPositionY(8000, targetMs, FALL_AR9)
  const yEnd = fallPositionY(8000, 8000, FALL_AR9) // = CATCHER_LINE_Y，物件判定前的最晚可能落点
  const startPos = toCanvas(transform, 256, yStart)
  const endPos = toCanvas(transform, 256, yEnd)
  const centerX = Math.round(stageBox.left + startPos.x)
  const clientYStart = Math.round(stageBox.top + startPos.y)
  const clientYEnd = Math.round(stageBox.top + endPos.y)

  const png = await seekAndScreenshotBeforeJudged(page, targetMs, test.info())
  const decoded = decodePng(png)
  const backgroundPx = decoded.getPixel(5, 5)
  const isFg = (x: number, y: number): boolean => colourDistance(decoded.getPixel(x, y), backgroundPx) > 150
  const RUN_MIN_LENGTH = 3
  let runStart = -1
  let runLength = 0
  for (let y = clientYStart; y <= clientYEnd; y++) {
    if (isFg(centerX, y)) {
      if (runLength === 0) runStart = y
      runLength++
      if (runLength >= RUN_MIN_LENGTH) break
    } else {
      runLength = 0
      runStart = -1
    }
  }
  if (runLength < RUN_MIN_LENGTH) {
    throw new Error(`overlay 采样：列扫描（x=${centerX}，y∈[${clientYStart},${clientYEnd}]）没有找到连续 ${RUN_MIN_LENGTH} 行前景色，果实可能没有画出来`)
  }
  const centerY = runStart + 2
  const pixel = decoded.getPixel(centerX, centerY)
  test.info().annotations.push({
    type: 'overlay-pixel',
    description: `overlay@(${centerX},${centerY})=${JSON.stringify(pixel)}——期望接近皮肤 overlay 原色 ${JSON.stringify(OVERLAY_RGB)}（绿色分量应该接近 255，不是被连击色 ${JSON.stringify(FIXTURE_COMBO1)} tint 乘暗后的约 170）`,
  })
  // overlay 应该盖住底色、且不吃 tint：绿色分量应该接近 255（未染色），不是 tint 乘暗后的 ~170；
  // 红/蓝分量应该接近 0（overlay 原色是纯绿，不是底色的白×连击色）。
  expect(pixel[1], `overlay 绿色分量应该接近未染色的 255，实际 ${JSON.stringify(pixel)}`).toBeGreaterThan(220)
  expect(pixel[0], `overlay 不应该显现底色的红色分量（连击色 tint 混入的信号）`).toBeLessThan(80)
  expect(pixel[2], `overlay 不应该显现底色的蓝色分量`).toBeLessThan(80)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('catch 模式（修复轮 3）：果实/水滴/香蕉显示半径按 CS 缩放，默认皮肤（Argon 外观）也适用（CS 越大半径越小）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const timer: StepTimer = { steps: [] }
  const testStart = Date.now()
  await installTrackTimeCapture(page)
  await timedStep(timer, 'gotoSongSelect', () => gotoSongSelect(page))

  // 184：两个 CS 的谱面一次导入、同一个页面里连打两局，不再每个 CS 清库 + 导入 + 整页刷新。
  // 远端 4090 上逐步计时（`close-2026-11-14/c-39c.md`）：这条用例原先 ≈ 33 s（过 30 s 用例上限），其中三次整页进选歌页（每次 Intro 3 s + 主菜单点两下）≈ 15 s、
  // 第二局前的清库（按住确认 + 确认框退场）≈ 2.7 s，半径本身的测量（seek + 截图）两局合计 < 1 s。
  // 两个谱面用不同的难度名（`VERSION_BY_CS`），按行里的难度名挑「开始」，所以不需要清库让 `.first()` 唯一；两局之间点暂停菜单的「退出」回选歌页
  // （选歌页留在屏幕栈里，129），不刷新页面。半径的测量与断言原样不动。
  const VERSION_BY_CS: Record<number, string> = { 0: 'VerZeroX', 10: 'VerTenX' }
  await timedStep(timer, 'import 两个谱面', () =>
    importOszBatch(page, [
      { name: 'fixture-39c-cs0.osz', buffer: buildFixtureCatchOszSingle(0, -11, VERSION_BY_CS[0]) },
      { name: 'fixture-39c-cs10.osz', buffer: buildFixtureCatchOszSingle(10, -12, VERSION_BY_CS[10]) },
    ]),
  )

  async function measureDiameter(circleSize: number): Promise<number> {
    const tag = `CS${circleSize}`
    const version = VERSION_BY_CS[circleSize]!
    await timedStep(timer, `${tag}.开始→可暂停`, () => startImportedDifficulty(page, { set: `39c Catch Single ${version}`, version }))
    await timedStep(timer, `${tag}.pauseGameplay`, () => pauseGameplay(page, test.info()))
    const stageBox = await getStageBox(page)
    const transform = computeTransform(stageBox.width, stageBox.height)
    const targetMs = 8000 - 400

    // `scanCatcherBoundingBox`（预测单点向四方向扩展）假设预测中心点落在物件内部——这个假设只对
    // **静止**的接盘成立（类头注释），对下落物件不成立：CS=0 时物件半径（官方公式换算约 54
    // osu!px）比 CS=4 大三倍，预测中心点 `fallPositionY(...,targetMs,...)` 本身可能已经落在物件
    // 内部而不是物件上方（`sampleFruitPixel` 头注释详述的时钟漂移问题，在大半径下更容易反过来
    // 让预测点本来就在物件内、扫不到真正的顶边）——必须把扫描起点提到整条下落轨迹的最高点
    // （`SPAWN_Y`；19h 起存活可到 playfield Y = −200，但本测试的采样时刻 t = 7600 时物件中心在 Y ≈ 46.7、顶边在 SPAWN_Y 之下，这条线仍在物件之上），终点固定在接盘判定线（物件不可能落过这条线还没
    // 判定，`hasHitWindows` 恒 false，见 `CatchRuleset.ts` 头注释），在这段必然覆盖真实位置的
    // 区间内做列扫描找纵向 range，再在纵向中点做横向扩展找左右边——与 `sampleFruitPixel`/
    // `sampleQuadrantFingerprint` 同一条方法论，只是这里需要完整的宽高而不只是"是否命中"。
    const yEnd = fallPositionY(8000, 8000, FALL_AR9) // = CATCHER_LINE_Y，物件判定前的最晚可能落点
    const topPos = toCanvas(transform, 256, SPAWN_Y) // 本测试采样时刻（t = 7600，AR 9）里物件顶边在这条线之下；19h 起存活窗口本身可到 Y = −200（屏外），不影响这里的扫描
    const endPos = toCanvas(transform, 256, yEnd)
    const centerX = Math.round(stageBox.left + topPos.x) // x 不随下落漂移，两个 pos 的 x 相同
    const clientYTop = Math.round(stageBox.top + topPos.y)
    const clientYEnd = Math.round(stageBox.top + endPos.y)

    const png = await timedStep(timer, `${tag}.seek+截图`, () => seekAndScreenshotBeforeJudged(page, targetMs, test.info()))
    const decoded = decodePng(png)
    const backgroundPx = decoded.getPixel(5, 5)
    const isFg = (x: number, y: number): boolean => colourDistance(decoded.getPixel(x, y), backgroundPx) > 150

    const RUN_MIN_LENGTH = 3
    let runStart = -1
    let runLength = 0
    for (let y = clientYTop; y <= clientYEnd; y++) {
      if (isFg(centerX, y)) {
        if (runLength === 0) runStart = y
        runLength++
        if (runLength >= RUN_MIN_LENGTH) break
      } else {
        runLength = 0
        runStart = -1
      }
    }
    if (runLength < RUN_MIN_LENGTH) {
      throw new Error(`measureDiameter(CS=${circleSize}): 列扫描（x=${centerX}，y∈[${clientYTop},${clientYEnd}]）没有找到连续 ${RUN_MIN_LENGTH} 行前景色，物件可能没有画出来`)
    }
    // 继续往下扫真正的下边界——连续 `RUN_MIN_LENGTH` 行背景色才算真正离开物件，防止抗锯齿单像素
    // 误判为边界（与 `sampleFruitPixel` 的 `RUN_MIN_LENGTH` 同一条纪律）。
    let runEnd = runStart + runLength - 1
    let bgRun = 0
    for (let y = runEnd + 1; y <= clientYEnd + 20; y++) {
      if (isFg(centerX, y)) {
        runEnd = y
        bgRun = 0
      } else {
        bgRun++
        if (bgRun >= RUN_MIN_LENGTH) break
      }
    }
    const midY = Math.round((runStart + runEnd) / 2)
    const MAX_HALF_SCAN = 400 // 防跑飞的安全上限，playfield 宽度级别，远超任何合理 CS 下的物件半径
    let left = centerX
    while (left > centerX - MAX_HALF_SCAN && isFg(left - 1, midY)) left--
    let right = centerX
    while (right < centerX + MAX_HALF_SCAN && isFg(right + 1, midY)) right++
    const diameter = ((right - left) + (runEnd - runStart)) / 2
    test.info().annotations.push({
      type: 'fruit-cs-diameter',
      description: `CS=${circleSize}: runStart=${runStart} runEnd=${runEnd} left=${left} right=${right} midY=${midY} diameter≈${diameter.toFixed(1)}px`,
    })

    // 两个 CS 场景都不导入皮肤（画 Argon 外观），不需要等自然播完结算——暂停菜单「退出」直接回选歌页（184：不再整页刷新，见上面的注释）。
    await timedStep(timer, `${tag}.退出回选歌页`, () => quitToSongSelect(page))
    return diameter
  }

  // 不导入任何皮肤——画的是 Argon 外观（19f-b 起，部件尺寸见 `argonPieces.ts`）。这里不预设半径数值：`measureDiameter`
  // 量的是下落果实在截图里的前景像素直径，只断言 CS=10 的直径小于 CS=0 的 0.9 倍、且两者之比落在官方缩放公式
  // `csScaleNoFudge(0) / csScaleNoFudge(10)` 的 ±25% 内，与 `kindRadius`/`kindFallbackRadius` 无关（无皮肤路径与导入贴图路径
  // 自 39c 修复轮 4 起不再共用同一个尺寸公式，见 `CatchPlayfieldRenderer.ts` 类头注释第 7 条），
  // CS=0 与 CS=10 是官方缩放公式的两个极端。
  let diameterCs0: number
  let diameterCs10: number
  try {
    diameterCs0 = await measureDiameter(0)
    diameterCs10 = await measureDiameter(10)
  } finally {
    // 184：每步耗时随用例留在 annotations 里（失败时也写）；报告读它。
    test.info().annotations.push({ type: 'step-timing', description: `total=${Date.now() - testStart}ms; ${timer.steps.map(([l, ms]) => `${l}=${ms}`).join('; ')}` })
  }
  const expectedRatio = csScaleNoFudge(0) / csScaleNoFudge(10)
  const measuredRatio = diameterCs0 / diameterCs10
  test.info().annotations.push({ type: 'fruit-cs-ratio', description: `expectedRatio=${expectedRatio.toFixed(3)} measuredRatio=${measuredRatio.toFixed(3)}` })
  expect(diameterCs10, `CS=10 的果实直径(${diameterCs10.toFixed(1)}px)应该明显小于 CS=0 的(${diameterCs0.toFixed(1)}px)`).toBeLessThan(diameterCs0 * 0.9)
  expect(measuredRatio, `直径比例应该接近官方缩放公式算出的比例 ${expectedRatio.toFixed(3)}`).toBeGreaterThan(expectedRatio * 0.75)
  expect(measuredRatio).toBeLessThan(expectedRatio * 1.25)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------
// 修复轮 4：核实报告第 3 轮复核（opus）推翻两处产品问题——① droplet/tinyDroplet 被误放大到与 fruit
// 同级；② 导入贴图被强行拉伸进 128×CS 的固定盒子，官方按贴图自己的原始显示尺寸画。下面两条测试
// 分别覆盖这两处修复，且都是"改动之后的新一轮"独立证据（不是重跑已有断言）。
// ---------------------------------------------------------------------

/** 39c 修复轮 4：与 `measureDiameter`（CS 缩放测试内联版本，见上）同一条方法论的顶层版本——扫描
 *  起点用 `SPAWN_Y`（物件下落轨迹最高点，必然不会画在这条线以上），终点固定在 `CATCHER_LINE_Y`
 *  （判定前最晚可能落点），列扫描找纵向 range，再在纵向中点做横向扩展找左右边。供果汁流测试的
 *  fruit 头/droplet 两次测量、非标准尺寸贴图测试共用，避免重复这段扫描逻辑。
 *
 *  `minPriorJudged`/`maxPriorJudged`（闭区间）取代单一 `expectedPriorJudged`——云端首跑实测
 *  droplet 这条量出的真实 drift 达 88-150ms+（比本文件其它地方记录的约 49ms 基线更大，网络延迟
 *  波动所致），如果卡死在单一整数上、复用 `seekAndScreenshotBeforeJudged` 的严格相等重试，5 次
 *  全部落在更大的 judgedCount 上、精确重试也救不回来。目标物件在"已出现、还没被判定"这段时间内
 *  本来就有一整段合法的 judgedCount 取值（每多经过一个相邻物件的判定时刻就 +1），量直径这件事本身
 *  不关心具体是哪一个——只要落在这段区间内，测量就有效。区间边界由调用方用真实
 *  `convertBeatmapToCatchObjects` 算好传入（不在这里重新推导）。单一物件谱面（`minPriorJudged
 *  === maxPriorJudged === 0`）退化成旧行为。 */
async function measureFallingObjectDiameter(
  page: Page,
  testInfo: { annotations: { type: string; description?: string }[] },
  x: number,
  targetMs: number,
  minPriorJudged: number,
  maxPriorJudged: number,
  label: string,
): Promise<number> {
  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const topPos = toCanvas(transform, x, SPAWN_Y)
  const endPos = toCanvas(transform, x, CATCHER_LINE_Y)
  const centerX = Math.round(stageBox.left + topPos.x)
  const clientYTop = Math.round(stageBox.top + topPos.y)
  const clientYEnd = Math.round(stageBox.top + endPos.y)

  // 39c 修复轮 7d：调用方必须已经调过 `pauseGameplay()`——暂停态下 `seekToTrackTimeForScreenshot`
  // 是纯同步重放（见 `pauseGameplay` 头注释），不再需要重试来对冲"seek 之后真实时间继续流逝"这个
  // 已经在源头关掉的竞态；`judgedCount` 落在窗口外此刻是真实信号（`targetMs`/窗口本身算错了，
  // 或者调用方忘记先暂停），不再拿重试掩盖它。39c 修复轮 7f：截图改用
  // `screenshotWithCatcherPresent()`（理由同 `seekAndScreenshotBeforeJudged`，不重复）。
  await seekToTrackTimeForScreenshot(page, targetMs)
  const shot = await screenshotWithCatcherPresent(page, testInfo, `measureFallingObjectDiameter(${label})`)
  const judgedCount = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="hud-progress"]') as HTMLElement | null
    const text = el?.textContent ?? ''
    const match = text.match(/^(\d+)\s*\//)
    return match ? Number(match[1]) : NaN
  })
  testInfo.annotations.push({
    type: 'measure-falling-object-diameter-read',
    description: `measureFallingObjectDiameter(${label}): targetMs=${targetMs} judgedCount=${judgedCount}（期望 [${minPriorJudged},${maxPriorJudged}]）`,
  })
  if (judgedCount < minPriorJudged || judgedCount > maxPriorJudged) {
    throw new Error(
      `measureFallingObjectDiameter(${label}): judgedCount=${judgedCount} 不在期望区间 [${minPriorJudged},${maxPriorJudged}] 内——暂停态下 seek 是确定性的，这不是竞态，是 targetMs/窗口本身需要重新核对，或者调用方忘记先 pauseGameplay()。`,
    )
  }
  const decoded = decodePng(shot)
  const backgroundPx = decoded.getPixel(5, 5)
  const isFg = (px: number, y: number): boolean => colourDistance(decoded.getPixel(px, y), backgroundPx) > 150

  const RUN_MIN_LENGTH = 3
  let runStart = -1
  let runLength = 0
  for (let y = clientYTop; y <= clientYEnd; y++) {
    if (isFg(centerX, y)) {
      if (runLength === 0) runStart = y
      runLength++
      if (runLength >= RUN_MIN_LENGTH) break
    } else {
      runLength = 0
      runStart = -1
    }
  }
  if (runLength < RUN_MIN_LENGTH) {
    throw new Error(`measureFallingObjectDiameter(${label}): 列扫描（x=${centerX}，y∈[${clientYTop},${clientYEnd}]）没有找到连续 ${RUN_MIN_LENGTH} 行前景色，物件可能没有画出来`)
  }
  let runEnd = runStart + runLength - 1
  let bgRun = 0
  for (let y = runEnd + 1; y <= clientYEnd + 20; y++) {
    if (isFg(centerX, y)) {
      runEnd = y
      bgRun = 0
    } else {
      bgRun++
      if (bgRun >= RUN_MIN_LENGTH) break
    }
  }
  const midY = Math.round((runStart + runEnd) / 2)
  const MAX_HALF_SCAN = 400
  let left = centerX
  while (left > centerX - MAX_HALF_SCAN && isFg(left - 1, midY)) left--
  let right = centerX
  while (right < centerX + MAX_HALF_SCAN && isFg(right + 1, midY)) right++
  const diameter = ((right - left) + (runEnd - runStart)) / 2
  testInfo.annotations.push({
    type: 'falling-object-diameter',
    description: `${label}: x=${x} targetMs=${targetMs} runStart=${runStart} runEnd=${runEnd} left=${left} right=${right} midY=${midY} diameter≈${diameter.toFixed(1)}px`,
  })
  return diameter
}

/** 果汁流夹具——一条真实滑条生成 fruit 头 + 15 个 tinyDroplet + 1 个 droplet（`SliderTickRate:1`，
 *  `SliderMultiplier:8` 故意调快滑条速度，让每个 tinyDroplet 之间的横向间距变大，避免与 fruit 头/
 *  droplet 的显示半径发生像素重叠——不这样调的话默认速度下 tinyDroplet 横向间距只有几个 osu!px，
 *  会跟 droplet 自己的显示半径重叠，列扫描分不清扫到的是谁）。参数经
 *  `.tmp/39cc-fix4-slider-final.mjs` 用本仓真实 `parseBeatmap`/`convertBeatmapToCatchObjects`
 *  核实过精确输出与邻居间距：
 *  - fruit 头：t=8000, x=100.00——谱面第一个物件，前面没有任何邻居。**这条测试不用它做测量对象**
 *    （见下面 test() 内的说明：x=100 这一列云端实测撞上页面顶部某个 UI 元素，测量数据明显不合理），
 *    留着只是因为它是滑条转换链路自然产出的头部物件，不需要为了不测它而改写夹具。
 *  - droplet：t=9000, x=460.00——左邻 tinyDroplet@8937.5,x=442.50（中心距 17.5 osu!px，两者半径
 *    之和 9.12+4.56=13.68，净空 +3.82）；右邻 tinyDroplet@9088,x=483.76（中心距 23.76，净空
 *    +10.08）；再往右是 tail fruit@9388.89,x=512（时间上晚 389ms，中心距 52，两者半径之和
 *    9.12+36.48=45.6，净空 +6.4，且时间差够大，下落进度也明显不同，纵向早已分离）。三个方向净空
 *    均为正，列扫描在 droplet 自己的采样列（x=460 换算出的画布列）上不会撞见其它物件的像素——
 *    云端实测过（纵向 26px、横向 27px，形状合理），这条测量是干净的。
 *    （以上半径与净空是按 19f-b 之前 `Graphics` 回落绘制的半径（`kindRadius`）算的；无皮肤时现在画的 Argon 外观
 *    尺寸见 `argonPieces.ts`，导入贴图的尺寸见 `texturedKindSize`，都不是这里的半径。）
 *  不在测试里重新推导滑条物理，直接照抄探针核实过的谱面文本。 */
const JUICE_STREAM_DROPLET = { x: 460, timeMs: 9000 }

function buildFixtureCatchOszJuiceStream(beatmapSetId: number, version = 'Fixture'): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:39c Catch Juice Stream Fixture
TitleUnicode:39c Catch Juice Stream Fixture
Artist:39c
ArtistUnicode:39c
Creator:39c
Version:${version}
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:8
SliderTickRate:1

[TimingPoints]
0,1000,4,2,0,100,1,0

[HitObjects]
100,200,8000,2,0,L|300:200,0,500
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 11000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-catch-juice.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

test('catch 模式（修复轮 4 / 19f-b 订正）：果汁流里 droplet 比 fruit 小——Argon 内置外观下，droplet 大层直径 / fruit 大层直径 = 89.6 / 140.8（官方 ArgonDropletPiece / ArgonFruitPiece 的层尺寸）', async ({ page }) => {
  // 19f-b 订正（原值 → 新值 + 理由）：
  //   原值：用像素列扫描（与背景的颜色距离 > 150 的连续行）量 droplet 与 fruit 的直径，期望比 = 1/4（回落 Graphics 路径，官方 DropletPiece.cs:16
  //         固定 Size = OBJECT_RADIUS / 2 是 Default / Legacy 的尺寸）。
  //   新值：内置外观是 Argon（ArgonDropletPiece：layers.Scale 0.7、大层 Size 1 ⇒ 89.6 个本地单位；ArgonFruitPiece：大层 Size 1.1 ⇒ 140.8），
  //         期望比 = 89.6 / 140.8 ≈ 0.636（本条用 droplet；tinyDroplet 另乘 ScaleFactor 0.5）。直径取钩子读到的真实 Pixi 部件尺寸
  //         （parts[large].width × scale × scalerScale，即画布 px），不再用列扫描。
  //   理由：Argon 物件是「白点 + 加法 blob」，几何直径不再是与背景颜色距离 > 150 的亮核（实测 fruit 亮核 25 px、droplet 30.5 px，是列扫描撞上相邻
  //         droplet 的假象，且亮核本来就不是几何直径）；回归要抓的事（droplet 被画成与 fruit 同级）改由真实部件尺寸直接证明。
  //         blob 的像素在 19f-argon-pixels.spec.ts 逐点对独立模型测。
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 184：与 CS 缩放那条同一处理——两个谱面一次导入、同页连打两局，不再「整页刷新回选歌页 + 清库 + 再导入」（远端单条 22–23 s，贴着 30 s 上限的 78%）。
  // 难度名各取唯一值，按行里的难度名选；两局之间暂停菜单「退出」回选歌页。
  await importOszBatch(page, [
    { name: 'fixture-39c-single.osz', buffer: buildFixtureCatchOszSingle(4, -15, 'VerSingleX') },
    { name: 'fixture-39c-juice.osz', buffer: buildFixtureCatchOszJuiceStream(-13, 'VerJuiceX') },
  ])

  type FallingHook = { timeMs: number; x: number; kind: string; scale: number; scalerScale: number; parts: { id: string; visible: boolean; width: number }[] }
  const readLarge = async (kind: string, timeMs: number, x: number): Promise<number> => {
    const hook = await page.evaluate((t) => {
      const o = (window as unknown as { __owCatchObjects?: () => { falling: FallingHook[] } }).__owCatchObjects?.()
      return o?.falling.filter((e) => e.timeMs === t) ?? []
    }, timeMs)
    const e = hook.find((q) => q.kind === kind && q.x === x)
    if (!e) throw new Error(`钩子下落层里没有 ${kind} t=${timeMs} x=${x}：${JSON.stringify(hook.map((q) => [q.kind, q.x]))}`)
    const large = e.parts.find((p) => p.id === 'large' && p.visible)
    if (!large) throw new Error(`${kind} 没有可见的大层部件（${JSON.stringify(e.parts.map((p) => [p.id, p.visible]))}）`)
    return large.width * e.scale * e.scalerScale
  }

  // fruit 基准：单物件谱面 x=256（与原测试相同的基准选择理由：不用果汁流自己的 fruit 头）
  await startImportedDifficulty(page, { set: '39c Catch Single VerSingleX', version: 'VerSingleX' })
  await pauseGameplay(page, test.info())
  await seekToTrackTimeForScreenshot(page, 8000 - 400)
  const fruitDiameter = await readLarge('fruit', 8000, 256)
  await quitToSongSelect(page)

  // droplet：真实滑条转换出的 droplet
  await startImportedDifficulty(page, { set: '39c Catch Juice Stream Fixture', version: 'VerJuiceX' })
  await pauseGameplay(page, test.info())
  await seekToTrackTimeForScreenshot(page, JUICE_STREAM_DROPLET.timeMs - 400)
  const dropletDiameter = await readLarge('droplet', JUICE_STREAM_DROPLET.timeMs, JUICE_STREAM_DROPLET.x)

  // 官方：droplet 大层 = 128 · 0.7（layers.Scale）· 1.0（Size 1）= 89.6；fruit 大层 = 128 · 1.1 = 140.8（本文件自己的常量，不读产品）。
  const expectedRatio = 89.6 / 140.8
  const measuredRatio = dropletDiameter / fruitDiameter
  test.info().annotations.push({
    type: 'juice-stream-ratio',
    description: `fruitLargeDiameter=${fruitDiameter.toFixed(2)}px dropletLargeDiameter=${dropletDiameter.toFixed(2)}px measuredRatio=${measuredRatio.toFixed(4)} expectedRatio=${expectedRatio.toFixed(4)}`,
  })
  expect(dropletDiameter, `droplet(${dropletDiameter.toFixed(1)}px) 应该明显小于 fruit(${fruitDiameter.toFixed(1)}px)，不应该是同级（本轮回退的回归：kindRadius 曾把 droplet 算成与 fruit 同级）`).toBeLessThan(fruitDiameter * 0.75)
  expect(Math.abs(measuredRatio / expectedRatio - 1), `droplet/fruit 大层直径比应为官方 ${expectedRatio.toFixed(4)}，实测 ${measuredRatio.toFixed(4)}`).toBeLessThan(0.001)

  expect(errors, `页面错误:\n${errors.join(' | ')}`).toEqual([])
})

test('catch 模式（修复轮 4）：导入贴图按贴图自己的原始显示尺寸画，不拉伸到 128×CS 的固定盒子', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  // 复用 overlay 夹具——它的 `fruit-pear.png` 本来就是非标准尺寸的 16×16 贴图（远小于 128×CS 盒子），
  // 不需要为这条测试另造一份贴图。这条测试只看底色贴图的尺寸，不涉及 overlay 叠层本身。
  await importSkinViaSettings(page, buildFixtureCatchOskOverlay())
  await importOszAndStart(page, buildFixtureCatchOszSingle(4, -14))
  await pauseGameplay(page, test.info())

  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const diameter = await measureFallingObjectDiameter(page, test.info(), 256, 8000 - 400, 0, 0, 'overlay夹具16px贴图')

  // 期望值：官方按贴图自己的显示尺寸画（16px 原生 ÷ ScaleAdjust(1，无 @2x)=16，裁到 160 上限内
  // 不变 × csScaleNoFudge(4) × legacy piece 自己的 Scale(fruit=1，`LegacyFruitPiece` 不覆写
  // Scale) × ScaleFactor(fruit=1)），不是塞进 kindRadius 算出的固定盒子。**手算，不调用被测的
  // `texturedKindSize` 本身**（核实报告第 4 轮复核第 4 条：调用被测函数算期望值是自引用，函数
  // 自己的 bug 会跟着期望值一起变，测不出来）——只用 `csScaleNoFudge` 这个独立测过的底层公式。
  const expectedWidthOsuPx = 16 * csScaleNoFudge(4) // fruit 的 pieceScale/ScaleFactor 都是 1，公式化简成这一项
  const expectedWidthPx = expectedWidthOsuPx * transform.scale
  // 旧缺陷（修复轮 3 遗留，核实报告第 3 轮复核第 2 条推翻）：拉伸进 kindRadius 算出的固定盒子，
  // 直径 = kindRadius('fruit',4)*2。
  const oldBugWidthPx = kindRadius('fruit', 4) * 2 * transform.scale

  test.info().annotations.push({
    type: 'textured-fruit-size',
    description: `measured≈${diameter.toFixed(1)}px, expected≈${expectedWidthPx.toFixed(1)}px（16px 原生贴图 × csScaleNoFudge(4)），旧缺陷会拉伸到≈${oldBugWidthPx.toFixed(1)}px`,
  })
  expect(diameter, `16px 原生贴图应该按贴图自己的尺寸画（约 ${expectedWidthPx.toFixed(1)}px），不是拉伸进 128×CS 盒子`).toBeGreaterThan(expectedWidthPx * 0.6)
  expect(diameter).toBeLessThan(expectedWidthPx * 1.6)
  expect(diameter, `不应该仍是旧缺陷的拉伸尺寸 ${oldBugWidthPx.toFixed(1)}px`).toBeLessThan(oldBugWidthPx * 0.5)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------
// 修复轮 5：核实报告第 4 轮复核（opus）推翻两处产品问题——① 裁到 160 做成了整张压缩，不是真裁切；
// ② overlay 照抄了底色贴图的尺寸，没按自己的贴图尺寸画。另外补 droplet 导入贴图 0.8 系数的单测/
// 端到端覆盖（此前零覆盖）。三条都是"改动之后的新一轮"独立证据。
// ---------------------------------------------------------------------

/** 39c 修复轮 5：droplet 导入贴图 0.8 系数（`LegacyDropletPiece.cs:16`）专用夹具——fruit 与
 *  droplet 用**同一个原生尺寸**（40×40，白色无彩色底图）的贴图，这样两者显示尺寸的唯一差异来源
 *  就是 `texturedKindPieceScale` 这一个系数，不会跟 droplet / fruit 的基准尺寸差异混在一起（19f-b 之前是
 *  `kindFallbackRadius`，droplet 是 fruit 的 1/4；现在无皮肤的 Argon 外观尺寸见 `argonPieces.ts`）——修复轮 4 的
 *  果汁流比例测试覆盖的是无皮肤那一侧（当时是 `Graphics` 回落，19f-b 起是 Argon 外观），这条测试单独
 *  证明导入贴图路径也有这个 0.8。40×40 换算出的显示半径与 `.tmp/39cc-fix4-slider-final.mjs`
 *  核实过的果汁流夹具邻居间距量级接近，沿用同一份谱面不会撞车（净空方向与无皮肤那条果汁流
 *  测试一致，见该测试头注释）。 */
function buildFixtureCatchOskDropletTexture(): Buffer {
  const skinIni = `[General]\nName: 39c Catch Droplet Texture Fixture\nAuthor: 39c-catch\n\n[Colours]\nCombo1: ${FIXTURE_COMBO1.join(',')}\n`
  const white = buildSolidColorPng(40, 40, [255, 255, 255, 255])
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'fruit-pear.png': white,
    'fruit-drop.png': white,
  }
  return Buffer.from(zipSync(files))
}

test('catch 模式（修复轮 5）：droplet 导入贴图显示尺寸带官方 0.8 系数（LegacyDropletPiece.cs:16），不是与 fruit 同尺寸', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatchOskDropletTexture())

  // 184：两个谱面一次导入、同页连打两局（做法同 CS 缩放那条）：难度名各取唯一值按行选，不再「整页刷新 + 清库 + 再导入」
  // （远端单条 22.8–24.6 s，且 `clearLibrary` 的确认框 10 次里有 1 次没退场）。
  await importOszBatch(page, [
    { name: 'fixture-39c-droplet-single.osz', buffer: buildFixtureCatchOszSingle(4, -301, 'VerSingleX') },
    { name: 'fixture-39c-droplet-juice.osz', buffer: buildFixtureCatchOszJuiceStream(-302, 'VerJuiceX') },
  ])

  // fruit 基准：同一张贴图（40×40），单物件谱面，x=256（本文件反复验证过安全的采样列）。
  await startImportedDifficulty(page, { set: '39c Catch Single VerSingleX', version: 'VerSingleX' })
  await pauseGameplay(page, test.info())
  const fruitDiameter = await measureFallingObjectDiameter(page, test.info(), 256, 8000 - 400, 0, 0, 'fruit(导入贴图40px)')
  await quitToSongSelect(page)

  // droplet：真实滑条转换出的 droplet（与修复轮 4 同一份果汁流谱面/邻居间距核实结果，仅外观从
  // 无皮肤的 Argon 外观换成导入贴图）。
  await startImportedDifficulty(page, { set: '39c Catch Juice Stream Fixture', version: 'VerJuiceX' })
  await pauseGameplay(page, test.info())
  const dropletDiameter = await measureFallingObjectDiameter(page, test.info(), JUICE_STREAM_DROPLET.x, JUICE_STREAM_DROPLET.timeMs - 400, 7, 16, 'droplet(导入贴图40px)')

  // 期望比例：texturedKindPieceScale(droplet)/texturedKindPieceScale(fruit) = 0.8/1 = 0.8——两者
  // 用同一张原生贴图，唯一的差异来源就是这个系数。
  const expectedRatio = 0.8
  const measuredRatio = dropletDiameter / fruitDiameter
  test.info().annotations.push({
    type: 'droplet-texture-piece-scale',
    description: `fruitDiameter≈${fruitDiameter.toFixed(1)}px dropletDiameter≈${dropletDiameter.toFixed(1)}px measuredRatio=${measuredRatio.toFixed(3)} expectedRatio=${expectedRatio}`,
  })
  expect(measuredRatio, `droplet/fruit 导入贴图尺寸比应该接近官方 0.8 系数（LegacyDropletPiece.cs:16），不是 1（同尺寸）`).toBeGreaterThan(expectedRatio * 0.7)
  expect(measuredRatio).toBeLessThan(expectedRatio * 1.3)
  expect(measuredRatio, `不应该与 fruit 同尺寸（比例≈1，说明 0.8 系数没生效）`).toBeLessThan(0.95)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

/** 39c 修复轮 5：p1 探针夹具（裁切 vs 压缩）——320×320 贴图，外圈 80px 品红、中心 160×160 青色，
 *  两者都不透明。远超 160 上限，逼渲染器一定要走裁剪分支。官方 `WithMaximumSize` 取中心区域 1:1
 *  显示——品红边框应该被完全裁掉，只剩青色满幅；如果整张图被压缩进小盒子（`cropTextureToMax
 *  DisplaySize` 之前的缺陷），品红边框仍然可见，只是和青色一起被压小。 */
const CROP_BORDER_RGB: [number, number, number] = [255, 0, 255]
const CROP_CENTER_RGB: [number, number, number] = [0, 255, 255]

function buildFixtureCatchOskCropTexture(): Buffer {
  const skinIni = `[General]\nName: 39c Catch Crop Fixture\nAuthor: 39c-catch\n\n[Colours]\nCombo1: ${FIXTURE_COMBO1.join(',')}\n`
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'fruit-pear.png': buildFramedSquarePng(320, 80, CROP_BORDER_RGB, CROP_CENTER_RGB),
  }
  return Buffer.from(zipSync(files))
}

test('catch 模式（修复轮 6）：超过 160 上限的导入贴图是裁切显示（官方 WithMaximumSize），不是整张压缩', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatchOskCropTexture())
  await importOszAndStart(page, buildFixtureCatchOszSingle(4, -303))
  await pauseGameplay(page, test.info())

  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const targetMs = 8000 - 400
  // 修复轮 6（核实报告第 5 轮复核第①条）：扫描范围从 SPAWN_Y（物件必然还没出现的高度）到
  // CATCHER_LINE_Y（判定线）——与既有 measureFallingObjectDiameter 同款，起点必然在物件真实
  // 顶边之上，不依赖 fallPositionY(targetMs) 是否精确对应截图那一刻的真实位置（旧判据的窄窗口
  // 起点本身就可能已经在物件内部，见上面被替换段落的历史注释）。
  const topPos = toCanvas(transform, 256, SPAWN_Y)
  const endPos = toCanvas(transform, 256, CATCHER_LINE_Y)
  const centerX = Math.round(stageBox.left + topPos.x)
  const clientYTop = Math.round(stageBox.top + topPos.y)
  const clientYEnd = Math.round(stageBox.top + endPos.y)

  const png = await seekAndScreenshotBeforeJudged(page, targetMs, test.info())
  const decoded = decodePng(png)
  const backgroundPx = decoded.getPixel(5, 5)
  const isFg = (x: number, y: number): boolean => colourDistance(decoded.getPixel(x, y), backgroundPx) > 150

  const RUN_MIN_LENGTH = 3
  let runStart = -1
  let runLength = 0
  for (let y = clientYTop; y <= clientYEnd; y++) {
    if (isFg(centerX, y)) {
      if (runLength === 0) runStart = y
      runLength++
      if (runLength >= RUN_MIN_LENGTH) break
    } else {
      runLength = 0
      runStart = -1
    }
  }
  if (runLength < RUN_MIN_LENGTH) {
    throw new Error(`裁切测试：列扫描（x=${centerX}，y∈[${clientYTop},${clientYEnd}]）没有找到连续 ${RUN_MIN_LENGTH} 行前景色，物件可能没有画出来`)
  }

  // 期望外框尺寸：320 原生 → 裁到 160 → × csScaleNoFudge(4) × transform.scale（fruit 的
  // pieceScale/ScaleFactor 都是 1）——手算，不调用被测的裁切逻辑本身。
  const expectedOuterOsuPx = 160 * csScaleNoFudge(4)
  const expectedOuterPx = expectedOuterOsuPx * transform.scale

  // 修复轮 6：判据从"单点采样"改成"整个预测包围盒内计数"——与时序无关，不依赖某一个像素恰好
  // 落在哪。裁切正确时包围盒内应该只有青色（品红边框已经被裁掉，压根不在裁切后的贴图数据里）；
  // 如果被整张压缩，包围盒内四周会有一圈明显的品红像素（magentaCount 远大于 0）。
  const boxHalfWidth = Math.ceil(expectedOuterPx / 2) + 2
  const boxHeight = Math.ceil(expectedOuterPx) + 4
  let cyanCount = 0
  let magentaCount = 0
  let sampleCount = 0
  for (let y = runStart; y < runStart + boxHeight; y++) {
    for (let x = centerX - boxHalfWidth; x <= centerX + boxHalfWidth; x++) {
      const px = decoded.getPixel(x, y)
      if (px[3] === 0) continue // 透明——包围盒略大于实际物件，边角本就没有画东西，不计入
      sampleCount++
      // 39c 修复轮 7（核实报告第 6 轮复核第 1 节第三条）：品红边框吃了连击色 tint 后不是原始
      // [255,0,255]，是 [255,0,255]×tint（FIXTURE_COMBO1，约 [20,171,211]/255）逐通道相乘的
      // [20,0,211]——旧判据 `px[0]>150` 永远不可能满足（tint 后的 R 通道恒是 20），magentaCount
      // 恒为 0，是条死断言。改成认渲染后真实会出现的颜色：R/G 都很暗、B 高——与渲染后的青色
      // [0,171,211]（G 高、R 低）靠 G 通道分开，不会互相误判。
      if (px[1] > 150 && px[2] > 150 && px[0] < 120) cyanCount++
      else if (px[0] < 60 && px[1] < 60 && px[2] > 150) magentaCount++
    }
  }
  test.info().annotations.push({
    type: 'crop-not-scale',
    description: `runStart=${runStart} expectedOuterPx≈${expectedOuterPx.toFixed(1)} box=[${centerX - boxHalfWidth},${centerX + boxHalfWidth}]x[${runStart},${runStart + boxHeight}] sampleCount=${sampleCount} cyanCount=${cyanCount} magentaCount=${magentaCount}`,
  })
  // 39c 修复轮 7：`sampleCount>100` 删掉——Playwright 截图恒是不透明像素，`px[3]===0` 的跳过分支
  // 永远走不到，sampleCount 恒等于包围盒面积（核实报告第 6 轮复核第 1 节第三条判定是死断言）。
  expect(magentaCount, `包围盒内不应该出现品红色染色版 [20,0,211]（品红边框=${JSON.stringify(CROP_BORDER_RGB)} 吃连击色 tint 后的颜色）——出现说明贴图被整张压缩而不是裁切，magentaCount=${magentaCount}`).toBeLessThan(10)
  expect(cyanCount, `包围盒内应该绝大多数是裁切后的中心青色 ${JSON.stringify(CROP_CENTER_RGB)}`).toBeGreaterThan(sampleCount * 0.8)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

/** 39c 修复轮 5：p2 探针夹具（overlay 应该按自己的贴图尺寸画，不是照抄底色尺寸）——底色 128×128
 *  白，overlay 64×64 绿，两者原生尺寸刻意不同。官方应该显示一个较大的白色方块，中心叠一个较小的
 *  绿色方块，四周露出白边；如果 overlay 照抄底色尺寸（修复轮 4 遗留的缺陷），绿色会盖满整个白色
 *  方块，看不到白边。 */
const OVERLAY_SIZE_MISMATCH_GREEN: [number, number, number] = [0, 255, 0]

function buildFixtureCatchOskOverlaySizeMismatch(): Buffer {
  const skinIni = `[General]\nName: 39c Catch Overlay Size Mismatch Fixture\nAuthor: 39c-catch\n\n[Colours]\nCombo1: ${FIXTURE_COMBO1.join(',')}\n`
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'fruit-pear.png': buildSolidColorPng(128, 128, [255, 255, 255, 255]),
    'fruit-pear-overlay.png': buildSolidColorPng(64, 64, [OVERLAY_SIZE_MISMATCH_GREEN[0], OVERLAY_SIZE_MISMATCH_GREEN[1], OVERLAY_SIZE_MISMATCH_GREEN[2], 255]),
  }
  return Buffer.from(zipSync(files))
}

test('catch 模式（修复轮 5）：overlay 按自己的贴图显示尺寸画，不是照抄底色贴图的尺寸', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatchOskOverlaySizeMismatch())
  await importOszAndStart(page, buildFixtureCatchOszSingle(4, -304))
  await pauseGameplay(page, test.info())

  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const targetMs = 8000 - 400
  // 39c 修复轮 7（核实报告第 6 轮复核第 1 节第二条，P1 复现"1740 本身依赖时序"）：起点从
  // `fallPositionY(8000, targetMs)`（预测值，核实方的 P1 探针证实基线本来就已经落在物件
  // 内部——扫描从物件内部开始，找到的不是真正的顶边）改成 `SPAWN_Y`（物件必然还没出现的高度，
  // 与 1649/`measureFallingObjectDiameter` 同一条纪律），保证扫描一定能找到真实顶边，不依赖
  // seek→screenshot 之间的墙钟漂移。
  const topPos = toCanvas(transform, 256, SPAWN_Y)
  const endPos = toCanvas(transform, 256, CATCHER_LINE_Y)
  const centerX = Math.round(stageBox.left + topPos.x)
  const clientYStart = Math.round(stageBox.top + topPos.y)
  const clientYEnd = Math.round(stageBox.top + endPos.y)

  const png = await seekAndScreenshotBeforeJudged(page, targetMs, test.info())
  const decoded = decodePng(png)
  const backgroundPx = decoded.getPixel(5, 5)
  const isFg = (x: number, y: number): boolean => colourDistance(decoded.getPixel(x, y), backgroundPx) > 150

  const RUN_MIN_LENGTH = 3
  let runStart = -1
  let runLength = 0
  for (let y = clientYStart; y <= clientYEnd; y++) {
    if (isFg(centerX, y)) {
      if (runLength === 0) runStart = y
      runLength++
      if (runLength >= RUN_MIN_LENGTH) break
    } else {
      runLength = 0
      runStart = -1
    }
  }
  if (runLength < RUN_MIN_LENGTH) {
    throw new Error(`overlay 尺寸测试：列扫描（x=${centerX}，y∈[${clientYStart},${clientYEnd}]）没有找到连续 ${RUN_MIN_LENGTH} 行前景色`)
  }

  // 期望外框（白色底色）尺寸：128 原生（<=160，不裁） × csScaleNoFudge(4) × transform.scale。
  const expectedOuterOsuPx = 128 * csScaleNoFudge(4)
  const expectedOuterPx = expectedOuterOsuPx * transform.scale

  // 39c 修复轮 7（核实报告第 6 轮复核第 1 节第二条）：判据从"单点采样（顶部往下 10%）"改成与
  // 1649 同一套"整个预测包围盒内计数"——单点采样对渲染滞后/取整误差没有容错，包围盒计数只要
  // 大体落在预测框内就稳定。overlay（64 原生）是底色（128 原生）线性尺寸的一半，居中叠放 ⇒
  // 面积占比恰好 1/4（0.25）；如果 overlay 照抄了底色尺寸（缺陷），面积占比会跳到接近 1（整个
  // 包围盒都是绿色）——区间 (0.12,0.40) 留够 antialiasing/取整容差，但远小于"整张盖满"的 1.0。
  // **底色贴图会吃连击色 tint**（`texturedKindColour`/`comboColourTint`，`fruit-pear.png` 本身是
  // 无彩色白底——CLAUDE.md 素材边界要求会被 `.tint` 的元素画成无彩色底图），实测底色露白处是
  // `FIXTURE_COMBO1` 归一化后的 tint 色，不是纯白——判据认这个 tint 色，不是 [255,255,255]。
  const expectedBaseTint = normaliseComboColour({ r: FIXTURE_COMBO1[0], g: FIXTURE_COMBO1[1], b: FIXTURE_COMBO1[2] }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  const boxHalfWidth = Math.ceil(expectedOuterPx / 2) + 2
  const boxHeight = Math.ceil(expectedOuterPx) + 4
  let baseTintCount = 0
  let greenCount = 0
  let sampleCount = 0
  for (let y = runStart; y < runStart + boxHeight; y++) {
    for (let x = centerX - boxHalfWidth; x <= centerX + boxHalfWidth; x++) {
      const px = decoded.getPixel(x, y)
      if (px[3] === 0) continue
      sampleCount++
      if (px[1] > 150 && px[0] < 120 && px[2] < 120) greenCount++
      else if (Math.abs(px[0] - expectedBaseTint.r) <= 10 && Math.abs(px[1] - expectedBaseTint.g) <= 10 && Math.abs(px[2] - expectedBaseTint.b) <= 10) baseTintCount++
    }
  }
  const greenFraction = greenCount / Math.max(1, sampleCount)
  test.info().annotations.push({
    type: 'overlay-own-size',
    description: `runStart=${runStart} expectedOuterPx≈${expectedOuterPx.toFixed(1)} box=[${centerX - boxHalfWidth},${centerX + boxHalfWidth}]x[${runStart},${runStart + boxHeight}] sampleCount=${sampleCount} baseTintCount=${baseTintCount} greenCount=${greenCount} greenFraction=${greenFraction.toFixed(3)} expectedBaseTint=${JSON.stringify(expectedBaseTint)}`,
  })
  // 39c 修复轮 7f（核实方 opus 核实报告第 1 节第 4 条指出）：`sampleCount>100` 是死断言——
  // Playwright 截图恒是不透明像素，`px[3]===0` 的跳过分支永远不会命中，`sampleCount` 恒等于
  // 包围盒面积，与"物件是否真的画出来了"无关（与 1649 那条被删掉的同款死断言同一个坑）。真正
  // 判断物件在不在的是下面的 `baseTintCount`（在场探针本身在 `screenshotWithCatcherPresent()`
  // 里已经做过）。
  expect(baseTintCount, `包围盒内应该能采到底色 tint 色 ${JSON.stringify(expectedBaseTint)}（overlay 只有底色一半大，四周应该露出底色）`).toBeGreaterThan(sampleCount * 0.4)
  expect(greenFraction, `overlay 绿色面积占比应该约等于 1/4（64×64 是 128×128 的一半线性尺寸，面积占比 0.25），实际 ${greenFraction.toFixed(3)}——如果接近 1 说明 overlay 照抄了底色贴图的尺寸`).toBeGreaterThan(0.12)
  expect(greenFraction).toBeLessThan(0.4)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

/** 39c 修复轮 6（核实报告第 5 轮复核第 4 项第 1 条，产品缺陷）：官方 `Catcher.cs:353-355` 接盘
 *  按最后移动方向水平镜像——左半/右半两色拼接的非对称接盘贴图，真实按 ←/→ 移动后应该能测出
 *  两半颜色对调。 */
const CATCHER_FLIP_LEFT_RGB: [number, number, number] = [230, 30, 30]
const CATCHER_FLIP_RIGHT_RGB: [number, number, number] = [30, 30, 230]

function buildFixtureCatchOskCatcherFlip(): Buffer {
  const skinIni = `[General]\nName: 39c Catch Flip Fixture\nAuthor: 39c-catch\n\n[Colours]\nCombo1: ${FIXTURE_COMBO1.join(',')}\n`
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'fruit-catcher-idle.png': buildLeftRightSplitPng(CATCHER_NATIVE_W, CATCHER_NATIVE_H, CATCHER_FLIP_LEFT_RGB, CATCHER_FLIP_RIGHT_RGB),
  }
  return Buffer.from(zipSync(files))
}

/** 真实按住方向键移动接盘一段时间后截图，量测接盘包围盒左 25%/右 25% 处的颜色。用
 *  `window.__owGameplayRuleset()` 读真实 `catcherX`/`catcherVisualDirection`（不预测，见
 *  32b/24d 一贯的"先证明再算数"纪律），避免速度×时长手算位置的误差累积。 */
async function moveCatcherAndSample(
  page: Page,
  key: 'ArrowRight' | 'ArrowLeft',
  holdMs: number,
): Promise<{ leftPx: [number, number, number, number]; rightPx: [number, number, number, number]; direction: 1 | -1; catcherX: number }> {
  await page.keyboard.down(key)
  await page.waitForTimeout(holdMs)
  await page.keyboard.up(key)
  // 松开之后留一点真实时间，让渲染主循环至少再跑一帧反映松开前最后的位置（与
  // waitForNextRenderFrame 同一条理由，这里图省事直接等一小段墙钟时间，不引入新 import）。
  await page.waitForTimeout(100)

  const state = await page.evaluate(() => {
    const ruleset = (window as unknown as { __owGameplayRuleset?: () => { catcherX: number; catcherVisualDirection: 1 | -1 } | null }).__owGameplayRuleset?.()
    return ruleset ? { catcherX: ruleset.catcherX, direction: ruleset.catcherVisualDirection } : null
  })
  if (!state) throw new Error('moveCatcherAndSample: window.__owGameplayRuleset() 不可用')

  const stageBox = await getStageBox(page)
  const transform = computeTransform(stageBox.width, stageBox.height)
  const centerPos = toCanvas(transform, state.catcherX, CATCHER_LINE_Y)
  const centerX = Math.round(stageBox.left + centerPos.x)
  const centerY = Math.round(stageBox.top + centerPos.y)

  // 39c 修复轮 7g：改用 `screenshotWithCatcherPresent()`（采样点是移动之后的真实 `catcherX`，
  // 不是默认 256）——同一张 PNG 里先确认接盘在场，不在就重截。这条测试不走 `pauseGameplay()`
  // （真实按键移动，见函数头注释），但确认在场不依赖暂停，松键后接盘已经静止，重截不会改变
  // 被测的方向/颜色状态。
  const png = await screenshotWithCatcherPresent(page, test.info(), 'flip-catcher', state.catcherX)
  const decoded = decodePng(png)
  const backgroundPx = decoded.getPixel(5, 5)
  const box = await scanCatcherBoundingBox(decoded, backgroundPx, centerX, centerY)
  const boxWidth = box.right - box.left
  const leftSampleX = Math.round(box.left + boxWidth * 0.25)
  const rightSampleX = Math.round(box.left + boxWidth * 0.75)
  const sampleY = Math.round((box.top + box.bottom) / 2)

  return {
    leftPx: decoded.getPixel(leftSampleX, sampleY),
    rightPx: decoded.getPixel(rightSampleX, sampleY),
    direction: state.direction,
    catcherX: state.catcherX,
  }
}

test('catch 模式（修复轮 6）：接盘按最后移动方向水平翻转（官方 Catcher.cs:353-355），不是恒朝一个方向画', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatchOskCatcherFlip())
  // 单个物件放在很晚的时刻（8000ms，音频 9000ms），保证接盘移动测试的这段时间（0~数秒）
  // 游戏还在 playing 态，不会提前进入结算屏。
  await importOszAndStart(page, buildFixtureCatchOszSingle(4, -604))

  const movedRight = await moveCatcherAndSample(page, 'ArrowRight', 300)
  test.info().annotations.push({
    type: 'catcher-flip-right',
    description: `direction=${movedRight.direction} catcherX=${movedRight.catcherX} leftPx=${JSON.stringify(movedRight.leftPx)} rightPx=${JSON.stringify(movedRight.rightPx)}`,
  })
  expect(movedRight.direction, '往右移动之后 catcherVisualDirection 应该是 1（朝右，不镜像）').toBe(1)
  // 朝右（不镜像）：贴图左半 = 屏幕左半 = 红，贴图右半 = 屏幕右半 = 蓝。
  expect(movedRight.leftPx[0], `不镜像时屏幕左侧应该是贴图左半的红色 ${JSON.stringify(CATCHER_FLIP_LEFT_RGB)}，实际 ${JSON.stringify(movedRight.leftPx)}`).toBeGreaterThan(150)
  expect(movedRight.leftPx[2]).toBeLessThan(120)
  expect(movedRight.rightPx[2], `不镜像时屏幕右侧应该是贴图右半的蓝色 ${JSON.stringify(CATCHER_FLIP_RIGHT_RGB)}，实际 ${JSON.stringify(movedRight.rightPx)}`).toBeGreaterThan(150)
  expect(movedRight.rightPx[0]).toBeLessThan(120)

  const movedLeft = await moveCatcherAndSample(page, 'ArrowLeft', 300)
  test.info().annotations.push({
    type: 'catcher-flip-left',
    description: `direction=${movedLeft.direction} catcherX=${movedLeft.catcherX} leftPx=${JSON.stringify(movedLeft.leftPx)} rightPx=${JSON.stringify(movedLeft.rightPx)}`,
  })
  expect(movedLeft.direction, '往左移动之后 catcherVisualDirection 应该是 -1（朝左，镜像）').toBe(-1)
  // 朝左（镜像）：贴图左半（红）现在显示在屏幕右侧，贴图右半（蓝）显示在屏幕左侧——与上面的结果
  // 恰好对调，这是本用例的核心断言（M1：拔掉 renderCatcher 里的镜像逻辑，这两条会精确变红）。
  expect(movedLeft.leftPx[2], `镜像时屏幕左侧应该变成贴图右半的蓝色 ${JSON.stringify(CATCHER_FLIP_RIGHT_RGB)}（与不镜像时相反），实际 ${JSON.stringify(movedLeft.leftPx)}`).toBeGreaterThan(150)
  expect(movedLeft.leftPx[0]).toBeLessThan(120)
  expect(movedLeft.rightPx[0], `镜像时屏幕右侧应该变成贴图左半的红色 ${JSON.stringify(CATCHER_FLIP_LEFT_RGB)}（与不镜像时相反），实际 ${JSON.stringify(movedLeft.rightPx)}`).toBeGreaterThan(150)
  expect(movedLeft.rightPx[2]).toBeLessThan(120)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------
// 39c 修复轮 7（核实报告第 6 轮复核第 3 节第③条："渐变没有端到端守护"——M4 把渐变拔成瞬切，整份
// spec 仍 14 passed）：接盘保持默认位置（不需要任何按键输入，与场景 A/1649/1740 同一条纪律）。
// 第一版夹具踩了两个坑（诊断记录见 `.tmp/39cc-fix-r7-diag1.json`，实测 pixel R 通道只有 52，
// 与预测的恒 255 完全对不上）：①被命中物件的 x 与接盘默认位置（256）重合，命中后的淡出视觉
// 会盖住接盘采样点（758 场景 3 头注释同一个坑，那边用 x=296 躲开）；②AR9 的 preempt≈600ms
// （`arToPreemptMs(9)`），而第一版四个物件挤在 150ms 内，C 物件早在被判定前几百 ms 就已经在下落
// 视觉上出现在接盘附近。这一版用两处间距解决：命中物件改用 x=296（catchHalfWidth(4) 覆盖到
// 256+48.7，296 仍在可捕获范围内，但换算成画布像素后与接盘包围盒不重叠）；两段链路之间隔开
// 1180ms（远超 600ms preempt，第二段物件的下落视觉不会在第一段采样时出现）：
//   A(296@5000) 命中，带 hyperDashTarget→B ⇒ t=5000 起 ON（从未切换过，起点分数=0）
//   B(600@5020) 漏接（接盘没动，600 远在可捕获范围外）⇒ t=5020 起 OFF——A 这段 ON 只跑了 20ms，
//     远没跑完 180ms 预算，OFF 起点分数应该是"ON 跑到 20ms 时的真实进度"（手算 OutQuint(20/180)
//     ≈0.4451），不是旧缺陷的恒为 1（纯 hyperColour）——用来抓"连锁每一节都闪回端点色"（要求 1）。
//   C(296@6200) 命中，带 hyperDashTarget→D ⇒ t=6200 起 ON——离 B 已经 1180ms（远超 180ms 渐变
//     预算），OFF 那一段早就渐变完、稳定在纯白，C 这段实质上是"从纯白起步的一段新渐变"，专门
//     用来抓"渐变整个被拔成瞬切"（要求 3，M4）：瞬切会立即显现纯 hyperColour，渐变则应该在
//     30ms 处还明显偏白。
//   D(0@6420) 漏接 ⇒ t=6420 起 OFF，收尾，不采样。39c 修复轮 7c 纠正：HitObject 坐标在
//   `convert.ts:337 clampX()` 会被裁到 [0, PLAYFIELD_WIDTH=512]——早前版本把 D 的 x 写成 5000
//   想"拉到极远"，实际裁完变成 512，离 C（296）只剩 216px，在当时 500ms 的窗口内正常走（不需要
//   hyperdash）就能到达，`computeHyperDashTargets` 算出 `distanceToHyper>0`，C 根本不会被赋
//   `hyperDashTarget`，ON 过渡从未真正触发（诊断读到 C 的 `hasHyperTarget:false`）——这才是
//   M4 变异一度"整份绿"的真实根因，接盘位置本身没有问题（接盘全程不按键，物理位置恒为
//   `PLAYFIELD_WIDTH/2=256`，C 一直在可捕获范围内）。现在把 D 的 x 改成 [0,512] 内离 C 最远的
//   一端（x=0，dx=296，比裁到 512 端的 216 更大），C→D 间隔收紧到 220ms（`distanceToHyper` 转正
//   需要约 265ms，220ms 留了约 45ms 安全边际；同时比正向搜索单步观测到的最大真实时间漂移
//   约 60ms 宽出一截，不会在采样窗口内意外把 D 也判定掉）。
// 判据都是区间（不是精确值）：曲线/时长/插值空间已经在单测里逐字节锁死，这条 e2e 只需要证明
// "生产环境里这两个行为确实接了线"。第一版用"锚点紧贴触发时刻之后几 ms"暴露出云端链路本身
// （seek 的 IPC 往返 + 帧等待）就有 20-30ms 量级的抖动，比目标 elapsed 本身还大；这一版把锚点
// 改成**紧贴触发时刻之前**（不试图卡在触发后的窄窗口），真正的精度交给 `page.waitForTimeout`
// （真实墙钟，不受 IPC 往返噪声影响）去补足到目标 elapsed——与 758 场景 4 头注释同一条方法论
// （seek→评估探针（无截图开销）→原地 waitForTimeout 补足→再评估一次→立刻截图，判据用**这次**
// 评估读到的 elapsedSinceTrigger/judgedCount，不依赖截图之后的任何读数），只是把锚点从"触发后"
// 挪到"触发前"，让 waitForTimeout 承担更大比例的精度。
// ---------------------------------------------------------------------

function buildFixtureCatchOszHyperChain(beatmapSetId: number): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:39c Catch Hyper Chain Fixture
TitleUnicode:39c Catch Hyper Chain Fixture
Artist:39c
ArtistUnicode:39c
Creator:39c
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
296,192,5000,5,0,0:0:0:0:
600,192,5020,1,0,0:0:0:0:
296,192,6200,1,0,0:0:0:0:
0,192,6420,1,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 7000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-catch-hyper-chain.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 39c 修复轮 7b（core-lead 判定：弱断言必须先证明能红在它要守的东西上）：独立按官方公式手算
 *  "正确链式起点"与"旧缺陷恒端点"两条曲线在任意 elapsed 下的通道值——不调用
 *  `hyperDashFractionAt`/`hyperDashCatcherTint`/`lerpColourLinear` 等被测函数，公式在这里单独
 *  重新写一遍（OutQuint=1-(1-t)^5，sRGB↔linear=GAMMA 2.4，与 `CatchPlayfieldRenderer.ts`
 *  `srgbToLinear`/`linearToSrgb` 头注释同一处官方出处，逐字对照过）。用来把断言从"固定阈值"
 *  改成"按实测 elapsed 动态算出来的判别线"——不管 seek 之后真实墙钟漂移到哪个 elapsed，两条曲线
 *  在合理范围内（elapsed<100ms，见下方 gap 检查）总是可分的，判别线取两者中点。
 *
 *  39c 修复轮 7h：补上 `r` 通道——`HYPER_CATCHER_RGB` 改成 `[0,180,0]` 后（见该常量头注释），
 *  R 从白端 255 渐变到皮肤色端 0，且不受 hyperdash 残影加法混合影响（残影同一个皮肤色，R 贡献恒为
 *  0），是新的主判据；`g`/`b` 保留返回值供 annotation 参考，`g` 本身会被残影污染，不再用作断言。 */
function chainChannelAt(startFraction: number, targetFraction: number, elapsedMs: number): { r: number; g: number; b: number } {
  const outQuint = (t: number) => 1 - (1 - t) ** 5
  const srgbToLinear = (c: number) => (c === 1 ? 1 : c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const linearToSrgb = (c: number) => (c === 1 ? 1 : c < 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
  const t = Math.max(0, Math.min(1, elapsedMs / 180))
  const eased = outQuint(t)
  const fraction = startFraction + (targetFraction - startFraction) * eased
  const whiteR = 1
  const whiteG = 1
  const whiteB = 1
  const targetR = srgbToLinear(HYPER_CATCHER_RGB[0] / 255)
  const targetG = srgbToLinear(HYPER_CATCHER_RGB[1] / 255)
  const targetB = srgbToLinear(HYPER_CATCHER_RGB[2] / 255)
  const r = linearToSrgb(whiteR + (targetR - whiteR) * fraction) * 255
  const g = linearToSrgb(whiteG + (targetG - whiteG) * fraction) * 255
  const b = linearToSrgb(whiteB + (targetB - whiteB) * fraction) * 255
  return { r, g, b }
}

/** 39c 修复轮 7i：这份夹具也加 `HyperDashAfterImage: 0,0,0`，理由与 `buildFixtureCatchOskMega`
 *  头注释同一处——不加的话，afterimage 没有独立配置会回落到 `HyperDash` 同一份颜色，α 起点是 1
 *  （不是 hyperdashing 残影的 0.4），会把 G/B 下限的算式从"1 条 hyperdashing 残影贡献
 *  `0.4×通道值`"变成"外加 1 条 afterimage 贡献`1.0×通道值`叠加，多数情况直接把通道顶到 255
 *  饱和"——G 下限就失去了区分"正确/缺陷"的意义（缺陷值也会被顶到 255，压过下限）。压成黑色后，
 *  样本 1/样本 2 的 G/B 下限只需要核算"1 条 hyperdashing 残影"这一项，算式与 mega 一致。 */
function buildFixtureCatchOskHyperChain(): Buffer {
  const skinIni = `[General]\nName: 39c Catch Hyper Chain Fixture\nAuthor: 39c-catch\n\n[Colours]\nCombo1: ${FIXTURE_COMBO1.join(',')}\n\n[CatchTheBeat]\nHyperDash: ${HYPER_CATCHER_RGB.join(',')}\nHyperDashAfterImage: 0,0,0\n`
  return Buffer.from(zipSync({ 'skin.ini': new TextEncoder().encode(skinIni) }))
}

test('catch 模式（修复轮 7d）：hyperdash 渐变端到端守护——暂停态下直接 seek 到已知谱面时刻，精确锁死链式分数与渐变曲线（官方 Catcher 的 FadeColour 跑在会暂停的 IGameplayClock 上，本仓 trackTimeMs 暂停时同样冻结，见 `pauseGameplay` 头注释）', async ({ page: rootPage }) => {
  // 184（leader 裁定 2026-11-18）：两个样本各开一个全新页面，各过一次 Intro + 导入皮肤 + 装配（D86：样本 2 要独立页面钉 RNG 种子，不能同页复用），
  // 是两次完整独立会话；并行装配试过，远端反而慢（25.9–26.7 s，见 `close-2026-11-14/c-39c.md`）。远端 ×10 实测 22.0–23.5 s，30 s 是框架默认预算，不是产品验收阈值。
  // 预算：远端实测上限 23.5 s ÷ 0.7 = 33.6 s ⇒ 35 s 是 leader 裁定的取法；但本机 `--gpu`（RDP 会话、32 Hz）上两页装配实测 29.5–36 s+（单页 `gotoSongSelect` 6.5–8.9 s、导入 + 起播 4.3–8.0 s），
  // 35 s 下 3 次里有 1 次超时（`c-39c.md` 的本机读数），而裁定要求本机也要在预算内过 ⇒ 按本机最大实测 ≥ 36 s × 1.25 取 45 s。这是挂死保护，没有放宽任何断言。
  // 198：本机 `--gpu` 100 次（20 + 40 + 40，页内带采样仪器）里 3 次在 45 s 处被掐，三次掐在第二页的不同步骤（gotoSongSelect / 等 objectStates / 等起播），
  // 不是启动死锁：两页合计 21.7–40.7 s（中位 25.1 s、p90 31.6 s、p95 35.6 s），尾巴来自 argon 图集烘焙（worker 内纯 CPU，空闲时 2–4 s，同机别的会话把 CPU 打满时 7–10 s）
  // 与 Intro / 字体首载一起被拉长；没有任何一次页面卡死（rAF 最大间隔 < 0.5 s、IndexedDB 全部 success、无 blocked）。证据 `close-2026-11-14/c-boot/198/`。
  // 所以仍然只是挂死保护：60 s 在实测尾巴（40.7 s）之上留一档，10 s 的主菜单等待与所有断言原样。
  test.setTimeout(60_000)
  const browser = rootPage.context().browser()!
  const allErrors: string[] = []

  // 39c 修复轮 7d（team-lead 裁定，advisor 核实）：round 7c 用"正向小步长搜索 + 命中即暂停"逼近
  // B/C 的判定时刻，本质上还是在跟"seek 之后真实时间继续流逝"这条竞态肉搏（`findEarliestJudgedSample`/
  // `findJudgedThenPauseAndRead` 与两条 `SAMPLE*_MAX_ATTEMPTS` 有界重试环，全部删除）。夹具里 A/B/C/D
  // 四个物件的谱面时刻是已知常量（A=5000, B=5020→clampX 后 512, C=6200, D=6420，见
  // `buildFixtureCatchOszHyperChain` 头注释），`pauseGameplay()` 之后 seek 是纯同步重放——不需要
  // "搜索"判定时刻，直接 seek 到"B/C 的名义时刻 + 30ms"（30ms 是留出的安全余量：`ruleset.seekTo()`
  // 固定 `1000/60ms`≈16.67ms 步长，advisor 提醒 `onDurationMs` 会是这个步长的倍数附近而不是任意
  // 数字——这是产品自己的量化，不是异常）即可精确、确定性地命中"B/C 刚判定完"这一帧。
  async function setupPagePaused(randomSeed?: number): Promise<{ page: Page; centerX: number; centerY: number }> {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
    page.on('pageerror', (e) => allErrors.push(e.message))
    // D86：需要钉住 `computePositionInStack` 的 RNG 时传种子（见文件末尾 D86 段），必须先于页面脚本。
    if (randomSeed !== undefined) await installSeededMathRandom(page, randomSeed)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildFixtureCatchOskHyperChain())
    await importOszAndStart(page, buildFixtureCatchOszHyperChain(-6701))
    const stageBox = await getStageBox(page)
    const transform = computeTransform(stageBox.width, stageBox.height)
    const pos = toCanvas(transform, 256, CATCHER_LINE_Y)
    const centerX = Math.round(stageBox.left + pos.x)
    const centerY = Math.round(stageBox.top + pos.y)
    await pauseGameplay(page, test.info())
    return { page, centerX, centerY }
  }

  interface FrozenSample {
    pixel: readonly [number, number, number, number]
    trackTimeMs: number
    judgedCount: number
    transitionStartMs: number | null
    firstObjectJudgedAtMs: number | null
  }

  /** 暂停态下 seek 到 `targetMs`，同一次 `evaluate()` 里把 `trackTimeMs`/`judgedCount`/
   *  `hyperDashTransitionStartMs`/`objectStates[0].judgedAtMs` 一起读出（天然同源，不会有
   *  round 7c 踩过的"两个读点不同源"竞态），随即截图；在场探针在同一帧上做（暂停后画面稳定，
   *  不通过就是真的没画出来，不重试）。 */
  async function seekPausedAndRead(page: Page, targetMs: number, centerX: number, centerY: number): Promise<FrozenSample> {
    await seekToTrackTimeForScreenshot(page, targetMs)
    const diag = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="hud-progress"]') as HTMLElement | null
      const text = el?.textContent ?? ''
      const match = text.match(/^(\d+)\s*\//)
      const w = window as unknown as {
        __owGameplayRuleset?: () => { currentTrackTimeMs: number | null; hyperDashTransitionStartMs: number | null; objectStates: readonly { judgedAtMs: number | null }[] } | null
      }
      const ruleset = w.__owGameplayRuleset?.()
      return {
        judgedCount: match ? Number(match[1]) : NaN,
        trackTimeMs: ruleset?.currentTrackTimeMs ?? NaN,
        transitionStartMs: ruleset?.hyperDashTransitionStartMs ?? null,
        firstObjectJudgedAtMs: ruleset?.objectStates[0]?.judgedAtMs ?? null,
      }
    })
    // 39c 修复轮 7e（并发重负载下复现过：这里的探针也读到过近黑的 pixel/background，整帧都没画出来，
    // 与 `pauseGameplay()` 自己的探针同一类竞态——`seekPausedAndRead` 之前没有这层重试，`browser.
    // newPage()` 起的全新页面在服务器重负载下偶发比平时更慢）：与 `pauseGameplay()` 同款有界重试。
    // 39c 修复轮 7g（核实方 opus 核实报告第 5 节第 1/2/5 条）：探针改用 `catcherPresentAt()`——
    // 这个函数是 hyperdash 测试专用，判定后正在淡出的果实（x=296）落在默认接盘位置附近的旧"任意
    // 前景"探针窗口内，M-nocatcher-late 变异下曾靠这颗果实蒙混过关，最后是颜色断言兜底、探针本身
    // 没有真的在守；报错文案同样不再预判"不是产品缺陷"；重试也补上 annotation，供统计重截次数。
    const PROBE_MAX_ATTEMPTS = 3
    let pixel: readonly [number, number, number, number] = [0, 0, 0, 0]
    let backgroundPx: [number, number, number, number] = [0, 0, 0, 0]
    let found = false
    for (let attempt = 1; attempt <= PROBE_MAX_ATTEMPTS; attempt++) {
      const decoded = decodePng(Buffer.from(await page.screenshot()))
      pixel = decoded.getPixel(centerX, centerY)
      backgroundPx = decoded.getPixel(5, 5)
      found = catcherPresentAt(decoded, backgroundPx, centerX, centerY).present
      const diagEvents = await readCanvasDiagEvents(page)
      test.info().annotations.push({
        type: 'seek-paused-and-read-probe',
        description: `seekPausedAndRead(targetMs=${targetMs})：尝试 ${attempt}/${PROBE_MAX_ATTEMPTS}，found=${found}，pixel=${JSON.stringify(pixel)}，background=${JSON.stringify(backgroundPx)}，diagEvents=${JSON.stringify(diagEvents)}`,
      })
      if (found) break
      await waitForNextRenderFrame(page)
    }
    if (!found) {
      throw new Error(
        `seekPausedAndRead(targetMs=${targetMs}): 重试 ${PROBE_MAX_ATTEMPTS} 次后，暂停态确定帧里在默认接盘位置观测到没有接盘形状的前景，采样点 pixel=${JSON.stringify(pixel)} background=${JSON.stringify(backgroundPx)}。具体诊断见各次尝试的 annotations。`,
      )
    }
    return { pixel, trackTimeMs: diag.trackTimeMs, judgedCount: diag.judgedCount, transitionStartMs: diag.transitionStartMs, firstObjectJudgedAtMs: diag.firstObjectJudgedAtMs }
  }

  // 样本 1（要求 1，抓"链式每一节都闪回端点色"）：独立页面（新 context，库天然是空的）。seek 到
  // B 的名义时刻（5020）+30ms——B 判定时 hyperdash 从 ON 切到 OFF，`transitionStartMs` 与
  // `objectStates[0].judgedAtMs`（A 的判定时刻）在同一次读数里天然同源。onDurationMs = B 起播过渡
  // 的时刻 − A 判定时刻（A 这段 ON 真实跑了多久才被打断），代入 `chainChannelAt` 算出链式起点分数，
  // elapsed = 这次读到的 trackTimeMs − transitionStartMs，预测出"正确实现"与"旧缺陷（恒从端点
  // 起步）"两条曲线在这个精确 elapsed 下的颜色，断言实测值在正确曲线附近（容差 ±18）、且明显
  // 偏离旧缺陷曲线。
  // D86：样本 1 不需要钉 RNG——页里只有 A 的发光存活（B 漏接、无发光），A 放盘时盘是空的 ⇒ 不碰撞、
  // `computePositionInStack` 不抽随机数、localOffsetX 恒为 40（=296−256，本机 hook 读数），40 > 36（见
  // `HYPER_CHAIN_GLOW_CLEAR_MIN_OFFSET`），发光够不到采样点。
  const s1 = await setupPagePaused()
  const sample1 = await seekPausedAndRead(s1.page, 5050, s1.centerX, s1.centerY)
  const sample1TransitionStartMs = sample1.transitionStartMs ?? sample1.trackTimeMs
  const aJudgedAtMs = sample1.firstObjectJudgedAtMs ?? 5000
  const onDurationMs = sample1TransitionStartMs - aJudgedAtMs
  const elapsedAtFreeze = sample1.trackTimeMs - sample1TransitionStartMs
  const carryFraction = 1 - (1 - Math.max(0, Math.min(180, onDurationMs)) / 180) ** 5
  const correct1 = chainChannelAt(carryFraction, 0, elapsedAtFreeze)
  const buggy1 = chainChannelAt(1, 0, elapsedAtFreeze)
  test.info().annotations.push({
    type: 'hyper-chain-sample1-paused',
    description: `sample1.trackTimeMs=${sample1.trackTimeMs.toFixed(1)} judgedCount=${sample1.judgedCount} transitionStartMs=${sample1TransitionStartMs.toFixed(1)} aJudgedAtMs=${aJudgedAtMs.toFixed(1)} onDurationMs=${onDurationMs.toFixed(1)} elapsedAtFreeze=${elapsedAtFreeze.toFixed(1)} carryFraction=${carryFraction.toFixed(4)} correctR≈${correct1.r.toFixed(1)} buggyR≈${buggy1.r.toFixed(1)} correctG≈${correct1.g.toFixed(1)} correctB≈${correct1.b.toFixed(1)} 实测pixel=${JSON.stringify(sample1.pixel)}`,
  })
  expect(sample1.judgedCount, '样本 1：seek 到 5050 时 A/B 都应该已经判定过').toBe(2)
  expect(correct1.r - buggy1.r, `正确/旧缺陷两条曲线在这个 elapsed（${elapsedAtFreeze.toFixed(1)}ms）下差距太小（<10），onDurationMs（${onDurationMs.toFixed(1)}ms）算出来不合理——targetMs=5050 需要重新核对`).toBeGreaterThan(10)
  // 39c 修复轮 7f（核实方 opus 核实报告第 1 节第 2 条：暂停采样下 21 次基线实测 G/B 与官方线性空间
  // 公式预测全部相差 ≤1，判据可以从 ±18 收紧到 ±3）：加通道上下限，让 M-srgb 精确红。
  // 39c 修复轮 7h（changedExistingAssertions）：主判据从 G 换成 R——R 是 `HYPER_CATCHER_RGB` 里唯一
  // 对残影免疫的通道（残影同颜色，加法贡献恒为 0），见该常量与 `chainChannelAt` 头注释。
  // 39c 修复轮 7i（`.tmp/39cc-verify-r9.md` 第 8 节）：`HYPER_CATCHER_RGB` 改 `[0,180,255]` 后，
  // B 的目标值与白色端点相同（都是 255），`chainChannelAt` 算出来的 `correct.b`/`buggy.b` 对任何
  // fraction 恒等于 255——不再是一条会变化的曲线，B 的紧窗口判据退化成了一句"应该精确等于 255"，
  // 改成语义相符的下限 `>225`（饱和通道对残影免疫：残影只能叠加，会被 8-bit 裁到 255，不会把这条
  // 阈值顶穿；接盘黑/没画/G↔B 换序都会让 B 明显跌破 225）。G 同样改成下限 `>HYPER_CATCHER_RGB[1]-30
  // =150`（正确曲线上 G 的取值范围是 `[180,255]`，180 是渐变走到底的极限值，170 一样不可能跌破 150；
  // 残影只会把 G 往上抬，不会让这条下限变得更难满足）——R 仍然是渐变曲线唯一的完整校验（双边容差 +
  // gap + 中点三件套），G/B 只做"没有整体跑偏/没有换色/没有变黑"这类粗粒度哨兵，不要求跟随渐变曲线。
  expect(
    sample1.pixel[0],
    `样本 1：R 通道应该接近正确曲线预测值 ${correct1.r.toFixed(1)}（容差 ±3，暂停态确定帧下 21 次基线实测精度 ≤1），远离旧缺陷预测值 ${buggy1.r.toFixed(1)}——实际 ${JSON.stringify(sample1.pixel)}`,
  ).toBeGreaterThan(correct1.r - 3)
  expect(sample1.pixel[0]).toBeLessThan(correct1.r + 3)
  expect(sample1.pixel[0], `样本 1：不应该接近旧缺陷预测值 ${buggy1.r.toFixed(1)}`).toBeGreaterThan((correct1.r + buggy1.r) / 2)
  expect(sample1.pixel[1], `样本 1：G 通道下限（正确曲线取值范围 [180,255]，见头注释算式），实际 ${JSON.stringify(sample1.pixel)}`).toBeGreaterThan(HYPER_CATCHER_RGB[1] - 30)
  expect(sample1.pixel[2], `样本 1：B 通道下限（皮肤色 B=255 与白端点相同，见头注释算式），实际 ${JSON.stringify(sample1.pixel)}`).toBeGreaterThan(225)
  await s1.page.close()

  // 样本 2（要求 3，抓"渐变被拔成瞬切"，M4）：独立页面。seek 到 C 的名义时刻（6200）+30ms——C 离
  // B 很远（不同页面，且本页面里 C 是第一次真正的 hyperdash 触发，从纯白起步，fraction=0），
  // elapsed=这次读到的 trackTimeMs − transitionStartMs，代入 `chainChannelAt` 算出精确预测色。
  // 瞬切（M4）会精确显示 hyperColour（G=140，不随 elapsed 变化），与任何 elapsed>0 下的正确预测值
  // 都有明显差距（OutQuint 在 t→0 附近导数很大）。
  //
  // 39c 修复轮 7c 排查出的两条独立根因（都记在夹具头注释与 `pauseGameplay`/`seekPausedAndRead`
  // 头注释里，这里不重复）：① 夹具 x 坐标被 `convert.ts:337 clampX()` 裁剪，导致 C 从未被赋
  // `hyperDashTarget`（已通过把 D 的 x 改到 0 端修复）；② 两个读点不同源的竞态（已通过
  // `seekPausedAndRead` 同一次 `evaluate()` 读全部字段修复）。接盘位置本身从来不是问题——接盘
  // 全程不按任何方向键，hyperdash 只放大移动速度、不会在无按键时把接盘自动"送"过去，物理位置
  // 始终停在 `PLAYFIELD_WIDTH/2=256`，C（x=296）全程都在可捕获范围内（catchHalfWidth(CS=4)≈48.7）。
  const s2 = await setupPagePaused(HYPER_CHAIN_S2_RNG_SEED) // D86：钉住 C 被抖开的位置，原因见文件末尾 D86 段（`HYPER_CHAIN_S2_RNG_SEED`）
  // D86 / D191（02h）：seek 之前页面上已经有 `Math.random` 消费者（19c 起的起播前预热），init 时的播种会被它们
  // 消耗掉，所以在**第一次 seek 之前**把状态重置回同一个种子，seek 里的抽取从序列开头算起，不依赖 seek 之前的调用次数。
  await reseedMathRandom(s2.page, HYPER_CHAIN_S2_RNG_SEED)
  const sample2 = await seekPausedAndRead(s2.page, 6230, s2.centerX, s2.centerY)
  const sample2TransitionStartMs = sample2.transitionStartMs ?? sample2.trackTimeMs
  const elapsedAtFreeze2 = sample2.trackTimeMs - sample2TransitionStartMs
  const correct2 = chainChannelAt(0, 1, elapsedAtFreeze2)
  test.info().annotations.push({
    type: 'hyper-chain-sample2-paused',
    description: `sample2.trackTimeMs=${sample2.trackTimeMs.toFixed(1)} judgedCount=${sample2.judgedCount} transitionStartMs=${sample2TransitionStartMs.toFixed(1)} elapsedAtFreeze=${elapsedAtFreeze2.toFixed(1)} correctR≈${correct2.r.toFixed(1)} correctG≈${correct2.g.toFixed(1)} correctB≈${correct2.b.toFixed(1)} 实测pixel=${JSON.stringify(sample2.pixel)}`,
  })
  expect(sample2.judgedCount, '样本 2：seek 到 6230 时 A/B/C 都应该已经判定过').toBe(3)
  // D86 前提断言（先于下面所有像素断言）：C 的加法打击发光必须离采样点（接盘中心）足够远，否则它会把 R 抬高
  // 0…+9，R 断言就不再只测渐变。判据与单位见文件末尾 D86 段的 `HYPER_CHAIN_GLOW_CLEAR_MIN_OFFSET`。取「所有存活发光里离采样点最近的
  // 那条」的 |localOffsetX|（发光左右对称，负偏移同样危险）；至少要有一条存活发光，否则诊断的对象（C 的发光）已经不在页里。
  const glowOffsets2 = await readLiveGlowOffsets(s2.page)
  const nearestGlowOffset2 = glowOffsets2.length > 0 ? Math.min(...glowOffsets2.map((o) => Math.abs(o))) : Number.NaN
  test.info().annotations.push({
    type: 'hyper-chain-sample2-glow',
    description: `seed=${HYPER_CHAIN_S2_RNG_SEED} 存活发光 localOffsetX=${JSON.stringify(glowOffsets2)} 最近=${nearestGlowOffset2.toFixed(2)}（阈值 ≥${HYPER_CHAIN_GLOW_CLEAR_MIN_OFFSET}，≈${(nearestGlowOffset2 * 1.71).toFixed(1)}px）`,
  })
  expect(glowOffsets2.length, `D86 前提：样本 2 页里 seek 到 6230 时应有 C 的打击发光存活（elapsed<400ms），实际 localOffsetX 列表 ${JSON.stringify(glowOffsets2)}——C 的发光不在了，前提断言没有对象`).toBeGreaterThan(0)
  expect(
    nearestGlowOffset2,
    `D86（19g）：样本 2 里打击发光已经移到采样点（接盘中心）上——存活发光里最近的一条 |localOffsetX|=${nearestGlowOffset2.toFixed(2)} < ${HYPER_CHAIN_GLOW_CLEAR_MIN_OFFSET}（≈${(nearestGlowOffset2 * 1.71).toFixed(1)}px；加法发光会把该处 R 抬高 0…+9，下面的 R 断言会因此假红，与渐变无关）。全部存活发光 localOffsetX=${JSON.stringify(glowOffsets2)}，种子=${HYPER_CHAIN_S2_RNG_SEED}。` +
      `最可能的原因：夹具里 A/C 的位置变了，或产品里 \`computePositionInStack\` 的随机抽取次数/次序变了（种子对应的抽取序列不再把 C 抖到远处）；到 \`.scratch/DEBTS.md\` D86 与 \`19g-evidence/\` 看机制，重新选种子，并把阈值判据（文件末尾 D86 段 \`HYPER_CHAIN_GLOW_CLEAR_MIN_OFFSET\` 的注释）重新核对。`,
  ).toBeGreaterThanOrEqual(HYPER_CHAIN_GLOW_CLEAR_MIN_OFFSET)
  // 39c 修复轮 7h（changedExistingAssertions）：主判据从 G 换成 R，理由与样本 1 相同——见该处注释与
  // `HYPER_CATCHER_RGB`/`chainChannelAt` 头注释。M4（瞬切）恒精确显现 hyperColour 本身（R=0，不随
  // elapsed 变化），与样本 1 同一条纪律：既要求"接近正确曲线"，也单独要求"明显偏离瞬切值"（中点
  // 判据），不满足于只有一个下限——纯下限在 `correct2.r` 算出偏低时会让瞬切的 0 蒙混过关。
  expect(correct2.r - HYPER_CATCHER_RGB[0], `正确预测值太接近瞬切值 0（<10），判别力不够——targetMs=6230 需要重新核对`).toBeGreaterThan(10)
  // 39c 修复轮 7f：同样从 ±18 收紧到 ±3；7h 把主判据通道从 G 换成 R；7i 把 G/B 从紧窗口改成下限
  // （算式与样本 1 头注释同一处：B 目标值与白端点相同、恒为 255，G 正确曲线取值范围 [180,255]），
  // R 仍然是渐变曲线唯一的完整校验。
  expect(sample2.pixel[0], `样本 2（渐变不应该被拔成瞬切）：R 通道应该接近正确预测值 ${correct2.r.toFixed(1)}（容差 ±3），瞬切会精确等于 ${HYPER_CATCHER_RGB[0]}，实际 ${JSON.stringify(sample2.pixel)}`).toBeGreaterThan(correct2.r - 3)
  expect(sample2.pixel[0]).toBeLessThan(correct2.r + 3)
  expect(sample2.pixel[0], `样本 2：不应该接近瞬切值 ${HYPER_CATCHER_RGB[0]}`).toBeGreaterThan((correct2.r + HYPER_CATCHER_RGB[0]) / 2)
  expect(sample2.pixel[1], `样本 2：G 通道下限（正确曲线取值范围 [180,255]，见样本 1 头注释算式），实际 ${JSON.stringify(sample2.pixel)}`).toBeGreaterThan(HYPER_CATCHER_RGB[1] - 30)
  expect(sample2.pixel[2], `样本 2：B 通道下限（皮肤色 B=255 与白端点相同，见样本 1 头注释算式），实际 ${JSON.stringify(sample2.pixel)}`).toBeGreaterThan(225)
  await s2.page.close()

  expect(allErrors, `页面错误:\n${allErrors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------
// D86 / 19g（`.scratch/DEBTS.md` D86；证据 `.scratch/rebuild/lane-reports-2026-10-01/19g-evidence/summary.txt`
// 的 `=== D86 ===` 段与 `journal.txt`）：`:2425` 那条 hyperdash 渐变测试的样本 2 偶发红，**不是截图时机、也不是产品缺陷**。
// 机制：样本 2 页里 C（x=296）落在 A 的盘上位置（localOffsetX=40）上，`computePositionInStack`
// （`CatchPlayfieldRenderer.ts:390-403`）用**无种子**的 `Math.random()` 把它抖开（官方 `Catcher.cs:218-224`
// 同样无种子，产品是对的）；C 的打击发光是**加法混合**，画在同一个抖动后的 X 上（`:1668-1682`）。发光落得
// 靠近接盘中心时，会给采样点（接盘中心）的 R 额外加 0…+9，顶穿 `< r+3` 的容差。截图与同帧读回逐像素相等、
// 接盘自己的填充色与预测相符（19g 诊断），所以预测公式没错，是它漏算了这一项加法发光。
// 钉住随机源后 R 断言重新成为纯粹的渐变断言：样本 2 的页面用种子固定的 `Math.random`（不是常量——常量会让
// 所有随机循环退化），并在像素断言前先断言「发光离采样点够远」，前提一旦被夹具或产品改动破坏，就确定性地
// 红在这条前提上、并写明原因，而不是再回到偶发红。
// ---------------------------------------------------------------------

/** 样本 2 页面 `Math.random` 的种子。选它的依据：mulberry32 在该种子下，C 的发光中心落在 `localOffsetX≈50.58`
 *  （见下面 `HYPER_CHAIN_GLOW_CLEAR_MIN_OFFSET` 的判据，远在阈值之外）。
 *
 *  用例在 `pauseGameplay` 之后、第一次 seek 之前重新播种（`reseedMathRandom`），这是用例自己的前提：seek 里的 4 次抽取
 *  永远是这个种子序列的前 4 个，与页面上其它 `Math.random` 的消费者无关。28d（`922db64`）起断连音的噪声层改用固定种子的
 *  xorshift32（`src/skin/audio/wavSynth.ts`），合成不再消耗页面的 `Math.random`，所以起播前的采样预热（`SamplePlayer.warmRunSamples`）
 *  不会把这个序列推走。19c 到 28d 之间的旧前提（预热消耗 `Math.random`）已经不存在。 */
const HYPER_CHAIN_S2_RNG_SEED = 12345

/** 发光中心离采样点（接盘中心）至少要有这么远，加法发光才碰不到采样点。单位：`localOffsetX`，即
 *  `__owCatchPlate().hitLighting[].localOffsetX`（接盘缩放空间；屏幕 X = 接盘 X + localOffsetX·2S 再乘
 *  transform.scale，本页 1280×720、CS4 下 1 单位 = 1.710 px，由 hook 的 `render.centreX` 差值与
 *  `localOffsetX` 差值实测得出）。判据：
 *    - 诊断剂量-响应（`summary.txt` 的 `ox->addR(red)` 行；`ox` = 同一个 `localOffsetX`，该页只有 C 的发光存活）：
 *      23.69→+9、25.95→+6、26.34→+5、28.39→+3、29.11→+2、30.37→+1，**32.47 及以上→0**（自然 20 次 +
 *      钉 0.15 的 8 次 + 钉 0.85 的 8 次，无一例外）；
 *    - 几何交叉核对：faint 层 sprite 半宽 = `render.faintWidthPx`/2 = 58.48 px = 34.2 单位，采样点在它之外时
 *      加法贡献按构造恒为 0，与上一条的零点（32.47，sprite 边缘处 alpha 取整为 0）一致；
 *    - 取 36：高于已测的最大零点 32.47 与 sprite 边缘 34.2，余量 ≥ 1.8 单位（≈ 3 px）。 */
const HYPER_CHAIN_GLOW_CLEAR_MIN_OFFSET = 36

/** 在页面脚本执行之前把 `Math.random` 换成 mulberry32（种子固定的 32 位伪随机，输出 [0,1)，与原契约同域）。
 *  必须在 `page.goto` 之前调用。只用于需要钉住产品里「官方 RNG 无种子」这一处行为的测试页，不改任何 `src/`。
 *  同时在页面上暴露 `window.__owSeedMathRandom(seed)`：把同一个生成器的状态重置到 `seed`（`reseedMathRandom` 调它）。
 *  init 时的播种保留，但不能单靠它——seek 之前的消费者见 `HYPER_CHAIN_S2_RNG_SEED` 的注释。 */
async function installSeededMathRandom(page: Page, seed: number): Promise<void> {
  await page.addInitScript((s: number) => {
    let state = s >>> 0
    Math.random = () => {
      state = (state + 0x6d2b79f5) >>> 0
      let t = state
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    ;(window as unknown as { __owSeedMathRandom?: (n: number) => void }).__owSeedMathRandom = (n: number) => {
      state = n >>> 0
    }
  }, seed)
}

/** 把 `installSeededMathRandom` 装的生成器重置到 `seed`，使此后的 `Math.random` 序列从头开始。入口不存在直接抛错——
 *  页面没装过种子（或入口被改名）时，不能让这一步静默变成空操作而把前提断言留给偶然。 */
async function reseedMathRandom(page: Page, seed: number): Promise<void> {
  const ok = await page.evaluate((s: number) => {
    const fn = (window as unknown as { __owSeedMathRandom?: (n: number) => void }).__owSeedMathRandom
    if (!fn) return false
    fn(s)
    return true
  }, seed)
  if (!ok) throw new Error('reseedMathRandom: window.__owSeedMathRandom 不存在（这个页面没有经 installSeededMathRandom 播种）')
}

/** 读 `__owCatchPlate().hitLighting` 里每条**视觉存活**（0≤elapsed<400ms，钩子自己过滤）的打击发光的
 *  `localOffsetX`。钩子不存在直接抛错——不能让「没有钩子」被读成「没有发光」而静默通过前提断言。 */
async function readLiveGlowOffsets(page: Page): Promise<number[]> {
  const offsets = await page.evaluate(() => {
    const hook = (window as unknown as { __owCatchPlate?: () => { hitLighting: readonly { localOffsetX: number }[] } }).__owCatchPlate
    return hook ? hook().hitLighting.map((e) => e.localOffsetX) : null
  })
  if (offsets === null) throw new Error('readLiveGlowOffsets: window.__owCatchPlate 不存在（catch 渲染器没挂载，或测试钩子被改名/删除）')
  return offsets
}
