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

//
// 36c（2026-10-16，方案 (b)）：故事板与背景不再是 DOM 层，而是画进游玩用的同一个不透明 Pixi 帧缓冲
// （`src/engine/storyboardStage/GameplayScene.ts`）。本文件原来读 DOM 的用例随之改写：
//   - 精灵数 / 层显隐 → `window.__owStoryboardState()`（`{ underlay, overlay }`，只列可见层里的在场精灵）；
//   - 「dim 真的把画面压暗」→ 读 `page.screenshot()` 的合成像素（原来读 CSS filter 串、再喂离屏 canvas——filter 已不存在）；
//   - 「canvas 空白处必须透明」→ 取反：canvas 必须不透明（上下文 alpha:false），背景层探针与空白处的像素都由画布自己画出。
//   「requestSeek 前跳」与「结算页延迟」两条不读故事板的显示，只走音频游标与 playState，原样保留。
//   新的像素契约（加法混合、dim 同乘、模糊、资源释放……）在 `tests/36c-gameplay-framebuffer.spec.ts`。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { DEFAULT_DIM_LEVEL } from '../src/screens/background/backgroundVisuals.ts'
import { buildSolidColorPng } from './helpers/pngTools'
import { backdropState, describeStoryboardFrame, expectNear, probeRgb, probeRgbSettled, sbToPage, stageBox, storyboardState, waitStoryboardFrame } from './helpers/framebuffer36c'
import { hideHudForPixels } from './helpers/pauseMenu'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'

// 50h：本文件读合成后的游玩画布像素（探针精灵的中心点 3×3 / 8×8）；游玩中背景栈视差把背景缩放 1.002、随光标平移约 1 px
// （`OsuScreenStack.cs:66-67`、`Player.cs:69`），6×6 的探针精灵会被挪出读取窗。开机即关视差：背景根节点的变换是单位阵（理由见 `parallaxOffAtBoot`）。
test.use({ storageState: parallaxOffAtBoot })

/** 默认 DimLevel 0.7 → 根 tint 0x4d（= 77/255），像素读数的乘数。 */
const G = 77 / 255
const CIRCLE = { x: 256, y: 192, timeMs: 300 }
/** 75：OD0 的 meh 窗 = floor(200) − 0.5（`OsuHitWindows.cs:14`、`:43`）。圈超出它就被自动判 miss（`DrawableHitCircle.cs:137`）。 */
const OD0_MEH_WINDOW_MS = 199.5
/** 75：圈被判 miss、计分完成、dim 离开 0.7 的谱面时刻（≈ 499.5）。dim 恰为 0.7 的平台在它之前结束。 */
const PLATEAU_END_MS = CIRCLE.timeMs + OD0_MEH_WINDOW_MS
/** 47d：「Overlay / 空白处」那份探针夹具（`buildStackingProbeOsz`）里唯一的圈的时刻；它被自动判 miss 的时刻（dim 平台的尾）= 圈时刻 + OD0 的 meh 窗。 */
const STACKING_PROBE_HIT_MS = 1500
const STACKING_PLATEAU_END_MS = STACKING_PROBE_HIT_MS + OD0_MEH_WINDOW_MS
/** 75：探针精灵（`sb-probe.png`）F 命令的起止（见 `buildStoryboardOsz`）：在场精灵 = 3 只在 [0, 800)，= 4 只在 [800, 1600)。 */
const PROBE_FADE_IN_MS = 800
const PROBE_FADE_OUT_MS = 1600
/** 故事板尾声（Foreground/Fail/Pass 三个精灵共用的 F 命令结束时间）——比 hit circle 晚得多，
 *  专门覆盖"通关后仍要等故事板放完"这条延迟路径。也是 `storyboard.latestEventTime` 的值。 */
const STORYBOARD_LATEST_EVENT_MS = 3500
/** 官方 `Player.cs:51` 的 `RESULTS_DISPLAY_DELAY`。 */
const RESULTS_DISPLAY_DELAY_MS = 1000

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
      // 48t：官方只读文件名等于「艺术家 - 标题 (谱师).osb」的独立故事板（`WorkingBeatmapCache.cs:306-312`、`:354-361`），文件名照上面 [Metadata] 手写。
      '36b - 36b Storyboard Fixture (36b).osb': new TextEncoder().encode(osbText),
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
  const hitTime = STACKING_PROBE_HIT_MS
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

test('导入带故事板的谱面并开始游玩：故事板精灵真的画进了游玩帧缓冲，且随谱面时钟真实推进', async ({ page }) => {
  await importAndStart(page)
  // 36c：故事板（含 Overlay 层）不再是 DOM 节点，而是 `GameplayScene` 里两个 `StoryboardStage` 的 Pixi 精灵，与背景、玩法画进同一个
  // 不透明帧缓冲。结构读 `__owStoryboardState`（`{ underlay, overlay }`，只列**可见层**里的在场精灵），像素读 `page.screenshot()`。
  // 故事板的 F 命令从 t=0 起就是 alpha=1。起播是 −1700（16c：`min(0, 300 − max(2000, 600), 故事板最早事件 0)`；旧 −300），trackTimeMs 要走过
  // 1700 ms 才到 0，精灵到 0 才在场；这里的 `early` 读的是起播后头一刻，只看两层的可见性，不看精灵数。
  const early = await storyboardState(page)
  expect(early, '缺少 __owStoryboardState 钩子（36c）').not.toBeNull()
  expect(early!.underlay?.visible, 'underlay（Background / Fail / Pass / Foreground 层）可见').toBe(true)
  expect(early!.overlay?.visible, 'overlay（Overlay 层）可见').toBe(true)

  // 75：下面三处读数（dim 平台、在场 = 3、在场 = 4）都只在一段谱面时刻里成立，用 `waitStoryboardFrame` 在页面里逐帧取样、窗口内读到为止，
  // 窗口上沿一过就带着那一帧的读数失败（谱面时刻、两层 dim 与 tint、在场路径）。此前用 Node 侧的 `expect.poll`（退避间隔最长 1000 ms），
  // 前一个 poll 通过的时刻是窗口里的随机一点，后面的 poll 常从窗口之后才开始：dim 读不到 0.7，跑满超时，到那时游玩屏已进结算，钩子返回 null，报 NaN。
  // 所以三处按窗口先后排，并且排在 `__owStoryboardSampleTriggerCount` / `ConnectCount` 那两处「等了才返回、耗时不定」的步骤前面。
  //
  // 02f（DEBTS D96）→ 36c → 37b：dim 的终态由「产品相位」与间奏信号共同决定。
  //   - 起播（−1700）切到 `playing` 后，两个 stage 的 dim 走 800 ms OutQuint 到默认 0.7，根容器 tint = `Gray(1−0.7)` = 0x4d4d4d（Pixi 在顶点色里逐级相乘，包括加法精灵）。
  //     开场之前算间奏的判据是 `time < GameplayStartTime`（官方 `BreakTracker.cs:66`；`GameplayStartTime` = 首个物件 − max(2000, preempt) = 300 − 2000 = −1700，
  //     `DrawableOsuRuleset.cs:87`），起播时刻本身（−1700）不算，所以 0.7 在起播 800 ms 之后（谱面时刻约 −900）就位。
  //   - 这张谱面只有一个圈（300 ms，OD0）。它超出 meh 窗（`OsuHitWindows.cs:14`、`:43`：OD0 时 floor(200) − 0.5 = 199.5）后被自动判 miss（`DrawableHitCircle.cs:137`），
  //     约在谱面时刻 500。计分完成，官方 `scoreProcessor.HasCompleted` 让 `IsBreakTime` 为真（`BreakTracker.cs:66`），故事板与背景的有效压暗 = 0.7 − 0.3 = 0.4
  //     （`UserDimContainer.cs:56-58`，`Player.cs:1144`）。所以 dim 恰为 0.7 只在「起播后 800 ms（约 −900）～ 圈被判 miss（约 500）」这段约 1.4 s 的平台上，读数必须在平台内逐帧取；
  //     圈被判 miss 之后的读数（下面像素那一段）按 0.4。
  const plateau = await waitStoryboardFrame(page, { dim: DEFAULT_DIM_LEVEL, untilMs: PLATEAU_END_MS })
  expect(plateau.hit, describeStoryboardFrame(plateau, `两个 stage 的 dim 应在平台内读到 ${DEFAULT_DIM_LEVEL}（02f，DEBTS D96；平台 = 起播后 800 ms 至谱面时刻 ${PLATEAU_END_MS}）`)).toBe(true)
  // tint 取命中那一帧的，与 dim 同帧。
  expect(plateau.tint[0], describeStoryboardFrame(plateau, 'underlay 根 tint = Gray(1−0.7)')).toBe(0x4d4d4d)
  expect(plateau.tint[1], describeStoryboardFrame(plateau, 'overlay 根 tint = Gray(1−0.7)')).toBe(0x4d4d4d)

  // fg + pass（underlay，Fail 层在满血时整层隐藏、不列出）+ overlay（overlay）——探针精灵（sb-probe.png）的 F 命令要到 800ms 才开始淡入，
  // 所以只在谱面时刻 [0, 800) 里是 3 个（alpha=0 时 `isSpriteAlive` 为假，见 `evaluate.ts` 的 `spriteLifetimeStart`）；路径取命中那一帧的。
  const three = await waitStoryboardFrame(page, { spriteCount: 3, untilMs: PROBE_FADE_IN_MS })
  expect(three.hit, describeStoryboardFrame(three, '起播后在场精灵应为 fg + pass + overlay（窗口 [0, 800)）')).toBe(true)
  expect(three.paths, describeStoryboardFrame(three, '在场精灵路径')).toEqual(['sb-fg.png', 'sb-overlay.png', 'sb-pass.png'])

  // 核实方证伪 #4：探针精灵的 F 命令在 [800,1600) 区间才 alive——这个跳变直接依赖 `trackTimeMs`
  // 真的在流逝；接线拔掉、`trackTimeMs` 被冻结在 0 时，在场精灵数会永远停在 3（窗口上沿一过就带着读数失败）。
  const four = await waitStoryboardFrame(page, { spriteCount: 4, untilMs: PROBE_FADE_OUT_MS })
  expect(four.hit, describeStoryboardFrame(four, '探针精灵淡入后应在场（4 个，窗口 [800, 1600)）')).toBe(true)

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

  // 像素读数放在 trackTime ≥ 1200 之后（见下）：命中圈会盖住 Foreground 精灵到它被判 miss 并淡出。这一步原先排在「在场 = 4」之前，现在「在场 = 4」已在上面逐帧读过。
  await page.waitForFunction(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= 1200, {
    timeout: 5000,
  })

  // 圈（300 ms）被判 miss 之后计分完成 → 间奏 → 有效压暗 0.7 − 0.3 = 0.4（见上），两个 stage 的 dim 走 800 ms OutQuint 到 0.4，根 tint = Gray(0.6) = 0x999999。
  // 先 poll 到终态再读像素，不依赖「≥1200 ms 一定比过渡宽」这种旁证。结算页要等故事板结束（3500 ms）之后，读数窗口足够。
  const COMPLETED_DIM = DEFAULT_DIM_LEVEL - 0.3
  await expect
    .poll(async () => {
      const s = await storyboardState(page)
      return [s?.underlay?.dim ?? Number.NaN, s?.overlay?.dim ?? Number.NaN].every((d) => Math.abs(d - COMPLETED_DIM) < 1e-6)
    }, { message: `计分完成后两个 stage 的 dim 应过渡到 ${COMPLETED_DIM}（BreakTracker.cs:66 的 HasCompleted 算间奏）` })
    .toBe(true)
  const settled = await storyboardState(page)
  expect(settled!.underlay!.tint, 'underlay 根 tint = Gray(1−0.4)').toBe(0x999999)
  expect(settled!.overlay!.tint, 'overlay 根 tint = Gray(1−0.4)').toBe(0x999999)

  // 修复轮 2：核实方证伪 #1/#2/#3——不读任何元素的 CSS 属性数值（那正是「假形状」：只证明某个元素的属性对，不证明画面真的暗了），
  // 读合成后的真实像素：Foreground 红 `sb-fg.png` (255,0,0) 压暗后（计分完成后有效压暗 0.4）≈ (153,0,0)，Overlay 青 `sb-overlay.png` (0,255,255)
  // 压暗后 ≈ (0,153,153)——后者是对 Overlay 层此前靠 z-index 逃过 dim 这条缺陷的直接反证（tint 在根上，不区分层）。
  // 命中圈（osu 坐标 256,192，在屏幕中心）会盖住 Foreground 精灵到它被判 miss 并淡出，所以读数放在 trackTime ≥ 1200 之后
  // （上面已等过）；Foreground 精灵（4×4 故事板像素 ≈ 6 CSS px）与 Overlay 精灵（放大 25 倍，100×100 故事板像素）不重叠。
  const stage = await stageBox(page)
  const fgAt = sbToPage(stage, 256, 192)
  const ovAt = sbToPage(stage, 320, 240)
  const GC = 1 - COMPLETED_DIM
  // 75：读到落在期望值 ± 6 里为止（至多 3 次，隔两帧），原容差不变；单次读偏留痕，连读 3 次都偏仍然红。理由见 `probeRgbSettled`。
  const fgProbe = await probeRgbSettled(page, fgAt.x, fgAt.y, 3, [255 * GC, 0, 0], 6)
  const ovProbe = await probeRgbSettled(page, ovAt.x, ovAt.y, 8, [0, 255 * GC, 255 * GC], 6)
  const deviations = [
    ...fgProbe.deviations.map((rgb) => `Foreground ${rgb.map((v) => v.toFixed(0)).join(',')}`),
    ...ovProbe.deviations.map((rgb) => `Overlay ${rgb.map((v) => v.toFixed(0)).join(',')}`),
  ]
  if (deviations.length > 0) test.info().annotations.push({ type: '75-单帧读偏', description: deviations.join('；') })
  const [fr, fg, fb] = fgProbe.rgb
  const [or, og, ob] = ovProbe.rgb
  expectNear(fr, 255 * GC, 6, 'Foreground 红精灵 R（计分完成后压暗到 ≈153）')
  expectNear(fg, 0, 6, 'Foreground 红精灵 G')
  expectNear(fb, 0, 6, 'Foreground 红精灵 B')
  expectNear(or, 0, 6, 'Overlay 青精灵 R')
  expectNear(og, 255 * GC, 6, `Overlay 青精灵 G 应被压暗到 ≈153（此前因 z-index 逃过 dim 会读到 255）`)
  expectNear(ob, 255 * GC, 6, 'Overlay 青精灵 B')
})

test('修复轮 3：核实方证伪 #1——Overlay 图层必须画在 playfield 前面,不能被挂在其后', async ({ page }) => {
  await importOsz(page, buildStackingProbeOsz(), 'fixture-36b-stacking-probe.osz')

  // 等到命中圈已经 spawn（AR9 preempt=600ms,hitTime=1500ms,spawn≈900ms）、还没被判定
  // （OD0 给足判定窗口）——这个时刻命中圈本体 + approach circle 必然覆盖屏幕中心。
  await page.waitForFunction(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= 1300, {
    timeout: 5000,
  })

  // 36c：Overlay 精灵是 Pixi 精灵，位置由故事板坐标 (320,240) 经 `sbToPage` 换到页面坐标（读钩子里的 bounds 核对落点），
  // 像素读 `probeRgb`（`page.screenshot()`，47d 起经 GL 读回印证、不一致重拍）。
  const stage = await stageBox(page)
  const at = sbToPage(stage, 320, 240)
  const state = await storyboardState(page)
  const overlaySprite = state?.overlay?.sprites.find((s) => s.path === 'sb-overlay.png')
  expect(overlaySprite, 'Overlay 探针精灵应已经在 overlay stage 里').toBeDefined()
  // 钩子里的 `bounds` 是 Pixi 全局坐标（舞台局部、CSS px）：包围盒中心应落在 `sbToPage` 算出的点上，探针读的就是精灵正中。
  const b = overlaySprite!.bounds
  expectNear(b.x + b.width / 2, at.x - stage.x, 3, 'Overlay 精灵包围盒中心 x（舞台局部）')
  expectNear(b.y + b.height / 2, at.y - stage.y, 3, 'Overlay 精灵包围盒中心 y（舞台局部）')
  // 47d：原先直接 `page.screenshot` 取 16×16 里的一个像素；改走 `probeRgb`（中心 2×2 的均值，经 GL 读回印证）。
  const overlayPixel = await probeRgb(page, Math.round(at.x), Math.round(at.y), 2)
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

test('36c（取代修复轮 3 的「canvas 空白处必须透明」）：游玩画布不透明，Background 层探针精灵与空白处的像素都是画布自己画出的、压暗后的值', async ({ page }) => {
  await importOsz(page, buildStackingProbeOsz(), 'fixture-36b-stacking-probe.osz')

  // 此前（36b 修复轮 3）：canvas 必须透明（`backgroundAlpha: 0`），否则铺满 `.stage` 的 canvas 会把 DOM 里的背景层与故事板整个盖住。
  // 36c 之后背景与故事板都画进同一个帧缓冲，方向反过来：canvas 必须**不透明**（`alpha:false` 的 WebGL 上下文），
  // `add` 才是相对背景的纯加法（DEBTS D64）。三条直接证据：
  //   1. 上下文属性 `alpha === false`（`backgroundAlpha: 0` 接线点被恢复时变成 true）；
  //   2. Background 层探针精灵（品红 (255,0,255)，故事板 (40,40)）的像素 = 压暗后的 (77,0,77)——它现在由画布自己画；
  //   3. 空白处的像素 = 背景图（这个夹具里是被当成背景的第一个 Sprite）压暗后的值，不是纯黑、也不是透出的 DOM。
  const ctxAlpha = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="playfield-stage"] canvas') as HTMLCanvasElement | null
    if (!canvas) return 'no-canvas'
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null
    return gl ? gl.getContextAttributes()?.alpha : 'no-context'
  })
  expect(ctxAlpha, 'playfield canvas 的 WebGL 上下文属性 alpha 必须是 false').toBe(false)

  // 47d：读数窗口。这个夹具的圈在 `STACKING_PROBE_HIT_MS`（1500），OD0 的 meh 窗 199.5（`OsuHitWindows.cs:14`、`:43`），约 1699.5 被自动判 miss（`DrawableHitCircle.cs:137`），
  // 之后计分完成 → 间奏，dim 从 0.7 走 800 ms OutQuint 到 0.4（`BreakTracker.cs:66`、`UserDimContainer.cs:56-58`），背景与探针都会变亮。
  // dim 恰为 0.7 的平台 = 起播过渡结束（谱面时刻约 0 之前）～ 1699.5。原先等到 ≥ 1300 才读，平台尾只剩 ~400 ms，Playwright 的往返在负载下一慢，空白处就读进了 0.7 → 0.4 的过渡里：
  // 本机 02k 段 B 负载（16 个忙等进程）下 10 次里 6 次读到 G = 94 ~ 108（目标 77），远端 x10 里 1 次 G = 88、1 次 110；截图与 GL 读回一致，是真实的过渡画面、不是旧帧，重拍救不了。
  // 这两处像素（左侧品红探针、左缘空白处）既不会被命中圈盖到（圈在屏幕中心），HUD 读前也隐藏，所以在平台的前半段读：等到 ≥ 400 就读，留出 ~1.3 s 余量。
  await page.waitForFunction(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= 400, {
    timeout: 5000,
  })
  // 07b 起游玩 HUD 是官方 Argon 整套，盖在画布之上：分数（`ArgonSkin.cs:191-192`，原点 TopRight、位置 (250, 50)）的末位数字与两块斜切底板
  // 正好落在故事板 (40,40) 上（1280×720 下页面 (220,60)；带 HUD 读到 (111,105,130)，不画 HUD 读到 (77,0,77)）。这里量的是画布像素，读数前不画 HUD（同 ae0620e4）。
  await hideHudForPixels(page)
  const stage = await stageBox(page)
  const probe = sbToPage(stage, 40, 40)
  const [pr, pg, pb] = await probeRgb(page, probe.x, probe.y, 8)
  expectNear(pr, 255 * G, 6, '品红探针 R（≈77；canvas 若变回透明且背景层不在，这里读到的是页面底色）')
  expectNear(pg, 0, 6, '品红探针 G')
  expectNear(pb, 255 * G, 6, '品红探针 B')

  // 空白处：舞台靠左、离 HUD 与命中圈都远的一点。这个夹具没有 Background 事件，解析器按官方的兜底（`parser.ts` 的 case 4：
  // 没有背景事件时用第一个 Sprite 当背景）把第一个 Sprite（青色 `sb-overlay.png`）当成了背景图——HEAD 的 DOM 背景层也是同一张图。
  // 所以空白处是 cover 铺满的青色 × dim 0.3 = (0,77,77)；读数前先等 dim 到位。这一点证明背景图确实由画布自己画出。
  await expect.poll(async () => (await storyboardState(page))?.underlay?.dim ?? Number.NaN, { message: 'dim 应过渡到 0.7' }).toBe(DEFAULT_DIM_LEVEL)
  // 47d：空白处读的是背景（Backdrop）自己画的像素，它的 dim 与故事板 stage 的 dim 是两处读数，两个都等到位再读。
  await expect.poll(async () => (await backdropState(page))?.dim ?? Number.NaN, { message: 'Backdrop 的 dim 应过渡到 0.7' }).toBeCloseTo(DEFAULT_DIM_LEVEL, 6)
  const blank = await probeRgb(page, stage.x + 0.04 * stage.width, stage.y + 0.55 * stage.height, 6)
  const readEndMs = await page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs())
  // 读数必须在平台里完成；越过平台尾（圈被判 miss，dim 开始走向 0.4）就明说是读晚了，而不是留一个看不懂的 G。
  expect(readEndMs, `读数应在 dim 平台里完成（谱面时刻 < ${STACKING_PLATEAU_END_MS}，之后 dim 走向 0.4）`).toBeLessThan(STACKING_PLATEAU_END_MS)
  expectNear(blank[0], 0, 4, '空白处 R（背景图是青色）')
  expectNear(blank[1], 255 * G, 4, `空白处 G ≈ 77（读完时谱面时刻 ${readEndMs.toFixed(0)}）`)
  expectNear(blank[2], 255 * G, 4, '空白处 B ≈ 77')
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

  // 36c：层显隐读 `__owStoryboardState().underlay.layers[].visible`（Pixi 容器的 `visible`），不再读 DOM 的 `display`。
  const layerVisible = async (name: string): Promise<boolean | undefined> =>
    (await storyboardState(page))?.underlay?.layers.find((l) => l.name === name)?.visible
  expect(await storyboardState(page), '缺少 __owStoryboardState 钩子（36c）').not.toBeNull()
  expect(await layerVisible('Fail'), 'HealthProcessor 初始满血——isPassingHealth(1)===true，Fail 层隐藏').toBe(false)
  expect(await layerVisible('Pass')).toBe(true)
})

test('Fail/Pass 图层按血量切换：连续 miss 打低血量后,Fail 层可见、Pass 层隐藏', async ({ page }) => {
  // 核实方证伪 #1：原断言只覆盖过满血一侧,票面验收第 1 条明写"Fail 图层在低血量时可见"，
  // 低血量这一侧从未被真实入口断言过——服务器副本拔线把 `storyboardPassing` 焊死在
  // `$derived(true)` 时,这条测试会先红（下面 2 条断言都会失败）。
  await importOsz(page, buildLowHealthStoryboardOsz(), 'fixture-36b-storyboard-lowhp.osz')
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const layerVisible = async (name: string): Promise<boolean | undefined> =>
    (await storyboardState(page))?.underlay?.layers.find((l) => l.name === name)?.visible

  // 不点击任何圆圈——6 个 hit circle 全部按判定窗口结束后自动 miss，见 `buildLowHealthStoryboardOsz`
  // 头注释的健康值算法。最后一个物件在 1300ms，判定窗口关闭后（约 1300 + OD0 的 meh 窗口）健康值
  // 应已跌破 0.5。36c：读 Pixi 层容器的 `visible`（钩子），不读 DOM `display`。
  await expect.poll(() => layerVisible('Fail'), { timeout: 10000, message: '低血量下 Fail 层应可见' }).toBe(true)
  expect(await layerVisible('Pass'), 'Pass 层隐藏').toBe(false)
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
