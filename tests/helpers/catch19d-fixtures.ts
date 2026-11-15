// 19d 号票：catch 接盘堆叠与清盘——端到端夹具。PNG/ZIP 手写编码部分与 `tests/helpers/
// catch19b-fixtures.ts`/`tests/helpers/skin39c-catch.ts` 同一套手写实现，本仓已确立的惯例是
// 各票各自复制一份（文件所有权隔离，避免并发写冲突），不 import 那些文件。
//
// 全部夹具都把接盘留在默认位置（x=256，playfield 中心，不发送任何移动输入）：x=256 的物件必定被
// 接住（接盘不移动、CanCatch 的判据是 `EffectiveX` 落在接盘半宽内，256 恒在范围内）；
// 远离 256 的物件（x=10/x=502）必定漏接（同一份判据，超出接盘半宽）。这是本仓既有 catch 夹具
// 反复用的手法（`buildFixtureCatch19bSingleFruitOsz` 等），不是本票发明的。

import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}

function buildOsz(fixtureName: string, osuText: string, durationMs: number): Buffer {
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ [`${fixtureName}.osu`]: new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

function header(beatmapSetId: number, circleSize = 4): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:19d Catch Fixture
TitleUnicode:19d Catch Fixture
Artist:19d
ArtistUnicode:19d
Creator:19d
Version:Fixture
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
`
}

/** 3 个同一连击组的 fruit，都在 x=256（必定接住），互不触发清盘（都不带 newCombo 位）。
 *  用于验收条 1「连续接住 N 个后暂停帧里盘上可见 N 个缩小的物件」——N=3。t=9000 的垫场物件防止
 *  第 3 个判定后 `isComplete()` 提前变真（同款手法见 `buildFixtureCatch19bAfterImageHeightOsz`
 *  头注释）。 */
export function buildFixtureCatch19dStackOsz(beatmapSetId: number): Buffer {
  const osuText =
    header(beatmapSetId) +
    `256,192,3000,5,0,0:0:0:0:
256,192,3200,1,0,0:0:0:0:
256,192,3400,1,0,0:0:0:0:
256,192,9000,1,0,0:0:0:0:
`
  return buildOsz('fixture-catch19d-stack', osuText, 11000)
}

/** 连击收尾清盘夹具（命中版）。
 *
 *  **2026-09-30 订正 3（核实方 §5.2a）**：旧版写成 `3000(5) 3200(1) 3400(5)`，以为"第 3 个物件
 *  触发清盘"——错了。`newCombo` 位（type 字段第 3 位=1/4）标在**谁身上**，谁就**开启**新连击；官方
 *  `CatchHitObject.UpdateComboInformation`（`CatchHitObject.cs:158-182`，`:169` 的 catch 覆写）
 *  在"当前物件新连击"时把 **lastObj（上一个）** 标成 `LastInCombo`。于是 `3400(5)` 只是开启新组，
 *  真正 `LastInCombo` 的是 **`3200`**——旧版把清盘时刻记成了 3400，实际在 **3200** 就清盘了。
 *
 *  正确形状（本版）：`3000(5) 3200(1) 3400(1) 3600(5)`——
 *    - `3000(5)`：开启 combo 0（`5` = 普通 circle + newCombo）。
 *    - `3200(1)`/`3400(1)`：`1` = 同一 combo 0，**不**开启新组。
 *    - `3600(5)`：开启 combo 1 ⇒ 把**上一个物件 `3400`** 标成 combo 0 的 `LastInCombo` ⇒ 清盘发生
 *      在 3400ms。`3600` 自己不是 LastInCombo（它不是谱面最后一个，且后面没有更新的 newCombo）。
 *  它们在 3400 采样时：3400 已判定（命中、上盘，`shouldExplodeOnClear('fruit', isHit=true)` =
 *  explode），3600 还没判定 ⇒ plate 空、dropped=3（3000/3200/3400 三条）全 explode。
 *  （`3600` 是真实物件、判定后会被接住进 plate，但采样点 3401 早于它，读数不受影响。） */
export function buildFixtureCatch19dClearExplodeOsz(beatmapSetId: number): Buffer {
  const osuText =
    header(beatmapSetId) +
    `256,192,3000,5,0,0:0:0:0:
256,192,3200,1,0,0:0:0:0:
256,192,3400,1,0,0:0:0:0:
256,192,3600,5,0,0:0:0:0:
256,192,9000,1,0,0:0:0:0:
`
  return buildOsz('fixture-catch19d-explode', osuText, 11000)
}

/** 连击收尾清盘夹具（漏接版）——形状同上，只把触发清盘的 `3400` 挪到 x=10（接盘留在默认 x=256
 *  不动 ⇒ 必定漏接）。漏接 ⇒ `shouldExplodeOnClear('fruit', isHit=false)` = **drop** ⇒ 盘上
 *  留在那时的那 2 条（3000/3200，都被接住过）全部走掉落淡出。
 *  旧版同形地把 `3400` 写成 `5`（newCombo）⇒ 实际清盘发生在 3200、且那次是**命中** ⇒
 *  `ShouldExplodeFor` 取 `IsHit=true` ⇒ 实际全是 explode，与"漏接 ⇒ drop"的意图相反。
 *  **2026-09-30 订正 3**。 */
export function buildFixtureCatch19dClearDropOsz(beatmapSetId: number): Buffer {
  const osuText =
    header(beatmapSetId) +
    `256,192,3000,5,0,0:0:0:0:
256,192,3200,1,0,0:0:0:0:
10,192,3400,1,0,0:0:0:0:
256,192,3600,5,0,0:0:0:0:
256,192,9000,1,0,0:0:0:0:
`
  return buildOsz('fixture-catch19d-drop', osuText, 11000)
}

/** 2026-09-30 订正专用夹具：整份谱面以一个 spinner（→ 香蕉雨）收尾，前面有 2 个同连击组的 fruit
 *  （x=256，必定接住，留在盘上）。Spinner 不带 newCombo 位——`convert.ts` 的 `forcedNewCombo` 只在
 *  「上一个是 shower」时强制**下一个**物件新连击，不会让 shower 自己另起一组，所以这两个 fruit 与
 *  整个香蕉雨共享同一个 `comboIndexWithOffsets`（48g 前叫 `comboColourIndex`），中途不会有任何一次 `isLastInCombo` 提前触发清盘——
 *  它们会一直留在盘上，直到香蕉雨最后一个 banana（= 全谱面最后一个物件）触发清盘。
 *
 *  这个夹具故意**不加垫场物件**——加了就不再是「谱面以 banana shower 收尾」，测不到
 *  `BananaShower.cs:14` 那条终局特判。已知风险（写进 `.tmp/19d-fix-r1.md`「待云端」小节）：
 *  最后一个 banana 判定后 `isComplete()` 可能立刻变真，游戏可能跳向结算页，导致
 *  `__owGameplayRuleset`/`__owCatchPlate` 钩子被拆除——spec 里两个相关测试都先探测钩子是否还在，
 *  不在就用清楚的诊断信息判失败，不静默通过。 */
export function buildFixtureCatch19dBananaShowerEndOsz(beatmapSetId: number): Buffer {
  const osuText =
    header(beatmapSetId) +
    `256,192,3000,5,0,0:0:0:0:
256,192,3200,1,0,0:0:0:0:
256,200,3400,8,0,4400
`
  return buildOsz('fixture-catch19d-bananashower', osuText, 6000)
}

/** 对照夹具：与上面几乎相同，但收尾物件是**fruit**不是 spinner——验证「全谱面最后一个物件永远
 *  不会 LastInCombo」这条通用规则本身没有被订正误伤（fruit/droplet/tinyDroplet 三类仍然不适用
 *  终局特判）。同样不加垫场物件（原因同上，故意让它成为真正的最后一个物件）；同样有钩子拆除风险，
 *  spec 里同样先探测。 */
export function buildFixtureCatch19dFruitEndOsz(beatmapSetId: number): Buffer {
  const osuText =
    header(beatmapSetId) +
    `256,192,3000,5,0,0:0:0:0:
256,192,3200,1,0,0:0:0:0:
`
  return buildOsz('fixture-catch19d-fruitend', osuText, 6000)
}

/** 一个 slider（JuiceStream），**整条路径都贴着接盘默认位置**（x=256 起、横向只挪 40px，保证
 *  滑条头 + 路径上生成的每个 droplet/tinyDroplet 都落在 `catchHalfWidth(CS4)=48.678` 的可捕获带
 *  内），用于验收 B1 的 tinyDroplet 修复。
 *
 *  **2026-09-30 订正 3（核实方 §5.2b，两处都改）**：
 *  1. 旧版写 `100,200,...,L|300:200`——滑条头 x=100 距接盘 256 **156px ⇒ 漏接**，整条路径的
 *     droplet 也都在 100..300 之间摆动、至少一部分可达、但头部漏接使断言"头部生成的 tinyDroplet
 *     被接住"落空。现在改成整条路径贴中心。
 *  2. 旧版**没有 `[TimingPoints]`**，而 head 注释与 spec 注释都写「滑条 500ms 结束」——那 500 是
 *     slider 的**长度**（length）不是时长。缺时序时 parser 给默认 beatLength，实测整条滑条约
 *     3.5s 长、tick 一直排到 6400ms+。现在显式给 `[TimingPoints]`（`0,500,4,0,0,100,1,0`
 *     = 500ms/beat，BPM120、4 分音），并**去掉那两句错的时长注释**。
 *  3. 采样点：把 `9000` 垫场物件保留（防 `isComplete()` 提前），spec 侧采样改到
 *     3800–4700ms（首次有被接住的 tinyDroplet 落地之后的窗口）。 */
export function buildFixtureCatch19dTinyDropletOsz(beatmapSetId: number): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:19d Catch Fixture
TitleUnicode:19d Catch Fixture
Artist:19d
ArtistUnicode:19d
Creator:19d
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

[TimingPoints]
0,500,4,0,0,100,1,0

[HitObjects]
256,200,3000,2,0,L|296:200,0,400
256,192,9000,1,0,0:0:0:0:
`
  return buildOsz('fixture-catch19d-tinydroplet', osuText, 11000)
}

/** seek 回退验收（票面验收条 2）：5 个同连击组 fruit，全部 x=256（必定接住），间隔 200ms，
 *  不触发清盘（不加 newCombo）。垫场同上。 */
export function buildFixtureCatch19dSeekOsz(beatmapSetId: number): Buffer {
  const osuText =
    header(beatmapSetId) +
    `256,192,3000,5,0,0:0:0:0:
256,192,3200,1,0,0:0:0:0:
256,192,3400,1,0,0:0:0:0:
256,192,3600,1,0,0:0:0:0:
256,192,3800,1,0,0:0:0:0:
256,192,9000,1,0,0:0:0:0:
`
  return buildOsz('fixture-catch19d-seek', osuText, 11000)
}
