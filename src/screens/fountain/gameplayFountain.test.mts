// 05c：游玩内 kiai 星幕喷泉的逻辑核（官方 `KiaiGameplayFountains` + `StarFountain.StarFountainSpewer` + `ParticleSpewer` 的 TypeScript 移植）。
// 全部离线：时间（谱面时钟）、随机数、控制点都从参数注入。期望值是官方源码里的字面量与手算的运动学值，不从被测函数推：
//   - `KiaiGameplayFountains.cs:37/43`：X = ±75；`:70-71`：左 Shoot(1)、右 Shoot(-1)；`:82`：ShootDuration 400；`:85`：perSecond 180；`:91-94`：x 速度 = 方向 × RNG.NextSingle(450, 600)。
//   - `KiaiGameplayFountains.cs:55`：设置关时整个 Update 直接返回（不发射，也不更新「已触发」）；`:58-65`：进入 kiai 且距效果点 < 500 ms 才发射，之后「已触发」跟随 kiai。
//   - `BeatSyncedContainer.cs:95、:115-123`：时钟没在走（暂停）时用 `EffectControlPoint.DEFAULT`（不是 kiai）；`MasterGameplayClockContainer.cs:232-234`：游玩里的节拍源是游玩时钟。
//   - `StarFountain.cs:69-80`：粒子的起点 (0, 50)、寿命 [300, 1000)、`EndScale = 2.2 ± 0.4`、纵向初速 −1400 ± 100；`ParticleSpewer.cs:156-163`：寿命终点之后、起点之前的粒子不画；`:236-242`：位置公式（见 `menuKiai.ts`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ControlPointInfo, type EffectControlPoint, type TimingControlPoint } from '../../beatmap/controlPoints.ts'
import { GameplayKiaiFountainsCore, GameplayFountainSpewer, type GameplayFountainFrame } from './gameplayFountain.ts'

function effect(time: number, kiaiMode: boolean): EffectControlPoint {
  return { kind: 'effect', time, kiaiMode, scrollSpeed: 1 }
}
function timing(time: number): TimingControlPoint {
  return { kind: 'timing', time, beatLength: 500, timeSignature: 4, omitFirstBarLine: false }
}
function controlPointsWith(...effects: EffectControlPoint[]): ControlPointInfo {
  const cpi = new ControlPointInfo()
  cpi.add(0, timing(0))
  for (const e of effects) cpi.add(e.time, e)
  return cpi
}
const frame = (trackTimeMs: number, extra: Partial<GameplayFountainFrame> = {}): GameplayFountainFrame => ({
  trackTimeMs,
  clockRunning: true,
  enabled: true,
  ...extra,
})
/** 固定返回值的随机源。 */
const constRng = (v: number) => () => v
/** 确定性随机源（mulberry32），只用来在大量粒子上覆盖值域。 */
function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------------------------------------------------------------------------
// 触发（KiaiGameplayFountains.Update）
// ---------------------------------------------------------------------------

test('进入 kiai（距效果点 < 500 ms）恰好发射一次；kiai 内再经过不重复；区间外不发射；下一段 kiai 再发射一次', () => {
  const shots: number[] = []
  const core = new GameplayKiaiFountainsCore({
    controlPoints: controlPointsWith(effect(10000, true), effect(15000, false), effect(30000, true)),
    onShoot: (t) => shots.push(t),
  })
  // kiai 之前：不发射。
  for (const t of [0, 5000, 9000, 9984]) core.update(frame(t))
  assert.deepEqual(shots, [])
  // 越过 10000：这一帧发射。
  core.update(frame(10000))
  assert.deepEqual(shots, [10000])
  // kiai 里继续走（含仍在 500 ms 以内的帧）：不重复。
  for (const t of [10016, 10100, 10499, 10500, 12000, 14984]) core.update(frame(t))
  assert.deepEqual(shots, [10000])
  // kiai 结束之后到下一段之前：不发射。
  for (const t of [15000, 20000, 29984]) core.update(frame(t))
  assert.deepEqual(shots, [10000])
  // 下一段 kiai：再发射一次。
  core.update(frame(30000))
  core.update(frame(30016))
  assert.deepEqual(shots, [10000, 30000])
})

test('seek 跳进 kiai 中段不发射；距效果点 499 ms 以内（< 500）发射，恰好 500 ms 不发射（官方 Math.Abs(…) < 500）', () => {
  const cp = controlPointsWith(effect(10000, true))
  for (const [firstFrame, expected] of [
    [20000, false], // 中段：距效果点 10000 ms
    [10500, false], // 恰好 500：不是 < 500
    [10499, true],
    [10000, true],
  ] as const) {
    const shots: number[] = []
    const core = new GameplayKiaiFountainsCore({ controlPoints: cp, onShoot: (t) => shots.push(t) })
    core.update(frame(firstFrame)) // 第一帧就在 kiai 里（等价于 seek 进来：之前没有「已触发」）
    assert.equal(shots.length, expected ? 1 : 0, `第一帧 ${firstFrame}`)
    core.update(frame(firstFrame + 16))
    assert.equal(shots.length, expected ? 1 : 0, '之后的帧不补发')
  }
})

test('回放里往回 seek 再往前走：回到 kiai 之前再进入会重新发射；seek 进中段不发射', () => {
  const shots: number[] = []
  const core = new GameplayKiaiFountainsCore({ controlPoints: controlPointsWith(effect(10000, true)), onShoot: (t) => shots.push(t) })
  core.update(frame(9990))
  core.update(frame(10000))
  assert.deepEqual(shots, [10000])
  core.update(frame(10100))
  core.update(frame(5000)) // 往回 seek 到 kiai 之前：kiai 判假，「已触发」跟着变假
  core.update(frame(9999))
  core.update(frame(10001)) // 再次进入：发射
  assert.deepEqual(shots, [10000, 10001])
  core.update(frame(50000)) // seek 进中段：不发射
  assert.deepEqual(shots, [10000, 10001])
})

test('暂停（时钟没在走）时不发射；官方此时把效果点当成默认的（非 kiai），所以「已触发」被清掉：在 kiai 起点 500 ms 内恢复会再发射一次，过了 500 ms 恢复不发射（BeatSyncedContainer.cs:95、:115-123）', () => {
  const cp = controlPointsWith(effect(10000, true))
  const shots: number[] = []
  const core = new GameplayKiaiFountainsCore({ controlPoints: cp, onShoot: (t) => shots.push(t) })
  core.update(frame(10000))
  assert.deepEqual(shots, [10000])
  // 暂停：时钟定格在 10100，rAF 每帧照常调用。
  for (let i = 0; i < 30; i++) core.update(frame(10100, { clockRunning: false }))
  assert.deepEqual(shots, [10000], '暂停期间不发射')
  // 在 500 ms 以内恢复：重新发射。
  core.update(frame(10100))
  assert.deepEqual(shots, [10000, 10100])

  // 过了 500 ms 才暂停、恢复：不发射。
  const shots2: number[] = []
  const core2 = new GameplayKiaiFountainsCore({ controlPoints: cp, onShoot: () => shots2.push(1) })
  core2.update(frame(10000))
  for (let i = 0; i < 5; i++) core2.update(frame(12000, { clockRunning: false }))
  core2.update(frame(12000))
  assert.equal(shots2.length, 1)
})

test('暂停期间一帧都不在 kiai 起点上：暂停时钟停在 kiai 起点之前，之后恢复走过起点才发射（暂停本身不触发）', () => {
  const shots: number[] = []
  const core = new GameplayKiaiFountainsCore({ controlPoints: controlPointsWith(effect(10000, true)), onShoot: (t) => shots.push(t) })
  core.update(frame(9990))
  for (let i = 0; i < 20; i++) core.update(frame(9990, { clockRunning: false }))
  assert.deepEqual(shots, [])
  core.update(frame(9990))
  core.update(frame(10005))
  assert.deepEqual(shots, [10005])
})

test('starFountains 关闭：整个 update 直接返回，不发射；也不更新「已触发」（官方 :55 在 :65 之前 return）', () => {
  const shots: number[] = []
  const core = new GameplayKiaiFountainsCore({ controlPoints: controlPointsWith(effect(10000, true)), onShoot: (t) => shots.push(t) })
  core.update(frame(9990, { enabled: false }))
  core.update(frame(10000, { enabled: false }))
  core.update(frame(10100, { enabled: false }))
  assert.deepEqual(shots, [])
  // 关着的时候没有记过「已触发」：之后打开，若仍在起点 500 ms 内就发射（官方同样如此）。
  core.update(frame(10200))
  assert.deepEqual(shots, [10200])
  // 关着的整段 kiai 里一次都不发射。
  const off: number[] = []
  const offCore = new GameplayKiaiFountainsCore({ controlPoints: controlPointsWith(effect(10000, true), effect(20000, false)), onShoot: () => off.push(1) })
  for (let t = 9000; t < 21000; t += 16) offCore.update(frame(t, { enabled: false }))
  assert.equal(off.length, 0)
})

test('发射时左座方向 +1、右座方向 −1（恒向内，不随机）：粒子横向初速的符号', () => {
  const core = new GameplayKiaiFountainsCore({ controlPoints: controlPointsWith(effect(10000, true)), rng: seeded(7) })
  core.update(frame(10000))
  core.update(frame(10060))
  const left = core.spewers.left.particleRecords()
  const right = core.spewers.right.particleRecords()
  assert.ok(left.length > 3 && right.length > 3)
  for (const p of left) assert.ok(p.velocityX >= 450 && p.velocityX < 600, `左座 ${p.velocityX}`)
  for (const p of right) assert.ok(p.velocityX <= -450 && p.velocityX > -600, `右座 ${p.velocityX}`)
})

// ---------------------------------------------------------------------------
// 粒子系统（StarFountainSpewer / ParticleSpewer）
// ---------------------------------------------------------------------------

test('发射参数：横向初速 = 方向 × [450, 600)（不随发射时间衰减）；值域两端：随机数取 0 得 450，取近 1 得 < 600', () => {
  for (const [rngValue, expectedAbs] of [
    [0, 450],
    [0.5, 525],
  ] as const) {
    const spewer = new GameplayFountainSpewer(constRng(rngValue))
    spewer.shoot(1, 0)
    // 在发射窗口的头、中、尾各取粒子：数值相同（官方游玩版不随 Clock 衰减）。
    for (const t of [0, 100, 200, 300, 399]) spewer.update(t)
    const velocities = new Set(spewer.particleRecords().map((p) => p.velocityX))
    assert.deepEqual([...velocities], [expectedAbs], `随机数 ${rngValue}`)
  }
  const nearOne = new GameplayFountainSpewer(constRng(0.999999))
  nearOne.shoot(-1, 0)
  nearOne.update(0)
  const v = nearOne.particleRecords()[0]!.velocityX
  assert.ok(v < -599.9 && v > -600, `右座近 1：${v}`)
  // 大量粒子的值域。
  const wide = new GameplayFountainSpewer(seeded(42))
  wide.shoot(1, 0)
  for (let t = 0; t < 400; t += 4) wide.update(t)
  const recs = wide.particleRecords()
  assert.ok(recs.length >= 72)
  for (const p of recs) assert.ok(p.velocityX >= 450 && p.velocityX < 600, String(p.velocityX))
})

test('发射窗口 400 ms、180 颗/秒：生成时刻等间隔 1000/180 ms、第一颗在发射那一帧、窗口结束后不再生成；一次发射约 72 颗', () => {
  const spewer = new GameplayFountainSpewer(constRng(0.5))
  spewer.shoot(1, 1000)
  // 1 ms 一帧（把「帧粒度丢掉的零头」压到最小），一直走到发射 1 秒之后。
  for (let t = 1000; t <= 2000; t++) spewer.update(t)
  const starts = spewer.particleRecords().map((p) => p.startTimeMs)
  assert.equal(starts[0], 1000, '第一颗就在发射那一帧')
  for (let i = 1; i < starts.length; i++) assert.ok(Math.abs(starts[i]! - starts[i - 1]! - 1000 / 180) < 1e-9, `第 ${i} 颗间隔`)
  // 180/s × 0.4 s = 72；官方追帧循环（`i < timeElapsed / timeBetweenSpawns`）会比帧时刻略微提前生成一颗，所以 72 或 73。
  assert.ok(starts.length >= 72 && starts.length <= 73, `一次发射的颗数 ${starts.length}`)
  // 窗口 [1000, 1400)：最后一颗至多比窗口末端多出一个间隔。
  assert.ok(starts[starts.length - 1]! < 1400 + 1000 / 180)
  // 窗口之后不再生成：再走 1 秒，颗数不变。
  const again = spewer.particleRecords().length
  for (let t = 2001; t <= 3000; t++) spewer.update(t)
  assert.equal(spewer.particleRecords().length, again)
})

test('再次发射在窗口内：窗口顺延到新发射时刻 + 400 ms（官方 deactivateDelegate 被取消重排）', () => {
  const spewer = new GameplayFountainSpewer(constRng(0.5))
  spewer.shoot(1, 0)
  for (let t = 0; t <= 300; t += 16) spewer.update(t)
  const before = spewer.particleRecords().length
  spewer.shoot(1, 300)
  for (let t = 304; t <= 900; t += 16) spewer.update(t)
  const starts = spewer.particleRecords().map((p) => p.startTimeMs)
  assert.ok(spewer.particleRecords().length > before + 50, '顺延后又喷了约 400 ms')
  assert.ok(Math.max(...starts) < 700 + 1000 / 180, '到 300 + 400 为止，不再多')
})

test('粒子在某一时刻的画面：起点 (0, 50)、缩放 1、不透明；半寿命处的位置 / 缩放 / 透明度；寿命终点与发射之前的不画', () => {
  // 随机数恒 0.5：寿命 300 + 0.5 × 700 = 650；纵向初速 −1400；横向初速 ±525；起止角 0；终点缩放 2.2。
  const spewer = new GameplayFountainSpewer(constRng(0.5))
  spewer.shoot(1, 5000)
  spewer.update(5000)
  const only = spewer.particleRecords()
  assert.equal(only.length, 1)
  assert.equal(only[0]!.durationMs, 650)
  assert.equal(only[0]!.velocityY, -1400)

  const at0 = spewer.visible(5000)
  assert.equal(at0.length, 1)
  assert.deepEqual([at0[0]!.x, at0[0]!.y, at0[0]!.scale, at0[0]!.alpha], [0, 50, 1, 1])

  // t = 325（寿命一半）：τ = 325/1000；x = 525τ = 170.625；y = 50 + (−1400τ + 800τ²) = 50 − 455 + 84.5 = −320.5；scale = 1 + 1.2 × 0.5 = 1.6；alpha 0.5。
  const mid = spewer.visible(5325)[0]!
  assert.ok(Math.abs(mid.x - 170.625) < 1e-9, String(mid.x))
  assert.ok(Math.abs(mid.y - -320.5) < 1e-9, String(mid.y))
  assert.ok(Math.abs(mid.scale - 1.6) < 1e-9)
  assert.ok(Math.abs(mid.alpha - 0.5) < 1e-9)

  assert.equal(spewer.visible(5650).length, 0, '寿命终点：alpha 为 0，不画')
  assert.equal(spewer.visible(9000).length, 0)
  assert.equal(spewer.visible(4999).length, 0, '发射之前（回放往回 seek 留下的「未来粒子」）不画')
})

test('回放里往回 seek 很远：追帧上限之外直接从当前时刻重新计（官方 |timeElapsed| > maxDuration 时只生成一颗并重置）', () => {
  const spewer = new GameplayFountainSpewer(constRng(0.5))
  spewer.shoot(1, 100000)
  spewer.update(100000)
  spewer.update(100016) // 在窗口里正常走
  const n = spewer.particleRecords().length
  spewer.update(50000) // 往回 seek 50 秒：窗口时间戳之前（now < activeUntil），仍 Active
  assert.equal(spewer.particleRecords().length, n + 1, '只多生成一颗，不会追补 50 秒的量')
})

// ---------------------------------------------------------------------------
// 屏幕坐标：左座 X = +75、右座 X = −75（贴屏幕底部左右角向内缩 75）
// ---------------------------------------------------------------------------

test('喷泉原点：左座在 (75, H)、右座在 (W − 75, H)；粒子起点再往下 50（官方 StartPosition = (0, 50)）', () => {
  const core = new GameplayKiaiFountainsCore({ controlPoints: controlPointsWith(effect(10000, true)), rng: constRng(0.5) })
  core.update(frame(10000))
  const sprites = core.sprites(10000, { width: 1000, height: 600 })
  const left = sprites.find((s) => s.side === 'left')!
  const right = sprites.find((s) => s.side === 'right')!
  assert.deepEqual([left.x, left.y], [75, 650])
  assert.deepEqual([right.x, right.y], [925, 650])
  // 窗口大小变了，原点跟着变（每帧现算）。
  const resized = core.sprites(10000, { width: 2000, height: 900 })
  assert.deepEqual([resized.find((s) => s.side === 'left')!.x, resized.find((s) => s.side === 'right')!.x], [75, 1925])
  assert.equal(resized.find((s) => s.side === 'left')!.y, 950)
})
