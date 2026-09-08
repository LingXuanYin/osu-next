// `calculateDifficulty`（`workerClient.ts` 的唯一对外入口）：Node 测试环境天然没有全局 `Worker`
// （`typeof Worker === 'undefined'`，见文件头注释与本票报告），所以这里跑的就是生产环境在无 Worker
// 场景下会走的同一条 fallback 路径——不是"简化版测试替身"。
//
// 去重/缓存策略（12 号票未裁定项，本票决定并在此验证）：键是 `(beatmap 对象引用, mode + 排序后的
// mods)`；命中缓存返回的是**同一个 Promise 引用**，不是"数值相等的新 Promise"——用 `assert.equal`
// （而非 `assert.deepEqual`）比较返回的 Promise 对象本身，才是在验证"没有重复派发第二次计算"，
// 单纯比较 resolve 出来的数值相等不足以证明去重发生过。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import { calculateDifficulty } from './workerClient.ts'
import { calculateOsuDifficulty } from './osu/calculator.ts'

function loadFixture(name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./osu/fixtures/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

test('Node 环境（无全局 Worker）下 calculateDifficulty 就地退回同步计算，结果与直接调用 calculateOsuDifficulty 一致', async () => {
  assert.equal(typeof Worker, 'undefined', '本测试假设跑在无 Worker 环境——如果这条断言失败，说明测试环境变了，下面的"fallback 路径"验证前提不成立')
  const beatmap = loadFixture('very-fast-slider')
  const viaClient = await calculateDifficulty(beatmap, 'osu', [])
  const direct = await calculateOsuDifficulty(beatmap, [])
  assert.deepEqual(viaClient, direct)
})

test('同一个 beatmap 对象 + 同一个 mode/mods 重复调用返回同一个 Promise 引用（在途去重 + 结果缓存）', () => {
  const beatmap = loadFixture('nan-slider')
  const p1 = calculateDifficulty(beatmap, 'osu', ['HD'])
  const p2 = calculateDifficulty(beatmap, 'osu', ['HD'])
  assert.equal(p1, p2)
})

test('mods 顺序不影响缓存键（["DT","HD"] 与 ["HD","DT"] 命中同一个缓存条目）', () => {
  const beatmap = loadFixture('nan-slider')
  const p1 = calculateDifficulty(beatmap, 'osu', ['DT', 'HD'])
  const p2 = calculateDifficulty(beatmap, 'osu', ['HD', 'DT'])
  assert.equal(p1, p2)
})

test('不同 mods 组合各自独立缓存，不会互相污染（nomod 与 DT 的结果应不同）', async () => {
  const beatmap = loadFixture('nan-slider')
  const nomod = await calculateDifficulty(beatmap, 'osu', [])
  const dt = await calculateDifficulty(beatmap, 'osu', ['DT'])
  assert.notEqual(nomod.starRating, dt.starRating)
})

test('不同 beatmap 对象引用（即便内容相同）各自独立缓存，WeakMap 不会跨对象共享', () => {
  const beatmapA = loadFixture('nan-slider')
  const beatmapB = loadFixture('nan-slider') // 内容相同，但 parseBeatmap 每次都产出新对象
  assert.notEqual(beatmapA, beatmapB)
  const pA = calculateDifficulty(beatmapA, 'osu', [])
  const pB = calculateDifficulty(beatmapB, 'osu', [])
  assert.notEqual(pA, pB) // 不同引用 ⇒ 不共享缓存条目（即便将来两者 resolve 出的值相等）
})
