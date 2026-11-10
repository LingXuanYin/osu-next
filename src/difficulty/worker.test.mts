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

// 34b 修复轮（核实方复核指出）：`rehydrateBeatmapControlPoints` 原本在 `handleDifficultyWorkerRequest`
// 的 `try` 外面调用。真正的 worker 全局 `onmessage` 只有 `.then(...)` 没有 `.catch(...)`，
// 这里抛的错在真实 worker 里会变成一个没人接的 unhandled rejection——`postMessage` 永远不会被调用，
// `workerClient.ts` 那条请求的 `pending` 条目永远等不到 resolve/reject，导入进度卡死不报错。
// 挪进 `try` 之后，同一次失败应该正常 resolve 成 `{ok:false}`（而不是让这个函数返回的 Promise
// 本身 reject）——这条测试断言的正是这个行为差异：修复前 `await handleDifficultyWorkerRequest(...)`
// 会直接抛出（reject），修复后会正常 resolve 成 `{ok:false}`。
test('handleDifficultyWorkerRequest 遇到畸形 controlPointSnapshot（rehydrateBeatmapControlPoints 抛错）时正常 resolve 成 {ok:false}，而不是让返回的 Promise 本身 reject', async () => {
  const beatmap = loadFixture('osu', 'diffcalc-test')
  const request: DifficultyWorkerRequest = {
    id: 99,
    mode: 'osu',
    mods: [],
    beatmap,
    // 畸形快照：`rehydrateBeatmapControlPoints` 对每个元素访问 `.time`，`null` 会在这里同步抛
    // `TypeError: Cannot read properties of null`。
    controlPointSnapshot: [null as unknown as ReturnType<typeof snapshotControlPoints>[number]],
  }

  const response = await handleDifficultyWorkerRequest(request)
  assert.equal(response.ok, false, '应该正常 resolve 成 {ok:false}，而不是让 await 直接抛出')
  assert.equal(response.id, 99)
  if (!response.ok) {
    assert.match(response.error, /Cannot read propert/, `error 消息应该带上原始异常信息，实际：${response.error}`)
  }
})

test('22i：handleDifficultyWorkerRequest 透传 modSettings（DT 速率 1.2，星级等于官方实算，见 modSettingsStars.test.mts）', async () => {
  const beatmap = loadFixture('osu', 'diffcalc-test')
  const controlPointSnapshot = snapshotControlPoints(beatmap)
  const request: DifficultyWorkerRequest = { id: 9, mode: 'osu', mods: ['DT'], modSettings: { DT: { speed_change: 1.2, adjust_pitch: false } }, beatmap, controlPointSnapshot }
  const response = await handleDifficultyWorkerRequest(request)
  assert.equal(response.ok, true)
  if (!response.ok) return
  assert.ok(Math.abs((response.attributes as { starRating: number }).starRating - 7.356029590408992) < 1e-5)
})
