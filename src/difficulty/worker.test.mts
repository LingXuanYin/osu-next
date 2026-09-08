// worker 入口的纯函数部分（`handleDifficultyWorkerRequest`）：不需要真的起一个 Worker 线程就能
// 测——它本身就是一个普通异步函数，`workerClient.ts` 的 Node fallback 路径不调用它（fallback 直接
// 走 `getDifficultyCalculator`），这里单独测的是"如果真的在 worker 线程里跑，message handler 的
// 行为对不对"。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import { snapshotControlPoints } from './beatmapWorkerSnapshot.ts'
import { handleDifficultyWorkerRequest, type DifficultyWorkerRequest } from './worker.ts'
import { calculateOsuDifficulty } from './osu/calculator.ts'
import { calculateTaikoDifficulty } from './taiko/calculator.ts'
import type { RulesetId } from './types.ts'

function loadFixture(mode: RulesetId, name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./${mode}/fixtures/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

test('handleDifficultyWorkerRequest 对 osu! 请求返回 {ok:true, attributes}，与直接调用 calculateOsuDifficulty 结果一致', async () => {
  const beatmap = loadFixture('osu', 'diffcalc-test')
  const controlPointSnapshot = snapshotControlPoints(beatmap)
  const request: DifficultyWorkerRequest = { id: 1, mode: 'osu', mods: [], beatmap, controlPointSnapshot }

  const response = await handleDifficultyWorkerRequest(request)
  assert.equal(response.ok, true)
  if (!response.ok) return // narrow for TS

  const expected = await calculateOsuDifficulty(beatmap, [])
  assert.deepEqual(response.attributes, expected)
  assert.equal(response.id, 1)
})

test('handleDifficultyWorkerRequest 透传 mods 到 calculateOsuDifficulty（DT 变体产出不同结果）', async () => {
  const beatmap = loadFixture('osu', 'diffcalc-test')
  const controlPointSnapshot = snapshotControlPoints(beatmap)
  const request: DifficultyWorkerRequest = { id: 2, mode: 'osu', mods: ['DT'], beatmap, controlPointSnapshot }

  const response = await handleDifficultyWorkerRequest(request)
  assert.equal(response.ok, true)
  if (!response.ok) return
  const expected = await calculateOsuDifficulty(beatmap, ['DT'])
  assert.deepEqual(response.attributes, expected)
})

// 13 号票落地：taiko 补齐注册后，worker 通路对它的处理与 osu! 走的是同一段代码（`worker.ts` 的
// switch 分支），这里换成"确实算出结果、且与直接调用 calculateTaikoDifficulty 一致"，
// 而不是继续断言"未注册应报错"（那条断言现在不成立了）。
test('handleDifficultyWorkerRequest 对 taiko 请求返回 {ok:true, attributes}，与直接调用 calculateTaikoDifficulty 结果一致', async () => {
  const beatmap = loadFixture('taiko', 'diffcalc-test')
  const controlPointSnapshot = snapshotControlPoints(beatmap)
  const request: DifficultyWorkerRequest = { id: 3, mode: 'taiko', mods: [], beatmap, controlPointSnapshot }

  const response = await handleDifficultyWorkerRequest(request)
  assert.equal(response.ok, true)
  if (!response.ok) return

  const expected = await calculateTaikoDifficulty(beatmap, [])
  assert.deepEqual(response.attributes, expected)
  assert.equal(response.id, 3)
})
