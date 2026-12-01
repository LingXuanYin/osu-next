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

//
// 36c（2026-10-16，方案 (b)）：故事板与背景不再是 DOM 层，而是画进游玩用的同一个不透明 Pixi 帧缓冲
// （`src/engine/storyboardStage/GameplayScene.ts`）。本文件原来读 DOM 的用例随之改写：
//   - 精灵数 / 层显隐 → `window.__owStoryboardState()`（`{ underlay, overlay }`，只列可见层里的在场精灵）；
//   - 「dim 真的把画面压暗」→ 读 `page.screenshot()` 的合成像素（原来读 CSS filter 串、再喂离屏 canvas——filter 已不存在）；
//   - 「canvas 空白处必须透明」→ 取反：canvas 必须不透明（上下文 alpha:false），背景层探针与空白处的像素都由画布自己画出。
//   新的像素契约（加法混合、dim 同乘、模糊、资源释放……）在 `tests/36c-gameplay-framebuffer.spec.ts`。

import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { DEFAULT_DIM_LEVEL } from '../src/screens/background/backgroundVisuals.ts'
import { buildSolidColorPng } from './helpers/pngTools'
import { describeStoryboardFrame, expectNear, probeRgb, sbToPage, stageBox, storyboardState, waitStoryboardFrame } from './helpers/framebuffer36c'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'

// 50h：本文件读合成后的游玩画布像素（探针精灵的中心点 3×3 / 8×8）；游玩中背景栈视差把背景缩放 1.002、随光标平移约 1 px
// （`OsuScreenStack.cs:66-67`、`Player.cs:69`），6×6 的探针精灵会被挪出读取窗。开机即关视差：背景根节点的变换是单位阵（理由见 `parallaxOffAtBoot`）。
test.use({ storageState: parallaxOffAtBoot })

const CIRCLE = { x: 256, y: 192, timeMs: 300 }
/** 75：OD0 的 meh 窗 = floor(200) − 0.5（`OsuHitWindows.cs:14`、`:43`）。圈超出它就被自动判 miss（`DrawableHitCircle.cs:137`）。 */
const OD0_MEH_WINDOW_MS = 199.5
/** 75：圈被判 miss、计分完成、dim 离开 0.7 的谱面时刻（≈ 499.5）。dim 恰为 0.7 的平台在它之前结束。 */
const PLATEAU_END_MS = CIRCLE.timeMs + OD0_MEH_WINDOW_MS
/** 75：探针精灵（`sb-probe.png`）F 命令的起止（见 `buildStoryboardOsz`）：在场精灵 = 3 只在 [0, 800)，= 4 只在 [800, 1600)。 */
const PROBE_FADE_IN_MS = 800
const PROBE_FADE_OUT_MS = 1600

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

test('导入带故事板的谱面并开始游玩：故事板精灵真的画进了游玩帧缓冲，且随谱面时钟真实推进', { tag: '@gpu' }, async ({ page }) => {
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
  // 75 / 47d：远端偶发 Overlay 青精灵的中心点读成 (153,0,0)（Foreground 红精灵压暗后的颜色）。`probeRgb` 的 GL 读回印证抓到过一次：截图读 (153,0,0)，
  // 同一刻读回 (0,153,153)，重拍一次就对了（远端 36b 这条 ×30 里 1 次，证据 `75-diag-pixel-glitch-remote.txt` 与 47d 一节）——所以那个偏色读数同属截图通路，
  // 由 `probeRgb` 的重拍处理，这里直接读、直接断言，容差不动。
  const [fr, fg, fb] = await probeRgb(page, fgAt.x, fgAt.y, 3)
  const [or, og, ob] = await probeRgb(page, ovAt.x, ovAt.y, 8)
  expectNear(fr, 255 * GC, 6, 'Foreground 红精灵 R（计分完成后压暗到 ≈153）')
  expectNear(fg, 0, 6, 'Foreground 红精灵 G')
  expectNear(fb, 0, 6, 'Foreground 红精灵 B')
  expectNear(or, 0, 6, 'Overlay 青精灵 R')
  expectNear(og, 255 * GC, 6, `Overlay 青精灵 G 应被压暗到 ≈153（此前因 z-index 逃过 dim 会读到 255）`)
  expectNear(ob, 255 * GC, 6, 'Overlay 青精灵 B')
})
