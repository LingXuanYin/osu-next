// 19i 段 B：接盘移动的 float 步照官方（`CatcherArea.cs:88-91` 每帧位置，`Catcher.cs:197-202` CanCatch，
// `Catcher.cs:251-255` 与 `:285-303` 超级冲刺的速度与方向，`Catcher.cs:359-365` 越界收位）。
//
// seam 只取 `CatchRuleset` 的公开接口（loadBeatmap / applyInput / advance / seekTo / objectStates /
// catcherX / isHyperDashing）。期望值全部是官方 float 算式的字面量：每一步的舍入写在用例注释里，
// 数值由官方算式逐步套 `Math.fround` 复算得到，不取本仓代码的输出当期望。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'

// `Clock.ElapsedFrameTime` 取 1000/60（double）。帧时刻 t_k = k * FRAME_MS：t_3 = 50、t_6 = 100 恰好是整数。
const FRAME_MS = 1000 / 60

function catchBeatmap(hitObjectsBlock: string): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v128

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
${hitObjectsBlock}
`,
    { onWarning: () => {} },
  )
}

test('B1 接盘贴边：按住右走两帧（dt=1000/60），果实落在官方接盘上界，官方接住、旧实现接不住', () => {
  // 官方（float 模型）：
  //   X1 = (float)(256 + 0.5 × 16.666666666666668) = (float)(264.33333333333334) = 264.3333435058594
  //   X2 = (float)(X1 + 0.5 × 16.666666666666668) = (float)(272.66668…) = 272.66668701171875
  //   CatchWidth = BASE_SIZE × 1.0f × ALLOWED_CATCH_RANGE（三步 float）= 85.4000015258789
  //   halfCatchWidth = CatchWidth × 0.5f = 42.70000076293945
  //   上界 = (float)(X2 + halfCatchWidth) = 315.36669921875；CanCatch 的 EffectiveX <= X + half（float 比较）成立 ⇒ 接住
  // 旧实现：X 在 double 里累积，X2 = 272.66666666666663，判定时 fround 成 272.6666564941406，
  // 上界随之低一个 ulp 以上，果实 315.36669921875 越界 ⇒ 漏接。
  const beatmap = catchBeatmap('315.36669921875,200,33.333333333333336,1,0,0:0:0:0:')
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.advance(0)
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 0 })
  ruleset.advance(FRAME_MS)
  ruleset.advance(2 * FRAME_MS)

  assert.equal(ruleset.catcherX, 272.66668701171875, '第二帧末的接盘位置应为官方逐帧 float 值')
  assert.equal(ruleset.objectStates[0]!.result, HitResult.Great, '官方在上界上接住，本仓应当一致')
})

test('B2 seek 与直播一致：逐帧直播到第 12 帧，seekTo 回到第 6 帧，接盘位置与直播到第 6 帧逐位相等，且等于官方逐帧 float 值', () => {
  // 每一帧都重按一次 moveRight：移动日志的时间键落在帧边界上，`seekTo()` 的 resync 分段与直播的逐帧积分才是同一串。
  // 官方逐帧：X_k = (float)(X_{k-1} + 0.5 × (t_k − t_{k−1}))，X_0 = 256：
  //   X_6 = 306.00006103515625，X_12 = 356.0001220703125。
  // 不能用一次积分 (float)(256 + 0.5 × 100) = 306 当期望：那与逐帧值差两个 ulp。
  const beatmap = catchBeatmap('256,200,10000,1,0,0:0:0:0:') // 远处的果实，不参与判定

  const playLive = (ruleset: CatchRuleset, lastFrame: number): void => {
    ruleset.advance(0)
    for (let k = 1; k <= lastFrame; k++) {
      ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: (k - 1) * FRAME_MS })
      ruleset.advance(k * FRAME_MS)
    }
  }

  const live = new CatchRuleset()
  live.loadBeatmap(beatmap)
  playLive(live, 12)
  live.seekTo(6 * FRAME_MS)

  const fresh = new CatchRuleset()
  fresh.loadBeatmap(beatmap)
  playLive(fresh, 6)

  assert.equal(fresh.catcherX, 306.00006103515625, '直播到第 6 帧的接盘位置应为官方逐帧 float 值')
  assert.equal(live.catcherX, fresh.catcherX, 'seekTo(t6) 的接盘位置应与直播到 t6 逐位相等')

  // 续播：从 t6 接着逐帧走到 t12，应与直播到 t12 的官方值一致（回退后的移动日志截断与续播）
  for (let k = 7; k <= 12; k++) {
    live.applyInput({ action: 'moveRight', pressed: true, timeMs: (k - 1) * FRAME_MS })
    live.advance(k * FRAME_MS)
  }
  assert.equal(live.catcherX, 356.0001220703125, 'seek 之后续播到第 12 帧，应为官方逐帧 float 值')
})

test('B3 超级冲刺（官方 Catcher.cs:251-255、:285-303、:359-365）：positionDifference 是 float 减，速度用 double 除，冲刺第 4、5 帧与吸附帧逐位相等', () => {
  // 果实 A：x=231，t=50；果实 B：x=510.14990234375，t=100。A 被接住，带 hyperDashTarget = B。
  // 接盘从 256 左走三帧（dt=1000/60）到 X_3 = 231.00001525878906，tA = 50 时接住 A：
  //   positionDifference = (float)(510.14990234375 − 231.00001525878906) = 279.14990234375（float 减，再提升成 double）
  //   velocity = 279.14990234375 / Math.Max(1.0, (100 − 50) − 1000.0/60.0) = 279.14990234375 / 33.33333333333333
  //   modifier = |velocity| / 1.0 = 8.3744970703125；按住 dash 时 Speed = 1.0 × modifier
  //   X_4 = (float)(231.00001525878906 + 8.3744970703125 × 16.666666666666668) = 370.5749816894531
  //   X_5 = (float)(X_4 + 8.3744970703125 × 16.666666666666668) > 510.14990234375，越界收位：X_5 = 510.14990234375，冲刺结束
  // 若 positionDifference 用 double 差 279.14988708496094，modifier = 8.37449661254883，X_4 = 370.574951171875，
  // 且第 5 帧仍处于冲刺中（isHyperDashing 为 true）。
  const beatmap = catchBeatmap(['231,200,50,1,0,0:0:0:0:', '510.14990234375,200,100,1,0,0:0:0:0:'].join('\n'))
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.advance(0)
  // 左走三帧：每一帧重按一次 moveLeft，移动日志的时间键落在帧边界上（同 B2），seek 的重放才与直播逐位一致。
  for (let k = 1; k <= 3; k++) {
    ruleset.applyInput({ action: 'moveLeft', pressed: true, timeMs: (k - 1) * FRAME_MS })
    ruleset.advance(k * FRAME_MS)
  }

  assert.equal(ruleset.objectStates[0]!.result, HitResult.Great, '果实 A 应被接住')
  assert.equal(ruleset.isHyperDashing, true, '接住带 hyperDashTarget 的 A 后应进入冲刺')

  ruleset.applyInput({ action: 'moveLeft', pressed: false, timeMs: 50 })
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 50 })
  ruleset.applyInput({ action: 'dash', pressed: true, timeMs: 50 })
  ruleset.advance(4 * FRAME_MS)
  assert.equal(ruleset.catcherX, 370.5749816894531, '冲刺第 4 帧的接盘位置应为官方逐帧 float 值')

  ruleset.advance(5 * FRAME_MS)
  assert.equal(ruleset.catcherX, 510.14990234375, '冲刺第 5 帧越过目标，越界收位应吸附到目标')
  assert.equal(ruleset.isHyperDashing, false, '吸附那一帧冲刺应结束（官方 Catcher.Update 的 SetHyperDashState()）')

  ruleset.advance(6 * FRAME_MS)
  assert.equal(ruleset.objectStates[1]!.result, HitResult.Great, '果实 B 应被接住')

  // seek：回到第 4 帧，resync 用 A 的接住事件重新推导冲刺，接盘位置应与直播逐位相等
  ruleset.seekTo(4 * FRAME_MS)
  assert.equal(ruleset.catcherX, 370.5749816894531, 'seekTo(t4) 重放出的冲刺位置应与直播逐位相等')
})

test('B4 非网格 seek 之后继续直播，再 seek 回直播过的网格帧：接盘位置与当时直播的值逐位相等', () => {
  // 按住右移（t=0 按下），直播 50ms 网格到 200；seekTo(235)：非网格，F0=200，尾巴按 1000/60 分步 200→216.67→233.33→235；
  // 再按网格直播 250、300，记下 250 上的接盘位置（235 < 250 < 300）；seekTo(250) 应与记下的值逐位相等（Object.is）。
  // 接盘位置 X(t) = 256 + 0.5·t，t ≥ 512 时夹在 512（墙）。这里 t ≤ 300，全程在墙内。
  // M 不取 525：X(525) 已贴墙（512），seek 与直播都是 512，判不出差别。
  // 尾巴的分步若没有记进帧日志，seekTo(250) 会把 (200, 250] 当成一段积分，与直播的 200→216.67→233.33→235→250 差 1 ulp
  // （直播 381.0000305175781，seek 381）。参数扫描 1872 组里有 624 组失配，这一组是其中之一。
  const beatmap = catchBeatmap('256,200,10000,1,0,0:0:0:0:') // 远处的果实，不参与判定
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.advance(0)
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 0 })
  for (let t = 50; t <= 200; t += 50) ruleset.advance(t)
  ruleset.seekTo(235)

  let recorded = Number.NaN
  for (const t of [250, 300]) {
    ruleset.advance(t)
    if (t === 250) recorded = ruleset.catcherX
  }
  ruleset.seekTo(250)
  assert.ok(Object.is(ruleset.catcherX, recorded), `seekTo(250) 的接盘位置应与直播到 250 时逐位相等：实际 ${ruleset.catcherX}，直播 ${recorded}`)
})
