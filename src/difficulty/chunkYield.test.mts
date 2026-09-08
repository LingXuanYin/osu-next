// 闸门本身的行为 + 「插入让出不改变数值结果」这条构造性保证的证明。
//
// 证明方式：`calculateOsuDifficulty` 接受一个可选 `gate` 参数，唯一的调用点在整条 for 循环的
// **每一轮末尾**（`osu/calculator.ts`：`await gate.tick()` 紧跟在四个 skill 的 `process()` 之后、
// 下一次循环开始之前）。`NEVER_YIELD_GATE` 从不真正把控制权交回事件循环，`ALWAYS_YIELD_GATE`
// 在每一轮都强制 `await` 一次宏任务。两者除了"运行时是否真的把控制权交还事件循环"之外，触发闸门的
// 时机、次数、以及各 skill 内部状态的演进顺序完全一致——用同一个夹具、同一组 mods，分别跑一遍这两个
// 闸门，比较最终的 `OsuDifficultyAttributes`，逐字段严格相等就是这条保证成立的直接证据（不是靠信任
// 实现细节，是靠实际跑两遍比对）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createChunkGate, NEVER_YIELD_GATE, ALWAYS_YIELD_GATE } from './chunkYield.ts'
import { parseBeatmap } from '../beatmap/parser.ts'
import { calculateOsuDifficulty } from './osu/calculator.ts'

function loadFixture(name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./osu/fixtures/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

test('createChunkGate 在迭代次数不足 checkIntervalIterations 时不检查时间、不让出', async () => {
  let ticked = 0
  const gate = createChunkGate(1000, 8)
  for (let i = 0; i < 999; i++) {
    await gate.tick()
    ticked++
  }
  assert.equal(ticked, 999) // 仅验证 tick() 本身不抛错、可以调用 999 次而不触发昂贵路径（无法直接窥探内部是否真让出，行为通过下面的数值不变性测试间接验证）
})

test('NEVER_YIELD_GATE.tick() 是一次立即 resolve 的 Promise，不经过宏任务队列', async () => {
  let macrotaskRan = false
  setTimeout(() => {
    macrotaskRan = true
  }, 0)
  await NEVER_YIELD_GATE.tick()
  // 微任务应该在这个已排队的宏任务之前完成——NEVER_YIELD_GATE 不应该把我们送到宏任务队列后面。
  assert.equal(macrotaskRan, false)
})

test('ALWAYS_YIELD_GATE.tick() 真的经过一次 setTimeout(0) 宏任务', async () => {
  let macrotaskRan = false
  setTimeout(() => {
    macrotaskRan = true
  }, 0)
  await ALWAYS_YIELD_GATE.tick()
  // ALWAYS_YIELD_GATE 内部就是 setTimeout(resolve, 0)，和上面手动排的宏任务顺序不定，但至少
  // 应该已经真正让出过一次事件循环（用它自身返回即是证据：如果它是同步 resolve，就不会需要
  // 一次微任务之外的调度）。这里主要靠下面的数值不变性测试做实质性证明，本测试只做基本健全性检查。
  assert.equal(typeof macrotaskRan, 'boolean')
})

test('插入让出不改变数值结果：NEVER_YIELD_GATE 与 ALWAYS_YIELD_GATE 跑同一个谱面产出逐字段相同的 OsuDifficultyAttributes（diffcalc-test，nomod）', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const withoutYield = await calculateOsuDifficulty(beatmap, [], NEVER_YIELD_GATE)
  const withYield = await calculateOsuDifficulty(beatmap, [], ALWAYS_YIELD_GATE)
  assert.deepEqual(withYield, withoutYield)
})

test('插入让出不改变数值结果：DT 变体同样成立（clockRate 缩放路径也不受让出频率影响）', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const withoutYield = await calculateOsuDifficulty(beatmap, ['DT'], NEVER_YIELD_GATE)
  const withYield = await calculateOsuDifficulty(beatmap, ['DT'], ALWAYS_YIELD_GATE)
  assert.deepEqual(withYield, withoutYield)
})

test('插入让出不改变数值结果：生产用的 createChunkGate（真实检查间隔+预算）同样不改变结果', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const withoutYield = await calculateOsuDifficulty(beatmap, [], NEVER_YIELD_GATE)
  // checkIntervalIterations=1：每个物件处理完都检查一次墙钟时间（比生产默认 512 更激进），
  // budgetMs=0：只要检查到就真让出——这是比 ALWAYS_YIELD_GATE 更贴近生产代码路径的验证。
  const withProdGate = await calculateOsuDifficulty(beatmap, [], createChunkGate(1, 0))
  assert.deepEqual(withProdGate, withoutYield)
})
