/**
 * `clockInterpolation.ts` 的纯函数机制测试——不依赖 `AudioContext`/`performance`，覆盖
 * `stepClockInterpolation` 的每一条分支（见该文件头注释的官方出处逐条对应）。
 *
 * 用 `.mts` 跳过 `tsconfig.app.json` 静态检查，只靠 `node --test` 运行时断言——与
 * `src/engine/AudioClock.test.mts` 同一套约定（见该文件头注释）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createClockInterpolationState,
  dampContinuously,
  stepClockInterpolation,
} from './clockInterpolation.ts'

test('未插值时直接返回源时钟真值；源时钟发生变化后才从下一次调用开始插值', () => {
  const state = createClockInterpolationState(100)

  // 源时钟没变，仍然精确返回，且不会无端开始插值。
  let result = stepClockInterpolation(state, 100, 16, 1, true)
  assert.equal(result, 100)
  assert.equal(state.isInterpolating, false)

  // 源时钟跳到 120：本次调用精确返回源时钟真值，不做任何平滑，插值从下一次调用才开始。
  result = stepClockInterpolation(state, 120, 16, 1, true)
  assert.equal(result, 120)
  assert.equal(state.isInterpolating, true, '源时钟已经变化，下一次调用起才插值')
})

test('dampContinuously：经过一个半衰期，残余误差精确减半', () => {
  assert.equal(dampContinuously(200, 100, 80, 80), 150)
})

test('dampContinuously：elapsed=0 时保持原值不变（无论目标值是什么）', () => {
  assert.equal(dampContinuously(42, 999, 80, 0), 42)
})

test('插值分支：墙钟推进量在阈值内时，按 DampContinuously 平滑靠拢源时钟（严格介于外推值与源时钟真值之间）', () => {
  const state = createClockInterpolationState(20)
  state.isInterpolating = true
  state.lastSourceTimeMs = 20

  const result = stepClockInterpolation(state, 20, 5, 1, true)
  const expected = dampContinuously(25, 20, 80, 5) // 25 = 20(上次读数) + 5(realElapsedMs) * 1(rate)
  assert.equal(result, expected)
  assert.ok(result > 20 && result < 25, '应严格介于纯外推值(25)与源时钟真值(20)之间')
  assert.equal(state.isInterpolating, true, '偏差在阈值内，应该继续插值')
})

test('偏差超过 AllowableErrorMilliseconds（≈33.333ms）时放弃插值，直接对齐回源时钟', () => {
  const state = createClockInterpolationState(120)
  state.isInterpolating = true
  state.lastSourceTimeMs = 120

  // 墙钟一次性推进 80ms（正好一个 DriftRecoveryHalfLife），但源时钟停在原地——
  // 纯外推会跑到 200，阻尼后仍有 40ms 残余误差（200 + (120-200)*0.5 = 160，|120-160|=40），
  // 超过官方阈值 ≈33.333ms。
  const result = stepClockInterpolation(state, 120, 80, 1, true)
  assert.equal(result, 120, '超阈值必须直接对齐回源时钟真值')
  assert.equal(state.isInterpolating, false, '对齐之后暂停插值，等下一次源时钟变化再重新开始')
})

test('单调性钳制放行：源时钟本身反向跳变时（sign 与 rate 相反）允许读数跟着倒退', () => {
  const state = createClockInterpolationState(100)
  state.isInterpolating = false
  state.lastSourceTimeMs = 100

  // 源时钟从 100 跳到 90——rate 仍是 +1，方向相反，按官方语义视为"源时钟自己在反向"，
  // 未插值分支总是精确返回源时钟真值，不应该被单调性钳制拦回 100。
  const result = stepClockInterpolation(state, 90, 16, 1, true)
  assert.equal(result, 90)
})

test('单调性钳制生效：即便传入负的 realElapsedMs（防御性场景——真实 performance.now() 不应该倒退），源时钟未反向时读数也不会倒退', () => {
  const state = createClockInterpolationState(100)
  state.isInterpolating = true
  state.lastSourceTimeMs = 100
  state.currentTimeMs = 100

  // 手算：currentTimeMs = 100 + (-5)*1 = 95；dampContinuously(95, 100, 80, -5) ≈ 94.7785，
  // 与源时钟(100)的残差 ≈5.2ms，在 33.333ms 阈值内，继续插值；未钳制的话结果会比上一次读数(100)
  // 小——但源时钟并没有变化（sourceHasElapsed=false，不构成"源时钟显式反向"），钳制必须把它
  // 拉回不低于 100。
  const result = stepClockInterpolation(state, 100, -5, 1, true)
  assert.equal(result, 100, '钳制应该把计算结果拉回不低于上一次读数')
})

// 24d 号票修复轮 1（leader 第二次裁定第四条）：补两条单调性钳制的边界测试——「硬对齐向后时
// 不回落」与「显式 seek 向后时允许回落」，逐字对应官方 `:156-159` 那一行
// （`elapsedInOpposingDirection` 为假时 `Rate>=0` 取 `Math.Max(lastTime, currentTime)`）。

test('硬对齐向后时不回落：源时钟仍在正常前进（非反向），但阻尼后残差超阈值触发硬对齐，' + '对齐目标恰好低于上一次读数——钳制必须把结果拉回不低于上一次读数，不能让判定时间倒退', () => {
  const state = createClockInterpolationState(100)
  state.isInterpolating = true
  state.lastSourceTimeMs = 90
  state.currentTimeMs = 100 // 上一次读数（插值已经跑到比源时钟稍靠前的 100）

  // 源时钟这一次只前进到 95（90→95，sourceElapsedMs=+5，方向与 rate 同号，不是"源时钟反向"）；
  // 但墙钟一次性推进了 80ms（掉帧/后台标签页唤醒一类场景）：
  //   纯外推 currentTimeMs = 100 + 80*1 = 180
  //   dampContinuously(180, 95, 80, 80) = 180 + (95-180)*(1-0.5^1) = 180 - 42.5 = 137.5
  //   |95-137.5| = 42.5 > 33.333，超阈值 → 硬对齐：currentTimeMs = sourceTimeMs = 95
  // 95 < lastTimeMs(100)，但 sourceElapsedMs=+5 与 rate 同号，不构成"源时钟显式反向"——
  // 单调性钳制必须生效，把这次硬对齐的结果拉回 100，不能真的倒退到 95。
  const result = stepClockInterpolation(state, 95, 80, 1, true)
  assert.equal(result, 100, '硬对齐的目标值低于上一次读数时，钳制应该拦住，不让判定时间倒退')
  assert.equal(state.isInterpolating, false, '硬对齐之后应该停止插值')
})

test('显式 seek 向后时允许回落：源时钟本身反向跳变（sign 与 rate 相反），即便正在插值中途、' + '阻尼计算也会触发硬对齐条件，回落仍必须放行，不能被单调性钳制拦住', () => {
  const state = createClockInterpolationState(100)
  state.isInterpolating = true
  state.lastSourceTimeMs = 90
  state.currentTimeMs = 100

  // 源时钟从 90 跳到 50（seek 向后）：sourceElapsedMs = 50-90 = -40，sign(-40) 与 rate(+1) 的
  // sign 相反 → elapsedInOpposingDirection = true，末尾的单调性钳制整段跳过。
  // （中途的阻尼计算会不会触发硬对齐不影响这条断言——无论走插值分支还是硬对齐分支，
  //  opposing-direction 都必须放行回落，这里用真实的阻尼路径走一遍确认没有意外被钳制。）
  const result = stepClockInterpolation(state, 50, 16, 1, true)
  assert.equal(result, 50, '源时钟显式反向（seek 向后）必须允许判定时间跟着回落，不能被钳制拦回 100')
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 4（核实第 3 轮遗留缺陷 5，官方 InterpolatingFramedClock.cs:111-121）：
// `sourceIsRunning=false`（`AudioContext` 处于 `suspend()`）时不插值——见 stepClockInterpolation
// 文档"源不走时不插值"一节。核实方 P-suspend 实测：不加这条判断，suspend 期间插值会按墙钟继续
// 外推，多走约 27ms 才被 allowableErrorMs 的硬对齐钳住；官方的处理是"源不走的这段时间里，维持
// 当前插值模式和读数不变，除非源本身发生了跳变"。
// -------------------------------------------------------------------------------------------

test('sourceIsRunning=false：源时钟没有变化时，读数冻结不动——不会按墙钟继续外推（suspend 期间的核心行为）', () => {
  const state = createClockInterpolationState(100)
  state.isInterpolating = true
  state.lastSourceTimeMs = 100
  state.currentTimeMs = 100

  // 源没有变化（ctx.currentTime 在 suspend 期间冻结），即使 realElapsedMs=500（真实墙钟明明流逝
  // 了很久），读数也必须原样冻结在 100——不能像插值分支那样按 realElapsedMs*rate 外推。
  const result = stepClockInterpolation(state, 100, 500, 1, false)
  assert.equal(result, 100, 'source 不在运行时读数应该冻结，不随真实墙钟流逝而外推')
  assert.equal(state.isInterpolating, true, '没有发生 seek，插值模式本身应该维持不变，供 resume 之后继续')
})

test('sourceIsRunning=false：多次调用持续冻结在同一个值——不会累积漂移', () => {
  const state = createClockInterpolationState(200)
  state.isInterpolating = true
  state.lastSourceTimeMs = 200
  state.currentTimeMs = 200

  for (let i = 0; i < 5; i++) {
    const result = stepClockInterpolation(state, 200, 50, 1, false)
    assert.equal(result, 200, `第 ${i} 次调用（source 未运行）读数应该仍然冻结在 200`)
  }
})

test('sourceIsRunning=false 但源时钟发生了跳变（suspend 期间 seek）：立即对齐到新的源时钟值，退出插值模式', () => {
  const state = createClockInterpolationState(100)
  state.isInterpolating = true
  state.lastSourceTimeMs = 100
  state.currentTimeMs = 100

  // 官方原文："While the source isn't running, we remain in the current interpolation mode
  // unless there's a seek." ——即使 source 没有在运行，源时钟真值本身如果变了（这里模拟成
  // suspend 期间发生了一次 seek），也要立即对齐，不能假装"源没在动"。
  const result = stepClockInterpolation(state, 5000, 50, 1, false)
  assert.equal(result, 5000, '源时钟发生跳变时应该立即对齐到新值，即使 source 当前不在运行')
  assert.equal(state.isInterpolating, false, '对齐之后应该退出插值模式，等 source 恢复运行后重新开始')
})

test('sourceIsRunning 从 false 变回 true（resume）：从冻结的读数继续，即便紧接着的一帧仍然按插值分支处理也不会大幅跳变', () => {
  const state = createClockInterpolationState(300)
  state.isInterpolating = true
  state.lastSourceTimeMs = 300
  state.currentTimeMs = 300

  // suspend 期间：source 不运行，真实墙钟流逝了 300ms，读数应该原样冻结——不管调用几次、
  // 传入的 realElapsedMs 多大，都不会往前走一步（上面两条 sourceIsRunning=false 用例已经覆盖）。
  stepClockInterpolation(state, 300, 300, 1, false)
  assert.equal(state.currentTimeMs, 300)

  // resume 之后：source 恢复运行，但源时钟真值这一刻仍然是 300（还没来得及推进）。`isInterpolating`
  // 在 suspend 期间原样保留（官方语义——没有 seek 就不退出插值模式，见上面 suspend 用例的引用），
  // 所以这一帧仍然会走插值分支——先按 realElapsedMs*rate 外推、再用 DampContinuously 拉回源时钟，
  // 这与"正常插值中途、源时钟没有变化"的场景（另一条既有用例）是同一条代码路径，不是 suspend
  // 特有的 bug：一帧（16ms）的量级只会产生一次性的、马上被阻尼衰减掉的小幅波动，不会是长期跳变。
  const result = stepClockInterpolation(state, 300, 16, 1, true)
  assert.ok(result >= 300 && result <= 300 + 16, `resume 那一刻应该只有一帧量级的短暂波动（[300, 316] 区间内），不应该是大幅跳变，实际 ${result}`)
  // 这个"resume 那一刻源时钟还没来得及推进"场景本身是短暂的——真实播放里下一帧源时钟就会
  // 继续前进，插值会像既有的"插值分支"用例那样正常跟随；这里不再继续人为冻结源时钟去模拟
  // "多帧都不推进"，那不是 resume 之后会持续出现的真实场景（见上面两条 sourceIsRunning=false
  // 用例已经证明冻结期间本身绝不会漂移，这条用例只需要证明"重新开始运行的第一帧不会大幅跳变"）。
})
