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

function loadFixture(name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./osu/fixtures/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

test('handleDifficultyWorkerRequest 对 osu! 请求返回 {ok:true, attributes}，与直接调用 calculateOsuDifficulty 结果一致', async () => {
  const beatmap = loadFixture('diffcalc-test')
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
  const beatmap = loadFixture('diffcalc-test')
  const controlPointSnapshot = snapshotControlPoints(beatmap)
  const request: DifficultyWorkerRequest = { id: 2, mode: 'osu', mods: ['DT'], beatmap, controlPointSnapshot }

  const response = await handleDifficultyWorkerRequest(request)
  assert.equal(response.ok, true)
  if (!response.ok) return
  const expected = await calculateOsuDifficulty(beatmap, ['DT'])
  assert.deepEqual(response.attributes, expected)
})

test('handleDifficultyWorkerRequest 对未注册的模式（13 号票范围）返回 {ok:false, error}，不抛出未捕获异常', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const controlPointSnapshot = snapshotControlPoints(beatmap)
  const request: DifficultyWorkerRequest = { id: 3, mode: 'taiko', mods: [], beatmap, controlPointSnapshot }

  const response = await handleDifficultyWorkerRequest(request)
  assert.equal(response.ok, false)
  if (response.ok) return
  assert.match(response.error, /no difficulty calculator registered/)
  assert.equal(response.id, 3)
})
